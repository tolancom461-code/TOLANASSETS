import { and, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  assets,
  branches,
  custodyItems,
  departments,
  employees,
  locations,
} from "../drizzle/schema";
import { remainingQuantity } from "../shared/inventoryQuantity";
import { amount, money } from "../shared/depreciation";
import { operatorProcedure } from "./_core/trpc";
import { getDb } from "./db";
import { readDocumentIdentity } from "./documentIdentity";

const recipient = {
  id: employees.id,
  name: employees.fullName,
  code: employees.code,
  fingerprintId: employees.fingerprintId,
};

export const receiptEmployees = operatorProcedure.query(async () => {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
  return db
    .select(recipient)
    .from(employees)
    .orderBy(employees.fullName, employees.id);
});

// A read-only report of current assignments, independent of original handover documents.
export const groupReceipt = operatorProcedure
  .input(z.object({ employeeId: z.number().int().positive() }))
  .query(async ({ input }) => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    return db.transaction(async tx => {
      const [employee] = await tx
        .select(recipient)
        .from(employees)
        .where(eq(employees.id, input.employeeId))
        .limit(1);
      if (!employee)
        throw new TRPCError({ code: "NOT_FOUND", message: "الموظف غير موجود" });

      async function assigned(kind: "asset" | "custody") {
        const table = kind === "asset" ? assets : custodyItems;
        const rows = await tx
          .select({
            id: table.id,
            code: kind === "asset" ? assets.assetCode : custodyItems.code,
            name: kind === "asset" ? assets.assetName : custodyItems.name,
            quantity: table.quantity,
            excludedQuantity: table.excludedQuantity,
            warrantyReplacedQuantity: table.warrantyReplacedQuantity,
            assetValue: table.assetValue,
            condition: table.condition,
            notes: table.notes,
            photo: table.assetImagePath,
            invoice: table.invoiceImagePath,
            location: locations.name,
            department: departments.name,
            branch: branches.name,
          })
          .from(table)
          .leftJoin(departments, eq(table.departmentId, departments.id))
          .leftJoin(branches, eq(departments.branchId, branches.id))
          .leftJoin(locations, eq(table.locationId, locations.id))
          .where(
            and(eq(table.assignedTo, employee.id), eq(table.status, "ACTIVE"))
          )
          .orderBy(table.id);

        return rows.flatMap(
          ({
            assetValue,
            quantity,
            excludedQuantity,
            warrantyReplacedQuantity,
            ...row
          }) => {
            const count = remainingQuantity({
              quantity,
              excludedQuantity,
              warrantyReplacedQuantity,
            });
            if (count <= 0) return [];
            const price = money(assetValue ?? "0");
            return [
              {
                ...row,
                kind,
                count,
                price: amount(price),
                total: amount(price * BigInt(count)),
              },
            ];
          }
        );
      }

      const rows = [
        ...(await assigned("asset")),
        ...(await assigned("custody")),
      ];
      return {
        employee,
        rows,
        identity: await readDocumentIdentity(tx),
        asOf: new Date().toISOString(),
      };
    });
  });
