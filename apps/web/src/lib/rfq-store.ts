import { isSeedBlank } from "@/lib/seed-profile"
import {
  type CurrencyCode,
  CURRENCY_OPTIONS,
  formatMoney,
  loadCurrencySettings,
  roundMoney,
} from "@/lib/currency-settings"
import { loadPrStore, type PurchaseRequisition } from "@/lib/pr-store"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { businessDate } from "@/lib/business-day"
import { nextDocNumber, rememberDocNumbers } from "@/lib/doc-number"

export const RFQ_STORAGE_KEY = "starter.procurement.rfq"

export type RfqStatus =
  | "draft"
  | "sent"
  | "received"
  | "awarded"
  | "cancelled"

export type RfqLine = {
  id: string
  description: string
  quantity: number
  unit: string
}

export type RfqVendorQuote = {
  id: string
  vendorName: string
  amount: number
  notes?: string
  recordedAt: string
}

export type RequestForQuotation = {
  id: string
  number: string
  prId?: string
  prNumber?: string
  date: string
  dueDate: string
  status: RfqStatus
  currency: CurrencyCode
  invitees: string[]
  lines: RfqLine[]
  quotes: RfqVendorQuote[]
  awardedVendor?: string
  notes?: string
  updatedAt: string
}

export type RfqStore = {
  rfqs: RequestForQuotation[]
}

export type RfqSummary = {
  openCount: number
  awaitingQuotesCount: number
  awardedThisMonthCount: number
}

export const RFQ_STATUSES: {
  label: string
  value: RfqStatus
}[] = [
  { label: "Draft", value: "draft" },
  { label: "Terkirim", value: "sent" },
  { label: "Diterima", value: "received" },
  { label: "Ada pemenang", value: "awarded" },
  { label: "Dibatalkan", value: "cancelled" },
]

export function rfqStatusLabel(status: RfqStatus): string {
  return RFQ_STATUSES.find((item) => item.value === status)?.label ?? status
}

export function formatRfqMoney(
  amount: number,
  currency: CurrencyCode,
): string {
  const option =
    CURRENCY_OPTIONS.find((item) => item.code === currency) ??
    CURRENCY_OPTIONS[0]
  return formatMoney(amount, {
    code: currency,
    locale: option.defaultLocale,
  })
}

function today(): string {
  return businessDate(new Date())
}

function nowIso(): string {
  return new Date().toISOString()
}

