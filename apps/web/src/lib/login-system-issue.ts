/**
 * Deteksi kondisi darurat di layar masuk — hanya saat benar-benar bermasalah
 * (crash baru-baru ini, sidecar mati, /health gagal, atau DB tidak sehat).
 * Kondisi normal → null (jangan tampilkan apa pun di form login).
 */
import { isDesktopRuntime, probeWithHealth } from "@/lib/system-check"
import {
  resolveLanApiBaseUrl,
  resolveLanDeviceRole,
} from "@/lib/lan-role-store"

export const LAST_APP_ERROR_KEY = "starter.last-app-error"
/** Tampilkan toast crash hanya jika error dalam N ms terakhir. */
const RECENT_ERROR_MS = 7 * 24 * 60 * 60 * 1000

export type LoginSystemIssue = {
  title: string
  description: string
}

function readRecentAppError(): LoginSystemIssue | null {
  try {
    const raw = localStorage.getItem(LAST_APP_ERROR_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { at?: string; message?: string }
    const at = parsed.at ? Date.parse(parsed.at) : NaN
    if (!Number.isFinite(at) || Date.now() - at > RECENT_ERROR_MS) return null
    const detail = String(parsed.message || "").trim().slice(0, 120)
    return {
      title: "Aplikasi baru saja mengalami kendala",
      description: detail
        ? `${detail} — pemilik dapat menjalankan Cek & Perbaiki Sistem.`
        : "Pemilik dapat menjalankan Cek & Perbaiki Sistem.",
    }
  } catch {
    return null
  }
}

async function sidecarDownIssue(): Promise<LoginSystemIssue | null> {
  if (!isDesktopRuntime() || resolveLanDeviceRole() !== "master") return null
  try {
    const { invoke } = await import("@tauri-apps/api/core")
    await invoke("get_sidecar_health")
    return null
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return {
      title: "Layanan data toko tidak aktif",
      description: detail
        ? `${detail} — jalankan Cek & Perbaiki Sistem (pemilik).`
        : "Sidecar Nest tidak merespons. Jalankan Cek & Perbaiki Sistem (pemilik).",
    }
  }
}

async function healthIssue(): Promise<LoginSystemIssue | null> {
  const base = resolveLanApiBaseUrl()
  const probe = await probeWithHealth(base, 2500)
  if (!probe.ok) {
    return {
      title:
        resolveLanDeviceRole() === "slave"
          ? "PC master tidak terjangkau"
          : "Layanan data tidak merespons",
      description:
        "Jaringan atau layanan bermasalah. Pemilik dapat membuka Cek & Perbaiki Sistem.",
    }
  }
  const db = probe.health?.db
  if (typeof db === "string" && db !== "ok") {
    return {
      title: "Database bermasalah",
      description:
        "Database tidak sehat. Segera jalankan Cek & Perbaiki Sistem (pemilik) sebelum berjualan.",
    }
  }
  return null
}

/** Urutan: crash → sidecar → health/DB. Null = kondisi normal. */
export async function detectLoginSystemIssue(): Promise<LoginSystemIssue | null> {
  const crash = readRecentAppError()
  if (crash) return crash
  const sidecar = await sidecarDownIssue()
  if (sidecar) return sidecar
  return healthIssue()
}
