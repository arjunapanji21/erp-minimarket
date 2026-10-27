import { useEffect, useState } from "react"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { getLanStatus, LAN_STATUS_EVENT, type LanStatus } from "@/lib/lan-status"

/** Banner kecil di slave: menghubungkan / offline (N04). */
export function LanStatusBanner() {
  const [status, setStatus] = useState<LanStatus>(() => getLanStatus())
  useEffect(() => {
    const refresh = () => setStatus(getLanStatus())
    window.addEventListener(LAN_STATUS_EVENT, refresh)
    return () => window.removeEventListener(LAN_STATUS_EVENT, refresh)
  }, [])
  if (!isLanSlaveDevice()) return null
  if (status !== "offline" && status !== "connecting") return null
  const offline = status === "offline"
  return (
    <div
      role="status"
      data-testid="lan-status-banner"
      className={
        "fixed inset-x-0 top-0 z-[100] px-3 py-1.5 text-center text-xs font-medium " +
        (offline ? "bg-amber-500 text-black" : "bg-sky-600 text-white")
      }
    >
      {offline
        ? "Offline — master tidak terjangkau. Penjualan disimpan di perangkat ini dan dikirim otomatis saat terhubung kembali."
        : "Menghubungkan ke master…"}
    </div>
  )
}
