import {
  accountBalance,
  isDebitNormal,
  loadGlStore,
  type GlAccount,
  type GlAccountType,
  type GlJournalEntry,
  type GlStore,
} from "@/lib/gl-store"
import {
  type CurrencyCode,
  loadCurrencySettings,
  roundMoney,
} from "@/lib/currency-settings"

/** Derived from GL (`starter.finance.gl`) — no separate statements store. */
export const STATEMENTS_SOURCE_KEY = "starter.finance.gl"

export type StatementMode = "month" | "year"

export type StatementPeriod = {
  year: number
  /** 1–12 when mode is month; ignored for year mode. */
  month: number
  mode: StatementMode
}

export type StatementLine = {
  id: string
  code?: string
  label: string
  amount: number
  /** Visual role in the statement layout. */
  role: "line" | "subtotal" | "total" | "section"
}

export type IncomeStatementReport = {
  period: StatementPeriod
  periodLabel: string
  currency: CurrencyCode
  revenue: StatementLine[]
  totalRevenue: number
  cogs: StatementLine[]
  totalCogs: number
  grossProfit: number
  operatingExpenses: StatementLine[]
  totalOperatingExpenses: number
  netIncome: number
  lines: StatementLine[]
}

export type BalanceSheetReport = {
  period: StatementPeriod
  periodLabel: string
  asOfLabel: string
  currency: CurrencyCode
  assets: StatementLine[]
  totalAssets: number
  liabilities: StatementLine[]
  totalLiabilities: number
  equity: StatementLine[]
  totalEquity: number
  /** Liabilities + equity (incl. current NI). */
  totalLiabilitiesAndEquity: number
  netIncome: number
  isBalanced: boolean
  difference: number
  lines: StatementLine[]
}

export type CashFlowSection = {
  id: string
  label: string
  lines: StatementLine[]
  total: number
}

export type CashFlowReport = {
  period: StatementPeriod
  periodLabel: string
  currency: CurrencyCode
  operating: CashFlowSection
  investing: CashFlowSection
  financing: CashFlowSection
  netChange: number
  openingCash: number
  closingCash: number
  lines: StatementLine[]
}

export type StatementsSummary = {
  currency: CurrencyCode
  totalRevenue: number
  netIncome: number
  totalAssets: number
  isBalanced: boolean
  postedJournalCount: number
}

type AccountTotals = {
  debitTotal: number
  creditTotal: number
  net: number
}

function money(amount: number, currency: CurrencyCode): number {
  return roundMoney(amount, { code: currency, locale: "" })
}

function pad2(n: number): string {
  return String(n).padStart(2, "0")
}

export function defaultStatementPeriod(
  date = new Date(),
): StatementPeriod {
  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    mode: "month",
  }
}

export function periodBounds(period: StatementPeriod): {
  start: string
  end: string
} {
  if (period.mode === "year") {
    return {
      start: `${period.year}-01-01`,
      end: `${period.year}-12-31`,
    }
  }
  const month = Math.min(12, Math.max(1, period.month))
  const lastDay = new Date(period.year, month, 0).getDate()
  return {
    start: `${period.year}-${pad2(month)}-01`,
    end: `${period.year}-${pad2(month)}-${pad2(lastDay)}`,
  }
}

export function formatPeriodLabel(period: StatementPeriod): string {
  if (period.mode === "year") return String(period.year)
  const monthName = new Date(period.year, period.month - 1, 1).toLocaleString(
    "en-US",
    { month: "long" },
  )
  return `${monthName} ${period.year}`
}

export function availablePeriodYears(
  store: GlStore,
  fallbackYear = new Date().getFullYear(),
): number[] {
  const years = new Set<number>([fallbackYear])
  for (const journal of store.journals) {
    const y = Number(journal.date.slice(0, 4))
    if (Number.isFinite(y)) years.add(y)
  }
  return [...years].sort((a, b) => b - a)
}

