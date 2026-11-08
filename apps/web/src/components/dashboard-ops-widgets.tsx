"use client"

import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import {
  AlertTriangleIcon,
  ClipboardCheckIcon,
  PackageXIcon,
  ReceiptIcon,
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
import { useTx } from "@/lib/i18n"
import {
  useInventorySnapshot,
  usePosSalesSnapshot,
} from "@/lib/store-snapshots"
import { type PosSaleRecord } from "@/lib/pos-sales-store"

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

/** Widgets operasional ritel di bawah chart ringkasan (stok + penjualan/persetujuan). */
export function DashboardOpsWidgets() {
  const tx = useTx()
  const inventory = useInventorySnapshot()
  const sales = usePosSalesSnapshot()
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

  const stockAttention = useMemo(() => {
    let low = 0
    let out = 0
    const rows: typeof inventory = []
    for (const item of inventory) {
      if (item.status === "out_of_stock") {
        out += 1
        rows.push(item)
      } else if (item.status === "low_stock") {
        low += 1
        rows.push(item)
      }
    }
    rows.sort((a, b) => a.quantity - b.quantity)
    return { low, out, preview: rows.slice(0, 6) }
  }, [inventory])
  const lowStock = stockAttention.preview

  const recentSales = useMemo(
    () => sales.filter((sale) => sale.status === "completed").slice(0, 6),
    [sales],
  )

  const pendingApprovals = useMemo(() => {
    void approvalTick
    return pendingActionableCount(loadApprovalStore())
  }, [approvalTick])

  return (
    <div className="grid grid-cols-1 gap-4 @3xl/main:grid-cols-2">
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
                {stockAttention.low} {tx("low", "menipis")} / {stockAttention.out}{" "}
                {tx("out", "habis")}
              </span>
            </CardDescription>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link to="/inventory">{tx("Open inventory", "Buka persediaan")}</Link>
          </Button>
        </CardHeader>
        <CardContent>
          {lowStock.length === 0 ? (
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
          {recentSales.length === 0 ? (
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
