/** Quantity formatting shared by the stock ledger pages (id-ID thousand separators). */

const QTY_FORMAT = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 3 })

/** Thousand-separated quantity (id-ID): 12.345 / 1,5. */
export function formatStockQty(value: number): string {
  return QTY_FORMAT.format(value)
}

/** Signed quantity with a real minus sign: +12 / −3 / 0. */
export function formatSignedStockQty(value: number): string {
  if (value === 0) return "0"
  return `${value > 0 ? "+" : "−"}${QTY_FORMAT.format(Math.abs(value))}`
}