function isPostedInRange(
  journal: GlJournalEntry,
  start: string,
  end: string,
): boolean {
  if (journal.status !== "posted") return false
  return journal.date >= start && journal.date <= end
}

function isPostedThrough(
  journal: GlJournalEntry,
  end: string,
): boolean {
  if (journal.status !== "posted") return false
  return journal.date <= end
}

function computeTotals(
  store: GlStore,
  currency: CurrencyCode,
  journals: GlJournalEntry[],
): Map<string, AccountTotals> {
  const map = new Map<string, AccountTotals>()
  for (const account of store.accounts) {
    map.set(account.id, { debitTotal: 0, creditTotal: 0, net: 0 })
  }
  for (const journal of journals) {
    for (const line of journal.lines) {
      const current = map.get(line.accountId) ?? {
        debitTotal: 0,
        creditTotal: 0,
        net: 0,
      }
      current.debitTotal = money(current.debitTotal + line.debit, currency)
      current.creditTotal = money(current.creditTotal + line.credit, currency)
      current.net = money(current.debitTotal - current.creditTotal, currency)
      map.set(line.accountId, current)
    }
  }
  return map
}

function balanceFor(
  account: GlAccount,
  totals: AccountTotals,
  currency: CurrencyCode,
): number {
  return accountBalance(account, totals, currency)
}

function isCogsAccount(account: GlAccount): boolean {
  const name = account.name.toLowerCase()
  return (
    name.includes("cost of goods") ||
    name.includes("cogs") ||
    account.code.startsWith("50")
  )
}

function isCashAccount(account: GlAccount): boolean {
  if (account.type !== "asset") return false
  const name = account.name.toLowerCase()
  return (
    name.includes("cash") ||
    name.includes("bank") ||
    account.code === "1000"
  )
}

function cashFlowBucket(
  account: GlAccount,
): "operating" | "investing" | "financing" | "cash" {
  if (isCashAccount(account)) return "cash"
  if (account.type === "revenue" || account.type === "expense") {
    return "operating"
  }
  if (account.type === "asset") {
    const name = account.name.toLowerCase()
    if (
      name.includes("equipment") ||
      name.includes("vehicle") ||
      name.includes("fixed") ||
      name.includes("property") ||
      name.includes("building") ||
      account.code.startsWith("15")
    ) {
      return "investing"
    }
    return "operating"
  }
  if (account.type === "liability") return "operating"
  if (account.type === "equity") return "financing"
  return "operating"
}

function accountLines(
  accounts: GlAccount[],
  totals: Map<string, AccountTotals>,
  currency: CurrencyCode,
  types: GlAccountType[],
  filter?: (account: GlAccount) => boolean,
): StatementLine[] {
  return accounts
    .filter((account) => types.includes(account.type))
    .filter((account) => (filter ? filter(account) : true))
    .map((account) => {
      const t = totals.get(account.id) ?? {
        debitTotal: 0,
        creditTotal: 0,
        net: 0,
      }
      return {
        id: account.id,
        code: account.code,
        label: account.name,
        amount: balanceFor(account, t, currency),
        role: "line" as const,
      }
    })
    .filter((line) => line.amount !== 0)
    .sort((a, b) => (a.code ?? "").localeCompare(b.code ?? ""))
}

function sumLines(lines: StatementLine[], currency: CurrencyCode): number {
  return money(
    lines.reduce((sum, line) => sum + line.amount, 0),
    currency,
  )
}

