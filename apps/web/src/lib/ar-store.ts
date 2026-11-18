import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import {
  type CurrencyCode,
  CURRENCY_OPTIONS,
  formatMoney,
  loadCurrencySettings,
  roundMoney,
} from "@/lib/currency-settings"
import { businessDate } from "@/lib/business-day"

export const AR_STORAGE_KEY = "starter.finance.ar"
export const AR_UPDATED_EVENT = "ar-updated"

export type ArCustomerStatus = "active" | "inactive"
export type ArInvoiceStatus = "draft" | "sent" | "partial" | "paid" | "overdue"

export type ArCustomer = {
  id: string
  name: string
  email?: string
  company?: string
  status: ArCustomerStatus
  createdAt: string
}

export type ArInvoice = {
  id: string
  number: string
  customerId: string
  /** Stored lifecycle status; overdue is derived when past due. */
  status: Exclude<ArInvoiceStatus, "overdue">
  amount: number
  amountPaid: number
  currency: CurrencyCode
  issueDate: string
  dueDate: string
  memo?: string
  updatedAt: string
}

export type ArPayment = {
  id: string
  invoiceId: string
  amount: number
  date: string
  memo?: string
  createdAt: string
}

export type ArStore = {
  customers: ArCustomer[]
  invoices: ArInvoice[]
  payments: ArPayment[]
}

export type ArAgingBucket = "current" | "1-30" | "31-60" | "61+"

export type ArAgingSummary = {
  current: number
  "1-30": number
  "31-60": number
  "61+": number
}

export type ArReceivableSummary = {
  totalReceivable: number
  overdue: number
  dueSoon: number
  currency: CurrencyCode
  openInvoiceCount: number
  overdueInvoiceCount: number
}

export type ArCustomerRow = ArCustomer & {
  outstanding: number
  overdue: number
  openInvoices: number
}

export const AR_CUSTOMER_STATUSES: {
  label: string
  value: ArCustomerStatus
}[] = [
  { label: "Aktif", value: "active" },
  { label: "Nonaktif", value: "inactive" },
]

export const AR_INVOICE_STATUSES: {
  label: string
  value: ArInvoiceStatus
}[] = [
  { label: "Draft", value: "draft" },
  { label: "Terkirim", value: "sent" },
  { label: "Sebagian", value: "partial" },
  { label: "Lunas", value: "paid" },
  { label: "Lewat jatuh tempo", value: "overdue" },
]

export const AR_AGING_BUCKETS: {
  label: string
  value: ArAgingBucket
}[] = [
  { label: "Belum jatuh tempo", value: "current" },
  { label: "1–30 hari", value: "1-30" },
  { label: "31–60 hari", value: "31-60" },
  { label: "61+ hari", value: "61+" },
]

/** Invoices due within this many days count as “due soon”. */
export const AR_DUE_SOON_DAYS = 7

export function customerStatusLabel(status: ArCustomerStatus): string {
  return (
    AR_CUSTOMER_STATUSES.find((item) => item.value === status)?.label ?? status
  )
}

export function invoiceStatusLabel(status: ArInvoiceStatus): string {
  return (
    AR_INVOICE_STATUSES.find((item) => item.value === status)?.label ?? status
  )
}

export function agingBucketLabel(bucket: ArAgingBucket): string {
  return (
    AR_AGING_BUCKETS.find((item) => item.value === bucket)?.label ?? bucket
  )
}

