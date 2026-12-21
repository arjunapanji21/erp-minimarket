"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  AlertTriangleIcon,
  DownloadIcon,
  HistoryIcon,
  RefreshCwIcon,
} from "lucide-react"
import { toast } from "sonner"
import { PeriodDateRangePicker } from "@/components/period-date-range-picker"
import { ShellMainContent } from "@/components/shell-main-content"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@starter/ui/card"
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
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@starter/ui/table"
import { formatMoney } from "@/lib/currency-settings"
import { useTx } from "@/lib/i18n"
import { formatPeriodRangeLabel, monthToDateRange, type PeriodRange } from "@/lib/period-range"
import { useMasterChangedTick } from "@/hooks/use-master-changed"
import { fetchMasterShiftLedger, fetchPosSalesPage, loadCachedStorePolicy } from "@/lib/pos-master-sync"
import { loadPosSales, type PosSaleRecord } from "@/lib/pos-sales-store"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { MasterOfflineState } from "@/components/master-offline-state"
import { describeReviewReasons } from "@/lib/review-reasons"
import {
  buildShiftLedgerRows,
  filterShiftLedgerRows,
  listShiftCashiers,
  summarizeShiftLedger,
} from "@/lib/shift-ledger"
import { downloadCsv } from "@/lib/valuation-store"
import { businessDate } from "@/lib/business-day"
import { cn } from "@/lib/utils"
import { ListRowsSkeleton, TableRowsSkeleton } from "@/components/loading-skeletons"
import { resolveLoadState, showsSkeleton } from "@/lib/load-state"
import { Skeleton } from "@starter/ui/skeleton"

function fmtDt(iso: string | null | undefined): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function signedMoney(n: number): string {
  const abs = formatMoney(Math.abs(n))
  if (n > 0) return `+${abs}`
  if (n < 0) return `−${abs}`
  return abs
}

function varianceTone(variance: number | null, tolerance: number | null): string {
  if (variance == null || variance === 0) return "text-muted-foreground"
  if (tolerance != null && Math.abs(variance) > tolerance) return "text-destructive font-semibold"
  if (variance < 0) return "text-amber-700 dark:text-amber-400"
  return "text-emerald-700 dark:text-emerald-400"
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
    const id = ric(task, { timeout: 1200 })
    return () => window.cancelIdleCallback?.(id)
  }
  const id = window.setTimeout(task, 0)
  return () => window.clearTimeout(id)
}

const SHIFT_SALES_LIMIT = 50

