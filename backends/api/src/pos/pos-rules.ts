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

/**
 * HPP satu satuan jual. Nilai klien yang sudah > 0 dipertahankan.
 * Kosong diisi dari HPP dasar (valuasi) × faktor satuan (1 lusin = 12 × HPP pcs).
 */
export function saleLineUnitCost(existing: unknown, baseUnitCost: number, factor: number): number {
  const current = Number(existing);
  if (Number.isFinite(current) && current > 0) return Math.round(current * 100) / 100;
  const base = Number(baseUnitCost);
  const f = Number(factor);
  if (!(base > 0) || !(f > 0)) return 0;
  return Math.round(base * f * 100) / 100;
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

/**
 * Riwayat harga singkat Item Master (Retest 5): saat master mengubah harga,
 * slave yang cache-nya belum segar (atau offline) masih menjual dengan harga
 * lama. Penjualan itu sudah dibayar pelanggan — jangan ditolak (422 → dead
 * letter = nota hilang di master); terima dengan pengecualian bila harganya
 * sama dengan harga yang berlaku sesaat sebelum perubahan.
 */
export const PRICE_HISTORY_MAX = 5;
export const STALE_PRICE_WINDOW_MS = 30 * 60_000;

type PriceSnapshot = { sellPrice: number; conversions: unknown[]; until: string };

function pricingKey(item: EntityLike): string {
  const conv = Array.isArray(item.conversions) ? item.conversions : [];
  return JSON.stringify([
    basePriceOf(item),
    conv.map((c) => {
      const r = (c ?? {}) as Record<string, unknown>;
      return [String(r.unit ?? ""), finite(r.factorToBase), finite(r.sellPrice)];
    }),
  ]);
}

/** Bila harga berubah, sisipkan harga lama ke `priceHistory` (maks 5). */
export function withPriceHistory(
  existing: EntityLike,
  next: EntityLike,
  nowIso: string,
): EntityLike {
  if (pricingKey(existing) === pricingKey(next)) return next;
  const prev = Array.isArray(existing.priceHistory) ? (existing.priceHistory as PriceSnapshot[]) : [];
  const snap: PriceSnapshot = {
    sellPrice: basePriceOf(existing),
    conversions: Array.isArray(existing.conversions) ? existing.conversions : [],
    until: nowIso,
  };
  return { ...next, priceHistory: [snap, ...prev].slice(0, PRICE_HISTORY_MAX) };
}

/**
 * Harga klien cocok dengan harga lama yang masih berlaku dalam jendela
 * STALE_PRICE_WINDOW_MS sebelum penjualan (cache slave basi), atau tidak.
 */
export function matchesRecentPrice(
  item: EntityLike,
  rawUnit: unknown,
  unitPrice: number,
  completedAtMs: number,
): number | null {
  const history = Array.isArray(item.priceHistory) ? (item.priceHistory as PriceSnapshot[]) : [];
  const saleAt = Number.isFinite(completedAtMs) ? completedAtMs : Date.now();
  for (const h of history) {
    const until = Date.parse(String(h?.until ?? ""));
    if (!Number.isFinite(until) || until < saleAt - STALE_PRICE_WINDOW_MS) continue;
    const unit = resolveUnit({ ...item, sellPrice: h.sellPrice, conversions: h.conversions }, rawUnit);
    if (unit && unitPrice >= unit.unitPrice - 0.5) return unit.unitPrice;
  }
  return null;
}
