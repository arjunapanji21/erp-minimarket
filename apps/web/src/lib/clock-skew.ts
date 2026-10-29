/** R10: selisih jam perangkat kasir vs PC master (murni — dites di system-check-self-check). */
/** Ambang peringatan kasir: 5 menit (tanggal transaksi & laporan bisa bergeser). */
export const CLOCK_SKEW_WARN_MS = 5 * 60_000
/** Hitung selisih dari waktu server + waktu kirim/terima lokal (murni, dites). */
export function computeClockSkew(serverIso: string | undefined, sentAt: number, receivedAt: number): number | null {
  const server = Date.parse(String(serverIso ?? ""))
  if (!Number.isFinite(server)) return null
  return Math.round(server - (sentAt + receivedAt) / 2)
}

/** Pesan kasir untuk selisih jam, atau null bila masih wajar. */
export function clockSkewMessage(skewMs: number | null): string | null {
  if (skewMs === null || Math.abs(skewMs) < CLOCK_SKEW_WARN_MS) return null
  const minutes = Math.round(Math.abs(skewMs) / 60_000)
  const span = minutes >= 120 ? `${Math.round(minutes / 60)} jam` : `${minutes} menit`
  return `Jam komputer ini ${span} ${skewMs > 0 ? "lebih lambat" : "lebih cepat"} dari PC master. Samakan jam & tanggal Windows agar tanggal transaksi dan laporan benar.`
}

