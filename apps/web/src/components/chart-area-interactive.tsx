import { useLanguage } from "@/lib/i18n"
import { Area, AreaChart, CartesianGrid, XAxis } from "recharts"
import {
  formatPeriodRangeLabel,
  monthToDateRange,
  type PeriodRange,
} from "@/lib/period-range"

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

export const description = "Daily POS revenue chart"

/** @deprecated Gunakan PeriodRange. */
export type ChartTimeRange = PeriodRange

const chartConfig = {
  visitors: {
    label: "Aktivitas",
  },
  desktop: {
    label: "Pendapatan",
    color: "var(--primary)",
  },
  mobile: {
    label: "Transaksi",
    color: "var(--primary)",
  },
} satisfies ChartConfig

type ChartAreaInteractiveProps = {
  timeRange?: PeriodRange
  /** Deret harian dari digest / parent — jangan load ledger di sini. */
  data?: Array<{ date: string; desktop: number; mobile: number }>
  loading?: boolean
}

export function ChartAreaInteractive({
  timeRange = monthToDateRange(),
  data = [],
  loading = false,
}: ChartAreaInteractiveProps) {
  const { lang } = useLanguage()
  const locale = lang === "id" ? "id-ID" : "en-US"
  const label = formatPeriodRangeLabel(timeRange, locale)
  const series = data

  return (
    <Card className="@container/card">
      <CardHeader>
        <CardTitle>
          {lang === "id" ? "Omzet harian (POS)" : "Daily revenue (POS)"}
        </CardTitle>
        <CardDescription>
          <span className="hidden @[540px]/card:block">
            {lang === "id" ? `Omzet POS — ${label}` : `POS revenue — ${label}`}
          </span>
          <span className="@[540px]/card:hidden">{label}</span>
        </CardDescription>
      </CardHeader>
      <CardContent className="px-2 pt-4 sm:px-6 sm:pt-6">
        {loading && series.length === 0 ? (
          <div className="text-muted-foreground flex h-[250px] items-center justify-center text-sm">
            {lang === "id" ? "Memuat grafik…" : "Loading chart…"}
          </div>
        ) : (
          <ChartContainer
            config={chartConfig}
            className="aspect-auto h-[250px] w-full"
          >
            <AreaChart data={series}>
              <defs>
                <linearGradient id="fillDesktop" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="5%"
                    stopColor="var(--color-desktop)"
                    stopOpacity={1.0}
                  />
                  <stop
                    offset="95%"
                    stopColor="var(--color-desktop)"
                    stopOpacity={0.1}
                  />
                </linearGradient>
                <linearGradient id="fillMobile" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="5%"
                    stopColor="var(--color-mobile)"
                    stopOpacity={0.8}
                  />
                  <stop
                    offset="95%"
                    stopColor="var(--color-mobile)"
                    stopOpacity={0.1}
                  />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="date"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                minTickGap={32}
                tickFormatter={(value) => {
                  const date = new Date(value)
                  return date.toLocaleDateString(locale, {
                    month: "short",
                    day: "numeric",
                  })
                }}
              />
              <ChartTooltip
                cursor={false}
                content={
                  <ChartTooltipContent
                    labelFormatter={(value) => {
                      return new Date(value).toLocaleDateString(locale, {
                        month: "short",
                        day: "numeric",
                      })
                    }}
                    indicator="dot"
                  />
                }
              />
              <Area
                dataKey="mobile"
                type="natural"
                fill="url(#fillMobile)"
                stroke="var(--color-mobile)"
                stackId="a"
              />
              <Area
                dataKey="desktop"
                type="natural"
                fill="url(#fillDesktop)"
                stroke="var(--color-desktop)"
                stackId="a"
              />
            </AreaChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  )
}
