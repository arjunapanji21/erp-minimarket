/**
 * Parse/format nominal uang untuk input kasir (N02).
 *
 * Masalah lama: tombol uang cepat memformat "10.000" (id-ID), tetapi parser hanya
 * membuang koma → "10.000" terbaca 10. Modul ini selalu memakai pemisah ribuan &
 * desimal milik locale aktif, dan untuk mata uang tanpa desimal (IDR/JPY) semua
 * karakter non-digit dibuang sehingga hasilnya selalu bilangan bulat.
 *
 * Murni (tanpa alias `@/`) agar bisa diuji langsung dengan `node`.
 */

export type MoneyInputFormat = {
  locale: string
  fractionDigits: number
}

type Separators = { group: string; decimal: string }

const separatorCache = new Map<string, Separators>()

export function localeSeparators(locale: string): Separators {
  const key = locale || "id-ID"
  const cached = separatorCache.get(key)
  if (cached) return cached
  let group = "."
  let decimal = ","
  try {
    const parts = new Intl.NumberFormat(key).formatToParts(1234567.5)
    group = parts.find((p) => p.type === "group")?.value ?? group
    decimal = parts.find((p) => p.type === "decimal")?.value ?? decimal
  } catch {
    // locale tidak dikenal → default Indonesia
  }
  const result = { group, decimal }
  separatorCache.set(key, result)
  return result
}

function groupDigits(digits: string, group: string): string {
  const trimmed = digits.replace(/^0+(?=\d)/, "")
  return trimmed.replace(/\B(?=(\d{3})+(?!\d))/g, group)
}

/** Format angka untuk kolom input (contoh id-ID: 10000 → "10.000"). */
export function formatAmountInput(value: number, fmt: MoneyInputFormat): string {
  if (!Number.isFinite(value)) return ""
  const digits = Math.max(0, fmt.fractionDigits)
  const factor = 10 ** digits
  const rounded = Math.round(value * factor) / factor
  return new Intl.NumberFormat(fmt.locale || "id-ID", {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits === 0 || Number.isInteger(rounded) ? 0 : digits,
    useGrouping: true,
  }).format(rounded)
}

/**
 * Rapikan ketikan kasir sambil tetap memakai pemisah ribuan locale.
 * IDR: semua non-digit dibuang ("10.000", "10,000", "Rp10 000" → "10.000").
 */
export function sanitizeAmountInput(raw: string, fmt: MoneyInputFormat): string {
  const { group, decimal } = localeSeparators(fmt.locale)
  if (fmt.fractionDigits <= 0) {
    const digits = stripMinorUnits(raw).replace(/\D/g, "")
    if (!digits) return ""
    return groupDigits(digits, group)
  }
  // Mata uang berdesimal: separator desimal = karakter terakhir yang cocok.
  const cleaned = raw.replace(new RegExp(`[^\\d${escapeRe(decimal)}]`, "g"), "")
  if (!cleaned) return ""
  const idx = cleaned.indexOf(decimal)
  const intRaw = (idx === -1 ? cleaned : cleaned.slice(0, idx)) || "0"
  const intPart = groupDigits(intRaw.replace(/\D/g, ""), group)
  if (idx === -1) return intPart
  const dec = cleaned.slice(idx + decimal.length).replace(/\D/g, "").slice(0, fmt.fractionDigits)
  return `${intPart}${decimal}${dec}`
}

/** Parse tampilan input → angka. Kosong/rusak → NaN. */
export function parseAmountInput(display: string, fmt: MoneyInputFormat): number {
  if (!display || !display.trim()) return Number.NaN
  if (fmt.fractionDigits <= 0) {
    const digits = stripMinorUnits(display).replace(/\D/g, "")
    return digits ? Number(digits) : Number.NaN
  }
  const { group, decimal } = localeSeparators(fmt.locale)
  let s = display.replace(/[\s\u00a0\u202f]/g, "")
  s = s.split(group).join("")
  if (decimal !== ".") s = s.split(decimal).join(".")
  s = s.replace(/[^\d.-]/g, "")
  const n = Number.parseFloat(s)
  return Number.isFinite(n) ? n : Number.NaN
}

/** Bulatkan nominal ke satuan mata uang (IDR → rupiah bulat). */
export function roundToCurrencyUnit(value: number, fractionDigits: number): number {
  if (!Number.isFinite(value)) return 0
  const factor = 10 ** Math.max(0, fractionDigits)
  return Math.round(value * factor) / factor
}

/**
 * Mata uang tanpa desimal: buang sen di akhir (",50" / ".5"), tetapi pertahankan
 * pemisah ribuan ("10.000", "10,000" — selalu 3 digit setelah pemisah).
 */
function stripMinorUnits(raw: string): string {
  return raw.trim().replace(/[.,]\d{1,2}$/, "")
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
