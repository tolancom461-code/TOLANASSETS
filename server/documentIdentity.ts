import { eq } from "drizzle-orm";
import { appSettings } from "../drizzle/schema";
import type { getDb } from "./db";

export async function readDocumentIdentity(db: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "select">) {
  const [settings] = await db.select({
    custodyOfficerName: appSettings.custodyOfficerName,
    systemName: appSettings.systemName,
    logoUrl: appSettings.logoUrl,
  }).from(appSettings).where(eq(appSettings.id, 1)).limit(1);
  return {
    custodyOfficerName: settings?.custodyOfficerName ?? "",
    systemName: settings?.systemName ?? "إدارة العهد والأصول",
    logoUrl: settings?.logoUrl ?? null,
  };
}
