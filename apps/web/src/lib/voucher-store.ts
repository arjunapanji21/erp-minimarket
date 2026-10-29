/**
 * Voucher belanja berikutnya (lokal): program yang menerbitkan kode voucher
 * sekali pakai pada struk bila total belanja mencapai ambang. Voucher yang
 * terbit adalah record Promo biasa (kode unik, kuota 1) sehingga alur
 * penukarannya sama persis dengan kode promo lain di POS.
 */
import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import {
  createPromo,
  type Promo,
  type PromoInput,
} from "./promo-store.ts"
import { businessDate } from "@/lib/business-day"

export const VOUCHER_PROGRAM_STORAGE_KEY = "starter.pos.voucher-programs"
export const VOUCHER_PROGRAM_UPDATED_EVENT = "starter:voucher-programs-updated"

export type VoucherProgram = {
  id: string
  name: string
  /** Total belanja minimum agar voucher terbit. */
  minSpend: number
  kind: "percent" | "fixed"
  /** Nilai voucher: persen atau nominal, mengikuti kind. */
  value: number
  /** Masa berlaku voucher sejak diterbitkan (hari). */
  validityDays: number
  active: boolean
  createdAt: string
  updatedAt: string
}

function createProgramId(): string {
  return `vprog_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

export function createSeedVoucherPrograms(): VoucherProgram[]  {
  if (isSeedBlank()) return []
  const now = new Date().toISOString()
  return [
    {
      id: "vprog_seed_1",
      name: "Voucher Kembali 5 (belanja 100+)",
      minSpend: 100,
      kind: "fixed",
      value: 5,
      validityDays: 14,
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "vprog_seed_2",
      name: "Voucher Kembali 10% (belanja 250+)",
      minSpend: 250,
      kind: "percent",
      value: 10,
      validityDays: 30,
      active: true,
      createdAt: now,
      updatedAt: now,
    },
  ]
}

function normalizeProgram(
  raw: Partial<VoucherProgram> & { id: string },
): VoucherProgram | null {
  if (!raw.id) return null
  const name = String(raw.name || "").trim()
  if (!name) return null
  return {
    id: raw.id,
    name,
    minSpend: Math.max(0, Number(raw.minSpend) || 0),
    kind: raw.kind === "percent" ? "percent" : "fixed",
    value: Math.max(0, Number(raw.value) || 0),
    validityDays: Math.max(1, Math.floor(Number(raw.validityDays) || 14)),
    active: raw.active !== false,
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || new Date().toISOString()),
  }
}

export function persistVoucherPrograms(programs: VoucherProgram[]): void {
  try {
    localStorage.setItem(VOUCHER_PROGRAM_STORAGE_KEY, JSON.stringify(programs))
    syncStorageKeyToNest(VOUCHER_PROGRAM_STORAGE_KEY, programs)
    window.dispatchEvent(new Event(VOUCHER_PROGRAM_UPDATED_EVENT))
  } catch {
    // storage unavailable
  }
}

export function loadVoucherPrograms(): VoucherProgram[] {
  try {
    const raw = localStorage.getItem(VOUCHER_PROGRAM_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return []
      const seed = createSeedVoucherPrograms()
      persistVoucherPrograms(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<VoucherProgram>[]
    if (!Array.isArray(parsed)) return createSeedVoucherPrograms()
    return parsed
      .map((row) => normalizeProgram(row as Partial<VoucherProgram> & { id: string }))
      .filter((item): item is VoucherProgram => Boolean(item))
  } catch {
    return createSeedVoucherPrograms()
  }
}

export type VoucherProgramInput = Omit<VoucherProgram, "id" | "createdAt" | "updatedAt">

export function validateVoucherProgramInput(input: VoucherProgramInput): string | null {
  if (!input.name.trim()) return "Nama program wajib diisi"
  if (!(input.minSpend > 0)) return "Belanja minimum harus lebih dari 0"
  if (!(input.value > 0)) return "Nilai voucher harus lebih dari 0"
  if (input.kind === "percent" && input.value > 100) return "Persen voucher maksimum 100"
  if (!(input.validityDays >= 1)) return "Masa berlaku minimal 1 hari"
  return null
}

export function createVoucherProgram(
  input: VoucherProgramInput,
): VoucherProgram | { error: string } {
  const error = validateVoucherProgramInput(input)
  if (error) return { error }
  const now = new Date().toISOString()
  return {
    ...input,
    name: input.name.trim(),
    id: createProgramId(),
    createdAt: now,
    updatedAt: now,
  }
}

export function updateVoucherProgram(
  programs: VoucherProgram[],
  id: string,
  input: VoucherProgramInput,
): VoucherProgram[] | { error: string } {
  const error = validateVoucherProgramInput(input)
  if (error) return { error }
  return programs.map((program) =>
    program.id === id
      ? { ...program, ...input, name: input.name.trim(), updatedAt: new Date().toISOString() }
      : program,
  )
}

/** Program terbaik (ambang tertinggi yang tercapai) untuk total belanja ini. */
export function bestVoucherProgram(
  programs: VoucherProgram[],
  total: number,
): VoucherProgram | null {
  let best: VoucherProgram | null = null
  for (const program of programs) {
    if (!program.active) continue
    if (total < program.minSpend) continue
    if (!best || program.minSpend > best.minSpend) best = program
  }
  return best
}

function voucherCode(promos: Promo[]): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  for (let attempt = 0; attempt < 20; attempt++) {
    let suffix = ""
    for (let i = 0; i < 6; i++) {
      suffix += alphabet[Math.floor(Math.random() * alphabet.length)]
    }
    const code = `VCH-${suffix}`
    if (!promos.some((promo) => promo.code === code)) return code
  }
  return `VCH-${Date.now().toString(36).toUpperCase()}`
}

export type IssuedVoucher = {
  code: string
  expiresAt: string
  programName: string
}

/**
 * Terbitkan voucher sebagai record Promo sekali pakai.
 * Mengembalikan daftar promo baru dan ringkasan voucher untuk struk.
 */
export function issueVoucher(
  program: VoucherProgram,
  promos: Promo[],
  now = new Date(),
): { promos: Promo[]; voucher: IssuedVoucher } | { error: string } {
  const code = voucherCode(promos)
  const expires = new Date(now)
  expires.setDate(expires.getDate() + program.validityDays)
  const input: PromoInput = {
    code,
    name: program.name,
    kind: program.kind,
    value: program.value,
    scope: "all",
    scopeValue: "",
    minSubtotal: 0,
    maxDiscount: 0,
    startsAt: businessDate(now),
    endsAt: businessDate(expires),
    usageLimit: 1,
    memberOnly: false,
    active: true,
    buyQty: 0,
    getQty: 0,
    groupQty: 0,
    groupPrice: 0,
    bundleItemIds: [],
    minQty: 0,
    maxQtyPerTransaction: 0,
    excludedItemIds: [],
    excludedCategories: [],
    scheduleDays: [],
    scheduleStartTime: "",
    scheduleEndTime: "",
    paymentMethod: "",
    maxUsesPerMemberPerDay: 0,
    redeemItemId: "",
  }
  const created = createPromo(promos, input)
  if ("error" in created) return created
  return {
    promos: [created, ...promos],
    voucher: {
      code,
      expiresAt: businessDate(expires),
      programName: program.name,
    },
  }
}
