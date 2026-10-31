"use client"

import * as React from "react"
import { Link } from "react-router-dom"
import { AlertTriangleIcon } from "lucide-react"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { checkStoreSyncHealth, type StoreSyncHealth } from "@/lib/live-refresh"
import { useTx } from "@/lib/i18n"

/**
 * Slave: peringatan bila dasbor/GR/penjualan jauh di bawah Nest
 * (SKU bisa sudah sync sementara laporan masih kosong).
 */
export function StoreSyncBanner() {
  const tx = useTx()
  const [health, setHealth] = React.useState<StoreSyncHealth | null>(null)

  React.useEffect(() => {
    if (!isLanSlaveDevice()) return
    let cancelled = false
    const refresh = () => {
      void checkStoreSyncHealth().then((h) => {
        if (!cancelled) setHealth(h)
      })
    }
    refresh()
    const id = window.setInterval(refresh, 60_000)
    window.addEventListener("starter:catalog-resync", refresh)
    window.addEventListener("starter:hydrated", refresh)
    window.addEventListener("starter:pos-sales-updated", refresh)
    return () => {
      cancelled = true
      window.clearInterval(id)
      window.removeEventListener("starter:catalog-resync", refresh)
      window.removeEventListener("starter:hydrated", refresh)
      window.removeEventListener("starter:pos-sales-updated", refresh)
    }
  }, [])

  if (!isLanSlaveDevice() || !health?.reportStale) return null

  return (
    <div
      role="status"
      className="flex items-start gap-2 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-950 dark:text-amber-100"
      data-testid="store-sync-banner"
    >
      <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {tx(
            "Store data on this PC is incomplete vs master",
            "Data toko di PC ini belum lengkap dibanding master",
          )}
        </p>
        <p className="text-xs opacity-90">
          SKU {health.local}/{health.remote ?? "?"} · GR {health.goodsReceiptsLocal}/
          {health.goodsReceiptsRemote ?? "?"} ·{" "}
          {tx("Sales", "Jual")} {health.salesLocal}/{health.salesRemote ?? "?"}.{" "}
          {tx(
            "On master: Settings → LAN Role → Publish store data. Then here: Re-sync all data.",
            "Di master: Pengaturan → Peran LAN → Publikasikan data toko. Lalu di sini: Ulang sync semua data.",
          )}{" "}
          <Link to="/settings" className="underline underline-offset-2">
            {tx("Open settings", "Buka pengaturan")}
          </Link>
        </p>
      </div>
    </div>
  )
}
