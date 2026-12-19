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

export const CASH_BANK_STORAGE_KEY = "starter.finance.cash-banks"
export const CASH_BANK_UPDATED_EVENT = "cash-bank-updated"
/** Retensi lokal mutasi kas (Phase 1 perf). Saldo akun tetap di `accounts`. */
export const CASH_MOVEMENT_RETENTION = 8000

export type CashBankAccountType = "cash" | "bank"
export type CashBankAccountStatus = "active" | "inactive" | "closed"
export type CashBankMovementType =
  | "deposit"
  | "withdrawal"
  | "transfer_in"
  | "transfer_out"

export type CashBankAccount = {
  id: string
  name: string
  type: CashBankAccountType
  currency: CurrencyCode
  balance: number
  status: CashBankAccountStatus
  /** Optional bank / institution label (bank accounts). */
  institution?: string
  /** Masked or short account reference. */
  accountRef?: string
  updatedAt: string
}

export type CashBankMovement = {
  id: string
  accountId: string
  type: CashBankMovementType
  /** Always positive; direction comes from `type`. */
  amount: number
  memo: string
  date: string
  /** Linked account for transfers. */
  counterpartyAccountId?: string
  createdAt: string
}

export type CashBankStore = {
  accounts: CashBankAccount[]
  movements: CashBankMovement[]
}

export const CASH_BANK_ACCOUNT_TYPES: {
  label: string
  value: CashBankAccountType
}[] = [
  { label: "Kas", value: "cash" },
  { label: "Bank", value: "bank" },
]

export const CASH_BANK_ACCOUNT_STATUSES: {
  label: string
  value: CashBankAccountStatus
}[] = [
  { label: "Aktif", value: "active" },
  { label: "Nonaktif", value: "inactive" },
  { label: "Ditutup", value: "closed" },
]

export const CASH_BANK_MOVEMENT_TYPES: {
  label: string
  value: CashBankMovementType
}[] = [
  { label: "Setoran", value: "deposit" },
  { label: "Penarikan", value: "withdrawal" },
  { label: "Transfer masuk", value: "transfer_in" },
  { label: "Transfer keluar", value: "transfer_out" },
]

export function accountTypeLabel(type: CashBankAccountType): string {
  return (
    CASH_BANK_ACCOUNT_TYPES.find((item) => item.value === type)?.label ?? type
  )
}

export function accountStatusLabel(status: CashBankAccountStatus): string {
  return (
    CASH_BANK_ACCOUNT_STATUSES.find((item) => item.value === status)?.label ??
    status
  )
}

export function movementTypeLabel(type: CashBankMovementType): string {
  return (
    CASH_BANK_MOVEMENT_TYPES.find((item) => item.value === type)?.label ?? type
  )
}

export function isInboundMovement(type: CashBankMovementType): boolean {
  return type === "deposit" || type === "transfer_in"
}

export function movementSignedAmount(movement: CashBankMovement): number {
  return isInboundMovement(movement.type) ? movement.amount : -movement.amount
}

