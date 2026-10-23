"use client"

import { useEffect, useMemo, useState } from "react"
import {
  FileBarChartIcon,
  LandmarkIcon,
  PrinterIcon,
  ScaleIcon,
  TrendingUpIcon,
  WalletIcon,
} from "lucide-react"
import { toast } from "sonner"
import { CompanyPrintHeader } from "@/components/company-print-header"
import { ShellMainContent } from "@/components/shell-main-content"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@starter/ui/card"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@starter/ui/table"
import {
  availablePeriodYears,
  buildBalanceSheet,
  buildCashFlow,
  buildIncomeStatement,
  defaultStatementPeriod,
  formatPeriodLabel,
  loadStatementsGlStore,
  summarizeStatements,
  type StatementLine,
  type StatementMode,
  type StatementPeriod,
} from "@/lib/financial-statements"
import {
  CURRENCY_SETTINGS_EVENT,
  CURRENCY_SETTINGS_KEY,
  formatMoney,
  loadCurrencySettings,
  type CurrencyCode,
  type CurrencySettings,
} from "@/lib/currency-settings"
import { GL_STORAGE_KEY, type GlStore } from "@/lib/gl-store"
import { cn } from "@/lib/utils"

const MONTHS = [
  { value: 1, label: "January" },
  { value: 2, label: "February" },
  { value: 3, label: "March" },
  { value: 4, label: "April" },
  { value: 5, label: "May" },
  { value: 6, label: "June" },
  { value: 7, label: "July" },
  { value: 8, label: "August" },
  { value: 9, label: "September" },
  { value: 10, label: "October" },
  { value: 11, label: "November" },
  { value: 12, label: "December" },
]