export function buildIncomeStatement(
  store: GlStore,
  period: StatementPeriod,
  currency: CurrencyCode = loadCurrencySettings().code,
): IncomeStatementReport {
  const { start, end } = periodBounds(period)
  const journals = store.journals.filter((j) => isPostedInRange(j, start, end))
  const totals = computeTotals(store, currency, journals)

  const revenue = accountLines(store.accounts, totals, currency, ["revenue"])
  const allExpenses = accountLines(store.accounts, totals, currency, [
    "expense",
  ])
  const cogs = allExpenses.filter((line) => {
    const account = store.accounts.find((a) => a.id === line.id)
    return account ? isCogsAccount(account) : false
  })
  const operatingExpenses = allExpenses.filter((line) => {
    const account = store.accounts.find((a) => a.id === line.id)
    return account ? !isCogsAccount(account) : true
  })

  const totalRevenue = sumLines(revenue, currency)
  const totalCogs = sumLines(cogs, currency)
  const grossProfit = money(totalRevenue - totalCogs, currency)
  const totalOperatingExpenses = sumLines(operatingExpenses, currency)
  const netIncome = money(grossProfit - totalOperatingExpenses, currency)

  const periodLabel = formatPeriodLabel(period)
  const lines: StatementLine[] = [
    { id: "sec_rev", label: "Pendapatan", amount: 0, role: "section" },
    ...revenue,
    {
      id: "sub_rev",
      label: "Total pendapatan",
      amount: totalRevenue,
      role: "subtotal",
    },
    { id: "sec_cogs", label: "Harga pokok penjualan", amount: 0, role: "section" },
    ...cogs,
    {
      id: "sub_cogs",
      label: "Total HPP",
      amount: totalCogs,
      role: "subtotal",
    },
    {
      id: "tot_gp",
      label: "Laba kotor",
      amount: grossProfit,
      role: "total",
    },
    {
      id: "sec_opex",
      label: "Beban operasional",
      amount: 0,
      role: "section",
    },
    ...operatingExpenses,
    {
      id: "sub_opex",
      label: "Total beban operasional",
      amount: totalOperatingExpenses,
      role: "subtotal",
    },
    {
      id: "tot_ni",
      label: "Laba bersih",
      amount: netIncome,
      role: "total",
    },
  ]

  return {
    period,
    periodLabel,
    currency,
    revenue,
    totalRevenue,
    cogs,
    totalCogs,
    grossProfit,
    operatingExpenses,
    totalOperatingExpenses,
    netIncome,
    lines,
  }
}

