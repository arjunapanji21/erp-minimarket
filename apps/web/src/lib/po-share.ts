import type { CompanyInfo } from "@/lib/company-info"
import { formatTanggal } from "@/lib/format-date"
import { buildPurchaseOrderPdf, poPdfFileName } from "@/lib/po-pdf"
import { formatPoMoney, poTotal, type PurchaseOrder } from "@/lib/po-store"
import type { Vendor } from "@/lib/vendor-store"

/**
 * Kirim PO sebagai PDF ke WhatsApp owner — tanpa WhatsApp Business API dan
 * tanpa server: PDF dibuat lokal, lalu dibagikan lewat lembar bagikan perangkat
 * (HP) atau diunduh + tautan wa.me (PC / desktop).
 */

export const WA_MIN_DIGITS = 9
export const WA_MAX_DIGITS = 15

export type WhatsappNumberResult =
  | { ok: true; number: string }
  | { ok: false; error: string }

/**
 * 08xxxx -> 628xxxx; spasi, tanda hubung, kurung, titik, dan "+" dibuang.
 * Valid bila 9-15 digit setelah normalisasi.
 */
export function normalizeWhatsappNumber(raw: string): WhatsappNumberResult {
  const trimmed = String(raw ?? "").trim()
  if (!trimmed) return { ok: false, error: "Nomor WhatsApp owner belum diisi." }
  if (/[^\d\s\-+().]/.test(trimmed)) {
    return { ok: false, error: "Nomor WhatsApp hanya boleh berisi angka, spasi, tanda hubung, dan +." }
  }
  let digits = trimmed.replace(/\D/g, "")
  if (digits.startsWith("00")) digits = digits.slice(2)
  if (digits.startsWith("0")) digits = `62${digits.slice(1)}`
  if (digits.length < WA_MIN_DIGITS) {
    return { ok: false, error: `Nomor WhatsApp terlalu pendek (minimal ${WA_MIN_DIGITS} digit).` }
  }
  if (digits.length > WA_MAX_DIGITS) {
    return { ok: false, error: `Nomor WhatsApp terlalu panjang (maksimal ${WA_MAX_DIGITS} digit).` }
  }
  return { ok: true, number: digits }
}

/** Nomor owner: field khusus; bila kosong, jatuh ke telepon toko. */
export function resolveOwnerWhatsapp(
  company: Pick<CompanyInfo, "ownerWhatsapp" | "phone">,
): WhatsappNumberResult {
  const explicit = (company.ownerWhatsapp ?? "").trim()
  return normalizeWhatsappNumber(explicit || company.phone)
}

export function buildPoWhatsappMessage(po: PurchaseOrder, vendorName?: string): string {
  const supplier = (vendorName || po.vendor || "").trim() || "-"
  return `PO ${po.number} untuk ${supplier} tanggal ${formatTanggal(po.date)}, total ${formatPoMoney(poTotal(po), po.currency)}. Terlampir PDF.`
}

/** `number` kosong -> https://wa.me/?text=... (WhatsApp meminta pilih kontak). */
export function buildWaMeLink(number: string | null | undefined, message: string): string {
  const base = number ? `https://wa.me/${number}` : "https://wa.me/"
  return `${base}?text=${encodeURIComponent(message)}`
}

export type SharePoResult =
  | {
      ok: true
      method: "web-share"
      fileName: string
    }
  | {
      ok: true
      method: "download"
      fileName: string
      /** Lokasi/nama berkas hasil unduhan (desktop: path penuh). */
      savedAs: string
      waUrl: string
      /** true bila tab WhatsApp berhasil dibuka otomatis. */
      waOpened: boolean
      /** Terisi bila nomor owner belum valid; tautan wa.me tanpa nomor dipakai. */
      numberError?: string
    }
  | { ok: false; cancelled?: boolean; error: string }

export type SharePoDeps = {
  company: CompanyInfo
  vendor?: Vendor | null
}

function canShareFile(file: File): boolean {
  if (typeof navigator === "undefined") return false
  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean
    share?: (data: ShareData) => Promise<void>
  }
  if (typeof nav.share !== "function" || typeof nav.canShare !== "function") return false
  try {
    return nav.canShare({ files: [file] })
  } catch {
    return false
  }
}

/**
 * Bangun PDF lalu bagikan. Harus dipanggil dari klik pengguna.
 * HP: lembar bagikan dengan PDF terlampir. PC/desktop Tauri atau Web Share
 * tidak tersedia: unduh PDF + buka wa.me di tab baru (PDF dilampirkan manual).
 */
export async function sharePurchaseOrder(
  po: PurchaseOrder,
  deps: SharePoDeps,
): Promise<SharePoResult> {
  let bytes: Uint8Array
  try {
    bytes = await buildPurchaseOrderPdf(po, deps.company, deps.vendor)
  } catch (error) {
    return {
      ok: false,
      error: `Gagal membuat PDF: ${error instanceof Error ? error.message : "kesalahan tidak dikenal"}`,
    }
  }
  const fileName = poPdfFileName(po)
  const message = buildPoWhatsappMessage(po, deps.vendor?.name)
  const { isDesktopRuntime, saveBlob } = await import("@/lib/save-blob")
  const blob = new Blob([bytes as BlobPart], { type: "application/pdf" })

  if (!isDesktopRuntime() && typeof File !== "undefined") {
    const file = new File([blob], fileName, { type: "application/pdf" })
    if (canShareFile(file)) {
      try {
        await navigator.share({
          files: [file],
          title: `PO ${po.number}`,
          text: message,
        })
        return { ok: true, method: "web-share", fileName }
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return { ok: false, cancelled: true, error: "Pengiriman dibatalkan." }
        }
        // Lembar bagikan gagal (mis. izin) -> jatuh ke unduh + wa.me.
      }
    }
  }

  let savedAs: string
  try {
    savedAs = await saveBlob(blob, fileName)
  } catch (error) {
    return {
      ok: false,
      error: `PDF gagal disimpan: ${error instanceof Error ? error.message : "kesalahan tidak dikenal"}`,
    }
  }

  const owner = resolveOwnerWhatsapp(deps.company)
  const waUrl = buildWaMeLink(owner.ok ? owner.number : null, message)
  let waOpened = false
  try {
    // Tanpa "noopener" di features: itu membuat window.open selalu mengembalikan null.
    const win = typeof window !== "undefined" ? window.open(waUrl, "_blank") : null
    if (win) {
      try {
        win.opener = null
      } catch {
        /* ignore */
      }
    }
    waOpened = win !== null
  } catch {
    waOpened = false
  }
  return {
    ok: true,
    method: "download",
    fileName,
    savedAs,
    waUrl,
    waOpened,
    numberError: owner.ok ? undefined : owner.error,
  }
}
