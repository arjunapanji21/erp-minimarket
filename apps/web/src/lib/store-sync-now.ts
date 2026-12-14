/**
 * Satu aksi "Sync" untuk klien: dorong antrean lokal + tarik/publish SoT.
 * Master → Nest (agar slave bisa unduh); Slave → push outbox + pull dari master.
 * Auto-sync memanggil jalur yang sama di background.
 */

import { isLanSlaveDevice, resolveLanDeviceRole } from "@/lib/lan-role-store"
import { limitsSyncToCashierData } from "@/lib/sync-scope"
import {
  endHeavyWork,
  scheduleBackgroundTask,
  startHeavyWork,
  updateHeavyWork,
  yieldToUi,
} from "@/lib/heavy-work"

/** " Penyebab: …" when items are still waiting, so the toast says why (empty otherwise). */
async function outboxReasonSuffix(remaining: number): Promise<string> {
  if (remaining <= 0) return ""
  const { loadOutboxFailureSummary, outboxFailureReportText } = await import("@/lib/pos-outbox-failure-log")
  const text = outboxFailureReportText(loadOutboxFailureSummary())
  return text ? ` ${text}.` : ""
}

export type UnifiedSyncResult = {
  ok: boolean
  role: "master" | "slave" | "unset"
  requeued: number
  outboxRemaining: number
  detail: string
  error?: string
}

let syncRunning = false

/** "Sync sekarang" is running (read by the update installer). */
export function isUnifiedStoreSyncRunning(): boolean {
  return syncRunning
}

/**
 * Sync sekarang (satu tombol). Aman dipanggil berulang — bentrok digabung.
 */
