import type { LicenseState } from "@/lib/licensing/use-license"
import { LICENSE_REASON_MESSAGES } from "@/lib/licensing/messages"

/** Ringkasan lisensi untuk langkah "Lisensi" di Cek & Perbaiki Sistem. */
export function licenceSummary(state: LicenseState, enforced: boolean): { status: "ok" | "warn" | "error"; message: string } {
  const hint = " Untuk ganti PC / instal ulang: Pengaturan → Lisensi → \"Salin kode permintaan lisensi\" lalu kirim ke admin Lunakeras."
  if (state.phase === "loading") return { status: "warn", message: "Status lisensi belum terbaca — coba cek ulang sebentar lagi." }
  if (state.phase === "not-configured") return { status: "ok", message: "Lisensi tidak diwajibkan pada versi ini." }
  if (state.phase === "licensed") {
    const s = state.status
    if (s.isExpired) return { status: "error", message: "Masa berlaku lisensi sudah habis. Hubungi admin Lunakeras untuk perpanjangan." }
    if (s.daysRemaining <= 14) {
      return { status: "warn", message: `Lisensi berakhir ${s.daysRemaining} hari lagi (${s.expiresAtIso.slice(0, 10)}). Minta perpanjangan sebelum habis.` }
    }
    return { status: "ok", message: `Lisensi aktif${s.edition ? ` (${s.edition})` : ""} sampai ${s.expiresAtIso.slice(0, 10)}.` }
  }
  const msg = LICENSE_REASON_MESSAGES[state.reason as keyof typeof LICENSE_REASON_MESSAGES] ?? "Lisensi tidak terbaca di perangkat ini."
  return { status: enforced ? "error" : "warn", message: msg + hint }
}
