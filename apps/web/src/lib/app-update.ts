/**
 * Pembaruan aplikasi desktop (Tauri updater). Di browser: tidak melakukan apa-apa.
 * Pemasangan ditolak pemanggil bila shift masih terbuka atau ada nota di antrean.
 */

import { isDesktopRuntime } from "@/lib/save-blob"
import { downloadThenInstall, type UpdateInstallBlock } from "@/lib/app-update-policy"

export type AppUpdatePhase =
  | "idle"
  | "checking"
  | "available"
  | "current"
  | "error"
  | "installing"

export type AppUpdateSnapshot = {
  phase: AppUpdatePhase
  currentVersion: string
  nextVersion: string
  notes: string
  error: string
}

type PendingUpdate = {
  version: string
  body?: string
  download: () => Promise<void>
  install: (options?: { restartAfterInstall?: boolean }) => Promise<void>
  close: () => Promise<void>
}

const listeners = new Set<() => void>()

let snapshot: AppUpdateSnapshot = {
  phase: "idle",
  currentVersion: "",
  nextVersion: "",
  notes: "",
  error: "",
}

let pending: PendingUpdate | null = null
let generation = 0
let autoStarted = false

function publish(next: AppUpdateSnapshot) {
  snapshot = next
  for (const listener of listeners) listener()
}

function formatUpdaterError(error: unknown, fallback: string): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : error && typeof error === "object" && "message" in error
          ? String((error as { message: unknown }).message)
          : ""
  const detail = raw.trim().replace(/\s+/g, " ")
  if (!detail) return fallback
  const short = detail.length > 220 ? `${detail.slice(0, 217)}…` : detail
  return `${fallback} (${short})`
}

export function subscribeAppUpdate(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getAppUpdateSnapshot(): AppUpdateSnapshot {
  return snapshot
}

/** Pemeriksaan dan pemasangan hanya di aplikasi desktop Windows. */
export function canRunAppUpdater(): boolean {
  if (!isDesktopRuntime()) return false
  if (typeof navigator === "undefined") return false
  return /Windows/i.test(navigator.userAgent)
}

async function readCurrentVersion(): Promise<string> {
  if (isDesktopRuntime()) {
    try {
      const { getVersion } = await import("@tauri-apps/api/app")
      const version = await getVersion()
      if (version) return version
    } catch {
      /* pakai versi build */
    }
  }
  return typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : ""
}

async function dropPending() {
  const current = pending
  pending = null
  if (!current) return
  try {
    await current.close()
  } catch {
    /* sumber updater sudah ditutup */
  }
}

export async function checkForAppUpdate(options?: { quiet?: boolean }): Promise<void> {
  if (!canRunAppUpdater()) return
  if (snapshot.phase === "installing") return
  const gen = ++generation
  const currentVersion = await readCurrentVersion()
  if (gen !== generation) return
  publish({
    phase: "checking",
    currentVersion,
    nextVersion: "",
    notes: "",
    error: "",
  })
  try {
    const { check } = await import("@tauri-apps/plugin-updater")
    const update = await check()
    if (gen !== generation) {
      if (update) {
        try {
          await update.close()
        } catch {
          /* abaikan */
        }
      }
      return
    }
    await dropPending()
    if (!update) {
      publish({
        phase: "current",
        currentVersion,
        nextVersion: "",
        notes: "",
        error: "",
      })
      return
    }
    pending = update
    publish({
      phase: "available",
      currentVersion: update.currentVersion || currentVersion,
      nextVersion: update.version,
      notes: update.body?.trim() ?? "",
      error: "",
    })
  } catch (error) {
    if (gen !== generation) return
    await dropPending()
    console.warn("[app-update] check gagal:", error)
    const message = formatUpdaterError(
      error,
      "Gagal memeriksa pembaruan. Periksa koneksi ke GitHub, lalu coba lagi.",
    )
    if (options?.quiet) {
      // Simpan error diam-diam agar panel Pengaturan bisa menampilkannya.
      publish({
        phase: "error",
        currentVersion,
        nextVersion: "",
        notes: "",
        error: message,
      })
      return
    }
    publish({
      phase: "error",
      currentVersion,
      nextVersion: "",
      notes: "",
      error: message,
    })
  }
}

/** Sekali saat aplikasi dibuka. Tidak menahan layar. */
export function startAppUpdateCheck(): void {
  if (autoStarted || !canRunAppUpdater()) return
  autoStarted = true
  void checkForAppUpdate({ quiet: true })
}

export async function installAvailableUpdate(
  readBlock: () => UpdateInstallBlock,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!canRunAppUpdater()) {
    return {
      ok: false,
      reason: "Pembaruan hanya tersedia di aplikasi desktop Windows.",
    }
  }
  const blocked = readBlock()
  if (!blocked.ok) return blocked
  const update = pending
  if (!update || snapshot.phase !== "available") {
    return {
      ok: false,
      reason: "Belum ada pembaruan yang siap dipasang. Periksa lagi.",
    }
  }
  const again = readBlock()
  if (!again.ok) return again
  publish({ ...snapshot, phase: "installing", error: "" })
  try {
    const done = await downloadThenInstall(update, readBlock)
    if (!done.ok) {
      publish({ ...snapshot, phase: "available", error: done.reason })
      return done
    }
    try {
      const { relaunch } = await import("@tauri-apps/plugin-process")
      await relaunch()
    } catch {
      /* Di Windows pemasang sudah menutup aplikasi dan membukanya lagi. */
    }
    return { ok: true }
  } catch (error) {
    console.warn("[app-update] install gagal:", error)
    const reason = formatUpdaterError(
      error,
      "Gagal memasang pembaruan. Tutup semua ikon tray LUNAKERAS, lalu coba lagi.",
    )
    publish({
      ...snapshot,
      phase: "available",
      error: reason,
    })
    return { ok: false, reason }
  }
}
