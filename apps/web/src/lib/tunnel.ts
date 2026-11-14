/**
 * Akses Online (#84): pembungkus perintah Tauri tunnel manager (#83) + langganan status bersama.
 * Hanya desktop (Tauri). Di browser semua fungsi menjadi no-op / null.
 */

import { isDesktopRuntime } from "@/lib/save-blob"
import {
  tunnelErrorMessage,
  type TunnelReport,
  type TunnelTestResult,
} from "@/lib/tunnel-status"

export * from "@/lib/tunnel-status"

async function invokeTunnel<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isDesktopRuntime()) throw new Error("Akses online hanya tersedia di aplikasi desktop (PC master).")
  const { invoke } = await import("@tauri-apps/api/core")
  try {
    return await invoke<T>(cmd, args)
  } catch (error) {
    throw new Error(tunnelErrorMessage(error))
  }
}

export const getTunnelStatus = () => invokeTunnel<TunnelReport>("get_tunnel_status")
export const tunnelActivate = (code: string) => invokeTunnel<TunnelReport>("tunnel_activate", { code })
export const tunnelSetEnabled = (enabled: boolean) => invokeTunnel<TunnelReport>("tunnel_set_enabled", { enabled })
export const tunnelDeactivate = () => invokeTunnel<TunnelReport>("tunnel_deactivate")
export const tunnelTest = () => invokeTunnel<TunnelTestResult>("tunnel_test")

/* ── Langganan bersama (panel + indikator header memakai satu poller) ── */

type Listener = (report: TunnelReport | null) => void

const listeners = new Set<Listener>()
let latest: TunnelReport | null = null
let timer: number | null = null
let unlisten: (() => void) | null = null

function emit(report: TunnelReport | null) {
  latest = report
  for (const l of listeners) l(report)
}

async function poll() {
  try {
    emit(await getTunnelStatus())
  } catch {
    /* sesaat gagal (mis. app baru start) — status terakhir dipertahankan */
  }
}

async function start() {
  if (!isDesktopRuntime() || timer !== null) return
  timer = window.setInterval(() => void poll(), 5000)
  void poll()
  try {
    const { listen } = await import("@tauri-apps/api/event")
    const off = await listen<TunnelReport>("tunnel-status", (event) => emit(event.payload))
    if (timer === null) off()
    else {
      unlisten = off
      // #130: event sudah mendorong perubahan; polling hanya jaring pengaman (30 dtk).
      window.clearInterval(timer)
      timer = window.setInterval(() => void poll(), 30_000)
    }
  } catch {
    /* event tidak tersedia → polling saja */
  }
}

function stop() {
  if (timer !== null) window.clearInterval(timer)
  timer = null
  unlisten?.()
  unlisten = null
}

/** Berlangganan status tunnel; mengembalikan fungsi berhenti. Poller berhenti saat tidak ada pelanggan. */
export function subscribeTunnelStatus(listener: Listener): () => void {
  listeners.add(listener)
  listener(latest)
  void start()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) stop()
  }
}

/** Setelah aksi (aktivasi/toggle/hapus) — dorong laporan baru ke semua pelanggan. */
export function publishTunnelReport(report: TunnelReport) {
  emit(report)
}
