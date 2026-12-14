/**
 * Discount input that accepts either a percent (% of a base) or a fixed nominal amount (Rp).
 * The nominal amount is always what gets stored/submitted; percent is only an input convenience.
 * Pure module (no storage, no React).
 */

export type DiscountInputMode = "percent" | "fixed"

function cents(value: number): number {
  return Math.round(value * 100) / 100
}

/** Parse the raw text of a discount field. Empty = 0; invalid or negative = null. */
export function parseDiscountInput(raw: string): number | null {
  if (raw.trim() === "") return 0
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return null
  return n
}

/** Clamp the typed value: percent to 0..100, nominal to 0..base. */
export function clampDiscountValue(base: number, mode: DiscountInputMode, value: number): number {
  const v = Number.isFinite(value) ? Math.max(0, value) : 0
  if (mode === "percent") return Math.min(100, v)
  return Math.min(v, Math.max(0, Number(base) || 0))
}

/** Nominal discount (Rp) for `value` in `mode` against `base`; always within 0..base. */
export function discountAmountFor(base: number, mode: DiscountInputMode, value: number): number {
  const b = Math.max(0, Number(base) || 0)
  const v = clampDiscountValue(b, mode, value)
  if (b <= 0 || v <= 0) return 0
  const amount = mode === "percent" ? (b * v) / 100 : v
  return cents(Math.min(amount, b))
}
