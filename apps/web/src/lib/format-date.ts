/**
 * R9-06: tanggal tampilan Indonesia yang konsisten ("29 Okt 2026", "29 Okt 2026 14.05 WIB").
 * Tanggal bisnis (YYYY-MM-DD) ditampilkan apa adanya tanpa konversi zona; timestamp ISO
 * dikonversi ke WIB (UTC+7, tanpa DST) secara deterministik — tidak bergantung locale/ICU.
 * Nilai kosong → "—"; nilai tak dikenali dikembalikan apa adanya.
 */
const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000

const pad = (n: number) => String(n).padStart(2, "0")

export function formatTanggal(value: string | null | undefined): string {
  const raw = String(value ?? "").trim()
  if (!raw) return "—"
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
  if (dateOnly) {
    const [, y, m, d] = dateOnly
    const mi = Number(m) - 1
    if (mi < 0 || mi > 11) return raw
    return `${Number(d)} ${BULAN[mi]} ${y}`
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) {
    const t = Date.parse(raw)
    if (Number.isNaN(t)) return raw
    const w = new Date(t + WIB_OFFSET_MS)
    return `${w.getUTCDate()} ${BULAN[w.getUTCMonth()]} ${w.getUTCFullYear()} ${pad(w.getUTCHours())}.${pad(w.getUTCMinutes())} WIB`
  }
  return raw
}
