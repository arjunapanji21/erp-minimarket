"use client"

import { useEffect, useMemo, useState, type ReactNode } from "react"
import {
  BanknoteIcon,
  DownloadIcon,
  FileBarChartIcon,
  PrinterIcon,
  ShoppingCartIcon,
  UsersIcon,
} from "lucide-react"
import { toast } from "sonner"
import { CompanyPrintHeader } from "@/components/company-print-header"
import { PeriodDateRangePicker } from "@/components/period-date-range-picker"
import { ShellMainContent } from "@/components/shell-main-content"
import { printPrintRootAfterPaint } from "@/lib/browser-print"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { SearchableSelect } from "@/components/searchable-select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@starter/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { formatMoney } from "@/lib/currency-settings"
import { useTx } from "@/lib/i18n"
import { formatPeriodRangeLabel, monthToDateRange, toDateKey, type PeriodRange } from "@/lib/period-range"
import {
  buildInventoryCategoryMap,
  buildSalesByCashier,
  buildSalesByCategory,
  buildSalesByGroup,
  buildSalesByPayment,
  buildSalesByProduct,
  buildSalesTransactions,
  listPosCashiers,
  listPosPaymentMethods,
  summarizeSalesReport,
  type SalesCategoryRow,
  type SalesGroupRow,
  type SalesPaymentRow,
  type SalesProductRow,
  type SalesTxnRow,
} from "@/lib/sales-report"
import { buildAnalyticsSummary, summaryFromReportDigest } from "@/lib/analytics-metrics"
import { POS_SALES_KEY, POS_SALES_UPDATED_EVENT, loadPosSales, type PosSaleRecord } from "@/lib/pos-sales-store"
import { useMasterChangedTick } from "@/hooks/use-master-changed"
import { fetchSalesReportDigest, type SalesReportDigest } from "@/lib/pos-master-sync"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { useRemoteSalesReport } from "@/hooks/use-remote-sales-report"
import { MasterOfflineState } from "@/components/master-offline-state"
import { SALES_ORDER_STORAGE_KEY } from "@/lib/sales-order-store"
import { downloadCsv } from "@/lib/valuation-store"
import { businessDate } from "@/lib/business-day"
import { loadInventoryAsync } from "@/lib/inventory-store"
import { cn } from "@/lib/utils"
import { TableRowsSkeleton } from "@/components/loading-skeletons"
import { Skeleton } from "@starter/ui/skeleton"

type TabId = "transactions" | "product" | "group" | "category" | "cashier" | "payment"

/** Batas baris DOM di UI (export CSV tetap penuh) — perf Fase 3/4. */
const REPORT_UI_STEP = 100

function fmtQty(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(2)
}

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

const EMPTY_TXNS: SalesTxnRow[] = []
const EMPTY_PRODUCTS: SalesProductRow[] = []
const EMPTY_GROUPS: SalesGroupRow[] = []
const EMPTY_CATEGORIES: SalesCategoryRow[] = []
const EMPTY_PAYMENTS: SalesPaymentRow[] = []
const EMPTY_CATEGORY_MAP = new Map<string, string>()

