import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { businessDate } from "@/lib/business-day"
import {
  DEFAULT_LOYALTY_CONFIG,
  loyaltyPointsEarned,
  loyaltyRedeemValue,
  loyaltyTierConfig,
  loyaltyTierForSpend,
  normalizeLoyaltyConfig,
  type LoyaltyConfig,
  type LoyaltyTier,
  type MemberTier,
} from "@/lib/loyalty-rules"
/**
 * Member loyalty POS (lokal): member berbasis nomor telepon dengan tier
 * otomatis dari total belanja seumur member, saldo poin, dan riwayat
 * kunjungan. Terpisah dari Customer Management (master pelanggan B2B di
 * Sales & CRM) karena member adalah pelanggan ritel program loyalitas.
 */

export const MEMBER_STORAGE_KEY = "starter.pos.members"
export const MEMBER_UPDATED_EVENT = "starter:members-updated"


export { DEFAULT_LOYALTY_CONFIG, normalizeLoyaltyConfig, type LoyaltyConfig, type LoyaltyTier, type MemberTier }
export type MemberStatus = "active" | "inactive"

/**
 * Aturan loyalti (E07) dalam Rupiah — dapat diatur owner di halaman Member,
 * tersinkron ke semua kasir (koleksi `loyalty_config`, hanya ditulis master).
 * Default minimarket: belanja Rp 10.000 = 1 poin, 1 poin = Rp 100 saat ditukar
 * (setara ~1% kembali), tier dari total belanja seumur member.
 */
export const LOYALTY_STORAGE_KEY = "starter.pos.loyalty"
export const LOYALTY_UPDATED_EVENT = "loyalty-config-changed"

export function loadLoyaltyConfig(): LoyaltyConfig {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(LOYALTY_STORAGE_KEY)
    return normalizeLoyaltyConfig(raw ? JSON.parse(raw) : null)
  } catch {
    return normalizeLoyaltyConfig(null)
  }
}

/** Simpan dari editor owner — menandai program loyalti sebagai "diatur pengguna" (r8). */
export function saveLoyaltyConfig(config: LoyaltyConfig): LoyaltyConfig {
  const next = normalizeLoyaltyConfig({ ...config, configured: config.configured !== false })
  localStorage.setItem(LOYALTY_STORAGE_KEY, JSON.stringify(next))
  try {
    window.dispatchEvent(new Event(LOYALTY_UPDATED_EVENT))
  } catch {
    /* non-browser */
  }
  syncStorageKeyToNest(LOYALTY_STORAGE_KEY, next)
  return next
}

/** Tier default (untuk tampilan); gunakan `loadLoyaltyConfig().tiers` untuk nilai aktif. */
export const MEMBER_TIERS = DEFAULT_LOYALTY_CONFIG.tiers

export function tierForSpend(lifetimeSpend: number, config: LoyaltyConfig = loadLoyaltyConfig()): MemberTier {
  return loyaltyTierForSpend(lifetimeSpend, config)
}

export function tierConfig(tier: MemberTier, config: LoyaltyConfig = loadLoyaltyConfig()): LoyaltyTier {
  return loyaltyTierConfig(tier, config)
}

export function tierLabel(tier: MemberTier): string {
  return tierConfig(tier).label
}

/** Poin diperoleh: floor(belanja / Rp per poin × pengali tier). */
export function pointsEarnedFor(amount: number, tier: MemberTier, config: LoyaltyConfig = loadLoyaltyConfig()): number {
  return loyaltyPointsEarned(amount, tier, config)
}

/** Nilai potongan (Rp, dibulatkan) untuk sejumlah poin. */
export function pointsRedeemValue(points: number, config: LoyaltyConfig = loadLoyaltyConfig()): number {
  return loyaltyRedeemValue(points, config)
}

export type Member = {
  id: string
  code: string
  name: string
  /** Nomor telepon ternormalisasi (hanya digit dan + di depan) — kunci pencarian POS. */
  phone: string
  email: string
  points: number
  lifetimePointsEarned: number
  lifetimeSpend: number
  visits: number
  joinedAt: string
  status: MemberStatus
  notes?: string
  updatedAt: string
}

export function memberTier(member: Member): MemberTier {
  return tierForSpend(member.lifetimeSpend)
}