export function formatArMoney(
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

function createCustomerId(): string {
  return `arc_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function createInvoiceId(): string {
  return `ari_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function createPaymentId(): string {
  return `arp_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function today(): string {
  return businessDate(new Date())
}

function nowIso(): string {
  return new Date().toISOString()
}

function isCurrencyCode(value: unknown): value is CurrencyCode {
  return (
    typeof value === "string" &&
    CURRENCY_OPTIONS.some((option) => option.code === value)
  )
}

function isCustomerStatus(value: unknown): value is ArCustomerStatus {
  return value === "active" || value === "inactive"
}

function isStoredInvoiceStatus(
  value: unknown,
): value is Exclude<ArInvoiceStatus, "overdue"> {
  return (
    value === "draft" ||
    value === "sent" ||
    value === "partial" ||
    value === "paid"
  )
}

function parseDateOnly(value: string): Date {
  const [y, m, d] = value.slice(0, 10).split("-").map(Number)
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1)
}

export function daysPastDue(dueDate: string, asOf = today()): number {
  const due = parseDateOnly(dueDate)
  const asOfDate = parseDateOnly(asOf)
  const ms = asOfDate.getTime() - due.getTime()
  return Math.floor(ms / (1000 * 60 * 60 * 24))
}

export function invoiceOutstanding(invoice: ArInvoice): number {
  return Math.max(0, roundMoney(invoice.amount - invoice.amountPaid, {
    code: invoice.currency,
    locale: "",
  }))
}

export function deriveInvoiceStatus(
  invoice: ArInvoice,
  asOf = today(),
): ArInvoiceStatus {
  if (invoice.status === "draft") return "draft"
  if (invoice.status === "paid" || invoiceOutstanding(invoice) <= 0) {
    return "paid"
  }
  if (daysPastDue(invoice.dueDate, asOf) > 0) return "overdue"
  if (invoice.amountPaid > 0) return "partial"
  return invoice.status === "partial" ? "partial" : "sent"
}

export function agingBucketForInvoice(
  invoice: ArInvoice,
  asOf = today(),
): ArAgingBucket | null {
  const outstanding = invoiceOutstanding(invoice)
  if (outstanding <= 0 || invoice.status === "draft") return null
  const days = daysPastDue(invoice.dueDate, asOf)
  if (days <= 0) return "current"
  if (days <= 30) return "1-30"
  if (days <= 60) return "31-60"
  return "61+"
}

export function createSeedArStore(): ArStore  {
  if (isSeedBlank()) return { customers: [], invoices: [], payments: [] }
  const customers: ArCustomer[] = [
    {
      id: "arc_harbor",
      name: "Maya Chen",
      email: "maya@harborsupplies.com",
      company: "Harbor Supplies Co.",
      status: "active",
      createdAt: "2026-08-12T10:00:00.000Z",
    },
    {
      id: "arc_northwind",
      name: "James Okonkwo",
      email: "james@northwind.example",
      company: "Northwind Retail",
      status: "active",
      createdAt: "2026-07-01T10:00:00.000Z",
    },
    {
      id: "arc_lotus",
      name: "Siti Rahayu",
      email: "siti@lotus.id",
      company: "Lotus Trading",
      status: "active",
      createdAt: "2026-09-05T10:00:00.000Z",
    },
    {
      id: "arc_voxel",
      name: "Alex Rivera",
      email: "alex@voxel.studio",
      company: "Voxel Studio",
      status: "inactive",
      createdAt: "2026-05-20T10:00:00.000Z",
    },
  ]

  const invoices: ArInvoice[] = [
    {
      id: "ari_inv_1001",
      number: "INV-1001",
      customerId: "arc_harbor",
      status: "sent",
      amount: 4_850,
      amountPaid: 0,
      currency: "USD",
      issueDate: "2026-09-15",
      dueDate: "2026-10-15",
      memo: "Q3 restock — packaging",
      updatedAt: "2026-09-15",
    },
    {
      id: "ari_inv_1002",
      number: "INV-1002",
      customerId: "arc_northwind",
      status: "partial",
      amount: 12_000,
      amountPaid: 4_000,
      currency: "USD",
      issueDate: "2026-09-20",
      dueDate: "2026-10-20",
      memo: "Wholesale order #NW-884",
      updatedAt: "2026-10-10",
    },
    {
      id: "ari_inv_1003",
      number: "INV-1003",
      customerId: "arc_lotus",
      status: "sent",
      amount: 28_500_000,
      amountPaid: 0,
      currency: "IDR",
      issueDate: "2026-10-01",
      dueDate: "2026-10-31",
      memo: "October consignment",
      updatedAt: "2026-10-01",
    },
    {
      id: "ari_inv_1004",
      number: "INV-1004",
      customerId: "arc_harbor",
      status: "sent",
      amount: 2_200,
      amountPaid: 0,
      currency: "USD",
      issueDate: "2026-08-01",
      dueDate: "2026-08-31",
      memo: "Freight surcharge — overdue",
      updatedAt: "2026-08-01",
    },
    {
      id: "ari_inv_1005",
      number: "INV-1005",
      customerId: "arc_northwind",
      status: "paid",
      amount: 3_600,
      amountPaid: 3_600,
      currency: "USD",
      issueDate: "2026-08-10",
      dueDate: "2026-09-10",
      memo: "August promo kits",
      updatedAt: "2026-09-08",
    },
    {
      id: "ari_inv_1006",
      number: "INV-1006",
      customerId: "arc_lotus",
      status: "draft",
      amount: 9_750_000,
      amountPaid: 0,
      currency: "IDR",
      issueDate: "2026-10-18",
      dueDate: "2026-11-18",
      memo: "Draft — pending PO confirmation",
      updatedAt: "2026-10-18",
    },
    {
      id: "ari_inv_1007",
      number: "INV-1007",
      customerId: "arc_voxel",
      status: "sent",
      amount: 1_850,
      amountPaid: 0,
      currency: "USD",
      issueDate: "2026-07-01",
      dueDate: "2026-07-31",
      memo: "Design retainer balance",
      updatedAt: "2026-07-01",
    },
    {
      id: "ari_inv_1008",
      number: "INV-1008",
      customerId: "arc_harbor",
      status: "sent",
      amount: 980,
      amountPaid: 0,
      currency: "USD",
      issueDate: "2026-10-12",
      dueDate: "2026-10-26",
      memo: "Due soon — express shipment",
      updatedAt: "2026-10-12",
    },
  ]

  const payments: ArPayment[] = [
    {
      id: "arp_seed_01",
      invoiceId: "ari_inv_1002",
      amount: 4_000,
      date: "2026-10-10",
      memo: "Partial wire",
      createdAt: "2026-10-10T14:20:00.000Z",
    },
    {
      id: "arp_seed_02",
      invoiceId: "ari_inv_1005",
      amount: 3_600,
      date: "2026-09-08",
      memo: "Paid in full",
      createdAt: "2026-09-08T09:05:00.000Z",
    },
  ]

  return { customers, invoices, payments }
}

function normalizeCustomer(
  raw: Partial<ArCustomer> & { id: string },
): ArCustomer | null {
  if (!raw.id || !raw.name) return null
  return {
    id: raw.id,
    name: String(raw.name).trim(),
    email: raw.email ? String(raw.email).trim() : undefined,
    company: raw.company ? String(raw.company).trim() : undefined,
    status: isCustomerStatus(raw.status) ? raw.status : "active",
    createdAt: String(raw.createdAt || nowIso()),
  }
}

function normalizeInvoice(
  raw: Partial<ArInvoice> & { id: string },
): ArInvoice | null {
  if (!raw.id || !raw.customerId || !raw.number) return null
  const currency = isCurrencyCode(raw.currency)
    ? raw.currency
    : loadCurrencySettings().code
  const amount = Math.max(
    0,
    roundMoney(Number(raw.amount) || 0, { code: currency, locale: "" }),
  )
  let amountPaid = Math.max(
    0,
    roundMoney(Number(raw.amountPaid) || 0, { code: currency, locale: "" }),
  )
  if (amountPaid > amount) amountPaid = amount

  let status: Exclude<ArInvoiceStatus, "overdue"> = isStoredInvoiceStatus(
    raw.status,
  )
    ? raw.status
    : "sent"
  if (amountPaid <= 0 && status === "partial") status = "sent"
  if (amountPaid > 0 && amountPaid < amount) status = "partial"
  if (amountPaid >= amount && amount > 0) status = "paid"
  if (status === "draft") {
    amountPaid = 0
  }

  return {
    id: raw.id,
    number: String(raw.number).trim(),
    customerId: String(raw.customerId),
    status,
    amount,
    amountPaid: status === "draft" ? 0 : amountPaid,
    currency,
    issueDate: String(raw.issueDate || today()).slice(0, 10),
    dueDate: String(raw.dueDate || today()).slice(0, 10),
    memo: raw.memo ? String(raw.memo).trim() : undefined,
    updatedAt: String(raw.updatedAt || today()).slice(0, 10),
  }
}

function normalizePayment(
  raw: Partial<ArPayment> & { id: string },
): ArPayment | null {
  if (!raw.id || !raw.invoiceId) return null
  const amount = Math.abs(Number(raw.amount) || 0)
  if (amount <= 0) return null
  return {
    id: raw.id,
    invoiceId: String(raw.invoiceId),
    amount,
    date: String(raw.date || today()).slice(0, 10),
    memo: raw.memo ? String(raw.memo).trim() : undefined,
    createdAt: String(raw.createdAt || nowIso()),
  }
}

export function persistArStore(store: ArStore) {
  localStorage.setItem(AR_STORAGE_KEY, JSON.stringify(store))
  syncStorageKeyToNest(AR_STORAGE_KEY, store)
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(AR_UPDATED_EVENT))
  }
}

export function loadArStore(): ArStore {
  try {
    const raw = localStorage.getItem(AR_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { customers: [], invoices: [], payments: [] }
      const seed = createSeedArStore()
      persistArStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<ArStore>
    const customers = Array.isArray(parsed.customers)
      ? parsed.customers
          .map((row) =>
            normalizeCustomer(row as Partial<ArCustomer> & { id: string }),
          )
          .filter((item): item is ArCustomer => Boolean(item))
      : []
    const invoices = Array.isArray(parsed.invoices)
      ? parsed.invoices
          .map((row) =>
            normalizeInvoice(row as Partial<ArInvoice> & { id: string }),
          )
          .filter((item): item is ArInvoice => Boolean(item))
      : []
    const payments = Array.isArray(parsed.payments)
      ? parsed.payments
          .map((row) =>
            normalizePayment(row as Partial<ArPayment> & { id: string }),
          )
          .filter((item): item is ArPayment => Boolean(item))
      : []

    if (customers.length === 0 && invoices.length === 0) {
      if (isSeedBlank()) return { customers: [], invoices: [], payments: [] }
      const seed = createSeedArStore()
      persistArStore(seed)
      return seed
    }

    return { customers, invoices, payments }
  } catch {
    if (isSeedBlank()) return { customers: [], invoices: [], payments: [] }
    const seed = createSeedArStore()
    persistArStore(seed)
    return seed
  }
}

export function nextInvoiceNumber(invoices: ArInvoice[]): string {
  let max = 1000
  for (const invoice of invoices) {
    const match = /^INV-(\d+)$/i.exec(invoice.number.trim())
    if (match) {
      const n = Number(match[1])
      if (Number.isFinite(n) && n > max) max = n
    }
  }
  return `INV-${max + 1}`
}

export function createArCustomer(input: {
  name: string
  email?: string
  company?: string
  status?: ArCustomerStatus
}): ArCustomer {
  return {
    id: createCustomerId(),
    name: input.name.trim(),
    email: input.email?.trim() || undefined,
    company: input.company?.trim() || undefined,
    status: input.status ?? "active",
    createdAt: nowIso(),
  }
}

export function createArInvoice(input: {
  number?: string
  customerId: string
  status?: Exclude<ArInvoiceStatus, "overdue">
  amount: number
  currency: CurrencyCode
  issueDate?: string
  dueDate?: string
  memo?: string
}): ArInvoice {
  const currency = isCurrencyCode(input.currency)
    ? input.currency
    : loadCurrencySettings().code
  const amount = Math.max(
    0,
    roundMoney(input.amount, { code: currency, locale: "" }),
  )
  const status = input.status ?? "draft"
  return {
    id: createInvoiceId(),
    number: (input.number?.trim() || "INV-0000").trim(),
    customerId: input.customerId,
    status,
    amount,
    amountPaid: 0,
    currency,
    issueDate: (input.issueDate || today()).slice(0, 10),
    dueDate: (input.dueDate || today()).slice(0, 10),
    memo: input.memo?.trim() || undefined,
    updatedAt: today(),
  }
}

export function updateArCustomer(
  store: ArStore,
  id: string,
  patch: Partial<Pick<ArCustomer, "name" | "email" | "company" | "status">>,
): ArStore | { error: string } {
  if (!store.customers.some((item) => item.id === id)) {
    return { error: "Pelanggan tidak ditemukan" }
  }
  return {
    ...store,
    customers: store.customers.map((item) =>
      item.id === id
        ? {
            ...item,
            name: patch.name?.trim() || item.name,
            email:
              patch.email !== undefined
                ? patch.email.trim() || undefined
                : item.email,
            company:
              patch.company !== undefined
                ? patch.company.trim() || undefined
                : item.company,
            status: isCustomerStatus(patch.status) ? patch.status : item.status,
          }
        : item,
    ),
  }
}

/** #198: invoice numbers are unique (case-insensitive) — Indonesian bookkeeping wants one number per document. */
export function isInvoiceNumberTaken(store: ArStore, number: string, exceptId?: string): boolean {
  const key = number.trim().toLowerCase()
  if (!key) return false
  return store.invoices.some((item) => item.id !== exceptId && item.number.trim().toLowerCase() === key)
}

export function updateArInvoice(
  store: ArStore,
  id: string,
  patch: Partial<
    Pick<
      ArInvoice,
      | "number"
      | "customerId"
      | "status"
      | "amount"
      | "currency"
      | "issueDate"
      | "dueDate"
      | "memo"
    >
  >,
): ArStore | { error: string } {
  const existing = store.invoices.find((item) => item.id === id)
  if (!existing) return { error: "Faktur tidak ditemukan" }
  if (patch.number !== undefined && isInvoiceNumberTaken(store, patch.number, id)) {
    return { error: `Nomor faktur ${patch.number.trim()} sudah dipakai` }
  }

  const currency = isCurrencyCode(patch.currency)
    ? patch.currency
    : existing.currency
  const amount =
    patch.amount !== undefined
      ? Math.max(
          0,
          roundMoney(Number(patch.amount) || 0, {
            code: currency,
            locale: "",
          }),
        )
      : existing.amount

  let status: Exclude<ArInvoiceStatus, "overdue"> = isStoredInvoiceStatus(
    patch.status,
  )
    ? patch.status
    : existing.status

  let amountPaid = existing.amountPaid
  if (status === "draft") {
    amountPaid = 0
  } else if (amountPaid > amount) {
    amountPaid = amount
  }

  if (status !== "draft") {
    if (amountPaid >= amount && amount > 0) status = "paid"
    else if (amountPaid > 0) status = "partial"
    else if (status === "paid" || status === "partial") status = "sent"
  }

  return {
    ...store,
    invoices: store.invoices.map((item) =>
      item.id === id
        ? {
            ...item,
            number: patch.number?.trim() || item.number,
            customerId: patch.customerId || item.customerId,
            status,
            amount,
            amountPaid,
            currency,
            issueDate: patch.issueDate
              ? patch.issueDate.slice(0, 10)
              : item.issueDate,
            dueDate: patch.dueDate ? patch.dueDate.slice(0, 10) : item.dueDate,
            memo:
              patch.memo !== undefined
                ? patch.memo.trim() || undefined
                : item.memo,
            updatedAt: today(),
          }
        : item,
    ),
  }
}

/** #198: deletable only while still a draft with no payment recorded. */
export function isDeletableArInvoice(store: ArStore, item: ArInvoice): boolean {
  return item.status === "draft" && item.amountPaid <= 0 && !store.payments.some((payment) => payment.invoiceId === item.id)
}

export function deleteArInvoice(
  store: ArStore,
  id: string,
): ArStore | { error: string } {
  if (!store.invoices.some((item) => item.id === id)) {
    return { error: "Faktur tidak ditemukan" }
  }
  // #198: only an untouched draft may be deleted; anything received/paid is part of the books.
  const target = store.invoices.find((item) => item.id === id)
  if (target && !isDeletableArInvoice(store, target)) {
    return { error: "Faktur sudah diterima/dibayar — tidak bisa dihapus" }
  }
  return {
    ...store,
    invoices: store.invoices.filter((item) => item.id !== id),
    payments: store.payments.filter((item) => item.invoiceId !== id),
  }
}

export function deleteArCustomer(
  store: ArStore,
  id: string,
): ArStore | { error: string } {
  if (!store.customers.some((item) => item.id === id)) {
    return { error: "Pelanggan tidak ditemukan" }
  }
  // #198: refuse while the party still has received/paid documents (open balances or history).
  const locked = store.invoices.filter(
    (item) => item.customerId === id && !isDeletableArInvoice(store, item),
  ).length
  if (locked > 0) {
    return { error: `Pelanggan masih punya ${locked} dokumen aktif — tidak bisa dihapus` }
  }
  const invoiceIds = new Set(
    store.invoices
      .filter((invoice) => invoice.customerId === id)
      .map((invoice) => invoice.id),
  )
  return {
    customers: store.customers.filter((item) => item.id !== id),
    invoices: store.invoices.filter((invoice) => invoice.customerId !== id),
    payments: store.payments.filter(
      (payment) => !invoiceIds.has(payment.invoiceId),
    ),
  }
}

export function recordArPayment(
  store: ArStore,
  input: {
    invoiceId: string
    amount: number
    date?: string
    memo?: string
  },
): ArStore | { error: string } {
  const invoice = store.invoices.find((item) => item.id === input.invoiceId)
  if (!invoice) return { error: "Faktur tidak ditemukan" }
  if (invoice.status === "draft") {
    return { error: "Kirim faktur sebelum mencatat pembayaran" }
  }
  if (invoice.status === "paid" || invoiceOutstanding(invoice) <= 0) {
    return { error: "Faktur sudah lunas" }
  }

  const amount = Math.abs(Number(input.amount) || 0)
  if (amount <= 0) return { error: "Nominal harus lebih dari nol" }

  const rounded = roundMoney(amount, {
    code: invoice.currency,
    locale: "",
  })
  const outstanding = invoiceOutstanding(invoice)
  if (rounded > outstanding) {
    return { error: "Pembayaran melebihi sisa saldo" }
  }

  const amountPaid = roundMoney(invoice.amountPaid + rounded, {
    code: invoice.currency,
    locale: "",
  })
  const status: Exclude<ArInvoiceStatus, "overdue"> =
    amountPaid >= invoice.amount ? "paid" : "partial"

  const payment: ArPayment = {
    id: createPaymentId(),
    invoiceId: invoice.id,
    amount: rounded,
    date: (input.date || today()).slice(0, 10),
    memo: input.memo?.trim() || undefined,
    createdAt: nowIso(),
  }

  return {
    ...store,
    invoices: store.invoices.map((item) =>
      item.id === invoice.id
        ? { ...item, amountPaid, status, updatedAt: today() }
        : item,
    ),
    payments: [payment, ...store.payments],
  }
}

export function summarizeReceivables(
  invoices: ArInvoice[],
  workspaceCurrency: CurrencyCode = loadCurrencySettings().code,
  asOf = today(),
): ArReceivableSummary {
  const open = invoices.filter(
    (invoice) =>
      invoice.status !== "draft" &&
      invoiceOutstanding(invoice) > 0 &&
      invoice.currency === workspaceCurrency,
  )

  let totalReceivable = 0
  let overdue = 0
  let dueSoon = 0
  let overdueInvoiceCount = 0

  for (const invoice of open) {
    const outstanding = invoiceOutstanding(invoice)
    totalReceivable += outstanding
    const days = daysPastDue(invoice.dueDate, asOf)
    if (days > 0) {
      overdue += outstanding
      overdueInvoiceCount += 1
    } else if (days >= -AR_DUE_SOON_DAYS) {
      dueSoon += outstanding
    }
  }

  return {
    totalReceivable,
    overdue,
    dueSoon,
    currency: workspaceCurrency,
    openInvoiceCount: open.length,
    overdueInvoiceCount,
  }
}

export function summarizeAging(
  invoices: ArInvoice[],
  workspaceCurrency: CurrencyCode = loadCurrencySettings().code,
  asOf = today(),
): ArAgingSummary {
  const summary: ArAgingSummary = {
    current: 0,
    "1-30": 0,
    "31-60": 0,
    "61+": 0,
  }

  for (const invoice of invoices) {
    if (invoice.currency !== workspaceCurrency) continue
    const bucket = agingBucketForInvoice(invoice, asOf)
    if (!bucket) continue
    summary[bucket] += invoiceOutstanding(invoice)
  }

  return summary
}

export function buildCustomerRows(
  store: ArStore,
  workspaceCurrency: CurrencyCode = loadCurrencySettings().code,
  asOf = today(),
): ArCustomerRow[] {
  return store.customers.map((customer) => {
    const customerInvoices = store.invoices.filter(
      (invoice) =>
        invoice.customerId === customer.id &&
        invoice.currency === workspaceCurrency &&
        invoice.status !== "draft",
    )
    let outstanding = 0
    let overdue = 0
    let openInvoices = 0
    for (const invoice of customerInvoices) {
      const bal = invoiceOutstanding(invoice)
      if (bal <= 0) continue
      openInvoices += 1
      outstanding += bal
      if (daysPastDue(invoice.dueDate, asOf) > 0) overdue += bal
    }
    return {
      ...customer,
      outstanding,
      overdue,
      openInvoices,
    }
  })
}

export function sortInvoicesNewestFirst(invoices: ArInvoice[]): ArInvoice[] {
  return [...invoices].sort((a, b) => {
    if (a.issueDate !== b.issueDate) return b.issueDate.localeCompare(a.issueDate)
    return b.number.localeCompare(a.number)
  })
}