export function SalesReportsPage() {
  const tx = useTx()
  const [period, setPeriod] = useState<PeriodRange>(() => monthToDateRange())
  const [allTime, setAllTime] = useState(false)
  const [source, setSource] = useState<"all" | "pos" | "so">("pos")
  const [cashier, setCashier] = useState("all")
  const [paymentMethod, setPaymentMethod] = useState("all")
  const [search, setSearch] = useState("")
  const [tab, setTab] = useState<TabId>("transactions")
  const [tick, setTick] = useState(0)
  const [txnLimit, setTxnLimit] = useState(REPORT_UI_STEP)
  const [productLimit, setProductLimit] = useState(REPORT_UI_STEP)
  const [groupLimit, setGroupLimit] = useState(REPORT_UI_STEP)
  const [categoryLimit, setCategoryLimit] = useState(REPORT_UI_STEP)
  const [digest, setDigest] = useState<SalesReportDigest | null>(null)
  const [localSalesState, setLocalSales] = useState<PosSaleRecord[]>([])
  const [localReadyState, setLocalReady] = useState(false)
  const [categoryMap, setCategoryMap] = useState<Map<string, string> | null>(null)

  // Klien jarak jauh (slave EXE & browser): nota & rincian langsung dari master, hanya di memori.
  const remote = isLanSlaveDevice()
  const remoteReport = useRemoteSalesReport({
    enabled: remote && source !== "so",
    from: toDateKey(period.from),
    to: toDateKey(period.to),
    allTime,
    cashier: cashier === "all" ? undefined : cashier,
    paymentMethod: paymentMethod === "all" ? undefined : paymentMethod,
    search: search.trim() || undefined,
    tab,
    tick: 0,
  })
  const localSales = remote ? remoteReport.sales : localSalesState
  const localReady = remote ? remoteReport.salesReady || source === "so" : localReadyState
  const remoteBreakdown = remote && source === "pos" && !search.trim()

  const masterChangedTick = useMasterChangedTick()
  useEffect(() => {
    const bump = () => setTick((n) => n + 1)
    const onStorage = (e: StorageEvent) => {
      if (e.key === POS_SALES_KEY || e.key === SALES_ORDER_STORAGE_KEY || e.key === null) bump()
    }
    window.addEventListener("storage", onStorage)
    window.addEventListener(POS_SALES_UPDATED_EVENT, bump)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener(POS_SALES_UPDATED_EVENT, bump)
    }
  }, [])

  // Primary metrics: digest from master (no full ledger download).
  useEffect(() => {
    if (allTime) {
      setDigest(null)
      return
    }
    let cancelled = false
    void fetchSalesReportDigest({
      from: toDateKey(period.from),
      to: toDateKey(period.to),
    }).then((row) => {
      if (!cancelled) setDigest(row)
    })
    return () => {
      cancelled = true
    }
  }, [period, allTime, tick, masterChangedTick])

  // Heavy local ledger: defer to idle — never block first paint / filter chrome.
  useEffect(() => {
    if (remote) return
    let cancelled = false
    let cancelIdle: (() => void) | undefined

    const applyLocal = () => {
      if (cancelled) return
      setLocalSales(loadPosSales())
      setLocalReady(true)
    }

    const schedule = () => {
      cancelIdle?.()
      setLocalReady(false)
      cancelIdle = scheduleIdle(applyLocal)
    }

    schedule()
    return () => {
      cancelled = true
      cancelIdle?.()
    }
  }, [tick, remote])

  // Category join map: async inventory load — skip full sync loadInventory().
  useEffect(() => {
    if (!localReady || remote) return
    let cancelled = false
    let cancelIdle: (() => void) | undefined

    cancelIdle = scheduleIdle(() => {
      void loadInventoryAsync()
        .then((items) => {
          if (cancelled) return
          setCategoryMap(buildInventoryCategoryMap(items))
        })
        .catch(() => {
          // Never leave the category tabs loading forever; show "Tanpa kategori" instead.
          if (!cancelled) setCategoryMap(new Map())
        })
    })

    return () => {
      cancelled = true
      cancelIdle?.()
    }
  }, [localReady, tick, remote])

  useEffect(() => {
    setTxnLimit(REPORT_UI_STEP)
    setProductLimit(REPORT_UI_STEP)
    setGroupLimit(REPORT_UI_STEP)
    setCategoryLimit(REPORT_UI_STEP)
  }, [period, allTime, source, cashier, paymentMethod, search, tab])

  const cashiers = useMemo(
    () => (remote ? remoteReport.cashierOptions : localReady ? listPosCashiers(localSales) : []),
    [remote, remoteReport.cashierOptions, localReady, localSales],
  )
  const payments = useMemo(
    () => (remote ? remoteReport.paymentOptions : localReady ? listPosPaymentMethods(localSales) : []),
    [remote, remoteReport.paymentOptions, localReady, localSales],
  )

  const filters = useMemo(
    () => ({
      period: allTime ? null : period,
      source,
      cashier: cashier === "all" ? undefined : cashier,
      paymentMethod: paymentMethod === "all" ? undefined : paymentMethod,
      search: search.trim() || undefined,
      sales: localSales,
      categoryByProduct: categoryMap ?? EMPTY_CATEGORY_MAP,
    }),
    [allTime, period, source, cashier, paymentMethod, search, localSales, categoryMap],
  )

  /** Digest covers unfiltered POS aggregates for the period. */
  const digestEligible =
    Boolean(digest) &&
    !allTime &&
    source === "pos" &&
    cashier === "all" &&
    paymentMethod === "all" &&
    !search.trim()

  const txns = useMemo(
    () => (localReady ? buildSalesTransactions(filters) : EMPTY_TXNS),
    [filters, localReady],
  )
  const products = useMemo(
    () =>
      remoteBreakdown
        ? (remoteReport.products ?? EMPTY_PRODUCTS)
        : localReady
          ? buildSalesByProduct(filters)
          : EMPTY_PRODUCTS,
    [filters, localReady, remoteBreakdown, remoteReport.products],
  )
  const byCategory = useMemo(
    () =>
      remoteBreakdown
        ? (remoteReport.byCategory ?? EMPTY_CATEGORIES)
        : localReady
          ? buildSalesByCategory(filters)
          : EMPTY_CATEGORIES,
    [filters, localReady, remoteBreakdown, remoteReport.byCategory],
  )
  const byGroup = useMemo(
    () =>
      remoteBreakdown
        ? (remoteReport.byGroup ?? EMPTY_GROUPS)
        : localReady
          ? buildSalesByGroup(filters)
          : EMPTY_GROUPS,
    [filters, localReady, remoteBreakdown, remoteReport.byGroup],
  )
  const byCashierLocal = useMemo(() => buildSalesByCashier(txns), [txns])
  const byCashier = remoteBreakdown ? (remoteReport.byCashier ?? byCashierLocal) : byCashierLocal
  const byPaymentLocal = useMemo(() => buildSalesByPayment(txns), [txns])
  const byPayment: SalesPaymentRow[] = useMemo(() => {
    if (remoteBreakdown && remoteReport.byPayment) return remoteReport.byPayment
    if (digestEligible && digest) {
      return digest.byPayment.map((row, i) => ({
        id: `digest-pay-${i}`,
        paymentMethod: row.paymentMethod,
        txnCount: row.transactions,
        total: row.revenue,
      }))
    }
    return localReady ? byPaymentLocal : EMPTY_PAYMENTS
  }, [digestEligible, digest, localReady, byPaymentLocal, remoteBreakdown, remoteReport.byPayment])

  const localSummary = useMemo(() => summarizeSalesReport(txns), [txns])
  const localProfit = useMemo(() => {
    if (!localReady) return { cogs: 0, grossProfit: 0, revenue: 0, transactions: 0 }
    const range = allTime
      ? { from: new Date(2000, 0, 1), to: new Date(2100, 0, 1) }
      : period
    return buildAnalyticsSummary(range, localSales)
  }, [allTime, period, localReady, localSales])

  const summary = useMemo(() => {
    if (digestEligible && digest) {
      const fromDigest = summaryFromReportDigest(digest)
      return {
        ...localSummary,
        txnCount: fromDigest.transactions,
        posCount: fromDigest.transactions,
        soCount: 0,
        total: fromDigest.revenue,
        // discount / items / voided from local when ready; else keep zeros from empty txns
        discount: localReady ? localSummary.discount : 0,
        itemCount: localReady ? localSummary.itemCount : 0,
        subtotal: localReady ? localSummary.subtotal : fromDigest.revenue,
        tax: localReady ? localSummary.tax : 0,
        voidedCount: localReady ? localSummary.voidedCount : 0,
      }
    }
    return localSummary
  }, [digestEligible, digest, localSummary, localReady])

  const profit = useMemo(() => {
    if (digestEligible && digest) {
      const fromDigest = summaryFromReportDigest(digest)
      return {
        cogs: fromDigest.cogs,
        grossProfit: fromDigest.grossProfit,
        revenue: fromDigest.revenue,
        transactions: fromDigest.transactions,
      }
    }
    return {
      cogs: localProfit.cogs,
      grossProfit: localProfit.grossProfit,
      revenue: localProfit.revenue,
      transactions: localProfit.transactions,
    }
  }, [digestEligible, digest, localProfit])

  const remoteTabPending =
    remoteBreakdown &&
    ((tab === "product" && remoteReport.products === null) ||
      (tab === "payment" && remoteReport.byPayment === null) ||
      ((tab === "category" || tab === "group") && remoteReport.byCategory === null))
  const tablesLoading = !localReady || remoteTabPending
  // KPI values come from the master digest or the local ledger, whichever lands first.
  const summaryLoading = !localReady && !(digestEligible && digest)
  const categoryLoading = !remote && localReady && categoryMap === null && (tab === "category" || tab === "group")

  const periodLabel = allTime
    ? tx("All time", "Semua waktu")
    : formatPeriodRangeLabel(period)

  async function onPrint() {
    toast.message(tx("Opening print dialog…", "Membuka dialog cetak…"))
    const result = await printPrintRootAfterPaint({ title: tx("Sales Report", "Laporan Penjualan") })
    if (!result.ok) toast.error(result.error)
  }

  async function onExport() {
    if (!localReady) {
      toast.message(tx("Still loading report data…", "Masih memuat data laporan…"))
      return
    }
    const stamp = businessDate(new Date())
    if (tab === "product") {
      await downloadCsv(
        `sales-by-product-${stamp}.csv`,
        ["SKU", "Name", "Qty", "Amount", "Txn Count"],
        products.map((r) => [r.sku, r.name, r.qty, r.amount, r.txnCount]),
        { title: tx("Sales by Product", "Penjualan per Produk") },
      )
    } else if (tab === "group") {
      await downloadCsv(
        `sales-by-group-${stamp}.csv`,
        ["Group", "Categories", "Qty", "Amount", "Txn Count"],
        byGroup.map((r) => [r.groupName, r.categoryCount, r.qty, r.amount, r.txnCount]),
        { title: tx("Sales by Group", "Penjualan per Grup") },
      )
    } else if (tab === "category") {
      await downloadCsv(
        `sales-by-category-${stamp}.csv`,
        ["Group", "Category", "Qty", "Amount", "Txn Count"],
        byCategory.map((r) => [r.groupName, r.categoryName, r.qty, r.amount, r.txnCount]),
        { title: tx("Sales by Category", "Penjualan per Kategori") },
      )
    } else if (tab === "cashier") {
      await downloadCsv(
        `sales-by-cashier-${stamp}.csv`,
        ["Cashier", "Txn Count", "Items", "Discount", "Total"],
        byCashier.map((r) => [r.cashier, r.txnCount, r.itemCount, r.discount, r.total]),
        { title: tx("Sales by Cashier", "Penjualan per Kasir") },
      )
    } else if (tab === "payment") {
      await downloadCsv(
        `sales-by-payment-${stamp}.csv`,
        ["Payment Method", "Txn Count", "Total"],
        byPayment.map((r) => [r.paymentMethod, r.txnCount, r.total]),
        { title: tx("Sales by Payment", "Penjualan per Pembayaran") },
      )
    } else {
      await downloadCsv(
        `sales-transactions-${stamp}.csv`,
        ["Date", "Type", "Number", "Customer", "Cashier", "Payment", "Status", "Items", "Subtotal", "Discount", "Tax", "Total"],
        txns.map((r) => [
          r.date,
          r.kind === "pos" ? "POS" : "SO",
          r.number,
          r.customer,
          r.cashier,
          r.paymentMethod,
          r.status,
          r.itemCount,
          r.subtotal,
          r.discount,
          r.tax,
          r.total,
        ]),
        { title: tx("Sales Transactions", "Transaksi Penjualan") },
      )
    }
    toast.success(tx("CSV exported", "CSV diekspor"))
  }

  if (remote && remoteReport.error) {
    return (
      <div className="flex flex-1 flex-col">
        <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
          <MasterOfflineState kind={remoteReport.error} onRetry={remoteReport.reload} testId="sales-report-offline" />
        </ShellMainContent>
      </div>
    )
  }

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-5 md:py-6">
          {remote && remoteReport.truncated ? (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
              {tx(
                "Showing the newest receipts only; per-product, category, cashier and payment totals still cover the whole period.",
                "Hanya nota terbaru yang ditampilkan; total per produk, kategori, kasir, dan pembayaran tetap mencakup seluruh periode.",
              )}
            </p>
          ) : null}
          {digest?.partial ? (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
              {tx(
                "This period has too many sales to total in one pass — figures may be lower than actual. Narrow the date range.",
                "Periode ini terlalu banyak nota untuk dijumlahkan sekaligus — angka bisa lebih kecil dari sebenarnya. Persempit rentang tanggal.",
              )}
            </p>
          ) : null}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                {tx("Sales Report", "Laporan Penjualan")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "POS and sales order performance for the selected period.",
                  "Kinerja POS dan pesanan penjualan per periode.",
                )}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => void onExport()}>
                <DownloadIcon />
                {tx("Export CSV", "Ekspor CSV")}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => void onPrint()}>
                <PrinterIcon />
                {tx("Print", "Cetak")}
              </Button>
            </div>
          </div>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{tx("Filters", "Filter")}</CardTitle>
              <CardDescription>{periodLabel}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="grid gap-1.5 sm:col-span-2">
                <Label>{tx("Period", "Periode")}</Label>
                <PeriodDateRangePicker
                  value={period}
                  onChange={(r) => {
                    setAllTime(false)
                    setPeriod(r)
                  }}
                  allowAllTime
                  isAllTime={allTime}
                  onClear={() => setAllTime(true)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label>{tx("Source", "Sumber")}</Label>
                <Select value={source} onValueChange={(v) => setSource(v as typeof source)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pos">{tx("POS only", "Hanya POS")}</SelectItem>
                    <SelectItem value="so">{tx("Sales orders only", "Hanya pesanan penjualan")}</SelectItem>
                    <SelectItem value="all">{tx("POS + Sales orders", "POS + Pesanan penjualan")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label>{tx("Cashier", "Kasir")}</Label>
                <SearchableSelect
                  value={cashier}
                  onValueChange={setCashier}
                  options={[{ value: "all", label: tx("All cashiers", "Semua kasir") }, ...cashiers.map((c) => ({ value: c, label: c }))]}
                />
              </div>
              <div className="grid gap-1.5">
                <Label>{tx("Payment", "Pembayaran")}</Label>
                <SearchableSelect
                  value={paymentMethod}
                  onValueChange={setPaymentMethod}
                  options={[{ value: "all", label: tx("All methods", "Semua metode") }, ...payments.map((p) => ({ value: p, label: p }))]}
                />
              </div>
              <div className="grid gap-1.5 sm:col-span-2 lg:col-span-5">
                <Label htmlFor="sr-search">{tx("Search", "Cari")}</Label>
                <Input
                  id="sr-search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={tx("Number, customer, cashier…", "Nomor, pelanggan, kasir…")}
                />
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <SummaryStat
              loading={summaryLoading}
              icon={<ShoppingCartIcon className="size-4" />}
              label={tx("Transactions", "Transaksi")}
              value={`${summary.txnCount}`}
              hint={`${summary.posCount} POS · ${summary.soCount} SO`}
            />
            <SummaryStat
              loading={summaryLoading}
              icon={<FileBarChartIcon className="size-4" />}
              label={tx("Omzet", "Omzet")}
              value={formatMoney(summary.total)}
              hint={`${fmtQty(summary.itemCount)} ${tx("items", "item")}`}
            />
            <SummaryStat
              loading={summaryLoading}
              icon={<BanknoteIcon className="size-4" />}
              label={tx("COGS (HPP)", "HPP (COGS)")}
              value={formatMoney(profit.cogs)}
              hint={
                localReady
                  ? tx("From line unit cost", "Dari HPP per baris")
                  : tx("Loading…", "Memuat…")
              }
            />
            <SummaryStat
              loading={summaryLoading}
              icon={<BanknoteIcon className="size-4" />}
              label={tx("Gross profit", "Laba kotor")}
              value={formatMoney(profit.grossProfit)}
              hint={tx("Omzet − HPP", "Omzet − HPP")}
            />
            <SummaryStat
              loading={tablesLoading}
              icon={<BanknoteIcon className="size-4" />}
              label={tx("Discount", "Diskon")}
              value={formatMoney(summary.discount)}
              hint={tx("Period discounts", "Diskon periode")}
            />
            <SummaryStat
              loading={tablesLoading}
              icon={<UsersIcon className="size-4" />}
              label={tx("Cashiers", "Kasir")}
              value={`${byCashier.length}`}
              hint={
                summary.voidedCount > 0
                  ? `${summary.voidedCount} ${tx("voided excluded", "void dikecualikan")}`
                  : tx("Completed only", "Hanya selesai")
              }
            />
          </div>

          <div data-print-root className="hidden print:block">
            <CompanyPrintHeader title={tx("Sales Report", "Laporan Penjualan")} subtitle={periodLabel} />
          </div>

          <Tabs value={tab} onValueChange={(v) => setTab(v as TabId)}>
            <TabsList className="flex h-auto flex-wrap">
              <TabsTrigger value="transactions">{tx("Transactions", "Transaksi")}</TabsTrigger>
              <TabsTrigger value="product">{tx("By product", "Per produk")}</TabsTrigger>
              <TabsTrigger value="group">{tx("By group", "Per grup")}</TabsTrigger>
              <TabsTrigger value="category">{tx("By category", "Per kategori")}</TabsTrigger>
              <TabsTrigger value="cashier">{tx("By cashier", "Per kasir")}</TabsTrigger>
              <TabsTrigger value="payment">{tx("By payment", "Per pembayaran")}</TabsTrigger>
            </TabsList>

            <TabsContent value="transactions" className="mt-3">
              <ReportTable empty={!tablesLoading && txns.length === 0} loading={tablesLoading} columns={8}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{tx("Date", "Tanggal")}</TableHead>
                    <TableHead>{tx("Type", "Jenis")}</TableHead>
                    <TableHead>{tx("Number", "Nomor")}</TableHead>
                    <TableHead>{tx("Customer", "Pelanggan")}</TableHead>
                    <TableHead>{tx("Cashier", "Kasir")}</TableHead>
                    <TableHead>{tx("Payment", "Bayar")}</TableHead>
                    <TableHead className="text-right">{tx("Items", "Item")}</TableHead>
                    <TableHead className="text-right">{tx("Total", "Total")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {txns.slice(0, txnLimit).map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="tabular-nums">{row.date}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{row.kind === "pos" ? "POS" : "SO"}</Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{row.number}</TableCell>
                      <TableCell>{row.customer}</TableCell>
                      <TableCell>{row.cashier}</TableCell>
                      <TableCell>{row.paymentMethod}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtQty(row.itemCount)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(row.total)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </ReportTable>
              {txns.length > txnLimit ? (
                <div className="mt-2 flex justify-center">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setTxnLimit((n) => n + REPORT_UI_STEP)}
                  >
                    {tx(
                      `Show more (${txnLimit} / ${txns.length})`,
                      `Tampilkan lagi (${txnLimit} / ${txns.length})`,
                    )}
                  </Button>
                </div>
              ) : null}
            </TabsContent>

            <TabsContent value="product" className="mt-3">
              <ReportTable empty={!tablesLoading && products.length === 0} loading={tablesLoading} columns={5}>
                <TableHeader>
                  <TableRow>
                    <TableHead>SKU</TableHead>
                    <TableHead>{tx("Name", "Nama")}</TableHead>
                    <TableHead className="text-right">{tx("Qty", "Qty")}</TableHead>
                    <TableHead className="text-right">{tx("Amount", "Nilai")}</TableHead>
                    <TableHead className="text-right">{tx("Txns", "Trx")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {products.slice(0, productLimit).map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="font-mono text-xs">{row.sku}</TableCell>
                      <TableCell>{row.name}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtQty(row.qty)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(row.amount)}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.txnCount}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </ReportTable>
              {products.length > productLimit ? (
                <div className="mt-2 flex justify-center">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setProductLimit((n) => n + REPORT_UI_STEP)}
                  >
                    {tx(
                      `Show more (${productLimit} / ${products.length})`,
                      `Tampilkan lagi (${productLimit} / ${products.length})`,
                    )}
                  </Button>
                </div>
              ) : null}
            </TabsContent>

            <TabsContent value="group" className="mt-3">
              <ReportTable empty={!tablesLoading && !categoryLoading && byGroup.length === 0} loading={tablesLoading || categoryLoading} columns={5}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{tx("Group", "Grup")}</TableHead>
                    <TableHead className="text-right">{tx("Categories", "Kategori")}</TableHead>
                    <TableHead className="text-right">{tx("Qty", "Qty")}</TableHead>
                    <TableHead className="text-right">{tx("Omzet", "Omzet")}</TableHead>
                    <TableHead className="text-right">{tx("Txns", "Trx")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {byGroup.slice(0, groupLimit).map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="font-medium">{row.groupName}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.categoryCount}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtQty(row.qty)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(row.amount)}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.txnCount}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </ReportTable>
              {byGroup.length > groupLimit ? (
                <div className="mt-2 flex justify-center">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setGroupLimit((n) => n + REPORT_UI_STEP)}
                  >
                    {tx(
                      `Show more (${groupLimit} / ${byGroup.length})`,
                      `Tampilkan lagi (${groupLimit} / ${byGroup.length})`,
                    )}
                  </Button>
                </div>
              ) : null}
            </TabsContent>

            <TabsContent value="category" className="mt-3">
              <ReportTable empty={!tablesLoading && !categoryLoading && byCategory.length === 0} loading={tablesLoading || categoryLoading} columns={5}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{tx("Group", "Grup")}</TableHead>
                    <TableHead>{tx("Category", "Kategori")}</TableHead>
                    <TableHead className="text-right">{tx("Qty", "Qty")}</TableHead>
                    <TableHead className="text-right">{tx("Omzet", "Omzet")}</TableHead>
                    <TableHead className="text-right">{tx("Txns", "Trx")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {byCategory.slice(0, categoryLimit).map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="text-muted-foreground">{row.groupName}</TableCell>
                      <TableCell className="font-medium">{row.categoryName}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtQty(row.qty)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(row.amount)}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.txnCount}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </ReportTable>
              {byCategory.length > categoryLimit ? (
                <div className="mt-2 flex justify-center">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setCategoryLimit((n) => n + REPORT_UI_STEP)}
                  >
                    {tx(
                      `Show more (${categoryLimit} / ${byCategory.length})`,
                      `Tampilkan lagi (${categoryLimit} / ${byCategory.length})`,
                    )}
                  </Button>
                </div>
              ) : null}
            </TabsContent>

            <TabsContent value="cashier" className="mt-3">
              <ReportTable empty={!tablesLoading && byCashier.length === 0} loading={tablesLoading} columns={5}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{tx("Cashier", "Kasir")}</TableHead>
                    <TableHead className="text-right">{tx("Txns", "Trx")}</TableHead>
                    <TableHead className="text-right">{tx("Items", "Item")}</TableHead>
                    <TableHead className="text-right">{tx("Discount", "Diskon")}</TableHead>
                    <TableHead className="text-right">{tx("Total", "Total")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {byCashier.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>{row.cashier}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.txnCount}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtQty(row.itemCount)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(row.discount)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(row.total)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </ReportTable>
            </TabsContent>

            <TabsContent value="payment" className="mt-3">
              <ReportTable empty={!tablesLoading && byPayment.length === 0} loading={tablesLoading && byPayment.length === 0} columns={3}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{tx("Payment method", "Metode bayar")}</TableHead>
                    <TableHead className="text-right">{tx("Txns", "Trx")}</TableHead>
                    <TableHead className="text-right">{tx("Total", "Total")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {byPayment.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>{row.paymentMethod}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.txnCount}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(row.total)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </ReportTable>
            </TabsContent>
          </Tabs>
        </div>
      </ShellMainContent>
    </div>
  )
}

