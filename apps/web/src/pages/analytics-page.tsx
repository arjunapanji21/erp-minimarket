"use client"

import { useEffect, useMemo, useState } from "react"
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"
import {
  ChartBarIcon,
  TrendingDownIcon,
  TrendingUpIcon,
} from "lucide-react"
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
  type ChannelRow,
} from "@/lib/analytics-metrics"
import { useTx } from "@/lib/i18n"
import { monthToDateRange, type PeriodRange } from "@/lib/period-range"
import { POS_SALES_UPDATED_EVENT } from "@/lib/pos-sales-store"

const funnelConfig = {
  value: {
    label: "Count",
    color: "var(--primary)",
  },
} satisfies ChartConfig

const channelColumnHelper = createResourceColumnHelper<ChannelRow>()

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

export function AnalyticsPage() {
  const tx = useTx()
  const [range, setRange] = useState<PeriodRange>(() => monthToDateRange())
  const [channelQuery, setChannelQuery] = useState("")
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const sync = () => setTick((n) => n + 1)
    window.addEventListener(POS_SALES_UPDATED_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(POS_SALES_UPDATED_EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [])

  const summary = useMemo(() => buildAnalyticsSummary(range), [range, tick])
  const funnel = useMemo(() => buildRetailFunnel(range), [range, tick])
  const channelRows = useMemo(() => buildPaymentChannels(range), [range, tick])
  const series = useMemo(() => buildDailySeries(range), [range, tick])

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
            <ResourceColumnHeader column={column} title="Trend" align="right" />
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
                <CardDescription>{tx("Avg. ticket", "Rata-rata nota")}</CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(summary.avgTicket)}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="outline">{tx("Per transaction", "Per transaksi")}</Badge>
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
                  {tx("Line quantities", "Jumlah baris qty")}
                </Badge>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 md:gap-6 @5xl/main:grid-cols-[1.4fr_1fr]">
            <ChartAreaInteractive timeRange={range} data={series} />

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
              batchEntityName="method"
            />
          </div>
        </div>
      </ShellMainContent>
    </div>
  )
}
