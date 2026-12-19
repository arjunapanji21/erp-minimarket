import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { AppErrorBoundary } from '@/components/app-error-boundary'
import { purgeDemoStorageIfNeeded } from '@/lib/purge-demo-storage'
import { hydrateModules, setBusinessHydrationEnabled } from '@/lib/business-collections'
import { ERP_MODULES_CHANGED_EVENT, loadEnabledModules } from '@/lib/erp-modules'
import { ensureTrialStarted } from '@/lib/licensing/entitlements'
import {
  isBrowserServerOnly,
  isLanSlaveDevice,
  loadLanDeviceToken,
  reconcileLanRoleOnBoot,
} from '@/lib/lan-role-store'
import { installBrowserLoginGuard } from '@/lib/browser-login-guard'
import { activeLanUserSession } from '@/lib/lan-user-session'
import { isSetupCompleted } from '@/lib/setup-store'
import { probeMaster, probeUntilOnline, setLanStatus } from '@/lib/lan-status'

purgeDemoStorageIfNeeded()
// Klien server-only: katalog dibaca langsung dari master; buang sisa himpunan kerja sesi lalu.
void import('@/lib/inventory-remote').then((m) => m.resetRemoteCatalogWorkingSet())
ensureTrialStarted()
void reconcileLanRoleOnBoot(isSetupCompleted())
void import('@/lib/replica-sync').then((m) => m.startReplicaAutoSync())
void import('@/lib/app-window-title').then((m) => void m.applyAppWindowTitle())

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

function hasLocalCache(): boolean {
  try {
    return (
      localStorage.getItem('starter.auth.accounts') !== null ||
      localStorage.getItem('starter.inventory') !== null
    )
  } catch {
    return false
  }
}

function enabledModuleIds(): string[] {
  const enabled = loadEnabledModules()
  return Object.entries(enabled)
    .filter(([, on]) => on)
    .map(([id]) => id)
}

/** Boot hanya menunggu data inti (B30); modul aktif lain menyusul di latar belakang. */
let backgroundHydrate: Promise<void> = Promise.resolve()

/**
 * Boot cepat (N04/B30): probe master ≤1,5 dtk. Bila tak terjangkau, render
 * langsung dari cache lokal (banner offline). Bila terjangkau, tunggu hydrate
 * paling lama beberapa detik lalu render; sisanya lanjut di latar belakang.
 */
