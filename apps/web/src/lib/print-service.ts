import type { PrintJob, PrintResult, PrintSettings, PrinterInfo } from "@starter/contracts"
import { buildEscPBytes, buildEscPosBytes, buildReceiptLayout } from "@starter/core"

/**
 * PrintService (kapabilitas platform — ADR-009).
 * Satu jalur: PrintJob → layout (@starter/core) → byte ESC/POS / ESC/P →
 * printer sistem TANPA dialog lewat command Tauri (Windows spooler RAW;
 * macOS/Linux CUPS `lp -o raw`). Di browser (dev/full-online tanpa native),
 * jatuh ke unduhan file .prn seperti pola donor.
 *
 * Pengaturan printer adalah preferensi PER PERANGKAT (bukan data bisnis),
 * jadi wajar disimpan lokal di perangkat ini.
 */

export const PRINT_SETTINGS_KEY = "starter.print.settings"

/** Default: Epson TM-U220/U330 80mm impact (ESC/POS, tanpa auto-cut). */
export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  paperWidthMm: 80,
  autoCut: false,
  copies: 1,
  footer: "Terima kasih telah berbelanja di LUNAKERAS ERP.",
}

/** Preset printer struk Epson TM-U series 80mm. */
export function applyTmU80Preset(current: PrintSettings): PrintSettings {
  return {
    ...current,
    paperWidthMm: 80,
    autoCut: false,
    footer: current.footer?.trim()
      ? current.footer
      : "Terima kasih telah berbelanja di LUNAKERAS ERP.",
  }
}

export function loadPrintSettings(): PrintSettings {
  try {
    const raw = localStorage.getItem(PRINT_SETTINGS_KEY)
    if (!raw) return { ...DEFAULT_PRINT_SETTINGS }
    return { ...DEFAULT_PRINT_SETTINGS, ...(JSON.parse(raw) as Partial<PrintSettings>) }
  } catch {
    return { ...DEFAULT_PRINT_SETTINGS }
  }
}

export function savePrintSettings(settings: PrintSettings) {
  // Per perangkat (B29): printer Windows/mode/lebar kertas tiap PC kasir berbeda,
  // jadi tidak dikirim ke master agar slave lain tidak tertimpa.
  localStorage.setItem(PRINT_SETTINGS_KEY, JSON.stringify(settings))
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

export async function listPrinters(): Promise<PrinterInfo[]> {
  if (!isTauriRuntime()) return []
  const { invoke } = await import("@tauri-apps/api/core")
  return invoke<PrinterInfo[]>("list_printers")
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export type PrintOutcome =
  | { mode: "printer"; result: PrintResult }
  | { mode: "file"; filename: string }

function downloadPrn(bytes: Uint8Array, job: PrintJob): string {
  const filename = `${(job.documentNo || job.kind || "print").replace(/[^\w.-]+/g, "_")}.prn`
  const blob = new Blob(
    [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
    { type: "application/octet-stream" },
  )
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
  return filename
}

export async function printJob(
  job: PrintJob,
  role: "receipt" | "document" = "receipt",
): Promise<PrintOutcome> {
  const settings = loadPrintSettings()
  const layout = buildReceiptLayout({
    ...job,
    paperWidthMm: job.paperWidthMm ?? settings.paperWidthMm,
    footerLines: job.footerLines ?? (settings.footer ? [settings.footer] : []),
  })

  let printers: PrinterInfo[] = []
  try {
    printers = await listPrinters()
  } catch {
    printers = []
  }
  const targetName =
    role === "document"
      ? settings.documentPrinter ?? settings.receiptPrinter
      : settings.receiptPrinter ?? settings.documentPrinter
  const target = printers.find((p) => p.name === targetName) ?? printers.find((p) => p.isDefault) ?? printers[0]

  const bytes =
    target?.kind === "dot-matrix"
      ? buildEscPBytes(layout)
      : buildEscPosBytes(layout, { autoCut: settings.autoCut, openDrawer: job.openDrawer })

  if (!isTauriRuntime() || !target) {
    return { mode: "file", filename: downloadPrn(bytes, job) }
  }

  const { invoke } = await import("@tauri-apps/api/core")
  const copies = Math.max(1, Math.floor(job.copies ?? settings.copies ?? 1))
  let lastResult: PrintResult | null = null
  for (let copy = 0; copy < copies; copy++) {
    // Salinan ke-2+ diberi label COPY (pola donor dot matrix).
    let copyBytes = bytes
    if (copy > 0) {
      const copyLayout = buildReceiptLayout({
        ...job,
        copyLabel: job.copyLabel ?? "COPY",
        paperWidthMm: job.paperWidthMm ?? settings.paperWidthMm,
        footerLines: job.footerLines ?? (settings.footer ? [settings.footer] : []),
      })
      copyBytes =
        target.kind === "dot-matrix"
          ? buildEscPBytes(copyLayout)
          : buildEscPosBytes(copyLayout, { autoCut: settings.autoCut })
    }
    let lastError: unknown = null
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        lastResult = await invoke<PrintResult>("print_raw", {
          printerName: target.name,
          dataBase64: bytesToBase64(copyBytes),
        })
        lastError = null
        break
      } catch (error) {
        lastError = error
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
    }
    if (lastError) throw lastError instanceof Error ? lastError : new Error(String(lastError))
  }
  return { mode: "printer", result: lastResult as PrintResult }
}

/** Struk uji untuk tombol Test Print di Settings (bukan dokumen bisnis). */
export function buildTestPrintJob(kind: "receipt" | "document"): PrintJob {
  const settings = loadPrintSettings()
  return {
    kind,
    documentNo: "TEST-001",
    storeName: "LUNAKERAS ERP - POS & Back Office",
    headerLines: ["Uji Print Service"],
    metaLines: [
      {
        label: "Jenis",
        value:
          kind === "receipt"
            ? `ESC/POS ${settings.paperWidthMm}mm (TM-U / thermal)`
            : "Dokumen (ESC/P)",
      },
      { label: "Status", value: "Uji koneksi printer" },
    ],
    lines: [{ name: "Item uji cetak", qty: 1, unitPrice: 1000 }],
    total: 1000,
    paperWidthMm: settings.paperWidthMm,
    footerLines: ["Jika struk ini terbaca jelas, printer siap."],
  }
}