export function ShiftHistoryPage() {
  const tx = useTx()
  const [period, setPeriod] = useState<PeriodRange>(() => monthToDateRange())
  const [allTime, setAllTime] = useState(false)
  const [cashier, setCashier] = useState("all")
  const [status, setStatus] = useState<"all" | "open" | "closed">("all")
  const [varianceOnly, setVarianceOnly] = useState(false)
  const [search, setSearch] = useState("")
  const [masterClosed, setMasterClosed] = useState<Parameters<typeof buildShiftLedgerRows>[0]["masterClosed"]>(null)
  const [masterOpen, setMasterOpen] = useState<Parameters<typeof buildShiftLedgerRows>[0]["masterOpen"]>(null)
  const [masterState, setMasterState] = useState<"loading" | "ok" | "offline">("loading")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const [selectedSales, setSelectedSales] = useState<PosSaleRecord[]>([])
  const [selectedSalesLoading, setSelectedSalesLoading] = useState(false)

  // Klien jarak jauh: riwayat shift hanya dari master (tanpa catatan lokal / nota lokal).
  const remote = isLanSlaveDevice()

  const tolerance = useMemo(() => loadCachedStorePolicy().cashVarianceTolerance, [tick])

  const refreshMaster = useCallback(async () => {
    setMasterState("loading")
    const data = await fetchMasterShiftLedger(300)
    if (!data) {
      setMasterClosed(null)
      setMasterOpen(null)
      setMasterState("offline")
      return
    }
    setMasterClosed(data.closed)
    setMasterOpen(data.open)
    setMasterState("ok")
    setTick((n) => n + 1)
  }, [])

  const masterChangedTick = useMasterChangedTick()
  useEffect(() => {
    void refreshMaster()
  }, [refreshMaster, masterChangedTick])

  const allRows = useMemo(
    () => buildShiftLedgerRows({ masterClosed, masterOpen, masterOnly: remote }),
    [masterClosed, masterOpen, tick, remote],
  )

  const cashiers = useMemo(() => listShiftCashiers(allRows), [allRows])

  const filtered = useMemo(
    () =>
      filterShiftLedgerRows(allRows, {
        period: allTime ? null : period,
        cashier,
        status,
        varianceOnly,
        search,
      }),
    [allRows, allTime, period, cashier, status, varianceOnly, search],
  )

  const summary = useMemo(() => summarizeShiftLedger(filtered), [filtered])
  // First master fetch still running and nothing cached: skeleton, not "no shifts".
  const firstLoad = showsSkeleton(
    resolveLoadState({ loading: masterState === "loading", count: allRows.length }),
  )

  const selected = useMemo(
    () => (selectedId ? filtered.find((r) => r.id === selectedId) ?? allRows.find((r) => r.id === selectedId) ?? null : null),
    [selectedId, filtered, allRows],
  )

  // Sales for selected shift: prefer API by shiftId; fallback local parse-cache on idle.
  useEffect(() => {
    if (!selectedId) {
      setSelectedSales([])
      setSelectedSalesLoading(false)
      return
    }
    let cancelled = false
    let cancelIdle: (() => void) | undefined
    setSelectedSales([])
    setSelectedSalesLoading(true)

    const applyLocal = () => {
      if (cancelled) return
      const rows = loadPosSales()
        .filter((s) => s.shiftId === selectedId)
        .sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)))
      setSelectedSales(rows)
      setSelectedSalesLoading(false)
    }

    void fetchPosSalesPage({ shiftId: selectedId, limit: SHIFT_SALES_LIMIT, offset: 0 }).then((page) => {
      if (cancelled) return
      if (page && page.rows.length > 0) {
        const rows = [...page.rows].sort((a, b) =>
          String(b.completedAt).localeCompare(String(a.completedAt)),
        )
        setSelectedSales(rows)
        setSelectedSalesLoading(false)
        return
      }
      if (remote) {
        // Tanpa nota lokal: shift ini belum punya nota di master (atau master tidak terjangkau).
        setSelectedSales([])
        setSelectedSalesLoading(false)
        return
      }
      // API unavailable / empty: filter cached local ledger off the critical path.
      cancelIdle = scheduleIdle(applyLocal)
    })

    return () => {
      cancelled = true
      cancelIdle?.()
    }
  }, [selectedId, remote])

  const periodLabel = allTime
    ? tx("All time", "Semua waktu")
    : formatPeriodRangeLabel(period)

  async function onExport() {
    const stamp = businessDate(new Date())
    await downloadCsv(
      `shift-history-${stamp}.csv`,
      [
        "Status",
        "Shift ID",
        "Register",
        "Kasir",
        "Dibuka",
        "Ditutup",
        "Modal",
        "Penjualan tunai",
        "Retur tunai",
        "Kas masuk",
        "Kas keluar",
        "Ekspektasi",
        "Hitungan",
        "Selisih",
        "Ditutup oleh",
        "Force close",
      ],
      filtered.map((r) => [
        r.status,
        r.id,
        r.registerCode,
        r.cashierName,
        r.openedAt,
        r.closedAt ?? "",
        r.openingCash,
        r.cashSales,
        r.cashRefunds,
        r.cashIn,
        r.cashOut,
        r.expectedCash ?? "",
        r.countedCash ?? "",
        r.variance ?? "",
        r.closedBy ?? "",
        r.forceClose ? "ya" : "",
      ]),
      { title: tx("Shift History", "Riwayat Shift") },
    )
    toast.success(tx("CSV exported", "CSV diekspor"))
  }

  if (remote && masterState === "offline") {
    return (
      <div className="flex flex-1 flex-col">
        <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
          <MasterOfflineState kind="offline" onRetry={() => void refreshMaster()} testId="shift-history-offline" />
        </ShellMainContent>
      </div>
    )
  }

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-5 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
                <HistoryIcon className="size-5" />
                {tx("Shift History", "Riwayat Shift")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "Cashier shift ledger for owners — opening float, cash sales, count, and variance. Master sync covers all registers.",
                  "Ledger shift kasir untuk owner — modal, penjualan tunai, hitungan laci, dan selisih. Sinkron master mencakup semua register.",
                )}
                {masterState === "offline"
                  ? ` ${tx("Master offline — showing this device only.", "Master offline — menampilkan perangkat ini saja.")}`
                  : masterState === "ok"
                    ? ` ${tx("Synced from master.", "Disinkronkan dari master.")}`
                    : ""}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => void refreshMaster()}>
                <RefreshCwIcon className={cn("size-4", masterState === "loading" && "animate-spin")} />
                {tx("Refresh", "Muat ulang")}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => void onExport()} disabled={filtered.length === 0}>
                <DownloadIcon className="size-4" />
                {tx("Export CSV", "Ekspor CSV")}
              </Button>
            </div>
          </div>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{tx("Filters", "Filter")}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="grid gap-1.5 sm:col-span-2">
                <Label>{tx("Period", "Periode")}</Label>
                <PeriodDateRangePicker
                  value={period}
                  onChange={(next) => {
                    setPeriod(next)
                    setAllTime(false)
                  }}
                  allowAllTime
                  isAllTime={allTime}
                  onClear={() => setAllTime(true)}
                />
                <p className="text-xs text-muted-foreground">{periodLabel}</p>
              </div>
              <div className="grid gap-1.5">
                <Label>{tx("Cashier", "Kasir")}</Label>
                <SearchableSelect
                  value={cashier}
                  onValueChange={setCashier}
                  options={[{ value: "all", label: tx("All cashiers", "Semua kasir") }, ...cashiers.map((c) => ({ value: c.value, label: c.label }))]}
                />
              </div>
              <div className="grid gap-1.5">
                <Label>{tx("Status", "Status")}</Label>
                <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{tx("All", "Semua")}</SelectItem>
                    <SelectItem value="open">{tx("Open", "Aktif")}</SelectItem>
                    <SelectItem value="closed">{tx("Closed", "Tertutup")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5 sm:col-span-2">
                <Label>{tx("Search", "Cari")}</Label>
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={tx("Shift id, register, cashier…", "ID shift, register, kasir…")}
                />
              </div>
              <div className="flex items-end">
                <Button
                  type="button"
                  variant={varianceOnly ? "default" : "outline"}
                  className="w-full"
                  onClick={() => setVarianceOnly((v) => !v)}
                >
                  <AlertTriangleIcon className="size-4" />
                  {tx("Variance only", "Hanya yang berselisih")}
                </Button>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: tx("Shifts", "Shift"), value: String(summary.total) },
              { label: tx("Open now", "Sedang aktif"), value: String(summary.open) },
              { label: tx("With variance", "Berselisih"), value: String(summary.withVariance) },
              { label: tx("|Variance| total", "Total |selisih|"), value: formatMoney(summary.absVariance) },
            ].map((card) => (
              <Card key={card.label} size="sm">
                <CardHeader className="pb-1">
                  <CardTitle className="text-xs font-medium text-muted-foreground">{card.label}</CardTitle>
                </CardHeader>
                <CardContent>
                  {firstLoad ? (
                    <Skeleton className="h-8 w-20" />
                  ) : (
                    <p className="text-2xl font-semibold tabular-nums">{card.value}</p>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>

          {tolerance != null ? (
            <p className="text-xs text-muted-foreground">
              {tx("Store cash variance tolerance", "Toleransi selisih kas toko")}: {formatMoney(tolerance)}
              {" · "}
              {tx("Short", "Kurang")} {signedMoney(summary.shortVariance)}
              {" · "}
              {tx("Over", "Lebih")} {signedMoney(summary.overVariance)}
            </p>
          ) : null}

          <Card>
            <CardContent className="px-0 pt-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="ps-4">{tx("Status", "Status")}</TableHead>
                    <TableHead>{tx("Cashier", "Kasir")}</TableHead>
                    <TableHead>{tx("Opened", "Dibuka")}</TableHead>
                    <TableHead>{tx("Closed", "Ditutup")}</TableHead>
                    <TableHead className="text-right">{tx("Expenses", "Pengeluaran")}</TableHead>
                    <TableHead className="text-right">{tx("Expected", "Ekspektasi")}</TableHead>
                    <TableHead className="text-right">{tx("Counted", "Hitungan")}</TableHead>
                    <TableHead className="pe-4 text-right">{tx("Variance", "Selisih")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.length === 0 && firstLoad ? (
                    <TableRowsSkeleton columns={8} />
                  ) : filtered.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="py-10 text-center text-sm text-muted-foreground">
                        {tx("No shifts match these filters.", "Tidak ada shift yang cocok dengan filter.")}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filtered.map((row) => (
                      <TableRow
                        key={row.id}
                        className="cursor-pointer"
                        onClick={() => setSelectedId(row.id)}
                        data-state={selectedId === row.id ? "selected" : undefined}
                      >
                        <TableCell className="ps-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant={row.status === "open" ? "default" : row.status === "needs-count" ? "destructive" : "secondary"}>
                              {row.status === "open" ? tx("Open", "Aktif") : row.status === "needs-count" ? tx("Needs count", "Perlu hitung") : tx("Closed", "Tutup")}
                            </Badge>
                            {row.forceClose ? <Badge variant="outline">{tx("Force", "Paksa")}</Badge> : null}
                            {row.registerCode ? (
                              <span className="font-mono text-[10px] text-muted-foreground">{row.registerCode}</span>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell>
                          <p className="font-medium">{row.cashierName}</p>
                          <p className="font-mono text-xs text-muted-foreground">{row.cashierUsername || row.id.slice(0, 8)}</p>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">{fmtDt(row.openedAt)}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">{fmtDt(row.closedAt)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatMoney(row.cashOut)}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {row.expectedCash != null ? formatMoney(row.expectedCash) : "—"}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {row.countedCash != null ? formatMoney(row.countedCash) : "—"}
                        </TableCell>
                        <TableCell className={cn("pe-4 text-right tabular-nums", varianceTone(row.variance, tolerance))}>
                          {row.variance != null ? signedMoney(row.variance) : "—"}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      </ShellMainContent>

      <ResponsiveDialog open={Boolean(selected)} onOpenChange={(open) => { if (!open) setSelectedId(null) }}>
        <ResponsiveDialogContent size="lg">
          {selected ? (
            <>
              <ResponsiveDialogHeader>
                <ResponsiveDialogTitle>{tx("Shift detail", "Detail shift")}</ResponsiveDialogTitle>
                <ResponsiveDialogDescription className="font-mono text-xs">{selected.id}</ResponsiveDialogDescription>
              </ResponsiveDialogHeader>
              <ResponsiveDialogBody className="grid content-start gap-4 pb-6">
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant={selected.status === "open" ? "default" : "secondary"}>
                    {selected.status === "open" ? tx("Open", "Aktif") : selected.status === "needs-count" ? tx("Needs count", "Perlu hitung") : tx("Closed", "Tutup")}
                  </Badge>
                  {selected.forceClose ? <Badge variant="destructive">{tx("Force closed", "Ditutup paksa")}</Badge> : null}
                  {selected.variance != null &&
                  tolerance != null &&
                  Math.abs(selected.variance) > tolerance ? (
                    <Badge variant="destructive">{tx("Above tolerance", "Di atas toleransi")}</Badge>
                  ) : null}
                </div>

                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                  <Detail label={tx("Cashier", "Kasir")} value={selected.cashierName} />
                  <Detail label={tx("Username", "Username")} value={selected.cashierUsername || "—"} />
                  <Detail label={tx("Register", "Register")} value={selected.registerCode || "—"} />
                  <Detail label={tx("Source", "Sumber")} value={selected.source} />
                  <Detail label={tx("Opened", "Dibuka")} value={fmtDt(selected.openedAt)} />
                  <Detail label={tx("Closed", "Ditutup")} value={fmtDt(selected.closedAt)} />
                  <Detail label={tx("Closed by", "Ditutup oleh")} value={selected.closedBy || "—"} />
                  <Detail label={tx("Transactions", "Transaksi")} value={String(selected.transactionCount)} />
                </dl>

                <div className="rounded-lg border p-3">
                  <p className="mb-2 text-xs font-medium text-muted-foreground">{tx("Cash drawer", "Laci kas")}</p>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm tabular-nums">
                    <Detail label={tx("Opening float", "Modal awal")} value={formatMoney(selected.openingCash)} />
                    <Detail label={tx("Cash sales", "Penjualan tunai")} value={formatMoney(selected.cashSales)} />
                    <Detail label={tx("Cash refunds", "Retur tunai")} value={formatMoney(selected.cashRefunds)} />
                    <Detail label={tx("Cash in", "Kas masuk")} value={formatMoney(selected.cashIn)} />
                    <Detail label={tx("Cash out", "Kas keluar")} value={formatMoney(selected.cashOut)} />
                    {(selected.cashOutTransfers ?? []).map((t) => (
                      <Detail
                        key={t.label}
                        label={`↳ ${tx("Transfer to", "Transfer ke")} ${t.label}`}
                        value={formatMoney(t.amount)}
                      />
                    ))}
                    <Detail
                      label={tx("Expected", "Ekspektasi")}
                      value={selected.expectedCash != null ? formatMoney(selected.expectedCash) : "—"}
                    />
                    <Detail
                      label={tx("Counted", "Hitungan")}
                      value={selected.countedCash != null ? formatMoney(selected.countedCash) : "—"}
                    />
                    <div className="col-span-2 flex items-center justify-between border-t pt-2">
                      <dt className="text-muted-foreground">{tx("Variance", "Selisih")}</dt>
                      <dd className={cn("font-semibold", varianceTone(selected.variance, tolerance))}>
                        {selected.variance != null ? signedMoney(selected.variance) : "—"}
                      </dd>
                    </div>
                  </dl>
                  {selected.variance != null && selected.variance !== 0 ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      {selected.variance < 0
                        ? tx(
                            "Cash short — drawer has less than expected.",
                            "Kas kurang — isi laci di bawah ekspektasi.",
                          )
                        : tx(
                            "Cash over — drawer has more than expected.",
                            "Kas lebih — isi laci di atas ekspektasi.",
                          )}
                      {tolerance != null
                        ? ` ${tx("Tolerance", "Toleransi")}: ${formatMoney(tolerance)}.`
                        : ""}
                    </p>
                  ) : null}
                </div>

                <div>
                  <p className="mb-2 text-sm font-medium">
                    {tx("Sales on this shift", "Penjualan pada shift ini")}
                    {selectedSalesLoading ? "" : ` (${selectedSales.length})`}
                  </p>
                  {selectedSalesLoading ? (
                    <ListRowsSkeleton rows={3} className="rounded-lg border px-3 py-2" />
                  ) : selectedSales.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {tx(
                        "No local sales ledger rows for this shift (may exist only on master).",
                        "Tidak ada baris penjualan lokal untuk shift ini (mungkin hanya di master).",
                      )}
                    </p>
                  ) : (
                    <div className="max-h-64 overflow-auto rounded-lg border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="ps-3">{tx("Sale", "Nota")}</TableHead>
                            <TableHead>{tx("Pay", "Bayar")}</TableHead>
                            <TableHead className="pe-3 text-right">{tx("Total", "Total")}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {selectedSales.slice(0, SHIFT_SALES_LIMIT).map((sale) => (
                            <TableRow key={sale.id}>
                              <TableCell className="ps-3">
                                <p className="font-mono text-xs">{sale.saleNo}</p>
                                <p className="text-[10px] text-muted-foreground">{fmtDt(sale.completedAt)}</p>
                                {sale.reviewReasons?.length ? (
                                  <ul className="mt-0.5 space-y-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                                    {describeReviewReasons(sale.reviewReasons, sale.lines).map((text) => (
                                      <li key={text}>{tx("Review", "Tinjau")}: {text}</li>
                                    ))}
                                  </ul>
                                ) : null}
                              </TableCell>
                              <TableCell className="text-xs">{sale.paymentMethod}</TableCell>
                              <TableCell className="pe-3 text-right tabular-nums text-sm">
                                {formatMoney(sale.total)}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                      {selectedSales.length > SHIFT_SALES_LIMIT ? (
                        <p className="border-t px-3 py-2 text-xs text-muted-foreground">
                          {tx(
                            `Showing ${SHIFT_SALES_LIMIT} of ${selectedSales.length} sales — use Sales Reports for the full list.`,
                            `Menampilkan ${SHIFT_SALES_LIMIT} dari ${selectedSales.length} nota — pakai Laporan Penjualan untuk daftar penuh.`,
                          )}
                        </p>
                      ) : null}
                    </div>
                  )}
                </div>
              </ResponsiveDialogBody>
            </>
          ) : null}
        </ResponsiveDialogContent>
      </ResponsiveDialog>
    </div>
  )
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="truncate text-right font-medium">{value}</dd>
    </>
  )
}
