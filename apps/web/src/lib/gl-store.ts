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

export const GL_STORAGE_KEY = "starter.finance.gl"
export const GL_UPDATED_EVENT = "gl-updated"
/** Retensi lokal jurnal (Phase 1 perf) — draft selalu dipertahankan. */
export const GL_JOURNAL_RETENTION = 8000

export type GlAccountType =
  | "asset"
  | "liability"
  | "equity"
  | "revenue"
  | "expense"

export type GlAccountStatus = "active" | "inactive"
export type GlJournalStatus = "draft" | "posted"

export type GlAccount = {
  id: string
  code: string
  name: string
  type: GlAccountType
  status: GlAccountStatus
  createdAt: string
}

export type GlJournalLine = {
  id: string
  accountId: string
  debit: number
  credit: number
}

export type GlJournalEntry = {
  id: string
  number: string
  date: string
  memo?: string
  status: GlJournalStatus
  lines: GlJournalLine[]
  updatedAt: string
}

export type GlStore = {
  accounts: GlAccount[]
  journals: GlJournalEntry[]
}

export type GlAccountRow = GlAccount & {
  balance: number
  debitTotal: number
  creditTotal: number
}

export type GlTrialBalanceRow = {
  id: string
  accountId: string
  code: string
  name: string
  type: GlAccountType
  debit: number
  credit: number
}

export type GlLedgerSummary = {
  totalAssets: number
  totalLiabilities: number
  totalEquity: number
  totalRevenue: number
  totalExpenses: number
  totalDebits: number
  totalCredits: number
  isBalanced: boolean
  currency: CurrencyCode
  accountCount: number
  postedJournalCount: number
  draftJournalCount: number
}

export const GL_ACCOUNT_TYPES: {
  label: string
  value: GlAccountType
}[] = [
  { label: "Aset", value: "asset" },
  { label: "Kewajiban", value: "liability" },
  { label: "Ekuitas", value: "equity" },
  { label: "Pendapatan", value: "revenue" },
  { label: "Beban", value: "expense" },
]

export const GL_ACCOUNT_STATUSES: {
  label: string
  value: GlAccountStatus
}[] = [
  { label: "Aktif", value: "active" },
  { label: "Nonaktif", value: "inactive" },
]

export const GL_JOURNAL_STATUSES: {
  label: string
  value: GlJournalStatus
}[] = [
  { label: "Draft", value: "draft" },
  { label: "Terposting", value: "posted" },
]

export function accountTypeLabel(type: GlAccountType): string {
  return GL_ACCOUNT_TYPES.find((item) => item.value === type)?.label ?? type
}

export function accountStatusLabel(status: GlAccountStatus): string {
  return (
    GL_ACCOUNT_STATUSES.find((item) => item.value === status)?.label ?? status
  )
}

export function journalStatusLabel(status: GlJournalStatus): string {
  return (
    GL_JOURNAL_STATUSES.find((item) => item.value === status)?.label ?? status
  )
}

/** Debit-normal accounts (assets, expenses). */
export function isDebitNormal(type: GlAccountType): boolean {
  return type === "asset" || type === "expense"
}

export function formatGlMoney(
  amount: number,
  currency: CurrencyCode = loadCurrencySettings().code,
): string {
  const option =
    CURRENCY_OPTIONS.find((item) => item.code === currency) ??
    CURRENCY_OPTIONS[0]
  return formatMoney(amount, {
    code: currency,
    locale: option.defaultLocale,
  })
}

