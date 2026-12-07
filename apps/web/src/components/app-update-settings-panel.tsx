import { useEffect, useState } from "react"
import { DownloadIcon } from "lucide-react"
import { Button } from "@starter/ui/button"
import {
  canRunAppUpdater,
  checkForAppUpdate,
  getAppUpdateSnapshot,
  installAvailableUpdate,
  subscribeAppUpdate,
  type AppUpdateSnapshot,
} from "@/lib/app-update"
import { appUpdateInstallBlock, type UpdateInstallBlock } from "@/lib/app-update-policy"
import { isCashierMidSale, isSaleSaving, subscribeCashierPresence } from "@/lib/cashier-presence"
import { isPosOutboxFlushing, POS_OUTBOX_EVENT, posOutboxPendingCount } from "@/lib/pos-master-sync"
import { peekActiveShift, POS_SHIFT_EVENT } from "@/lib/pos-security-store"
import { isUnifiedStoreSyncRunning } from "@/lib/store-sync-now"

/** Items in the POS cart saved on this device (the POS page keeps it across screens). */
function storedCartItems(): number {
  try {
    const parsed = JSON.parse(localStorage.getItem("starter.pos-cart") ?? "[]") as unknown
    return Array.isArray(parsed) ? parsed.length : 0
  } catch {
    return 0
  }
}

function readBlock(): UpdateInstallBlock {
  return appUpdateInstallBlock({
    cartItems: Math.max(storedCartItems(), isCashierMidSale() ? 1 : 0),
    saleSaving: isSaleSaving(),
    syncRunning: isPosOutboxFlushing() || isUnifiedStoreSyncRunning(),
    shiftOpen: peekActiveShift() != null,
    pendingOutbox: posOutboxPendingCount(),
  })
}

function useInstallBlock(): UpdateInstallBlock {
  const [block, setBlock] = useState<UpdateInstallBlock>({ ok: true })
  useEffect(() => {
    const refresh = () => setBlock(readBlock())
    refresh()
    window.addEventListener(POS_SHIFT_EVENT, refresh)
    window.addEventListener(POS_OUTBOX_EVENT, refresh)
    const unsubscribe = subscribeCashierPresence(refresh)
    // Sync has no event: poll calmly while this panel is open.
    const timer = window.setInterval(refresh, 2_000)
    return () => {
      window.removeEventListener(POS_SHIFT_EVENT, refresh)
      window.removeEventListener(POS_OUTBOX_EVENT, refresh)
      unsubscribe()
      window.clearInterval(timer)
    }
  }, [])
  return block
}

export function AppUpdateSettingsPanel() {
  const desktop = canRunAppUpdater()
  const [update, setUpdate] = useState<AppUpdateSnapshot>(getAppUpdateSnapshot)
  const [version, setVersion] = useState(update.currentVersion)
  const [confirming, setConfirming] = useState(false)
  const [installError, setInstallError] = useState("")
  const block = useInstallBlock()

  useEffect(() => subscribeAppUpdate(() => setUpdate(getAppUpdateSnapshot())), [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      let next = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : ""
      if (desktop) {
        try {
          const { getVersion } = await import("@tauri-apps/api/app")
          next = await getVersion()
        } catch {
          /* versi yang tertanam saat build */
        }
      }
      if (!cancelled && next) setVersion(next)
    })()
    return () => {
      cancelled = true
    }
  }, [desktop])

  // Buka tab Pembaruan → periksa ulang (jangan andalkan hasil diam saat boot).
  useEffect(() => {
    if (!desktop) return
    void checkForAppUpdate()
  }, [desktop])

  useEffect(() => {
    if (update.currentVersion) setVersion(update.currentVersion)
  }, [update.currentVersion])

  useEffect(() => {
    setConfirming(false)
  }, [update.nextVersion, update.phase])

  const busy = update.phase === "checking" || update.phase === "installing"
  const shownVersion = version || update.currentVersion || "—"

  async function onCheck() {
    setInstallError("")
    await checkForAppUpdate()
  }

  async function onInstall() {
    setInstallError("")
    const result = await installAvailableUpdate(readBlock)
    if (!result.ok) setInstallError(result.reason)
  }

  return (
    <div className="max-w-xl space-y-4" data-testid="app-update-panel">
      <div>
        <h2 className="text-lg font-medium">Pembaruan aplikasi</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Pasang dulu di PC master, lalu di setiap PC kasir. Data toko di %APPDATA%\LUNAKERAS ERP
          tidak dihapus.
        </p>
      </div>

      <p className="text-sm">
        Versi terpasang: <span className="font-medium tabular-nums">{shownVersion}</span>
      </p>

      {desktop ? null : (
        <p className="text-muted-foreground text-sm">
          Pemeriksaan dan pemasangan pembaruan hanya berjalan di aplikasi desktop Windows.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={!desktop || busy} onClick={() => void onCheck()}>
          <DownloadIcon className="size-4" />
          Periksa pembaruan
        </Button>
      </div>

      {update.phase === "checking" ? (
        <p className="text-muted-foreground text-sm">Sedang memeriksa pembaruan…</p>
      ) : null}

      {update.phase === "current" ? (
        <p className="text-sm">Aplikasi sudah versi terbaru.</p>
      ) : null}

      {update.phase === "error" && update.error ? (
        <p className="text-sm text-red-700 dark:text-red-300">{update.error}</p>
      ) : null}

      {update.phase === "available" || update.phase === "installing" ? (
        <div className="space-y-3 rounded-lg border p-3">
          <p className="text-sm">
            Versi baru: <span className="font-medium tabular-nums">{update.nextVersion}</span>
          </p>
          <div>
            <p className="text-sm font-medium">Catatan perubahan</p>
            <pre className="text-muted-foreground mt-1 whitespace-pre-wrap font-sans text-sm">
              {update.notes || "Tidak ada catatan perubahan."}
            </pre>
          </div>

          {block.warnings?.length ? (
            <p className="text-muted-foreground text-sm" data-testid="app-update-warnings">
              {block.warnings.join(" ")}
            </p>
          ) : null}
          {block.ok ? null : (
            <p className="text-sm text-amber-800 dark:text-amber-200" data-testid="app-update-block">
              {block.reason}
            </p>
          )}

          {confirming ? (
            <div className="space-y-2">
              <p className="text-sm">
                Aplikasi akan tertutup sebentar lalu terbuka lagi. Data toko di komputer ini tetap
                ada. Lanjutkan?
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={busy || !block.ok} onClick={() => void onInstall()}>
                  Ya, pasang sekarang
                </Button>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
                  Batal
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              disabled={busy || !block.ok}
              onClick={() => setConfirming(true)}
            >
              Pasang dan mulai ulang
            </Button>
          )}

          {update.phase === "installing" ? (
            <p className="text-muted-foreground text-sm">
              Mengunduh dan memasang pembaruan. Jangan matikan komputer.
            </p>
          ) : null}
        </div>
      ) : null}

      {installError ? <p className="text-sm text-red-700 dark:text-red-300">{installError}</p> : null}
    </div>
  )
}
