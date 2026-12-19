import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib"
import type { CompanyInfo } from "@/lib/company-info"
import { formatTanggal } from "@/lib/format-date"
import {
  formatPoMoney,
  poLineTotal,
  poStatusLabel,
  poTotal,
  type PurchaseOrder,
} from "@/lib/po-store"
import type { Vendor } from "@/lib/vendor-store"

/**
 * Purchase Order PDF (A4) — dibuat lokal di browser dengan pdf-lib, tanpa DOM.
 * Font standar Helvetica (WinAnsi): karakter di luar jangkauan diganti/dibersihkan
 * lewat `pdfSafeText`. PO di aplikasi belum punya diskon/PPN per baris, jadi
 * dokumen hanya menampilkan jumlah per baris dan total.
 */

const PAGE_W = 595.28
const PAGE_H = 841.89
const MARGIN = 40
const CONTENT_W = PAGE_W - MARGIN * 2
const BOTTOM = MARGIN + 18

const INK = rgb(0.04, 0.04, 0.04)
const MUTED = rgb(0.38, 0.38, 0.38)
const LINE = rgb(0.72, 0.72, 0.72)
const HEAD_BG = rgb(0.95, 0.95, 0.95)

const PUNCT_MAP: Record<string, string> = {
  "\u2013": "-",
  "\u2014": "-",
  "\u2212": "-",
  "\u2018": "'",
  "\u2019": "'",
  "\u201C": '"',
  "\u201D": '"',
  "\u2026": "...",
  "\u2022": "*",
  "\u00B7": "-",
  "\u00A0": " ",
  "\u200B": "",
  "\t": " ",
}

/** Ganti/bersihkan karakter yang tidak ada di WinAnsi (Helvetica standar). */
export function pdfSafeText(value: string): string {
  let out = ""
  for (const ch of String(value ?? "").replace(/\r\n?/g, "\n")) {
    if (ch === "\n") {
      out += "\n"
      continue
    }
    if (ch in PUNCT_MAP) {
      out += PUNCT_MAP[ch]
      continue
    }
    const code = ch.codePointAt(0) ?? 0
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa1 && code <= 0xff)) {
      out += ch
      continue
    }
    if (code === 0x20ac) {
      out += ch
      continue
    }
    // Hilangkan tanda diakritik (mis. "ā" -> "a"); sisanya dibuang.
    const base = ch.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    for (const b of base) {
      const bc = b.codePointAt(0) ?? 0
      if (bc >= 0x20 && bc <= 0x7e) out += b
    }
  }
  return out
}

function wrapLine(text: string, font: PDFFont, size: number, maxW: number): string[] {
  const words = text.split(/ +/).filter(Boolean)
  const lines: string[] = []
  let cur = ""
  const push = (s: string) => lines.push(s)
  for (const word of words) {
    let w = word
    // Pecah kata yang lebih lebar dari kolom.
    while (font.widthOfTextAtSize(w, size) > maxW && w.length > 1) {
      let cut = w.length - 1
      while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > maxW) cut -= 1
      if (cur) {
        push(cur)
        cur = ""
      }
      push(w.slice(0, cut))
      w = w.slice(cut)
    }
    const trial = cur ? `${cur} ${w}` : w
    if (font.widthOfTextAtSize(trial, size) <= maxW) {
      cur = trial
    } else {
      if (cur) push(cur)
      cur = w
    }
  }
  if (cur) push(cur)
  return lines.length ? lines : [""]
}

function wrap(text: string, font: PDFFont, size: number, maxW: number): string[] {
  return pdfSafeText(text)
    .split("\n")
    .flatMap((part) => wrapLine(part, font, size, maxW))
}

function formatQty(value: number): string {
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 3 }).format(value)
}

function money(amount: number, po: PurchaseOrder): string {
  return pdfSafeText(formatPoMoney(amount, po.currency))
}

