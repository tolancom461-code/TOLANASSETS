import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { transactionDatabase } from "./test-utils/transactionDatabase";
import { parseHandoverSnapshot } from "../shared/handover";
import { generateArchiveReport } from "../client/src/lib/archiveReport";
import { generateHandoverReport } from "../client/src/lib/handoverReport";

const state = vi.hoisted(() => ({ db: null as any }));
vi.mock("./db", () => ({ getDb: async () => state.db }));
import { inventoryRouter } from "./routers/inventory";
import { settingsRouter } from "./routers/settings";
import { archiveEvent } from "./history";

const ctx = (role = "owner") => ({ user: { id: 1, name: "مدخل السجل", role }, req: { ip: "127.0.0.1", headers: {} }, res: {} } as TrpcContext);
const inventory = (kind: "asset" | "custody", role = "owner") => inventoryRouter.createCaller(ctx(role))[kind === "asset" ? "assets" : "custody"];
const settings = (role = "owner") => settingsRouter.createCaller(ctx(role)).documents;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-19T10:00:00Z"));
  const item = { id: 1, status: "ACTIVE", quantity: 1, assignedTo: 1, departmentId: 1, assetImagePath: "/api/files/asset.webp", invoiceImagePath: "/api/files/invoice.webp" };
  state.db = transactionDatabase({
    app_settings: [{ id: 1, systemName: "منشأة الاختبار", custodyOfficerName: "مسؤول العهد الأول", handoverSequence: 0, handoverYear: "2026" }],
    assets: [{ ...item, assetName: "أصل الاختبار", assetCode: "AST-1" }],
    custody_items: [{ ...item, name: "عهدة الاختبار", code: "CUS-1" }],
    employees: [{ id: 1, fullName: "مستلم الاختبار", nationalId: "2123456789", fingerprintId: "01045" }],
    departments: [{ id: 1, branchId: 1 }], branches: [{ id: 1, name: "فرع الاختبار" }], archive_documents: [], audit_log: [],
  });
});
afterEach(() => { vi.useRealTimers(); });

