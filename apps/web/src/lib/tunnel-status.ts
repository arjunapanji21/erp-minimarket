/**
 * Akses Online (reverse tunnel, epic #75/#84) — tipe + helper MURNI (tanpa Tauri/DOM)
 * agar bisa diuji di Node. Pembungkus perintah Tauri ada di `tunnel.ts`.
 */

export type TunnelStatusKind =
  | "disabled"
  | "connecting"
  | "online"
  | "auth_failed"
  | "offline"
  | "error"

/** Sama dengan `TunnelReport` (Rust, camelCase). */
export type TunnelReport = {
  status: TunnelStatusKind
  lastError: string | null
  activated: boolean
  enabled: boolean
  subdomain: string | null
  publicUrl: string | null
  /** PC ini master + frpc bawaan ada. */
  available: boolean
  role: string
}

export type TunnelTestResult = {
  ok: boolean
  httpStatus: number | null
  latencyMs: number | null
  message: string
}

export type StatusTone = "ok" | "warn" | "bad" | "muted"

export type StatusPresentation = {
  tone: StatusTone
  en: string
  id: string
}

const PRESENTATION: Record<TunnelStatusKind, StatusPresentation> = {
  disabled: { tone: "muted", en: "Off", id: "Nonaktif" },
  connecting: { tone: "warn", en: "Connecting…", id: "Menghubungkan…" },
  online: { tone: "ok", en: "Online", id: "Online" },
  auth_failed: { tone: "bad", en: "Access rejected", id: "Akses ditolak" },
  offline: { tone: "warn", en: "Offline", id: "Offline" },
  error: { tone: "bad", en: "Problem", id: "Bermasalah" },
}

export function presentStatus(status: TunnelStatusKind | null | undefined): StatusPresentation {
  return PRESENTATION[status ?? "disabled"] ?? PRESENTATION.disabled
}

/** Alfabet kode aktivasi server: base32 A–Z + 2–7 (tanpa 0/1/8/9 agar tidak ambigu). */
const CODE_CHARS = /[A-Z2-7]/g
const CODE_LENGTH = 16

/** Normalisasi ketikan owner → XXXX-XXXX-XXXX-XXXX (parsial saat belum lengkap). Huruf kecil/spasi/pemisah ditoleransi. */
export function formatActivationInput(raw: string): string {
  const chars = (String(raw ?? "").toUpperCase().match(CODE_CHARS) ?? []).slice(0, CODE_LENGTH).join("")
  return chars.replace(/(.{4})(?=.)/g, "$1-")
}

/** True bila kode lengkap (16 karakter valid). */
export function isCompleteActivationCode(raw: string): boolean {
  return (String(raw ?? "").toUpperCase().match(CODE_CHARS) ?? []).length === CODE_LENGTH && !/[^A-Za-z0-9\s-]/.test(raw)
}

/** Panel hanya relevan di desktop master yang punya frpc bawaan. */
export function isTunnelPanelVisible(opts: { desktop: boolean; role: string }): boolean {
  return opts.desktop && opts.role === "master"
}

/** Indikator header: hanya bila sudah diaktivasi (jangan mengganggu toko yang tidak memakai fitur ini). */
export function shouldShowHeaderIndicator(report: TunnelReport | null): boolean {
  return Boolean(report && report.available && report.activated)
}

/** Bagian alamat toko untuk ditampilkan (tanpa skema), mis. toko1.lnkrs.cloud. */
export function shopHost(publicUrl: string | null | undefined): string {
  if (!publicUrl) return ""
  return publicUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "")
}

/** Pesan galat Tauri (string | Error | {message}) → teks aman tampil. Tidak pernah memuat token. */
export function tunnelErrorMessage(error: unknown): string {
  const raw =
    typeof error === "string"
      ? error
      : error instanceof Error
        ? error.message
        : error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string"
          ? String((error as { message: string }).message)
          : ""
  return raw.trim() || "Terjadi kesalahan pada akses online."
}
