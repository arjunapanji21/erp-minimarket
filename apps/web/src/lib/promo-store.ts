import { formatMoney, roundMoney } from "@/lib/currency-settings"
import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { businessDate } from "@/lib/business-day"
/**
 * Promosi POS (lokal): definisi promo yang dapat diterapkan otomatis
 * (tanpa kode) atau lewat kode voucher saat checkout. Satu promo terbaik
 * per transaksi (tidak dapat digabung / non-stackable) agar perhitungan
 * diskon selalu dapat dijelaskan di struk dan audit.
 */

export const PROMO_STORAGE_KEY = "starter.pos.promos"
export const PROMO_UPDATED_EVENT = "starter:promos-updated"

export type PromoKind =
  | "percent"
  | "fixed"
  | "special-price"
  | "buy-x-get-y"
  | "multi-buy"
  | "bundle"
  | "redeem-cheap"
  | "free-gift"
export type PromoScope = "all" | "category" | "item"

export type Promo = {
  id: string
  /** Kode voucher (huruf besar). Kosong = promo otomatis tanpa kode. */
  code: string
  name: string
  kind: PromoKind
  /** Persen (1–100) untuk kind=percent, nominal untuk kind=fixed. */
  value: number
  scope: PromoScope
  /** Nilai kategori persediaan atau id item, tergantung scope. */
  scopeValue: string
  /** Subtotal item yang memenuhi syarat minimum (0 = tanpa minimum). */
  minSubtotal: number
  /** Batas maksimum diskon untuk persen (0 = tanpa batas). */
  maxDiscount: number
  /** Tanggal mulai inklusif (YYYY-MM-DD), kosong = langsung berlaku. */
  startsAt: string
  /** Tanggal berakhir inklusif (YYYY-MM-DD), kosong = tanpa batas. */
  endsAt: string
  /** Batas pemakaian total (0 = tanpa batas). */
  usageLimit: number
  usedCount: number
  /** Hanya berlaku bila transaksi memakai member. */
  memberOnly: boolean
  /** Beli X gratis Y (kind=buy-x-get-y, item yang sama). */
  buyQty: number
  getQty: number
  /**
   * Ukuran grup: multi-buy = jumlah unit per grup; bundle = 1 set.
   * groupPrice = harga satu grup/set.
   */
  groupQty: number
  groupPrice: number
  /** Item penyusun paket (kind=bundle, minimal 2 item berbeda). */
  bundleItemIds: string[]
  /** Kuantitas minimum item yang memenuhi syarat (0 = tanpa minimum). */
  minQty: number
  /**
   * Batas unit yang mendapat promo per transaksi (0 = tanpa batas):
   * unit terdiskon (persen/harga spesial), unit gratis (Beli X Gratis Y),
   * atau set (bundel).
   */
  maxQtyPerTransaction: number
  /** Item yang dikecualikan walau masuk cakupan. */
  excludedItemIds: string[]
  excludedCategories: string[]
  /** Hari berlaku 0=Minggu..6=Sabtu (kosong = semua hari) — pola promo JSM. */
  scheduleDays: number[]
  /** Jendela jam berlaku "HH:mm" (kosong = sepanjang hari; mendukung lintas tengah malam). */
  scheduleStartTime: string
  scheduleEndTime: string
  /** Khusus metode pembayaran ini: "cash" | "card" | "qr" (kosong = semua). */
  paymentMethod: string
  /** Batas pemakaian per member per hari (0 = tanpa batas; hanya terlacak bila member dipilih). */
  maxUsesPerMemberPerDay: number
  /**
   * Item imbalan untuk tebus murah / hadiah langsung. Syarat (scope +
   * minSubtotal/minQty) dihitung dari item lain di luar item imbalan ini.
   * Tebus murah memakai `value` sebagai harga tebus; hadiah memakai `getQty`.
   */
  redeemItemId: string
  active: boolean
  createdAt: string
  updatedAt: string
}

export type PromoCartLine = {
  productId: string
  category: string
  quantity: number
  unitPrice: number
  lineTotal: number
}

