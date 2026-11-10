/**
 * Rentang tanggal bersama untuk filter periode (default MTD).
 */

export type PeriodRange = {
  from: Date
  to: Date
}

/** Preset yang dikenali di UI filter. */
export type PeriodPresetId =
  | "today"
  | "7d"
  | "30d"
  | "week"
  | "mtd"
  | "last-month"
  | "ytd"
  | "custom"

export function startOfDay(d: Date): Date {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

export function endOfDay(d: Date): Date {
  const x = new Date(d)
  x.setHours(23, 59, 59, 999)
  return x
}

/** Awal bulan berjalan → hari ini (Month-to-Date). */
export function monthToDateRange(now: Date = new Date()): PeriodRange {
  const to = endOfDay(now)
  const from = startOfDay(new Date(now.getFullYear(), now.getMonth(), 1))
  return { from, to }
}

export function todayRange(now: Date = new Date()): PeriodRange {
  return { from: startOfDay(now), to: endOfDay(now) }
}

/** N hari terakhir termasuk hari ini. */
export function lastNDaysRange(days: number, now: Date = new Date()): PeriodRange {
  const to = endOfDay(now)
  const from = startOfDay(now)
  from.setDate(from.getDate() - (Math.max(1, days) - 1))
  return { from, to }
}

/** Senin minggu ini → hari ini (Minggu = akhir minggu sebelumnya). */
export function thisWeekRange(now: Date = new Date()): PeriodRange {
  const to = endOfDay(now)
  const from = startOfDay(now)
  const day = from.getDay()
  const mondayOffset = day === 0 ? 6 : day - 1
  from.setDate(from.getDate() - mondayOffset)
  return { from, to }
}

/** Bulan kalender sebelumnya (1 → akhir bulan). */
export function lastMonthRange(now: Date = new Date()): PeriodRange {
  const y = now.getFullYear()
  const m = now.getMonth()
  return {
    from: startOfDay(new Date(y, m - 1, 1)),
    to: endOfDay(new Date(y, m, 0)),
  }
}

/** 1 Jan tahun berjalan → hari ini. */
export function yearToDateRange(now: Date = new Date()): PeriodRange {
  return {
    from: startOfDay(new Date(now.getFullYear(), 0, 1)),
    to: endOfDay(now),
  }
}

export function normalizePeriodRange(range: PeriodRange): PeriodRange {
  const from = startOfDay(range.from)
  const to = endOfDay(range.to)
  if (from.getTime() <= to.getTime()) return { from, to }
  return { from: startOfDay(range.to), to: endOfDay(range.from) }
}

export function rangesEqual(a: PeriodRange, b: PeriodRange): boolean {
  return (
    toDateKey(a.from) === toDateKey(b.from) && toDateKey(a.to) === toDateKey(b.to)
  )
}

export function matchPeriodPreset(
  range: PeriodRange,
  now: Date = new Date(),
): PeriodPresetId {
  const normalized = normalizePeriodRange(range)
  if (rangesEqual(normalized, todayRange(now))) return "today"
  if (rangesEqual(normalized, lastNDaysRange(7, now))) return "7d"
  if (rangesEqual(normalized, lastNDaysRange(30, now))) return "30d"
  if (rangesEqual(normalized, thisWeekRange(now))) return "week"
  if (rangesEqual(normalized, monthToDateRange(now))) return "mtd"
  if (rangesEqual(normalized, lastMonthRange(now))) return "last-month"
  if (rangesEqual(normalized, yearToDateRange(now))) return "ytd"
  return "custom"
}

export function toDateKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

export function parseDateKey(key: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(key.trim())
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return Number.isNaN(d.getTime()) ? null : startOfDay(d)
}

export function isWithinPeriod(
  value: string | Date | number,
  range: PeriodRange,
): boolean {
  const { from, to } = normalizePeriodRange(range)
  const at =
    value instanceof Date
      ? value.getTime()
      : typeof value === "number"
        ? value
        : new Date(value).getTime()
  if (Number.isNaN(at)) return false
  return at >= from.getTime() && at <= to.getTime()
}

/** Semua tanggal (YYYY-MM-DD) inklusif dalam rentang. */
export function eachDayKeys(range: PeriodRange): string[] {
  const { from, to } = normalizePeriodRange(range)
  const keys: string[] = []
  const cursor = startOfDay(from)
  const end = startOfDay(to)
  while (cursor.getTime() <= end.getTime()) {
    keys.push(toDateKey(cursor))
    cursor.setDate(cursor.getDate() + 1)
  }
  return keys
}

export function periodDayCount(range: PeriodRange): number {
  return eachDayKeys(range).length
}

/**
 * Rentang sebelumnya dengan panjang hari yang sama (untuk tren vs periode
 * sebelumnya di dasbor).
 */
export function previousPeriodRange(range: PeriodRange): PeriodRange {
  const normalized = normalizePeriodRange(range)
  const days = Math.max(1, periodDayCount(normalized))
  const to = endOfDay(new Date(normalized.from))
  to.setDate(to.getDate() - 1)
  const from = startOfDay(new Date(to))
  from.setDate(from.getDate() - (days - 1))
  return { from, to }
}

/** Persentase perubahan bulat; 0→positif = +100, keduanya 0 = 0. */
export function percentChange(current: number, previous: number): number {
  if (previous === 0) return current === 0 ? 0 : 100
  return Math.round(((current - previous) / Math.abs(previous)) * 100)
}

export function formatPeriodRangeLabel(
  range: PeriodRange,
  locale: string = "id-ID",
): string {
  const { from, to } = normalizePeriodRange(range)
  const sameDay = toDateKey(from) === toDateKey(to)
  const fmt = (d: Date) =>
    d.toLocaleDateString(locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
    })
  if (sameDay) return fmt(from)
  return `${fmt(from)} – ${fmt(to)}`
}

export function isMonthToDate(range: PeriodRange, now: Date = new Date()): boolean {
  const mtd = monthToDateRange(now)
  return (
    toDateKey(range.from) === toDateKey(mtd.from) &&
    toDateKey(range.to) === toDateKey(mtd.to)
  )
}
