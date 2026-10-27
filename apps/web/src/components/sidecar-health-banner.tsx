"use client"

import * as React from "react"
import { AlertTriangleIcon } from "lucide-react"
import { resolveLanDeviceRole } from "@/lib/lan-role-store"

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

/**
 * Master desktop: peringatan jika Nest sidecar tidak merespons /health.
 * Tanpa sidecar, POS shift, PIN master, dan SoT stok tidak tersedia.
 */
export function SidecarHealthBanner() {
  const [down, setDown] = React.useState(false)
  const [detail, setDetail] = React.useState("")

  React.useEffect(() => {
    if (!isTauriRuntime() || resolveLanDeviceRole() !== "master") return

    let cancelled = false
    const check = async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core")
        await invoke("get_sidecar_health")
        if (!cancelled) {
          setDown(false)
          setDetail("")
        }
      } catch (error) {
        if (!cancelled) {
          setDown(true)
          setDetail(error instanceof Error ? error.message : String(error))
        }
      }
    }
    void check()
    const id = window.setInterval(() => void check(), 15_000)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [])

  if (!down) return null

  return (
    <div
      role="alert"
      className="flex items-start gap-2 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-950 dark:text-amber-100"
    >
      <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">
        <p className="font-medium">API sidecar Nest tidak aktif</p>
        <p className="text-xs opacity-90">
          POS, shift, PIN, dan sinkron stok memerlukan sidecar. Jalankan{" "}
          <code className="rounded bg-black/5 px-1 dark:bg-white/10">pnpm prepare:desktop</code>{" "}
          lalu restart aplikasi
          {detail ? ` — ${detail}` : "."}
        </p>
      </div>
    </div>
  )
}
