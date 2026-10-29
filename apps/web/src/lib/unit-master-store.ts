/**
 * Master satuan (UoM) per deployment — sumber kebenaran kode satuan untuk
 * inventory, konversi, dan POS. Simpan kode stabil (`pcs`), tampilkan label.
 *
 * Persist lokal + dual-write Nest SQLite via `syncStorageKeyToNest`.
 */

import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"

export const UNIT_MASTER_KEY = "starter.unit-master"
export const UNIT_MASTER_EVENT = "starter:unit-master-updated"

export type UnitKind = "count" | "weight" | "volume" | "length" | "other"

export type MasterUnit = {
  /** Kode teknis stabil: huruf kecil, angka, tanda hubung. */
  code: string
  /** Label tampilan (boleh beda dari kode, mis. "Buah" untuk pcs). */
  label: string
  kind: UnitKind
  /** Nonaktif = tidak muncul di combobox (data lama tetap valid). */
  active: boolean
  /** Satuan bawaan seed kit — tidak dihapus keras, hanya bisa dinonaktifkan. */
  system?: boolean
}

/** Alias ejaan umum → kode resmi (impor / data kotor). */
const UNIT_ALIASES: Record<string, string> = {
  pc: "pcs",
  pcs: "pcs",
  piece: "pcs",
  pieces: "pcs",
  buah: "pcs",
  biji: "pcs",
  box: "box",
  bx: "box",
  karton: "carton",
  kartons: "carton",
  ct: "carton",
  doz: "lusin",
  dozen: "lusin",
  l: "liter",
  litre: "liter",
  liters: "liter",
  kilogram: "kg",
  kilograms: "kg",
  gram: "g",
  grams: "g",
  milliliter: "ml",
  milliliters: "ml",
  centimetre: "cm",
  centimeter: "cm",
}

export const DEFAULT_MASTER_UNITS: MasterUnit[] = [
  { code: "pcs", label: "Pcs", kind: "count", active: true, system: true },
  { code: "pack", label: "Pack", kind: "count", active: true, system: true },
  { code: "dus", label: "Dus", kind: "count", active: true, system: true },
  { code: "box", label: "Box", kind: "count", active: true, system: true },
  { code: "carton", label: "Karton", kind: "count", active: true, system: true },
  { code: "lusin", label: "Lusin", kind: "count", active: true, system: true },
  { code: "bal", label: "Bal", kind: "count", active: true, system: true },
  { code: "sleeve", label: "Slop", kind: "count", active: true, system: true },
  { code: "bag", label: "Kantong", kind: "count", active: true, system: true },
  { code: "sachet", label: "Sachet", kind: "count", active: true, system: true },
  { code: "bottle", label: "Botol", kind: "count", active: true, system: true },
  { code: "can", label: "Kaleng", kind: "count", active: true, system: true },
  { code: "set", label: "Set", kind: "count", active: true, system: true },
  { code: "roll", label: "Roll", kind: "count", active: true, system: true },
  { code: "kg", label: "Kg", kind: "weight", active: true, system: true },
  { code: "g", label: "Gram", kind: "weight", active: true, system: true },
  { code: "liter", label: "Liter", kind: "volume", active: true, system: true },
  { code: "ml", label: "ml", kind: "volume", active: true, system: true },
  { code: "meter", label: "Meter", kind: "length", active: true, system: true },
  { code: "cm", label: "cm", kind: "length", active: true, system: true },
]

/** Unit platform minimal saat blank (bukan katalog produk demo). */
const BLANK_PLATFORM_UNITS: MasterUnit[] = [
  { code: "pcs", label: "Pcs", kind: "count", active: true, system: true },
]

function defaultUnitsForProfile(): MasterUnit[] {
  return isSeedBlank() ? BLANK_PLATFORM_UNITS : DEFAULT_MASTER_UNITS
}

/** Normalisasi ke kode satuan: alias → huruf kecil/angka/tanda hubung. */
export function normalizeUnitCode(raw: unknown, fallback = "pcs"): string {
  let value = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
  if (!value) return fallback
  if (UNIT_ALIASES[value]) return UNIT_ALIASES[value]
  return value
}

function sortUnits(units: MasterUnit[]): MasterUnit[] {
  return [...units].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1
    return a.label.localeCompare(b.label, undefined, { sensitivity: "base" })
  })
}

function normalizeUnitRow(raw: Partial<MasterUnit> & { code?: string }): MasterUnit | null {
  const code = normalizeUnitCode(raw.code, "")
  if (!code) return null
  const label = String(raw.label ?? code).trim() || code
  const kind = (["count", "weight", "volume", "length", "other"] as const).includes(
    raw.kind as UnitKind,
  )
    ? (raw.kind as UnitKind)
    : "other"
  return {
    code,
    label,
    kind,
    active: raw.active !== false,
    ...(raw.system ? { system: true } : {}),
  }
}

