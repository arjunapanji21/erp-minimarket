import { isSeedBlank } from "@/lib/seed-profile"
import {
  type CurrencyCode,
  CURRENCY_OPTIONS,
  formatMoney,
  loadCurrencySettings,
  roundMoney,
} from "@/lib/currency-settings"
import { loadLeadStore, type Lead } from "@/lib/lead-store"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { businessDate } from "@/lib/business-day"

export const QUOTATION_STORAGE_KEY = "starter.sales.quotations"

export type QuotationStatus =
  | "draft"
  | "sent"
  | "accepted"
  | "rejected"
  | "expired"
  | "converted"

export type QuotationLine = {
  id: string
  sku?: string
  description: string
  quantity: number
  unit: string
  unitPrice: number
  discountPercent: number
}

export type SalesQuotation = {
  id: string
  number: string
  date: string
  validUntil: string
  customerName: string
  company: string
  leadId?: string
  leadName?: string
  owner: string
  status: QuotationStatus
  currency: CurrencyCode
  lines: QuotationLine[]
  /** Global discount, percent of the (line-discounted) subtotal. */
  discountPercent: number
  /** Tax percent applied after discount (PPN 11% by default). */
  taxPercent: number
  notes?: string
  terms?: string
  updatedAt: string
}

export type QuotationStore = { quotations: SalesQuotation[] }

export type QuotationTotals = {
  subtotal: number
  discountAmount: number
  taxableAmount: number
  taxAmount: number
  total: number
}

export type QuotationSummary = {
  thisMonthCount: number
  thisMonthValue: number
  pendingCount: number
  pendingValue: number
  acceptedValue: number
  acceptedCount: number
  /** Accepted ÷ decided (accepted + rejected + expired), %; 0 when none decided. */
  winRate: number
  expiringSoonCount: number
  expiringSoonValue: number
}

export const QUOTATION_STATUSES: { label: string; value: QuotationStatus }[] = [
  { label: "Draft", value: "draft" },
  { label: "Terkirim", value: "sent" },
  { label: "Diterima", value: "accepted" },
  { label: "Ditolak", value: "rejected" },
  { label: "Kedaluwarsa", value: "expired" },
  { label: "Dikonversi", value: "converted" },
]

export const QUOTATION_OWNERS = [
  "Ayu Lestari",
  "Bima Prasetyo",
  "Sari Wulandari",
  "Rizky Ramadhan",
]

export const DEFAULT_TERMS =
  "Valid until date above. 50% DP, balance on delivery."

export function quotationStatusLabel(status: QuotationStatus): string {
  return QUOTATION_STATUSES.find((i) => i.value === status)?.label ?? status
}

export function formatQuotationMoney(amount: number, currency: CurrencyCode): string {
  const option = CURRENCY_OPTIONS.find((i) => i.code === currency) ?? CURRENCY_OPTIONS[0]
  return formatMoney(amount, { code: currency, locale: option.defaultLocale })
}

function today(): string {
  return businessDate(new Date())
}
function nowIso(): string {
  return new Date().toISOString()
}
function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(d.getTime())) return dateStr
  d.setDate(d.getDate() + days)
  return businessDate(d)
}
function createId(prefix = "qt"): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}
function isStatus(v: unknown): v is QuotationStatus {
  return QUOTATION_STATUSES.some((s) => s.value === v)
}
function isCurrencyCode(v: unknown): v is CurrencyCode {
  return CURRENCY_OPTIONS.some((o) => o.code === v)
}
function clampPercent(v: unknown): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.min(100, Math.max(0, n))
}
function isSameMonth(dateStr: string, ref = new Date()): boolean {
  const d = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(d.getTime())) return false
  return d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth()
}

/** Draft/Sent quotations past their validity read as Expired (stored status untouched). */
export function effectiveQuotationStatus(
  q: Pick<SalesQuotation, "status" | "validUntil">,
  refDate = today(),
): QuotationStatus {
  if ((q.status === "draft" || q.status === "sent") && q.validUntil && q.validUntil < refDate) {
    return "expired"
  }
  return q.status
}

export function isExpiringSoon(
  q: Pick<SalesQuotation, "status" | "validUntil">,
  refDate = today(),
): boolean {
  const eff = effectiveQuotationStatus(q, refDate)
  if (eff !== "draft" && eff !== "sent") return false
  return q.validUntil >= refDate && q.validUntil <= addDays(refDate, 7)
}

