import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { TrpcContext } from "./_core/context";
import { appSettings, archiveDocuments, assets, custodyItems, users } from "../drizzle/schema";
import { parseHandoverSnapshot } from "../shared/handover";
const state = vi.hoisted(() => ({ db: null as any }));
vi.mock("./db", () => ({ getDb: async () => state.db }));
import { inventoryRouter } from "./routers/inventory";

describe.skipIf(process.env.RUN_HANDOVER_DB_TESTS !== "1")("Concurrent handover issuance on an isolated database", () => {
  let pool: mysql.Pool, db: ReturnType<typeof drizzle>, ctx: TrpcContext;
  beforeAll(async () => {
    const url = process.env.TEST_DATABASE_URL;
    if (!url || !/^\/tolan_qa13_\d+_[a-f0-9]{8}$/.test(new URL(url).pathname)) throw Error("An owned isolated test schema is required");
    if (process.env.DATABASE_URL && new URL(url).pathname === new URL(process.env.DATABASE_URL).pathname) throw Error("Test schema must differ from the application schema");
    pool = mysql.createPool({ uri: url, ssl: { minVersion: "TLSv1.2", rejectUnauthorized: true }, connectionLimit: 4 });
    db = drizzle(pool); state.db = db;
    const [user] = await db.select().from(users).limit(1);
    if (!user) throw Error("Seed an isolated test user");
    ctx = { user: { ...user, role: "owner" }, req: { ip: "127.0.0.1", headers: {} }, res: {} } as TrpcContext;
  });
  afterAll(async () => { state.db = null; await pool?.end(); });
  async function fixture(kind: "asset" | "custody") {
    const code = `QA-${randomUUID()}`;
    const result = kind === "asset"
      ? await db.insert(assets).values({ assetName: "أصل اختبار معزول", assetCode: code, status: "ACTIVE", quantity: 1 })
      : await db.insert(custodyItems).values({ name: "عهدة اختبار معزول", code, status: "ACTIVE", quantity: 1 });
    return Number(result[0].insertId);
  }
  it("simultaneous requests for one record return exactly one archived number", async () => {
    const id = await fixture("asset"), caller = inventoryRouter.createCaller(ctx).assets;
    const results = await Promise.all([caller.handover({ id }), caller.handover({ id })]);
    expect(results[0].id).toBe(results[1].id);
    expect(parseHandoverSnapshot(results[0].snapshot)?.newData.documentCode).toBe(parseHandoverSnapshot(results[1].snapshot)?.newData.documentCode);
    const documents = await db.select().from(archiveDocuments).where(eq(archiveDocuments.sourceKey, `handover:asset:${id}`));
    expect(documents).toHaveLength(1);
    const [settings] = await db.select().from(appSettings).where(eq(appSettings.id, 1));
    expect(settings.handoverSequence).toBe(1);
  });
  it("different inventory types share one counter without duplicate numbers", async () => {
    const assetId = await fixture("asset"), custodyId = await fixture("custody");
    const caller = inventoryRouter.createCaller(ctx);
    const docs = await Promise.all([caller.assets.handover({ id: assetId }), caller.custody.handover({ id: custodyId })]);
    const codes = docs.map(doc => parseHandoverSnapshot(doc.snapshot)!.newData.documentCode);
    expect(new Set(codes).size).toBe(2);
    expect(codes.map(code => Number(code.split("-").at(-1))).sort()).toEqual([2, 3]);
    const [settings] = await db.select().from(appSettings).where(eq(appSettings.id, 1));
    expect(settings.handoverSequence).toBe(3);
  });
});
