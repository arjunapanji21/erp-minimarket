/**
 * Encoder layar VFD pelanggan (pole display 2 baris x 20 karakter).
 * Murni (tanpa I/O): hanya menghasilkan byte untuk dikirim ke perangkat.
 *
 * Mode protokol:
 * - "plain" (default): ESC @ (init), 0x0C (bersihkan layar), baris 1, CR LF, baris 2.
 * - "epson-esc-q": pola Epson-compatible (DM-D/Aedex): ESC Q A <baris atas> CR,
 *   ESC Q B <baris bawah> CR.
 *
 * Catatan: protokol yang benar bergantung pada unit VFD; belum diuji di perangkat.
 */

export type VfdProtocol = "plain" | "epson-esc-q"

export const VFD_COLUMNS = 20

const ESC = 0x1b
const CR = 0x0d
const LF = 0x0a
const CLEAR = 0x0c

/** Hanya ASCII aman (0x20-0x7E): diakritik dilucuti, karakter lain jadi "?". */
export function sanitizeVfdText(text: string): string {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/[^\x20-\x7e]/g, "?")
}

/** Potong / pad kanan sampai tepat `columns` karakter. */
export function fitVfdLine(text: string, columns = VFD_COLUMNS): string {
  return sanitizeVfdText(text).slice(0, columns).padEnd(columns, " ")
}

/** Teks di tengah baris, panjang tepat `columns`. */
export function centerVfdLine(text: string, columns = VFD_COLUMNS): string {
  const t = sanitizeVfdText(text).slice(0, columns)
  const left = Math.floor((columns - t.length) / 2)
  return `${" ".repeat(left)}${t}`.padEnd(columns, " ")
}

/** Teks rata kanan (mis. harga), panjang tepat `columns`. */
export function rightAlignVfdLine(text: string, columns = VFD_COLUMNS): string {
  const t = sanitizeVfdText(text)
  return t.length >= columns ? t.slice(t.length - columns) : t.padStart(columns, " ")
}

/** Format rupiah ASCII: 15000 -> "Rp 15.000" (dibulatkan; negatif "-Rp 1.000"). */
export function formatRupiah(amount: number): string {
  const value = Number.isFinite(amount) ? Math.round(amount) : 0
  const digits = String(Math.abs(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ".")
  return `${value < 0 ? "-" : ""}Rp ${digits}`
}

function ascii(text: string): number[] {
  return Array.from(text, (ch) => ch.charCodeAt(0))
}

/** Byte untuk layar 2x20; tiap baris dipotong / di-pad tepat 20 karakter. */
export function buildVfdBytes(
  line1: string,
  line2: string,
  protocol: VfdProtocol = "plain",
): Uint8Array {
  const row1 = fitVfdLine(line1)
  const row2 = fitVfdLine(line2)
  if (protocol === "epson-esc-q") {
    return new Uint8Array([
      ESC, 0x40,
      CLEAR,
      ESC, 0x51, 0x41, ...ascii(row1), CR,
      ESC, 0x51, 0x42, ...ascii(row2), CR,
    ])
  }
  return new Uint8Array([ESC, 0x40, CLEAR, ...ascii(row1), CR, LF, ...ascii(row2)])
}
