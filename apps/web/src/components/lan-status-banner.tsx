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
import { POS_OUTBOX_EVENT, posOutboxDeadCount, posOutboxPendingCount } from "@/lib/pos-master-sync"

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
  const browserOnly = isBrowserServerOnly()
  useEffect(() => {
    const refresh = () => {
      setStatus(getLanStatus())
      setPending(posOutboxPendingCount())
      setDead(posOutboxDeadCount())
      setSkew(getMasterClockSkewMs())
    }
    window.addEventListener(LAN_STATUS_EVENT, refresh)
    window.addEventListener(POS_OUTBOX_EVENT, refresh)
    window.addEventListener(CLOCK_SKEW_EVENT, refresh)
    return () => {
      window.removeEventListener(LAN_STATUS_EVENT, refresh)
      window.removeEventListener(POS_OUTBOX_EVENT, refresh)
      window.removeEventListener(CLOCK_SKEW_EVENT, refresh)
    }
  }, [])
  if (!isLanSlaveDevice() && !browserOnly) return null
  const clockWarning = status === "online" ? clockSkewMessage(skew) : null
  const queued = !browserOnly && (pending > 0 || dead > 0)
  if (status !== "offline" && status !== "connecting" && !clockWarning && !queued) return null
  const offline = status === "offline"
  const queueText = [
    pending > 0 ? `${pending} nota belum ke master` : "",
    dead > 0 ? `${dead} nota gagal` : "",
  ].filter(Boolean).join(" · ")
  const offlineText = browserOnly
    ? "Offline — master tidak terjangkau. Data tidak dapat diubah di browser. Tidak ada antrean lokal."
    : `Offline — master tidak terjangkau. Penjualan disimpan di perangkat ini dan dikirim otomatis saat terhubung kembali.${queueText ? ` ${queueText}.` : ""}`
  return (
    <div
      role="status"
      data-testid={clockWarning ? "clock-skew-banner" : "lan-status-banner"}
      className={
        "fixed inset-x-0 top-0 z-[100] px-3 py-1.5 text-center text-xs font-medium " +
        (clockWarning ? "bg-red-600 text-white" : queued || offline ? "bg-amber-500 text-black" : "bg-sky-600 text-white")
      }
    >
      {clockWarning
        ? `⚠ ${clockWarning}${queueText ? ` · ${queueText}` : ""}`
        : offline
          ? offlineText
          : status === "connecting"
            ? `Menghubungkan ke master…${queueText ? ` ${queueText}.` : ""}`
            : queueText}
    </div>
  )
}