export function formatAccountMoney(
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

function createAccountId(): string {
  return `cba_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function createMovementId(): string {
  return `cbm_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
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

function isAccountType(value: unknown): value is CashBankAccountType {
  return value === "cash" || value === "bank"
}

function isAccountStatus(value: unknown): value is CashBankAccountStatus {
  return value === "active" || value === "inactive" || value === "closed"
}

function isMovementType(value: unknown): value is CashBankMovementType {
  return (
    value === "deposit" ||
    value === "withdrawal" ||
    value === "transfer_in" ||
    value === "transfer_out"
  )
}

export function createSeedCashBankStore(): CashBankStore  {
  if (isSeedBlank()) return { accounts: [], movements: [] }
  const accounts: CashBankAccount[] = [
    {
      id: "cba_petty_cash",
      name: "Petty Cash — Front desk",
      type: "cash",
      currency: "USD",
      balance: 850,
      status: "active",
      institution: "On-site drawer",
      accountRef: "CASH-01",
      updatedAt: "2026-10-19",
    },
    {
      id: "cba_ops_cash",
      name: "Operations Cash",
      type: "cash",
      currency: "USD",
      balance: 2_400,
      status: "active",
      institution: "Safe",
      accountRef: "CASH-02",
      updatedAt: "2026-10-18",
    },
    {
      id: "cba_chase_operating",
      name: "Chase Operating",
      type: "bank",
      currency: "USD",
      balance: 48_250.5,
      status: "active",
      institution: "Chase Bank",
      accountRef: "•••• 4421",
      updatedAt: "2026-10-19",
    },
    {
      id: "cba_bca_ops",
      name: "BCA Operating",
      type: "bank",
      currency: "IDR",
      balance: 125_500_000,
      status: "active",
      institution: "Bank Central Asia",
      accountRef: "•••• 8890",
      updatedAt: "2026-10-17",
    },
    {
      id: "cba_savings_reserve",
      name: "Reserve Savings",
      type: "bank",
      currency: "USD",
      balance: 15_000,
      status: "inactive",
      institution: "First National",
      accountRef: "•••• 1102",
      updatedAt: "2026-09-30",
    },
  ]

  const movements: CashBankMovement[] = [
    {
      id: "cbm_seed_01",
      accountId: "cba_chase_operating",
      type: "deposit",
      amount: 12_500,
      memo: "Customer collections — week 42",
      date: "2026-10-19",
      createdAt: "2026-10-19T09:12:00.000Z",
    },
    {
      id: "cbm_seed_02",
      accountId: "cba_chase_operating",
      type: "withdrawal",
      amount: 3_200,
      memo: "Vendor payment — Harbor Supplies",
      date: "2026-10-18",
      createdAt: "2026-10-18T14:40:00.000Z",
    },
    {
      id: "cbm_seed_03",
      accountId: "cba_petty_cash",
      type: "withdrawal",
      amount: 85,
      memo: "Office supplies run",
      date: "2026-10-18",
      createdAt: "2026-10-18T11:05:00.000Z",
    },
    {
      id: "cbm_seed_04",
      accountId: "cba_chase_operating",
      type: "transfer_out",
      amount: 500,
      memo: "Top up petty cash",
      date: "2026-10-17",
      counterpartyAccountId: "cba_petty_cash",
      createdAt: "2026-10-17T16:20:00.000Z",
    },
    {
      id: "cbm_seed_05",
      accountId: "cba_petty_cash",
      type: "transfer_in",
      amount: 500,
      memo: "Top up from Chase Operating",
      date: "2026-10-17",
      counterpartyAccountId: "cba_chase_operating",
      createdAt: "2026-10-17T16:20:00.000Z",
    },
    {
      id: "cbm_seed_06",
      accountId: "cba_ops_cash",
      type: "deposit",
      amount: 1_200,
      memo: "POS cash drop",
      date: "2026-10-16",
      createdAt: "2026-10-16T20:05:00.000Z",
    },
    {
      id: "cbm_seed_07",
      accountId: "cba_bca_ops",
      type: "deposit",
      amount: 15_000_000,
      memo: "Local customer transfer",
      date: "2026-10-15",
      createdAt: "2026-10-15T08:30:00.000Z",
    },
    {
      id: "cbm_seed_08",
      accountId: "cba_bca_ops",
      type: "withdrawal",
      amount: 4_250_000,
      memo: "Warehouse rent — October",
      date: "2026-10-14",
      createdAt: "2026-10-14T10:15:00.000Z",
    },
    {
      id: "cbm_seed_09",
      accountId: "cba_chase_operating",
      type: "withdrawal",
      amount: 890.25,
      memo: "SaaS subscriptions",
      date: "2026-10-13",
      createdAt: "2026-10-13T07:45:00.000Z",
    },
    {
      id: "cbm_seed_10",
      accountId: "cba_ops_cash",
      type: "withdrawal",
      amount: 320,
      memo: "Courier cash payouts",
      date: "2026-10-12",
      createdAt: "2026-10-12T15:00:00.000Z",
    },
  ]

  return { accounts, movements }
}

function normalizeAccount(
  raw: Partial<CashBankAccount> & { id: string },
): CashBankAccount | null {
  if (!raw.id || !raw.name) return null
  const type = isAccountType(raw.type) ? raw.type : "cash"
  const status = isAccountStatus(raw.status) ? raw.status : "active"
  const currency = isCurrencyCode(raw.currency)
    ? raw.currency
    : loadCurrencySettings().code
  const balance = roundMoney(Number(raw.balance) || 0, {
    code: currency,
    locale: "",
  })

  return {
    id: raw.id,
    name: String(raw.name).trim(),
    type,
    currency,
    balance,
    status,
    institution: raw.institution ? String(raw.institution).trim() : undefined,
    accountRef: raw.accountRef ? String(raw.accountRef).trim() : undefined,
    updatedAt: String(raw.updatedAt || today()),
  }
}

function normalizeMovement(
  raw: Partial<CashBankMovement> & { id: string },
): CashBankMovement | null {
  if (!raw.id || !raw.accountId || !isMovementType(raw.type)) return null
  const amount = Math.abs(Number(raw.amount) || 0)
  if (amount <= 0) return null

  return {
    id: raw.id,
    accountId: String(raw.accountId),
    type: raw.type,
    amount,
    memo: String(raw.memo || "").trim(),
    date: String(raw.date || today()).slice(0, 10),
    counterpartyAccountId: raw.counterpartyAccountId
      ? String(raw.counterpartyAccountId)
      : undefined,
    createdAt: String(raw.createdAt || nowIso()),
  }
}

function trimCashMovements(movements: CashBankMovement[]): CashBankMovement[] {
  if (movements.length <= CASH_MOVEMENT_RETENTION) return movements
  // Newest-first (recordDeposit/Withdrawal prepend).
  return movements.slice(0, CASH_MOVEMENT_RETENTION)
}

export function persistCashBankStore(store: CashBankStore) {
  const trimmed: CashBankStore = {
    accounts: store.accounts,
    movements: trimCashMovements(store.movements),
  }
  localStorage.setItem(CASH_BANK_STORAGE_KEY, JSON.stringify(trimmed))
  syncStorageKeyToNest(CASH_BANK_STORAGE_KEY, trimmed)
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(CASH_BANK_UPDATED_EVENT))
  }
  // Subset untuk metode bayar POS di slave kasir (#58) — tanpa mutasi/saldo.
  void import("@/lib/pos-payment-accounts").then(({ persistPosPaymentAccounts }) => {
    persistPosPaymentAccounts(trimmed.accounts)
  })
}