export type PromoEvaluation = {
  promo: Promo
  eligible: boolean
  /** Alasan tidak berlaku (Indonesia, siap tampil ke kasir). */
  reason: string
  /** Subtotal baris yang memenuhi syarat scope. */
  eligibleSubtotal: number
  discount: number
  /**
   * Tebus murah / hadiah: syarat belanja terpenuhi tetapi item imbalan
   * belum (cukup) ada di cart — POS menampilkan penawaran ke kasir.
   */
  offerAvailable?: boolean
}

function dayString(offsetDays: number): string {
  const date = new Date()
  date.setDate(date.getDate() + offsetDays)
  return businessDate(date)
}

function createPromoId(): string {
  return `promo_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

export function createSeedPromos(): Promo[]  {
  if (isSeedBlank()) return []
  const now = new Date().toISOString()
  const base = {
    minSubtotal: 0,
    maxDiscount: 0,
    usageLimit: 0,
    usedCount: 0,
    memberOnly: false,
    buyQty: 0,
    getQty: 0,
    groupQty: 0,
    groupPrice: 0,
    bundleItemIds: [] as string[],
    minQty: 0,
    maxQtyPerTransaction: 0,
    excludedItemIds: [] as string[],
    excludedCategories: [] as string[],
    scheduleDays: [] as number[],
    scheduleStartTime: "",
    scheduleEndTime: "",
    paymentMethod: "",
    maxUsesPerMemberPerDay: 0,
    redeemItemId: "",
    active: true,
    createdAt: now,
    updatedAt: now,
  }
  return [
    {
      ...base,
      id: "promo_seed_hemat10",
      code: "HEMAT10",
      name: "Hemat 10% Semua Item",
      kind: "percent",
      value: 10,
      scope: "all",
      scopeValue: "",
      minSubtotal: 50,
      maxDiscount: 25,
      startsAt: dayString(-7),
      endsAt: dayString(30),
      usedCount: 12,
    },
    {
      ...base,
      id: "promo_seed_merch15",
      code: "",
      name: "Merch Deal 15% (Otomatis)",
      kind: "percent",
      value: 15,
      scope: "category",
      scopeValue: "merch",
      startsAt: dayString(-3),
      endsAt: dayString(14),
      usedCount: 4,
    },
    {
      ...base,
      id: "promo_seed_member5",
      code: "MEMBER5",
      name: "Member Potongan 5",
      kind: "fixed",
      value: 5,
      scope: "all",
      scopeValue: "",
      minSubtotal: 30,
      startsAt: dayString(-30),
      endsAt: dayString(60),
      memberOnly: true,
      usedCount: 27,
    },
    {
      ...base,
      id: "promo_seed_bogo_mug",
      code: "",
      name: "JSM Beli 1 Gratis 1 Mug",
      kind: "buy-x-get-y",
      value: 0,
      scope: "item",
      scopeValue: "inv_merch_mug",
      buyQty: 1,
      getQty: 1,
      scheduleDays: [5, 6, 0],
      startsAt: dayString(-7),
      endsAt: dayString(30),
      usedCount: 6,
    },
    {
      ...base,
      id: "promo_seed_croissant_special",
      code: "CROISSANT25",
      name: "Croissant Harga Spesial 2.5",
      kind: "special-price",
      value: 2.5,
      scope: "item",
      scopeValue: "inv_food_croissant",
      maxQtyPerTransaction: 4,
      startsAt: dayString(-1),
      endsAt: dayString(21),
      usedCount: 9,
    },
    {
      ...base,
      id: "promo_seed_bundle_brew",
      code: "PAKETBREW",
      name: "Paket Brew: Espresso Beans + Oat Milk 19",
      kind: "bundle",
      value: 0,
      scope: "all",
      scopeValue: "",
      groupQty: 1,
      groupPrice: 19,
      bundleItemIds: ["inv_bev_espresso", "inv_bev_oat"],
      startsAt: dayString(-14),
      endsAt: dayString(45),
      usedCount: 3,
    },
    {
      ...base,
      id: "promo_seed_tebus_mug",
      code: "",
      name: "Tebus Murah Mug 8 (belanja min. 50)",
      kind: "redeem-cheap",
      value: 8,
      scope: "all",
      scopeValue: "",
      minSubtotal: 50,
      maxQtyPerTransaction: 1,
      redeemItemId: "inv_merch_mug",
      startsAt: dayString(-2),
      endsAt: dayString(30),
      usedCount: 5,
    },
    {
      ...base,
      id: "promo_seed_gift_croissant",
      code: "",
      name: "Hadiah Croissant Gratis (belanja min. 75)",
      kind: "free-gift",
      value: 0,
      scope: "all",
      scopeValue: "",
      minSubtotal: 75,
      getQty: 1,
      redeemItemId: "inv_food_croissant",
      startsAt: dayString(-2),
      endsAt: dayString(30),
      usedCount: 8,
    },
    {
      ...base,
      id: "promo_seed_cups_multi",
      code: "",
      name: "Multi-beli Cups: 3 Seharga 15 (Otomatis)",
      kind: "multi-buy",
      value: 0,
      scope: "item",
      scopeValue: "inv_sup_cups",
      groupQty: 3,
      groupPrice: 15,
      startsAt: dayString(-5),
      endsAt: dayString(25),
      usedCount: 2,
    },
  ]
}

const PROMO_KINDS: PromoKind[] = [
  "percent",
  "fixed",
  "special-price",
  "buy-x-get-y",
  "multi-buy",
  "bundle",
  "redeem-cheap",
  "free-gift",
]

function stringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.map((item) => String(item || "").trim()).filter(Boolean))]
}

function dayList(raw: unknown): number[] {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.map((item) => Number(item)).filter((d) => d >= 0 && d <= 6))]
}

function normalizePromo(raw: Partial<Promo> & { id: string }): Promo | null {
  if (!raw.id) return null
  const name = String(raw.name || "").trim()
  if (!name) return null
  const kind: PromoKind = PROMO_KINDS.includes(raw.kind as PromoKind)
    ? (raw.kind as PromoKind)
    : "percent"
  const scope: PromoScope =
    raw.scope === "category" || raw.scope === "item" ? raw.scope : "all"
  const value = Math.max(0, Number(raw.value) || 0)
  return {
    id: raw.id,
    code: String(raw.code || "").trim().toUpperCase(),
    name,
    kind,
    value: kind === "percent" ? Math.min(100, value) : value,
    scope,
    scopeValue: scope === "all" ? "" : String(raw.scopeValue || "").trim(),
    minSubtotal: Math.max(0, Number(raw.minSubtotal) || 0),
    maxDiscount: Math.max(0, Number(raw.maxDiscount) || 0),
    startsAt: String(raw.startsAt || "").slice(0, 10),
    endsAt: String(raw.endsAt || "").slice(0, 10),
    usageLimit: Math.max(0, Math.floor(Number(raw.usageLimit) || 0)),
    usedCount: Math.max(0, Math.floor(Number(raw.usedCount) || 0)),
    memberOnly: Boolean(raw.memberOnly),
    buyQty: Math.max(0, Math.floor(Number(raw.buyQty) || 0)),
    getQty: Math.max(0, Math.floor(Number(raw.getQty) || 0)),
    groupQty: Math.max(0, Math.floor(Number(raw.groupQty) || 0)),
    groupPrice: Math.max(0, Number(raw.groupPrice) || 0),
    bundleItemIds: stringList(raw.bundleItemIds),
    minQty: Math.max(0, Math.floor(Number(raw.minQty) || 0)),
    maxQtyPerTransaction: Math.max(0, Math.floor(Number(raw.maxQtyPerTransaction) || 0)),
    excludedItemIds: stringList(raw.excludedItemIds),
    excludedCategories: stringList(raw.excludedCategories),
    scheduleDays: dayList(raw.scheduleDays),
    scheduleStartTime: String(raw.scheduleStartTime || "").slice(0, 5),
    scheduleEndTime: String(raw.scheduleEndTime || "").slice(0, 5),
    paymentMethod: String(raw.paymentMethod || "").trim(),
    maxUsesPerMemberPerDay: Math.max(0, Math.floor(Number(raw.maxUsesPerMemberPerDay) || 0)),
    redeemItemId: String(raw.redeemItemId || "").trim(),
    active: raw.active !== false,
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || new Date().toISOString()),
  }
}

export function persistPromos(promos: Promo[]): void {
  try {
    localStorage.setItem(PROMO_STORAGE_KEY, JSON.stringify(promos))
    syncStorageKeyToNest(PROMO_STORAGE_KEY, promos)
    window.dispatchEvent(new Event(PROMO_UPDATED_EVENT))
  } catch {
    // storage unavailable
  }
}

export function loadPromos(): Promo[] {
  try {
    const raw = localStorage.getItem(PROMO_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return []
      const seed = createSeedPromos()
      persistPromos(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<Promo>[]
    if (!Array.isArray(parsed)) return isSeedBlank() ? [] : createSeedPromos()
    return parsed
      .map((row) => normalizePromo(row as Partial<Promo> & { id: string }))
      .filter((item): item is Promo => Boolean(item))
  } catch {
    return isSeedBlank() ? [] : createSeedPromos()
  }
}

export type PromoStatus = "active" | "inactive" | "scheduled" | "expired" | "exhausted"

export function promoStatus(promo: Promo, today = dayString(0)): PromoStatus {
  if (!promo.active) return "inactive"
  if (promo.startsAt && today < promo.startsAt) return "scheduled"
  if (promo.endsAt && today > promo.endsAt) return "expired"
  if (promo.usageLimit > 0 && promo.usedCount >= promo.usageLimit) return "exhausted"
  return "active"
}

export const PROMO_STATUS_LABELS: Record<PromoStatus, string> = {
  active: "Aktif",
  inactive: "Nonaktif",
  scheduled: "Terjadwal",
  expired: "Berakhir",
  exhausted: "Kuota Habis",
}

/** Baris yang masuk cakupan promo setelah pengecualian diterapkan. */
export function scopedPromoLines(promo: Promo, lines: PromoCartLine[]): PromoCartLine[] {
  return lines.filter((line) => {
    if (promo.excludedItemIds.includes(line.productId)) return false
    if (promo.excludedCategories.includes(line.category)) return false
    if (promo.scope === "all") return true
    if (promo.scope === "category") return line.category === promo.scopeValue
    return line.productId === promo.scopeValue
  })
}

export function eligibleSubtotalFor(promo: Promo, lines: PromoCartLine[]): number {
  return scopedPromoLines(promo, lines).reduce((sum, line) => sum + line.lineTotal, 0)
}

function timeToMinutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!match) return null
  return Number(match[1]) * 60 + Number(match[2])
}

/** Jendela hari/jam promo (JSM, happy hour) — mendukung lintas tengah malam. */
export function isWithinSchedule(promo: Promo, now: Date): boolean {
  if (promo.scheduleDays.length > 0 && !promo.scheduleDays.includes(now.getDay())) {
    return false
  }
  const start = promo.scheduleStartTime ? timeToMinutes(promo.scheduleStartTime) : null
  const end = promo.scheduleEndTime ? timeToMinutes(promo.scheduleEndTime) : null
  if (start === null && end === null) return true
  const current = now.getHours() * 60 + now.getMinutes()
  if (start !== null && end !== null) {
    if (start <= end) return current >= start && current <= end
    return current >= start || current <= end
  }
  if (start !== null) return current >= start
  return current <= (end as number)
}

/** Subtotal dengan batas unit promo: unit termahal lebih dulu agar nilai promo maksimal. */
function cappedUnitsSubtotal(lines: PromoCartLine[], maxUnits: number): number {
  if (maxUnits <= 0) return lines.reduce((sum, line) => sum + line.lineTotal, 0)
  const sorted = [...lines].sort((a, b) => b.unitPrice - a.unitPrice)
  let remaining = maxUnits
  let total = 0
  for (const line of sorted) {
    if (remaining <= 0) break
    const units = Math.min(line.quantity, remaining)
    total += units * line.unitPrice
    remaining -= units
  }
  return total
}

export type PromoEvaluateOptions = {
  hasMember: boolean
  today?: string
  now?: Date
  /** Metode pembayaran terpilih di POS ("cash" | "card" | "qr"). */
  paymentMethod?: string
}

export function evaluatePromo(
  promo: Promo,
  lines: PromoCartLine[],
  options: PromoEvaluateOptions,
): PromoEvaluation {
  const scoped = scopedPromoLines(promo, lines)
  const eligibleSubtotal = scoped.reduce((sum, line) => sum + line.lineTotal, 0)
  const eligibleQty = scoped.reduce((sum, line) => sum + line.quantity, 0)
  const base: PromoEvaluation = {
    promo,
    eligible: false,
    reason: "",
    eligibleSubtotal,
    discount: 0,
  }
  const now = options.now ?? new Date()
  const status = promoStatus(promo, options.today ?? dayString(0))
  if (status !== "active") {
    const statusReason: Record<Exclude<PromoStatus, "active">, string> = {
      inactive: "Promo sedang nonaktif.",
      scheduled: "Promo belum dimulai.",
      expired: "Promo sudah berakhir.",
      exhausted: promo.code
        ? `Kode ${promo.code} sudah terpakai / kuota habis (voucher sekali pakai).`
        : "Kuota promo sudah habis.",
    }
    return { ...base, reason: statusReason[status] }
  }
  if (!isWithinSchedule(promo, now)) {
    return { ...base, reason: "Promo tidak berlaku pada hari/jam ini." }
  }
  if (promo.memberOnly && !options.hasMember) {
    return { ...base, reason: "Promo ini khusus member — pilih member terlebih dahulu." }
  }
  if (
    promo.paymentMethod &&
    options.paymentMethod &&
    promo.paymentMethod !== options.paymentMethod
  ) {
    return { ...base, reason: "Promo ini khusus metode pembayaran tertentu." }
  }

  if (promo.kind === "redeem-cheap" || promo.kind === "free-gift") {
    const qualifying = scoped.filter((line) => line.productId !== promo.redeemItemId)
    const qualifyingSubtotal = qualifying.reduce((sum, line) => sum + line.lineTotal, 0)
    const qualifyingQty = qualifying.reduce((sum, line) => sum + line.quantity, 0)
    if (promo.minSubtotal > 0 && qualifyingSubtotal < promo.minSubtotal) {
      return {
        ...base,
        eligibleSubtotal: qualifyingSubtotal,
        reason: `Belanja belum mencapai minimal ${formatMoney(promo.minSubtotal)} untuk promo ini.`,
      }
    }
    if (promo.minQty > 0 && qualifyingQty < promo.minQty) {
      return {
        ...base,
        eligibleSubtotal: qualifyingSubtotal,
        reason: `Syarat minimal ${promo.minQty} item belum terpenuhi untuk promo ini.`,
      }
    }
    if (qualifyingSubtotal <= 0 && qualifyingQty <= 0) {
      return { ...base, reason: "Cart belum memenuhi syarat promo ini." }
    }
    const rewardLine = lines.find((line) => line.productId === promo.redeemItemId)
    if (!rewardLine) {
      return {
        ...base,
        eligibleSubtotal: qualifyingSubtotal,
        offerAvailable: true,
        reason:
          promo.kind === "redeem-cheap"
            ? "Tebus murah tersedia — tambahkan item imbalan ke cart."
            : "Hadiah gratis tersedia — tambahkan item hadiah ke cart.",
      }
    }
    if (promo.kind === "redeem-cheap") {
      const cap = promo.maxQtyPerTransaction > 0 ? promo.maxQtyPerTransaction : 1
      const units = Math.min(rewardLine.quantity, cap)
      const rewardDiscount = units * Math.max(0, rewardLine.unitPrice - promo.value)
      if (rewardDiscount <= 0) {
        return { ...base, reason: "Harga tebus tidak lebih murah dari harga normal." }
      }
      return {
        ...base,
        eligibleSubtotal: qualifyingSubtotal,
        eligible: true,
        discount: roundMoney(rewardDiscount),
      }
    }
    const giftUnits = Math.min(rewardLine.quantity, Math.max(1, promo.getQty || 1))
    return {
      ...base,
      eligibleSubtotal: qualifyingSubtotal,
      eligible: true,
      discount: roundMoney(giftUnits * rewardLine.unitPrice),
    }
  }

  let discount = 0

  if (promo.kind === "bundle") {
    const bundleLines = promo.bundleItemIds
      .map((id) => lines.find((line) => line.productId === id))
      .filter((line): line is PromoCartLine => Boolean(line))
    if (bundleLines.length < promo.bundleItemIds.length || bundleLines.length < 2) {
      return { ...base, reason: "Item penyusun paket belum lengkap di cart." }
    }
    let sets = Math.min(...bundleLines.map((line) => line.quantity))
    if (promo.maxQtyPerTransaction > 0) sets = Math.min(sets, promo.maxQtyPerTransaction)
    if (promo.minQty > 0 && sets < promo.minQty) {
      return { ...base, reason: `Paket minimal ${promo.minQty} set.` }
    }
    const setPrice = bundleLines.reduce((sum, line) => sum + line.unitPrice, 0)
    const perSetDiscount = setPrice - promo.groupPrice
    if (sets <= 0 || perSetDiscount <= 0) {
      return { ...base, reason: "Harga paket tidak lebih murah dari harga normal." }
    }
    discount = sets * perSetDiscount
    return {
      ...base,
      eligibleSubtotal: roundMoney(sets * setPrice),
      eligible: true,
      discount: roundMoney(discount),
    }
  }

  if (scoped.length === 0 || eligibleQty <= 0) {
    return { ...base, reason: "Tidak ada item di cart yang memenuhi syarat promo ini." }
  }
  if (promo.minQty > 0 && eligibleQty < promo.minQty) {
    return {
      ...base,
      reason: `Promo memerlukan minimal ${promo.minQty} item yang memenuhi syarat.`,
    }
  }
  if (promo.minSubtotal > 0 && eligibleSubtotal < promo.minSubtotal) {
    return {
      ...base,
      reason: `Belanja item yang memenuhi syarat belum mencapai minimal ${formatMoney(promo.minSubtotal)}.`,
    }
  }

  switch (promo.kind) {
    case "percent": {
      const baseSubtotal = cappedUnitsSubtotal(scoped, promo.maxQtyPerTransaction)
      discount = (baseSubtotal * promo.value) / 100
      if (promo.maxDiscount > 0) discount = Math.min(discount, promo.maxDiscount)
      discount = Math.min(discount, baseSubtotal)
      break
    }
    case "fixed": {
      discount = Math.min(promo.value, eligibleSubtotal)
      break
    }
    case "special-price": {
      let remaining =
        promo.maxQtyPerTransaction > 0 ? promo.maxQtyPerTransaction : Number.POSITIVE_INFINITY
      for (const line of scoped) {
        if (remaining <= 0) break
        const units = Math.min(line.quantity, remaining)
        discount += units * Math.max(0, line.unitPrice - promo.value)
        remaining -= units
      }
      break
    }
    case "buy-x-get-y": {
      const cycle = promo.buyQty + promo.getQty
      if (promo.buyQty <= 0 || promo.getQty <= 0 || cycle <= 0) {
        return { ...base, reason: "Aturan Beli X Gratis Y belum lengkap." }
      }
      let freeUnits = Math.floor(eligibleQty / cycle) * promo.getQty
      if (promo.maxQtyPerTransaction > 0) {
        freeUnits = Math.min(freeUnits, promo.maxQtyPerTransaction)
      }
      let remaining = freeUnits
      const sorted = [...scoped].sort((a, b) => b.unitPrice - a.unitPrice)
      for (const line of sorted) {
        if (remaining <= 0) break
        const units = Math.min(line.quantity, remaining)
        discount += units * line.unitPrice
        remaining -= units
      }
      break
    }
    case "multi-buy": {
      if (promo.groupQty < 2 || promo.groupPrice <= 0) {
        return { ...base, reason: "Aturan multi-beli belum lengkap." }
      }
      for (const line of scoped) {
        let groups = Math.floor(line.quantity / promo.groupQty)
        if (promo.maxQtyPerTransaction > 0) {
          groups = Math.min(groups, Math.floor(promo.maxQtyPerTransaction / promo.groupQty))
        }
        const perGroupDiscount = line.unitPrice * promo.groupQty - promo.groupPrice
        if (perGroupDiscount > 0) discount += groups * perGroupDiscount
      }
      break
    }
    default:
      break
  }

  if (discount <= 0) {
    return { ...base, reason: "Nilai promo tidak menghasilkan diskon untuk cart ini." }
  }
  return { ...base, eligible: true, discount: roundMoney(discount) }
}

/** Promo otomatis terbaik (tanpa kode) untuk cart saat ini. */
export function bestAutomaticPromo(
  promos: Promo[],
  lines: PromoCartLine[],
  options: PromoEvaluateOptions,
): PromoEvaluation | null {
  let best: PromoEvaluation | null = null
  for (const promo of promos) {
    if (promo.code) continue
    const result = evaluatePromo(promo, lines, options)
    if (result.eligible && (!best || result.discount > best.discount)) best = result
  }
  return best
}

export function findPromoByCode(promos: Promo[], code: string): Promo | undefined {
  const normalized = code.trim().toUpperCase()
  if (!normalized) return undefined
  return promos.find((promo) => promo.code === normalized)
}

export type PromoInput = Omit<Promo, "id" | "usedCount" | "createdAt" | "updatedAt">

export function validatePromoInput(
  promos: Promo[],
  input: PromoInput,
  excludeId?: string,
): string | null {
  if (!input.name.trim()) return "Nama promo wajib diisi"
  if (input.kind === "percent" || input.kind === "fixed" || input.kind === "special-price") {
    if (!(input.value > 0)) return "Nilai promo harus lebih dari 0"
  }
  if (input.kind === "percent" && input.value > 100) return "Persen promo maksimum 100"
  if (input.kind === "buy-x-get-y") {
    if (input.scope !== "item" || !input.scopeValue.trim())
      return "Promo Beli X Gratis Y memerlukan satu item target"
    if (input.buyQty < 1 || input.getQty < 1)
      return "Jumlah beli dan gratis harus minimal 1"
  }
  if (input.kind === "special-price" && input.scope !== "item")
    return "Harga spesial hanya berlaku per item"
  if (input.kind === "multi-buy") {
    if (input.scope !== "item" || !input.scopeValue.trim())
      return "Promo multi-beli memerlukan satu item target"
    if (input.groupQty < 2) return "Multi-beli memerlukan grup minimal 2 unit"
    if (!(input.groupPrice > 0)) return "Harga grup multi-beli harus lebih dari 0"
  }
  if (input.kind === "redeem-cheap" || input.kind === "free-gift") {
    if (!input.redeemItemId.trim()) return "Pilih item imbalan untuk promo ini"
    if (input.kind === "redeem-cheap" && input.value < 0)
      return "Harga tebus tidak boleh negatif"
    if (input.kind === "free-gift" && input.getQty < 1)
      return "Jumlah hadiah harus minimal 1"
    if (input.minSubtotal <= 0 && input.minQty <= 0)
      return "Tetapkan syarat belanja minimum (nominal atau kuantitas)"
  }
  if (input.kind === "bundle") {
    if (input.bundleItemIds.length < 2)
      return "Paket bundel memerlukan minimal 2 item berbeda"
    if (!(input.groupPrice > 0)) return "Harga paket bundel harus lebih dari 0"
  }
  if (input.kind !== "bundle" && input.scope !== "all" && !input.scopeValue.trim())
    return "Pilih kategori atau item untuk cakupan promo"
  if (
    (input.scheduleStartTime && !/^\d{1,2}:\d{2}$/.test(input.scheduleStartTime)) ||
    (input.scheduleEndTime && !/^\d{1,2}:\d{2}$/.test(input.scheduleEndTime))
  ) {
    return "Format jam jadwal harus HH:mm"
  }
  const code = input.code.trim().toUpperCase()
  if (
    code &&
    promos.some((promo) => promo.id !== excludeId && promo.code === code)
  ) {
    return `Kode promo ${code} sudah dipakai promo lain`
  }
  if (input.startsAt && input.endsAt && input.endsAt < input.startsAt) {
    return "Tanggal berakhir tidak boleh sebelum tanggal mulai"
  }
  return null
}

export function createPromo(promos: Promo[], input: PromoInput): Promo | { error: string } {
  const error = validatePromoInput(promos, input)
  if (error) return { error }
  const now = new Date().toISOString()
  return {
    ...input,
    code: input.code.trim().toUpperCase(),
    name: input.name.trim(),
    id: createPromoId(),
    usedCount: 0,
    createdAt: now,
    updatedAt: now,
  }
}

export function updatePromo(
  promos: Promo[],
  id: string,
  input: PromoInput,
): Promo[] | { error: string } {
  const error = validatePromoInput(promos, input, id)
  if (error) return { error }
  return promos.map((promo) =>
    promo.id === id
      ? {
          ...promo,
          ...input,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          updatedAt: new Date().toISOString(),
        }
      : promo,
  )
}

export type PromoUsageSaleLike = {
  promoId?: string | null
  memberId?: string | null
  status: string
  completedAt: string
}

/** Pemakaian promo oleh satu member pada hari yang sama (dari ledger penjualan). */
export function countMemberPromoUsageToday(
  sales: PromoUsageSaleLike[],
  promoId: string,
  memberId: string,
  now = new Date(),
): number {
  const day = businessDate(now)
  return sales.filter(
    (sale) =>
      sale.promoId === promoId &&
      sale.memberId === memberId &&
      sale.status === "completed" &&
      // Hari bisnis WIB, bukan tanggal UTC (batas harian member tembus 00.00–06.59).
      businessDate(sale.completedAt) === day,
  ).length
}

/** Promo tebus murah / hadiah yang syaratnya terpenuhi tetapi imbalannya belum diambil. */
export function findAvailableOffers(
  promos: Promo[],
  lines: PromoCartLine[],
  options: PromoEvaluateOptions,
): PromoEvaluation[] {
  const offers: PromoEvaluation[] = []
  for (const promo of promos) {
    if (promo.kind !== "redeem-cheap" && promo.kind !== "free-gift") continue
    const result = evaluatePromo(promo, lines, options)
    if (result.offerAvailable) offers.push(result)
  }
  return offers
}

/** Naik/turun pemakaian promo saat penjualan selesai / di-refund. */
export function adjustPromoUsage(promos: Promo[], id: string, delta: 1 | -1): Promo[] {
  return promos.map((promo) =>
    promo.id === id
      ? { ...promo, usedCount: Math.max(0, promo.usedCount + delta) }
      : promo,
  )
}

export function promoKindLabel(promo: Promo): string {
  switch (promo.kind) {
    case "percent":
      return `${promo.value}%`
    case "fixed":
      return `Potongan ${promo.value}`
    case "special-price":
      return `Harga spesial ${promo.value}/pcs`
    case "buy-x-get-y":
      return `Beli ${promo.buyQty} Gratis ${promo.getQty}`
    case "multi-buy":
      return `${promo.groupQty} seharga ${promo.groupPrice}`
    case "bundle":
      return `Paket ${promo.bundleItemIds.length} item seharga ${promo.groupPrice}`
    case "redeem-cheap":
      return `Tebus murah seharga ${promo.value}`
    case "free-gift":
      return `Gratis ${Math.max(1, promo.getQty || 1)} item hadiah`
  }
}

/** Label hari jadwal ringkas, mis. "Jum–Min" untuk [5,6,0]. */
export const PROMO_DAY_LABELS = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"]

export function promoScheduleLabel(promo: Promo): string {
  const days =
    promo.scheduleDays.length > 0
      ? [...promo.scheduleDays]
          .sort((a, b) => a - b)
          .map((d) => PROMO_DAY_LABELS[d])
          .join(", ")
      : "Setiap hari"
  const time =
    promo.scheduleStartTime || promo.scheduleEndTime
      ? ` · ${promo.scheduleStartTime || "00:00"}–${promo.scheduleEndTime || "23:59"}`
      : ""
  return days + time
}
