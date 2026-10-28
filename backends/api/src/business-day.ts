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
