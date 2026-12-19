/**
 * Alasan gagal memuat data koleksi dari master: klasifikasi, pesan untuk pengguna, dan kebijakan cooldown.
 * Murni (tanpa DOM/penyimpanan) agar mudah diuji; dipakai `business-collections` dan `ModuleDataGate`.
 */

export type HydrateFailReason =
  | "network"
  | "timeout"
  | "http-401"
  | "http-403"
  | "http-429"
  | "http-5xx"
  | "storage-full"
  | "incomplete"

/** Urutan tingkat keparahan: sebab yang bisa ditindaklanjuti pengguna (login/peran/penyimpanan) menang atas masalah jaringan. */
const SEVERITY: HydrateFailReason[] = [
  "http-401",
  "http-403",
  "storage-full",
  "http-429",
  "http-5xx",
  "timeout",
  "network",
  "incomplete",
]

export function reasonFromHttpStatus(status: number): HydrateFailReason {
  if (status === 401) return "http-401"
  if (status === 403) return "http-403"
  if (status === 429) return "http-429"
  if (status >= 500) return "http-5xx"
  // 4xx lain (404, 413, …): master menjawab tetapi menolak; paling dekat dengan unduhan yang tidak bisa dipakai.
  return "incomplete"
}

/** Klasifikasikan error dari klien HTTP (`List gagal: HTTP 403`), fetch (TypeError/AbortError), atau penyimpanan. */
export function classifyHydrateError(error: unknown): HydrateFailReason {
  const name = error instanceof Error ? error.name : ""
  const message = error instanceof Error ? error.message : String(error ?? "")
  const http = /\bHTTP\s+(\d{3})\b/i.exec(message)
  if (http) return reasonFromHttpStatus(Number(http[1]))
  if (name === "QuotaExceededError" || /quota|storage.*full/i.test(message)) return "storage-full"
  if (name === "AbortError" || name === "TimeoutError" || /timed? ?out|timeout/i.test(message)) return "timeout"
  return "network"
}

export function mostSevereReason(reasons: Iterable<HydrateFailReason>): HydrateFailReason {
  let best: HydrateFailReason = "network"
  let bestRank = Number.POSITIVE_INFINITY
  for (const reason of reasons) {
    const rank = SEVERITY.indexOf(reason)
    if (rank !== -1 && rank < bestRank) {
      best = reason
      bestRank = rank
    }
  }
  return best
}

/**
 * Cooldown 60 dtk setelah gagal hanya untuk kegagalan jalur/jaringan (agar tidak membanjiri master/tunnel).
 * 401/403/storage tidak perlu menunggu: pengguna yang memperbaikinya (login, peran, ruang) langsung bisa mencoba lagi.
 */
export function usesRetryCooldown(reason: HydrateFailReason): boolean {
  return (
    reason === "network" || reason === "timeout" || reason === "http-5xx" || reason === "http-429" || reason === "incomplete"
  )
}

/** Error gerbang modul: membawa alasan terparah dan koleksi yang gagal. */
export class HydrateGateError extends Error {
  readonly reason: HydrateFailReason
  readonly collections: string[]
  constructor(reason: HydrateFailReason, collections: string[]) {
    super(`Hydrate gagal (${reason}): ${collections.join(", ")}`)
    this.name = "HydrateGateError"
    this.reason = reason
    this.collections = collections
  }
}

export type HydrateFailureCopy = {
  title: string
  text: string
  /** 401: tombol utama mengarah ke halaman login. */
  needsLogin: boolean
}

export function hydrateFailureCopy(reason: HydrateFailReason): HydrateFailureCopy {
  switch (reason) {
    case "http-401":
      return {
        title: "Sesi habis",
        text: "Sesi habis, silakan login ulang.",
        needsLogin: true,
      }
    case "http-403":
      return {
        title: "Akses ditolak",
        text: "Peran Anda tidak boleh membuka halaman ini. Hubungi pemilik toko bila perlu akses.",
        needsLogin: false,
      }
    case "http-429":
      return {
        title: "Terlalu banyak permintaan",
        text: "Terlalu banyak permintaan, tunggu sebentar lalu coba lagi.",
        needsLogin: false,
      }
    case "http-5xx":
      return {
        title: "Server toko bermasalah",
        text: "Server di toko membalas dengan kesalahan. Tunggu sebentar lalu coba lagi; bila berulang, periksa aplikasi di PC master.",
        needsLogin: false,
      }
    case "storage-full":
      return {
        title: "Penyimpanan browser penuh",
        text: "Penyimpanan browser penuh. Hapus data situs ini di pengaturan browser atau tutup tab lain, lalu coba lagi.",
        needsLogin: false,
      }
    case "incomplete":
      return {
        title: "Data belum lengkap",
        text: "Data yang diterima belum lengkap. Coba lagi; bila berulang, periksa koneksi ke toko.",
        needsLogin: false,
      }
    case "timeout":
    case "network":
    default:
      return {
        title: "Koneksi ke toko lambat atau putus",
        text: "Koneksi ke toko lambat atau putus. Periksa sinyal/internet Anda lalu coba lagi.",
        needsLogin: false,
      }
  }
}
