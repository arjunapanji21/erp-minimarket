/**
 * Nota yang menunjuk shiftId yang tidak ada di pos_shifts.
 * Perbaikan hanya menambah shift penanda "perlu hitung" — qty, uang, dan shiftId nota tidak diubah.
 */
import { randomUUID } from "node:crypto";
import { putAndLog, type DataStore, type EntityRow } from "../database";
import { SHIFT_NEEDS_COUNT } from "../pos/shift-status";

const ORIGIN = "system-orphan-shift";

export type OrphanSaleRef = {
  saleNo: string;
  shiftId: string;
  registerCode: string;
  cashierUsername: string;
  cashierName: string;
  completedAt: string;
  deviceId: string;
};

function text(value: unknown, fallback = ""): string {
  const s = String(value ?? "").trim();
  return s || fallback;
}

/** Nota non-hapus yang shift-nya tidak ada, diurutkan dari yang paling awal. */
export function collectOrphanSales(sales: EntityRow[], shiftIds: Set<string>): OrphanSaleRef[] {
  const out: OrphanSaleRef[] = [];
  for (const sale of sales) {
    if (sale.deletedAt) continue;
    const shiftId = text(sale.shiftId);
    if (!shiftId || shiftIds.has(shiftId)) continue;
    out.push({
      saleNo: text(sale.saleNo),
      shiftId,
      registerCode: text(sale.registerCode, "OFFLINE"),
      cashierUsername: text(sale.cashierUsername, "kasir"),
      cashierName: text(sale.cashierName, text(sale.cashierUsername, "Kasir")),
      completedAt: text(sale.completedAt),
      deviceId: text(sale.deviceId, text(sale.originDeviceId, ORIGIN)),
    });
  }
  out.sort((a, b) => a.completedAt.localeCompare(b.completedAt));
  return out;
}

/** Satu shift penanda per shiftId, memakai nota paling awal di kelompok itu. */
export function markerSeeds(orphans: OrphanSaleRef[]): OrphanSaleRef[] {
  const first = new Map<string, OrphanSaleRef>();
  for (const row of orphans) {
    if (!first.has(row.shiftId)) first.set(row.shiftId, row);
  }
  return [...first.values()];
}

/**
 * #132: cari nota yatim tanpa memuat seluruh pos_sales ke memori (SQLite: filter di SQL,
 * hanya baris yatim yang di-parse). Store lain: jalur lama.
 */
export async function findOrphanSales(db: DataStore): Promise<OrphanSaleRef[]> {
  if (db.filePath?.() && db.query) {
    const rows = await db.query(
      `SELECT data FROM entities
        WHERE collection = 'pos_sales' AND deleted_at IS NULL
          AND COALESCE(json_extract(data, '$.shiftId'), '') <> ''
          AND json_extract(data, '$.shiftId') NOT IN (SELECT id FROM entities WHERE collection = 'pos_shifts')`,
    );
    const sales = rows.map((row) => JSON.parse(String(row.data)) as EntityRow);
    return collectOrphanSales(sales, new Set());
  }
  const shiftIds = new Set((await db.find("pos_shifts", {}, { includeDeleted: true })).map((row) => String(row.id)));
  return collectOrphanSales(await db.find("pos_sales", {}, { includeDeleted: false }), shiftIds);
}

export async function applyOrphanShiftRepair(db: DataStore): Promise<{ shiftsCreated: number; salesLinked: number }> {
  const shiftIds = new Set((await db.find("pos_shifts", {}, { includeDeleted: true })).map((row) => String(row.id)));
  const orphans = await findOrphanSales(db);
  const seeds = markerSeeds(orphans);
  const now = new Date().toISOString();
  let shiftsCreated = 0;
  for (const seed of seeds) {
    if (shiftIds.has(seed.shiftId)) continue;
    const openedAt = seed.completedAt || now;
    const row: EntityRow = {
      id: seed.shiftId,
      createdAt: now,
      updatedAt: now,
      version: 1,
      deletedAt: null,
      originDeviceId: ORIGIN,
      registerCode: seed.registerCode,
      deviceId: seed.deviceId,
      cashierUsername: seed.cashierUsername,
      cashierName: seed.cashierName,
      openingCash: 0,
      // Never counted: not "closed" (that would read as counted with a zero variance).
      status: SHIFT_NEEDS_COUNT,
      needsCount: true,
      openedAt,
      closedAt: null,
      offlineReplay: true,
      note: "Dibuat otomatis dari nota yang menunjuk shift yang belum ada di master; perlu hitung kas",
    };
    await putAndLog(db, "pos_shifts", row, {
      changeId: randomUUID(),
      collection: "pos_shifts",
      entityId: seed.shiftId,
      operation: "insert",
      payload: row,
      version: 1,
      originDeviceId: ORIGIN,
      changedAt: now,
    });
    shiftIds.add(seed.shiftId);
    shiftsCreated += 1;
  }
  return { shiftsCreated, salesLinked: orphans.length };
}
