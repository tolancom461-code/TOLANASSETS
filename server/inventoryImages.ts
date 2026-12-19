import { TRPCError } from "@trpc/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { assets, auditLog, custodyItems } from "../drizzle/schema";
import { canEditApprovedImages, isStoredImageUrl } from "../shared/imageUrls";
import { operatorProcedure, router } from "./_core/trpc";
import { getDb } from "./db";
import { historyAudit, parseHistoryData } from "./history";
import { uploadRouter } from "./routers/upload";

const record = z
  .object({
    kind: z.enum(["asset", "custody"]),
    id: z.number().int().positive(),
  })
  .strict();
const paths = z
  .object({
    assetImagePath: z.string().nullable(),
    invoiceImagePath: z.string().nullable(),
  })
  .strict();
const file = z
  .string()
  .max(4 * Math.ceil((10 * 1024 * 1024) / 3) + 32)
  .regex(
    /^data:image\/(?:jpeg|jpg|png|webp);base64,[a-zA-Z0-9+/]+={0,2}$/,
    "صيغة الصورة غير صالحة"
  );
const update = record
  .extend({
    expected: paths,
    photo: file.optional(),
    invoice: file.optional(),
    reason: z.string().trim().min(1, "أدخل سبب تعديل الصور").max(500),
  })
  .refine(v => v.photo || v.invoice, "اختر صورة واحدة على الأقل");

async function database() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
  return db;
}
const source = (kind: "asset" | "custody") =>
  kind === "asset"
    ? {
        table: assets,
        name: assets.assetName,
        code: assets.assetCode,
        tableName: "assets",
      }
    : {
        table: custodyItems,
        name: custodyItems.name,
        code: custodyItems.code,
        tableName: "custody_items",
      };

async function current(
  db: Pick<Awaited<ReturnType<typeof database>>, "select">,
  { kind, id }: z.infer<typeof record>,
  lock = false
) {
  const { table, name, code } = source(kind);
  const query = db
    .select({
      name,
      code,
      status: table.status,
      assetImagePath: table.assetImagePath,
      invoiceImagePath: table.invoiceImagePath,
    })
    .from(table)
    .where(eq(table.id, id))
    .limit(1);
  const [row] = await (lock ? query.for("update") : query);
  if (!row)
    throw new TRPCError({ code: "NOT_FOUND", message: "السجل غير موجود" });
  if (!canEditApprovedImages(row.status))
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "إدارة الصور متاحة للسجلات المعتمدة القائمة فقط",
    });
  return {
    name: row.name,
    code: row.code,
    images: {
      assetImagePath: row.assetImagePath,
      invoiceImagePath: row.invoiceImagePath,
    },
  };
}

function checkImages(
  actual: z.infer<typeof paths>,
  expected: z.infer<typeof paths>
) {
  if (
    actual.assetImagePath !== expected.assetImagePath ||
    actual.invoiceImagePath !== expected.invoiceImagePath
  )
    throw new TRPCError({
      code: "CONFLICT",
      message: "تغيّرت الصور منذ فتح النافذة. أعد فتحها لمراجعة الصور الحالية.",
    });
}

export const inventoryImagesRouter = router({
  get: operatorProcedure.input(record).query(async ({ input }) => {
    const db = await database();
    const item = await current(db, input);
    const changes = await db
      .select({
        id: auditLog.id,
        at: auditLog.createdAt,
        by: auditLog.performedByName,
        before: auditLog.oldData,
        after: auditLog.newData,
      })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.tableName, source(input.kind).tableName),
          eq(auditLog.recordId, input.id),
          eq(auditLog.actionType, "IMAGE_UPDATE")
        )
      )
      .orderBy(desc(auditLog.id));
    return {
      ...item,
      history: changes.map(({ id, at, by, before, after }) => {
        const old = parseHistoryData(before);
        const next = parseHistoryData(after);
        return {
          id,
          at,
          by,
          reason: String(next.reason),
          previous: paths.parse(old),
          images: paths.parse({
            assetImagePath: next.assetImagePath,
            invoiceImagePath: next.invoiceImagePath,
          }),
        };
      }),
    };
  }),
  update: operatorProcedure.input(update).mutation(async ({ ctx, input }) => {
    const db = await database();
    const { table, tableName } = source(input.kind);
    checkImages((await current(db, input)).images, input.expected);

    // Upload to fresh keys outside the database lock. Never accept replacement URLs from a client.
    const uploader = uploadRouter.createCaller(ctx);
    async function upload(
      base64: string,
      category: "asset" | "custody" | "invoice"
    ) {
      const { url } = await uploader.image({
        category,
        base64,
        entityId: input.id,
      });
      if (!isStoredImageUrl(url))
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "تعذّر حفظ رابط الصورة",
        });
      return url;
    }
    const changes: Partial<z.infer<typeof paths>> = {};
    if (input.photo)
      changes.assetImagePath = await upload(input.photo, input.kind);
    if (input.invoice)
      changes.invoiceImagePath = await upload(input.invoice, "invoice");

    return db.transaction(async tx => {
      const item = await current(tx, input, true);
      checkImages(item.images, input.expected);
      const images = { ...item.images, ...changes };
      await tx.update(table).set(changes).where(eq(table.id, input.id));
      const label = input.kind === "asset" ? "الأصل" : "العهدة";
      await historyAudit(tx, ctx, {
        entityType: input.kind,
        entityId: input.id,
        tableName,
        recordId: input.id,
        actionType: "IMAGE_UPDATE",
        changedFields: Object.keys(changes),
        actionDescription: `تحديث صور ${label} ${item.code || item.name} — ${input.reason}`,
        oldData: item.images,
        newData: {
          ...images,
          entityName: item.name,
          entityCode: item.code,
          reason: input.reason,
        },
      });
      return images;
    });
  }),
});
