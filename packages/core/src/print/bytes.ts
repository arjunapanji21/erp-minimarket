import { buildFullText, sanitizePrintText, type ReceiptLayout } from "./text-layout.ts"

/**
 * Builder byte printer — port pola donor:
 * - Thermal ESC/POS: gas-next-app `receipt-print.ts` (init, codepage, header
 *   tengah tinggi-ganda, logo raster GS v 0, feed, potong, laci kas).
 * - Dot matrix ESC/P: erp-master `escp_dot_matrix_service.dart` (mode teks,
 *   margin karakter, tanpa potong, form feed di akhir).
 */

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0
  for (const chunk of chunks) total += chunk.length
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

const encode = (value: string) => new TextEncoder().encode(sanitizePrintText(value))

export interface EscPosOptions {
  logoRaster?: Uint8Array | null
  autoCut?: boolean
  openDrawer?: boolean
}

/** Paket ESC/POS thermal: init + header tengah + isi + feed + potong. */
export function buildEscPosBytes(layout: ReceiptLayout, options?: EscPosOptions): Uint8Array {
  const init = new Uint8Array([0x1b, 0x40])
  const codepage = new Uint8Array([0x1b, 0x74, 0x00])
  const alignCenter = new Uint8Array([0x1b, 0x61, 0x01])
  const alignLeft = new Uint8Array([0x1b, 0x61, 0x00])
  const sizeDoubleH = new Uint8Array([0x1d, 0x21, 0x01])
  const sizeNormal = new Uint8Array([0x1d, 0x21, 0x00])
  const feed = new Uint8Array([0x1b, 0x64, 0x02, 0x1b, 0x4a, 0x30])
  const cut = new Uint8Array([0x1d, 0x56, 0x01])
  const drawer = new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa])
  const nl = new Uint8Array([0x0a])

  const chunks: Uint8Array[] = [init, codepage, alignCenter]
  if (options?.logoRaster?.length) chunks.push(options.logoRaster, nl)
  if (layout.storeName.trim()) {
    chunks.push(sizeDoubleH, encode(layout.storeName.trim()), nl, sizeNormal)
  }
  for (const row of layout.headerLines) {
    if (row.trim()) chunks.push(encode(row.trim()), nl)
  }
  chunks.push(alignLeft)
  const body = layout.body.replace(/^\n+/, "").replace(/\n+$/g, "")
  chunks.push(encode(body ? `${body}\n` : ""))
  chunks.push(feed)
  if (options?.autoCut !== false) chunks.push(cut)
  if (options?.openDrawer) chunks.push(drawer)
  return concatBytes(chunks)
}

export interface EscPOptions {
  /** Margin kiri dalam karakter (pola dot matrix donor). */
  marginLeftChars?: number
  marginTopLines?: number
  marginBottomLines?: number
}

/** Paket ESC/P dot matrix: mode teks, tanpa potong, form feed penutup. */
export function buildEscPBytes(layout: ReceiptLayout, options?: EscPOptions): Uint8Array {
  const init = new Uint8Array([0x1b, 0x40])
  const boldOn = new Uint8Array([0x1b, 0x45, 0x01])
  const boldOff = new Uint8Array([0x1b, 0x45, 0x00])
  const nl = new Uint8Array([0x0a])
  const ff = new Uint8Array([0x0c])
  const margin = " ".repeat(Math.max(0, options?.marginLeftChars ?? 0))

  const chunks: Uint8Array[] = [init]
  for (let i = 0; i < (options?.marginTopLines ?? 0); i++) chunks.push(nl)

  const full = buildFullText(layout).split("\n")
  full.forEach((line, index) => {
    if (margin) chunks.push(encode(margin))
    // Baris pertama = nama toko: cetak tebal (pola donor dot matrix).
    if (index === 0 && layout.storeName.trim()) chunks.push(boldOn, encode(line), boldOff, nl)
    else chunks.push(encode(line), nl)
  })

  for (let i = 0; i < (options?.marginBottomLines ?? 0); i++) chunks.push(nl)
  chunks.push(ff)
  return concatBytes(chunks)
}

/** Raster monokrom GS v 0 dari piksel RGBA (dipakai logo thermal). */
export function rgbaToEscPosRaster(
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
): Uint8Array {
  const widthBytes = Math.ceil(width / 8)
  const data = new Uint8Array(widthBytes * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const lum = rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114
      const on = rgba[i + 3] > 128 && lum < 180
      if (on) data[y * widthBytes + (x >> 3)] |= 0x80 >> (x & 7)
    }
  }
  const header = new Uint8Array([
    0x1d, 0x76, 0x30, 0x00,
    widthBytes & 0xff, (widthBytes >> 8) & 0xff,
    height & 0xff, (height >> 8) & 0xff,
  ])
  return concatBytes([header, data])
}
