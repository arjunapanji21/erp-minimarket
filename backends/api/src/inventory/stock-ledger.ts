import type { EntityRow } from "../database";

/**
 * Mutasi stok dari back office (E06): Penerimaan Barang (GR), penyesuaian,
 * stok opname, produksi, pengiriman SO. Klien menulis baris `stock_movements`
 * (riwayat, append-only) dan qty Item Master di server TIDAK pernah ditimpa
 * dari snapshot klien (lihat entities/sync). Server menerapkan setiap baris
 * mutasi BARU sebagai delta ke `inventory.quantity` di master — tepat sekali,
 * terserialisasi bersama penjualan POS — sehingga penjualan yang terjadi di
 * antaranya tetap terhitung.
 */
export const STOCK_MOVEMENTS = "stock_movements";
/** Koleksi internal: satu baris per mutasi yang sudah diterapkan (idempotensi + audit). */
export const STOCK_LEDGER = "_stock_ledger";

/** Arah efek ke stok global per tipe mutasi (transfer antar lokasi = 0). */
const DIRECTION: Record<string, 1 | -1 | "signed"> = {
  purchase_in: 1,
  production_in: 1,
  purchase_out: -1,
  production_out: -1,
  sales_out: -1,
  /** Void/refund/retur POS: stok kembali (E10). */
  sales_return_in: 1,
  adjustment: "signed",
};

export type StockDelta = { itemId: string; delta: number; type: string };

/** Delta stok global dari satu baris `stock_movements`, atau null bila tidak berefek. */
export function stockDeltaOf(row: EntityRow | null | undefined): StockDelta | null {
  if (!row || typeof row !== "object") return null;
  // Dokumen transfer (`_kind: "transfer"`) bukan mutasi stok.
  if (row._kind !== undefined && row._kind !== "movement") return null;
  if (row.deletedAt) return null;
  const type = String(row.type ?? "");
  const direction = DIRECTION[type];
  if (!direction) return null;
  const itemId = typeof row.itemId === "string" ? row.itemId.trim() : "";
  if (!itemId) return null;
  const quantity = Number(row.quantity);
  if (!Number.isFinite(quantity) || quantity === 0) return null;
  const delta = direction === "signed" ? quantity : direction * Math.abs(quantity);
  return { itemId, delta, type };
}
