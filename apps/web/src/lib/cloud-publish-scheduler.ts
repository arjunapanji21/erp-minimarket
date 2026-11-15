/**
 * Unggah snapshot owner dari PC master tanpa mengganggu kasir.
 * - Tiap 30 menit bila data berubah (snapshot saja, tanpa file Drive).
 * - Saat shift baru tertutup utuh di master: snapshot + satu backup Drive.
 * - Shift dengan nota yang belum lengkap: snapshot saja.
 */

import { isCashierMidSale } from "@/lib/cashier-presence"
import { loadCloudRelaySettings } from "@/lib/cloud-relay-store"
import { publishAndBackup, publishToCloud } from "@/lib/cloud-publish"
import { syncOwnerCloud } from "@/lib/owner-cloud-sync"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { businessDate } from "@/lib/business-day"
import { listPublishedItems } from "@/lib/inventory-store"
import { loadPosSales } from "@/lib/pos-sales-store"
import { loadShiftHistory } from "@/lib/pos-security-store"
import { fetchMasterShiftLedger } from "@/lib/pos-master-sync"
import { summarizeLiquidity, loadCashBankStore } from "@/lib/cash-bank-store"
import { loadCurrencySettings } from "@/lib/currency-settings"

const INTERVAL_MS = 30 * 60_000
const SHIFT_POLL_MS = 60_000
const DEBOUNCE_MS = 60_000
const MAX_WAIT_MS = 3 * 60_000
const STATUS_KEY = "starter.cloud.publish-status"
const SEEN_KEY = "starter.cloud.seen-shifts"
const FP_KEY = "starter.cloud.publish-fp"
export const CLOUD_PUBLISH_STATUS_EVENT = "starter:cloud-publish-status"

export type CloudPublishStatus = {
  lastOkAt: string | null
  lastError: string | null
  lastMode: "interval" | "shift" | "manual" | null
  backedUp: boolean
}

type Pending = {
  mode: "interval" | "shift"
  backup: boolean
  firstAt: number
}

let started = false
let running = false
let pending: Pending | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let seenSeeded = false

export function loadCloudPublishStatus(): CloudPublishStatus {
  try {
    const raw = JSON.parse(localStorage.getItem(STATUS_KEY) ?? "null") as CloudPublishStatus | null
    if (raw && typeof raw === "object") return raw
  } catch {
    /* ignore */
  }
  return { lastOkAt: null, lastError: null, lastMode: null, backedUp: false }
}

function saveStatus(next: CloudPublishStatus): void {
  try {
    localStorage.setItem(STATUS_KEY, JSON.stringify(next))
    window.dispatchEvent(new Event(CLOUD_PUBLISH_STATUS_EVENT))
  } catch {
    /* ignore */
  }
}

export function noteManualCloudPublish(ok: boolean, message?: string): void {
  const prev = loadCloudPublishStatus()
  saveStatus({
    lastOkAt: ok ? new Date().toISOString() : prev.lastOkAt,
    lastError: ok ? null : message || "Publish gagal",
    lastMode: "manual",
    backedUp: ok,
  })
}

/** Sidik data lokal. Sama → tidak perlu mengunggah. */
export function cloudSnapshotFingerprint(): string {
  const sales = loadPosSales()
  let lastSale = ""
  let todayCount = 0
  const today = businessDate(new Date())
  for (const sale of sales) {
    if (sale.completedAt > lastSale) lastSale = sale.completedAt
    if (businessDate(new Date(sale.completedAt)) === today) todayCount += 1
  }
  const shifts = loadShiftHistory()
  let lastShift = ""
  for (const shift of shifts) {
    if (shift.closedAt > lastShift) lastShift = shift.closedAt
  }
  let qty = 0
  const items = listPublishedItems()
  for (const item of items) qty += Number(item.quantity) || 0
  const cash = summarizeLiquidity(
    loadCashBankStore().accounts,
    loadCurrencySettings().code,
  )
  return [
    sales.length,
    todayCount,
    lastSale,
    shifts.length,
    lastShift,
    items.length,
    Math.round(qty),
    Math.round(cash.combinedTotal),
  ].join("|")
}

function readSeen(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]") as string[]
    return new Set(Array.isArray(raw) ? raw : [])
  } catch {
    return new Set()
  }
}

