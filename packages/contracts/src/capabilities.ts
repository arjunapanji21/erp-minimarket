/**
 * Deklarasi kapabilitas backend (architecture.md §7.4 / ADR-005).
 * Modul memeriksa kapabilitas — bukan menebak jenis backend.
 */
export interface BackendCapabilities {
  /** Transaksi lintas-entitas (GAS: false). */
  transactions: boolean
  /** Notifikasi perubahan real-time (websocket/similar). */
  realtime: boolean
  fullTextSearch: boolean
  /** Penyimpanan berkas/media terkelola backend. */
  fileStorage: boolean
  /** Batas aman jumlah perubahan per batch push. */
  maxSyncBatchSize: number
}

export type DataBackendKind = "memory" | "local" | "http" | "gas"

/**
 * Mode deployment klien (satu produk).
 * - `standalone` — satu perangkat, tanpa topologi LAN
 * - `lan` — offline-first LAN; peran master/slave ditentukan di app
 *   (IP master kosong = master, IP master diisi = slave). Bukan dua build.
 * - `cloud` — full-online
 *
 * Alias lama `lan-master` / `lan-slave` dinormalisasi ke `lan` di validator.
 */
export type DeploymentMode = "standalone" | "lan" | "cloud"

/** Nilai legacy yang masih diterima lalu dinormalisasi ke `lan`. */
export type LegacyDeploymentMode = "lan-master" | "lan-slave"
