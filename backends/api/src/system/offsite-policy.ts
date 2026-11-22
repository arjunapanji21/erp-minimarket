/**
 * Kebijakan backup offsite ke S3 (murni, tanpa I/O — mudah diuji).
 *
 * - Jadwal: slot 06:00 dan 18:00 WIB (UTC+7, tanpa DST). Bila PC master mati/offline
 *   saat slot jatuh tempo, upload dilakukan begitu PC bisa menjangkau S3 (catch-up).
 *   Satu slot = satu upload; bila beberapa slot terlewat, cukup satu upload terbaru.
 * - Retensi: objek backup yang lebih tua dari N hari dihapus (default 30), tetapi
 *   OFFSITE_KEEP_MIN_DEFAULT objek terbaru selalu disimpan apa pun umurnya — melindungi dari
 *   jam PC master yang maju jauh (salah setel/CMOS) yang membuat semua backup tampak kedaluwarsa.
 * - Hanya objek yang cocok pola nama backup kita yang boleh dihapus.
 */

export const OFFSITE_SLOT_HOURS_WIB = [6, 18] as const;
export const OFFSITE_RETENTION_DAYS_DEFAULT = 30;
export const OFFSITE_KEEP_MIN_DEFAULT = 7;
export const OFFSITE_PREFIX_DEFAULT = "erp-minimarket";

const WIB_OFFSET_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;

/** Slot terakhir yang sudah jatuh tempo pada `now` (dikembalikan sebagai instan UTC). */
export function latestDueSlot(now: Date): Date {
  const wib = new Date(now.getTime() + WIB_OFFSET_MS);
  const y = wib.getUTCFullYear();
  const m = wib.getUTCMonth();
  const d = wib.getUTCDate();
  const hour = wib.getUTCHours();
  const passed = OFFSITE_SLOT_HOURS_WIB.filter((h) => hour >= h);
  const slotHour = passed.length ? passed[passed.length - 1] : OFFSITE_SLOT_HOURS_WIB[OFFSITE_SLOT_HOURS_WIB.length - 1];
  const dayOffset = passed.length ? 0 : -1;
  return new Date(Date.UTC(y, m, d + dayOffset, slotHour) - WIB_OFFSET_MS);
}

/** Apakah perlu upload sekarang: belum pernah sukses, atau sukses terakhir sebelum slot terbaru. */
export function isOffsiteUploadDue(now: Date, lastSuccessIso: string | null | undefined): boolean {
  if (!lastSuccessIso) return true;
  const last = Date.parse(lastSuccessIso);
  if (!Number.isFinite(last)) return true;
  return last < latestDueSlot(now).getTime();
}

/** `YYYYMMDD-HHmm` dalam WIB — dipakai di nama objek agar mudah dibaca manusia. */
export function wibStamp(now: Date): string {
  const w = new Date(now.getTime() + WIB_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${w.getUTCFullYear()}${p(w.getUTCMonth() + 1)}${p(w.getUTCDate())}-${p(w.getUTCHours())}${p(w.getUTCMinutes())}`;
}

export const OFFSITE_KEY_RE = /^backup_(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})\.db\.gz\.enc$/;

export function slugForKey(raw: string): string {
  const s = raw
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || "toko";
}

/** Normalise the bucket prefix once: trim spaces and leading/trailing slashes; empty → default. */
export function normalizeOffsitePrefix(raw: string | null | undefined): string {
  const clean = String(raw ?? "")
    .trim()
    .replace(/^\/+|\/+$/g, "");
  return clean || OFFSITE_PREFIX_DEFAULT;
}

/** Folder of one outlet in the bucket: `<prefix>/<outlet>/` (single source for upload, list, retention, restore). */
export function offsiteOutletPrefix(prefix: string, outletSlug: string): string {
  return `${normalizeOffsitePrefix(prefix)}/${outletSlug}/`;
}

/** Kunci objek: `<prefix>/<outlet>/backup_YYYYMMDD-HHmm.db.gz.enc`. */
export function offsiteObjectKey(prefix: string, outletSlug: string, now: Date): string {
  return `${offsiteOutletPrefix(prefix, outletSlug)}backup_${wibStamp(now)}.db.gz.enc`;
}

/** Waktu snapshot dari nama objek (WIB → instan UTC). Null bila nama tidak cocok pola kita. */
export function parseOffsiteKeyTime(key: string): Date | null {
  const base = key.split("/").pop() ?? "";
  const m = OFFSITE_KEY_RE.exec(base);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  return new Date(Date.UTC(y, mo - 1, d, h, mi) - WIB_OFFSET_MS);
}

/**
 * Kunci yang sudah melewati masa retensi. Hanya pola backup kita yang ikut, dan `keepMin`
 * backup terbaru (minimal 1) tidak pernah dihapus walau umurnya melewati retensi.
 */
export function expiredOffsiteKeys(
  keys: string[],
  now: Date,
  retentionDays = OFFSITE_RETENTION_DAYS_DEFAULT,
  keepMin = OFFSITE_KEEP_MIN_DEFAULT,
): string[] {
  const cutoff = now.getTime() - retentionDays * DAY_MS;
  const keep = Math.max(1, Math.floor(Number.isFinite(keepMin) ? keepMin : OFFSITE_KEEP_MIN_DEFAULT));
  const dated = [...new Set(keys)]
    .map((key) => ({ key, t: parseOffsiteKeyTime(key) }))
    .filter((x): x is { key: string; t: Date } => x.t !== null)
    .sort((a, b) => b.t.getTime() - a.t.getTime() || b.key.localeCompare(a.key));
  return dated
    .slice(keep)
    .filter((x) => x.t.getTime() < cutoff)
    .map((x) => x.key)
    .sort();
}