export function buildBalanceSheet(
  store: GlStore,
  period: StatementPeriod,
  currency: CurrencyCode = loadCurrencySettings().code,
): BalanceSheetReport {
  const { start, end } = periodBounds(period)
  const throughJournals = store.journals.filter((j) =>
    isPostedThrough(j, end),
  )
  const periodJournals = store.journals.filter((j) =>
    isPostedInRange(j, start, end),
  )

  const throughTotals = computeTotals(store, currency, throughJournals)
  const periodTotals = computeTotals(store, currency, periodJournals)

  const assets = accountLines(store.accounts, throughTotals, currency, [
    "asset",
  ])
  const liabilities = accountLines(store.accounts, throughTotals, currency, [
    "liability",
  ])
  const equityBase = accountLines(store.accounts, throughTotals, currency, [
    "equity",
  ])

  // Period P&L (unclosed) folded into equity for the balance sheet.
  let periodRevenue = 0
  let periodExpenses = 0
  for (const account of store.accounts) {
    const t = periodTotals.get(account.id) ?? {
      debitTotal: 0,
      creditTotal: 0,
      net: 0,
    }
    const bal = balanceFor(account, t, currency)
    if (account.type === "revenue") periodRevenue += bal
    if (account.type === "expense") periodExpenses += bal
  }
  const netIncome = money(periodRevenue - periodExpenses, currency)

  const equity: StatementLine[] = [
    ...equityBase,
    ...(netIncome !== 0
      ? [
          {
            id: "eq_ni",
            label: `Laba bersih (${formatPeriodLabel(period)})`,
            amount: netIncome,
            role: "line" as const,
          },
        ]
      : []),
  ]

  // Permanent accounts only on BS — strip revenue/expense from through balances
  // by using type filters above. Also fold cumulative unclosed P&L prior to period
  // into retained earnings display via through equity + period NI only.
  // Prior periods' P&L still sits in revenue/expense accounts; include them in equity.
  let priorNet = 0
  for (const account of store.accounts) {
    if (account.type !== "revenue" && account.type !== "expense") continue
    const through = throughTotals.get(account.id) ?? {
      debitTotal: 0,
      creditTotal: 0,
      net: 0,
    }
    const periodT = periodTotals.get(account.id) ?? {
      debitTotal: 0,
      creditTotal: 0,
      net: 0,
    }
    const throughBal = balanceFor(account, through, currency)
    const periodBal = balanceFor(account, periodT, currency)
    const priorBal = money(throughBal - periodBal, currency)
    if (account.type === "revenue") priorNet += priorBal
    else priorNet -= priorBal
  }
  priorNet = money(priorNet, currency)
  if (priorNet !== 0) {
    equity.splice(
      equityBase.length,
      0,
      {
        id: "eq_prior_ni",
        label: "Laba ditahan (periode sebelumnya)",
        amount: priorNet,
        role: "line",
      },
    )
  }

  const totalAssets = sumLines(assets, currency)
  const totalLiabilities = sumLines(liabilities, currency)
  const totalEquity = sumLines(equity, currency)
  const totalLiabilitiesAndEquity = money(
    totalLiabilities + totalEquity,
    currency,
  )
  const difference = money(totalAssets - totalLiabilitiesAndEquity, currency)
  const isBalanced = difference === 0

  const periodLabel = formatPeriodLabel(period)
  const asOfLabel = `As of ${end}`
  const lines: StatementLine[] = [
    { id: "sec_assets", label: "Aset", amount: 0, role: "section" },
    ...assets,
    {
      id: "tot_assets",
      label: "Total aset",
      amount: totalAssets,
      role: "total",
    },
    { id: "sec_liab", label: "Liabilities", amount: 0, role: "section" },
    ...liabilities,
    {
      id: "sub_liab",
      label: "Total liabilities",
      amount: totalLiabilities,
      role: "subtotal",
    },
    { id: "sec_eq", label: "Ekuitas", amount: 0, role: "section" },
    ...equity,
    {
      id: "sub_eq",
      label: "Total ekuitas",
      amount: totalEquity,
      role: "subtotal",
    },
    {
      id: "tot_le",
      label: "Total liabilities & equity",
      amount: totalLiabilitiesAndEquity,
      role: "total",
    },
  ]

  return {
    period,
    periodLabel,
    asOfLabel,
    currency,
    assets,
    totalAssets,
    liabilities,
    totalLiabilities,
    equity,
    totalEquity,
    totalLiabilitiesAndEquity,
    netIncome,
    isBalanced,
    difference,
    lines,
  }
}

