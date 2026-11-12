/**
 * Mode runtime klien (#67–#69).
 * - desktop Tauri master/slave: offline-first + outbox
 * - browser-server-only: UI dari master LAN, tulis langsung ke Nest, tanpa outbox
 * - #79: browser-server-only juga lewat akses online (mis. https://toko1.lnkrs.cloud)
 *   — dikenali dari penanda `<meta name="kit-runtime" content="server-only">` yang
 *   disuntikkan master ke index.html, bukan dari daftar domain.
 */

/** Sama dengan `isDesktopRuntime` di save-blob.ts — diinline agar modul ini bisa diuji di Node. */
function isDesktopRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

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

export const RUNTIME_MARKER_NAME = "kit-runtime"
export const RUNTIME_MARKER_SERVER_ONLY = "server-only"

/** Halaman ini disajikan oleh master (penanda di index.html)? */
export function hasServerOnlyMarker(): boolean {
  if (typeof document === "undefined") return false
  try {
    const meta = document.querySelector(`meta[name="${RUNTIME_MARKER_NAME}"]`)
    return meta?.getAttribute("content") === RUNTIME_MARKER_SERVER_ONLY
  } catch {
    return false
  }
}

function isLoopbackHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]"
}

/**
 * #79: browser (bukan Tauri) membuka UI master lewat domain publik HTTPS
 * (akses online / tunnel). Wajib penanda dari master + HTTPS + bukan loopback/IP privat.
 */
export function isBrowserPublicOrigin(): boolean {
  if (typeof window === "undefined") return false
  if (isDesktopRuntime()) return false
  try {
    const { hostname, protocol } = window.location
    if (protocol !== "https:") return false
    if (isLoopbackHostname(hostname)) return false
    if (isBrowserLanOrigin()) return false
    return hasServerOnlyMarker()
  } catch {
    return false
  }
}

/** Klien browser yang bicara langsung ke master (bukan slave EXE): LAN privat atau akses online. */
export function isBrowserServerOnly(): boolean {
  return isBrowserLanOrigin() || isBrowserPublicOrigin()
}

export type ClientKind = "desktop" | "browser"

export function resolveClientKind(): ClientKind {
  return isBrowserServerOnly() ? "browser" : "desktop"
}
