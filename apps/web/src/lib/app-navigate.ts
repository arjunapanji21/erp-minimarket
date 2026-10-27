/**
 * Navigasi in-app dengan failsafe hard redirect.
 * Di WebView Tauri, kadang history API / React Router tidak memindahkan
 * lokasi — soft navigate tampak “klik tidak jalan”, sementara
 * window.location.assign tetap berhasil (lihat failsafe logout).
 */

import type { NavigateFunction, NavigateOptions } from "react-router-dom"

function resolveUrl(to: string): string {
  if (to.startsWith("http://") || to.startsWith("https://")) return to
  const path = to.startsWith("/") ? to : `/${to}`
  return `${window.location.origin}${path}`
}

export function appNavigate(
  navigate: NavigateFunction,
  to: string,
  options?: NavigateOptions,
): void {
  const from = `${window.location.pathname}${window.location.search}`
  navigate(to, options)
  window.setTimeout(() => {
    const now = `${window.location.pathname}${window.location.search}`
    // Hanya hard-redirect bila router sama sekali tidak berpindah.
    if (now === from) {
      window.location.assign(resolveUrl(to))
    }
  }, 120)
}
