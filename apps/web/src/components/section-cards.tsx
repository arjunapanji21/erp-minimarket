import { Badge } from "@starter/ui/badge"
import {
  Card,
  CardAction,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@starter/ui/card"
import type { ChartTimeRange } from "@/components/chart-area-interactive"
import { cn } from "cn"
import { TrendingDownIcon, TrendingUpIcon } from "lucide-react"
import { useLanguage } from "@/lib/i18n"

const ID_TEXT: Record<string, string> = {
  "Total Revenue": "Total Pendapatan",
  "New Customers": "Pelanggan Baru",
  "Active Accounts": "Akun Aktif",
  "Growth Rate": "Laju Pertumbuhan",
  "Trending up this week": "Naik minggu ini",
  "Trending up this month": "Naik bulan ini",
  "Strong quarter so far": "Kuartal ini kuat",
  "Visitors for the last 7 days": "Pengunjung 7 hari terakhir",
  "Visitors for the last 30 days": "Pengunjung 30 hari terakhir",
  "Visitors for the last 3 months": "Pengunjung 3 bulan terakhir",
  "Down 12% this period": "Turun 12% periode ini",
  "Down 20% this period": "Turun 20% periode ini",
  "Slight dip this quarter": "Sedikit menurun kuartal ini",
  "Acquisition needs attention": "Akuisisi perlu perhatian",
  "Recovery plan in progress": "Rencana pemulihan berjalan",
  "Solid weekly retention": "Retensi mingguan solid",
  "Strong user retention": "Retensi pengguna kuat",
  "Retention ahead of plan": "Retensi di atas rencana",
  "Engagement within targets": "Keterlibatan sesuai target",
  "Engagement exceed targets": "Keterlibatan melampaui target",
  "Engagement above targets": "Keterlibatan di atas target",
  "Steady weekly increase": "Kenaikan mingguan stabil",
  "Steady performance increase": "Kinerja naik stabil",
  "On pace for monthly goal": "Sesuai target bulanan",
  "Meets growth projections": "Memenuhi proyeksi pertumbuhan",
  "Quarterly growth on track": "Pertumbuhan kuartalan sesuai jalur",
  "Exceeds growth projections": "Melampaui proyeksi pertumbuhan",
}

function TrendBadge({ change }: { change: number }) {
  const positive = change >= 0
  const Icon = positive ? TrendingUpIcon : TrendingDownIcon
  const formatted = `${change > 0 ? "+" : ""}${change}%`

  return (
    <Badge
      variant="outline"
      className={cn(
        positive
          ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-400"
          : "border-destructive/25 bg-destructive/10 text-destructive dark:border-destructive/30 dark:bg-destructive/15",
      )}
    >
      <Icon />
      {formatted}
    </Badge>
  )
}

type Metric = {
  title: string
  value: string
  change: number
  summary: string
  summaryUp: boolean
  detail: string
}

const METRICS_BY_RANGE: Record<ChartTimeRange, Metric[]> = {
  "7d": [
    {
      title: "Total Revenue",
      value: "$312.00",
      change: 8.2,
      summary: "Trending up this week",
      summaryUp: true,
      detail: "Visitors for the last 7 days",
    },
    {
      title: "New Customers",
      value: "286",
      change: -12,
      summary: "Down 12% this period",
      summaryUp: false,
      detail: "Acquisition needs attention",
    },
    {
      title: "Active Accounts",
      value: "11,420",
      change: 6.4,
      summary: "Solid weekly retention",
      summaryUp: true,
      detail: "Engagement within targets",
    },
    {
      title: "Growth Rate",
      value: "3.1%",
      change: 3.1,
      summary: "Steady weekly increase",
      summaryUp: true,
      detail: "On pace for monthly goal",
    },
  ],
  "30d": [
    {
      title: "Total Revenue",
      value: "$1,250.00",
      change: 12.5,
      summary: "Trending up this month",
      summaryUp: true,
      detail: "Visitors for the last 30 days",
    },
    {
      title: "New Customers",
      value: "1,234",
      change: -20,
      summary: "Down 20% this period",
      summaryUp: false,
      detail: "Acquisition needs attention",
    },
    {
      title: "Active Accounts",
      value: "45,678",
      change: 12.5,
      summary: "Strong user retention",
      summaryUp: true,
      detail: "Engagement exceed targets",
    },
    {
      title: "Growth Rate",
      value: "4.5%",
      change: 4.5,
      summary: "Steady performance increase",
      summaryUp: true,
      detail: "Meets growth projections",
    },
  ],
  "90d": [
    {
      title: "Total Revenue",
      value: "$3,840.00",
      change: 18.7,
      summary: "Strong quarter so far",
      summaryUp: true,
      detail: "Visitors for the last 3 months",
    },
    {
      title: "New Customers",
      value: "3,912",
      change: -4.2,
      summary: "Slight dip this quarter",
      summaryUp: false,
      detail: "Recovery plan in progress",
    },
    {
      title: "Active Accounts",
      value: "52,110",
      change: 15.8,
      summary: "Retention ahead of plan",
      summaryUp: true,
      detail: "Engagement above targets",
    },
    {
      title: "Growth Rate",
      value: "6.2%",
      change: 6.2,
      summary: "Quarterly growth on track",
      summaryUp: true,
      detail: "Exceeds growth projections",
    },
  ],
}

type SectionCardsProps = {
  range: ChartTimeRange
}

export function SectionCards({ range }: SectionCardsProps) {
  const { lang } = useLanguage()
  const metrics = METRICS_BY_RANGE[range].map((metric) =>
    lang === "id"
      ? {
          ...metric,
          title: ID_TEXT[metric.title] ?? metric.title,
          summary: ID_TEXT[metric.summary] ?? metric.summary,
          detail: ID_TEXT[metric.detail] ?? metric.detail,
        }
      : metric,
  )

  return (
    <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @5xl/main:grid-cols-4">
      {metrics.map((metric) => {
        const SummaryIcon = metric.summaryUp ? TrendingUpIcon : TrendingDownIcon
        return (
          <Card
            key={metric.title}
            className="@container/card bg-gradient-to-t from-primary/5 to-card shadow-xs dark:bg-card"
          >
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
              <div className="line-clamp-1 flex gap-2 font-medium">
                {metric.summary} <SummaryIcon className="size-4" />
              </div>
              <div className="text-muted-foreground">{metric.detail}</div>
            </CardFooter>
          </Card>
        )
      })}
    </div>
  )
}