function createMemberId(): string {
  return `mem_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

export function normalizePhone(raw: string): string {
  const trimmed = raw.trim()
  const digits = trimmed.replace(/\D/g, "")
  return trimmed.startsWith("+") ? `+${digits}` : digits
}

export function nextMemberCode(members: Member[]): string {
  let max = 0
  for (const member of members) {
    const match = /^MEM-(\d+)$/i.exec(member.code.trim())
    if (!match) continue
    const n = Number(match[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  return `MEM-${String(max + 1).padStart(3, "0")}`
}

export function createSeedMembers(): Member[]  {
  if (isSeedBlank()) return []
  const now = new Date().toISOString()
  const seeds: Omit<Member, "id" | "updatedAt">[] = [
    {
      code: "MEM-001",
      name: "Sinta Prameswari",
      phone: "+628125550101",
      email: "sinta@example.id",
      points: 1240,
      lifetimePointsEarned: 5200,
      lifetimeSpend: 2640,
      visits: 21,
      joinedAt: "2025-11-04",
      status: "active",
      notes: "Pelanggan tetap cabang utama.",
    },
    {
      code: "MEM-002",
      name: "Raka Aditya",
      phone: "+628125550202",
      email: "raka@example.id",
      points: 310,
      lifetimePointsEarned: 890,
      lifetimeSpend: 640,
      visits: 9,
      joinedAt: "2026-03-18",
      status: "active",
    },
    {
      code: "MEM-003",
      name: "Laras Wulandari",
      phone: "+628125550303",
      email: "",
      points: 75,
      lifetimePointsEarned: 210,
      lifetimeSpend: 185,
      visits: 4,
      joinedAt: "2026-08-02",
      status: "active",
    },
    {
      code: "MEM-004",
      name: "Bimo Hartawan",
      phone: "+628125550404",
      email: "bimo@example.id",
      points: 18900,
      lifetimePointsEarned: 34200,
      lifetimeSpend: 12750,
      visits: 58,
      joinedAt: "2024-06-21",
      status: "active",
      notes: "Sering membeli equipment untuk kantornya.",
    },
    {
      code: "MEM-005",
      name: "Tania Kusuma",
      phone: "+628125550505",
      email: "",
      points: 0,
      lifetimePointsEarned: 430,
      lifetimeSpend: 402,
      visits: 6,
      joinedAt: "2025-09-14",
      status: "inactive",
      notes: "Tidak aktif lebih dari 6 bulan.",
    },
  ]
  return seeds.map((seed, index) => ({
    ...seed,
    id: `mem_seed_0${index + 1}`,
    updatedAt: now,
  }))
}

function normalizeMember(raw: Partial<Member> & { id: string }): Member | null {
  if (!raw.id) return null
  const name = String(raw.name || "").trim()
  if (!name) return null
  return {
    id: raw.id,
    code: String(raw.code || "").trim() || "MEM-???",
    name,
    phone: normalizePhone(String(raw.phone || "")),
    email: String(raw.email || "").trim(),
    points: Math.max(0, Math.floor(Number(raw.points) || 0)),
    lifetimePointsEarned: Math.max(0, Math.floor(Number(raw.lifetimePointsEarned) || 0)),
    lifetimeSpend: Math.max(0, Number(raw.lifetimeSpend) || 0),
    visits: Math.max(0, Math.floor(Number(raw.visits) || 0)),
    joinedAt: String(raw.joinedAt || businessDate(new Date())).slice(0, 10),
    status: raw.status === "inactive" ? "inactive" : "active",
    notes: raw.notes ? String(raw.notes).trim() || undefined : undefined,
    updatedAt: String(raw.updatedAt || new Date().toISOString()),
  }
}

export function persistMembers(members: Member[]): void {
  try {
    localStorage.setItem(MEMBER_STORAGE_KEY, JSON.stringify(members))
    syncStorageKeyToNest(MEMBER_STORAGE_KEY, members)
    window.dispatchEvent(new Event(MEMBER_UPDATED_EVENT))
  } catch {
    // storage unavailable
  }
}

export function loadMembers(): Member[] {
  try {
    const raw = localStorage.getItem(MEMBER_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return []
      const seed = createSeedMembers()
      persistMembers(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<Member>[]
    if (!Array.isArray(parsed)) return isSeedBlank() ? [] : createSeedMembers()
    return parsed
      .map((row) => normalizeMember(row as Partial<Member> & { id: string }))
      .filter((item): item is Member => Boolean(item))
  } catch {
    return isSeedBlank() ? [] : createSeedMembers()
  }
}

export function findMemberByPhone(members: Member[], query: string): Member | undefined {
  const normalized = normalizePhone(query)
  if (normalized.length < 4) return undefined
  return members.find((member) => member.phone === normalized)
}

export function searchMembers(members: Member[], query: string): Member[] {
  const q = query.trim().toLowerCase()
  if (!q) return members
  const phoneQuery = normalizePhone(query)
  return members.filter(
    (member) =>
      member.name.toLowerCase().includes(q) ||
      member.code.toLowerCase().includes(q) ||
      (phoneQuery.length >= 3 && member.phone.includes(phoneQuery)),
  )
}

export type MemberInput = {
  name: string
  phone: string
  email?: string
  status: MemberStatus
  notes?: string
}

function validateMemberInput(
  members: Member[],
  input: MemberInput,
  excludeId?: string,
): string | null {
  if (!input.name.trim()) return "Nama member wajib diisi"
  const phone = normalizePhone(input.phone)
  if (phone.replace(/\D/g, "").length < 8) return "Nomor telepon tidak valid"
  if (members.some((member) => member.id !== excludeId && member.phone === phone)) {
    return "Nomor telepon sudah terdaftar sebagai member lain"
  }
  const email = (input.email || "").trim()
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return "Format email tidak valid"
  }
  return null
}

export function createMember(members: Member[], input: MemberInput): Member | { error: string } {
  const error = validateMemberInput(members, input)
  if (error) return { error }
  const now = new Date()
  return {
    id: createMemberId(),
    code: nextMemberCode(members),
    name: input.name.trim(),
    phone: normalizePhone(input.phone),
    email: (input.email || "").trim(),
    points: 0,
    lifetimePointsEarned: 0,
    lifetimeSpend: 0,
    visits: 0,
    joinedAt: businessDate(now),
    status: input.status,
    notes: (input.notes || "").trim() || undefined,
    updatedAt: now.toISOString(),
  }
}

export function updateMember(
  members: Member[],
  id: string,
  input: MemberInput,
): Member[] | { error: string } {
  const error = validateMemberInput(members, input, id)
  if (error) return { error }
  return members.map((member) =>
    member.id === id
      ? {
          ...member,
          name: input.name.trim(),
          phone: normalizePhone(input.phone),
          email: (input.email || "").trim(),
          status: input.status,
          notes: (input.notes || "").trim() || undefined,
          updatedAt: new Date().toISOString(),
        }
      : member,
  )
}

/** Penyesuaian poin manual oleh staf (bonus/koreksi) — saldo tidak boleh negatif. */
export function adjustMemberPoints(members: Member[], id: string, delta: number): Member[] {
  return members.map((member) =>
    member.id === id
      ? {
          ...member,
          points: Math.max(0, member.points + Math.floor(delta)),
          lifetimePointsEarned:
            delta > 0 ? member.lifetimePointsEarned + Math.floor(delta) : member.lifetimePointsEarned,
          updatedAt: new Date().toISOString(),
        }
      : member,
  )
}

/**
 * Terapkan penjualan selesai ke member: tukarkan poin, tambah poin baru
 * (dari total akhir setelah semua diskon), naikkan total belanja & kunjungan.
 * Mengembalikan daftar baru dan poin yang diperoleh dari transaksi ini.
 */
export function applySaleToMember(
  members: Member[],
  memberId: string,
  input: { total: number; pointsRedeemed: number },
): { members: Member[]; pointsEarned: number } {
  const member = members.find((entry) => entry.id === memberId)
  if (!member) return { members, pointsEarned: 0 }
  const earned = pointsEarnedFor(input.total, memberTier(member))
  // r8: program belum diatur → tidak ada penukaran (poin lama tetap utuh).
  const redeemed = loadLoyaltyConfig().configured ? Math.min(Math.max(0, Math.floor(input.pointsRedeemed)), member.points) : 0
  return {
    pointsEarned: earned,
    members: members.map((entry) =>
      entry.id === memberId
        ? {
            ...entry,
            points: entry.points - redeemed + earned,
            lifetimePointsEarned: entry.lifetimePointsEarned + earned,
            lifetimeSpend: Math.round((entry.lifetimeSpend + input.total) * 100) / 100,
            visits: entry.visits + 1,
            updatedAt: new Date().toISOString(),
          }
        : entry,
    ),
  }
}

/** Balikkan efek penjualan (refund/void): poin kembali seperti sebelum transaksi. */
export function reverseSaleFromMember(
  members: Member[],
  memberId: string,
  input: { total: number; pointsEarned: number; pointsRedeemed: number; countVisit?: boolean },
): Member[] {
  return members.map((entry) =>
    entry.id === memberId
      ? {
          ...entry,
          points: Math.max(0, entry.points - input.pointsEarned + input.pointsRedeemed),
          lifetimePointsEarned: Math.max(0, entry.lifetimePointsEarned - input.pointsEarned),
          lifetimeSpend: Math.max(0, Math.round((entry.lifetimeSpend - input.total) * 100) / 100),
          visits: Math.max(0, entry.visits - (input.countVisit === false ? 0 : 1)),
          updatedAt: new Date().toISOString(),
        }
      : entry,
  )
}
