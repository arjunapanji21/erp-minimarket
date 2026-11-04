/**
 * Preferensi desktop (autorun + close-to-tray) — hanya runtime Tauri.
 */

import { isDesktopRuntime } from "@/lib/save-blob"

export type DesktopPrefs = {
  autorun: boolean
  closeToTray: boolean
}

const DEFAULT_PREFS: DesktopPrefs = {
  autorun: true,
  closeToTray: true,
}

async function invokeDesktop<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T | null> {
  if (!isDesktopRuntime()) return null
  try {
    const { invoke } = await import("@tauri-apps/api/core")
    return await invoke<T>(cmd, args)
  } catch (error) {
    console.warn(`[desktop-prefs] ${cmd}`, error)
    return null
  }
}

export async function loadDesktopPrefs(): Promise<DesktopPrefs> {
  const raw = await invokeDesktop<{
    autorun?: boolean
    closeToTray?: boolean
    close_to_tray?: boolean
  }>("get_desktop_prefs")
  if (!raw) return { ...DEFAULT_PREFS }
  return {
    autorun: raw.autorun !== false,
    closeToTray:
      raw.closeToTray !== false && raw.close_to_tray !== false,
  }
}

export async function saveDesktopPrefs(patch: {
  autorun?: boolean
  closeToTray?: boolean
}): Promise<DesktopPrefs> {
  const raw = await invokeDesktop<{
    autorun?: boolean
    closeToTray?: boolean
    close_to_tray?: boolean
  }>("set_desktop_prefs", {
    autorun: patch.autorun,
    closeToTray: patch.closeToTray,
  })
  if (!raw) return { ...DEFAULT_PREFS, ...patch }
  return {
    autorun: raw.autorun !== false,
    closeToTray:
      raw.closeToTray !== false && raw.close_to_tray !== false,
  }
}

/** Wizard / first-run: aktifkan atau matikan autorun OS (default true). */
export async function configureAutorun(enabled: boolean): Promise<boolean> {
  const raw = await invokeDesktop<{ autorun?: boolean }>("configure_autorun", {
    enabled,
  })
  return raw?.autorun !== false && enabled
}