describe("Numbered handover documents", () => {
  it.each(["asset", "custody"] as const)("%s: issues complete data without the invoice or changing inventory", async kind => {
    const before = structuredClone(state.db.rows()[kind === "asset" ? "assets" : "custody_items"]);
    const doc = await inventory(kind).handover({ id: 1 });
    expect(parseHandoverSnapshot(doc.snapshot)?.newData).toMatchObject({
      documentCode: "HND-2026-000001", entityType: kind, employeeName: "مستلم الاختبار", nationalId: "2123456789",
      fingerprintId: "01045", branchName: "فرع الاختبار", custodyOfficerName: "مسؤول العهد الأول", assetImagePath: "/api/files/asset.webp",
    });
    expect(JSON.stringify(doc)).not.toContain("invoice");
    expect(state.db.rows()[kind === "asset" ? "assets" : "custody_items"]).toEqual(before);
    expect(state.db.rows().audit_log).toHaveLength(1);
    expect(state.db.locks).toContain("app_settings:update");
    const html = generateArchiveReport(doc);
    expect(html).toContain(`<h2 class="section-title">بيانات ${kind === "asset" ? "الأصل" : "العهدة"}</h2>`);
    expect(html).toContain("توقيع المستلم");
    expect(html).toContain("توقيع مسؤول العهد");
    expect(html).not.toContain("مدخل السجل");
  });

  it("shares a sequence across both kinds and keeps reprints immutable after edits", async () => {
    const first = await inventory("asset").handover({ id: 1 });
    await settings("admin").update({ custodyOfficerName: "مسؤول العهد الجديد" });
    state.db.rows().employees[0].fullName = "اسم جديد";
    state.db.rows().branches[0].name = "فرع جديد";
    state.db.rows().assets[0].assetName = "أصل جديد";
    const reprint = await inventory("asset").handover({ id: 1 });
    expect(reprint.snapshot).toEqual(first.snapshot);
    expect(reprint.id).toBe(first.id);
    const second = await inventory("custody").handover({ id: 1 });
    expect(parseHandoverSnapshot(second.snapshot)?.newData).toMatchObject({ documentCode: "HND-2026-000002", custodyOfficerName: "مسؤول العهد الجديد" });
    expect(state.db.rows().archive_documents).toHaveLength(2);
    expect(state.db.rows().app_settings[0].handoverSequence).toBe(2);
  });

  it("uses the approval snapshot for the original recipient and branch", async () => {
    state.db.rows().assets[0].approvalSnapshot = { ...state.db.rows().assets[0], employeeName: "المستلم وقت الاعتماد", nationalId: "2000000000", fingerprintId: "0001", branchName: "الفرع وقت الاعتماد" };
    state.db.rows().assets[0].assignedTo = 999;
    state.db.rows().assets[0].departmentId = 999;
    state.db.rows().employees[0].fullName = "اسم معدل";
    const doc = await inventory("asset").handover({ id: 1 });
    expect(parseHandoverSnapshot(doc.snapshot)?.newData).toMatchObject({ employeeName: "المستلم وقت الاعتماد", branchName: "الفرع وقت الاعتماد", nationalId: "2000000000", fingerprintId: "0001" });
  });

  it("starts a new annual sequence using Riyadh's year", async () => {
    vi.setSystemTime(new Date("2026-12-31T21:30:00Z"));
    const doc = await inventory("asset").handover({ id: 1 });
    expect(parseHandoverSnapshot(doc.snapshot)?.newData.documentCode).toBe("HND-2027-000001");
  });

  it("preserves an empty identity saved at approval instead of using later employee edits", async () => {
    state.db.rows().assets[0].approvalSnapshot = { ...state.db.rows().assets[0], nationalId: null, fingerprintId: null };
    const doc = await inventory("asset").handover({ id: 1 });
    expect(parseHandoverSnapshot(doc.snapshot)?.newData).toMatchObject({ nationalId: null, fingerprintId: null });
  });

  it.each(["DRAFT", "CANCELLED"])("rejects %s before consuming a number", async status => {
    state.db.rows().assets[0].status = status;
    await expect(inventory("asset").handover({ id: 1 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.db.rows().archive_documents).toHaveLength(0);
    expect(state.db.rows().app_settings[0].handoverSequence).toBe(0);
  });

  it.each(["app_settings", "archive_documents", "audit_log"])("rolls back the number and document when %s fails", async table => {
    const before = structuredClone(state.db.rows());
    state.db.failOn(table, table === "app_settings" ? 2 : 1);
    await expect(inventory("asset").handover({ id: 1 })).rejects.toThrow("Injected");
    expect(state.db.rows()).toEqual(before);
  });

  it("denies employee issuance", async () => {
    await expect(inventory("asset", "employee").handover({ id: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("allows empty officer names and absent images without inventing a signatory", async () => {
    state.db.rows().app_settings = [];
    state.db.rows().assets[0].assetImagePath = null;
    const doc = await inventory("asset").handover({ id: 1 });
    const data = parseHandoverSnapshot(doc.snapshot)!.newData;
    expect(data.custodyOfficerName).toBe("");
    expect(generateHandoverReport(data)).not.toContain('<div class="photo">');
    expect(generateHandoverReport({ ...data, entityName: '<script>alert(1)</script>', assetImagePath: 'javascript:alert(1)' })).toContain('&lt;script&gt;');
    expect(generateHandoverReport({ ...data, assetImagePath: 'javascript:alert(1)' })).not.toContain('src="javascript:');
  });
});

describe("Document signatory settings", () => {
  it.each(["owner", "admin"])("%s can read, change and clear the name without changing the counter", async role => {
    await expect(settings(role).get()).resolves.toEqual({ custodyOfficerName: "مسؤول العهد الأول" });
    await settings(role).update({ custodyOfficerName: "  مسؤول جديد  " });
    await expect(settings(role).get()).resolves.toEqual({ custodyOfficerName: "مسؤول جديد" });
    await settings(role).update({ custodyOfficerName: "" });
    expect(state.db.rows().app_settings[0]).toMatchObject({ custodyOfficerName: "", handoverSequence: 0 });
  });
  it.each(["accounting_manager", "accountant", "employee"])("%s cannot read or edit the setting", async role => {
    await expect(settings(role).get()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(settings(role).update({ custodyOfficerName: "تغيير" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.db.rows().app_settings[0].custodyOfficerName).toBe("مسؤول العهد الأول");
  });
  it("rolls back a setting change when its audit cannot be written", async () => {
    state.db.failOn("audit_log");
    await expect(settings().update({ custodyOfficerName: "اسم جديد" })).rejects.toThrow("Injected");
    expect(state.db.rows().app_settings[0].custodyOfficerName).toBe("مسؤول العهد الأول");
  });
  it("captures the configured officer in new archive documents", async () => {
    await archiveEvent(state.db, ctx(), { entityType: "asset", entityId: 1, eventType: "APPROVE", sourceKey: "test:1", newData: { assetName: "حاسب" } });
    const doc = state.db.rows().archive_documents[0];
    expect(doc.snapshot.newData.custodyOfficerName).toBe("مسؤول العهد الأول");
    expect(generateArchiveReport(doc)).toContain("اسم مسؤول العهد: مسؤول العهد الأول");
  });
});
