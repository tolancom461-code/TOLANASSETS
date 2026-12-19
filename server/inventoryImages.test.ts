import { beforeEach, describe, expect, it, vi } from "vitest";
import { transactionDatabase } from "./test-utils/transactionDatabase";
import type { TrpcContext } from "./_core/context";
import { inventoryRouter } from "./routers/inventory";
import { recordsRouter } from "./routers/records";
import { generateArchiveReport } from "../client/src/lib/archiveReport";

const mock = vi.hoisted(() => ({ db: null as any, store: vi.fn() }));
vi.mock("./db", () => ({ getDb: async () => mock.db }));
vi.mock("./storage", () => ({ storagePut: mock.store }));
const ctx = (role: string) =>
  ({
    user: role ? { id: 8, role, name: "مراجع الصور" } : null,
    req: { headers: {}, ip: "127.0.0.1" },
    res: {},
  }) as TrpcContext;
const caller = (role = "accountant") => inventoryRouter.createCaller(ctx(role));
const photo =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const expected = {
  assetImagePath: "/api/files/images/asset/old.webp",
  invoiceImagePath: null,
};
const target = { kind: "asset" as const, id: 1 };
const input = { ...target, expected, photo, reason: " نسخة أوضح " };
beforeEach(() => {
  mock.store
    .mockReset()
    .mockImplementation(async (key: string) => ({
      url: "/api/files/" + key,
      key,
    }));
  const item = {
    id: 1,
    assignedTo: 2,
    status: "ACTIVE",
    quantity: 3,
    excludedQuantity: 0,
    warrantyReplacedQuantity: 0,
    assetValue: "128.40",
    approvedAt: new Date(),
    ...expected,
  };
  mock.db = transactionDatabase({
    assets: [
      {
        ...item,
        assetName: "حاسب",
        assetCode: "A01",
        approvalSnapshot: { ...item, assetName: "حاسب", assetCode: "A01" },
      },
    ],
    custody_items: [{ ...item, name: "شاشة", code: "C01" }],
    employees: [{ id: 2, fullName: "المستلم" }],
    app_settings: [
      {
        id: 1,
        custodyOfficerName: "مسؤول العهد",
        handoverYear: "2026",
        handoverSequence: 0,
      },
    ],
    archive_documents: [],
    audit_log: [],
  });
});
describe("Approved inventory images", () => {
  it.each(["owner", "admin", "accounting_manager", "accountant"])(
    "allows %s for both types, tracks history and changes images only",
    async role => {
      const api = caller(role).images;
      for (const kind of ["asset", "custody"] as const) {
        const table = kind === "asset" ? "assets" : "custody_items";
        const before = structuredClone(mock.db.rows()[table][0]);
        const next = await api.update({ ...input, kind, invoice: photo });
        expect(next.assetImagePath).toMatch(
          new RegExp("^/api/files/images/" + kind + "/.+\\.webp$")
        );
        expect(next.invoiceImagePath).toMatch(
          /^\/api\/files\/images\/invoice\//
        );
        expect(mock.db.rows()[table][0]).toEqual({ ...before, ...next });
        expect((await api.get({ kind, id: 1 })).history).toMatchObject([
          {
            by: "مراجع الصور",
            reason: "نسخة أوضح",
            previous: expected,
            images: next,
          },
        ]);
        expect(mock.db.locks).toContain(table + ":update");
        expect(mock.db.rows().audit_log.at(-1)).toMatchObject({
          tableName: table,
          performedBy: 8,
          changedFields: ["assetImagePath", "invoiceImagePath"],
        });
        expect(mock.db.rows().archive_documents.at(-1).snapshot).toMatchObject({
          eventType: "IMAGE_UPDATE",
          oldData: expected,
          newData: { ...next, reason: "نسخة أوضح" },
        });
      }
      expect(mock.store.mock.calls[0][1].subarray(8, 12).toString()).toBe(
        "WEBP"
      );
    }
  );
  it("accepts the first photo and an invoice on separate saves", async () => {
    mock.db.rows().assets[0].assetImagePath = null;
    const api = caller().images;
    const first = await api.update({
      ...input,
      expected: { assetImagePath: null, invoiceImagePath: null },
    });
    const second = await api.update({
      ...input,
      photo: undefined,
      invoice: photo,
      expected: first,
    });
    expect(second.assetImagePath).toBe(first.assetImagePath);
    expect(second.invoiceImagePath).toBeTruthy();
    expect((await api.get(target)).history).toHaveLength(2);
  });
  it("refreshes group receipts but leaves issued handovers and approval snapshots intact", async () => {
    const api = caller();
    const doc = await api.assets.handover({ id: 1 });
    const printed = generateArchiveReport(doc);
    expect(printed).toContain(expected.assetImagePath);
    const updated = await api.images.update(input);
    const report = await recordsRouter
      .createCaller(ctx("accountant"))
      .reports.groupReceipt({ employeeId: 2 });
    expect(report.rows.find(r => r.kind === "asset")?.photo).toBe(
      updated.assetImagePath
    );
    expect(generateArchiveReport(await api.assets.handover({ id: 1 }))).toBe(
      printed
    );
    expect(mock.db.rows().assets[0].approvalSnapshot.assetImagePath).toBe(
      expected.assetImagePath
    );
  });
  it.each(["employee", ""])("denies read and write for %s", async role => {
    const code = role ? "FORBIDDEN" : "UNAUTHORIZED";
    await expect(caller(role).images.get(target)).rejects.toMatchObject({
      code,
    });
    await expect(caller(role).images.update(input)).rejects.toMatchObject({
      code,
    });
    expect(mock.store).not.toHaveBeenCalled();
  });
  it.each(["DRAFT", "CANCELLED", "EXCLUDED", "CONVERTED", "REPLACED"])(
    "rejects %s before uploading",
    async status => {
      mock.db.rows().assets[0].status = status;
      await expect(caller().images.update(input)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      expect(mock.store).not.toHaveBeenCalled();
    }
  );
  it("rejects missing reason, no file, URLs and extra operational fields", async () => {
    for (const change of [
      { reason: " " },
      { photo: undefined },
      { photo: "https://example.com/p.png" },
      { quantity: 1 },
      { assetImagePath: null },
      { assetValue: "1" },
    ]) {
      await expect(
        caller().images.update({ ...input, ...change })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(mock.store).not.toHaveBeenCalled();
  });
  it("guards against a concurrent change both before and during upload", async () => {
    mock.store.mockImplementationOnce(async () => {
      mock.db.rows().assets[0].assetImagePath =
        "/api/files/images/asset/other.webp";
      return { url: "/api/files/images/asset/pending.webp" };
    });
    for (let i = 0; i < 2; i++)
      await expect(caller().images.update(input)).rejects.toMatchObject({
        code: "CONFLICT",
      });
    expect(mock.store).toHaveBeenCalledTimes(1);
    expect(mock.db.rows().assets[0].assetImagePath).toContain("other.webp");
    expect(mock.db.rows().audit_log).toHaveLength(0);
  });
  it.each(["archive_documents", "audit_log"])(
    "rolls back changes on %s failure",
    async table => {
      mock.db.failOn(table, 1);
      const before = structuredClone(mock.db.rows());
      await expect(caller().images.update(input)).rejects.toThrow();
      expect(mock.db.rows()).toEqual(before);
    }
  );
});
