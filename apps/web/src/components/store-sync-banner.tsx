"use client"

import * as React from "react"
import { Link } from "react-router-dom"
import { AlertTriangleIcon, RefreshCwIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import {
  checkStoreSyncHealth,
  type StoreSyncHealth,
} from "@/lib/live-refresh"
import { runUnifiedStoreSync } from "@/lib/store-sync-now"
import { useTx } from "@/lib/i18n"
import { isCashierOnPos, subscribeCashierPresence } from "@/lib/cashier-presence"

const BANNER_MIN_GAP_MS = 60_000

/**
 * Slave: peringatan bila dasbor/GR/penjualan jauh di bawah Nest.
 * Satu tombol Sync (sama dengan Pengaturan → Peran LAN).
 */
export function StoreSyncBanner() {
  const tx = useTx()
  const onPos = React.useSyncExternalStore(subscribeCashierPresence, isCashierOnPos, () => false)
  const [health, setHealth] = React.useState<StoreSyncHealth | null>(null)
  const [busy, setBusy] = React.useState(false)

  React.useEffect(() => {
    if (!isLanSlaveDevice()) return
    let cancelled = false
    let lastRun = 0
    // #134: cek kesehatan = 3 request count + parse cache lokal → throttle minimal 60 dtk;
    // tidak dipicu per penjualan (interval 60 dtk sudah cukup menangkap selisih).
    const refresh = () => {
      const now = Date.now()
      if (now - lastRun < BANNER_MIN_GAP_MS) return
      lastRun = now
      void checkStoreSyncHealth().then((h) => {
        if (!cancelled) setHealth(h)
      })
    }
    refresh()
    const id = window.setInterval(refresh, BANNER_MIN_GAP_MS)
    window.addEventListener("starter:catalog-resync", refresh)
    window.addEventListener("starter:hydrated", refresh)
    return () => {
      cancelled = true
      window.clearInterval(id)
      window.removeEventListener("starter:catalog-resync", refresh)
      window.removeEventListener("starter:hydrated", refresh)
    }
  }, [])

  if (!isLanSlaveDevice() || !health?.reportStale) return null
  if (onPos && !health.stale) return null

  async function onSync() {
    setBusy(true)
    try {
      const result = await runUnifiedStoreSync({ quiet: false })
      if (result.ok) {
        toast.success(tx("Sync done", "Sync selesai"), {
          description: result.detail,
        })
      } else {
        toast.error(
          result.error ??
            tx("Sync failed — check LAN and master", "Sync gagal — cek LAN dan master"),
        )
      }
      setHealth(await checkStoreSyncHealth())
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : tx("Sync failed", "Sync gagal"),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      role="status"
      className="flex flex-wrap items-start gap-2 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-950 dark:text-amber-100"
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
            "Press Sync now, or wait for auto-sync. On master, ensure Sync now was run at least once.",
            "Tekan Sync sekarang, atau tunggu auto-sync. Di master, pastikan Sync sekarang sudah dijalankan minimal sekali.",
          )}{" "}
          <Link to="/settings" className="underline underline-offset-2">
            {tx("Open settings", "Buka pengaturan")}
          </Link>
        </p>
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="shrink-0 border-amber-600/50 bg-background/60"
        disabled={busy}
        onClick={() => void onSync()}
        data-testid="store-sync-banner-resync"
      >
        <RefreshCwIcon className={busy ? "size-3.5 animate-spin" : "size-3.5"} />
        {busy
          ? tx("Syncing…", "Menyinkronkan…")
          : tx("Sync now", "Sync sekarang")}
      </Button>
    </div>
  )
}