export async function runUnifiedStoreSync(opts?: {
  /** true = tanpa toast berat berlebihan (auto background). */
  quiet?: boolean
  /** Retry held outbox items now even when quiet (sync requested by the master's button). */
  forceOutbox?: boolean
}): Promise<UnifiedSyncResult> {
  if (syncRunning) {
    return {
      ok: true,
      role: resolveLanDeviceRole(),
      requeued: 0,
      outboxRemaining: 0,
      detail: "Sync masih berjalan",
    }
  }
  syncRunning = true
  const quiet = opts?.quiet === true
  const role = resolveLanDeviceRole()
  const cashierScope = limitsSyncToCashierData()
  const workId = quiet
    ? ""
    : startHeavyWork({
        title: "Sinkronisasi data",
        detail: cashierScope
          ? "Memperbarui harga dan stok — transaksi kasir tetap jalan…"
          : role === "slave"
            ? "Mengirim penjualan ke master & mengunduh satu batch data toko…"
            : "Mengirim antrean & mempublikasikan data toko ke server lokal…",
        percent: 0,
      })

  try {
    const { reconcileDbEpochFromMaster, snapshotsMayPush } = await import("@/lib/db-epoch-client")
    const epoch = await reconcileDbEpochFromMaster()
    const {
      posOutboxAutoRetryableDeadCount,
      posOutboxDeadCount,
      posOutboxPendingCount,
      requeuePosDeadLetters,
      flushPosOutbox,
    } = await import("@/lib/pos-master-sync")

    let requeued = 0
    // Auto (quiet) hanya mengulang dead letter non-permanen; tombol manual mengulang semua (#253 A4).
    const deadToRequeue = quiet ? posOutboxAutoRetryableDeadCount() : posOutboxDeadCount()
    if (deadToRequeue > 0) {
      if (!quiet) {
        updateHeavyWork(workId, {
          detail: "Menyiapkan ulang item gagal…",
          percent: 8,
        })
      }
      requeued = await requeuePosDeadLetters({ quiet: true, flush: true, onlyAutoRetryable: quiet })
      await yieldToUi()
    } else if (posOutboxPendingCount() > 0) {
      if (!quiet) {
        updateHeavyWork(workId, {
          detail: "Mengirim antrean POS…",
          percent: 15,
        })
      }
      // Manual button: held items are retried now, not at their scheduled retry time.
      await flushPosOutbox({ maxItems: 25, deferPostSync: true, force: !quiet || opts?.forceOutbox === true })
      await yieldToUi()
    }

    if (role === "slave" || isLanSlaveDevice()) {
      // Push first: rows saved on this PC (items, GR, stock) that the master has not confirmed.
      try {
        const { resumePendingCollectionSyncs } = await import("@/lib/business-collections")
        await resumePendingCollectionSyncs({ force: !quiet })
      } catch (error) {
        console.warn("[sync] kirim ulang antrean data gagal:", error)
      }
      if (limitsSyncToCashierData()) {
        const { forceFullResyncFromMaster } = await import("@/lib/live-refresh")
        const pull = await forceFullResyncFromMaster()
        const remaining = posOutboxPendingCount()
        const detail =
          (pull.error ??
            `Harga & stok diperbarui · antrean tersisa ${remaining} · SKU ${pull.inventoryLocal}`) +
          (await outboxReasonSuffix(remaining))
        if (!quiet) {
          endHeavyWork(workId, {
            ok: pull.ok,
            title: pull.ok ? "Sync kasir selesai" : "Sync kasir belum lengkap",
            detail,
          })
        }
        return {
          ok: pull.ok,
          role: "slave",
          requeued,
          outboxRemaining: remaining,
          detail,
          error: pull.ok ? undefined : pull.error,
        }
      }
      if (!quiet) {
        updateHeavyWork(workId, {
          detail: "Mengunduh data dari master…",
          percent: 35,
        })
      }
      const { forceFullResyncFromMaster } = await import("@/lib/live-refresh")
      const pull = await forceFullResyncFromMaster({ incremental: quiet })
      const remaining = posOutboxPendingCount()
      if (!pull.ok) {
        const err = pull.error ?? "Unduh dari master gagal"
        if (!quiet) {
          endHeavyWork(workId, { ok: false, title: "Sync gagal", detail: err })
        }
        return {
          ok: false,
          role: "slave",
          requeued,
          outboxRemaining: remaining,
          detail: err,
          error: err,
        }
      }
      const detail = `Batch data toko · antrean tersisa ${remaining} · SKU ${pull.inventoryLocal}. Batch berikutnya berjalan otomatis.${await outboxReasonSuffix(remaining)}`
      if (!quiet) {
        endHeavyWork(workId, { ok: true, title: "Batch sync", detail })
      }
      return {
        ok: true,
        role: "slave",
        requeued,
        outboxRemaining: remaining,
        detail,
      }
    }

    // Master: Nest penuh + cache kosong (impor/restore) → unduh koleksi kritis dulu.
    if (!quiet) {
      updateHeavyWork(workId, {
        detail: "Menyelaraskan data dengan database master…",
        percent: 35,
      })
    }
    try {
      const { ensureCollectionsCaughtUp } = await import("@/lib/live-refresh")
      const catchup = await ensureCollectionsCaughtUp()
      if (!catchup.ok) {
        const remaining = posOutboxPendingCount()
        const detail = `Data lokal masih kurang (${catchup.failed.join(", ") || "kritis"}). Coba Sync lagi.`
        if (!quiet) {
          endHeavyWork(workId, { ok: false, title: "Data belum lengkap", detail })
        }
        // Jangan publish snapshot lokal kosong — bisa menimpa Nest setelah impor.
        return {
          ok: false,
          role: "master",
          requeued,
          outboxRemaining: remaining,
          detail,
          error: detail,
        }
      }
    } catch (error) {
      console.warn("[sync] catch-up master gagal:", error)
      const remaining = posOutboxPendingCount()
      const detail =
        "Gagal menyelaraskan data lokal dengan database master. Coba Sync lagi — publikasi ditahan."
      if (!quiet) {
        endHeavyWork(workId, { ok: false, title: "Data belum lengkap", detail })
      }
      return {
        ok: false,
        role: "master",
        requeued,
        outboxRemaining: remaining,
        detail,
        error: detail,
      }
    }

    // Master: publikasikan SoT ke Nest agar slave bisa pull.
    if (!quiet) {
      updateHeavyWork(workId, {
        detail: "Mempublikasikan katalog & dokumen ke server lokal…",
        percent: 55,
      })
    }
    if (!epoch.ok || !snapshotsMayPush()) {
      const remaining = posOutboxPendingCount()
      const detail = "Epoch master belum cocok — snapshot lokal tidak dikirim. Nota di antrean tetap dicoba."
      if (!quiet) {
        endHeavyWork(workId, { ok: false, title: "Sync ditahan", detail })
      }
      return {
        ok: false,
        role: "master",
        requeued,
        outboxRemaining: remaining,
        detail,
        error: detail,
      }
    }
    const { publishMasterStoreToNest } = await import("@/lib/master-publish")
    const pub = await publishMasterStoreToNest({ includeArchiveSales: true })
    // Pastikan live cursor tetap segar.
    try {
      const { refreshLiveCollections } = await import("@/lib/live-refresh")
      await refreshLiveCollections()
    } catch {
      /* best-effort */
    }
    // Manual button: every cashier PC syncs too (they see the request on their next poll).
    let slavesAsked = false
    if (!quiet) {
      const { requestSlaveSync } = await import("@/lib/master-sync-request")
      slavesAsked = await requestSlaveSync()
    }
    const remaining = posOutboxPendingCount()
    const detail = `Master sync OK · ${pub.collectionsQueued} koleksi · arsip ${pub.archiveOk} · antrean ${remaining}${slavesAsked ? " · PC kasir diminta sinkron" : ""}`
    if (!quiet) {
      endHeavyWork(workId, { ok: true, title: "Sync selesai", detail })
    }
    return {
      ok: true,
      role: "master",
      requeued,
      outboxRemaining: remaining,
      detail,
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    if (!quiet && workId) {
      endHeavyWork(workId, { ok: false, title: "Sync gagal", detail: msg })
    }
    return {
      ok: false,
      role,
      requeued: 0,
      outboxRemaining: 0,
      detail: msg,
      error: msg,
    }
  } finally {
    syncRunning = false
  }
}

/** Jadwalkan sync penuh di background (auto / setelah offline). */
export function scheduleUnifiedStoreSync(reason = "auto"): void {
  scheduleBackgroundTask(`unified-store-sync:${reason}`, async () => {
    await runUnifiedStoreSync({ quiet: true })
  })
}

let autoStarted = false
const AUTO_SYNC_MS = 120_000

/**
 * Auto-sync latar belakang: outbox/dead-letter, unduh slave bila stale,
 * publikasi master bila Nest belum lengkap — tanpa tombol.
 */
export function startAutoStoreSync(): void {
  if (autoStarted || typeof window === "undefined") return
  autoStarted = true

  const tick = () => {
    if (document.visibilityState === "hidden") return
    void (async () => {
      try {
        const { getLanStatus } = await import("@/lib/lan-status")
        if (getLanStatus() === "offline") return
        const {
          posOutboxAutoRetryableDeadCount,
          posOutboxPendingCount,
        } = await import("@/lib/pos-master-sync")
        if (posOutboxAutoRetryableDeadCount() > 0 || posOutboxPendingCount() > 0) {
          scheduleUnifiedStoreSync("outbox")
          return
        }
        if (isLanSlaveDevice()) {
          const { limitsSyncToCashierData } = await import("@/lib/sync-scope")
          scheduleUnifiedStoreSync(limitsSyncToCashierData() ? "cashier" : "store-chunk")
          return
        }
        const { checkStoreSyncHealth } = await import("@/lib/live-refresh")
        const health = await checkStoreSyncHealth()
        if (health.reportStale) {
          scheduleUnifiedStoreSync(
            isLanSlaveDevice() ? "stale-slave" : "stale-master",
          )
        }
      } catch {
        /* quiet */
      }
    })()
  }

  window.setInterval(tick, AUTO_SYNC_MS)
  window.addEventListener("online", () => scheduleUnifiedStoreSync("online"))
  void import("@/lib/lan-status").then(({ LAN_RECONNECTED_EVENT }) => {
    window.addEventListener(LAN_RECONNECTED_EVENT, () =>
      scheduleUnifiedStoreSync("reconnect"),
    )
  })
  // Sedikit jeda setelah boot agar tidak bentrok hydrate awal.
  window.setTimeout(tick, 45_000)
}
