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

export const AP_STORAGE_KEY = "starter.finance.ap"
export const AP_UPDATED_EVENT = "ap-updated"

export type ApVendorStatus = "active" | "inactive"
/** `void` = tagihan dibatalkan (mis. GRN dibalik/direvisi): tetap tercatat, tidak lagi utang. */
export type ApBillStatus = "draft" | "received" | "partial" | "paid" | "overdue" | "void"

export type ApVendor = {
  id: string
  name: string
  email?: string
  company?: string
  status: ApVendorStatus
  createdAt: string
}

export type ApBill = {
  id: string
  number: string
  vendorId: string
  /** Stored lifecycle status; overdue is derived when past due. */
  status: Exclude<ApBillStatus, "overdue">
  amount: number
  amountPaid: number
  currency: CurrencyCode
  issueDate: string
  dueDate: string
  memo?: string
  updatedAt: string
  /** Hanya untuk `status: "void"`: kapan dibatalkan dan alasannya. */
  voidedAt?: string
  voidNote?: string
}

export type ApPayment = {
  id: string
  billId: string
  amount: number
  date: string
  memo?: string
  createdAt: string
}

export type ApStore = {
  vendors: ApVendor[]
  bills: ApBill[]
  payments: ApPayment[]
}

export type ApAgingBucket = "current" | "1-30" | "31-60" | "61+"

export type ApAgingSummary = {
  current: number
  "1-30": number
  "31-60": number
  "61+": number
}

export type ApPayableSummary = {
  totalPayable: number
  overdue: number
  dueSoon: number
  currency: CurrencyCode
  openBillCount: number
  overdueBillCount: number
}

export type ApVendorRow = ApVendor & {
  outstanding: number
  overdue: number
  openBills: number
}

export const AP_VENDOR_STATUSES: {
  label: string
  value: ApVendorStatus
}[] = [
  { label: "Aktif", value: "active" },
  { label: "Nonaktif", value: "inactive" },
]

export const AP_BILL_STATUSES: {
  label: string
  value: ApBillStatus
}[] = [
  { label: "Draft", value: "draft" },
  { label: "Diterima", value: "received" },
  { label: "Sebagian", value: "partial" },
  { label: "Lunas", value: "paid" },
  { label: "Lewat jatuh tempo", value: "overdue" },
  { label: "Dibatalkan", value: "void" },
]

export const AP_AGING_BUCKETS: {
  label: string
  value: ApAgingBucket
}[] = [
  { label: "Belum jatuh tempo", value: "current" },
  { label: "1–30 hari", value: "1-30" },
  { label: "31–60 hari", value: "31-60" },
  { label: "61+ hari", value: "61+" },
]

/** Bills due within this many days count as “due soon”. */
export const AP_DUE_SOON_DAYS = 7

export function vendorStatusLabel(status: ApVendorStatus): string {
  return (
    AP_VENDOR_STATUSES.find((item) => item.value === status)?.label ?? status
  )
}

export function billStatusLabel(status: ApBillStatus): string {
  return (
    AP_BILL_STATUSES.find((item) => item.value === status)?.label ?? status
  )
}

export function agingBucketLabel(bucket: ApAgingBucket): string {
  return (
    AP_AGING_BUCKETS.find((item) => item.value === bucket)?.label ?? bucket
  )
}

