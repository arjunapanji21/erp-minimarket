import { useEffect, useState } from "react"
import { isBrowserServerOnly, isLanSlaveDevice } from "@/lib/lan-role-store"
import {
  CLOCK_SKEW_EVENT,
  clockSkewMessage,
  getLanStatus,
  getMasterClockSkewMs,
  LAN_STATUS_EVENT,
  type LanStatus,
} from "@/lib/lan-status"
import { getLastLiveRefreshOkAt, LIVE_REFRESH_EVENT, LIVE_STALE_AFTER_MS } from "@/lib/live-refresh"
import { POS_OUTBOX_EVENT, posOutboxDeadCount, posOutboxPendingCount } from "@/lib/pos-master-sync"
import {
  loadOutboxFailureSummary,
  outboxRejectionBannerText,
  POS_OUTBOX_FAILURE_EVENT,
} from "@/lib/pos-outbox-failure-log"

/**
 * Banner LAN (N04 / #69):
 * - Slave EXE: offline + antrean outbox + skew jam
 * - Browser server-only: offline = blok tulis (tanpa janji antrean lokal)
 */
export function LanStatusBanner() {
  const [status, setStatus] = useState<LanStatus>(() => getLanStatus())
  const [pending, setPending] = useState(() => posOutboxPendingCount())
  const [dead, setDead] = useState(() => posOutboxDeadCount())
  const [skew, setSkew] = useState<number | null>(() => getMasterClockSkewMs())
  const [lastOk, setLastOk] = useState(() => getLastLiveRefreshOkAt())
  const [failure, setFailure] = useState(() => loadOutboxFailureSummary())
  const [now, setNow] = useState(() => Date.now())
  const browserOnly = isBrowserServerOnly()
  useEffect(() => {
    const onRefresh = () => {
      setLastOk(getLastLiveRefreshOkAt())
      setNow(Date.now())
    }
    window.addEventListener(LIVE_REFRESH_EVENT, onRefresh)
    // Hitung ulang umur data tiap menit agar banner usang muncul tanpa menunggu event.
    const tickId = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => {
      window.removeEventListener(LIVE_REFRESH_EVENT, onRefresh)
      window.clearInterval(tickId)
    }
  }, [])
  useEffect(() => {
    const refresh = () => {
      setStatus(getLanStatus())
      setPending(posOutboxPendingCount())
      setDead(posOutboxDeadCount())
      setSkew(getMasterClockSkewMs())
      setFailure(loadOutboxFailureSummary())
    }
    window.addEventListener(LAN_STATUS_EVENT, refresh)
    window.addEventListener(POS_OUTBOX_EVENT, refresh)
    window.addEventListener(POS_OUTBOX_FAILURE_EVENT, refresh)
    window.addEventListener(CLOCK_SKEW_EVENT, refresh)
    return () => {
      window.removeEventListener(LAN_STATUS_EVENT, refresh)
      window.removeEventListener(POS_OUTBOX_EVENT, refresh)
      window.removeEventListener(POS_OUTBOX_FAILURE_EVENT, refresh)
      window.removeEventListener(CLOCK_SKEW_EVENT, refresh)
    }
  }, [])
  if (!isLanSlaveDevice() && !browserOnly) return null
  const clockWarning = status === "online" ? clockSkewMessage(skew) : null
  const queued = !browserOnly && (pending > 0 || dead > 0)
  const stale = lastOk > 0 && now - lastOk > LIVE_STALE_AFTER_MS
  const updatedAt = lastOk > 0
    ? new Date(lastOk).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
    : null
  if (status !== "offline" && status !== "connecting" && !clockWarning && !queued && !stale) return null
  const offline = status === "offline"
  const queueText = [
    pending > 0 ? `${pending} nota belum ke master` : "",
    dead > 0 ? `${dead} nota gagal` : "",
  ].filter(Boolean).join(" · ")
  // Master reachable but refusing / failing to process an item: say so instead of "offline".
  const rejection = !browserOnly && pending > 0 ? outboxRejectionBannerText(failure) : null
  const offlineText = browserOnly
    ? `Offline — master tidak terjangkau. Data tidak dapat diubah di browser. Tidak ada antrean lokal.${updatedAt ? ` Data terakhir diperbarui ${updatedAt}.` : ""}`
    : `Offline — master tidak terjangkau. Penjualan disimpan di perangkat ini dan dikirim otomatis saat terhubung kembali.${queueText ? ` ${queueText}.` : ""}${updatedAt ? ` Data terakhir diperbarui ${updatedAt}.` : ""}`
  return (
    <div
      role="status"
      data-testid={clockWarning ? "clock-skew-banner" : "lan-status-banner"}
      className={
        "fixed inset-x-0 top-0 z-[100] px-3 py-1.5 text-center text-xs font-medium " +
        (clockWarning ? "bg-red-600 text-white" : queued || offline || stale ? "bg-amber-500 text-black" : "bg-sky-600 text-white")
      }
    >
      {clockWarning
        ? `⚠ ${clockWarning}${queueText ? ` · ${queueText}` : ""}`
        : offline
          ? offlineText
          : status === "connecting"
            ? `Menghubungkan ke master…${queueText ? ` ${queueText}.` : ""}`
            : rejection
              ? `${queueText ? `${queueText} · ` : ""}${rejection}`
              : queueText || `Data dari cache — terakhir diperbarui ${updatedAt}. Menunggu penyegaran dari master.`}
    </div>
  )
}
