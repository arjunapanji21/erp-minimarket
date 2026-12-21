/**
 * Baca langsung dari master — tanpa cache. Klien jarak jauh (slave EXE & browser) menampilkan data transaksi
 * hanya dari master; bila master tidak terjangkau halaman menampilkan "Master tidak terhubung", bukan salinan lama.
 * Murni (tanpa DOM/penyimpanan) agar mudah diuji.
 */

export type MasterErrorKind = "offline" | "login" | "denied" | "error"

/** Galat baca dari master; `status` 0 = tidak ada jawaban (jaringan/timeout). */
export class MasterReadError extends Error {
  readonly status: number
  constructor(status: number, message?: string) {
    super(message ?? (status === 0 ? "Master tidak terhubung" : `HTTP ${status}`))
    this.name = "MasterReadError"
    this.status = status
  }
}

export function classifyMasterError(error: unknown): MasterErrorKind {
  if (error instanceof MasterReadError) return classifyMasterStatus(error.status)
  const name = error instanceof Error ? error.name : ""
  const message = error instanceof Error ? error.message : String(error ?? "")
  const http = /\bHTTP\s+(\d{3})\b/i.exec(message)
  if (http) return classifyMasterStatus(Number(http[1]))
  if (name === "AbortError" || name === "TimeoutError" || name === "TypeError") return "offline"
  if (/failed to fetch|network|timed? ?out|timeout|load failed/i.test(message)) return "offline"
  return "error"
}

export function classifyMasterStatus(status: number): MasterErrorKind {
  if (status === 0 || status === 502 || status === 503 || status === 504) return "offline"
  if (status === 401) return "login"
  if (status === 403) return "denied"
  return "error"
}

export type MasterReadStatus = "loading" | "ready" | MasterErrorKind

export type MasterErrorCopy = { title: string; text: string }

export function masterErrorCopy(kind: MasterErrorKind): MasterErrorCopy {
  switch (kind) {
    case "login":
      return { title: "Sesi habis", text: "Sesi habis, silakan login ulang." }
    case "denied":
      return {
        title: "Akses ditolak",
        text: "Peran Anda tidak boleh membuka data ini. Hubungi pemilik toko bila perlu akses.",
      }
    case "error":
      return {
        title: "Data belum bisa dimuat",
        text: "Master membalas dengan kesalahan. Coba lagi; bila berulang, periksa aplikasi di PC master.",
      }
    case "offline":
    default:
      return {
        title: "Master tidak terhubung",
        text: "Data ditampilkan langsung dari PC master — periksa PC master/jaringan.",
      }
  }
}
