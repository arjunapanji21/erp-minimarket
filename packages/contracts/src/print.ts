/**
 * Kontrak Print Service (kapabilitas platform — ADR-009).
 * UI/modul mengirim PrintJob; UI tidak tahu printer fisik apa yang menerima.
 */

export type PrinterKind = "thermal" | "dot-matrix" | "system" | "unknown"

export type PaperWidthMm = 58 | 80

export interface PrinterInfo {
  /** Nama antrean printer di OS (unik per perangkat). */
  name: string
  kind: PrinterKind
  isDefault: boolean
}

export interface PrintJobLine {
  name: string
  qty: number
  unitLabel?: string
  unitPrice: number
  lineTotal?: number
  /** Baris keterangan tambahan (mis. nomor seri), dicetak menjorok. */
  note?: string
}

export interface PrintJobPayment {
  method: string
  amount: number
}

export interface PrintJob {
  /** Jenis dokumen, bebas per solusi: "receipt" | "invoice" | "ticket" | … */
  kind: string
  /** Nomor dokumen yang dicetak (untuk audit/reprint). */
  documentNo?: string
  /** Label salinan, mis. "COPY". Kosong = asli. */
  copyLabel?: string
  storeName: string
  headerLines?: string[]
  metaLines?: { label: string; value: string }[]
  lines: PrintJobLine[]
  totalLabel?: string
  total: number
  payments?: PrintJobPayment[]
  change?: number
  footerLines?: string[]
  /** Lebar kertas target; default mengikuti pengaturan printer tujuan. */
  paperWidthMm?: PaperWidthMm
  copies?: number
  openDrawer?: boolean
}

export interface PrintSettings {
  /** Printer tujuan per peran dokumen pada perangkat ini. */
  receiptPrinter?: string
  documentPrinter?: string
  paperWidthMm: PaperWidthMm
  autoCut: boolean
  copies: number
  footer: string
}

export interface PrintResult {
  printerName: string
  bytesWritten: number
}
