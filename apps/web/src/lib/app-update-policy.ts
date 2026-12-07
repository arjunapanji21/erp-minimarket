/**
 * Syarat pasang pembaruan. Murni — tanpa Tauri, jaringan, atau localStorage.
 * Keputusan pemilik: pembaruan BOLEH dipasang saat shift masih terbuka dan saat ada nota di
 * antrean (keduanya tersimpan di perangkat dan bertahan saat pemasangan). Yang menahan hanya
 * pekerjaan yang sedang berjalan: keranjang/pembayaran terisi, transaksi sedang disimpan, atau
 * sinkronisasi sedang berjalan — pemasangan tidak boleh memotong transaksi.
 */

export type UpdateInstallBlock =
  | { ok: true; warnings?: string[] }
  | { ok: false; reason: string; warnings?: string[] }

export type UpdateInstallState = {
  /** Item di keranjang POS (tersimpan) atau keranjang/dialog bayar yang sedang aktif. */
  cartItems: number
  /** Transaksi sedang disimpan (tombol bayar baru ditekan). */
  saleSaving: boolean
  /** Sinkronisasi (kirim antrean / Sync sekarang) sedang berjalan. */
  syncRunning: boolean
  /** Hanya peringatan. */
  shiftOpen: boolean
  /** Hanya peringatan. */
  pendingOutbox: number
}

function count(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}

export function appUpdateInstallBlock(input: UpdateInstallState): UpdateInstallBlock {
  const warnings: string[] = []
  if (input.shiftOpen) {
    warnings.push("Shift kasir masih terbuka — tetap aman; shift dilanjutkan setelah aplikasi terbuka lagi.")
  }
  const pending = count(input.pendingOutbox)
  if (pending > 0) {
    warnings.push(
      `${pending} nota masih menunggu dikirim — tersimpan di perangkat dan dikirim otomatis setelah pembaruan.`,
    )
  }
  const reasons: string[] = []
  if (count(input.cartItems) > 0) reasons.push("Keranjang kasir masih berisi. Selesaikan atau simpan transaksi dulu.")
  if (input.saleSaving) reasons.push("Transaksi sedang disimpan. Tunggu sampai selesai.")
  if (input.syncRunning) reasons.push("Sinkronisasi sedang berjalan. Tunggu sampai selesai.")
  if (reasons.length === 0) return { ok: true, warnings }
  return { ok: false, reason: `${reasons.join(" ")} Pembaruan bisa dipasang setelah kondisi aman.`, warnings }
}

export type DownloadableUpdate = {
  download: () => Promise<void>
  install: (options?: { restartAfterInstall?: boolean }) => Promise<void>
}

/**
 * Unduh dulu, CEK ULANG penahan (keranjang/simpan/sinkron bisa mulai selama unduhan), baru pasang (#27).
 * Bila penahan aktif setelah unduhan, installer tidak dijalankan dan sidecar tidak dimatikan.
 */
export async function downloadThenInstall(
  update: DownloadableUpdate,
  readBlock: () => UpdateInstallBlock,
): Promise<UpdateInstallBlock> {
  await update.download()
  const again = readBlock()
  if (!again.ok) {
    return { ok: false, reason: `${again.reason} Unduhan sudah selesai; pasang lagi setelah itu.` }
  }
  await update.install({ restartAfterInstall: true })
  return { ok: true }
}
