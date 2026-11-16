/**
 * #115: uji integrasi backup offsite ke S3 SUNGGUHAN (bucket uji / rustfs lokal) — TIDAK ikut `pnpm test`.
 *
 * Wajib: OFFSITE_S3_ENDPOINT, OFFSITE_S3_REGION, OFFSITE_S3_BUCKET, OFFSITE_S3_ACCESS_KEY_ID,
 *        OFFSITE_S3_SECRET_ACCESS_KEY (kunci khusus uji: put/get/list/delete). Opsional: OFFSITE_S3_FORCE_PATH_STYLE=1.
 * Jalankan: cd backends/api && pnpm build && node scripts/offsite-s3-integration.mts
 *
 * Semua objek ditulis di bawah prefix unik `itest-<waktu>/…` dan dihapus di akhir; objek lain di bucket tidak disentuh.
 * Mencakup: catch-up (offline lalu tersambung → upload sekali), multipart (snapshot ±40 MB), cek ukuran (HeadObject),
 * retensi (ListObjectsV2 + DeleteObjects) termasuk objek di luar pola yang tidak boleh terhapus, dan restore roundtrip.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { DeleteObjectsCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

process.env.KIT_LOG_STDOUT = "false";
const need = ["OFFSITE_S3_ENDPOINT", "OFFSITE_S3_REGION", "OFFSITE_S3_BUCKET", "OFFSITE_S3_ACCESS_KEY_ID", "OFFSITE_S3_SECRET_ACCESS_KEY"];
const missing = need.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Env belum lengkap: ${missing.join(", ")}`);
  process.exit(2);
}
const real = { ...process.env };
const bucket = real.OFFSITE_S3_BUCKET!;
const prefix = `itest-${Date.now()}`;
const slug = "toko-uji";
const s3 = new S3Client({
  endpoint: real.OFFSITE_S3_ENDPOINT,
  region: real.OFFSITE_S3_REGION,
  forcePathStyle: ["1", "true"].includes(String(real.OFFSITE_S3_FORCE_PATH_STYLE)),
  credentials: { accessKeyId: real.OFFSITE_S3_ACCESS_KEY_ID!, secretAccessKey: real.OFFSITE_S3_SECRET_ACCESS_KEY! },
});
const listKeys = async () => {
  const out: string[] = [];
  let token: string | undefined;
  do {
    const p = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: `${prefix}/`, ContinuationToken: token }));
    for (const o of p.Contents ?? []) if (o.Key) out.push(o.Key);
    token = p.IsTruncated ? p.NextContinuationToken : undefined;
  } while (token);
  return out;
};

const dir = mkdtempSync(join(tmpdir(), "offsite-itest-"));
process.env.KIT_BACKUPS_DIR = join(dir, "backups");
const fakeStore = {
  filePath: () => join(dir, "kit-master.db"),
  // ±40 MB acak (tak terkompresi) → memaksa upload multipart (part 16 MB).
  snapshotTo: async (file: string) => {
    const db = new DatabaseSync(file);
    db.exec("CREATE TABLE entities(id TEXT, blob BLOB); CREATE TABLE sync_log(id TEXT);");
    const ins = db.prepare("INSERT INTO entities VALUES (?, ?)");
    for (let i = 0; i < 10; i++) ins.run(`row-${i}`, randomBytes(4 * 1024 * 1024));
    db.close();
  },
  health: () => ({ ok: true, state: "ok", detail: [] }),
};
const svcMod = await import(new URL("../dist/system/offsite-backup.service.js", import.meta.url).href);
const makeService = (endpoint?: string) => {
  Object.assign(process.env, real, {
    OFFSITE_BACKUP_ENABLED: "1",
    OFFSITE_BACKUP_PASSPHRASE: "passphrase-uji",
    OFFSITE_BACKUP_PREFIX: prefix,
    OFFSITE_OUTLET_SLUG: slug,
    ...(endpoint ? { OFFSITE_S3_ENDPOINT: endpoint } : {}),
  });
  return new svcMod.OffsiteBackupService(fakeStore);
};
const step = (m: string) => console.log(`• ${m}`);

try {
  const now = new Date();

  step("catch-up: S3 tak terjangkau → offline, tanpa catatan sukses");
  const offline = makeService("http://127.0.0.1:1");
  assert.equal(await offline.tick(now), "offline");
  assert.equal(offline.readState().lastSuccessAt, null);

  step("tersambung → upload multipart sekali, ukuran cocok (HeadObject)");
  const svc = makeService();
  assert.equal(await svc.tick(now), "uploaded");
  const state = svc.readState();
  assert.ok(state.lastKey && state.lastBytes && state.lastBytes > 16 * 1024 * 1024, "harus > 1 part");
  const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: state.lastKey! }));
  assert.equal(head.ContentLength, state.lastBytes);
  step("tick berikutnya: tidak upload lagi (sekali per slot)");
  assert.equal(await svc.tick(now), "not-due");

  step("restore roundtrip: unduh + dekripsi + integrity_check");
  const remote = await svc.listRemote();
  assert.equal(remote.length, 1);
  const { name } = await svc.fetchRemote(remote[0].key);
  assert.match(name, /^backup_offsite-\d+\.db$/);

  step("gagal snapshot: tidak melempar, tidak mencatat sukses, dan tidak diulang tiap 5 menit (cooldown)");
  const brokenStore = { ...fakeStore, snapshotTo: async () => { throw new Error("disk penuh"); } };
  makeService(); // env tetap valid
  const failing = new svcMod.OffsiteBackupService(brokenStore);
  const later = new Date(now.getTime() + 24 * 3600_000);
  assert.equal(await failing.tick(later), "failed");
  assert.equal(await failing.tick(new Date(later.getTime() + 5 * 60_000)), "skipped");

  step("retensi: objek > 30 hari terhapus; objek baru & di luar pola tetap");
  const at = (d: string) => `${prefix}/${slug}/${d}`;
  const oldKey = at("backup_20200101-0600.db.gz.enc");
  const freshKey = at("backup_20991231-0600.db.gz.enc");
  const foreignKey = at("manual-export.zip");
  const otherOutlet = `${prefix}/toko-lain/backup_20200101-0600.db.gz.enc`;
  for (const Key of [oldKey, freshKey, foreignKey, otherOutlet])
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key, Body: Buffer.from("x") }));
  const removed = await svc.applyRetention(now);
  assert.equal(removed, 1);
  const left = await listKeys();
  assert.ok(!left.includes(oldKey), "objek lama harus terhapus");
  for (const k of [freshKey, foreignKey, otherOutlet, state.lastKey!]) assert.ok(left.includes(k), `harus tetap ada: ${k}`);

  console.log("offsite-s3-integration: OK");
} finally {
  const keys = await listKeys().catch(() => []);
  for (let i = 0; i < keys.length; i += 1000)
    await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } })).catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}
