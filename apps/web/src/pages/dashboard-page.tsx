import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { ChartAreaInteractive } from '@/components/chart-area-interactive'
import { DashboardOpsWidgets } from '@/components/dashboard-ops-widgets'
import { OwnerFinanceActions } from '@/components/owner-finance-dialogs'
import { PeriodDateRangePicker } from '@/components/period-date-range-picker'
import { SectionCards } from '@/components/section-cards'
import { ShellMainContent } from '@/components/shell-main-content'
import { useDashboardOverview } from '@/hooks/use-dashboard-overview'
import { useSessionUser } from '@/hooks/use-session-user'
import {
  canManageOwnerFinance,
  canViewFinanceDashboard,
} from '@/lib/access-control'
import { getNavItemByPath } from '@/lib/navigation'
import { monthToDateRange, type PeriodRange } from '@/lib/period-range'
import { MasterOfflineState } from '@/components/master-offline-state'
import { translateKnownLabel, useLanguage, useTx } from '@/lib/i18n'

/** Shared workspace view — breadcrumbs/header reflect the active route. */
export function DashboardPage() {
  const { lang } = useLanguage()
  const tx = useTx()
  const { pathname } = useLocation()
  const navItem = getNavItemByPath(pathname)
  const sessionUser = useSessionUser()
  const isMainDashboard = pathname === '/dashboard'
  const [range, setRange] = useState<PeriodRange>(() => monthToDateRange())
  const overview = useDashboardOverview(range)

  const showLiquidity = canViewFinanceDashboard()
  const showFinanceActions = isMainDashboard && canManageOwnerFinance()

  const periodSelect = (
    <PeriodDateRangePicker value={range} onChange={setRange} />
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
              <div className="flex flex-col items-stretch gap-2 sm:items-end">
                {periodSelect}
                {showFinanceActions ? (
                  <OwnerFinanceActions actorName={sessionUser.name} />
                ) : null}
              </div>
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
          <SectionCards
            range={range}
            summary={overview.summary}
            stock={overview.stock}
            onRetryStock={overview.retryStock}
            salesReady={overview.salesReady}
            deltas={overview.deltas}
            liquidity={overview.liquidity}
            liquidityReady={overview.liquidityReady}
            showLiquidity={showLiquidity}
            salesOffline={overview.offline.sales}
            liquidityOffline={overview.offline.liquidity}
            onRetryOffline={overview.retryAll}
          />
          {overview.offline.sales ? (
            <MasterOfflineState variant="card" kind={overview.offline.sales} onRetry={overview.retryAll} testId="dashboard-chart-offline" />
          ) : (
            <ChartAreaInteractive
              timeRange={range}
              data={overview.series}
              loading={!overview.salesReady}
            />
          )}
          <DashboardOpsWidgets
            stock={overview.stock}
            recentSales={overview.recentSales}
            topItems={overview.topItems}
            topItemsReady={overview.topItemsReady}
            recentSalesReady={overview.recentSalesReady}
            topItemsOffline={overview.offline.topItems}
            recentSalesOffline={overview.offline.recentSales}
            onRetryOffline={overview.retryAll}
          />
        </div>
      </ShellMainContent>
    </div>
  )
}
