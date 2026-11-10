/**
 * Mode runtime klien (#67–#69).
 * - desktop Tauri master/slave: offline-first + outbox
 * - browser-server-only: UI dari master LAN, tulis langsung ke Nest, tanpa outbox
 */
import { isDesktopRuntime } from "@/lib/save-blob"

/** True bila halaman dibuka di browser (bukan Tauri) dari host LAN privat. */
export function isBrowserLanOrigin(): boolean {
  if (typeof window === "undefined") return false
  if (isDesktopRuntime()) return false
  try {
    const { hostname, protocol } = window.location
    if (protocol !== "http:" && protocol !== "https:") return false
    if (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "[::1]"
    ) {
      // Dev: izinkan override eksplisit untuk uji server-only di loopback.
      try {
        if (sessionStorage.getItem("starter.runtime.force-browser-server-only") === "1") {
          return true
        }
      } catch {
        /* ignore */
      }
      return false
    }
    return (
      /^10\.\d+\.\d+\.\d+$/.test(hostname) ||
      /^192\.168\.\d+\.\d+$/.test(hostname) ||
      /^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(hostname)
    )
  } catch {
    return false
  }
}

/** Klien browser yang bicara langsung ke master (bukan slave EXE). */
export function isBrowserServerOnly(): boolean {
  return isBrowserLanOrigin()
}

export type ClientKind = "desktop" | "browser"

export function resolveClientKind(): ClientKind {
  return isBrowserServerOnly() ? "browser" : "desktop"
}