function createRfqId(): string {
  return `rfq_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function createLineId(): string {
  return `rfql_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function createQuoteId(): string {
  return `rfqq_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function isRfqStatus(value: unknown): value is RfqStatus {
  return (
    value === "draft" ||
    value === "sent" ||
    value === "received" ||
    value === "awarded" ||
    value === "cancelled"
  )
}

function isCurrencyCode(value: unknown): value is CurrencyCode {
  return CURRENCY_OPTIONS.some((option) => option.code === value)
}

function isSameMonth(dateStr: string, reference = new Date()): boolean {
  const date = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(date.getTime())) return false
  return (
    date.getFullYear() === reference.getFullYear() &&
    date.getMonth() === reference.getMonth()
  )
}

function addDays(dateStr: string, days: number): string {
  const date = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  date.setDate(date.getDate() + days)
  return businessDate(date)
}

/** #229: device-tagged, never-reused RFQ number (see `doc-number.ts`). */
export function nextRfqNumber(rfqs: RequestForQuotation[]): string {
  return nextDocNumber("RFQ", rfqs.map((item) => item.number), 2000)
}

export function listApprovedPurchaseRequisitions(): PurchaseRequisition[] {
  try {
    const store = loadPrStore()
    return store.requisitions
      .filter((item) => item.status === "approved" || item.status === "ordered")
      .sort((a, b) => b.number.localeCompare(a.number))
  } catch {
    return []
  }
}

export function createSeedRfqStore(): RfqStore  {
  if (isSeedBlank()) return { rfqs: [] }
  const currency = loadCurrencySettings().code

  const rfqs: RequestForQuotation[] = [
    {
      id: "rfq_seed_01",
      number: "RFQ-2001",
      prId: "pr_seed_02",
      prNumber: "PR-1002",
      date: "2026-10-17",
      dueDate: "2026-10-24",
      status: "sent",
      currency,
      invitees: ["TechSource Asia", "Nova Hardware", "ByteSupply Co."],
      notes: "Laptops and docks for support desk",
      lines: [
        {
          id: "rfql_seed_01a",
          description: 'Laptop 14" business',
          quantity: 3,
          unit: "pcs",
        },
        {
          id: "rfql_seed_01b",
          description: "USB-C docking station",
          quantity: 3,
          unit: "pcs",
        },
      ],
      quotes: [],
      updatedAt: "2026-10-17T09:30:00.000Z",
    },
    {
      id: "rfq_seed_02",
      number: "RFQ-2002",
      date: "2026-10-14",
      dueDate: "2026-10-21",
      status: "received",
      currency,
      invitees: ["SafetyFirst Supplies", "IndoProtect"],
      notes: "PPE restock quotes",
      lines: [
        {
          id: "rfql_seed_02a",
          description: "Safety gloves — nitrile L",
          quantity: 40,
          unit: "box",
        },
        {
          id: "rfql_seed_02b",
          description: "Cable ties assortment",
          quantity: 20,
          unit: "pack",
        },
      ],
      quotes: [
        {
          id: "rfqq_seed_02a",
          vendorName: "SafetyFirst Supplies",
          amount: 860,
          notes: "Includes free shipping",
          recordedAt: "2026-10-18T11:00:00.000Z",
        },
        {
          id: "rfqq_seed_02b",
          vendorName: "IndoProtect",
          amount: 795,
          recordedAt: "2026-10-19T08:20:00.000Z",
        },
      ],
      updatedAt: "2026-10-19T08:20:00.000Z",
    },
    {
      id: "rfq_seed_03",
      number: "RFQ-2003",
      date: "2026-10-19",
      dueDate: "2026-10-28",
      status: "draft",
      currency,
      invitees: ["Warehouse Pro", "PackRight ID"],
      lines: [
        {
          id: "rfql_seed_03a",
          description: "Pallet wrap film 500mm",
          quantity: 12,
          unit: "roll",
        },
      ],
      quotes: [],
      updatedAt: "2026-10-19T15:10:00.000Z",
    },
    {
      id: "rfq_seed_04",
      number: "RFQ-2004",
      date: "2026-10-05",
      dueDate: "2026-10-12",
      status: "awarded",
      currency,
      invitees: ["PrintHouse Bali", "SignCraft"],
      awardedVendor: "PrintHouse Bali",
      notes: "Trade-show materials",
      lines: [
        {
          id: "rfql_seed_04a",
          description: "Trade-show banner stand",
          quantity: 4,
          unit: "pcs",
        },
        {
          id: "rfql_seed_04b",
          description: "Brochures — A5 gloss",
          quantity: 2_000,
          unit: "pcs",
        },
      ],
      quotes: [
        {
          id: "rfqq_seed_04a",
          vendorName: "PrintHouse Bali",
          amount: 720,
          recordedAt: "2026-10-08T10:00:00.000Z",
        },
        {
          id: "rfqq_seed_04b",
          vendorName: "SignCraft",
          amount: 780,
          recordedAt: "2026-10-09T14:30:00.000Z",
        },
      ],
      updatedAt: "2026-10-10T09:00:00.000Z",
    },
    {
      id: "rfq_seed_05",
      number: "RFQ-2005",
      date: "2026-10-11",
      dueDate: "2026-10-18",
      status: "cancelled",
      currency,
      invitees: ["OfficeNest"],
      notes: "Budget deferred",
      lines: [
        {
          id: "rfql_seed_05a",
          description: "Ergonomic office chair",
          quantity: 6,
          unit: "pcs",
        },
      ],
      quotes: [],
      updatedAt: "2026-10-13T12:00:00.000Z",
    },
  ]

  return { rfqs }
}

function normalizeLine(
  raw: Partial<RfqLine> & { id?: string },
): RfqLine | null {
  const description = String(raw.description || "").trim()
  if (!description) return null
  return {
    id: raw.id ? String(raw.id) : createLineId(),
    description,
    quantity: Math.max(0, Number(raw.quantity) || 0),
    unit: String(raw.unit || "pcs").trim() || "pcs",
  }
}

function normalizeInvitees(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const names = raw
    .map((item) => String(item || "").trim())
    .filter(Boolean)
  return [...new Set(names)]
}

function normalizeQuote(
  raw: Partial<RfqVendorQuote> & { id?: string },
  currency: CurrencyCode,
): RfqVendorQuote | null {
  const vendorName = String(raw.vendorName || "").trim()
  if (!vendorName) return null
  return {
    id: raw.id ? String(raw.id) : createQuoteId(),
    vendorName,
    amount: Math.max(
      0,
      roundMoney(Number(raw.amount) || 0, { code: currency, locale: "" }),
    ),
    notes: raw.notes ? String(raw.notes).trim() : undefined,
    recordedAt: String(raw.recordedAt || nowIso()),
  }
}

function normalizeRfq(
  raw: Partial<RequestForQuotation> & { id: string },
): RequestForQuotation | null {
  if (!raw.id || !raw.number) return null
  const currency = isCurrencyCode(raw.currency)
    ? raw.currency
    : loadCurrencySettings().code
  const lines = Array.isArray(raw.lines)
    ? raw.lines
        .map((line) => normalizeLine(line as Partial<RfqLine> & { id?: string }))
        .filter((line): line is RfqLine => Boolean(line))
    : []
  const quotes = Array.isArray(raw.quotes)
    ? raw.quotes
        .map((quote) =>
          normalizeQuote(
            quote as Partial<RfqVendorQuote> & { id?: string },
            currency,
          ),
        )
        .filter((quote): quote is RfqVendorQuote => Boolean(quote))
    : []

  const date = String(raw.date || today()).slice(0, 10)
  return {
    id: raw.id,
    number: String(raw.number).trim(),
    prId: raw.prId ? String(raw.prId).trim() : undefined,
    prNumber: raw.prNumber ? String(raw.prNumber).trim() : undefined,
    date,
    dueDate: String(raw.dueDate || addDays(date, 7)).slice(0, 10),
    status: isRfqStatus(raw.status) ? raw.status : "draft",
    currency,
    invitees: normalizeInvitees(raw.invitees),
    lines,
    quotes,
    awardedVendor: raw.awardedVendor
      ? String(raw.awardedVendor).trim()
      : undefined,
    notes: raw.notes ? String(raw.notes).trim() : undefined,
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

export function persistRfqStore(store: RfqStore) {
  localStorage.setItem(RFQ_STORAGE_KEY, JSON.stringify(store))
  rememberDocNumbers("RFQ", store.rfqs.map((item) => item.number))
  syncStorageKeyToNest(RFQ_STORAGE_KEY, store)
}

export function loadRfqStore(): RfqStore {
  try {
    const raw = localStorage.getItem(RFQ_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { rfqs: [] }
      const seed = createSeedRfqStore()
      persistRfqStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<RfqStore>
    const rfqs = Array.isArray(parsed.rfqs)
      ? parsed.rfqs
          .map((row) =>
            normalizeRfq(row as Partial<RequestForQuotation> & { id: string }),
          )
          .filter((item): item is RequestForQuotation => Boolean(item))
      : []

    if (rfqs.length === 0) {
      if (isSeedBlank()) return { rfqs: [] }
      const seed = createSeedRfqStore()
      persistRfqStore(seed)
      return seed
    }

    return { rfqs }
  } catch {
    if (isSeedBlank()) return { rfqs: [] }
    const seed = createSeedRfqStore()
    persistRfqStore(seed)
    return seed
  }
}

export function sortRfqsNewestFirst(
  rfqs: RequestForQuotation[],
): RequestForQuotation[] {
  return [...rfqs].sort((a, b) => {
    const byDate = b.date.localeCompare(a.date)
    if (byDate !== 0) return byDate
    return b.number.localeCompare(a.number)
  })
}

export function summarizeRfq(rfqs: RequestForQuotation[]): RfqSummary {
  const open = rfqs.filter(
    (item) =>
      item.status === "draft" ||
      item.status === "sent" ||
      item.status === "received",
  )
  const awaiting = rfqs.filter((item) => item.status === "sent")
  const awardedThisMonth = rfqs.filter(
    (item) => item.status === "awarded" && isSameMonth(item.updatedAt),
  )

  return {
    openCount: open.length,
    awaitingQuotesCount: awaiting.length,
    awardedThisMonthCount: awardedThisMonth.length,
  }
}

export function createRequestForQuotation(input: {
  number: string
  date: string
  dueDate: string
  status?: RfqStatus
  currency: CurrencyCode
  prId?: string
  prNumber?: string
  invitees: string[]
  lines: Array<{
    description: string
    quantity: number
    unit: string
  }>
  notes?: string
}): RequestForQuotation | { error: string } {
  const number = input.number.trim()
  if (!number) return { error: "Nomor RFQ wajib diisi" }

  const invitees = normalizeInvitees(input.invitees)
  if (invitees.length === 0) {
    return { error: "Undang minimal satu pemasok" }
  }

  const currency = isCurrencyCode(input.currency)
    ? input.currency
    : loadCurrencySettings().code

  const lines: RfqLine[] = []
  for (const line of input.lines) {
    const normalized = normalizeLine(line)
    if (normalized) lines.push(normalized)
  }
  if (lines.length === 0) {
    return { error: "Tambahkan minimal satu baris item" }
  }

  const date = (input.date || today()).slice(0, 10)
  return {
    id: createRfqId(),
    number,
    prId: input.prId?.trim() || undefined,
    prNumber: input.prNumber?.trim() || undefined,
    date,
    dueDate: (input.dueDate || addDays(date, 7)).slice(0, 10),
    status: input.status ?? "draft",
    currency,
    invitees,
    lines,
    quotes: [],
    notes: input.notes?.trim() || undefined,
    updatedAt: nowIso(),
  }
}

export function updateRequestForQuotation(
  store: RfqStore,
  id: string,
  input: {
    number: string
    date: string
    dueDate: string
    currency: CurrencyCode
    prId?: string
    prNumber?: string
    invitees: string[]
    lines: Array<{
      id?: string
      description: string
      quantity: number
      unit: string
    }>
    notes?: string
  },
): RfqStore | { error: string } {
  const existing = store.rfqs.find((item) => item.id === id)
  if (!existing) return { error: "RFQ tidak ditemukan" }
  if (existing.status !== "draft") {
    return { error: "Hanya RFQ draf yang bisa diubah" }
  }

  const number = input.number.trim()
  if (!number) return { error: "Nomor RFQ wajib diisi" }

  const duplicate = store.rfqs.some(
    (item) =>
      item.id !== id &&
      item.number.trim().toLowerCase() === number.toLowerCase(),
  )
  if (duplicate) return { error: "Nomor RFQ sudah ada" }

  const invitees = normalizeInvitees(input.invitees)
  if (invitees.length === 0) {
    return { error: "Undang minimal satu pemasok" }
  }

  const currency = isCurrencyCode(input.currency)
    ? input.currency
    : existing.currency

  const lines: RfqLine[] = []
  for (const line of input.lines) {
    const normalized = normalizeLine(line)
    if (normalized) lines.push(normalized)
  }
  if (lines.length === 0) {
    return { error: "Tambahkan minimal satu baris item" }
  }

  const date = (input.date || today()).slice(0, 10)
  return {
    rfqs: store.rfqs.map((item) =>
      item.id === id
        ? {
            ...item,
            number,
            prId: input.prId?.trim() || undefined,
            prNumber: input.prNumber?.trim() || undefined,
            date,
            dueDate: (input.dueDate || addDays(date, 7)).slice(0, 10),
            currency,
            invitees,
            lines,
            notes: input.notes?.trim() || undefined,
            updatedAt: nowIso(),
          }
        : item,
    ),
  }
}

export function deleteRequestForQuotation(
  store: RfqStore,
  id: string,
): RfqStore | { error: string } {
  const existing = store.rfqs.find((item) => item.id === id)
  if (!existing) return { error: "RFQ tidak ditemukan" }
  if (existing.status === "awarded") {
    return { error: "RFQ yang sudah ada pemenangnya tidak bisa dihapus" }
  }
  return {
    rfqs: store.rfqs.filter((item) => item.id !== id),
  }
}

export function sendRequestForQuotation(
  store: RfqStore,
  id: string,
): RfqStore | { error: string } {
  const existing = store.rfqs.find((item) => item.id === id)
  if (!existing) return { error: "RFQ tidak ditemukan" }
  if (existing.status !== "draft") {
    return { error: "Hanya RFQ draf yang bisa dikirim" }
  }
  if (existing.invitees.length === 0) {
    return { error: "Undang minimal satu pemasok sebelum mengirim" }
  }
  if (existing.lines.length === 0) {
    return { error: "Tambahkan minimal satu baris item sebelum mengirim" }
  }
  return {
    rfqs: store.rfqs.map((item) =>
      item.id === id
        ? { ...item, status: "sent", updatedAt: nowIso() }
        : item,
    ),
  }
}

export function recordVendorQuote(
  store: RfqStore,
  id: string,
  input: { vendorName: string; amount: number; notes?: string },
): RfqStore | { error: string } {
  const existing = store.rfqs.find((item) => item.id === id)
  if (!existing) return { error: "RFQ tidak ditemukan" }
  if (existing.status !== "sent" && existing.status !== "received") {
    return { error: "Penawaran hanya bisa dicatat untuk RFQ yang terkirim atau sudah menerima penawaran" }
  }

  const vendorName = input.vendorName.trim()
  if (!vendorName) return { error: "Nama pemasok wajib diisi" }
  if (!existing.invitees.some((name) => name === vendorName)) {
    return { error: "Pemasok harus ada di daftar undangan" }
  }

  const amount = Math.max(
    0,
    roundMoney(Number(input.amount) || 0, {
      code: existing.currency,
      locale: "",
    }),
  )
  if (amount <= 0) return { error: "Nominal penawaran harus lebih dari nol" }

  const quote: RfqVendorQuote = {
    id: createQuoteId(),
    vendorName,
    amount,
    notes: input.notes?.trim() || undefined,
    recordedAt: nowIso(),
  }

  const quotes = [
    ...existing.quotes.filter((item) => item.vendorName !== vendorName),
    quote,
  ]

  return {
    rfqs: store.rfqs.map((item) =>
      item.id === id
        ? {
            ...item,
            quotes,
            status: "received",
            updatedAt: nowIso(),
          }
        : item,
    ),
  }
}

export function awardRequestForQuotation(
  store: RfqStore,
  id: string,
  vendorName: string,
): RfqStore | { error: string } {
  const existing = store.rfqs.find((item) => item.id === id)
  if (!existing) return { error: "RFQ tidak ditemukan" }
  if (existing.status !== "received") {
    return { error: "Hanya RFQ yang sudah menerima penawaran yang bisa ditetapkan pemenangnya" }
  }

  const name = vendorName.trim()
  if (!name) return { error: "Pilih pemasok pemenang" }
  const hasQuote = existing.quotes.some((quote) => quote.vendorName === name)
  if (!hasQuote) {
    return { error: "Pemasok pemenang harus punya penawaran tercatat" }
  }

  return {
    rfqs: store.rfqs.map((item) =>
      item.id === id
        ? {
            ...item,
            status: "awarded",
            awardedVendor: name,
            updatedAt: nowIso(),
          }
        : item,
    ),
  }
}

export function cancelRequestForQuotation(
  store: RfqStore,
  id: string,
): RfqStore | { error: string } {
  const existing = store.rfqs.find((item) => item.id === id)
  if (!existing) return { error: "RFQ tidak ditemukan" }
  if (
    existing.status === "awarded" ||
    existing.status === "cancelled"
  ) {
    return {
      error: `RFQ berstatus ${rfqStatusLabel(existing.status).toLowerCase()} tidak bisa dibatalkan`,
    }
  }
  return {
    rfqs: store.rfqs.map((item) =>
      item.id === id
        ? { ...item, status: "cancelled", updatedAt: nowIso() }
        : item,
    ),
  }
}

export function canEditRfq(status: RfqStatus): boolean {
  return status === "draft"
}

export function canSendRfq(status: RfqStatus): boolean {
  return status === "draft"
}

export function canRecordQuote(status: RfqStatus): boolean {
  return status === "sent" || status === "received"
}

export function canAwardRfq(status: RfqStatus): boolean {
  return status === "received"
}

export function canCancelRfq(status: RfqStatus): boolean {
  return status === "draft" || status === "sent" || status === "received"
}
