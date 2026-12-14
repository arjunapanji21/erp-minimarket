/**
 * Pencarian riwayat nota POS berdasarkan nomor struk (tanpa dependensi storage; murni).
 * Cocok juga dengan nomor nota asal pada nota tukar barang (`exchangeFromSaleNo`).
 */
import type { PosSaleRecord } from "@/lib/pos-sales-store"

function norm(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase()
}

export function saleMatchesReceiptQuery(
  sale: Pick<PosSaleRecord, "saleNo" | "exchangeFromSaleNo">,
  query: string,
): boolean {
  const q = norm(query)
  if (!q) return true
  return norm(sale.saleNo).includes(q) || norm(sale.exchangeFromSaleNo).includes(q)
}

/** Keeps the original order; empty query returns the input unchanged. */
export function filterSalesByReceiptQuery<T extends Pick<PosSaleRecord, "saleNo" | "exchangeFromSaleNo">>(
  sales: readonly T[],
  query: string,
): T[] {
  if (!norm(query)) return sales as T[]
  return sales.filter((s) => saleMatchesReceiptQuery(s, query))
}