export function loadCashBankStore(): CashBankStore {
  try {
    const raw = localStorage.getItem(CASH_BANK_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { accounts: [], movements: [] }
      const seed = createSeedCashBankStore()
      persistCashBankStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<CashBankStore>
    const accounts = Array.isArray(parsed.accounts)
      ? parsed.accounts
          .map((row) =>
            normalizeAccount(row as Partial<CashBankAccount> & { id: string }),
          )
          .filter((item): item is CashBankAccount => Boolean(item))
      : []
    const movements = Array.isArray(parsed.movements)
      ? parsed.movements
          .map((row) =>
            normalizeMovement(
              row as Partial<CashBankMovement> & { id: string },
            ),
          )
          .filter((item): item is CashBankMovement => Boolean(item))
      : []

    if (accounts.length === 0) {
      if (isSeedBlank()) return { accounts: [], movements: [] }
      const seed = createSeedCashBankStore()
      persistCashBankStore(seed)
      return seed
    }

    return { accounts, movements }
  } catch {
    if (isSeedBlank()) return { accounts: [], movements: [] }
    const seed = createSeedCashBankStore()
    persistCashBankStore(seed)
    return seed
  }
}

export function createCashBankAccount(input: {
  name: string
  type: CashBankAccountType
  currency: CurrencyCode
  balance: number
  status?: CashBankAccountStatus
  institution?: string
  accountRef?: string
}): CashBankAccount {
  const currency = isCurrencyCode(input.currency)
    ? input.currency
    : loadCurrencySettings().code
  return {
    id: createAccountId(),
    name: input.name.trim(),
    type: input.type,
    currency,
    balance: Math.max(
      0,
      roundMoney(input.balance, { code: currency, locale: "" }),
    ),
    status: input.status ?? "active",
    institution: input.institution?.trim() || undefined,
    accountRef: input.accountRef?.trim() || undefined,
    updatedAt: today(),
  }
}

export type LiquiditySummary = {
  /** Workspace-currency totals (accounts matching workspace code). */
  cashTotal: number
  bankTotal: number
  combinedTotal: number
  currency: CurrencyCode
  /** Count of accounts in other currencies (excluded from totals). */
  otherCurrencyCount: number
  activeAccounts: number
}

export function summarizeLiquidity(
  accounts: CashBankAccount[],
  workspaceCurrency: CurrencyCode = loadCurrencySettings().code,
): LiquiditySummary {
  const active = accounts.filter((account) => account.status === "active")
  const matching = active.filter(
    (account) => account.currency === workspaceCurrency,
  )
  const cashTotal = matching
    .filter((account) => account.type === "cash")
    .reduce((sum, account) => sum + account.balance, 0)
  const bankTotal = matching
    .filter((account) => account.type === "bank")
    .reduce((sum, account) => sum + account.balance, 0)

  return {
    cashTotal,
    bankTotal,
    combinedTotal: cashTotal + bankTotal,
    currency: workspaceCurrency,
    otherCurrencyCount: active.filter(
      (account) => account.currency !== workspaceCurrency,
    ).length,
    activeAccounts: active.length,
  }
}

function bumpAccountBalance(
  account: CashBankAccount,
  delta: number,
): CashBankAccount {
  const balance = roundMoney(account.balance + delta, {
    code: account.currency,
    locale: "",
  })
  return {
    ...account,
    balance,
    updatedAt: today(),
  }
}

export function recordDeposit(
  store: CashBankStore,
  input: {
    accountId: string
    amount: number
    memo: string
    date?: string
  },
): CashBankStore | { error: string } {
  const account = store.accounts.find((item) => item.id === input.accountId)
  if (!account) return { error: "Akun tidak ditemukan" }
  if (account.status === "closed") return { error: "Akun sudah ditutup" }
  const amount = Math.abs(Number(input.amount) || 0)
  if (amount <= 0) return { error: "Nominal harus lebih dari nol" }

  const rounded = roundMoney(amount, {
    code: account.currency,
    locale: "",
  })
  const movement: CashBankMovement = {
    id: createMovementId(),
    accountId: account.id,
    type: "deposit",
    amount: rounded,
    memo: input.memo.trim() || "Deposit",
    date: (input.date || today()).slice(0, 10),
    createdAt: nowIso(),
  }

  return {
    accounts: store.accounts.map((item) =>
      item.id === account.id ? bumpAccountBalance(item, rounded) : item,
    ),
    movements: [movement, ...store.movements],
  }
}

export function recordWithdrawal(
  store: CashBankStore,
  input: {
    accountId: string
    amount: number
    memo: string
    date?: string
    /** POS laci: izinkan buku negatif bila fisik lebih besar dari saldo. */
    allowOverdraft?: boolean
  },
): CashBankStore | { error: string } {
  const account = store.accounts.find((item) => item.id === input.accountId)
  if (!account) return { error: "Akun tidak ditemukan" }
  if (account.status === "closed") return { error: "Akun sudah ditutup" }
  const amount = Math.abs(Number(input.amount) || 0)
  if (amount <= 0) return { error: "Nominal harus lebih dari nol" }

  const rounded = roundMoney(amount, {
    code: account.currency,
    locale: "",
  })
  if (!input.allowOverdraft && rounded > account.balance) {
    return { error: "Saldo tidak cukup" }
  }

  const movement: CashBankMovement = {
    id: createMovementId(),
    accountId: account.id,
    type: "withdrawal",
    amount: rounded,
    memo: input.memo.trim() || "Withdrawal",
    date: (input.date || today()).slice(0, 10),
    createdAt: nowIso(),
  }

  return {
    accounts: store.accounts.map((item) =>
      item.id === account.id ? bumpAccountBalance(item, -rounded) : item,
    ),
    movements: [movement, ...store.movements],
  }
}

export function recordTransfer(
  store: CashBankStore,
  input: {
    fromAccountId: string
    toAccountId: string
    amount: number
    memo: string
    date?: string
    /** POS laci → bank: izinkan buku negatif bila uang fisik di laci lebih besar dari saldo buku. */
    allowOverdraft?: boolean
  },
): CashBankStore | { error: string } {
  if (input.fromAccountId === input.toAccountId) {
    return { error: "Pilih dua akun yang berbeda" }
  }
  const from = store.accounts.find((item) => item.id === input.fromAccountId)
  const to = store.accounts.find((item) => item.id === input.toAccountId)
  if (!from || !to) return { error: "Akun tidak ditemukan" }
  if (from.status === "closed" || to.status === "closed") {
    return { error: "Tidak bisa transfer yang melibatkan akun yang sudah ditutup" }
  }
  if (from.currency !== to.currency) {
    return { error: "Transfer requires the same currency" }
  }

  const amount = Math.abs(Number(input.amount) || 0)
  if (amount <= 0) return { error: "Nominal harus lebih dari nol" }

  const rounded = roundMoney(amount, {
    code: from.currency,
    locale: "",
  })
  if (!input.allowOverdraft && rounded > from.balance) {
    return { error: "Saldo tidak cukup" }
  }

  const date = (input.date || today()).slice(0, 10)
  const memo = input.memo.trim() || "Transfer"
  const createdAt = nowIso()
  const outId = createMovementId()
  const inId = createMovementId()

  const outMovement: CashBankMovement = {
    id: outId,
    accountId: from.id,
    type: "transfer_out",
    amount: rounded,
    memo: `${memo} → ${to.name}`,
    date,
    counterpartyAccountId: to.id,
    createdAt,
  }
  const inMovement: CashBankMovement = {
    id: inId,
    accountId: to.id,
    type: "transfer_in",
    amount: rounded,
    memo: `${memo} ← ${from.name}`,
    date,
    counterpartyAccountId: from.id,
    createdAt,
  }

  return {
    accounts: store.accounts.map((item) => {
      if (item.id === from.id) return bumpAccountBalance(item, -rounded)
      if (item.id === to.id) return bumpAccountBalance(item, rounded)
      return item
    }),
    movements: [outMovement, inMovement, ...store.movements],
  }
}

export function updateCashBankAccount(
  store: CashBankStore,
  id: string,
  patch: Partial<
    Pick<
      CashBankAccount,
      | "name"
      | "type"
      | "currency"
      | "status"
      | "institution"
      | "accountRef"
    >
  >,
): CashBankStore | { error: string } {
  const existing = store.accounts.find((item) => item.id === id)
  if (!existing) return { error: "Akun tidak ditemukan" }

  const nextCurrency = isCurrencyCode(patch.currency)
    ? patch.currency
    : existing.currency

  return {
    ...store,
    accounts: store.accounts.map((item) =>
      item.id === id
        ? {
            ...item,
            name: patch.name?.trim() || item.name,
            type: isAccountType(patch.type) ? patch.type : item.type,
            currency: nextCurrency,
            status: isAccountStatus(patch.status) ? patch.status : item.status,
            institution:
              patch.institution !== undefined
                ? patch.institution.trim() || undefined
                : item.institution,
            accountRef:
              patch.accountRef !== undefined
                ? patch.accountRef.trim() || undefined
                : item.accountRef,
            updatedAt: today(),
          }
        : item,
    ),
  }
}

export function deleteCashBankAccount(
  store: CashBankStore,
  id: string,
): CashBankStore | { error: string } {
  if (!store.accounts.some((item) => item.id === id)) {
    return { error: "Akun tidak ditemukan" }
  }
  return {
    accounts: store.accounts.filter((item) => item.id !== id),
    movements: store.movements.filter((item) => item.accountId !== id),
  }
}

export function sortMovementsNewestFirst(
  movements: CashBankMovement[],
): CashBankMovement[] {
  return [...movements].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date)
    return b.createdAt.localeCompare(a.createdAt)
  })
}
