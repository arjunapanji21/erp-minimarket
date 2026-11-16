import { isLanSlaveDevice, loadLanDeviceToken, resolveLanApiBaseUrl } from "@/lib/lan-role-store"

/** #116: salinan replika DB master di PC slave (desktop saja). Kegagalan tidak pernah mengganggu kasir. */
export type ReplicaGeneration = {
  file: string
  sha256: string
  bytes: number
  epoch: number
  cursor: string
  takenAt: string
  fetchedAt: number
}
export type ReplicaStatus = { generations: ReplicaGeneration[] }
export type ReplicaSyncOutcome = { status: "downloaded" | "fresh" | "skipped"; latest: ReplicaGeneration | null }

const SYNC_INTERVAL_MS = 20 * 60_000
let timer: ReturnType<typeof setInterval> | null = null
let lastError: string | null = null

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

export function lastReplicaError(): string | null {
  return lastError
}

export async function getReplicaStatus(): Promise<ReplicaStatus> {
  const { invoke } = await import("@tauri-apps/api/core")
  return invoke<ReplicaStatus>("get_replica_status")
}

/** Unduh/segarkan sekarang. Melempar pesan ramah bila gagal (dipakai tombol); jadwal otomatis menelannya. */
export async function runReplicaSyncNow(): Promise<ReplicaSyncOutcome> {
  const base = resolveLanApiBaseUrl()
  const token = loadLanDeviceToken()
  if (!isTauri() || !isLanSlaveDevice() || !base || !token) throw new Error("PC ini bukan kasir slave yang terpasang")
  const { invoke } = await import("@tauri-apps/api/core")
  try {
    const out = await invoke<ReplicaSyncOutcome>("replica_sync", { masterUrl: base, token })
    lastError = null
    return out
  } catch (e) {
    lastError = typeof e === "string" ? e : e instanceof Error ? e.message : "Gagal menyinkronkan replika"
    throw new Error(lastError)
  }
}

/** Jadwal berkala (aman dipanggil berulang). Master menolak 403 bila perangkat ini belum ditandai replika → diam. */
export function startReplicaAutoSync(): void {
  if (timer || !isTauri()) return
  const tick = () => {
    if (!isLanSlaveDevice()) return
    void runReplicaSyncNow().catch(() => undefined)
  }
  setTimeout(tick, 60_000)
  timer = setInterval(tick, SYNC_INTERVAL_MS)
}

/** Failover manual: PC ini menjadi master memakai salinan terbaru. Setelah itu muat ulang aplikasi. */
export async function promoteReplicaToMaster(): Promise<ReplicaGeneration> {
  const { invoke } = await import("@tauri-apps/api/core")
  return invoke<ReplicaGeneration>("replica_promote")
}
