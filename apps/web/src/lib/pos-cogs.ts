/** #193: cost-of-goods maths for POS sales (pure, no storage). */
import type { PosSaleRecord } from "@/lib/pos-sales-store"

const cents = (n: number) => Math.round(n * 100)

/** Σ qty × unitCost over the lines (optionally only the returned quantities). */
export function saleCostCents(
  sale: Pick<PosSaleRecord, "lines" | "returnedQuantities" | "status">,
  mode: "sold" | "returned",
): number {
  let total = 0
  sale.lines.forEach((line, i) => {
    const unitCost = Number(line.unitCost) || 0
    if (unitCost <= 0) return
    const qty = Number(line.quantity) || 0
    const returned = Number(sale.returnedQuantities?.[i]) || 0
    const q =
      mode === "sold"
        ? qty
        : sale.status === "voided" || sale.status === "refunded"
          ? qty
          : Math.min(qty, returned)
    total += cents(unitCost * q)
  })
  return total
}
