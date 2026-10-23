import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import {
  ChartAreaInteractive,
  type ChartTimeRange,
} from '@/components/chart-area-interactive'
import { DataTable } from '@/components/data-table'
import { SectionCards } from '@/components/section-cards'
import { ShellMainContent } from '@/components/shell-main-content'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { useSessionUser } from '@/hooks/use-session-user'
import { getDb, listDocuments } from '@/lib/db'
import { syncDocumentsFromElectric } from '@/lib/electric-sync'
import { getNavItemByPath } from '@/lib/navigation'
import { translateKnownLabel, useLanguage, useTx } from '@/lib/i18n'
import fallbackData from '@/app/dashboard/data.json'

/** Shared workspace view — breadcrumbs/header reflect the active route. */
export function DashboardPage() {
  const { lang } = useLanguage()
  const tx = useTx()
  const { pathname } = useLocation()
  const navItem = getNavItemByPath(pathname)
  const sessionUser = useSessionUser()
  const isMainDashboard = pathname === '/dashboard'
  const [range, setRange] = useState<ChartTimeRange>('7d')

  const { data = fallbackData, refetch } = useQuery({
    queryKey: ['documents'],
    queryFn: async () => {
      const database = await getDb()
      return listDocuments(database)
    },
  })

  useEffect(() => {
    void (async () => {
      await syncDocumentsFromElectric()
      await refetch()
    })()
  }, [refetch])

  const tableData = useMemo(
    () =>
      data.map((row, index) => ({
        id: Number(row.id) || index + 1,
        header: row.header,
        type: row.type,
        status: row.status,
        target: row.target,
        limit: row.limit,
        reviewer: row.reviewer,
      })),
    [data],
  )

  const periodSelect = (
    <Select
      value={range}
      onValueChange={(value) => setRange(value as ChartTimeRange)}
    >
      <SelectTrigger className="w-full sm:w-44">
        <SelectValue placeholder={tx("Range", "Rentang")} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="7d">{tx("Last 7 days", "7 hari terakhir")}</SelectItem>
        <SelectItem value="30d">{tx("Last 30 days", "30 hari terakhir")}</SelectItem>
        <SelectItem value="90d">{tx("Last 90 days", "90 hari terakhir")}</SelectItem>
      </SelectContent>
    </Select>
  )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          {isMainDashboard ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="text-lg font-semibold tracking-tight">
                  {tx("Welcome back", "Selamat datang kembali")}, {sessionUser.name}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {tx("Here's an overview of your workspace today.", "Berikut ringkasan aktivitas toko Anda hari ini.")}
                </p>
              </div>
              {periodSelect}
            </div>
          ) : null}
          {navItem && navItem.path !== '/dashboard' ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="text-lg font-semibold tracking-tight">
                  {translateKnownLabel(navItem.title, lang)}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {tx("Workspace view for", "Tampilan untuk")}{" "}
                  {navItem.breadcrumbs.map((b) => translateKnownLabel(b, lang)).join(" / ")}.
                </p>
              </div>
              {periodSelect}
            </div>
          ) : null}
          <SectionCards range={range} />
          <ChartAreaInteractive timeRange={range} />
          <DataTable
            key={tableData.map((row) => row.id).join('-')}
            data={tableData}
          />
        </div>
      </ShellMainContent>
    </div>
  )
}