function mergeWithDefaults(stored: MasterUnit[]): MasterUnit[] {
  const byCode = new Map<string, MasterUnit>()
  for (const unit of defaultUnitsForProfile()) byCode.set(unit.code, { ...unit })
  for (const unit of stored) {
    const existing = byCode.get(unit.code)
    if (existing?.system) {
      byCode.set(unit.code, {
        ...existing,
        label: unit.label || existing.label,
        kind: unit.kind || existing.kind,
        active: unit.active,
        system: true,
      })
    } else {
      byCode.set(unit.code, unit)
    }
  }
  return sortUnits([...byCode.values()])
}

export function loadUnitMaster(): MasterUnit[] {
  try {
    const raw = localStorage.getItem(UNIT_MASTER_KEY)
    if (!raw) {
      const seed = sortUnits(defaultUnitsForProfile().map((u) => ({ ...u })))
      persistUnitMaster(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) {
      const seed = sortUnits(defaultUnitsForProfile().map((u) => ({ ...u })))
      persistUnitMaster(seed)
      return seed
    }
    const rows = parsed
      .map((row) => normalizeUnitRow(row as Partial<MasterUnit>))
      .filter((row): row is MasterUnit => Boolean(row))
    const merged = mergeWithDefaults(rows)
    return merged
  } catch {
    return sortUnits(defaultUnitsForProfile().map((u) => ({ ...u })))
  }
}

export function persistUnitMaster(units: MasterUnit[]): boolean {
  const sorted = sortUnits(units)
  try {
    localStorage.setItem(UNIT_MASTER_KEY, JSON.stringify(sorted))
    syncStorageKeyToNest(UNIT_MASTER_KEY, sorted)
  } catch {
    return false
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(UNIT_MASTER_EVENT))
  }
  return true
}

export function listActiveUnits(units: MasterUnit[] = loadUnitMaster()): MasterUnit[] {
  return units.filter((u) => u.active)
}

export function findUnit(
  code: string,
  units: MasterUnit[] = loadUnitMaster(),
): MasterUnit | undefined {
  const needle = normalizeUnitCode(code, "")
  if (!needle) return undefined
  return units.find((u) => u.code === needle)
}

export function unitLabel(
  code: string,
  units: MasterUnit[] = loadUnitMaster(),
): string {
  const found = findUnit(code, units)
  return found?.label ?? normalizeUnitCode(code)
}

/**
 * Pastikan kode ada di master (aktif). Dipakai saat simpan item / impor
 * supaya satuan legacy ikut masuk kamus.
 */
export function ensureUnitsExist(
  codes: string[],
  options?: { label?: string; kind?: UnitKind },
): MasterUnit[] {
  const units = loadUnitMaster()
  const byCode = new Map(units.map((u) => [u.code, u]))
  let changed = false
  for (const raw of codes) {
    const code = normalizeUnitCode(raw, "")
    if (!code) continue
    const existing = byCode.get(code)
    if (existing) {
      if (!existing.active) {
        byCode.set(code, { ...existing, active: true })
        changed = true
      }
      continue
    }
    byCode.set(code, {
      code,
      label: options?.label?.trim() || code,
      kind: options?.kind ?? "other",
      active: true,
    })
    changed = true
  }
  const next = sortUnits([...byCode.values()])
  if (changed) persistUnitMaster(next)
  return next
}

export function upsertMasterUnit(input: {
  code: string
  label?: string
  kind?: UnitKind
  active?: boolean
}): MasterUnit {
  const code = normalizeUnitCode(input.code, "")
  if (!code) throw new Error("Kode satuan wajib diisi.")
  const units = loadUnitMaster()
  const existing = units.find((u) => u.code === code)
  const nextRow: MasterUnit = {
    code,
    label: (input.label ?? existing?.label ?? code).trim() || code,
    kind: input.kind ?? existing?.kind ?? "other",
    active: input.active ?? existing?.active ?? true,
    ...(existing?.system || DEFAULT_MASTER_UNITS.some((u) => u.code === code)
      ? { system: true as const }
      : {}),
  }
  const next = sortUnits([
    ...units.filter((u) => u.code !== code),
    nextRow,
  ])
  persistUnitMaster(next)
  return nextRow
}

export function setMasterUnitActive(code: string, active: boolean): MasterUnit[] {
  const needle = normalizeUnitCode(code, "")
  const next = loadUnitMaster().map((u) =>
    u.code === needle ? { ...u, active } : u,
  )
  persistUnitMaster(next)
  return next
}

export function createUnitFromInput(rawLabel: string): MasterUnit {
  const trimmed = rawLabel.trim()
  if (!trimmed) throw new Error("Nama satuan wajib diisi.")
  const code = normalizeUnitCode(trimmed, "")
  if (!code) throw new Error("Kode satuan tidak valid.")
  return upsertMasterUnit({
    code,
    label: trimmed,
    kind: "other",
    active: true,
  })
}
