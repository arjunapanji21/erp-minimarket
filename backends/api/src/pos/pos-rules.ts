/**
 * Aturan murni (tanpa I/O) untuk validasi penjualan POS di master.
 * Dipisah agar mudah diuji dan dipakai ulang (B15/B19/B21).
 */

export type EntityLike = Record<string, unknown>;

export type UnitResolution = { unit: string; factor: number; unitPrice: number };

function finite(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function basePriceOf(item: EntityLike): number {
  return Math.max(0, finite(item.sellPrice ?? item.price));
}

/** Satuan dasar atau konversi terdaftar; null = satuan tidak dikenal (B19). */
export function resolveUnit(item: EntityLike, rawUnit: unknown): UnitResolution | null {
  const baseUnit = String(item.unit ?? "").trim();
  const requested = String(rawUnit ?? "").trim();
  const base = basePriceOf(item);
  if (!requested || requested.toLowerCase() === baseUnit.toLowerCase()) {
    return { unit: baseUnit || requested, factor: 1, unitPrice: base };
  }
  const conversions = Array.isArray(item.conversions) ? item.conversions : [];
  for (const raw of conversions) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as { unit?: unknown; factorToBase?: unknown; sellPrice?: unknown };
    if (String(row.unit ?? "").trim().toLowerCase() !== requested.toLowerCase()) continue;
    const factor = Number(row.factorToBase);
    if (!Number.isFinite(factor) || factor <= 0) return null;
    const convPrice = finite(row.sellPrice);
    return {
      unit: String(row.unit ?? requested).trim(),
      factor,
      unitPrice: convPrice > 0 ? convPrice : base * factor,
    };
  }
  return null;
}

export function roundTo(value: number, fractionDigits: number): number {
  const f = 10 ** Math.max(0, Math.min(4, Math.floor(fractionDigits)));
  return Math.round(value * f) / f;
}

/** Toleransi pembulatan (Rupiah) saat membandingkan angka klien vs server. */
export const MONEY_TOLERANCE = 1;

export function nearlyEqual(a: number, b: number, tolerance = MONEY_TOLERANCE): boolean {
  return Math.abs(a - b) <= tolerance;
}

export const APPROVER_ROLES = new Set(["supervisor", "manager", "owner", "admin", "superadmin"]);
export const ALL_POS_ROLES = new Set([
  "cashier",
  "supervisor",
  "manager",
  "owner",
  "admin",
  "superadmin",
]);

export function isApproverRole(role: unknown): boolean {
  const r = String(role ?? "").trim().toLowerCase();
  return APPROVER_ROLES.has(r) || r.includes("supervisor");
}
