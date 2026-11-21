"use client"

import {
  AlertTriangleIcon,
  PackageIcon,
  TrendingDownIcon,
  TrendingUpIcon,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@starter/ui/card"
import { formatMoney } from "@/lib/currency-settings"
import { cn } from "@/lib/utils"

export type StockOpnameStats = {
  totalItems: number
  itemsWithVariance: number
  positiveVariance: number
  negativeVariance: number
  positiveVarianceValue: number
  negativeVarianceValue: number
  netVarianceValue: number
}

type StockOpnameSessionSummaryProps = {
  statistics: StockOpnameStats
  showVariance?: boolean
  className?: string
}

export function StockOpnameSessionSummary({
  statistics,
  showVariance = false,
  className,
}: StockOpnameSessionSummaryProps) {
  type StatItem = {
    label: string
    value: string
    subValue?: string
    icon: typeof PackageIcon
    color: string
    bgColor: string
  }

  const basicStats: StatItem[] = [
    {
      label: "Total Item",
      value: String(statistics.totalItems),
      icon: PackageIcon,
      color: "text-primary",
      bgColor: "bg-primary/10",
    },
  ]

  const varianceStats: StatItem[] = [
    {
      label: "Ada Selisih",
      value: String(statistics.itemsWithVariance),
      icon: AlertTriangleIcon,
      color: "text-amber-600 dark:text-amber-400",
      bgColor: "bg-amber-500/10",
    },
    {
      label: "Selisih Lebih",
      value: formatMoney(statistics.positiveVarianceValue),
      subValue: `${statistics.positiveVariance} item`,
      icon: TrendingUpIcon,
      color: "text-emerald-600 dark:text-emerald-400",
      bgColor: "bg-emerald-500/10",
    },
    {
      label: "Selisih Kurang",
      value: formatMoney(statistics.negativeVarianceValue),
      subValue: `${statistics.negativeVariance} item`,
      icon: TrendingDownIcon,
      color: "text-destructive",
      bgColor: "bg-destructive/10",
    },
  ]

  const stats = showVariance ? [...basicStats, ...varianceStats] : basicStats

  return (
    <div
      className={cn(
        "grid gap-3",
        showVariance ? "grid-cols-2 @3xl/main:grid-cols-4" : "grid-cols-1",
        className,
      )}
    >
      {stats.map((stat) => (
        <Card key={stat.label} className={stat.bgColor}>
          <CardHeader className="px-4 pt-4 pb-2">
            <div className="flex items-center gap-2">
              <stat.icon className={cn("size-4", stat.color)} />
              <CardTitle className="text-xs font-medium text-muted-foreground">
                {stat.label}
              </CardTitle>
            </div>
          </CardHeader>
          <CardContent className="px-4 pb-4">
            <p className={cn("text-lg font-bold tabular-nums", stat.color)}>{stat.value}</p>
            {stat.subValue ? (
              <p className="text-xs text-muted-foreground">{stat.subValue}</p>
            ) : null}
          </CardContent>
        </Card>
      ))}

      {showVariance ? (
        <Card className="col-span-full bg-gradient-to-r from-muted to-muted/80">
          <CardContent className="py-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-muted-foreground">
                  Total Selisih Bersih
                </p>
                <p
                  className={cn(
                    "text-2xl font-bold tabular-nums",
                    statistics.netVarianceValue >= 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-destructive",
                  )}
                >
                  {statistics.netVarianceValue >= 0 ? "+" : ""}
                  {formatMoney(statistics.netVarianceValue)}
                </p>
              </div>
              <div
                className={cn(
                  "rounded-full p-3",
                  statistics.netVarianceValue >= 0
                    ? "bg-emerald-500/10"
                    : "bg-destructive/10",
                )}
              >
                {statistics.netVarianceValue >= 0 ? (
                  <TrendingUpIcon className="size-6 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <TrendingDownIcon className="size-6 text-destructive" />
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
