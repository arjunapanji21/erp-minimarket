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

export type VfdProtocolId = "plain" | "epson-esc-q"

/** Jalur kirim ke VFD: antrean printer sistem, atau port serial (COM) langsung. */
export type VfdTransport = "printer" | "serial"

/** Baud rate yang didukung perintah serial (format tetap 8N1). */
export const VFD_BAUD_RATES = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200] as const

export const VFD_DEFAULT_BAUD = 9600

/** Layar VFD pelanggan (pole display 2x20) pada perangkat ini. */
export interface VfdSettings {
  enabled: boolean
  /** Nama printer/antrean sistem tempat VFD terpasang (transport "printer"). */
  printer?: string
  protocol: VfdProtocolId
  /** Jalur kirim; kosong = "printer" (perilaku lama). */
  transport?: VfdTransport
  /** Nama port serial, mis. COM3, /dev/cu.usbserial-XXXX, /dev/ttyUSB0 (transport "serial"). */
  serialPort?: string
  /** Baud rate serial; kosong = 9600. Data 8, parity none, stop 1 (tetap). */
  baudRate?: number
}

export interface PrintSettings {
  /** Printer tujuan per peran dokumen pada perangkat ini. */
  receiptPrinter?: string
  documentPrinter?: string
  paperWidthMm: PaperWidthMm
  autoCut: boolean
  copies: number
  footer: string
  /** Layar VFD pelanggan; default nonaktif bila kosong. */
  vfd?: VfdSettings
}

export interface PrintResult {
  printerName: string
  bytesWritten: number
}
