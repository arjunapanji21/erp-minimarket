"use client"

import { useEffect, useMemo, useState } from "react"
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"
import {
  ChartBarIcon,
  TrendingDownIcon,
  TrendingUpIcon,
} from "lucide-react"
import { KpiCardsSkeleton } from "@/components/loading-skeletons"
import { ChartAreaInteractive } from "@/components/chart-area-interactive"
import {
  createResourceColumnHelper,
  ResourceColumnHeader,
  ResourceDataTable,
  resourceBaseColumns,
} from "@/components/resource-data-table"
import { ShellMainContent } from "@/components/shell-main-content"
import { Badge } from "@starter/ui/badge"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@starter/ui/card"
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@starter/ui/chart"
import { PeriodDateRangePicker } from "@/components/period-date-range-picker"
import {
  buildAnalyticsSummary,
  buildDailySeries,
  buildPaymentChannels,
  buildRetailFunnel,
  dailySeriesFromReportDigest,
  paymentChannelsFromReportDigest,
  retailFunnelFromSummary,
  summaryFromReportDigest,
  type ChannelRow,
} from "@/lib/analytics-metrics"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { useMasterData } from "@/hooks/use-master-data"
import { fetchSalesDigestFromMaster } from "@/lib/master-reports"
import { MasterOfflineState } from "@/components/master-offline-state"
import { useMasterChangedTick } from "@/hooks/use-master-changed"
import { useTx } from "@/lib/i18n"
import { monthToDateRange, toDateKey, type PeriodRange } from "@/lib/period-range"
import {
  fetchSalesReportDigest,
  type SalesReportDigest,
} from "@/lib/pos-master-sync"
import {
  loadPosSales,
  POS_SALES_UPDATED_EVENT,
  type PosSaleRecord,
} from "@/lib/pos-sales-store"

const funnelConfig = {
  value: {
    label: "Jumlah",
    color: "var(--primary)",
  },
} satisfies ChartConfig

const channelColumnHelper = createResourceColumnHelper<ChannelRow>()
const EMPTY_SALES: PosSaleRecord[] = []

function formatNumber(value: number) {
  return new Intl.NumberFormat("id-ID").format(Math.round(value))
}

function formatMoney(value: number) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(value)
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