async function boot() {
  // Browser (ADR-014): no pairing, the login session is the only requirement. A page that
  // still shows a UI session but has lost the server session goes back to the login page.
  const browser = isBrowserServerOnly()
  if (browser) {
    installBrowserLoginGuard()
    if (!activeLanUserSession()) {
      const { clearSession, isAuthenticated } = await import('@/lib/auth')
      if (isAuthenticated()) clearSession()
    }
  }
  const slave = isLanSlaveDevice()
  // Slave yang belum dipasangkan tidak punya token: jangan hydrate (hindari 40+ respons 401).
  // Browser: without a login session every data request would be 401 — hydrate after login (full reload).
  const canHydrate = (!slave || Boolean(loadLanDeviceToken())) && (!browser || Boolean(activeLanUserSession()))
  let hydrate: Promise<void> = Promise.resolve()
  setBusinessHydrationEnabled(canHydrate)
  // Modul yang baru diaktifkan di Pengaturan → muat datanya saat itu juga.
  window.addEventListener(ERP_MODULES_CHANGED_EVENT, () => void hydrateModules(enabledModuleIds()))
  if (canHydrate) {
    if (slave) setLanStatus('connecting')
    // Short wait at boot; a slow master is re-probed (4 s) by auto-flush and counts as a reconnect.
    const reachable = await probeMaster(2_500)
    if (reachable) {
      const epoch = await import('@/lib/db-epoch-client')
      await epoch.reconcileDbEpochFromMaster()
      const live = await import('@/lib/live-refresh')
      const plan = await live.planBootSync()
      if (plan.mode === 'incremental') {
        // Hanya baris yang berubah. Jangan unduh ulang seluruh modul.
        hydrate = live.runIncrementalBootSync().then(() => undefined)
      } else {
        // Belum ada cursor: kasir = katalog jual, admin = dua koleksi.
        // Cursor toko disimpan setelah satu putaran batch, bukan di boot.
        hydrate = live.refreshLiveCollections().then(() => undefined)
      }
      await Promise.race([hydrate, sleep(hasLocalCache() ? 2500 : 6000)])
    } else if (!slave) {
      // Master: own API still starting (cold boot) — keep probing; "online" triggers the sync.
      void probeUntilOnline()
    }
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </StrictMode>,
  )

  void hydrate.then(() => backgroundHydrate).finally(async () => {
    try {
      window.dispatchEvent(new Event('starter:hydrated'))
      const { startPosAutoFlush } = await import('@/lib/pos-master-sync')
      startPosAutoFlush()
      // Hitungan stok opname yang belum terkirim (HP ditutup / sinyal putus) dikirim ulang otomatis.
      const { startStockCountAutoFlush } = await import('@/lib/stock-count-queue')
      startStockCountAutoFlush()
      const { startAutoStoreSync, scheduleUnifiedStoreSync } = await import(
        '@/lib/store-sync-now'
      )
      startAutoStoreSync()
      if (canHydrate) {
        const live = await import('@/lib/live-refresh')
        // Phase 3: stagger catch-up setelah first paint agar tidak bentrok render.
        const runCatchup = async () => {
          try {
            const catchup = await live.ensureCollectionsCaughtUp()
            if (!catchup.ok) {
              console.warn(
                `[boot] catch-up stale [${catchup.failed.join(',')}] — jadwalkan sync`,
              )
              scheduleUnifiedStoreSync('boot-stale-catalog')
            }
          } catch (error) {
            console.warn('[boot] ensure collections gagal:', error)
          }
          if (slave) {
            try {
              const health = await live.checkStoreSyncHealth()
              if (health.reportStale) {
                console.warn(
                  `[boot] store slave stale SKU ${health.local}/${health.remote} GR ${health.goodsReceiptsLocal}/${health.goodsReceiptsRemote} sales ${health.salesLocal}/${health.salesRemote} — sync batch sesuai role`,
                )
                scheduleUnifiedStoreSync('boot-stale')
              }
            } catch (error) {
              console.warn('[boot] store health/resync gagal:', error)
            }
            // Race: master mungkin baru reconcile kas setelah first paint — tarik ulang cash_bank.
            try {
              const { limitsSyncToCashierData } = await import('@/lib/sync-scope')
              if (!limitsSyncToCashierData()) {
                const { hydrateBusinessCollection } = await import('@/lib/business-collections')
                await sleep(2500)
                await hydrateBusinessCollection('cash_bank')
                await live.refreshLiveCollections()
              }
            } catch (error) {
              console.warn('[boot] deferred cash_bank hydrate gagal:', error)
            }
          } else {
            // Master: pastikan penjualan + kas laci slave ter-posting ke Kas & Bank (idempotent).
            try {
              // Master = SoT: pengaturan yang belum pernah sampai ke Nest didorong sekali.
              const { pushMasterSettingsIfNestEmpty } = await import('@/lib/business-collections')
              const pushedSettings = await pushMasterSettingsIfNestEmpty()
              if (pushedSettings.length > 0) {
                console.info(`[boot] pengaturan master didorong ke Nest: ${pushedSettings.join(',')}`)
              }
              const { hydratePosSalesFromMaster } = await import('@/lib/pos-master-sync')
              await hydratePosSalesFromMaster({ limit: 800 })
              // Flush sync Kas & Bank ke Nest agar browser LAN segera melihat saldo.
              try {
                const { flushBigStorage } = await import('@/lib/big-storage')
                await flushBigStorage(true)
              } catch {
                /* best-effort */
              }
              scheduleUnifiedStoreSync('boot-finance-reconcile')
            } catch (error) {
              console.warn('[boot] reconcile finance master gagal:', error)
            }
          }
        }
        const ric = (
          window as unknown as {
            requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
          }
        ).requestIdleCallback
        if (typeof ric === 'function') {
          ric(() => void runCatchup(), { timeout: 4000 })
        } else {
          await sleep(400)
          void runCatchup()
        }
        live.startLiveRefresh()
      }
      if (!slave) {
        const { publishMasterLicenseStatus } = await import('@/lib/licensing/master-license')
        void publishMasterLicenseStatus()
        const { startCloudPublishScheduler } = await import('@/lib/cloud-publish-scheduler')
        startCloudPublishScheduler()
      }
    } catch {
      /* ignore */
    }
  })
}

void boot()
