/**
 * Goods receipt (`goods_receipts`) discounts — server mirror of apps/web/src/lib/gr-discount.ts.
 *
 * - Line discount: `discountKind` "percent" (% of qty × unit cost) or "fixed" (Rp off the line).
 * - Final discount on the document: same fields, applied after line discounts, before PPN.
 * - FIFO actual cost: each line's cost = line value − line discount − its pro-rata share of the
 *   final discount (by value after line discount, whole cents, largest remainder so the shares
 *   sum exactly). The client sends that cost per base unit on the GR `purchase_in` movement.
 *
 * Old documents have no discount fields: they read as 0 and pass validation unchanged.
 */
import type { EntityRow } from "../database";

export const GOODS_RECEIPTS = "goods_receipts";

export type GrDiscountKind = "percent" | "fixed";

type DiscountLine = { receivedQty?: unknown; unitCost?: unknown; discountKind?: unknown; discountValue?: unknown; description?: unknown };

export type GrDiscountTotals = {
  lines: Array<{ gross: number; lineDiscount: number; afterLine: number; globalShare: number; net: number; netUnitCost: number | undefined }>;
  subtotal: number;
  lineDiscountTotal: number;
  afterLineDiscount: number;
  globalDiscount: number;
  netTotal: number;
};

const cents = (value: number): number => Math.round(value * 100) / 100;

export function grDiscountAmount(base: number, kind: unknown, value: unknown): number {
  const b = Math.max(0, Number(base) || 0);
  const v = Math.max(0, Number(value) || 0);
  if (b <= 0 || v <= 0) return 0;
  if (kind === "fixed") return cents(Math.min(v, b));
  return cents((b * Math.min(100, v)) / 100);
}

/** Pro-rata split in whole cents; shares sum exactly to `total` (capped at Σ weights). */
export function allocateProRata(total: number, weights: number[]): number[] {
  const w = weights.map((x) => Math.max(0, Math.round((Number(x) || 0) * 100)));
  const sum = w.reduce((s, x) => s + x, 0);
  const totalCents = Math.min(sum, Math.max(0, Math.round((Number(total) || 0) * 100)));
  if (sum <= 0 || totalCents <= 0) return weights.map(() => 0);
  const exact = w.map((x) => (totalCents * x) / sum);
  const shares = exact.map((x) => Math.floor(x));
  let left = totalCents - shares.reduce((s, x) => s + x, 0);
  const order = exact
    .map((x, i) => ({ i, frac: x - Math.floor(x), weight: w[i] ?? 0 }))
    .filter((r) => r.weight > 0)
    .sort((a, b) => b.frac - a.frac || b.weight - a.weight || a.i - b.i);
  for (let k = 0; left > 0 && order.length > 0; k = (k + 1) % order.length) {
    const idx = order[k]!.i;
    if ((shares[idx] ?? 0) < (w[idx] ?? 0)) {
      shares[idx] = (shares[idx] ?? 0) + 1;
      left -= 1;
    }
  }
  return shares.map((x) => x / 100);
}

export function computeGrDiscountTotals(input: { lines: DiscountLine[]; discountKind?: unknown; discountValue?: unknown }): GrDiscountTotals {
  const partial = input.lines.map((line) => {
    const qty = Math.max(0, Number(line.receivedQty) || 0);
    const gross = cents(qty * Math.max(0, Number(line.unitCost) || 0));
    const lineDiscount = grDiscountAmount(gross, line.discountKind, line.discountValue);
    return { qty, gross, lineDiscount, afterLine: cents(gross - lineDiscount) };
  });
  const afterLineDiscount = cents(partial.reduce((s, l) => s + l.afterLine, 0));
  const globalDiscount = grDiscountAmount(afterLineDiscount, input.discountKind, input.discountValue);
  const shares = allocateProRata(globalDiscount, partial.map((l) => l.afterLine));
  return {
    lines: partial.map((l, i) => {
      const raw = input.lines[i] ?? {};
      const globalShare = shares[i] ?? 0;
      const net = cents(l.afterLine - globalShare);
      const cost = Number(raw.unitCost);
      const hasCost = raw.unitCost != null && Number.isFinite(cost);
      const netUnitCost = !hasCost
        ? undefined
        : (l.lineDiscount === 0 && globalShare === 0) || l.qty <= 0
          ? Math.max(0, cost)
          : net / l.qty;
      return { gross: l.gross, lineDiscount: l.lineDiscount, afterLine: l.afterLine, globalShare, net, netUnitCost };
    }),
    subtotal: cents(partial.reduce((s, l) => s + l.gross, 0)),
    lineDiscountTotal: cents(partial.reduce((s, l) => s + l.lineDiscount, 0)),
    afterLineDiscount,
    globalDiscount,
    netTotal: cents(afterLineDiscount - globalDiscount),
  };
}

function discountError(kind: unknown, value: unknown, base: number, label: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  const v = Number(value);
  if (!Number.isFinite(v) || v < 0) return `${label} tidak boleh negatif`;
  if (kind !== undefined && kind !== null && kind !== "percent" && kind !== "fixed") return `${label}: jenis diskon tidak dikenal`;
  if (kind === "fixed" && v > base + 0.005) return `${label} melebihi nilai`;
  if (kind !== "fixed" && v > 100) return `${label} maksimal 100%`;
  return null;
}

/** Validation message for a `goods_receipts` row, or null (old rows without discounts pass). */
export function validateGrDiscountRow(row: EntityRow | Record<string, unknown> | null | undefined): string | null {
  if (!row || typeof row !== "object") return null;
  const lines = Array.isArray(row.lines) ? (row.lines as DiscountLine[]) : [];
  for (const line of lines) {
    if (!line || typeof line !== "object") continue;
    const gross = cents(Math.max(0, Number(line.receivedQty) || 0) * Math.max(0, Number(line.unitCost) || 0));
    const name = typeof line.description === "string" && line.description.trim() ? line.description.trim() : "baris";
    const err = discountError(line.discountKind, line.discountValue, gross, `Diskon "${name}"`);
    if (err) return err;
  }
  const { afterLineDiscount } = computeGrDiscountTotals({ lines: lines.filter((l) => l && typeof l === "object") });
  return discountError(row.discountKind, row.discountValue, afterLineDiscount, "Diskon akhir");
}
