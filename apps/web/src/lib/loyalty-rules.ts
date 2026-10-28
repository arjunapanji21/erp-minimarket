/** Aturan loyalti murni (tanpa storage) — E07, skala Rupiah. */
export type MemberTier = "bronze" | "silver" | "gold" | "platinum"

export type LoyaltyTier = {
  value: MemberTier
  label: string
  /** Total belanja seumur member minimum untuk tier ini (Rp). */
  minLifetimeSpend: number
  /** Pengali poin yang diperoleh per transaksi. */
  earnMultiplier: number
}

export type LoyaltyConfig = {
  /**
   * r8: program loyalti aktif hanya setelah owner menyimpan aturannya sendiri.
   * false = "belum diatur": tidak ada poin diperoleh/ditukar (poin member lama tetap tersimpan).
   */
  configured: boolean
  /** Belanja (Rp) untuk 1 poin dasar. */
  spendPerPoint: number
  /** Nilai 1 poin (Rp) saat ditukar menjadi potongan. */
  pointValue: number
  tiers: LoyaltyTier[]
}

/**
 * Contoh angka untuk mengisi form saat owner pertama kali mengatur — BUKAN aturan aktif.
 * Juga nilai seed lama (sebelum r8) yang dipakai untuk migrasi ke "belum diatur".
 */
export const LOYALTY_TEMPLATE: Omit<LoyaltyConfig, "configured"> = {
  spendPerPoint: 10_000,
  pointValue: 100,
  tiers: [
    { value: "bronze", label: "Bronze", minLifetimeSpend: 0, earnMultiplier: 1 },
    { value: "silver", label: "Silver", minLifetimeSpend: 1_000_000, earnMultiplier: 1.25 },
    { value: "gold", label: "Gold", minLifetimeSpend: 5_000_000, earnMultiplier: 1.5 },
    { value: "platinum", label: "Platinum", minLifetimeSpend: 20_000_000, earnMultiplier: 2 },
  ],
}

/** Default r8: program loyalti belum diatur. */
export const DEFAULT_LOYALTY_CONFIG: LoyaltyConfig = { configured: false, ...LOYALTY_TEMPLATE }

/** Konfigurasi tersimpan tanpa penanda yang persis sama dengan seed lama → belum pernah diubah pengguna. */
function isLegacySeed(r: Partial<LoyaltyConfig>): boolean {
  if (Number(r.spendPerPoint) !== LOYALTY_TEMPLATE.spendPerPoint || Number(r.pointValue) !== LOYALTY_TEMPLATE.pointValue) return false
  const tiers = Array.isArray(r.tiers) ? r.tiers : []
  return LOYALTY_TEMPLATE.tiers.every((def) => {
    const t = tiers.find((x) => x?.value === def.value)
    return !t || (Number(t.minLifetimeSpend) === def.minLifetimeSpend && Number(t.earnMultiplier) === def.earnMultiplier)
  })
}

function positive(value: unknown, fallback: number): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

/** Normalisasi konfigurasi (nilai rusak → default; tier urut naik, bronze selalu 0). */
export function normalizeLoyaltyConfig(raw: unknown): LoyaltyConfig {
  const hasRaw = Boolean(raw && typeof raw === "object" && Object.keys(raw as object).length > 0)
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<LoyaltyConfig>
  // Migrasi idempoten: tanpa penanda → aktif hanya bila nilainya berbeda dari seed lama.
  const configured = typeof r.configured === "boolean" ? r.configured : hasRaw && !isLegacySeed(r)
  const byValue = new Map((Array.isArray(r.tiers) ? r.tiers : []).map((t) => [t?.value, t]))
  const tiers = LOYALTY_TEMPLATE.tiers.map((def) => {
    const t = byValue.get(def.value)
    return {
      value: def.value,
      label: def.label,
      minLifetimeSpend: def.value === "bronze" ? 0 : Math.max(0, Number(t?.minLifetimeSpend ?? def.minLifetimeSpend) || def.minLifetimeSpend),
      earnMultiplier: positive(t?.earnMultiplier, def.earnMultiplier),
    }
  })
  return {
    configured,
    spendPerPoint: positive(r.spendPerPoint, LOYALTY_TEMPLATE.spendPerPoint),
    pointValue: positive(r.pointValue, LOYALTY_TEMPLATE.pointValue),
    tiers,
  }
}

export function loyaltyTierForSpend(lifetimeSpend: number, config: LoyaltyConfig): MemberTier {
  if (!config.configured) return "bronze"
  let tier: MemberTier = "bronze"
  for (const entry of config.tiers) {
    if (lifetimeSpend >= entry.minLifetimeSpend) tier = entry.value
  }
  return tier
}

export function loyaltyTierConfig(tier: MemberTier, config: LoyaltyConfig): LoyaltyTier {
  return config.tiers.find((entry) => entry.value === tier) ?? config.tiers[0]
}

export function loyaltyPointsEarned(amount: number, tier: MemberTier, config: LoyaltyConfig): number {
  if (!config.configured) return 0
  const base = Math.max(0, amount) / config.spendPerPoint
  return Math.floor(base * loyaltyTierConfig(tier, config).earnMultiplier + 1e-9)
}

export function loyaltyRedeemValue(points: number, config: LoyaltyConfig): number {
  if (!config.configured) return 0
  return Math.round(Math.max(0, Math.floor(points)) * config.pointValue)
}