function SummaryStat({
  icon,
  label,
  value,
  hint,
  loading = false,
}: {
  icon: ReactNode
  label: string
  value: string
  hint: string
  loading?: boolean
}) {
  return (
    <Card>
      <CardContent className="flex items-start gap-3 p-4">
        <div className="rounded-md bg-muted p-2 text-muted-foreground">{icon}</div>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{label}</p>
          {loading ? (
            <>
              <Skeleton className="my-1 h-5 w-24" />
              <Skeleton className="h-3 w-20" />
            </>
          ) : (
            <>
              <p className="truncate text-lg font-semibold tabular-nums tracking-tight">{value}</p>
              <p className="truncate text-xs text-muted-foreground">{hint}</p>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

function ReportTable({
  children,
  empty,
  loading = false,
  columns,
}: {
  children: ReactNode
  empty: boolean
  /** Ledger still loading: skeleton rows under the header instead of an empty table. */
  loading?: boolean
  columns: number
}) {
  const tx = useTx()
  return (
    <div
      className={cn("overflow-x-auto rounded-lg border", empty && "opacity-90")}
      aria-busy={loading || undefined}
    >
      <Table>
        {children}
        {loading ? (
          <TableBody>
            <TableRowsSkeleton columns={columns} rows={6} />
          </TableBody>
        ) : null}
      </Table>
      {empty ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">
          {tx("No rows for this filter.", "Tidak ada data untuk filter ini.")}
        </p>
      ) : null}
    </div>
  )
}
