/**
 * Syarat pasang pembaruan. Murni — tanpa Tauri, jaringan, atau localStorage.
 * Shift terbuka atau nota di antrean menahan pemasangan agar penjualan tidak putus.
 */

export type UpdateInstallBlock =
  | { ok: true }
  | { ok: false; reason: string }

export function appUpdateInstallBlock(input: {
  shiftOpen: boolean
  pendingOutbox: number
}): UpdateInstallBlock {
  const reasons: string[] = []
  if (input.shiftOpen) {
    reasons.push(
      "Shift kasir masih terbuka. Tutup shift di POS sebelum memasang pembaruan.",
    )
  }
  const pending = Number.isFinite(input.pendingOutbox)
    ? Math.max(0, Math.floor(input.pendingOutbox))
    : 0
  if (pending > 0) {
    const nota =
      pending === 1
        ? "1 nota masih menunggu dikirim"
        : `${pending} nota masih menunggu dikirim`
    reasons.push(
      `${nota}. Kirim dulu lewat Sync sebelum memasang pembaruan.`,
    )
  }
  if (reasons.length === 0) return { ok: true }
  return { ok: false, reason: reasons.join(" ") }
}
