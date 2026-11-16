/**
 * Hari bisnis toko (R9-10): batas hari Asia/Jakarta (WIB, UTC+7 tanpa DST), sama dengan
 * `businessDate` di web. Sebelumnya mutasi buatan server memakai tanggal UTC sehingga
 * transaksi 00.00–06.59 WIB tercatat di hari sebelumnya.
 */
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

/** "YYYY-MM-DD" menurut WIB; nilai tidak valid → tanggal WIB saat ini. */
export function businessDate(value: Date | string | number = new Date()): string {
  let t = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(String(value));
  if (!Number.isFinite(t)) t = Date.now();
  return new Date(t + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/;

/** Hari bisnis WIB dari tanggal "YYYY-MM-DD" atau stempel ISO (dengan zona); selain itu 10 karakter pertama. */
export function businessDayKey(value: unknown): string {
  const s = String(value ?? "");
  return ISO_WITH_ZONE.test(s) ? businessDate(s) : s.slice(0, 10);
}

/**
 * Ekspresi SQLite (deterministik, aman untuk indeks) = `businessDayKey` untuk ekspresi nilai `v`:
 * stempel ISO dengan zona digeser +7 jam; nilai lain dipotong 10 karakter.
 */
export function wibDaySql(v: string): string {
  return `CASE WHEN ${v} LIKE '____-__-__T%' AND (${v} LIKE '%Z' OR ${v} GLOB '*[+-][0-9][0-9]:[0-9][0-9]') THEN date(${v}, '+7 hours') ELSE substr(COALESCE(${v}, ''), 1, 10) END`;
}

/** Hari bisnis nota penjualan: `completedAt`, lalu `businessDate`. */
export function saleDaySql(dataCol = "data"): string {
  return wibDaySql(`COALESCE(json_extract(${dataCol}, '$.completedAt'), json_extract(${dataCol}, '$.businessDate'))`);
}