function writeSeen(ids: Set<string>): void {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...ids].slice(-400)))
  } catch {
    /* ignore */
  }
}

function relayReady(): boolean {
  if (typeof window === "undefined") return false
  if (isLanSlaveDevice()) return false
  const settings = loadCloudRelaySettings()
  return Boolean(settings.baseUrl.trim() && settings.publishSecret.trim())
}

function arm(waitMs: number): void {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void runPending()
  }, waitMs)
}

function schedule(mode: "interval" | "shift", backup: boolean): void {
  if (!relayReady()) return
  const now = Date.now()
  if (!pending) pending = { mode, backup, firstAt: now }
  else {
    pending.backup = pending.backup || backup
    if (mode === "shift") pending.mode = "shift"
  }
  const elapsed = now - pending.firstAt
  arm(elapsed >= MAX_WAIT_MS ? 0 : DEBOUNCE_MS)
}

async function runPending(): Promise<void> {
  const job = pending
  pending = null
  if (!job || running || !relayReady()) return
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    pending = job
    return
  }
  if (isCashierMidSale()) {
    pending = job
    arm(20_000)
    return
  }
  running = true
  try {
    if (job.mode === "shift") {
      try {
        const { hydratePosSalesFromMaster } = await import("@/lib/pos-master-sync")
        await hydratePosSalesFromMaster()
      } catch {
        /* snapshot memakai cache yang ada */
      }
    }
    const fp = cloudSnapshotFingerprint()
    const previous = localStorage.getItem(FP_KEY)
    if (fp === previous && job.mode === "interval") {
      const deltaError = await syncOwnerCloud("interval")
      const previousStatus = loadCloudPublishStatus()
      saveStatus({
        ...previousStatus,
        lastError: deltaError,
        lastMode: "interval",
      })
      return
    }
    const published = job.backup
      ? await publishAndBackup()
      : {
          publish: await publishToCloud(),
          backup: { ok: true as const, publishedAt: new Date().toISOString() },
        }
    const result = published
    if (result.publish.ok) {
      localStorage.setItem(FP_KEY, fp)
      const deltaError = await syncOwnerCloud(job.mode === "shift" ? "shift" : "interval")
      saveStatus({
        lastOkAt: result.publish.publishedAt,
        lastError: deltaError || (result.backup.ok ? null : result.backup.message),
        lastMode: job.mode,
        backedUp: job.backup && result.backup.ok,
      })
    } else {
      saveStatus({
        ...loadCloudPublishStatus(),
        lastError: result.publish.message,
        lastMode: job.mode,
      })
      pending = job
      arm(INTERVAL_MS)
    }
  } catch (error) {
    saveStatus({
      ...loadCloudPublishStatus(),
      lastError: error instanceof Error ? error.message : "Publish gagal",
      lastMode: job.mode,
    })
  } finally {
    running = false
    if (pending && !timer) arm(DEBOUNCE_MS)
  }
}

async function pollShifts(): Promise<void> {
  if (!relayReady() || isCashierMidSale()) return
  const ledger = await fetchMasterShiftLedger(40)
  if (!ledger) return
  const ids = ledger.closed.map((row) => row.id).filter(Boolean)
  const seen = readSeen()
  if (!seenSeeded && seen.size === 0) {
    seenSeeded = true
    writeSeen(new Set(ids))
    return
  }
  seenSeeded = true
  const fresh = ledger.closed.filter((row) => row.id && !seen.has(row.id))
  for (const id of ids) seen.add(id)
  writeSeen(seen)
  if (fresh.length === 0) return
  // Backup JSON ke Drive dihentikan: GAS hanya publish katalog publik.
  // Backup database penuh ke S3 dijalankan backend (06:00 & 18:00 WIB).
  schedule("shift", false)
}

export function startCloudPublishScheduler(): void {
  if (started || typeof window === "undefined") return
  started = true
  window.setInterval(() => {
    if (!relayReady() || isCashierMidSale()) return
    schedule("interval", false)
  }, INTERVAL_MS)
  window.setInterval(() => {
    void pollShifts()
  }, SHIFT_POLL_MS)
  window.addEventListener("online", () => {
    if (pending) arm(2_000)
    else schedule("interval", false)
  })
  window.setTimeout(() => {
    void pollShifts()
    if (relayReady()) schedule("interval", false)
  }, 45_000)
}
