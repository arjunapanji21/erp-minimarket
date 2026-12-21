import { BadRequestException } from "@nestjs/common";
import type { DataStore } from "../database";

/**
 * Cek-id read-only untuk pemulihan failover: klien mengirim id transaksi dari jurnal "sent" miliknya,
 * master menjawab id mana yang TIDAK ada (atau belum mencapai keadaan yang dikirim klien).
 * Tidak menulis apa pun dan tidak mengubah data.
 */

export const MISSING_CHECK_MAX_IDS = 1000;

export type MissingRecordsInput = {
  sales?: unknown;
  returns?: unknown;
  cashMovements?: unknown;
  shifts?: unknown;
  /** Perubahan status nota: dianggap hilang bila nota tidak ada atau masih `completed`. */
  saleStatuses?: unknown;
  /** Penutupan shift: dianggap hilang bila shift tidak ada atau masih `open`. */
  closedShifts?: unknown;
};

export type MissingRecordsResult = {
  sales: string[];
  returns: string[];
  cashMovements: string[];
  shifts: string[];
  saleStatuses: string[];
  closedShifts: string[];
};

function ids(value: unknown, field: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new BadRequestException(`${field} harus berupa daftar id`);
  const out: string[] = [];
  for (const entry of value) {
    const id = typeof entry === "string" ? entry.trim() : "";
    if (!id) throw new BadRequestException(`${field} berisi id kosong`);
    out.push(id);
  }
  return out;
}

export async function findMissingRecords(db: Pick<DataStore, "get">, input: MissingRecordsInput | undefined): Promise<MissingRecordsResult> {
  const body = input ?? {};
  const sales = ids(body.sales, "sales");
  const returns = ids(body.returns, "returns");
  const cashMovements = ids(body.cashMovements, "cashMovements");
  const shifts = ids(body.shifts, "shifts");
  const saleStatuses = ids(body.saleStatuses, "saleStatuses");
  const closedShifts = ids(body.closedShifts, "closedShifts");
  const total = sales.length + returns.length + cashMovements.length + shifts.length + saleStatuses.length + closedShifts.length;
  if (total > MISSING_CHECK_MAX_IDS) throw new BadRequestException(`Maksimal ${MISSING_CHECK_MAX_IDS} id per permintaan`);

  const absent = async (collection: string, list: string[], missingWhen?: (row: Record<string, unknown>) => boolean): Promise<string[]> => {
    const out: string[] = [];
    for (const id of new Set(list)) {
      const row = await db.get(collection, id);
      if (!row || (missingWhen && missingWhen(row as Record<string, unknown>))) out.push(id);
    }
    return out;
  };

  return {
    sales: await absent("pos_sales", sales),
    returns: await absent("pos_returns", returns),
    cashMovements: await absent("pos_cash_movements", cashMovements),
    shifts: await absent("pos_shifts", shifts),
    saleStatuses: await absent("pos_sales", saleStatuses, (row) => row.status === "completed"),
    closedShifts: await absent("pos_shifts", closedShifts, (row) => row.status === "open"),
  };
}
