import { useEffect, useState } from "react"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import {
  CLOCK_SKEW_EVENT,
  clockSkewMessage,
  getLanStatus,
  getMasterClockSkewMs,
  LAN_STATUS_EVENT,
  type LanStatus,
} from "@/lib/lan-status"
import { POS_OUTBOX_EVENT, posOutboxPendingCount } from "@/lib/pos-master-sync"

/**
 * Banner kecil di slave (N04): menghubungkan / offline + jumlah transaksi yang
 * menunggu dikirim (R10), dan peringatan jam komputer berbeda dari PC master.
 */
export function LanStatusBanner() {
  const [status, setStatus] = useState<LanStatus>(() => getLanStatus())
  const [pending, setPending] = useState(() => posOutboxPendingCount())
  const [skew, setSkew] = useState<number | null>(() => getMasterClockSkewMs())
  useEffect(() => {
    const refresh = () => {
      setStatus(getLanStatus())
      setPending(posOutboxPendingCount())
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
  if (!isLanSlaveDevice()) return null
  const clockWarning = status === "online" ? clockSkewMessage(skew) : null
  if (status !== "offline" && status !== "connecting" && !clockWarning) return null
  const offline = status === "offline"
  const queued = pending > 0 ? ` ${pending} transaksi menunggu dikirim.` : ""
  return (
    <div
      role="status"
      data-testid={clockWarning ? "clock-skew-banner" : "lan-status-banner"}
      className={
        "fixed inset-x-0 top-0 z-[100] px-3 py-1.5 text-center text-xs font-medium " +
        (clockWarning ? "bg-red-600 text-white" : offline ? "bg-amber-500 text-black" : "bg-sky-600 text-white")
      }
    >
      {clockWarning
        ? `⚠ ${clockWarning}`
        : offline
          ? `Offline — master tidak terjangkau. Penjualan disimpan di perangkat ini dan dikirim otomatis saat terhubung kembali.${queued}`
          : `Menghubungkan ke master…${queued}`}
    </div>
  )
}
