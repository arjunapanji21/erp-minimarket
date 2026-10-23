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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"

type Range = "7d" | "30d" | "90d"

type ChannelRow = {
  id: string
  channel: string
  sessions: number
  conversion: number
  trend: number
}

const CHANNELS_BY_RANGE: Record<Range, ChannelRow[]> = {
  "7d": [
    { id: "1", channel: "Organic search", sessions: 4820, conversion: 3.8, trend: 12.4 },
    { id: "2", channel: "Direct", sessions: 3190, conversion: 4.2, trend: 2.1 },
    { id: "3", channel: "Referral", sessions: 1540, conversion: 5.1, trend: -4.6 },
    { id: "4", channel: "Social", sessions: 980, conversion: 2.4, trend: 18.0 },
    { id: "5", channel: "Email", sessions: 640, conversion: 6.7, trend: 8.3 },
  ],
  "30d": [
    { id: "1", channel: "Organic search", sessions: 18420, conversion: 3.6, trend: 9.2 },
    { id: "2", channel: "Direct", sessions: 12110, conversion: 4.0, trend: 1.4 },
    { id: "3", channel: "Referral", sessions: 6120, conversion: 4.9, trend: -2.8 },
    { id: "4", channel: "Social", sessions: 4080, conversion: 2.2, trend: 14.5 },
    { id: "5", channel: "Email", sessions: 2760, conversion: 6.4, trend: 5.7 },
  ],
  "90d": [
    { id: "1", channel: "Organic search", sessions: 51200, conversion: 3.4, trend: 7.1 },
    { id: "2", channel: "Direct", sessions: 33800, conversion: 3.9, trend: 0.8 },
    { id: "3", channel: "Referral", sessions: 17650, conversion: 4.7, trend: -1.2 },
    { id: "4", channel: "Social", sessions: 12400, conversion: 2.1, trend: 11.3 },
    { id: "5", channel: "Email", sessions: 8910, conversion: 6.1, trend: 4.2 },
  ],
}

const FUNNEL_BY_RANGE: Record<Range, { stage: string; value: number }[]> = {
  "7d": [
    { stage: "Visits", value: 11170 },
    { stage: "Signups", value: 1840 },
    { stage: "Activated", value: 920 },
    { stage: "Paid", value: 210 },
  ],
  "30d": [
    { stage: "Visits", value: 43490 },
    { stage: "Signups", value: 6820 },
    { stage: "Activated", value: 3410 },
    { stage: "Paid", value: 780 },
  ],
  "90d": [
    { stage: "Visits", value: 123960 },
    { stage: "Signups", value: 18940 },
    { stage: "Activated", value: 9420 },
    { stage: "Paid", value: 2140 },
  ],
}

const funnelConfig = {
  value: {
    label: "Count",
    color: "var(--primary)",
  },
} satisfies ChartConfig

const channelColumnHelper = createResourceColumnHelper<ChannelRow>()

function formatNumber(value: number) {
  return new Intl.NumberFormat("en-US").format(value)
}

export function AnalyticsPage() {
  const [range, setRange] = useState<Range>("7d")
  const [channelQuery, setChannelQuery] = useState("")
  const [channelRows, setChannelRows] = useState(CHANNELS_BY_RANGE["7d"])

  useEffect(() => {
    setChannelRows(CHANNELS_BY_RANGE[range])
  }, [range])

  const funnel = FUNNEL_BY_RANGE[range]

  const channels = useMemo(() => {
    const q = channelQuery.trim().toLowerCase()
    return channelRows.filter(
      (row) => !q || row.channel.toLowerCase().includes(q),
    )
  }, [channelRows, channelQuery])

  const summary = useMemo(() => {
    const source = CHANNELS_BY_RANGE[range]
    const sessions = source.reduce((sum, row) => sum + row.sessions, 0)
    const avgConversion =
      source.reduce((sum, row) => sum + row.conversion, 0) / source.length
    const paid = funnel.find((step) => step.stage === "Paid")?.value ?? 0
    const visits = funnel.find((step) => step.stage === "Visits")?.value ?? 1
    return {
      sessions,
      avgConversion,
      paid,
      visitToPaid: (paid / visits) * 100,
    }
  }, [range, funnel])

  const channelColumns = useMemo(
    () =>
      channelColumnHelper.columns([
        ...resourceBaseColumns<ChannelRow>(),
        channelColumnHelper.accessor("channel", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Channel" />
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
              title="Sessions"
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
              title="Conversion"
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
    [],
  )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">Analytics</h2>
              <p className="text-sm text-muted-foreground">
                Traffic, funnel, and channel performance for the starter
                workspace.
              </p>
            </div>
            <Select
              value={range}
              onValueChange={(value) => setRange(value as Range)}
            >
              <SelectTrigger className="w-full sm:w-44">
                <SelectValue placeholder="Range" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="7d">Last 7 days</SelectItem>
                <SelectItem value="30d">Last 30 days</SelectItem>
                <SelectItem value="90d">Last 90 days</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @5xl/main:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Sessions</CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatNumber(summary.sessions)}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="secondary">Across all channels</Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Avg. conversion</CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.avgConversion.toFixed(1)}%
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge>Channel blend</Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Paid conversions</CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatNumber(summary.paid)}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="outline">Funnel bottom</Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Visit → paid</CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.visitToPaid.toFixed(2)}%
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="secondary">Overall rate</Badge>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 md:gap-6 @5xl/main:grid-cols-[1.4fr_1fr]">
            <ChartAreaInteractive timeRange={range} />

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ChartBarIcon className="size-4" />
                  Conversion funnel
                </CardTitle>
                <CardDescription>
                  How visitors move from first visit to paid.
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
                      width={72}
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
              <h3 className="text-base font-medium">Channels</h3>
              <p className="text-sm text-muted-foreground">
                Sessions, conversion rate, and trend by acquisition channel.
              </p>
            </div>
            <ResourceDataTable
              data={channels}
              columns={channelColumns}
              searchValue={channelQuery}
              onSearchChange={setChannelQuery}
              searchPlaceholder="Search channel"
              batchEntityName="channel"
            />
          </div>
        </div>
      </ShellMainContent>
    </div>
  )
}
