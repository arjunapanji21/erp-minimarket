import type { VfdSettings } from "@starter/contracts"
import {
  buildVfdBytes,
  centerVfdLine,
  formatRupiah,
  rightAlignVfdLine,
  type VfdProtocol,
} from "@starter/core"
import { loadPrintSettings } from "@/lib/print-service"
import {
  buildVfdInvokeRequest,
  hasVfdTarget,
  resolveVfdBaud,
  resolveVfdTransport,
} from "@/lib/vfd-transport"

/**
 * Pengirim layar VFD pelanggan (pole display 2x20).
 * Byte dikirim lewat perintah Tauri sesuai transport di Pengaturan → Cetak:
 * `print_raw` (antrean printer, bawaan) atau `vfd_write_serial` (port COM). Di browser (tanpa Tauri) semua fungsi no-op. Kegagalan
 * kirim hanya dicatat di console — tidak pernah melempar ke kasir.
 */

export const DEFAULT_VFD_SETTINGS: VfdSettings = {
  enabled: false,
  protocol: "plain",
}

export type VfdFrame = readonly [line1: string, line2: string]

export function loadVfdSettings(): VfdSettings {
  return { ...DEFAULT_VFD_SETTINGS, ...(loadPrintSettings().vfd ?? {}) }
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

// Antrean serial: urutan layar harus sama dengan urutan pemanggilan.
let queue: Promise<void> = Promise.resolve()
let lastSentKey = ""

async function sendBytes(settings: VfdSettings, bytes: Uint8Array): Promise<void> {
  const request = buildVfdInvokeRequest(settings, bytesToBase64(bytes))
  if (!request) return
  const { invoke } = await import("@tauri-apps/api/core")
  await invoke(request.command, request.args)
}

/**
 * Tampilkan dua baris di VFD. Aman dipanggil kapan saja: tidak melempar,
 * tidak menunggu, dan melewati frame yang sama dengan frame terakhir.
 * `force` mengabaikan pengaturan `enabled` (dipakai tombol "Tes tampilan")
 * dan pemeriksaan frame duplikat.
 */
export function showVfd(
  frame: VfdFrame,
  options?: { force?: boolean; settings?: VfdSettings },
): Promise<void> {
  const settings = options?.settings ?? loadVfdSettings()
  const force = options?.force === true
  if ((!settings.enabled && !force) || !hasVfdTarget(settings) || !isTauriRuntime()) {
    return Promise.resolve()
  }
  const protocol: VfdProtocol = settings.protocol
  const target =
    resolveVfdTransport(settings) === "serial"
      ? `serial:${settings.serialPort?.trim()}@${resolveVfdBaud(settings)}`
      : `printer:${settings.printer}`
  const key = `${target}|${protocol}|${frame[0]}|${frame[1]}`
  if (!force && key === lastSentKey) return Promise.resolve()
  lastSentKey = key

  queue = queue
    .then(() => sendBytes(settings, buildVfdBytes(frame[0], frame[1], protocol)))
    .catch((error) => {
      lastSentKey = ""
      console.warn("[vfd] gagal mengirim ke layar pelanggan:", error)
    })
  return queue
}

/** Tes tampilan dari Pengaturan; `error` berisi pesan dari perintah Tauri bila gagal. */
export async function testVfd(
  settings: VfdSettings,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!hasVfdTarget(settings) || !isTauriRuntime()) {
    return { ok: false, error: "Tujuan VFD belum diisi atau bukan aplikasi desktop" }
  }
  try {
    await sendBytes(settings, buildVfdBytes("TES VFD", "Layar siap", settings.protocol))
    return { ok: true }
  } catch (error) {
    console.warn("[vfd] tes tampilan gagal:", error)
    return { ok: false, error: typeof error === "string" ? error : error instanceof Error ? error.message : "Gagal mengirim" }
  }
}

// ---- Frame layar kasir ------------------------------------------------------

export function vfdIdleFrame(storeName: string): VfdFrame {
  return [centerVfdLine("SELAMAT DATANG"), centerVfdLine(storeName)]
}

/** Nama barang (dipotong 20) + harga satuan rata kanan di baris 2. */
export function vfdItemFrame(name: string, unitPrice: number): VfdFrame {
  return [name, rightAlignVfdLine(formatRupiah(unitPrice))]
}

export function vfdTotalFrame(total: number): VfdFrame {
  return ["TOTAL", rightAlignVfdLine(formatRupiah(total))]
}

export function vfdPaymentFrame(total: number): VfdFrame {
  return [centerVfdLine("TOTAL BAYAR"), rightAlignVfdLine(formatRupiah(total))]
}

export function vfdThanksFrame(): VfdFrame {
  return [centerVfdLine("TERIMA KASIH"), centerVfdLine("")]
}
