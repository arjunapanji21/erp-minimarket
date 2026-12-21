"use client"

import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import {
  AlertTriangleIcon,
  ClipboardCheckIcon,
  PackageXIcon,
  ReceiptIcon,
  TrophyIcon,
} from "lucide-react"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@starter/ui/card"
import {
  loadApprovalStore,
  pendingActionableCount,
  APPROVALS_UPDATED_EVENT,
} from "@/lib/approval-store"
import { statusLabel, type InventoryItem } from "@/lib/inventory-store"
import { ListRowsSkeleton, ValueSkeleton } from "@/components/loading-skeletons"
import { useTx } from "@/lib/i18n"
import { MasterOfflineState } from "@/components/master-offline-state"
import type { MasterErrorKind } from "@/lib/master-read"
import type { DashboardStockAttention } from "@/hooks/use-dashboard-overview"
import { type PosSaleRecord } from "@/lib/pos-sales-store"
import type { SalesProductRow } from "@/lib/sales-report"

function formatMoney(value: number) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(value)
}

function formatTime(iso: string) {
  try {
    return new Intl.DateTimeFormat("id-ID", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

function StockStatusBadge({ item }: { item: InventoryItem }) {
  if (item.status === "out_of_stock") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"
      >
        <PackageXIcon className="size-3.5" />
        {statusLabel(item.status)}
      </Badge>
    )
  }
  return (
    <Badge variant="destructive" className="gap-1 px-1.5">
      <AlertTriangleIcon className="size-3.5" />
      {statusLabel(item.status)}
    </Badge>
  )
}

type DashboardOpsWidgetsProps = {
  stock: DashboardStockAttention
  recentSales: PosSaleRecord[]
  topItems?: SalesProductRow[]
  topItemsReady?: boolean
  recentSalesReady?: boolean
  /** Remote clients: the master could not provide this list (no local copy is shown). */
  topItemsOffline?: MasterErrorKind | null
  recentSalesOffline?: MasterErrorKind | null
  onRetryOffline?: () => void
}

/** Widgets operasional ritel di bawah chart ringkasan (stok + penjualan/persetujuan). */
export function DashboardOpsWidgets({
  stock,
  recentSales,
  topItems = [],
  topItemsReady = false,
  recentSalesReady = true,
  topItemsOffline = null,
  recentSalesOffline = null,
  onRetryOffline,
}: DashboardOpsWidgetsProps) {
  const tx = useTx()
  const [approvalTick, setApprovalTick] = useState(0)

  useEffect(() => {
    const sync = () => setApprovalTick((n) => n + 1)
    window.addEventListener(APPROVALS_UPDATED_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(APPROVALS_UPDATED_EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [])

  const lowStock = stock.preview
  const pendingApprovals = useMemo(() => {
    void approvalTick
    return pendingActionableCount(loadApprovalStore())
  }, [approvalTick])

  return (
    <div className="grid grid-cols-1 gap-4 @3xl/main:grid-cols-2">
      <Card className="@container/card @3xl/main:col-span-2">
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <TrophyIcon className="size-4 text-muted-foreground" />
              {tx("Top items", "Barang terlaris")}
            </CardTitle>
            <CardDescription>
              {tx(
                "Highest qty sold in the selected period (single store).",
                "Qty terjual tertinggi pada periode terpilih (satu toko).",
              )}
            </CardDescription>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link to="/analytics">{tx("Analytics", "Analitik")}</Link>
          </Button>
        </CardHeader>
        <CardContent>
          {topItemsOffline ? (
            <MasterOfflineState variant="card" kind={topItemsOffline} onRetry={onRetryOffline} testId="dashboard-top-items-offline" />
          ) : !topItemsReady ? (
            <ListRowsSkeleton rows={5} />
          ) : topItems.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {tx(
                "No product sales in this period yet.",
                "Belum ada penjualan produk di periode ini.",
              )}
            </p>
          ) : (
            <ul className="divide-border divide-y">
              {topItems.map((row, index) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      <span className="text-muted-foreground tabular-nums">
                        {index + 1}.{" "}
                      </span>
                      {row.name}
                    </p>
                    <p className="text-muted-foreground truncate text-xs">
                      {row.sku} · {row.qty} {tx("sold", "terjual")} ·{" "}
                      {row.txnCount} {tx("txns", "trx")}
                    </p>
                  </div>
                  <p className="text-sm font-medium tabular-nums">
                    {formatMoney(row.amount)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card className="@container/card">
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangleIcon className="size-4 text-muted-foreground" />
              {tx("Stock attention", "Perhatian stok")}
            </CardTitle>
            <CardDescription>
              {tx(
                "Low and out-of-stock SKUs from Master Item.",
                "SKU menipis dan habis dari Master Item.",
              )}
              {" · "}
              <span className="tabular-nums">
                {!stock.ready
                  ? <ValueSkeleton className="h-3 w-20" />
                  : stock.error
                    ? "—"
                    : `${stock.low} ${tx("low", "menipis")} / ${stock.out} ${tx("out", "habis")}`}
              </span>
            </CardDescription>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link to="/inventory">{tx("Open inventory", "Buka persediaan")}</Link>
          </Button>
        </CardHeader>
        <CardContent>
          {!stock.ready ? (
            <ListRowsSkeleton rows={4} />
          ) : stock.error ? (
            <p className="text-muted-foreground text-sm" role="alert">
              {tx(
                "Cannot reach the master PC — stock alerts are unavailable.",
                "Tidak terhubung ke PC master — peringatan stok belum bisa dimuat.",
              )}
            </p>
          ) : lowStock.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {tx(
                "No low-stock alerts — levels look healthy, or add SKUs first.",
                "Tidak ada peringatan stok — level aman, atau tambah SKU dulu.",
              )}
            </p>
          ) : (
            <ul className="divide-border divide-y">
              {lowStock.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{item.name}</p>
                    <p className="text-muted-foreground truncate text-xs">
                      {item.sku} · {item.quantity} {item.unit}
                    </p>
                  </div>
                  <StockStatusBadge item={item} />
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card className="@container/card">
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <ReceiptIcon className="size-4 text-muted-foreground" />
              {tx("Recent POS sales", "Penjualan POS terbaru")}
            </CardTitle>
            <CardDescription>
              {pendingApprovals > 0
                ? tx(
                    `${pendingApprovals} approval(s) waiting · latest completed sales`,
                    `${pendingApprovals} persetujuan menunggu · penjualan selesai terbaru`,
                  )
                : tx(
                    "Latest completed sales on this device / master.",
                    "Penjualan selesai terbaru di perangkat / master.",
                  )}
            </CardDescription>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {pendingApprovals > 0 ? (
              <Button asChild variant="outline" size="sm">
                <Link to="/approval-inbox">
                  <ClipboardCheckIcon data-icon="inline-start" />
                  {tx("Approvals", "Persetujuan")}
                </Link>
              </Button>
            ) : null}
            <Button asChild variant="outline" size="sm">
              <Link to="/pos">{tx("Open POS", "Buka POS")}</Link>
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {recentSalesOffline ? (
            <MasterOfflineState variant="card" kind={recentSalesOffline} onRetry={onRetryOffline} testId="dashboard-recent-sales-offline" />
          ) : !recentSalesReady ? (
            <ListRowsSkeleton rows={4} />
          ) : recentSales.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {tx(
                "No completed sales yet — ring them up in POS.",
                "Belum ada penjualan selesai — catat di POS.",
              )}
            </p>
          ) : (
            <ul className="divide-border divide-y">
              {recentSales.map((sale: PosSaleRecord) => (
                <li
                  key={sale.id}
                  className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{sale.saleNo}</p>
                    <p className="text-muted-foreground truncate text-xs">
                      {formatTime(sale.completedAt)} · {sale.cashierName || sale.cashierUsername}
                      {sale.itemCount
                        ? ` · ${sale.itemCount} ${tx("items", "item")}`
                        : ""}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-medium tabular-nums">
                      {formatMoney(sale.total)}
                    </p>
                    <p className="text-muted-foreground text-xs capitalize">
                      {sale.paymentMethod || "—"}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