function StatementTable({
  title,
  subtitle,
  lines,
  currency,
  locale,
  emptyMessage,
}: {
  title: string
  subtitle: string
  lines: StatementLine[]
  currency: CurrencyCode
  locale: string
  emptyMessage: string
}) {
  const hasDetail = lines.some((line) => line.role === "line")

  return (
    <div className="print-statement flex flex-col gap-3">
      <div>
        <h3 className="text-base font-semibold tracking-tight">{title}</h3>
        <p className="text-sm text-muted-foreground">{subtitle}</p>
      </div>
      {!hasDetail ? (
        <div className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
          {emptyMessage}
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Account</TableHead>
                <TableHead className="w-[140px] text-end">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((line) => {
                if (line.role === "section") {
                  return (
                    <TableRow
                      key={line.id}
                      className="bg-muted/40 hover:bg-muted/40"
                    >
                      <TableCell
                        colSpan={2}
                        className="py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                      >
                        {line.label}
                      </TableCell>
                    </TableRow>
                  )
                }
                const isTotal = line.role === "total"
                const isSubtotal = line.role === "subtotal"
                return (
                  <TableRow
                    key={line.id}
                    className={cn(
                      isTotal && "bg-muted/30 font-semibold",
                      isSubtotal && "font-medium",
                    )}
                  >
                    <TableCell
                      className={cn(
                        "align-middle",
                        line.role === "line" && "ps-6",
                        (isTotal || isSubtotal) && "ps-3",
                      )}
                    >
                      <div className="flex flex-wrap items-baseline gap-2">
                        {line.code ? (
                          <span className="font-mono text-xs text-muted-foreground">
                            {line.code}
                          </span>
                        ) : null}
                        <span>{line.label}</span>
                      </div>
                    </TableCell>
                    <TableCell
                      className={cn(
                        "text-end tabular-nums align-middle",
                        line.amount < 0 && "text-destructive",
                      )}
                    >
                      {formatMoney(line.amount, {
                        code: currency,
                        locale,
                      })}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}

export function FinancialStatementsPage() {
  const [store, setStore] = useState<GlStore>({ accounts: [], journals: [] })
  const [currencySettings, setCurrencySettings] = useState<CurrencySettings>(
    () => loadCurrencySettings(),
  )
  const [period, setPeriod] = useState<StatementPeriod>(() =>
    defaultStatementPeriod(),
  )
  const [activeTab, setActiveTab] = useState("income")

  useEffect(() => {
    setStore(loadStatementsGlStore())
    setCurrencySettings(loadCurrencySettings())
  }, [])

  useEffect(() => {
    const refreshCurrency = () => setCurrencySettings(loadCurrencySettings())
    const refreshGl = () => setStore(loadStatementsGlStore())
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === CURRENCY_SETTINGS_KEY ||
        event.key === GL_STORAGE_KEY ||
        event.key === null
      ) {
        refreshCurrency()
        refreshGl()
      }
    }
    window.addEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
    window.addEventListener("storage", onStorage)
    return () => {
      window.removeEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
      window.removeEventListener("storage", onStorage)
    }
  }, [])

  const years = useMemo(
    () => availablePeriodYears(store, period.year),
    [store, period.year],
  )

  const summary = useMemo(
    () => summarizeStatements(store, period, currencySettings.code),
    [store, period, currencySettings.code],
  )

  const income = useMemo(
    () => buildIncomeStatement(store, period, currencySettings.code),
    [store, period, currencySettings.code],
  )

  const balance = useMemo(
    () => buildBalanceSheet(store, period, currencySettings.code),
    [store, period, currencySettings.code],
  )

  const cashFlow = useMemo(
    () => buildCashFlow(store, period, currencySettings.code),
    [store, period, currencySettings.code],
  )

  const periodLabel = formatPeriodLabel(period)

  function onPrint() {
    toast.message("Opening print dialog…", {
      description: "Use your browser print dialog for a statement-friendly layout.",
    })
    window.setTimeout(() => {
      toast.dismiss()
      window.print()
    }, 150)
  }

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2 print:max-w-none print:px-0">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6 print:gap-3 print:py-0">
          <div className="flex flex-col gap-3 print:hidden sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                Financial Statements
              </h2>
              <p className="text-sm text-muted-foreground">
                Income statement, balance sheet, and cash flow derived from the
                General Ledger ({GL_STORAGE_KEY}).
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={onPrint}>
              <PrinterIcon />
              Print / Export
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-3 print:hidden sm:grid-cols-2 sm:items-end lg:grid-cols-4">
            <div className="grid gap-1.5">
              <Label htmlFor="stmt-mode">Period type</Label>
              <Select
                value={period.mode}
                onValueChange={(value) =>
                  setPeriod((prev) => ({
                    ...prev,
                    mode: value as StatementMode,
                  }))
                }
              >
                <SelectTrigger id="stmt-mode" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="month">Month</SelectItem>
                  <SelectItem value="year">Year</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="stmt-year">Year</Label>
              <Select
                value={String(period.year)}
                onValueChange={(value) =>
                  setPeriod((prev) => ({
                    ...prev,
                    year: Number(value),
                  }))
                }
              >
                <SelectTrigger id="stmt-year" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {years.map((year) => (
                    <SelectItem key={year} value={String(year)}>
                      {year}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {period.mode === "month" ? (
              <div className="grid gap-1.5">
                <Label htmlFor="stmt-month">Month</Label>
                <Select
                  value={String(period.month)}
                  onValueChange={(value) =>
                    setPeriod((prev) => ({
                      ...prev,
                      month: Number(value),
                    }))
                  }
                >
                  <SelectTrigger id="stmt-month" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MONTHS.map((month) => (
                      <SelectItem
                        key={month.value}
                        value={String(month.value)}
                      >
                        {month.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <div className="hidden lg:block" />
            )}
            <div className="flex items-end">
              <Badge variant="secondary" className="h-9 px-3 text-sm">
                {periodLabel} · {summary.postedJournalCount} posted journals
              </Badge>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 print:hidden @xl/main:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <TrendingUpIcon className="size-3.5" />
                  Revenue
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(summary.totalRevenue, {
                    code: summary.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="secondary">{periodLabel}</Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <FileBarChartIcon className="size-3.5" />
                  Net income
                </CardDescription>
                <CardTitle
                  className={cn(
                    "text-2xl tabular-nums",
                    summary.netIncome < 0 && "text-destructive",
                  )}
                >
                  {formatMoney(summary.netIncome, {
                    code: summary.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="outline">P&amp;L for period</Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <WalletIcon className="size-3.5" />
                  Total assets
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(summary.totalAssets, {
                    code: summary.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="outline">As of period end</Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <ScaleIcon className="size-3.5" />
                  Balance sheet
                </CardDescription>
                <CardTitle
                  className={cn(
                    "text-2xl tabular-nums",
                    summary.isBalanced
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-destructive",
                  )}
                >
                  {summary.isBalanced ? "In balance" : "Out of balance"}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge
                  variant="outline"
                  className={
                    summary.isBalanced
                      ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-400"
                      : "border-destructive/30 text-destructive"
                  }
                >
                  Assets = L + E
                </Badge>
              </CardContent>
            </Card>
          </div>

          <div data-print-root className="flex min-w-0 flex-col gap-4">
            <CompanyPrintHeader
              title="Financial Statements"
              subtitle={`Period: ${periodLabel} · Currency: ${currencySettings.code}`}
            />

            <Tabs
              value={activeTab}
              onValueChange={setActiveTab}
              className="min-w-0 gap-4"
            >
              <TabsList
                variant="line"
                className="w-full justify-start print:hidden"
              >
                <TabsTrigger value="income">Income Statement</TabsTrigger>
                <TabsTrigger value="balance">Balance Sheet</TabsTrigger>
                <TabsTrigger value="cashflow">Cash Flow</TabsTrigger>
              </TabsList>

              <TabsContent value="income" className="min-w-0 outline-none">
                <StatementTable
                  title="Income Statement"
                  subtitle={`For the ${period.mode === "month" ? "month" : "year"} ended ${periodLabel} · ${currencySettings.code}`}
                  lines={income.lines}
                  currency={currencySettings.code}
                  locale={currencySettings.locale}
                  emptyMessage="No posted revenue or expense activity in this period. Post journals in General Ledger to populate the P&L."
                />
              </TabsContent>

              <TabsContent value="balance" className="min-w-0 outline-none">
                <div className="flex flex-col gap-3">
                  <div className="flex justify-end print:hidden">
                    <Badge
                      variant="outline"
                      className={
                        balance.isBalanced
                          ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-400"
                          : "border-destructive/30 text-destructive"
                      }
                    >
                      {balance.isBalanced
                        ? "Assets = Liabilities + Equity"
                        : `Difference ${formatMoney(balance.difference, {
                            code: balance.currency,
                            locale: currencySettings.locale,
                          })}`}
                    </Badge>
                  </div>
                  <StatementTable
                    title="Balance Sheet"
                    subtitle={`${balance.asOfLabel} · Includes current-period net income in equity · ${currencySettings.code}`}
                    lines={balance.lines}
                    currency={currencySettings.code}
                    locale={currencySettings.locale}
                    emptyMessage="No posted balances through this period end."
                  />
                </div>
              </TabsContent>

              <TabsContent value="cashflow" className="min-w-0 outline-none">
                <div className="flex flex-col gap-3">
                  <div className="grid grid-cols-1 gap-3 print:hidden @md/main:grid-cols-3">
                    <Card size="sm">
                      <CardHeader className="pb-2">
                        <CardDescription className="flex items-center gap-1.5">
                          <LandmarkIcon className="size-3.5" />
                          Opening cash
                        </CardDescription>
                        <CardTitle className="text-lg tabular-nums">
                          {formatMoney(cashFlow.openingCash, {
                            code: cashFlow.currency,
                            locale: currencySettings.locale,
                          })}
                        </CardTitle>
                      </CardHeader>
                    </Card>
                    <Card size="sm">
                      <CardHeader className="pb-2">
                        <CardDescription>Net change</CardDescription>
                        <CardTitle
                          className={cn(
                            "text-lg tabular-nums",
                            cashFlow.netChange < 0 && "text-destructive",
                          )}
                        >
                          {formatMoney(cashFlow.netChange, {
                            code: cashFlow.currency,
                            locale: currencySettings.locale,
                          })}
                        </CardTitle>
                      </CardHeader>
                    </Card>
                    <Card size="sm">
                      <CardHeader className="pb-2">
                        <CardDescription>Closing cash</CardDescription>
                        <CardTitle className="text-lg tabular-nums">
                          {formatMoney(cashFlow.closingCash, {
                            code: cashFlow.currency,
                            locale: currencySettings.locale,
                          })}
                        </CardTitle>
                      </CardHeader>
                    </Card>
                  </div>
                  <StatementTable
                    title="Cash Flow Statement"
                    subtitle={`Simplified classification of cash movements for ${periodLabel} · ${currencySettings.code}`}
                    lines={cashFlow.lines}
                    currency={currencySettings.code}
                    locale={currencySettings.locale}
                    emptyMessage="No cash account movements in this period. Cash-affecting journals appear here."
                  />
                </div>
              </TabsContent>
            </Tabs>
          </div>
        </div>
      </ShellMainContent>
    </div>
  )
}
