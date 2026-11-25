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
import { KpiCardsSkeleton, TableSkeleton } from "@/components/loading-skeletons"
import { CompanyPrintHeader } from "@/components/company-print-header"
import { ShellMainContent } from "@/components/shell-main-content"
import { printPrintRootAfterPaint } from "@/lib/browser-print"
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
  { value: 1, label: "Januari" },
  { value: 2, label: "Februari" },
  { value: 3, label: "Maret" },
  { value: 4, label: "April" },
  { value: 5, label: "Mei" },
  { value: 6, label: "Juni" },
  { value: 7, label: "Juli" },
  { value: 8, label: "Agustus" },
  { value: 9, label: "September" },
  { value: 10, label: "Oktober" },
  { value: 11, label: "November" },
  { value: 12, label: "Desember" },
]

function scheduleIdle(task: () => void): () => void {
  if (typeof window === "undefined") return () => {}
  const ric = (
    window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
  ).requestIdleCallback
  if (typeof ric === "function") {
    const id = ric(task, { timeout: 1500 })
    return () => window.cancelIdleCallback?.(id)
  }
  const id = window.setTimeout(task, 0)
  return () => window.clearTimeout(id)
}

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
                <TableHead>Akun</TableHead>
                <TableHead className="w-[140px] text-end">Nominal</TableHead>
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
  const [storeReady, setStoreReady] = useState(false)
  const [currencySettings, setCurrencySettings] = useState<CurrencySettings>(
    () => loadCurrencySettings(),
  )
  const [period, setPeriod] = useState<StatementPeriod>(() =>
    defaultStatementPeriod(),
  )
  const [activeTab, setActiveTab] = useState("income")
  // Skeleton only before the first GL read; later refreshes keep the visible statements.
  const firstLoad = !storeReady && store.accounts.length === 0 && store.journals.length === 0

  // Defer GL + journal scan off first paint — heavy stringify/parse + scans.
  useEffect(() => {
    let cancelled = false
    setCurrencySettings(loadCurrencySettings())
    const cancelIdle = scheduleIdle(() => {
      if (cancelled) return
      setStore(loadStatementsGlStore())
      setStoreReady(true)
    })
    return () => {
      cancelled = true
      cancelIdle()
    }
  }, [])

  useEffect(() => {
    const refreshCurrency = () => setCurrencySettings(loadCurrencySettings())
    const refreshGl = () => {
      setStoreReady(false)
      const cancelIdle = scheduleIdle(() => {
        setStore(loadStatementsGlStore())
        setStoreReady(true)
      })
      return cancelIdle
    }
    let cancelIdle: (() => void) | undefined
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === CURRENCY_SETTINGS_KEY ||
        event.key === GL_STORAGE_KEY ||
        event.key === null
      ) {
        refreshCurrency()
        cancelIdle?.()
        cancelIdle = refreshGl()
      }
    }
    window.addEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
    window.addEventListener("storage", onStorage)
    return () => {
      cancelIdle?.()
      window.removeEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
      window.removeEventListener("storage", onStorage)
    }
  }, [])

  const years = useMemo(
    () => availablePeriodYears(store, period.year),
    [store, period.year],
  )

  // Empty store until idle load finishes — cheap; avoids blocking first paint on GL parse.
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

  async function onPrint() {
    toast.message("Membuka dialog cetak…", {
      description: "Desktop: dialog print sistem. Browser: dialog cetak web.",
    })
    const result = await printPrintRootAfterPaint({ title: "Laporan Keuangan" })
    toast.dismiss()
    if (!result.ok) toast.error(result.error)
  }

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2 print:max-w-none print:px-0">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6 print:gap-3 print:py-0">
          <div className="flex flex-col gap-3 print:hidden sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                Laporan Keuangan
              </h2>
              <p className="text-sm text-muted-foreground">
                Laba rugi, neraca, dan arus kas dari Buku Besar.
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={onPrint} disabled={!storeReady}>
              <PrinterIcon />
              Cetak / Ekspor
            </Button>
          </div>


          <div className="grid grid-cols-1 gap-3 print:hidden sm:grid-cols-2 sm:items-end lg:grid-cols-4">
            <div className="grid gap-1.5">
              <Label htmlFor="stmt-mode">Jenis periode</Label>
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
                  <SelectItem value="month">Bulan</SelectItem>
                  <SelectItem value="year">Tahun</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="stmt-year">Tahun</Label>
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
                <Label htmlFor="stmt-month">Bulan</Label>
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
                {periodLabel} · {summary.postedJournalCount} jurnal terposting
              </Badge>
            </div>
          </div>

          {firstLoad ? (
            <>
              <KpiCardsSkeleton
                count={4}
                className="grid grid-cols-1 gap-4 print:hidden @xl/main:grid-cols-4"
              />
              <TableSkeleton rows={8} columns={3} label="Memuat buku besar dan jurnal" />
            </>
          ) : (
          <>
          <div className="grid grid-cols-1 gap-4 print:hidden @xl/main:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <TrendingUpIcon className="size-3.5" />
                  Pendapatan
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
                  Laba bersih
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
                <Badge variant="outline">Laba rugi periode</Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <WalletIcon className="size-3.5" />
                  Total aset
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(summary.totalAssets, {
                    code: summary.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="outline">Per akhir periode</Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <ScaleIcon className="size-3.5" />
                  Neraca
                </CardDescription>
                <CardTitle
                  className={cn(
                    "text-2xl tabular-nums",
                    summary.isBalanced
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-destructive",
                  )}
                >
                  {summary.isBalanced ? "Seimbang" : "Tidak seimbang"}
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
                  Aset = Kewajiban + Ekuitas
                </Badge>
              </CardContent>
            </Card>
          </div>

          <div data-print-root className="flex min-w-0 flex-col gap-4">
            <CompanyPrintHeader
              title="Laporan Keuangan"
              subtitle={`Periode: ${periodLabel} · Mata uang: ${currencySettings.code}`}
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
                <TabsTrigger value="income">Laporan Laba Rugi</TabsTrigger>
                <TabsTrigger value="balance">Neraca</TabsTrigger>
                <TabsTrigger value="cashflow">Arus Kas</TabsTrigger>
              </TabsList>

              <TabsContent value="income" className="min-w-0 outline-none">
                <StatementTable
                  title="Laporan Laba Rugi"
                  subtitle={`Untuk ${period.mode === "month" ? "month" : "year"} yang berakhir ${periodLabel} · ${currencySettings.code}`}
                  lines={income.lines}
                  currency={currencySettings.code}
                  locale={currencySettings.locale}
                  emptyMessage="Belum ada pendapatan atau beban terposting di periode ini. Posting jurnal di Buku Besar untuk mengisi laba rugi."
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
                        : `Selisih ${formatMoney(balance.difference, {
                            code: balance.currency,
                            locale: currencySettings.locale,
                          })}`}
                    </Badge>
                  </div>
                  <StatementTable
                    title="Neraca"
                    subtitle={`${balance.asOfLabel} · Termasuk laba bersih periode berjalan di ekuitas · ${currencySettings.code}`}
                    lines={balance.lines}
                    currency={currencySettings.code}
                    locale={currencySettings.locale}
                    emptyMessage="Belum ada saldo terposting sampai akhir periode ini."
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
                          Kas awal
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
                        <CardDescription>Perubahan bersih</CardDescription>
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
                        <CardDescription>Kas akhir</CardDescription>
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
                    title="Laporan Arus Kas"
                    subtitle={`Klasifikasi sederhana mutasi kas untuk ${periodLabel} · ${currencySettings.code}`}
                    lines={cashFlow.lines}
                    currency={currencySettings.code}
                    locale={currencySettings.locale}
                    emptyMessage="Belum ada mutasi akun kas di periode ini. Jurnal yang memengaruhi kas akan tampil di sini."
                  />
                </div>
              </TabsContent>
            </Tabs>
          </div>
          </>
          )}
        </div>
      </ShellMainContent>
    </div>
  )
}
