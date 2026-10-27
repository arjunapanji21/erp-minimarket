import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { purgeDemoStorageIfNeeded } from '@/lib/purge-demo-storage'
import { hydrateAllBusinessCollections } from '@/lib/business-collections'
import { ensureTrialStarted } from '@/lib/licensing/entitlements'

purgeDemoStorageIfNeeded()
ensureTrialStarted()

async function boot() {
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

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void boot()
