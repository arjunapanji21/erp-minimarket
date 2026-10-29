import type { LicenseState } from "@/lib/licensing/use-license"
import { LICENSE_REASON_MESSAGES } from "@/lib/licensing/messages"

/** Ringkasan lisensi untuk langkah "Lisensi" di Cek & Perbaiki Sistem. */
export type LicenceAccessInfo = { mode: "full" | "readonly"; trialDaysRemaining: number | null } | null

/**
 * `access` (entitlements) membedakan "belum diaktifkan tetapi masih boleh dipakai penuh"
 * (kuning bila tinggal ≤ 7 hari, selain itu hijau) dari "sudah terkunci baca-saja" (merah).
 * Di halaman darurat (tanpa provider) access = null → kuning, tidak pernah merah palsu.
 */
export function licenceSummary(
  state: LicenseState,
  enforced: boolean,
  access: LicenceAccessInfo = null,
): { status: "ok" | "warn" | "error"; message: string } {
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
  if (state.phase === "unlicensed" && state.reason === "not-found" && access?.mode === "full") {
    const days = access.trialDaysRemaining
    if (days == null) return { status: "ok", message: "Lisensi mengikuti PC master." }
    return {
      status: days > 7 ? "ok" : "warn",
      message: `Lisensi belum diaktifkan. Aplikasi tetap bisa dipakai penuh ${days} hari lagi; aktifkan sebelum masa itu habis.${hint}`,
    }
  }
  const msg = LICENSE_REASON_MESSAGES[state.reason as keyof typeof LICENSE_REASON_MESSAGES] ?? "Lisensi tidak terbaca di perangkat ini."
  const locked = access ? access.mode === "readonly" : false
  return { status: enforced && locked ? "error" : "warn", message: msg + (locked ? " Aplikasi sekarang hanya bisa dibaca." : "") + hint }
}
