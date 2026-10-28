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
  /** Belanja (Rp) untuk 1 poin dasar. */
  spendPerPoint: number
  /** Nilai 1 poin (Rp) saat ditukar menjadi potongan. */
  pointValue: number
  tiers: LoyaltyTier[]
}

export const DEFAULT_LOYALTY_CONFIG: LoyaltyConfig = {
  spendPerPoint: 10_000,
  pointValue: 100,
  tiers: [
    { value: "bronze", label: "Bronze", minLifetimeSpend: 0, earnMultiplier: 1 },
    { value: "silver", label: "Silver", minLifetimeSpend: 1_000_000, earnMultiplier: 1.25 },
    { value: "gold", label: "Gold", minLifetimeSpend: 5_000_000, earnMultiplier: 1.5 },
    { value: "platinum", label: "Platinum", minLifetimeSpend: 20_000_000, earnMultiplier: 2 },
  ],
}

function positive(value: unknown, fallback: number): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

/** Normalisasi konfigurasi (nilai rusak → default; tier urut naik, bronze selalu 0). */
export function normalizeLoyaltyConfig(raw: unknown): LoyaltyConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<LoyaltyConfig>
  const byValue = new Map((Array.isArray(r.tiers) ? r.tiers : []).map((t) => [t?.value, t]))
  const tiers = DEFAULT_LOYALTY_CONFIG.tiers.map((def) => {
    const t = byValue.get(def.value)
    return {
      value: def.value,
      label: def.label,
      minLifetimeSpend: def.value === "bronze" ? 0 : Math.max(0, Number(t?.minLifetimeSpend ?? def.minLifetimeSpend) || def.minLifetimeSpend),
      earnMultiplier: positive(t?.earnMultiplier, def.earnMultiplier),
    }
  })
  return {
    spendPerPoint: positive(r.spendPerPoint, DEFAULT_LOYALTY_CONFIG.spendPerPoint),
    pointValue: positive(r.pointValue, DEFAULT_LOYALTY_CONFIG.pointValue),
    tiers,
  }
}

export function loyaltyTierForSpend(lifetimeSpend: number, config: LoyaltyConfig): MemberTier {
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
  const base = Math.max(0, amount) / config.spendPerPoint
  return Math.floor(base * loyaltyTierConfig(tier, config).earnMultiplier + 1e-9)
}

export function loyaltyRedeemValue(points: number, config: LoyaltyConfig): number {
  return Math.round(Math.max(0, Math.floor(points)) * config.pointValue)
}
