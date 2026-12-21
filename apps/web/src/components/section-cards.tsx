"use client"

import type { ReactNode } from "react"
import { Link } from "react-router-dom"
import { Button } from "@starter/ui/button"
import { Badge } from "@starter/ui/badge"
import { Skeleton } from "@starter/ui/skeleton"
import {
  Card,
  CardAction,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@starter/ui/card"
import type { AnalyticsSummary } from "@/lib/analytics-metrics"
import type { LiquiditySummary } from "@/lib/cash-bank-store"
import type { MasterErrorKind } from "@/lib/master-read"
import {
  formatPeriodRangeLabel,
  monthToDateRange,
  type PeriodRange,
} from "@/lib/period-range"
import type {
  DashboardStockAttention,
  DashboardSummaryDeltas,
} from "@/hooks/use-dashboard-overview"
import { ValueSkeleton } from "@/components/loading-skeletons"
import { useLanguage, useTx } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { MinusIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react"

function formatMoney(value: number) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(value)
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("id-ID").format(Math.round(value))
}

function TrendBadge({ change }: { change: number }) {
  const formatted = `${change > 0 ? "+" : ""}${change}%`
  const Icon =
    change > 0 ? TrendingUpIcon : change < 0 ? TrendingDownIcon : MinusIcon

  return (
    <Badge
      variant="outline"
      className={cn(
        "border-border",
        change > 0 && "text-emerald-600 dark:text-emerald-400",
        change < 0 && "text-rose-600 dark:text-rose-400",
        change === 0 && "text-muted-foreground",
      )}
    >
      <Icon />
      {formatted}
    </Badge>
  )
}

type SectionCardsProps = {
  range?: PeriodRange
  summary: AnalyticsSummary
  stock: DashboardStockAttention
  salesReady?: boolean
  deltas?: DashboardSummaryDeltas
  liquidity?: LiquiditySummary | null
  liquidityReady?: boolean
  showLiquidity?: boolean
  /** Retry the stock counters after a master connection error. */
  onRetryStock?: () => void
  /** Remote clients: cards whose data the master could not provide (no local copy is shown). */
  salesOffline?: MasterErrorKind | null
  liquidityOffline?: MasterErrorKind | null
  onRetryOffline?: () => void
}

export function SectionCards({
  range = monthToDateRange(),
  summary,
  stock,
  salesReady = true,
  deltas = { revenue: 0, grossProfit: 0, transactions: 0 },
  liquidity = null,
  liquidityReady = false,
  showLiquidity = false,
  onRetryStock,
  salesOffline = null,
  liquidityOffline = null,
  onRetryOffline,
}: SectionCardsProps) {
  const tx = useTx()
  const { lang } = useLanguage()
  const locale = lang === "id" ? "id-ID" : "en-US"
  const periodLabel = formatPeriodRangeLabel(range, locale)

  const hasSales = salesReady && summary.transactions > 0
  const attention = stock.low + stock.out

  const offlineMetric = (title: string, href?: string) => ({
    title,
    value: "—",
    change: null,
    summary: tx("Master not connected", "Master tidak terhubung"),
    detail: (
      <span className="flex flex-wrap items-center gap-2">
        {tx("Shown live from the master PC.", "Ditampilkan langsung dari PC master.")}
        {onRetryOffline ? (
          <Button type="button" variant="outline" size="sm" className="h-7" onClick={onRetryOffline}>
            {tx("Retry", "Coba lagi")}
          </Button>
        ) : null}
      </span>
    ),
    href,
  })

  const metrics: Array<{
    title: string
    value: string
    change: number | null
    summary: string
    detail: ReactNode
    href?: string
    loading?: boolean
  }> = [
    salesOffline
      ? offlineMetric(tx("Total Revenue", "Total Omzet"))
      : {
      title: tx("Total Revenue", "Total Omzet"),
      loading: !salesReady,
      value: salesReady ? formatMoney(summary.revenue) : "",
      change: salesReady ? deltas.revenue : null,
      summary: !salesReady
        ? tx("Loading…", "Memuat…")
        : hasSales
          ? tx("POS net sales (after returns)", "Omzet bersih POS (setelah retur)")
          : tx("No data yet", "Belum ada data"),
      detail: !salesReady
        ? periodLabel
        : hasSales
          ? tx(
              `${formatNumber(summary.transactions)} transactions · ${periodLabel}`,
              `${formatNumber(summary.transactions)} transaksi · ${periodLabel}`,
            )
          : tx("Complete POS sales to see revenue", "Selesaikan penjualan POS untuk melihat omzet"),
    },
    salesOffline
      ? offlineMetric(tx("Gross profit", "Laba kotor"))
      : {
      title: tx("Gross profit", "Laba kotor"),
      loading: !salesReady,
      value: salesReady ? formatMoney(summary.grossProfit) : "",
      change: salesReady ? deltas.grossProfit : null,
      summary: !salesReady
        ? tx("Loading…", "Memuat…")
        : hasSales
          ? tx(
              `Revenue − COGS (${formatMoney(summary.cogs)})`,
              `Omzet − HPP (${formatMoney(summary.cogs)})`,
            )
          : tx("No data yet", "Belum ada data"),
      detail: !salesReady
        ? periodLabel
        : hasSales
          ? summary.cogs > 0
            ? periodLabel
            : tx("Import sales with HPP for COGS", "Impor penjualan ber-HPP untuk hitung HPP")
          : tx("Sales history needed for profit", "Riwayat penjualan diperlukan untuk laba"),
    },
    salesOffline
      ? offlineMetric(tx("Transactions", "Transaksi"))
      : {
      title: tx("Transactions", "Transaksi"),
      loading: !salesReady,
      value: salesReady ? formatNumber(summary.transactions) : "",
      change: salesReady ? deltas.transactions : null,
      summary: !salesReady
        ? tx("Loading…", "Memuat…")
        : hasSales
          ? tx("Completed POS sales", "Penjualan POS selesai")
          : tx("No data yet", "Belum ada data"),
      detail: !salesReady
        ? periodLabel
        : hasSales
          ? tx(
              `Avg ticket ${formatMoney(summary.avgTicket)}`,
              `Rata-rata nota ${formatMoney(summary.avgTicket)}`,
            )
          : tx("Add sales from the POS register", "Tambah penjualan dari kasir POS"),
    },
    stock.ready && stock.error
      ? {
          // B7: master unreachable in browser server-only mode — never pretend there are no SKUs.
          title: tx("Stock alerts", "Peringatan stok"),
          value: "—",
          change: null,
          summary: tx("Cannot reach the master PC", "Tidak terhubung ke PC master"),
          detail: (
            <span className="flex flex-wrap items-center gap-2">
              {tx("Stock counts unavailable.", "Jumlah stok belum bisa dimuat.")}
              {onRetryStock ? (
                <Button type="button" variant="outline" size="sm" className="h-7" onClick={onRetryStock}>
                  {tx("Retry", "Coba lagi")}
                </Button>
              ) : null}
            </span>
          ),
          href: "/inventory",
        }
      : {
      title: tx("Stock alerts", "Peringatan stok"),
      loading: !stock.ready,
      value: stock.ready ? formatNumber(attention) : "",
      change: null,
      summary: !stock.ready
        ? tx("Loading…", "Memuat…")
        : attention > 0
          ? tx(
              `${stock.low} low · ${stock.out} out`,
              `${stock.low} menipis · ${stock.out} habis`,
            )
          : stock.total === 0
            ? tx("No SKUs yet", "Belum ada SKU")
            : tx("Stock levels healthy", "Stok aman"),
      detail: !stock.ready
        ? tx("Counting SKUs…", "Menghitung SKU…")
        : stock.total === 0
          ? tx("Import or add items in Inventory", "Impor atau tambah item di Persediaan")
          : tx(
              `${formatNumber(stock.total)} active SKUs`,
              `${formatNumber(stock.total)} SKU aktif`,
            ),
      href: "/inventory",
    },
  ]

  if (showLiquidity && liquidityOffline) {
    metrics.push(offlineMetric(tx("Cash & bank", "Kas & bank"), "/finance/cash-bank"))
  } else if (showLiquidity) {
    metrics.push({
      title: tx("Cash & bank", "Kas & bank"),
      loading: !liquidityReady,
      // Ready without any account: show a dash instead of a never-ending "…".
      value: liquidity ? formatMoney(liquidity.combinedTotal) : "—",
      change: null,
      summary: !liquidityReady
        ? tx("Loading…", "Memuat…")
        : liquidity
          ? tx(
              `Cash ${formatMoney(liquidity.cashTotal)} · Bank ${formatMoney(liquidity.bankTotal)}`,
              `Kas ${formatMoney(liquidity.cashTotal)} · Bank ${formatMoney(liquidity.bankTotal)}`,
            )
          : tx("No accounts yet", "Belum ada akun"),
      detail: !liquidityReady
        ? tx("Reading ledgers…", "Membaca buku kas…")
        : liquidity
          ? tx(
              `${liquidity.activeAccounts} active account(s)`,
              `${liquidity.activeAccounts} akun aktif`,
            )
          : tx("Open Cash & Bank to add accounts", "Buka Kas & Bank untuk menambah akun"),
      href: "/finance/cash-bank",
    })
  }

  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-4 @xl/main:grid-cols-2",
        showLiquidity ? "@5xl/main:grid-cols-3 @7xl/main:grid-cols-5" : "@5xl/main:grid-cols-4",
      )}
    >
      {metrics.map((metric) =>
        metric.loading ? (
          <Card
            key={metric.title}
            className="@container/card"
            aria-busy="true"
            data-testid="kpi-card-loading"
          >
            <CardHeader>
              <CardDescription>{metric.title}</CardDescription>
              <CardTitle className="text-2xl font-semibold tabular-nums @[250px]/card:text-3xl">
                <ValueSkeleton className="w-32" />
              </CardTitle>
            </CardHeader>
            <CardFooter className="flex-col items-start gap-1.5 text-sm">
              <Skeleton className="h-4 w-36 max-w-full" />
              <Skeleton className="h-4 w-28 max-w-full" />
            </CardFooter>
          </Card>
        ) : (
        <Card key={metric.title} className="@container/card">
          <CardHeader>
            <CardDescription>{metric.title}</CardDescription>
            <CardTitle className="text-2xl font-semibold tabular-nums @[250px]/card:text-3xl">
              {metric.href ? (
                <Link to={metric.href} className="hover:underline">
                  {metric.value}
                </Link>
              ) : (
                metric.value
              )}
            </CardTitle>
            {metric.change != null ? (
              <CardAction>
                <TrendBadge change={metric.change} />
              </CardAction>
            ) : null}
          </CardHeader>
          <CardFooter className="flex-col items-start gap-1.5 text-sm">
            <div className="line-clamp-1 flex gap-2 font-medium">{metric.summary}</div>
            <div className="text-muted-foreground">{metric.detail}</div>
          </CardFooter>
        </Card>
        ),
      )}
    </div>
  )
}
