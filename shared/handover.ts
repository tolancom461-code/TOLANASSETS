import { z } from "zod";

export const handoverSnapshotSchema = z.object({
  version: z.literal(1),
  eventType: z.literal("HANDOVER"),
  performedBy: z.number().int().positive().optional(),
  performedByName: z.string().nullable().optional(),
  newData: z.object({
    documentCode: z.string().min(1),
    issuedAt: z.string().datetime(),
    entityType: z.enum(["asset", "custody"]),
    entityId: z.number().int().positive(),
    entityName: z.string(),
    entityCode: z.string().min(1),
    employeeName: z.string(),
    nationalId: z.string().nullable(),
    fingerprintId: z.string().nullable(),
    branchName: z.string(),
    custodyOfficerName: z.string(),
    systemName: z.string(),
    logoUrl: z.string().nullable(),
    assetImagePath: z.string().nullable(),
  }),
});

export type HandoverData = z.infer<typeof handoverSnapshotSchema>["newData"];

export function parseHandoverSnapshot(value: unknown) {
  let snapshot = value;
  if (typeof snapshot === "string") {
    try { snapshot = JSON.parse(snapshot); } catch { return null; }
  }
  const parsed = handoverSnapshotSchema.safeParse(snapshot);
  return parsed.success ? parsed.data : null;
}
