import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { AppErrorBoundary } from '@/components/app-error-boundary'
import { purgeDemoStorageIfNeeded } from '@/lib/purge-demo-storage'
import { CORE_MODULE, hydrateModules, setBusinessHydrationEnabled } from '@/lib/business-collections'
import { ERP_MODULES_CHANGED_EVENT, loadEnabledModules } from '@/lib/erp-modules'
import { ensureTrialStarted } from '@/lib/licensing/entitlements'
import { isLanSlaveDevice, loadLanDeviceToken, reconcileLanRoleOnBoot } from '@/lib/lan-role-store'
import { isSetupCompleted } from '@/lib/setup-store'
import { probeMaster, setLanStatus } from '@/lib/lan-status'

purgeDemoStorageIfNeeded()
ensureTrialStarted()
void reconcileLanRoleOnBoot(isSetupCompleted())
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

async function hydrateFromMaster() {
  try {
    await hydrateModules([CORE_MODULE])
    backgroundHydrate = hydrateModules(enabledModuleIds()).catch((error) => {
      console.warn('[boot] hydrate modul gagal — pakai cache lokal:', error)
    })
  } catch (error) {
    console.warn('[boot] hydrate Nest gagal — pakai cache lokal:', error)
  }
  try {
    const { hydratePosSalesFromMaster } = await import('@/lib/pos-master-sync')
    await hydratePosSalesFromMaster()
  } catch (error) {
    console.warn('[boot] hydrate POS sales gagal — pakai ledger lokal:', error)
  }
}

/**
 * Boot cepat (N04/B30): probe master ≤1,5 dtk. Bila tak terjangkau, render
 * langsung dari cache lokal (banner offline). Bila terjangkau, tunggu hydrate
 * paling lama beberapa detik lalu render; sisanya lanjut di latar belakang.
 */
async function boot() {
  const slave = isLanSlaveDevice()
  // Slave yang belum dipasangkan tidak punya token: jangan hydrate (hindari 40+ respons 401).
  const canHydrate = !slave || Boolean(loadLanDeviceToken())
  let hydrate: Promise<void> = Promise.resolve()
  setBusinessHydrationEnabled(canHydrate)
  // Modul yang baru diaktifkan di Pengaturan → muat datanya saat itu juga.
  window.addEventListener(ERP_MODULES_CHANGED_EVENT, () => void hydrateModules(enabledModuleIds()))
  if (canHydrate) {
    if (slave) setLanStatus('connecting')
    const reachable = await probeMaster(1500)
    if (reachable) {
      const live = await import('@/lib/live-refresh')
      const plan = await live.planBootSync()
      if (plan.mode === 'incremental') {
        // Katalog/promo/member: hanya baris berubah; koleksi lain hydrate seperti biasa.
        void live.runIncrementalBootSync()
        hydrate = hydrateFromMaster()
      } else {
        hydrate = hydrateFromMaster().then(() => live.commitFullBootSync(plan.primed))
      }
      await Promise.race([hydrate, sleep(hasLocalCache() ? 2500 : 6000)])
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
      const { startAutoStoreSync, scheduleUnifiedStoreSync } = await import(
        '@/lib/store-sync-now'
      )
      startAutoStoreSync()
      if (canHydrate) {
        const live = await import('@/lib/live-refresh')
        // Slave: bila katalog lokal jauh lebih sedikit dari Nest, unduh ulang sekali otomatis.
        if (slave) {
          try {
            const health = await live.checkStoreSyncHealth()
            if (health.reportStale) {
              console.warn(
                `[boot] store slave stale SKU ${health.local}/${health.remote} GR ${health.goodsReceiptsLocal}/${health.goodsReceiptsRemote} sales ${health.salesLocal}/${health.salesRemote} — force full resync`,
              )
              scheduleUnifiedStoreSync('boot-stale')
            }
          } catch (error) {
            console.warn('[boot] store health/resync gagal:', error)
          }
        }
        live.startLiveRefresh()
      }
      if (!slave) {
        const { publishMasterLicenseStatus } = await import('@/lib/licensing/master-license')
        void publishMasterLicenseStatus()
      }
    } catch {
      /* ignore */
    }
  })
}

void boot()
