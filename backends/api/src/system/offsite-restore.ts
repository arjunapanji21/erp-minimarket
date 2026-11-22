/**
 * #114: ambil backup offsite dari S3 → dekripsi → verifikasi → taruh di folder backup lokal
 * sebagai `backup_offsite-<stamp>.db`. Pemasangan sebagai DB aktif memakai alur restore yang ada
 * (`POST /system/restore`, wajib PIN pemilik).
 */
import { GetObjectCommand, ListObjectsV2Command, type S3Client } from "@aws-sdk/client-s3";
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { verifyBackupFile } from "./backups";
import { decryptBackupFile } from "./offsite-crypto";
import { OFFSITE_KEY_RE, offsiteOutletPrefix, parseOffsiteKeyTime } from "./offsite-policy";

export type RemoteBackup = { key: string; name: string; bytes: number; at: string };

type Target = { bucket: string; prefix: string; outletSlug: string; passphrase: string };

export async function listRemoteBackups(s3: Pick<S3Client, "send">, t: Target): Promise<RemoteBackup[]> {
  const prefix = offsiteOutletPrefix(t.prefix, t.outletSlug);
  const out: RemoteBackup[] = [];
  let token: string | undefined;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: t.bucket, Prefix: prefix, ContinuationToken: token }));
    for (const o of page.Contents ?? []) {
      // Only objects directly under `<prefix>/<outlet>/` (not nested folders) count as our backups.
      if (!isRestorableKey(o.Key, t)) continue;
      const name = o.Key.slice(prefix.length);
      const at = parseOffsiteKeyTime(o.Key);
      if (at) out.push({ key: o.Key, name, bytes: Number(o.Size ?? 0), at: at.toISOString() });
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/** Kunci harus persis di bawah `<prefix>/<outlet>/` dan berpola backup kita (tanpa path traversal). */
export function isRestorableKey(key: unknown, t: Pick<Target, "prefix" | "outletSlug">): key is string {
  if (typeof key !== "string" || key.includes("..")) return false;
  const base = offsiteOutletPrefix(t.prefix, t.outletSlug);
  return key.startsWith(base) && OFFSITE_KEY_RE.test(key.slice(base.length));
}

/** Mengembalikan nama file di `backupsDir`. Melempar bila unduhan/dekripsi/integritas gagal (tanpa sisa file). */
export async function fetchRemoteBackup(
  s3: Pick<S3Client, "send">,
  t: Target,
  key: string,
  backupsDir: string,
  stamp = Date.now(),
): Promise<string> {
  if (!isRestorableKey(key, t)) throw new Error("Kunci backup tidak valid");
  mkdirSync(backupsDir, { recursive: true });
  const enc = join(backupsDir, `offsite-dl-${stamp}.enc.tmp`);
  const plain = join(backupsDir, `offsite-dl-${stamp}.db.tmp`);
  const name = `backup_offsite-${stamp}.db`;
  try {
    const obj = await s3.send(new GetObjectCommand({ Bucket: t.bucket, Key: key }));
    if (!obj.Body) throw new Error("Objek kosong di S3");
    await pipeline(obj.Body as Readable, createWriteStream(enc));
    try {
      await decryptBackupFile(enc, plain, t.passphrase);
    } catch {
      throw new Error("Dekripsi gagal — passphrase salah atau file rusak");
    }
    const check = verifyBackupFile(plain);
    if (!check.ok) throw new Error(`Backup tidak sehat setelah dekripsi (${check.detail})`);
    renameSync(plain, join(backupsDir, name));
    return name;
  } finally {
    rmSync(enc, { force: true });
    if (existsSync(plain)) rmSync(plain, { force: true });
  }
}
