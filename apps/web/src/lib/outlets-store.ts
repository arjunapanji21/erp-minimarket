/**
 * Daftar outlet / lokasi — localStorage + sync Nest via business-collections.
 *
 * Batas jumlah: tanpa lisensi multi-outlet (trial 30 hari / single-outlet) = 1.
 * Outlet pertama selalu boleh dibuat; update selalu boleh.
 */

import { syncStorageKeyToNest } from "@/lib/business-collections"
import {
  FALLBACK_COMPANY_NAME,
  loadCompanyProfile,
} from "@/lib/company-info"

export const OUTLETS_STORAGE_KEY = "starter.outlets"
export const OUTLETS_UPDATED_EVENT = "starter:outlets-updated"
export const ACTIVE_OUTLET_KEY = "starter.active-outlet"

export type OutletRecord = {
  id: string
  name: string
  description: string
  /** Icon hint for UI: store | warehouse | map */
  kind: "store" | "warehouse" | "map"
}

export const OUTLET_KINDS: Array<{
  value: OutletRecord["kind"]
  labelEn: string
  labelId: string
}> = [
  { value: "store", labelEn: "Store", labelId: "Toko" },
  { value: "warehouse", labelEn: "Warehouse", labelId: "Gudang" },
  { value: "map", labelEn: "Other location", labelId: "Lokasi lain" },
]

function readCanAddOutletFlag(): boolean {
  try {
    return localStorage.getItem("starter.license.canAddOutlet") === "1"
  } catch {
    return false
  }
}

/** True jika boleh menambah outlet baru (0→1 selalu; >1 butuh multi-outlet). */
export function canCreateAnotherOutlet(): boolean {
  const count = loadOutlets().length
  if (count === 0) return true
  return readCanAddOutletFlag()
}

export function loadOutlets(): OutletRecord[] {
  try {
    const raw = localStorage.getItem(OUTLETS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .map((row) => {
        if (!row || typeof row !== "object") return null
        const r = row as Partial<OutletRecord>
        if (!r.id || !r.name) return null
        return {
          id: String(r.id),
          name: String(r.name).trim(),
          description: String(r.description ?? "").trim(),
          kind:
            r.kind === "warehouse" || r.kind === "map" || r.kind === "store"
              ? r.kind
              : ("store" as const),
        }
      })
      .filter((r): r is OutletRecord => Boolean(r))
  } catch {
    return []
  }
}

export function persistOutlets(outlets: OutletRecord[]): void {
  localStorage.setItem(OUTLETS_STORAGE_KEY, JSON.stringify(outlets))
  syncStorageKeyToNest(OUTLETS_STORAGE_KEY, outlets)
  try {
    window.dispatchEvent(new Event(OUTLETS_UPDATED_EVENT))
  } catch {
    /* ignore */
  }
}

export function setActiveOutletId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_OUTLET_KEY, id)
  } catch {
    /* ignore */
  }
}

export function getActiveOutletId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_OUTLET_KEY)
  } catch {
    return null
  }
}

export function createOutlet(input: {
  name: string
  description?: string
  kind?: OutletRecord["kind"]
}): OutletRecord {
  const name = input.name.trim()
  if (!name) throw new Error("Nama outlet wajib diisi.")

  const existing = loadOutlets()
  if (existing.length >= 1 && !readCanAddOutletFlag()) {
    throw new Error(
      "Lisensi outlet tunggal — hubungi administrator sistem untuk lisensi multi-outlet.",
    )
  }

  const outlet: OutletRecord = {
    id: `out_${Date.now().toString(36)}`,
    name,
    description: (input.description ?? "").trim() || "Outlet utama",
    kind: input.kind ?? "store",
  }
  persistOutlets([...existing, outlet])
  setActiveOutletId(outlet.id)
  return outlet
}

export function updateOutlet(
  id: string,
  patch: Partial<Pick<OutletRecord, "name" | "description" | "kind">>,
): OutletRecord {
  const existing = loadOutlets()
  const index = existing.findIndex((row) => row.id === id)
  if (index < 0) throw new Error("Outlet tidak ditemukan.")

  const prev = existing[index]!
  const name =
    patch.name !== undefined ? patch.name.trim() : prev.name
  if (!name) throw new Error("Nama outlet wajib diisi.")

  const next: OutletRecord = {
    ...prev,
    name,
    description:
      patch.description !== undefined
        ? patch.description.trim()
        : prev.description,
    kind:
      patch.kind === "store" ||
      patch.kind === "warehouse" ||
      patch.kind === "map"
        ? patch.kind
        : prev.kind,
  }
  const list = [...existing]
  list[index] = next
  persistOutlets(list)
  return next
}

/**
 * Jika belum ada outlet, buat satu dari profil perusahaan.
 * Aman dipanggil berulang (idempotent).
 */
export function ensurePrimaryOutlet(): OutletRecord {
  const existing = loadOutlets()
  if (existing[0]) return existing[0]

  const profile = loadCompanyProfile()
  const name =
    profile.tradingName.trim() ||
    profile.legalName.trim() ||
    FALLBACK_COMPANY_NAME

  return createOutlet({
    name,
    description: "Outlet utama",
    kind: "store",
  })
}