export function buildCashFlow(
  store: GlStore,
  period: StatementPeriod,
  currency: CurrencyCode = loadCurrencySettings().code,
): CashFlowReport {
  const { start, end } = periodBounds(period)
  const cashAccounts = store.accounts.filter(isCashAccount)
  const cashIds = new Set(cashAccounts.map((a) => a.id))

  const openingJournals = store.journals.filter(
    (j) => j.status === "posted" && j.date < start,
  )
  const periodJournals = store.journals.filter((j) =>
    isPostedInRange(j, start, end),
  )

  const openingTotals = computeTotals(store, currency, openingJournals)
  let openingCash = 0
  for (const account of cashAccounts) {
    const t = openingTotals.get(account.id) ?? {
      debitTotal: 0,
      creditTotal: 0,
      net: 0,
    }
    openingCash += balanceFor(account, t, currency)
  }
  openingCash = money(openingCash, currency)

  const buckets: Record<
    "operating" | "investing" | "financing",
    Map<string, number>
  > = {
    operating: new Map(),
    investing: new Map(),
    financing: new Map(),
  }

  const accountById = new Map(store.accounts.map((a) => [a.id, a]))

  for (const journal of periodJournals) {
    const cashLines = journal.lines.filter((l) => cashIds.has(l.accountId))
    if (cashLines.length === 0) continue

    let cashDelta = 0
    for (const line of cashLines) {
      // Cash is debit-normal: debit increases, credit decreases.
      cashDelta += line.debit - line.credit
    }
    cashDelta = money(cashDelta, currency)
    if (cashDelta === 0) continue

    const counterpart = journal.lines.find((l) => !cashIds.has(l.accountId))
    const counterAccount = counterpart
      ? accountById.get(counterpart.accountId)
      : undefined
    const bucket = counterAccount
      ? cashFlowBucket(counterAccount)
      : "operating"
    const key =
      bucket === "cash"
        ? "operating"
        : bucket

    const label =
      journal.memo?.trim() ||
      counterAccount?.name ||
      journal.number
    const map = buckets[key]
    map.set(label, money((map.get(label) ?? 0) + cashDelta, currency))
  }

  function section(
    id: string,
    label: string,
    map: Map<string, number>,
  ): CashFlowSection {
    const lines: StatementLine[] = [...map.entries()]
      .filter(([, amount]) => amount !== 0)
      .map(([name, amount], index) => ({
        id: `${id}_${index}`,
        label: name,
        amount,
        role: "line" as const,
      }))
      .sort((a, b) => a.label.localeCompare(b.label))
    return {
      id,
      label,
      lines,
      total: sumLines(lines, currency),
    }
  }

  const operating = section("cfo", "Operating activities", buckets.operating)
  const investing = section("cfi", "Investing activities", buckets.investing)
  const financing = section("cff", "Financing activities", buckets.financing)

  const netChange = money(
    operating.total + investing.total + financing.total,
    currency,
  )
  const closingCash = money(openingCash + netChange, currency)

  const periodLabel = formatPeriodLabel(period)
  const lines: StatementLine[] = [
    { id: "sec_cfo", label: operating.label, amount: 0, role: "section" },
    ...operating.lines,
    {
      id: "sub_cfo",
      label: "Kas bersih dari operasi",
      amount: operating.total,
      role: "subtotal",
    },
    { id: "sec_cfi", label: investing.label, amount: 0, role: "section" },
    ...investing.lines,
    {
      id: "sub_cfi",
      label: "Kas bersih dari investasi",
      amount: investing.total,
      role: "subtotal",
    },
    { id: "sec_cff", label: financing.label, amount: 0, role: "section" },
    ...financing.lines,
    {
      id: "sub_cff",
      label: "Net cash from financing",
      amount: financing.total,
      role: "subtotal",
    },
    {
      id: "tot_net",
      label: "Perubahan kas bersih",
      amount: netChange,
      role: "total",
    },
    {
      id: "open_cash",
      label: "Kas awal",
      amount: openingCash,
      role: "line",
    },
    {
      id: "close_cash",
      label: "Closing cash",
      amount: closingCash,
      role: "total",
    },
  ]

  return {
    period,
    periodLabel,
    currency,
    operating,
    investing,
    financing,
    netChange,
    openingCash,
    closingCash,
    lines,
  }
}

export function summarizeStatements(
  store: GlStore,
  period: StatementPeriod,
  currency: CurrencyCode = loadCurrencySettings().code,
): StatementsSummary {
  const income = buildIncomeStatement(store, period, currency)
  const balance = buildBalanceSheet(store, period, currency)
  const { start, end } = periodBounds(period)
  return {
    currency,
    totalRevenue: income.totalRevenue,
    netIncome: income.netIncome,
    totalAssets: balance.totalAssets,
    isBalanced: balance.isBalanced,
    postedJournalCount: store.journals.filter((j) =>
      isPostedInRange(j, start, end),
    ).length,
  }
}

export function loadStatementsGlStore(): GlStore {
  return loadGlStore()
}

/** Exported for tests / debugging — signed net uses debit-normal rules. */
export function signedAccountNet(
  type: GlAccountType,
  debit: number,
  credit: number,
  currency: CurrencyCode,
): number {
  const net = money(debit - credit, currency)
  return isDebitNormal(type) ? net : money(-net, currency)
}
