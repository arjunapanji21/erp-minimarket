/** Header klien: epoch terakhir yang dilihat perangkat. Kosong = klien lama (tidak ditolak). */
export const DB_EPOCH_HEADER = "x-db-epoch";

export const STALE_EPOCH_MESSAGE =
  "stale-epoch: Epoch database basi — buang cache master dan unduh ulang. Nota di antrean tidak dihapus.";

/**
 * Klien yang masih menyimpan epoch sebelum pemulihan tidak boleh menimpa
 * database yang baru dipasang. Tanpa header, klien lama tidak ditolak di sini
 * (nota POS tidak lewat header ini).
 */
export function clientEpochIsStale(masterEpoch: number, header: string | string[] | undefined | null): boolean {
  if (!Number.isFinite(masterEpoch) || masterEpoch < 1) return false;
  const raw = Array.isArray(header) ? header[0] : header;
  if (raw == null || String(raw).trim() === "") return false;
  const client = Number(raw);
  if (!Number.isFinite(client)) return false;
  return client < masterEpoch;
}