export function formatApMoney(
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

function createVendorId(): string {
  return `apv_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function createBillId(): string {
  return `apb_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function createApPaymentId(): string {
  return `app_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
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

function isVendorStatus(value: unknown): value is ApVendorStatus {
  return value === "active" || value === "inactive"
}

function isStoredBillStatus(
  value: unknown,
): value is Exclude<ApBillStatus, "overdue"> {
  return (
    value === "draft" ||
    value === "received" ||
    value === "partial" ||
    value === "paid" ||
    value === "void"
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

export function billOutstanding(bill: ApBill): number {
  if (bill.status === "void") return 0
  return Math.max(0, roundMoney(bill.amount - bill.amountPaid, {
    code: bill.currency,
    locale: "",
  }))
}

export function deriveBillStatus(
  bill: ApBill,
  asOf = today(),
): ApBillStatus {
  if (bill.status === "void") return "void"
  if (bill.status === "draft") return "draft"
  if (bill.status === "paid" || billOutstanding(bill) <= 0) {
    return "paid"
  }
  if (daysPastDue(bill.dueDate, asOf) > 0) return "overdue"
  if (bill.amountPaid > 0) return "partial"
  return bill.status === "partial" ? "partial" : "received"
}

export function agingBucketForBill(
  bill: ApBill,
  asOf = today(),
): ApAgingBucket | null {
  const outstanding = billOutstanding(bill)
  if (outstanding <= 0 || bill.status === "draft") return null
  const days = daysPastDue(bill.dueDate, asOf)
  if (days <= 0) return "current"
  if (days <= 30) return "1-30"
  if (days <= 60) return "31-60"
  return "61+"
}

export function createSeedApStore(): ApStore  {
  if (isSeedBlank()) return { vendors: [], bills: [], payments: [] }
  const vendors: ApVendor[] = [
    {
      id: "apv_papertrail",
      name: "Rina Wulandari",
      email: "billing@papertrail.id",
      company: "PaperTrail Office Supplies",
      status: "active",
      createdAt: "2026-08-12T10:00:00.000Z",
    },
    {
      id: "apv_cloudline",
      name: "Daniel Park",
      email: "ap@cloudline.io",
      company: "Cloudline SaaS",
      status: "active",
      createdAt: "2026-07-01T10:00:00.000Z",
    },
    {
      id: "apv_nusantara",
      name: "Budi Santoso",
      email: "finance@nusantara-logistik.id",
      company: "Nusantara Logistik",
      status: "active",
      createdAt: "2026-09-05T10:00:00.000Z",
    },
    {
      id: "apv_forge",
      name: "Elena Vargas",
      email: "accounts@forge-tools.com",
      company: "Forge Tools Ltd.",
      status: "inactive",
      createdAt: "2026-05-20T10:00:00.000Z",
    },
  ]

  const bills: ApBill[] = [
    {
      id: "apb_bill_2001",
      number: "BILL-2001",
      vendorId: "apv_papertrail",
      status: "received",
      amount: 1_250,
      amountPaid: 0,
      currency: "USD",
      issueDate: "2026-09-15",
      dueDate: "2026-10-15",
      memo: "Stationery restock — Q3",
      updatedAt: "2026-09-15",
    },
    {
      id: "apb_bill_2002",
      number: "BILL-2002",
      vendorId: "apv_cloudline",
      status: "partial",
      amount: 4_800,
      amountPaid: 1_600,
      currency: "USD",
      issueDate: "2026-09-20",
      dueDate: "2026-10-20",
      memo: "Annual seats — Pro plan",
      updatedAt: "2026-10-10",
    },
    {
      id: "apb_bill_2003",
      number: "BILL-2003",
      vendorId: "apv_nusantara",
      status: "received",
      amount: 18_750_000,
      amountPaid: 0,
      currency: "IDR",
      issueDate: "2026-10-01",
      dueDate: "2026-10-31",
      memo: "October freight & handling",
      updatedAt: "2026-10-01",
    },
    {
      id: "apb_bill_2004",
      number: "BILL-2004",
      vendorId: "apv_papertrail",
      status: "received",
      amount: 890,
      amountPaid: 0,
      currency: "USD",
      issueDate: "2026-08-01",
      dueDate: "2026-08-31",
      memo: "Toner cartridges — overdue",
      updatedAt: "2026-08-01",
    },
    {
      id: "apb_bill_2005",
      number: "BILL-2005",
      vendorId: "apv_cloudline",
      status: "paid",
      amount: 2_400,
      amountPaid: 2_400,
      currency: "USD",
      issueDate: "2026-08-10",
      dueDate: "2026-09-10",
      memo: "August add-on modules",
      updatedAt: "2026-09-08",
    },
    {
      id: "apb_bill_2006",
      number: "BILL-2006",
      vendorId: "apv_nusantara",
      status: "draft",
      amount: 6_200_000,
      amountPaid: 0,
      currency: "IDR",
      issueDate: "2026-10-18",
      dueDate: "2026-11-18",
      memo: "Draft — pending delivery note",
      updatedAt: "2026-10-18",
    },
    {
      id: "apb_bill_2007",
      number: "BILL-2007",
      vendorId: "apv_forge",
      status: "received",
      amount: 3_150,
      amountPaid: 0,
      currency: "USD",
      issueDate: "2026-07-01",
      dueDate: "2026-07-31",
      memo: "Workshop tooling balance",
      updatedAt: "2026-07-01",
    },
    {
      id: "apb_bill_2008",
      number: "BILL-2008",
      vendorId: "apv_papertrail",
      status: "received",
      amount: 420,
      amountPaid: 0,
      currency: "USD",
      issueDate: "2026-10-12",
      dueDate: "2026-10-26",
      memo: "Due soon — express courier",
      updatedAt: "2026-10-12",
    },
  ]

  const payments: ApPayment[] = [
    {
      id: "app_seed_01",
      billId: "apb_bill_2002",
      amount: 1_600,
      date: "2026-10-10",
      memo: "Partial wire",
      createdAt: "2026-10-10T14:20:00.000Z",
    },
    {
      id: "app_seed_02",
      billId: "apb_bill_2005",
      amount: 2_400,
      date: "2026-09-08",
      memo: "Paid in full",
      createdAt: "2026-09-08T09:05:00.000Z",
    },
  ]

  return { vendors, bills, payments }
}

function normalizeVendor(
  raw: Partial<ApVendor> & { id: string },
): ApVendor | null {
  if (!raw.id || !raw.name) return null
  return {
    id: raw.id,
    name: String(raw.name).trim(),
    email: raw.email ? String(raw.email).trim() : undefined,
    company: raw.company ? String(raw.company).trim() : undefined,
    status: isVendorStatus(raw.status) ? raw.status : "active",
    createdAt: String(raw.createdAt || nowIso()),
  }
}

function normalizeBill(
  raw: Partial<ApBill> & { id: string },
): ApBill | null {
  if (!raw.id || !raw.vendorId || !raw.number) return null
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

  let status: Exclude<ApBillStatus, "overdue"> = isStoredBillStatus(
    raw.status,
  )
    ? raw.status
    : "received"
  if (status !== "void") {
    if (amountPaid <= 0 && status === "partial") status = "received"
    if (amountPaid > 0 && amountPaid < amount) status = "partial"
    if (amountPaid >= amount && amount > 0) status = "paid"
  }
  if (status === "draft") {
    amountPaid = 0
  }

  return {
    id: raw.id,
    number: String(raw.number).trim(),
    vendorId: String(raw.vendorId),
    status,
    amount,
    amountPaid: status === "draft" ? 0 : amountPaid,
    currency,
    issueDate: String(raw.issueDate || today()).slice(0, 10),
    dueDate: String(raw.dueDate || today()).slice(0, 10),
    memo: raw.memo ? String(raw.memo).trim() : undefined,
    updatedAt: String(raw.updatedAt || today()).slice(0, 10),
    ...(status === "void"
      ? {
          voidedAt: raw.voidedAt ? String(raw.voidedAt) : undefined,
          voidNote: raw.voidNote ? String(raw.voidNote).trim() : undefined,
        }
      : {}),
  }
}

function normalizeApPayment(
  raw: Partial<ApPayment> & { id: string },
): ApPayment | null {
  if (!raw.id || !raw.billId) return null
  const amount = Math.abs(Number(raw.amount) || 0)
  if (amount <= 0) return null
  return {
    id: raw.id,
    billId: String(raw.billId),
    amount,
    date: String(raw.date || today()).slice(0, 10),
    memo: raw.memo ? String(raw.memo).trim() : undefined,
    createdAt: String(raw.createdAt || nowIso()),
  }
}

export function persistApStore(store: ApStore) {
  localStorage.setItem(AP_STORAGE_KEY, JSON.stringify(store))
  syncStorageKeyToNest(AP_STORAGE_KEY, store)
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(AP_UPDATED_EVENT))
  }
}

export function loadApStore(): ApStore {
  try {
    const raw = localStorage.getItem(AP_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { vendors: [], bills: [], payments: [] }
      const seed = createSeedApStore()
      persistApStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<ApStore>
    const vendors = Array.isArray(parsed.vendors)
      ? parsed.vendors
          .map((row) =>
            normalizeVendor(row as Partial<ApVendor> & { id: string }),
          )
          .filter((item): item is ApVendor => Boolean(item))
      : []
    const bills = Array.isArray(parsed.bills)
      ? parsed.bills
          .map((row) =>
            normalizeBill(row as Partial<ApBill> & { id: string }),
          )
          .filter((item): item is ApBill => Boolean(item))
      : []
    const payments = Array.isArray(parsed.payments)
      ? parsed.payments
          .map((row) =>
            normalizeApPayment(row as Partial<ApPayment> & { id: string }),
          )
          .filter((item): item is ApPayment => Boolean(item))
      : []

    if (vendors.length === 0 && bills.length === 0) {
      if (isSeedBlank()) return { vendors: [], bills: [], payments: [] }
      const seed = createSeedApStore()
      persistApStore(seed)
      return seed
    }

    return { vendors, bills, payments }
  } catch {
    if (isSeedBlank()) return { vendors: [], bills: [], payments: [] }
    const seed = createSeedApStore()
    persistApStore(seed)
    return seed
  }
}

export function nextBillNumber(bills: ApBill[]): string {
  let max = 2000
  for (const bill of bills) {
    const match = /^BILL-(\d+)$/i.exec(bill.number.trim())
    if (match) {
      const n = Number(match[1])
      if (Number.isFinite(n) && n > max) max = n
    }
  }
  return `BILL-${max + 1}`
}

export function createApVendor(input: {
  name: string
  email?: string
  company?: string
  status?: ApVendorStatus
}): ApVendor {
  return {
    id: createVendorId(),
    name: input.name.trim(),
    email: input.email?.trim() || undefined,
    company: input.company?.trim() || undefined,
    status: input.status ?? "active",
    createdAt: nowIso(),
  }
}

export function createApBill(input: {
  number?: string
  vendorId: string
  status?: Exclude<ApBillStatus, "overdue">
  amount: number
  currency: CurrencyCode
  issueDate?: string
  dueDate?: string
  memo?: string
}): ApBill {
  const currency = isCurrencyCode(input.currency)
    ? input.currency
    : loadCurrencySettings().code
  const amount = Math.max(
    0,
    roundMoney(input.amount, { code: currency, locale: "" }),
  )
  const status = input.status ?? "draft"
  return {
    id: createBillId(),
    number: (input.number?.trim() || "BILL-0000").trim(),
    vendorId: input.vendorId,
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

export function updateApVendor(
  store: ApStore,
  id: string,
  patch: Partial<Pick<ApVendor, "name" | "email" | "company" | "status">>,
): ApStore | { error: string } {
  if (!store.vendors.some((item) => item.id === id)) {
    return { error: "Pemasok tidak ditemukan" }
  }
  return {
    ...store,
    vendors: store.vendors.map((item) =>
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
            status: isVendorStatus(patch.status) ? patch.status : item.status,
          }
        : item,
    ),
  }
}

/** #198: a vendor's bill number is unique per vendor (different vendors may reuse a number). */
export function isBillNumberTaken(
  store: ApStore,
  vendorId: string,
  number: string,
  exceptId?: string,
): boolean {
  const key = number.trim().toLowerCase()
  if (!key) return false
  return store.bills.some(
    (item) =>
      item.id !== exceptId &&
      item.vendorId === vendorId &&
      item.number.trim().toLowerCase() === key,
  )
}

export function updateApBill(
  store: ApStore,
  id: string,
  patch: Partial<
    Pick<
      ApBill,
      | "number"
      | "vendorId"
      | "status"
      | "amount"
      | "currency"
      | "issueDate"
      | "dueDate"
      | "memo"
    >
  >,
): ApStore | { error: string } {
  const existing = store.bills.find((item) => item.id === id)
  if (!existing) return { error: "Tagihan tidak ditemukan" }
  if (existing.status === "void") return { error: "Tagihan sudah dibatalkan dan tidak bisa diubah" }
  if (patch.number !== undefined || patch.vendorId !== undefined) {
    const number = patch.number ?? existing.number
    if (isBillNumberTaken(store, patch.vendorId ?? existing.vendorId, number, id)) {
      return { error: `Nomor tagihan ${number.trim()} sudah dipakai pemasok ini` }
    }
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
  // #226: a bill generated by a goods receipt is journaled by the GR; its value only changes
  // through a purchase return, never by editing the bill.
  if (amount !== existing.amount && /^dari grn /i.test((existing.memo ?? "").trim())) {
    return { error: "Nominal tagihan dari penerimaan barang dikunci — gunakan retur pembelian di GR." }
  }

  let status: Exclude<ApBillStatus, "overdue"> = isStoredBillStatus(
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
    else if (status === "paid" || status === "partial") status = "received"
  }

  return {
    ...store,
    bills: store.bills.map((item) =>
      item.id === id
        ? {
            ...item,
            number: patch.number?.trim() || item.number,
            vendorId: patch.vendorId || item.vendorId,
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
export function isDeletableApBill(store: ApStore, item: ApBill): boolean {
  return item.status === "draft" && item.amountPaid <= 0 && !store.payments.some((payment) => payment.billId === item.id)
}

export function deleteApBill(
  store: ApStore,
  id: string,
): ApStore | { error: string } {
  if (!store.bills.some((item) => item.id === id)) {
    return { error: "Tagihan tidak ditemukan" }
  }
  // #198: only an untouched draft may be deleted; anything received/paid is part of the books.
  const target = store.bills.find((item) => item.id === id)
  if (target && !isDeletableApBill(store, target)) {
    return { error: "Tagihan sudah diterima/dibayar — tidak bisa dihapus" }
  }
  return {
    ...store,
    bills: store.bills.filter((item) => item.id !== id),
    payments: store.payments.filter((item) => item.billId !== id),
  }
}

export function deleteApVendor(
  store: ApStore,
  id: string,
): ApStore | { error: string } {
  if (!store.vendors.some((item) => item.id === id)) {
    return { error: "Pemasok tidak ditemukan" }
  }
  // #198: refuse while the party still has received/paid documents (open balances or history).
  const locked = store.bills.filter(
    (item) => item.vendorId === id && !isDeletableApBill(store, item),
  ).length
  if (locked > 0) {
    return { error: `Pemasok masih punya ${locked} dokumen aktif — tidak bisa dihapus` }
  }
  const billIds = new Set(
    store.bills
      .filter((bill) => bill.vendorId === id)
      .map((bill) => bill.id),
  )
  return {
    vendors: store.vendors.filter((item) => item.id !== id),
    bills: store.bills.filter((bill) => bill.vendorId !== id),
    payments: store.payments.filter(
      (payment) => !billIds.has(payment.billId),
    ),
  }
}

export function recordApPayment(
  store: ApStore,
  input: {
    billId: string
    amount: number
    date?: string
    memo?: string
  },
): ApStore | { error: string } {
  const bill = store.bills.find((item) => item.id === input.billId)
  if (!bill) return { error: "Tagihan tidak ditemukan" }
  if (bill.status === "void") return { error: "Tagihan sudah dibatalkan" }
  if (bill.status === "draft") {
    return { error: "Tandai tagihan diterima sebelum mencatat pembayaran" }
  }
  if (bill.status === "paid" || billOutstanding(bill) <= 0) {
    return { error: "Tagihan sudah lunas" }
  }

  const amount = Math.abs(Number(input.amount) || 0)
  if (amount <= 0) return { error: "Nominal harus lebih dari nol" }

  const rounded = roundMoney(amount, {
    code: bill.currency,
    locale: "",
  })
  const outstanding = billOutstanding(bill)
  if (rounded > outstanding) {
    return { error: "Pembayaran melebihi sisa saldo" }
  }

  const amountPaid = roundMoney(bill.amountPaid + rounded, {
    code: bill.currency,
    locale: "",
  })
  const status: Exclude<ApBillStatus, "overdue"> =
    amountPaid >= bill.amount ? "paid" : "partial"

  const payment: ApPayment = {
    id: createApPaymentId(),
    billId: bill.id,
    amount: rounded,
    date: (input.date || today()).slice(0, 10),
    memo: input.memo?.trim() || undefined,
    createdAt: nowIso(),
  }

  return {
    ...store,
    bills: store.bills.map((item) =>
      item.id === bill.id
        ? { ...item, amountPaid, status, updatedAt: today() }
        : item,
    ),
    payments: [payment, ...store.payments],
  }
}

export function summarizePayables(
  bills: ApBill[],
  workspaceCurrency: CurrencyCode = loadCurrencySettings().code,
  asOf = today(),
): ApPayableSummary {
  const open = bills.filter(
    (bill) =>
      bill.status !== "draft" &&
      billOutstanding(bill) > 0 &&
      bill.currency === workspaceCurrency,
  )

  let totalPayable = 0
  let overdue = 0
  let dueSoon = 0
  let overdueBillCount = 0

  for (const bill of open) {
    const outstanding = billOutstanding(bill)
    totalPayable += outstanding
    const days = daysPastDue(bill.dueDate, asOf)
    if (days > 0) {
      overdue += outstanding
      overdueBillCount += 1
    } else if (days >= -AP_DUE_SOON_DAYS) {
      dueSoon += outstanding
    }
  }

  return {
    totalPayable,
    overdue,
    dueSoon,
    currency: workspaceCurrency,
    openBillCount: open.length,
    overdueBillCount,
  }
}

export function summarizeAging(
  bills: ApBill[],
  workspaceCurrency: CurrencyCode = loadCurrencySettings().code,
  asOf = today(),
): ApAgingSummary {
  const summary: ApAgingSummary = {
    current: 0,
    "1-30": 0,
    "31-60": 0,
    "61+": 0,
  }

  for (const bill of bills) {
    if (bill.currency !== workspaceCurrency) continue
    const bucket = agingBucketForBill(bill, asOf)
    if (!bucket) continue
    summary[bucket] += billOutstanding(bill)
  }

  return summary
}

export function buildVendorRows(
  store: ApStore,
  workspaceCurrency: CurrencyCode = loadCurrencySettings().code,
  asOf = today(),
): ApVendorRow[] {
  return store.vendors.map((vendor) => {
    const vendorBills = store.bills.filter(
      (bill) =>
        bill.vendorId === vendor.id &&
        bill.currency === workspaceCurrency &&
        bill.status !== "draft",
    )
    let outstanding = 0
    let overdue = 0
    let openBills = 0
    for (const bill of vendorBills) {
      const bal = billOutstanding(bill)
      if (bal <= 0) continue
      openBills += 1
      outstanding += bal
      if (daysPastDue(bill.dueDate, asOf) > 0) overdue += bal
    }
    return {
      ...vendor,
      outstanding,
      overdue,
      openBills,
    }
  })
}

export function sortBillsNewestFirst(bills: ApBill[]): ApBill[] {
  return [...bills].sort((a, b) => {
    if (a.issueDate !== b.issueDate) return b.issueDate.localeCompare(a.issueDate)
    return b.number.localeCompare(a.number)
  })
}
