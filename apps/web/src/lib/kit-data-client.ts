/**
 * Pintu masuk UI → client-sdk (ADR-004).
 *
 * Slave LAN (IP master di Settings / env) → HttpRepository.
 * Master / standalone → MemoryAdapter untuk contract/self-check di browser
 * (data bisnis UI masih di *-store localStorage sampai Fase B selesai).
 *
 * POS outbound ke master sudah lewat `pos-master-sync.ts`;
 * helper ini untuk koleksi generik (inventory, dll.) saat dimigrasi.
 */
import { createErpClient, type ErpClient } from "@starter/client-sdk"
import { resolveLanApiBaseUrl } from "@/lib/lan-role-store"

declare global {
  interface Window {
    __KIT_API_BASE_URL__?: string
  }
}

let cached: ErpClient | null = null

export function resolveKitApiBaseUrl(): string | null {
  try {
    const fromWindow =
      typeof window !== "undefined" ? window.__KIT_API_BASE_URL__?.trim() : ""
    if (fromWindow) return fromWindow.replace(/\/$/, "")
  } catch {
    /* ignore */
  }
  return resolveLanApiBaseUrl()
}

/** Singleton ErpClient untuk shell web — jangan cache ulang antar HMR tanpa reset. */
export function getKitDataClient(): ErpClient {
  if (cached) return cached
  const baseUrl = resolveKitApiBaseUrl()
  cached = baseUrl
    ? createErpClient({ backend: "http", apiBaseUrl: baseUrl })
    : createErpClient({ backend: "memory" })
  return cached
}

/** Invalidate setelah ganti IP master di Settings (atau uji). */
export function resetKitDataClient() {
  cached = null
}

export const resetKitDataClientForTests = resetKitDataClient
