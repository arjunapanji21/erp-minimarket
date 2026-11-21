import type { StockTakingStatus } from "@/lib/stock-taking-store"

export function stockTakingStatusLabel(
  status: StockTakingStatus,
  tx: (en: string, id: string) => string,
): string {
  if (status === "counting") return tx("Counting", "Sedang dihitung")
  if (status === "completed") return tx("Completed", "Selesai")
  if (status === "cancelled") return tx("Cancelled", "Dibatalkan")
  return tx("Draft", "Draft")
}

/**
 * Shared column template for counted lines: stacked card on narrow containers,
 * table row once the `lines` container is wide enough.
 */
export function stockOpnameRowGridClass(showSystemQty: boolean): string {
  return showSystemQty
    ? "@2xl/lines:grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_9rem_6rem]"
    : "@2xl/lines:grid-cols-[minmax(0,1fr)_5.5rem_6rem]"
}

/** Text label so the difference is not conveyed by color alone. */
export function varianceLabel(variance: number): string {
  if (variance > 0) return "Lebih"
  if (variance < 0) return "Kurang"
  return "Sesuai"
}
