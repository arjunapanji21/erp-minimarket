/** Header klien: epoch terakhir yang dilihat perangkat. Kosong = klien lama (tidak ditolak). */
export const DB_EPOCH_HEADER = "x-db-epoch";

export const STALE_EPOCH_MESSAGE =
  "stale-epoch: Epoch database basi — buang cache master dan unduh ulang. Nota di antrean tidak dihapus.";

/**
 * Klien yang masih menyimpan epoch sebelum pemulihan tidak boleh menimpa
 * database yang baru dipasang. Tanpa header, klien lama tidak ditolak di sini
 * (nota POS tidak lewat header ini).
 */
export function clientEpochIsStale(
  masterEpoch: number,
  header: string | string[] | undefined | null,
  grace?: EpochGrace | null,
  now: number = Date.now(),
): boolean {
  if (!Number.isFinite(masterEpoch) || masterEpoch < 1) return false;
  const client = parseClientEpoch(header);
  if (client == null) return false;
  if (client >= masterEpoch) return false;
  // #116: setelah promosi replika, antrean slave dari epoch master lama diterima sekali, dalam jendela terbatas.
  // Idempotensi tetap dijaga per changeId/saleId oleh penerima.
  if (grace && client === grace.fromEpoch && masterEpoch === grace.toEpoch && now < grace.until) return false;
  return true;
}

/** Epoch master lama yang masih diterima sementara setelah promosi (disimpan di store_meta master baru). */
export type EpochGrace = { fromEpoch: number; toEpoch: number; until: number };

function parseClientEpoch(header: string | string[] | undefined | null): number | null {
  const raw = Array.isArray(header) ? header[0] : header;
  if (raw == null || String(raw).trim() === "") return null;
  const client = Number(raw);
  return Number.isFinite(client) ? client : null;
}

export const MASTER_BEHIND_MESSAGE =
  "master-behind: Master ini memakai database lebih lama dari yang dikenal perangkat (kemungkinan master lama kembali menyala setelah failover). Gunakan master yang aktif.";

/**
 * Klien pernah melihat epoch lebih baru daripada master ini → master ini basi (mis. master lama menyala lagi
 * setelah slave dipromosikan). Tulis ditolak supaya data tidak bercabang. Tanpa header = klien lama, tidak ditolak.
 */
export function masterIsBehind(masterEpoch: number, header: string | string[] | undefined | null): boolean {
  if (!Number.isFinite(masterEpoch) || masterEpoch < 1) return false;
  const client = parseClientEpoch(header);
  return client != null && client > masterEpoch;
}
