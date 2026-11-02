/**
 * Sinkronkan judul jendela / tab dengan versi terpasang.
 * Di desktop, sumber otoritatif = Tauri `getVersion()` (tauri.conf.json).
 */

export const APP_WINDOW_TITLE_BASE = "LUNAKERAS ERP - POS & Back Office"

export function formatAppWindowTitle(version: string): string {
  const v = String(version || "")
    .trim()
    .replace(/^v/i, "")
  return v ? `${APP_WINDOW_TITLE_BASE} · v${v}` : APP_WINDOW_TITLE_BASE
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

/** Terapkan ke `document.title` (+ title bar Tauri bila ada). */
export async function applyAppWindowTitle(): Promise<string> {
  let version =
    typeof __APP_VERSION__ === "string" && __APP_VERSION__ ? __APP_VERSION__ : ""

  if (isTauriRuntime()) {
    try {
      const { getVersion } = await import("@tauri-apps/api/app")
      version = await getVersion()
    } catch {
      /* pakai fallback build */
    }
  }

  const title = formatAppWindowTitle(version)
  if (typeof document !== "undefined") {
    document.title = title
  }

  if (isTauriRuntime()) {
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window")
      await getCurrentWindow().setTitle(title)
    } catch {
      /* Rust setup sudah set; izin set-title opsional */
    }
  }

  return title
}