function createAccountId(): string {
  return `gla_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function createJournalId(): string {
  return `glj_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function createLineId(): string {
  return `gll_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function today(): string {
  return businessDate(new Date())
}

function nowIso(): string {
  return new Date().toISOString()
}

function money(amount: number, currency: CurrencyCode): number {
  return roundMoney(amount, { code: currency, locale: "" })
}

function isAccountType(value: unknown): value is GlAccountType {
  return (
    value === "asset" ||
    value === "liability" ||
    value === "equity" ||
    value === "revenue" ||
    value === "expense"
  )
}

function isAccountStatus(value: unknown): value is GlAccountStatus {
  return value === "active" || value === "inactive"
}

function isJournalStatus(value: unknown): value is GlJournalStatus {
  return value === "draft" || value === "posted"
}

export function journalLineTotals(lines: GlJournalLine[]): {
  debit: number
  credit: number
} {
  let debit = 0
  let credit = 0
  for (const line of lines) {
    debit += line.debit
    credit += line.credit
  }
  return { debit, credit }
}

export function isJournalBalanced(
  lines: GlJournalLine[],
  currency: CurrencyCode = loadCurrencySettings().code,
): boolean {
  const { debit, credit } = journalLineTotals(lines)
  return money(debit, currency) === money(credit, currency) && debit > 0
}

export function createSeedGlStore(): GlStore  {
  if (isSeedBlank()) return { accounts: [], journals: [] }
  const accounts: GlAccount[] = [
    {
      id: "gla_1000",
      code: "1000",
      name: "Kas",
      type: "asset",
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "gla_1100",
      code: "1100",
      name: "Piutang Usaha",
      type: "asset",
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "gla_1200",
      code: "1200",
      name: "Persediaan Barang Dagang",
      type: "asset",
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "gla_1500",
      code: "1500",
      name: "Peralatan Toko",
      type: "asset",
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "gla_2000",
      code: "2000",
      name: "Utang Usaha",
      type: "liability",
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "gla_2100",
      code: "2100",
      name: "Beban Masih Harus Dibayar",
      type: "liability",
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "gla_3000",
      code: "3000",
      name: "Modal Pemilik",
      type: "equity",
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "gla_3100",
      code: "3100",
      name: "Laba Ditahan",
      type: "equity",
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "gla_4000",
      code: "4000",
      name: "Penjualan",
      type: "revenue",
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "gla_5000",
      code: "5000",
      name: "Harga Pokok Penjualan",
      type: "expense",
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "gla_5100",
      code: "5100",
      name: "Beban Sewa",
      type: "expense",
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "gla_5200",
      code: "5200",
      name: "Beban Gaji",
      type: "expense",
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "gla_5300",
      code: "5300",
      name: "Beban Utilitas",
      type: "expense",
      status: "inactive",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  ]

  const journals: GlJournalEntry[] = [
    {
      id: "glj_seed_01",
      number: "JE-1001",
      date: "2026-09-01",
      memo: "Opening balances",
      status: "posted",
      updatedAt: "2026-09-01",
      lines: [
        { id: "gll_s01_1", accountId: "gla_1000", debit: 25_000, credit: 0 },
        { id: "gll_s01_2", accountId: "gla_1100", debit: 8_500, credit: 0 },
        { id: "gll_s01_3", accountId: "gla_1200", debit: 12_000, credit: 0 },
        { id: "gll_s01_4", accountId: "gla_1500", debit: 18_000, credit: 0 },
        { id: "gll_s01_5", accountId: "gla_2000", debit: 0, credit: 6_200 },
        { id: "gll_s01_6", accountId: "gla_3000", debit: 0, credit: 57_300 },
      ],
    },
    {
      id: "glj_seed_02",
      number: "JE-1002",
      date: "2026-10-05",
      memo: "Customer sales on account",
      status: "posted",
      updatedAt: "2026-10-05",
      lines: [
        { id: "gll_s02_1", accountId: "gla_1100", debit: 4_850, credit: 0 },
        { id: "gll_s02_2", accountId: "gla_4000", debit: 0, credit: 4_850 },
      ],
    },
    {
      id: "glj_seed_03",
      number: "JE-1003",
      date: "2026-10-08",
      memo: "October office rent",
      status: "posted",
      updatedAt: "2026-10-08",
      lines: [
        { id: "gll_s03_1", accountId: "gla_5100", debit: 2_200, credit: 0 },
        { id: "gll_s03_2", accountId: "gla_1000", debit: 0, credit: 2_200 },
      ],
    },
    {
      id: "glj_seed_04",
      number: "JE-1004",
      date: "2026-10-12",
      memo: "Pembelian persediaan secara kredit",
      status: "posted",
      updatedAt: "2026-10-12",
      lines: [
        { id: "gll_s04_1", accountId: "gla_1200", debit: 3_600, credit: 0 },
        { id: "gll_s04_2", accountId: "gla_2000", debit: 0, credit: 3_600 },
      ],
    },
    {
      id: "glj_seed_05",
      number: "JE-1005",
      date: "2026-10-15",
      memo: "Payroll accrual — draft",
      status: "draft",
      updatedAt: "2026-10-15",
      lines: [
        { id: "gll_s05_1", accountId: "gla_5200", debit: 6_400, credit: 0 },
        { id: "gll_s05_2", accountId: "gla_2100", debit: 0, credit: 6_400 },
      ],
    },
  ]

  return { accounts, journals }
}

function normalizeLine(
  raw: Partial<GlJournalLine> & { id?: string },
  currency: CurrencyCode,
): GlJournalLine | null {
  if (!raw.accountId) return null
  const debit = Math.max(0, money(Number(raw.debit) || 0, currency))
  const credit = Math.max(0, money(Number(raw.credit) || 0, currency))
  if (debit <= 0 && credit <= 0) return null
  // Prefer a single side; if both set, keep debit and clear credit.
  const cleanDebit = debit > 0 && credit > 0 ? debit : debit
  const cleanCredit = debit > 0 && credit > 0 ? 0 : credit
  return {
    id: String(raw.id || createLineId()),
    accountId: String(raw.accountId),
    debit: cleanDebit,
    credit: cleanCredit,
  }
}

function normalizeAccount(
  raw: Partial<GlAccount> & { id: string },
): GlAccount | null {
  if (!raw.id || !raw.code || !raw.name) return null
  return {
    id: raw.id,
    code: String(raw.code).trim(),
    name: String(raw.name).trim(),
    type: isAccountType(raw.type) ? raw.type : "asset",
    status: isAccountStatus(raw.status) ? raw.status : "active",
    createdAt: String(raw.createdAt || nowIso()),
  }
}

function normalizeJournal(
  raw: Partial<GlJournalEntry> & { id: string },
  currency: CurrencyCode,
): GlJournalEntry | null {
  if (!raw.id || !raw.number) return null
  const lines = Array.isArray(raw.lines)
    ? raw.lines
        .map((line) =>
          normalizeLine(line as Partial<GlJournalLine> & { id?: string }, currency),
        )
        .filter((line): line is GlJournalLine => Boolean(line))
    : []
  return {
    id: raw.id,
    number: String(raw.number).trim(),
    date: String(raw.date || today()).slice(0, 10),
    memo: raw.memo ? String(raw.memo).trim() : undefined,
    status: isJournalStatus(raw.status) ? raw.status : "draft",
    lines,
    updatedAt: String(raw.updatedAt || today()).slice(0, 10),
  }
}

/** Wave 3: baris Nest `gl` → jurnal lokal (abaikan akun / kind lain). */
export function coerceGlJournalFromRow(
  row: Record<string, unknown>,
  currency: CurrencyCode,
): GlJournalEntry | null {
  if (row._kind != null && row._kind !== "journal") return null
  if (typeof row.id !== "string") return null
  return normalizeJournal(row as Partial<GlJournalEntry> & { id: string }, currency)
}

function trimGlJournals(journals: GlJournalEntry[]): GlJournalEntry[] {
  if (journals.length <= GL_JOURNAL_RETENTION) return journals
  const drafts = journals.filter((j) => j.status === "draft")
  const posted = journals.filter((j) => j.status !== "draft")
  const budget = Math.max(0, GL_JOURNAL_RETENTION - drafts.length)
  // Newest-first (upsert prepend).
  return [...drafts, ...posted.slice(0, budget)]
}

export function persistGlStore(store: GlStore) {
  const trimmed: GlStore = {
    accounts: store.accounts,
    journals: trimGlJournals(store.journals),
  }
  localStorage.setItem(GL_STORAGE_KEY, JSON.stringify(trimmed))
  syncStorageKeyToNest(GL_STORAGE_KEY, trimmed)
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(GL_UPDATED_EVENT))
  }
}

export function loadGlStore(): GlStore {
  const currency = loadCurrencySettings().code
  try {
    const raw = localStorage.getItem(GL_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { accounts: [], journals: [] }
      const seed = createSeedGlStore()
      persistGlStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<GlStore>
    const accounts = Array.isArray(parsed.accounts)
      ? parsed.accounts
          .map((row) =>
            normalizeAccount(row as Partial<GlAccount> & { id: string }),
          )
          .filter((item): item is GlAccount => Boolean(item))
      : []
    const journals = Array.isArray(parsed.journals)
      ? parsed.journals
          .map((row) =>
            normalizeJournal(
              row as Partial<GlJournalEntry> & { id: string },
              currency,
            ),
          )
          .filter((item): item is GlJournalEntry => Boolean(item))
      : []

    if (accounts.length === 0) {
      if (isSeedBlank()) return { accounts: [], journals: [] }
      const seed = createSeedGlStore()
      persistGlStore(seed)
      return seed
    }

    const migrated = renameLegacyEnglishGlLabels({ accounts, journals })
    if (migrated.renamed > 0) persistGlStore(migrated.store)
    return migrated.store
  } catch {
    if (isSeedBlank()) return { accounts: [], journals: [] }
    const seed = createSeedGlStore()
    persistGlStore(seed)
    return seed
  }
}

/** Seed EN lama → label ID (exact match; jangan timpa nama kustom user). */
const LEGACY_EN_GL_LABELS: Record<string, string> = {
  cash: "Kas",
  "accounts receivable": "Piutang Usaha",
  inventory: "Persediaan Barang Dagang",
  equipment: "Peralatan Toko",
  "accounts payable": "Utang Usaha",
  "accrued expenses": "Beban Masih Harus Dibayar",
  "owner's equity": "Modal Pemilik",
  "owners equity": "Modal Pemilik",
  "retained earnings": "Laba Ditahan",
  "sales revenue": "Penjualan",
  "cost of goods sold": "Harga Pokok Penjualan",
  cogs: "Harga Pokok Penjualan",
  "rent expense": "Beban Sewa",
  "salaries expense": "Beban Gaji",
  "utilities expense": "Beban Utilitas",
  "sales discount": "Potongan Penjualan",
  "other income": "Pendapatan Lain-lain",
  "other expense": "Beban Lain-lain",
  "cash variance": "Beban Selisih Kas",
}

function renameLegacyEnglishGlLabels(store: GlStore): { store: GlStore; renamed: number } {
  let renamed = 0
  const accounts = store.accounts.map((account) => {
    const mapped = LEGACY_EN_GL_LABELS[account.name.trim().toLowerCase()]
    if (!mapped || mapped === account.name) return account
    renamed += 1
    return { ...account, name: mapped }
  })
  return { store: { ...store, accounts }, renamed }
}

export function nextJournalNumber(journals: GlJournalEntry[]): string {
  let max = 1000
  for (const journal of journals) {
    const match = /^JE-(\d+)$/i.exec(journal.number.trim())
    if (match) {
      const n = Number(match[1])
      if (Number.isFinite(n) && n > max) max = n
    }
  }
  return `JE-${max + 1}`
}

export function createGlAccount(input: {
  code: string
  name: string
  type: GlAccountType
  status?: GlAccountStatus
}): GlAccount {
  return {
    id: createAccountId(),
    code: input.code.trim(),
    name: input.name.trim(),
    type: input.type,
    status: input.status ?? "active",
    createdAt: nowIso(),
  }
}

export function createGlJournalLine(input: {
  accountId: string
  debit?: number
  credit?: number
}): GlJournalLine {
  const currency = loadCurrencySettings().code
  let debit = Math.max(0, money(Number(input.debit) || 0, currency))
  let credit = Math.max(0, money(Number(input.credit) || 0, currency))
  if (debit > 0 && credit > 0) credit = 0
  return {
    id: createLineId(),
    accountId: input.accountId,
    debit,
    credit,
  }
}

export function createGlJournalEntry(input: {
  number?: string
  date?: string
  memo?: string
  status?: GlJournalStatus
  lines: Array<{ accountId: string; debit?: number; credit?: number }>
}): GlJournalEntry {
  const currency = loadCurrencySettings().code
  const lines = input.lines
    .map((line) =>
      normalizeLine(
        {
          id: createLineId(),
          accountId: line.accountId,
          debit: line.debit,
          credit: line.credit,
        },
        currency,
      ),
    )
    .filter((line): line is GlJournalLine => Boolean(line))

  return {
    id: createJournalId(),
    number: (input.number?.trim() || "JE-0000").trim(),
    date: (input.date || today()).slice(0, 10),
    memo: input.memo?.trim() || undefined,
    status: input.status ?? "draft",
    lines,
    updatedAt: today(),
  }
}

function validateJournalLines(
  lines: GlJournalLine[],
  accounts: GlAccount[],
  currency: CurrencyCode,
): string | null {
  if (lines.length < 2) {
    return "Journal needs at least two lines"
  }
  const accountIds = new Set(accounts.map((account) => account.id))
  for (const line of lines) {
    if (!accountIds.has(line.accountId)) {
      return "One or more lines reference an unknown account"
    }
    if (line.debit > 0 && line.credit > 0) {
      return "Each line must be either debit or credit"
    }
    if (line.debit <= 0 && line.credit <= 0) {
      return "Each line needs a debit or credit amount"
    }
  }
  const { debit, credit } = journalLineTotals(lines)
  if (money(debit, currency) !== money(credit, currency)) {
    return "Debits must equal credits"
  }
  if (debit <= 0) {
    return "Journal total must be greater than zero"
  }
  return null
}

export function updateGlAccount(
  store: GlStore,
  id: string,
  patch: Partial<Pick<GlAccount, "code" | "name" | "type" | "status">>,
): GlStore | { error: string } {
  const existing = store.accounts.find((item) => item.id === id)
  if (!existing) return { error: "Akun tidak ditemukan" }

  const code = (patch.code?.trim() || existing.code).trim()
  if (
    store.accounts.some(
      (account) => account.id !== id && account.code === code,
    )
  ) {
    return { error: "Kode akun sudah ada" }
  }

  return {
    ...store,
    accounts: store.accounts.map((item) =>
      item.id === id
        ? {
            ...item,
            code,
            name: patch.name?.trim() || item.name,
            type: isAccountType(patch.type) ? patch.type : item.type,
            status: isAccountStatus(patch.status) ? patch.status : item.status,
          }
        : item,
    ),
  }
}

export function addGlAccount(
  store: GlStore,
  input: {
    code: string
    name: string
    type: GlAccountType
    status?: GlAccountStatus
  },
): GlStore | { error: string } {
  const code = input.code.trim()
  const name = input.name.trim()
  if (!code) return { error: "Kode akun wajib diisi" }
  if (!name) return { error: "Nama akun wajib diisi" }
  if (store.accounts.some((account) => account.code === code)) {
    return { error: "Kode akun sudah ada" }
  }
  const account = createGlAccount({
    code,
    name,
    type: input.type,
    status: input.status,
  })
  return {
    ...store,
    accounts: [...store.accounts, account].sort((a, b) =>
      a.code.localeCompare(b.code),
    ),
  }
}

export function deleteGlAccount(
  store: GlStore,
  id: string,
): GlStore | { error: string } {
  if (!store.accounts.some((item) => item.id === id)) {
    return { error: "Akun tidak ditemukan" }
  }
  const used = store.journals.some((journal) =>
    journal.lines.some((line) => line.accountId === id),
  )
  if (used) {
    return { error: "Akun dipakai di jurnal" }
  }
  return {
    ...store,
    accounts: store.accounts.filter((item) => item.id !== id),
  }
}

export function upsertGlJournal(
  store: GlStore,
  input: {
    id?: string
    number: string
    date: string
    memo?: string
    status?: GlJournalStatus
    lines: Array<{ accountId: string; debit?: number; credit?: number }>
  },
): GlStore | { error: string } {
  const currency = loadCurrencySettings().code
  const number = input.number.trim()
  if (!number) return { error: "Nomor jurnal wajib diisi" }

  const lines = input.lines
    .map((line) =>
      normalizeLine(
        {
          id: createLineId(),
          accountId: line.accountId,
          debit: line.debit,
          credit: line.credit,
        },
        currency,
      ),
    )
    .filter((line): line is GlJournalLine => Boolean(line))

  const lineError = validateJournalLines(lines, store.accounts, currency)
  if (lineError) return { error: lineError }

  if (input.id) {
    const existing = store.journals.find((item) => item.id === input.id)
    if (!existing) return { error: "Jurnal tidak ditemukan" }
    if (existing.status === "posted") {
      return { error: "Jurnal terposting tidak bisa diubah" }
    }
    if (
      store.journals.some(
        (journal) => journal.id !== input.id && journal.number === number,
      )
    ) {
      return { error: "Nomor jurnal sudah ada" }
    }
    const status: GlJournalStatus =
      input.status === "posted" ? "posted" : "draft"
    if (status === "posted") {
      const postError = validateJournalLines(lines, store.accounts, currency)
      if (postError) return { error: postError }
    }
    return {
      ...store,
      journals: store.journals.map((item) =>
        item.id === input.id
          ? {
              ...item,
              number,
              date: input.date.slice(0, 10),
              memo: input.memo?.trim() || undefined,
              status,
              lines,
              updatedAt: today(),
            }
          : item,
      ),
    }
  }

  if (store.journals.some((journal) => journal.number === number)) {
    return { error: "Nomor jurnal sudah ada" }
  }

  const entry = createGlJournalEntry({
    number,
    date: input.date,
    memo: input.memo,
    status: input.status === "posted" ? "posted" : "draft",
    lines: lines.map((line) => ({
      accountId: line.accountId,
      debit: line.debit,
      credit: line.credit,
    })),
  })

  return {
    ...store,
    journals: [entry, ...store.journals],
  }
}

export function postGlJournal(
  store: GlStore,
  id: string,
): GlStore | { error: string } {
  const currency = loadCurrencySettings().code
  const existing = store.journals.find((item) => item.id === id)
  if (!existing) return { error: "Jurnal tidak ditemukan" }
  if (existing.status === "posted") {
    return { error: "Jurnal sudah diposting" }
  }
  const lineError = validateJournalLines(
    existing.lines,
    store.accounts,
    currency,
  )
  if (lineError) return { error: lineError }

  return {
    ...store,
    journals: store.journals.map((item) =>
      item.id === id
        ? { ...item, status: "posted", updatedAt: today() }
        : item,
    ),
  }
}

export function deleteGlJournal(
  store: GlStore,
  id: string,
): GlStore | { error: string } {
  const existing = store.journals.find((item) => item.id === id)
  if (!existing) return { error: "Jurnal tidak ditemukan" }
  if (existing.status === "posted") {
    return { error: "Jurnal terposting tidak bisa dihapus" }
  }
  return {
    ...store,
    journals: store.journals.filter((item) => item.id !== id),
  }
}

type AccountTotals = {
  debitTotal: number
  creditTotal: number
  /** Signed: debit − credit. */
  net: number
}

function computeAccountTotals(
  store: GlStore,
  currency: CurrencyCode,
): Map<string, AccountTotals> {
  const map = new Map<string, AccountTotals>()
  for (const account of store.accounts) {
    map.set(account.id, { debitTotal: 0, creditTotal: 0, net: 0 })
  }
  for (const journal of store.journals) {
    if (journal.status !== "posted") continue
    for (const line of journal.lines) {
      const current = map.get(line.accountId) ?? {
        debitTotal: 0,
        creditTotal: 0,
        net: 0,
      }
      current.debitTotal = money(current.debitTotal + line.debit, currency)
      current.creditTotal = money(current.creditTotal + line.credit, currency)
      current.net = money(
        current.debitTotal - current.creditTotal,
        currency,
      )
      map.set(line.accountId, current)
    }
  }
  return map
}

/** Normal-side balance (positive when account has expected balance). */
export function accountBalance(
  account: GlAccount,
  totals: AccountTotals,
  currency: CurrencyCode,
): number {
  const signed = isDebitNormal(account.type) ? totals.net : -totals.net
  return money(signed, currency)
}

export function buildAccountRows(
  store: GlStore,
  currency: CurrencyCode = loadCurrencySettings().code,
): GlAccountRow[] {
  const totals = computeAccountTotals(store, currency)
  return store.accounts
    .map((account) => {
      const t = totals.get(account.id) ?? {
        debitTotal: 0,
        creditTotal: 0,
        net: 0,
      }
      return {
        ...account,
        balance: accountBalance(account, t, currency),
        debitTotal: t.debitTotal,
        creditTotal: t.creditTotal,
      }
    })
    .sort((a, b) => a.code.localeCompare(b.code))
}

export function buildTrialBalance(
  store: GlStore,
  currency: CurrencyCode = loadCurrencySettings().code,
): GlTrialBalanceRow[] {
  const totals = computeAccountTotals(store, currency)
  return store.accounts
    .map((account) => {
      const t = totals.get(account.id) ?? {
        debitTotal: 0,
        creditTotal: 0,
        net: 0,
      }
      const net = t.net
      return {
        id: account.id,
        accountId: account.id,
        code: account.code,
        name: account.name,
        type: account.type,
        debit: net > 0 ? money(net, currency) : 0,
        credit: net < 0 ? money(-net, currency) : 0,
      }
    })
    .filter((row) => row.debit > 0 || row.credit > 0)
    .sort((a, b) => a.code.localeCompare(b.code))
}

export function summarizeLedger(
  store: GlStore,
  currency: CurrencyCode = loadCurrencySettings().code,
): GlLedgerSummary {
  const rows = buildAccountRows(store, currency)
  let totalAssets = 0
  let totalLiabilities = 0
  let totalEquity = 0
  let totalRevenue = 0
  let totalExpenses = 0

  for (const row of rows) {
    if (row.type === "asset") totalAssets += row.balance
    else if (row.type === "liability") totalLiabilities += row.balance
    else if (row.type === "equity") totalEquity += row.balance
    else if (row.type === "revenue") totalRevenue += row.balance
    else if (row.type === "expense") totalExpenses += row.balance
  }

  const trial = buildTrialBalance(store, currency)
  let totalDebits = 0
  let totalCredits = 0
  for (const row of trial) {
    totalDebits += row.debit
    totalCredits += row.credit
  }

  return {
    totalAssets: money(totalAssets, currency),
    totalLiabilities: money(totalLiabilities, currency),
    totalEquity: money(totalEquity, currency),
    totalRevenue: money(totalRevenue, currency),
    totalExpenses: money(totalExpenses, currency),
    totalDebits: money(totalDebits, currency),
    totalCredits: money(totalCredits, currency),
    isBalanced:
      money(totalDebits, currency) === money(totalCredits, currency),
    currency,
    accountCount: store.accounts.length,
    postedJournalCount: store.journals.filter((j) => j.status === "posted")
      .length,
    draftJournalCount: store.journals.filter((j) => j.status === "draft")
      .length,
  }
}

export function sortJournalsNewestFirst(
  journals: GlJournalEntry[],
): GlJournalEntry[] {
  return [...journals].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date)
    return b.number.localeCompare(a.number)
  })
}

export function sortAccountsByCode(accounts: GlAccount[]): GlAccount[] {
  return [...accounts].sort((a, b) => a.code.localeCompare(b.code))
}
