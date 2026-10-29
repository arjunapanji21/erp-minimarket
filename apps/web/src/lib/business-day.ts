/**
 * Hari kalender bisnis (B23): toko di Indonesia memakai batas hari Asia/Jakarta,
 * bukan UTC — transaksi 00.00–06.59 WIB tidak lagi jatuh ke hari sebelumnya.
 */
export const BUSINESS_TIME_ZONE = "Asia/Jakarta"

const formatterCache = new Map<string, Intl.DateTimeFormat>()

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone)
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
    formatterCache.set(timeZone, f)
  }
  return f
}

/** "YYYY-MM-DD" menurut zona bisnis (default Asia/Jakarta). */
export function businessDate(
  value: Date | string | number = new Date(),
  timeZone: string = BUSINESS_TIME_ZONE,
): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  const parts = formatter(timeZone).formatToParts(date)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ""
  return `${get("year")}-${get("month")}-${get("day")}`
}

/** "YYYYMMDD" untuk nomor dokumen. */
export function businessDateCompact(value: Date | string | number = new Date()): string {
  return businessDate(value).replace(/-/g, "")
}