export function AnalyticsPage() {
  const tx = useTx()
  const [range, setRange] = useState<PeriodRange>(() => monthToDateRange())
  const [channelQuery, setChannelQuery] = useState("")
  const [digestState, setDigest] = useState<SalesReportDigest | null>(null)
  const [localSalesState, setLocalSales] = useState<PosSaleRecord[]>([])
  const [localSalesReadyState, setLocalSalesReady] = useState(false)

  // Klien jarak jauh: angka hanya dari digest master (tanpa hitung ulang dari nota lokal).
  const remote = isLanSlaveDevice()
  const fromKey = toDateKey(range.from)
  const toKey = toDateKey(range.to)
  const remoteDigest = useMasterData(
    () => (remote ? fetchSalesDigestFromMaster({ from: fromKey, to: toKey }) : Promise.resolve(null)),
    [remote, fromKey, toKey],
  )
  const digest = remote ? remoteDigest.data : digestState
  const localSales = remote ? EMPTY_SALES : localSalesState
  const localSalesReady = remote ? true : localSalesReadyState

  const masterChangedTick = useMasterChangedTick()
  useEffect(() => {
    if (remote) return
    let cancelled = false
    void fetchSalesReportDigest({
      from: toDateKey(range.from),
      to: toDateKey(range.to),
    }).then((row) => {
      if (!cancelled) setDigest(row)
    })
    return () => {
      cancelled = true
    }
  }, [range, masterChangedTick, remote])

  // Funnel / COGS / offline fallback: load POS sales after mount on idle — never block first paint.
  useEffect(() => {
    if (remote) return
    let cancelled = false
    let cancelIdle: (() => void) | undefined

    const applyLocal = () => {
      if (cancelled) return
      setLocalSales(loadPosSales())
      setLocalSalesReady(true)
    }

    const schedule = () => {
      cancelIdle?.()
      setLocalSalesReady(false)
      cancelIdle = scheduleIdle(applyLocal)
    }

    schedule()
    window.addEventListener(POS_SALES_UPDATED_EVENT, schedule)
    return () => {
      cancelled = true
      cancelIdle?.()
      window.removeEventListener(POS_SALES_UPDATED_EVENT, schedule)
    }
  }, [remote])

  const localSummary = useMemo(
    () => buildAnalyticsSummary(range, localSales),
    [range, localSales],
  )

  const summary = useMemo(() => {
    if (digest) {
      const fromDigest = summaryFromReportDigest(digest)
      // Digest Nest = SoT; lokal hanya fallback untuk server lama tanpa field baru.
      return {
        ...fromDigest,
        itemsSold: fromDigest.itemsSold || (localSalesReady ? localSummary.itemsSold : 0),
        memberTx: fromDigest.memberTx || (localSalesReady ? localSummary.memberTx : 0),
      }
    }
    return localSummary
  }, [digest, localSalesReady, localSummary])

  // Neither the master digest nor the local ledger has landed yet: skeleton, not "Belum ada penjualan".
  const kpiLoading = remote ? remoteDigest.status === "loading" && !digest : !digest && !localSalesReady

  const funnel = useMemo(
    () => (remote ? retailFunnelFromSummary(summary) : buildRetailFunnel(range, localSales)),
    [remote, summary, range, localSales],
  )
  const channelRows = useMemo(
    () =>
      digest
        ? paymentChannelsFromReportDigest(digest)
        : buildPaymentChannels(range, localSales),
    [digest, range, localSales],
  )
  const series = useMemo(
    () =>
      digest
        ? dailySeriesFromReportDigest(range, digest)
        : buildDailySeries(range, localSales),
    [digest, range, localSales],
  )

  const channels = useMemo(() => {
    const q = channelQuery.trim().toLowerCase()
    return channelRows.filter(
      (row) => !q || row.channel.toLowerCase().includes(q),
    )
  }, [channelRows, channelQuery])

  const channelColumns = useMemo(
    () =>
      channelColumnHelper.columns([
        ...resourceBaseColumns<ChannelRow>(),
        channelColumnHelper.accessor("channel", {
          header: ({ column }) => (
            <ResourceColumnHeader
              column={column}
              title={tx("Payment method", "Metode bayar")}
            />
          ),
          cell: ({ row }) => (
            <span className="font-medium">{row.original.channel}</span>
          ),
          enableHiding: false,
        }),
        channelColumnHelper.accessor("sessions", {
          header: ({ column }) => (
            <ResourceColumnHeader
              column={column}
              title={tx("Transactions", "Transaksi")}
              align="right"
            />
          ),
          cell: ({ row }) => (
            <div className="text-right tabular-nums">
              {formatNumber(row.original.sessions)}
            </div>
          ),
        }),
        channelColumnHelper.accessor("conversion", {
          header: ({ column }) => (
            <ResourceColumnHeader
              column={column}
              title={tx("Share", "Porsi")}
              align="right"
            />
          ),
          cell: ({ row }) => (
            <div className="text-right tabular-nums">
              {row.original.conversion.toFixed(1)}%
            </div>
          ),
        }),
        channelColumnHelper.accessor("trend", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Tren" align="right" />
          ),
          cell: ({ row }) => (
            <div className="flex justify-end">
              <Badge variant="outline" className="px-1.5 text-muted-foreground">
                {row.original.trend >= 0 ? (
                  <TrendingUpIcon className="text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <TrendingDownIcon className="text-rose-600 dark:text-rose-400" />
                )}
                {row.original.trend > 0 ? "+" : ""}
                {row.original.trend.toFixed(1)}%
              </Badge>
            </div>
          ),
        }),
      ]),
    [tx],
  )

  if (remote && remoteDigest.status !== "ready" && remoteDigest.status !== "loading") {
    return (
      <div className="flex flex-1 flex-col">
        <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
          <MasterOfflineState kind={remoteDigest.status} onRetry={remoteDigest.reload} testId="analytics-offline" />
        </ShellMainContent>
      </div>
    )
  }

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                {tx("Analytics", "Analitik")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "Live metrics from POS sales on this device / master database.",
                  "Metrik langsung dari penjualan POS di perangkat / database master.",
                )}
              </p>
            </div>
            <PeriodDateRangePicker value={range} onChange={setRange} />
          </div>

          {kpiLoading ? (
            <KpiCardsSkeleton
              count={4}
              className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @5xl/main:grid-cols-4"
            />
          ) : (
          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @5xl/main:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>{tx("Transactions", "Transaksi")}</CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatNumber(summary.transactions)}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="secondary">
                  {summary.transactions === 0
                    ? tx("No sales yet", "Belum ada penjualan")
                    : tx("Completed POS sales", "Penjualan POS selesai")}
                </Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>{tx("Revenue", "Omzet")}</CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(summary.revenue)}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge>{tx("Net sales (after returns)", "Penjualan bersih (setelah retur)")}</Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>{tx("Gross profit", "Laba kotor")}</CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(summary.grossProfit)}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="outline">
                  {tx(
                    `COGS ${formatMoney(summary.cogs)}`,
                    `HPP ${formatMoney(summary.cogs)}`,
                  )}
                </Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>{tx("Items sold", "Item terjual")}</CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatNumber(summary.itemsSold)}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="secondary">
                  {tx(
                    `Avg ticket ${formatMoney(summary.avgTicket)}`,
                    `Rata-rata nota ${formatMoney(summary.avgTicket)}`,
                  )}
                </Badge>
              </CardContent>
            </Card>
          </div>
          )}

          <div className="grid gap-4 md:gap-6 @5xl/main:grid-cols-[1.4fr_1fr]">
            <ChartAreaInteractive timeRange={range} data={series} loading={kpiLoading} />

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ChartBarIcon className="size-4" />
                  {tx("Retail funnel", "Funnel ritel")}
                </CardTitle>
                <CardDescription>
                  {tx(
                    "Transactions → member sales → items → revenue (thousands).",
                    "Transaksi → penjualan member → item → omzet (ribuan).",
                  )}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ChartContainer
                  config={funnelConfig}
                  className="aspect-auto h-64 w-full"
                >
                  <BarChart data={funnel} layout="vertical" margin={{ left: 8 }}>
                    <CartesianGrid horizontal={false} />
                    <XAxis type="number" hide />
                    <YAxis
                      dataKey="stage"
                      type="category"
                      tickLine={false}
                      axisLine={false}
                      width={100}
                    />
                    <ChartTooltip
                      cursor={false}
                      content={<ChartTooltipContent hideLabel />}
                    />
                    <Bar dataKey="value" fill="var(--color-value)" radius={6} />
                  </BarChart>
                </ChartContainer>
              </CardContent>
            </Card>
          </div>

          <div className="flex flex-col gap-3">
            <div>
              <h3 className="text-base font-medium">
                {tx("Payment methods", "Metode pembayaran")}
              </h3>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "Transaction count and share by tender type.",
                  "Jumlah transaksi dan porsi per jenis pembayaran.",
                )}
              </p>
            </div>
            <ResourceDataTable
              data={channels}
              columns={channelColumns}
              searchValue={channelQuery}
              onSearchChange={setChannelQuery}
              searchPlaceholder={tx("Search method", "Cari metode")}
              batchEntityName="metode"
            />
          </div>
        </div>
      </ShellMainContent>
    </div>
  )
}
