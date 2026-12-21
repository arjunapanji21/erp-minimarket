import type { VfdSettings, VfdTransport } from "@starter/contracts"
import { VFD_BAUD_RATES, VFD_DEFAULT_BAUD } from "@starter/contracts"

/**
 * Pemilihan jalur kirim VFD dan pembentukan permintaan perintah Tauri.
 * Murni (tanpa Tauri/DOM) agar bisa diuji langsung.
 */

export interface VfdInvokeRequest {
  command: "print_raw" | "vfd_write_serial"
  args: Record<string, string | number>
}

/** Transport efektif: hanya "serial" yang eksplisit; selain itu "printer" (pengaturan lama). */
export function resolveVfdTransport(settings: Pick<VfdSettings, "transport">): VfdTransport {
  return settings.transport === "serial" ? "serial" : "printer"
}

/** Baud efektif; nilai di luar daftar jatuh ke 9600. */
export function resolveVfdBaud(settings: Pick<VfdSettings, "baudRate">): number {
  const baud = settings.baudRate
  return typeof baud === "number" && (VFD_BAUD_RATES as readonly number[]).includes(baud)
    ? baud
    : VFD_DEFAULT_BAUD
}

/** Tujuan sudah diisi untuk transport terpilih? */
export function hasVfdTarget(settings: VfdSettings): boolean {
  return resolveVfdTransport(settings) === "serial"
    ? Boolean(settings.serialPort?.trim())
    : Boolean(settings.printer)
}

/** Label tujuan untuk pesan UI. */
export function vfdTargetLabel(settings: VfdSettings): string {
  return resolveVfdTransport(settings) === "serial"
    ? (settings.serialPort?.trim() ?? "")
    : (settings.printer ?? "")
}

/** Permintaan invoke untuk transport terpilih; null bila tujuan belum diisi. */
export function buildVfdInvokeRequest(
  settings: VfdSettings,
  dataBase64: string,
): VfdInvokeRequest | null {
  if (!hasVfdTarget(settings)) return null
  if (resolveVfdTransport(settings) === "serial") {
    return {
      command: "vfd_write_serial",
      args: {
        port: (settings.serialPort ?? "").trim(),
        baud: resolveVfdBaud(settings),
        dataBase64,
      },
    }
  }
  return {
    command: "print_raw",
    args: { printerName: settings.printer ?? "", dataBase64 },
  }
}
