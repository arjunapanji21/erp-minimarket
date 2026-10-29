/** True bila URL meminta halaman darurat Cek & Perbaiki Sistem (`/cek-sistem` atau `?cek-sistem=1`). */
export function isSystemCheckUrl(): boolean {
  if (typeof window === "undefined") return false
  return window.location.pathname.replace(/\/+$/, "") === "/cek-sistem" || new URLSearchParams(window.location.search).has("cek-sistem")
}

export function systemCheckHref(): string {
  return "/?cek-sistem=1"
}

