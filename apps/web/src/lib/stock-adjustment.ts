/**
 * E06: perubahan qty Item Master dari back office (dialog Sesuaikan stok,
 * edit qty di form item, impor CSV mode update) harus menjadi baris mutasi
 * `adjustment` — master menerapkan delta-nya ke stok. Snapshot qty dari klien
 * tidak pernah menimpa qty master (penjualan kasir di antaranya tetap aman).
 * Murni (tanpa I/O) agar bisa diuji di Node: scripts/stock-adjustment-self-check.ts.
 */
export type QtyItem = { id: string; sku: string; name: string; unit: string; quantity: number }

export type AdjustmentLine = {
  itemId: string
  sku: string
  name: string
  unit: string
  /** Delta bertanda (sesudah − sebelum), dalam satuan dasar. */
  quantity: number
}

/** Baris penyesuaian untuk item yang SUDAH ada dan qty-nya berubah. Item baru/terhapus diabaikan. */
export function quantityAdjustmentLines(before: QtyItem[], after: QtyItem[]): AdjustmentLine[] {
  const prev = new Map(before.map((item) => [item.id, item]))
  const lines: AdjustmentLine[] = []
  for (const item of after) {
    const old = prev.get(item.id)
    if (!old) continue
    const delta = (Number(item.quantity) || 0) - (Number(old.quantity) || 0)
    if (!Number.isFinite(delta) || delta === 0) continue
    lines.push({ itemId: item.id, sku: item.sku, name: item.name, unit: item.unit, quantity: delta })
  }
  return lines
}

/** Jenis mutasi yang mengurangi stok (tanda "−" di riwayat mutasi). */
const OUTFLOW_TYPES = new Set(["transfer_out", "sales_out", "production_out", "purchase_out"])

/** Tanda qty untuk tampilan riwayat mutasi: penyesuaian mengikuti tanda selisih. */
export function movementQtySign(type: string, quantity: number): "+" | "−" {
  if (type === "adjustment") return quantity < 0 ? "−" : "+"
  return OUTFLOW_TYPES.has(type) ? "−" : "+"
}
