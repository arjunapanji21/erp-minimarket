"use client"

import { useEffect, useMemo, useState } from "react"
import { Badge } from "@starter/ui/badge"
import {
  Card,
  CardAction,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@starter/ui/card"
import { buildAnalyticsSummary } from "@/lib/analytics-metrics"
import {
  formatPeriodRangeLabel,
  monthToDateRange,
  type PeriodRange,
} from "@/lib/period-range"
import { loadInventory, INVENTORY_UPDATED_EVENT } from "@/lib/inventory-store"
import { POS_SALES_UPDATED_EVENT } from "@/lib/pos-sales-store"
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
}

export function SectionCards({ range = monthToDateRange() }: SectionCardsProps) {
  const tx = useTx()
  const { lang } = useLanguage()
  const [tick, setTick] = useState(0)
  const locale = lang === "id" ? "id-ID" : "en-US"
  const periodLabel = formatPeriodRangeLabel(range, locale)

  useEffect(() => {
    const sync = () => setTick((n) => n + 1)
    window.addEventListener(POS_SALES_UPDATED_EVENT, sync)
    window.addEventListener(INVENTORY_UPDATED_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(POS_SALES_UPDATED_EVENT, sync)
      window.removeEventListener(INVENTORY_UPDATED_EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [])

  const summary = useMemo(() => buildAnalyticsSummary(range), [range, tick])

  const stockAttention = useMemo(() => {
    const items = loadInventory().filter((item) => item.status !== "archived")
    return {
      low: items.filter((item) => item.status === "low_stock").length,
      out: items.filter((item) => item.status === "out_of_stock").length,
      total: items.length,
    }
  }, [tick])

  const hasSales = summary.transactions > 0
  const attention = stockAttention.low + stockAttention.out

  const metrics = [
    {
      title: tx("Total Revenue", "Total Pendapatan"),
      value: formatMoney(summary.revenue),
      change: 0,
      summary: hasSales
        ? tx("POS net sales (after returns)", "Omzet bersih POS (setelah retur)")
        : tx("No data yet", "Belum ada data"),
      detail: hasSales
        ? tx(
            `${formatNumber(summary.transactions)} transactions · ${periodLabel}`,
            `${formatNumber(summary.transactions)} transaksi · ${periodLabel}`,
          )
        : tx("Complete POS sales to see revenue", "Selesaikan penjualan POS untuk melihat omzet"),
    },
    {
      title: tx("Transactions", "Transaksi"),
      value: formatNumber(summary.transactions),
      change: 0,
      summary: hasSales
        ? tx("Completed POS sales", "Penjualan POS selesai")
        : tx("No data yet", "Belum ada data"),
      detail: hasSales
        ? tx(
            `Avg ticket ${formatMoney(summary.avgTicket)}`,
            `Rata-rata nota ${formatMoney(summary.avgTicket)}`,
          )
        : tx("Add sales from the POS register", "Tambah penjualan dari kasir POS"),
    },
    {
      title: tx("Items sold", "Item terjual"),
      value: formatNumber(summary.itemsSold),
      change: 0,
      summary: hasSales
        ? tx("Units across all lines", "Qty di semua baris")
        : tx("No data yet", "Belum ada data"),
      detail: hasSales
        ? periodLabel
        : tx("Sell products from Master Item", "Jual produk dari Master Item"),
    },
    {
      title: tx("Stock alerts", "Peringatan stok"),
      value: formatNumber(attention),
      change: 0,
      summary:
        attention > 0
          ? tx(
              `${stockAttention.low} low · ${stockAttention.out} out`,
              `${stockAttention.low} menipis · ${stockAttention.out} habis`,
            )
          : stockAttention.total === 0
            ? tx("No SKUs yet", "Belum ada SKU")
            : tx("Stock levels healthy", "Stok aman"),
      detail:
        stockAttention.total === 0
          ? tx("Import or add items in Inventory", "Impor atau tambah item di Inventaris")
          : tx(
              `${formatNumber(stockAttention.total)} active SKUs`,
              `${formatNumber(stockAttention.total)} SKU aktif`,
            ),
    },
  ]

  return (
    <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @5xl/main:grid-cols-4">
      {metrics.map((metric) => (
        <Card key={metric.title} className="@container/card">
          <CardHeader>
            <CardDescription>{metric.title}</CardDescription>
            <CardTitle className="text-2xl font-semibold tabular-nums @[250px]/card:text-3xl">
              {metric.value}
            </CardTitle>
            <CardAction>
              <TrendBadge change={metric.change} />
            </CardAction>
          </CardHeader>
          <CardFooter className="flex-col items-start gap-1.5 text-sm">
            <div className="line-clamp-1 flex gap-2 font-medium">{metric.summary}</div>
            <div className="text-muted-foreground">{metric.detail}</div>
          </CardFooter>
        </Card>
      ))}
    </div>
  )
}