/** Nama berkas PDF yang aman untuk semua OS. */
export function poPdfFileName(po: Pick<PurchaseOrder, "number">): string {
  const safe = pdfSafeText(po.number).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "")
  return `PO-${safe || "dokumen"}.pdf`
}

export async function buildPurchaseOrderPdf(
  po: PurchaseOrder,
  company: CompanyInfo,
  vendor?: Vendor | null,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  doc.setTitle(pdfSafeText(`Purchase Order ${po.number}`))
  doc.setProducer("LUNAKERAS ERP")
  doc.setCreator("LUNAKERAS ERP")

  let page: PDFPage = doc.addPage([PAGE_W, PAGE_H])
  let y = PAGE_H - MARGIN

  const text = (
    s: string,
    x: number,
    yy: number,
    opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; right?: number } = {},
  ) => {
    const size = opts.size ?? 9
    const f = opts.bold ? bold : font
    const safe = pdfSafeText(s).replace(/\n/g, " ")
    const px = opts.right !== undefined ? opts.right - f.widthOfTextAtSize(safe, size) : x
    page.drawText(safe, { x: px, y: yy, size, font: f, color: opts.color ?? INK })
  }
  const hline = (yy: number, color = LINE, thickness = 0.6) =>
    page.drawLine({
      start: { x: MARGIN, y: yy },
      end: { x: PAGE_W - MARGIN, y: yy },
      thickness,
      color,
    })

  // ---- Kop toko ----
  text(company.name, MARGIN, y - 14, { size: 15, bold: true })
  y -= 14
  const headerLines: string[] = []
  if (company.address) headerLines.push(...wrap(company.address, font, 9, CONTENT_W * 0.62))
  const contact = [company.phone && `Telp: ${company.phone}`, company.email].filter(Boolean).join("  |  ")
  if (contact) headerLines.push(...wrap(contact, font, 9, CONTENT_W * 0.62))
  for (const l of headerLines) {
    y -= 12
    text(l, MARGIN, y, { color: MUTED })
  }
  text("PURCHASE ORDER", 0, PAGE_H - MARGIN - 14, { size: 16, bold: true, right: PAGE_W - MARGIN })
  y -= 10
  hline(y, INK, 1.2)
  y -= 8

  // ---- Info PO & supplier ----
  const colW = CONTENT_W / 2 - 10
  const rightX = MARGIN + CONTENT_W / 2 + 10
  const metaTop = y
  let yl = metaTop
  const label = (s: string, x: number, yy: number) => text(s, x, yy, { size: 8, color: MUTED })
  const metaRows: [string, string][] = [
    ["Nomor PO", po.number],
    ["Tanggal", formatTanggal(po.date)],
    ["Status", poStatusLabel(po.status)],
  ]
  for (const [k, v] of metaRows) {
    yl -= 13
    label(k, MARGIN, yl)
    text(v, MARGIN + 62, yl, { bold: true })
  }
  let yr = metaTop - 13
  label("Pemasok", rightX, yr)
  const vendorName = vendor?.name || po.vendor || "-"
  for (const l of wrap(vendorName, bold, 10, colW)) {
    yr -= 12
    text(l, rightX, yr, { size: 10, bold: true })
  }
  const vendorLines: string[] = []
  if (vendor?.contactPerson) vendorLines.push(`Kontak: ${vendor.contactPerson}`)
  if (vendor?.phone) vendorLines.push(`Telp: ${vendor.phone}`)
  if (vendor?.email) vendorLines.push(vendor.email)
  const addr = [vendor?.address, vendor?.city].filter(Boolean).join(", ")
  if (addr) vendorLines.push(addr)
  for (const l of vendorLines.flatMap((s) => wrap(s, font, 9, colW))) {
    yr -= 11
    text(l, rightX, yr, { color: MUTED })
  }
  y = Math.min(yl, yr) - 14

  // ---- Tabel ----
  const cols = {
    no: { x: MARGIN + 4, w: 20 },
    name: { x: MARGIN + 28, w: 216 },
    qty: { right: MARGIN + 322 },
    unit: { x: MARGIN + 330, w: 44 },
    price: { right: MARGIN + 442 },
    total: { right: PAGE_W - MARGIN - 4 },
  }
  const drawTableHeader = () => {
    page.drawRectangle({ x: MARGIN, y: y - 16, width: CONTENT_W, height: 18, color: HEAD_BG })
    const ty = y - 11
    text("No", cols.no.x, ty, { size: 8, bold: true })
    text("Nama barang", cols.name.x, ty, { size: 8, bold: true })
    text("Qty", 0, ty, { size: 8, bold: true, right: cols.qty.right })
    text("Satuan", cols.unit.x, ty, { size: 8, bold: true })
    text("Harga satuan", 0, ty, { size: 8, bold: true, right: cols.price.right })
    text("Jumlah", 0, ty, { size: 8, bold: true, right: cols.total.right })
    y -= 18
  }
  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H])
    y = PAGE_H - MARGIN
  }
  drawTableHeader()

  po.lines.forEach((line, i) => {
    const nameLines = wrap(line.description || "-", font, 9, cols.name.w)
    const sku = line.sku ? wrap(`SKU: ${line.sku}`, font, 7.5, cols.name.w) : []
    const rowH = nameLines.length * 11 + sku.length * 9.5 + 7
    if (y - rowH < BOTTOM) {
      newPage()
      drawTableHeader()
    }
    const top = y - 11
    text(String(i + 1), cols.no.x, top)
    nameLines.forEach((l, idx) => text(l, cols.name.x, top - idx * 11))
    sku.forEach((l, idx) =>
      text(l, cols.name.x, top - nameLines.length * 11 + 1.5 - idx * 9.5, { size: 7.5, color: MUTED }),
    )
    text(formatQty(line.quantity), 0, top, { right: cols.qty.right })
    text(line.unit || "-", cols.unit.x, top)
    text(money(line.unitPrice, po), 0, top, { right: cols.price.right })
    text(money(poLineTotal(line), po), 0, top, { right: cols.total.right })
    y -= rowH
    hline(y)
  })

  // ---- Total ----
  const needBelow = 30 + (po.notes ? 50 : 0) + 90
  if (y - needBelow < BOTTOM) newPage()
  y -= 8
  const totalText = money(poTotal(po), po)
  text("TOTAL", cols.price.right - 60, y - 10, { size: 10, bold: true })
  text(totalText, 0, y - 10, { size: 11, bold: true, right: cols.total.right })
  y -= 22
  hline(y, INK, 1)
  y -= 8

  // ---- Catatan ----
  if (po.notes?.trim()) {
    y -= 8
    text("Catatan", MARGIN, y, { size: 8, bold: true, color: MUTED })
    for (const l of wrap(po.notes, font, 9, CONTENT_W)) {
      if (y - 12 < BOTTOM + 70) {
        newPage()
      }
      y -= 12
      text(l, MARGIN, y)
    }
  }

  // ---- Tanda tangan ----
  if (y - 80 < BOTTOM) newPage()
  const sigY = Math.max(BOTTOM + 8, y - 70)
  const sigW = 150
  const sig = (label: string, x: number) => {
    page.drawLine({
      start: { x, y: sigY },
      end: { x: x + sigW, y: sigY },
      thickness: 0.6,
      color: INK,
    })
    text(label, x, sigY - 11, { size: 8, color: MUTED })
  }
  sig("Dibuat oleh", MARGIN)
  sig("Disetujui oleh", PAGE_W - MARGIN - sigW)

  // ---- Nomor halaman ----
  const pages = doc.getPages()
  pages.forEach((p, idx) => {
    const label = `Halaman ${idx + 1}/${pages.length}  -  ${pdfSafeText(po.number)}`
    p.drawText(label, {
      x: PAGE_W - MARGIN - font.widthOfTextAtSize(label, 7.5),
      y: MARGIN - 14,
      size: 7.5,
      font,
      color: MUTED,
    })
  })

  return doc.save()
}