export function quotationLineGross(line: QuotationLine): number {
  return Math.max(0, line.quantity) * Math.max(0, line.unitPrice)
}
export function quotationLineTotal(line: QuotationLine): number {
  return quotationLineGross(line) * (1 - clampPercent(line.discountPercent) / 100)
}

/** subtotal (after line discounts) − global discount + tax on the discounted amount. */
export function quotationTotals(
  q: Pick<SalesQuotation, "lines" | "discountPercent" | "taxPercent" | "currency">,
): QuotationTotals {
  const settings = { code: q.currency, locale: "" }
  const subtotal = roundMoney(q.lines.reduce((s, l) => s + quotationLineTotal(l), 0), settings)
  const discountAmount = roundMoney((subtotal * clampPercent(q.discountPercent)) / 100, settings)
  const taxableAmount = roundMoney(subtotal - discountAmount, settings)
  const taxAmount = roundMoney((taxableAmount * clampPercent(q.taxPercent)) / 100, settings)
  return { subtotal, discountAmount, taxableAmount, taxAmount, total: roundMoney(taxableAmount + taxAmount, settings) }
}

export function quotationTotal(q: SalesQuotation): number {
  return quotationTotals(q).total
}

export function nextQuotationNumber(quotations: SalesQuotation[]): string {
  let max = 1000
  for (const item of quotations) {
    const m = /^QT-(\d+)$/i.exec(item.number.trim())
    if (!m) continue
    const n = Number(m[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  return `QT-${max + 1}`
}

/**
 * POS sell prices (mirrors the PRODUCTS catalogue in pos-page.tsx, which is
 * not exported). Inventory has no sell price, so a picked item defaults to
 * this map on a clean match — exact SKU, exact name, or one name containing
 * the other — and otherwise stays 0 for manual entry.
 */
const POS_SELL_PRICES: { sku: string; name: string; price: number }[] = [
  { sku: "BEV-001", name: "Espresso", price: 2.5 },
  { sku: "BEV-002", name: "Latte", price: 4.25 },
  { sku: "BEV-003", name: "Cold Brew", price: 4.75 },
  { sku: "BEV-004", name: "Matcha Latte", price: 5 },
  { sku: "FOOD-001", name: "Croissant", price: 3.5 },
  { sku: "FOOD-002", name: "Avocado Toast", price: 8.5 },
  { sku: "FOOD-003", name: "Granola Bowl", price: 7.25 },
  { sku: "FOOD-004", name: "Cookie Pack", price: 5.5 },
  { sku: "MRCH-001", name: "Studio Tote", price: 24 },
  { sku: "MRCH-002", name: "Ceramic Mug", price: 16 },
  { sku: "SVC-001", name: "Workshop Pass", price: 45 },
  { sku: "SVC-002", name: "Gift Card $25", price: 25 },
]

export function suggestedSellPrice(item: { sku?: string; name?: string }): number {
  if (item.sku) {
    const bySku = POS_SELL_PRICES.find((p) => p.sku.toUpperCase() === item.sku!.trim().toUpperCase())
    if (bySku) return bySku.price
  }
  if (item.name) {
    const needle = item.name.trim().toLowerCase()
    const byName = POS_SELL_PRICES.find((p) => {
      const n = p.name.toLowerCase()
      return n === needle || n.includes(needle) || needle.includes(n)
    })
    if (byName) return byName.price
  }
  return 0
}

/** Leads available to link (all stages; prefill works best from Proposal/Negotiation/Won). */
export function listLeadsForQuotation(): Lead[] {
  try {
    return [...loadLeadStore().leads].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  } catch {
    return []
  }
}

export function createSeedQuotationStore(): QuotationStore  {
  if (isSeedBlank()) return { quotations: [] }
  const currency = loadCurrencySettings().code
  const line = (
    id: string,
    description: string,
    quantity: number,
    unitPrice: number,
    extra: Partial<QuotationLine> = {},
  ): QuotationLine => ({
    id,
    description,
    quantity,
    unit: extra.unit ?? "pcs",
    unitPrice,
    discountPercent: extra.discountPercent ?? 0,
    sku: extra.sku,
  })
  const quotations: SalesQuotation[] = [
    {
      id: "qt_seed_01", number: "QT-1001", date: "2026-10-18", validUntil: "2026-11-05",
      customerName: "Kevin Tan", company: "TechSource Asia",
      leadId: "lead_seed_07", leadName: "Warehouse & procurement suite",
      owner: "Bima Prasetyo", status: "sent", currency, discountPercent: 5, taxPercent: 11,
      notes: "Proposal v2 — aligns with the lead in Proposal stage.",
      terms: DEFAULT_TERMS,
      lines: [
        line("qtl_01a", "Warehouse & procurement suite licence", 1, 24000, { unit: "licence" }),
        line("qtl_01b", "Implementation & data migration", 1, 5000, { unit: "project" }),
        line("qtl_01c", "On-site training (2 days)", 2, 1000, { unit: "day" }),
      ],
      updatedAt: "2026-10-18T13:00:00.000Z",
    },
    {
      id: "qt_seed_02", number: "QT-1002", date: "2026-10-16", validUntil: "2026-10-25",
      customerName: "Agus Hartono", company: "PrintHouse Bali",
      leadId: "lead_seed_09", leadName: "Multi-branch POS & inventory",
      owner: "Rizky Ramadhan", status: "sent", currency, discountPercent: 0, taxPercent: 11,
      notes: "Expiring soon — follow up before 25 Oct.",
      terms: DEFAULT_TERMS,
      lines: [
        line("qtl_02a", "Multi-branch POS licence (3 outlets)", 3, 3200, { unit: "outlet" }),
        line("qtl_02b", "Inventory module add-on", 1, 4200, { unit: "licence" }),
        line("qtl_02c", "Staff training & go-live support", 1, 2000, { unit: "project" }),
      ],
      updatedAt: "2026-10-20T10:30:00.000Z",
    },
    {
      id: "qt_seed_03", number: "QT-1003", date: "2026-10-20", validUntil: "2026-11-03",
      customerName: "Dewi Anggraini", company: "Kopi Nusantara Group",
      leadId: "lead_seed_01", leadName: "POS rollout for 3 cafés",
      owner: "Ayu Lestari", status: "draft", currency, discountPercent: 0, taxPercent: 11,
      notes: "Draft from inbound pricing-page lead — hardware bundle to confirm.",
      terms: DEFAULT_TERMS,
      lines: [
        line("qtl_03a", "Café POS licence", 3, 1200, { unit: "outlet" }),
        line("qtl_03b", "Counter hardware bundle (terminal + printer)", 3, 400, { unit: "set", discountPercent: 5 }),
      ],
      updatedAt: "2026-10-20T09:30:00.000Z",
    },
    {
      id: "qt_seed_04", number: "QT-1004", date: "2026-10-14", validUntil: "2026-11-10",
      customerName: "Budi Santoso", company: "PT Sari Pangan Distribution",
      leadId: "lead_seed_05", leadName: "ERP for food distributor",
      owner: "Rizky Ramadhan", status: "draft", currency, discountPercent: 10, taxPercent: 11,
      notes: "Budget approved at lead stage; volume discount applied.",
      terms: DEFAULT_TERMS,
      lines: [
        line("qtl_04a", "ERP core licence — 2 warehouses", 2, 9000, { unit: "site" }),
        line("qtl_04b", "Stock-taking & barcode add-on", 1, 3500, { unit: "licence" }),
        line("qtl_04c", "Implementation & migration", 1, 2500, { unit: "project" }),
      ],
      updatedAt: "2026-10-18T16:40:00.000Z",
    },
    {
      id: "qt_seed_05", number: "QT-1005", date: "2026-10-06", validUntil: "2026-10-20",
      customerName: "Fajar Nugroho", company: "OfficeNest",
      leadId: "lead_seed_10", leadName: "Starter ERP — flagship store",
      owner: "Sari Wulandari", status: "accepted", currency, discountPercent: 0, taxPercent: 11,
      notes: "Accepted 12 Oct — handed over for onboarding (lead won). Sales Orders arrive with a later module.",
      terms: DEFAULT_TERMS,
      lines: [
        line("qtl_05a", "Starter ERP flagship licence", 1, 7500, { unit: "licence" }),
        line("qtl_05b", "Onboarding & training package", 1, 2300, { unit: "project" }),
      ],
      updatedAt: "2026-10-12T15:00:00.000Z",
    },
    {
      id: "qt_seed_06", number: "QT-1006", date: "2026-09-28", validUntil: "2026-10-10",
      customerName: "Linda Chen", company: "Harbour Logistics Singapore",
      leadId: "lead_seed_08", leadName: "Accounting migration project",
      owner: "Ayu Lestari", status: "sent", currency, discountPercent: 0, taxPercent: 11,
      notes: "Validity lapsed 10 Oct — shows as Expired until reopened with new dates.",
      terms: DEFAULT_TERMS,
      lines: [
        line("qtl_06a", "GL + AR/AP migration licence", 1, 14500, { unit: "licence" }),
        line("qtl_06b", "Chart-of-accounts mapping workshop", 2, 2000, { unit: "day" }),
      ],
      updatedAt: "2026-10-16T09:45:00.000Z",
    },
    {
      id: "qt_seed_07", number: "QT-1007", date: "2026-09-30", validUntil: "2026-10-14",
      customerName: "Rina Prasetyo", company: "Apotek Sehat Bersama",
      leadId: "lead_seed_03", leadName: "Inventory system for pharmacy chain",
      owner: "Sari Wulandari", status: "expired", currency, discountPercent: 0, taxPercent: 11,
      notes: "Expired without a reply — reopen to draft to re-issue.",
      terms: DEFAULT_TERMS,
      lines: [
        line("qtl_07a", "Pharmacy inventory licence", 4, 2600, { unit: "outlet" }),
        line("qtl_07b", "Expiry-date tracking add-on", 1, 2100, { unit: "licence" }),
      ],
      updatedAt: "2026-10-14T09:00:00.000Z",
    },
    {
      id: "qt_seed_08", number: "QT-1008", date: "2026-10-11", validUntil: "2026-10-28",
      customerName: "Kadek Ari", company: "Bali Mart Retail",
      leadId: "lead_seed_04", leadName: "Retail checkout upgrade",
      owner: "Ayu Lestari", status: "rejected", currency, discountPercent: 0, taxPercent: 11,
      notes: "Customer deferred to next quarter — reopen if they return.",
      terms: DEFAULT_TERMS,
      lines: [
        line("qtl_08a", "Retail checkout upgrade licence", 1, 2900, { unit: "store" }),
        line("qtl_08b", "Self-checkout hardware kit", 1, 1000, { unit: "set" }),
      ],
      updatedAt: "2026-10-19T08:15:00.000Z",
    },
  ]
  return { quotations }
}

function normalizeLine(raw: Partial<QuotationLine> & { id?: string }, currency: CurrencyCode): QuotationLine | null {
  const description = String(raw.description || "").trim()
  if (!description) return null
  return {
    id: raw.id ? String(raw.id) : createId("qtl"),
    sku: raw.sku ? String(raw.sku).trim() || undefined : undefined,
    description,
    quantity: Math.max(0, Number(raw.quantity) || 0),
    unit: String(raw.unit || "pcs").trim() || "pcs",
    unitPrice: Math.max(0, roundMoney(Number(raw.unitPrice) || 0, { code: currency, locale: "" })),
    discountPercent: clampPercent(raw.discountPercent),
  }
}

function normalizeQuotation(raw: Partial<SalesQuotation> & { id: string }): SalesQuotation | null {
  if (!raw.id || !raw.number) return null
  const currency = isCurrencyCode(raw.currency) ? raw.currency : loadCurrencySettings().code
  const lines = Array.isArray(raw.lines)
    ? raw.lines.map((l) => normalizeLine(l as Partial<QuotationLine>, currency)).filter((l): l is QuotationLine => Boolean(l))
    : []
  const date = String(raw.date || today()).slice(0, 10)
  return {
    id: raw.id,
    number: String(raw.number).trim(),
    date,
    validUntil: String(raw.validUntil || addDays(date, 14)).slice(0, 10),
    customerName: String(raw.customerName || "").trim(),
    company: String(raw.company || "").trim(),
    leadId: raw.leadId ? String(raw.leadId).trim() || undefined : undefined,
    leadName: raw.leadName ? String(raw.leadName).trim() || undefined : undefined,
    owner: String(raw.owner || "").trim(),
    status: isStatus(raw.status) ? raw.status : "draft",
    currency,
    lines,
    discountPercent: clampPercent(raw.discountPercent),
    taxPercent: raw.taxPercent === undefined ? 11 : clampPercent(raw.taxPercent),
    notes: raw.notes ? String(raw.notes).trim() || undefined : undefined,
    terms: raw.terms ? String(raw.terms).trim() || undefined : undefined,
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

export function persistQuotationStore(store: QuotationStore) {
  localStorage.setItem(QUOTATION_STORAGE_KEY, JSON.stringify(store))
  syncStorageKeyToNest(QUOTATION_STORAGE_KEY, store)
}

export function loadQuotationStore(): QuotationStore {
  try {
    const raw = localStorage.getItem(QUOTATION_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { quotations: [] }
      const seed = createSeedQuotationStore()
      persistQuotationStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<QuotationStore>
    const quotations = Array.isArray(parsed.quotations)
      ? parsed.quotations.map((r) => normalizeQuotation(r as Partial<SalesQuotation> & { id: string })).filter((i): i is SalesQuotation => Boolean(i))
      : []
    if (quotations.length === 0) {
      if (isSeedBlank()) return { quotations: [] }
      const seed = createSeedQuotationStore()
      persistQuotationStore(seed)
      return seed
    }
    return { quotations }
  } catch {
    if (isSeedBlank()) return { quotations: [] }
    const seed = createSeedQuotationStore()
    persistQuotationStore(seed)
    return seed
  }
}

export function sortQuotationsNewestFirst(quotations: SalesQuotation[]): SalesQuotation[] {
  return [...quotations].sort((a, b) => {
    const byDate = b.date.localeCompare(a.date)
    if (byDate !== 0) return byDate
    return b.number.localeCompare(a.number)
  })
}

export function summarizeQuotations(quotations: SalesQuotation[], ref = new Date()): QuotationSummary {
  const refDate = businessDate(ref)
  const thisMonth = quotations.filter((q) => isSameMonth(q.date, ref))
  const pending = quotations.filter((q) => effectiveQuotationStatus(q, refDate) === "sent")
  const accepted = quotations.filter((q) => q.status === "accepted" || q.status === "converted")
  const decided = quotations.filter((q) => {
    const eff = effectiveQuotationStatus(q, refDate)
    return eff === "accepted" || eff === "converted" || eff === "rejected" || eff === "expired"
  })
  const expiring = quotations.filter((q) => isExpiringSoon(q, refDate))
  const sum = (list: SalesQuotation[]) => roundMoney(list.reduce((s, q) => s + quotationTotal(q), 0))
  return {
    thisMonthCount: thisMonth.length,
    thisMonthValue: sum(thisMonth),
    pendingCount: pending.length,
    pendingValue: sum(pending),
    acceptedCount: accepted.length,
    acceptedValue: sum(accepted),
    winRate: decided.length > 0 ? (accepted.length / decided.length) * 100 : 0,
    expiringSoonCount: expiring.length,
    expiringSoonValue: sum(expiring),
  }
}

export type QuotationInput = {
  number: string
  date: string
  validUntil: string
  customerName: string
  company: string
  leadId?: string
  leadName?: string
  owner?: string
  currency: CurrencyCode
  lines: Array<{ id?: string; sku?: string; description: string; quantity: number; unit: string; unitPrice: number; discountPercent: number }>
  discountPercent: number
  taxPercent: number
  notes?: string
  terms?: string
}

function buildFields(input: QuotationInput, currency: CurrencyCode): Omit<SalesQuotation, "id" | "status" | "updatedAt"> | { error: string } {
  const number = input.number.trim()
  if (!number) return { error: "Nomor penawaran wajib diisi" }
  if (!input.customerName.trim() && !input.company.trim()) return { error: "Nama pelanggan atau perusahaan wajib diisi" }
  const date = (input.date || today()).slice(0, 10)
  const validUntil = (input.validUntil || addDays(date, 14)).slice(0, 10)
  if (validUntil < date) return { error: "Tanggal berlaku harus sama atau setelah tanggal penawaran" }
  const lines: QuotationLine[] = []
  for (const l of input.lines) {
    const n = normalizeLine(l, currency)
    if (n) lines.push(n)
  }
  if (lines.length === 0) return { error: "Tambahkan minimal satu baris item" }
  return {
    number,
    date,
    validUntil,
    customerName: input.customerName.trim(),
    company: input.company.trim(),
    leadId: input.leadId?.trim() || undefined,
    leadName: input.leadName?.trim() || undefined,
    owner: (input.owner || "").trim(),
    currency,
    lines,
    discountPercent: clampPercent(input.discountPercent),
    taxPercent: clampPercent(input.taxPercent),
    notes: input.notes?.trim() || undefined,
    terms: input.terms?.trim() || undefined,
  }
}

export function createQuotation(input: QuotationInput): SalesQuotation | { error: string } {
  const currency = isCurrencyCode(input.currency) ? input.currency : loadCurrencySettings().code
  const fields = buildFields(input, currency)
  if ("error" in fields) return fields
  return { id: createId(), ...fields, status: "draft", updatedAt: nowIso() }
}

export function updateQuotation(store: QuotationStore, id: string, input: QuotationInput): QuotationStore | { error: string } {
  const existing = store.quotations.find((q) => q.id === id)
  if (!existing) return { error: "Penawaran tidak ditemukan" }
  if (existing.status !== "draft") return { error: "Hanya penawaran draf yang bisa diubah — buka lagi ke draf terlebih dahulu" }
  const duplicate = store.quotations.some((q) => q.id !== id && q.number.trim().toLowerCase() === input.number.trim().toLowerCase())
  if (duplicate) return { error: "Nomor penawaran sudah ada" }
  const currency = isCurrencyCode(input.currency) ? input.currency : existing.currency
  const fields = buildFields(input, currency)
  if ("error" in fields) return fields
  return { quotations: store.quotations.map((q) => (q.id === id ? { ...q, ...fields, updatedAt: nowIso() } : q)) }
}

export function deleteQuotation(store: QuotationStore, id: string): QuotationStore | { error: string } {
  const existing = store.quotations.find((q) => q.id === id)
  if (!existing) return { error: "Penawaran tidak ditemukan" }
  if (existing.status === "accepted" || existing.status === "converted") {
    return { error: `Penawaran berstatus ${quotationStatusLabel(existing.status)} tidak bisa dihapus` }
  }
  return { quotations: store.quotations.filter((q) => q.id !== id) }
}

function setStatus(store: QuotationStore, id: string, next: QuotationStatus, allowedFrom: QuotationStatus[]): QuotationStore | { error: string } {
  const existing = store.quotations.find((q) => q.id === id)
  if (!existing) return { error: "Penawaran tidak ditemukan" }
  if (!allowedFrom.includes(existing.status)) {
    return { error: `Penawaran berstatus ${quotationStatusLabel(existing.status)} tidak bisa dipindah ke ${quotationStatusLabel(next)}` }
  }
  return { quotations: store.quotations.map((q) => (q.id === id ? { ...q, status: next, updatedAt: nowIso() } : q)) }
}

export function sendQuotation(store: QuotationStore, id: string): QuotationStore | { error: string } {
  const existing = store.quotations.find((q) => q.id === id)
  if (!existing) return { error: "Penawaran tidak ditemukan" }
  if (existing.lines.length === 0) return { error: "Tambahkan minimal satu baris item sebelum mengirim" }
  if (effectiveQuotationStatus(existing) === "expired") return { error: "Masa berlaku sudah lewat — perpanjang tanggal berlaku sebelum mengirim" }
  return setStatus(store, id, "sent", ["draft"])
}
export function acceptQuotation(store: QuotationStore, id: string): QuotationStore | { error: string } {
  return setStatus(store, id, "accepted", ["sent"])
}
export function rejectQuotation(store: QuotationStore, id: string): QuotationStore | { error: string } {
  return setStatus(store, id, "rejected", ["sent"])
}
export function expireQuotation(store: QuotationStore, id: string): QuotationStore | { error: string } {
  return setStatus(store, id, "expired", ["draft", "sent"])
}
export function reopenQuotation(store: QuotationStore, id: string): QuotationStore | { error: string } {
  return setStatus(store, id, "draft", ["sent", "rejected", "expired"])
}

export function canEditQuotation(q: Pick<SalesQuotation, "status">): boolean {
  return q.status === "draft"
}
export function canSendQuotation(q: SalesQuotation): boolean {
  return q.status === "draft" && effectiveQuotationStatus(q) !== "expired"
}
export function canAcceptOrRejectQuotation(q: SalesQuotation): boolean {
  return q.status === "sent" && effectiveQuotationStatus(q) !== "expired"
}
