import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { purgeDemoStorageIfNeeded } from '@/lib/purge-demo-storage'
import { hydrateAllBusinessCollections } from '@/lib/business-collections'
import { ensureTrialStarted } from '@/lib/licensing/entitlements'
import { isLanSlaveDevice, loadLanDeviceToken } from '@/lib/lan-role-store'
import { probeMaster, setLanStatus } from '@/lib/lan-status'

purgeDemoStorageIfNeeded()
ensureTrialStarted()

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

async function hydrateFromMaster() {
  try {
    await hydrateAllBusinessCollections()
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
  if (canHydrate) {
    if (slave) setLanStatus('connecting')
    const reachable = await probeMaster(1500)
    if (reachable) {
      hydrate = hydrateFromMaster()
      await Promise.race([hydrate, sleep(hasLocalCache() ? 2500 : 6000)])
    }
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )

  void hydrate.finally(async () => {
    try {
      window.dispatchEvent(new Event('starter:hydrated'))
      const { startPosAutoFlush } = await import('@/lib/pos-master-sync')
      startPosAutoFlush()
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
