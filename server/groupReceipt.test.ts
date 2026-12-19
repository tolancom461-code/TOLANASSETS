import { beforeEach, describe, expect, it, vi } from "vitest";
import { recordsRouter } from "./routers/records";
import { transactionDatabase } from "./test-utils/transactionDatabase";
import type { TrpcContext } from "./_core/context";
import {
  defaults,
  receiptHTML,
  scopeRows,
} from "../client/src/lib/groupReceipt";

const state = vi.hoisted(() => ({ db: null as any }));
vi.mock("./db", () => ({ getDb: async () => state.db }));
const caller = (role = "accountant") =>
  recordsRouter.createCaller({
    user: role ? { id: 8, role } : null,
  } as TrpcContext).reports;
const load = () => caller().groupReceipt({ employeeId: 1 });
beforeEach(() => {
  const base = {
    assignedTo: 1,
    quantity: 4,
    status: "ACTIVE",
    locationId: 1,
    departmentId: 1,
    excludedQuantity: 1,
    warrantyReplacedQuantity: 1,
    assetValue: "8.05",
    condition: "جيد",
    notes: "مع الشاحن",
  };
  state.db = transactionDatabase({
    employees: [
      { id: 1, fullName: "محمد", fingerprintId: "0003", nationalId: "private" },
      { id: 2, fullName: "محمد", code: "STA-2" },
    ],
    assets: [
      {
        ...base,
        id: 1,
        assetCode: "A1",
        assetName: "حاسب",
        assetImagePath: "/api/files/test.webp",
        invoiceImagePath: "/api/files/invoice.png",
      },
      { ...base, id: 2, assignedTo: 2, assetName: "موظف آخر" },
      { ...base, id: 3, quantity: 2 },
      ...["DRAFT", "CANCELLED", "EXCLUDED", "CONVERTED", "REPLACED"].map(
        (status, i) => ({ ...base, id: 4 + i, status })
      ),
    ],
    custody_items: [
      {
        ...base,
        id: 1,
        code: "C1",
        name: "طابعة",
        departmentId: 2,
        assetValue: "0.10",
      },
    ],
    departments: [
      { id: 1, branchId: 1, name: "الحسابات" },
      { id: 2, branchId: 1, name: "الإدارة" },
    ],
    locations: [{ id: 1, name: "المبنى الأول" }],
    branches: [{ id: 1, name: "الرياض" }],
    app_settings: [
      {
        id: 1,
        systemName: "تولان",
        logoUrl: "/api/files/logo.webp",
        custodyOfficerName: "مسؤول تجريبي",
        handoverSequence: 12,
      },
    ],
    audit_log: [],
    archive_documents: [],
  });
});
describe("Group receipt", () => {
  it.each(["employee", ""])(
    "restricts recipient listing and reports for role %s",
    async role => {
      const code = role ? "FORBIDDEN" : "UNAUTHORIZED";
      await expect(caller(role).receiptEmployees()).rejects.toMatchObject({
        code,
      });
      await expect(
        caller(role).groupReceipt({ employeeId: 1 })
      ).rejects.toMatchObject({ code });
    }
  );
  it("uses current employee IDs, approved positive balances and exact amounts without issuing handovers", async () => {
    const before = structuredClone(state.db.rows());
    const r = await load();
    expect(r.rows).toMatchObject([
      {
        kind: "asset",
        code: "A1",
        count: 2,
        price: "8.05",
        total: "16.10",
        condition: "جيد",
      },
      { kind: "custody", code: "C1", count: 2, total: "0.20" },
    ]);
    expect(JSON.stringify(await caller().receiptEmployees())).not.toContain(
      "private"
    );
    expect(r.employee).not.toHaveProperty("nationalId");
    expect(state.db.rows()).toEqual(before);
    expect(scopeRows(r.rows, "assets").map(x => x.code)).toEqual(["A1"]);
    expect(scopeRows(r.rows, "custody").map(x => x.code)).toEqual(["C1"]);
    await expect(
      caller().groupReceipt({ employeeId: 12 })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("matches print defaults and keeps common fields out of the item rows", async () => {
    const doc = receiptHTML(await load(), "all", defaults);
    for (const v of [
      "0003",
      "الرياض",
      "الحسابات",
      "الإدارة",
      "16.30",
      "مسؤول تجريبي",
      "/api/files/logo.webp",
      "/api/files/test.webp",
      'class="page"',
    ])
      expect(doc).toContain(v);
    for (const v of ["invoice.png", "مع الشاحن", "8.05", "private"])
      expect(doc).not.toContain(v);
    expect(doc.match(/الرياض/g)).toHaveLength(1);
  });
  it("prints optional invoices separately, with only selected items and fields", async () => {
    const opts = {
      ...defaults,
      photo: false,
      invoice: true,
      unit: true,
      total: false,
      notes: true,
      signatures: false,
      logo: false,
      pages: false,
      organization: "hide" as const,
    };
    const r = await load();
    const doc = receiptHTML(r, "assets", opts);
    for (const v of [
      "مع الشاحن",
      "8.05",
      "invoice.png",
      "ملحق صور الفواتير",
      "ملاحظات الاستلام",
    ])
      expect(doc).toContain(v);
    for (const v of [
      "16.10",
      "test.webp",
      "طابعة",
      "مسؤول تجريبي",
      "logo.webp",
      'class="page"',
      "الرياض",
      "الحسابات",
    ])
      expect(doc).not.toContain(v);
    expect(receiptHTML(r, "custody", opts)).not.toContain("ملحق صور الفواتير");
  });
  it("escapes names, notes and headers and validates all image URLs", async () => {
    const r = await load();
    const tag = '<img src=x onerror="alert(1)">';
    r.employee.name = tag;
    r.identity.logoUrl = "javascript:alert(1)";
    Object.assign(r.rows[0], {
      name: tag,
      photo: tag,
      invoice: tag,
      notes: tag,
      location: tag,
    });
    const html = receiptHTML(r, "all", {
      ...defaults,
      notes: true,
      invoice: true,
    });
    expect(html).toContain("&lt;img");
    expect(html).not.toContain(tag);
    expect(html).not.toContain("javascript:");
  });
});
