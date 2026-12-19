/**
 * Filter tanggal untuk halaman daftar (ResourceDataTable).
 *
 * Murni (tanpa React) agar bisa dites. Semua perbandingan memakai string tanggal bisnis
 * `YYYY-MM-DD` menurut WIB (lihat `business-day.ts`), inklusif di kedua ujung.
 *
 * URL: `?from=YYYY-MM-DD&to=YYYY-MM-DD` untuk rentang, `?range=all` untuk "Semua waktu".
 * Tanpa parameter = default halaman. Halaman dengan lebih dari satu tabel memakai `urlKey`
 * sebagai awalan (`<urlKey>_from`, `<urlKey>_to`, `<urlKey>_range`).
 */
import { businessDate } from "@/lib/business-day"

export type ListDatePreset = "30d" | "mtd" | "all"

export type ListDateFilterConfig<TRow> = {
  /** Mengambil tanggal baris: "YYYY-MM-DD", timestamp ISO, atau epoch ms. */
  field: (row: TRow) => string | number | Date | null | undefined
  /** Nama bidang untuk label (mis. "Tanggal GRN"). */
  label: string
  /**
   * Baris yang tetap tampil walau di luar rentang (mis. tagihan yang belum lunas, perintah
   * produksi yang masih berjalan) — pekerjaan terbuka tidak boleh tersembunyi oleh filter.
   */
  keepVisible?: (row: TRow) => boolean
  /** Rentang awal bila URL tidak menentukan. */
  defaultPreset: ListDatePreset
  /** Awalan parameter URL bila satu halaman punya beberapa tabel. */
  urlKey?: string
}

export type ListDateSelection =
  | { kind: "all" }
  | { kind: "range"; from: string; to: string }

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/

export function isDateKey(value: string | null | undefined): value is string {
  if (!value) return false
  const m = DATE_KEY.exec(value)
  if (!m) return false
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const probe = new Date(Date.UTC(y, mo - 1, d))
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === mo - 1 &&
    probe.getUTCDate() === d
  )
}

function shiftDateKey(key: string, days: number): string {
  const m = DATE_KEY.exec(key)!
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + days * 86_400_000
  const d = new Date(t)
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0")
  const dd = String(d.getUTCDate()).padStart(2, "0")
  return `${d.getUTCFullYear()}-${mm}-${dd}`
}

/** Pilihan default untuk preset halaman, dihitung dari hari bisnis (WIB) sekarang. */
export function defaultSelection(
  preset: ListDatePreset,
  now: Date = new Date(),
): ListDateSelection {
  if (preset === "all") return { kind: "all" }
  const today = businessDate(now)
  if (preset === "mtd") return { kind: "range", from: `${today.slice(0, 8)}01`, to: today }
  return { kind: "range", from: shiftDateKey(today, -29), to: today }
}

export function selectionsEqual(a: ListDateSelection, b: ListDateSelection): boolean {
  if (a.kind === "all" || b.kind === "all") return a.kind === b.kind
  return a.from === b.from && a.to === b.to
}

function paramNames(urlKey?: string) {
  const p = urlKey ? `${urlKey}_` : ""
  return { from: `${p}from`, to: `${p}to`, range: `${p}range` }
}

/** Baca pilihan dari query string; nilai rusak jatuh ke default. */
export function readSelection(
  params: URLSearchParams,
  defaultPreset: ListDatePreset,
  urlKey?: string,
  now: Date = new Date(),
): ListDateSelection {
  const names = paramNames(urlKey)
  if (params.get(names.range) === "all") return { kind: "all" }
  const from = params.get(names.from)
  const to = params.get(names.to)
  if (isDateKey(from) && isDateKey(to)) {
    return from <= to ? { kind: "range", from, to } : { kind: "range", from: to, to: from }
  }
  return defaultSelection(defaultPreset, now)
}

/**
 * Tulis pilihan ke salinan query string. Sama dengan default → parameter dihapus
 * (URL tetap bersih); parameter lain tidak disentuh.
 */
export function writeSelection(
  params: URLSearchParams,
  selection: ListDateSelection,
  defaultPreset: ListDatePreset,
  urlKey?: string,
  now: Date = new Date(),
): URLSearchParams {
  const names = paramNames(urlKey)
  const next = new URLSearchParams(params)
  next.delete(names.from)
  next.delete(names.to)
  next.delete(names.range)
  if (selectionsEqual(selection, defaultSelection(defaultPreset, now))) return next
  if (selection.kind === "all") {
    next.set(names.range, "all")
  } else {
    next.set(names.from, selection.from)
    next.set(names.to, selection.to)
  }
  return next
}

/** Tanggal bisnis WIB "YYYY-MM-DD" dari nilai baris; "" bila tidak terbaca. */
export function rowDateKey(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined || value === "") return ""
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (isDateKey(trimmed)) return trimmed
  }
  return businessDate(value)
}

/**
 * Baris tanpa tanggal terbaca TIDAK disembunyikan (data lama yang kosong tidak boleh
 * tampak hilang); selain itu inklusif `from <= tanggal <= to` dalam WIB.
 */
export function rowInSelection(
  value: string | number | Date | null | undefined,
  selection: ListDateSelection,
): boolean {
  if (selection.kind === "all") return true
  const key = rowDateKey(value)
  if (!key) return true
  return key >= selection.from && key <= selection.to
}

export function filterRowsByDate<TRow>(
  rows: readonly TRow[],
  config: Pick<ListDateFilterConfig<TRow>, "field" | "keepVisible">,
  selection: ListDateSelection,
): TRow[] {
  if (selection.kind === "all") return rows as TRow[]
  const { field, keepVisible } = config
  return rows.filter(
    (row) => rowInSelection(field(row), selection) || (keepVisible?.(row) ?? false),
  )
}
