/**
 * Offsite S3 backup: jadwal 06:00/18:00 WIB, catch-up, retensi 30 hari,
 * enkripsi gzip+AES-GCM (roundtrip, passphrase salah, berkas dirusak), dan jalur offline.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

process.env.KIT_LOG_STDOUT = "false";
const dir = mkdtempSync(join(tmpdir(), "offsite-"));

const policy = await import(new URL("../dist/system/offsite-policy.js", import.meta.url).href);
const crypto = await import(new URL("../dist/system/offsite-crypto.js", import.meta.url).href);
const svc = await import(new URL("../dist/system/offsite-backup.service.js", import.meta.url).href);

const wib = (iso: string) => new Date(iso); // argumen ISO eksplisit (+07:00)

// ── 1. Jadwal ───────────────────────────────────────────────
assert.equal(policy.latestDueSlot(wib("2026-11-15T05:59:00+07:00")).toISOString(), wib("2026-11-14T18:00:00+07:00").toISOString());
assert.equal(policy.latestDueSlot(wib("2026-11-15T06:00:00+07:00")).toISOString(), wib("2026-11-15T06:00:00+07:00").toISOString());
assert.equal(policy.latestDueSlot(wib("2026-11-15T17:59:00+07:00")).toISOString(), wib("2026-11-15T06:00:00+07:00").toISOString());
assert.equal(policy.latestDueSlot(wib("2026-11-15T23:30:00+07:00")).toISOString(), wib("2026-11-15T18:00:00+07:00").toISOString());

// Sukses 06:05 → belum perlu upload sampai 18:00.
assert.equal(policy.isOffsiteUploadDue(wib("2026-11-15T12:00:00+07:00"), wib("2026-11-15T06:05:00+07:00").toISOString()), false);
assert.equal(policy.isOffsiteUploadDue(wib("2026-11-15T18:01:00+07:00"), wib("2026-11-15T06:05:00+07:00").toISOString()), true);
// Master mati 06:00–17:00, baru tersambung 17:00 → catch-up sekali (sukses terakhir kemarin 18:10).
assert.equal(policy.isOffsiteUploadDue(wib("2026-11-15T17:00:00+07:00"), wib("2026-11-14T18:10:00+07:00").toISOString()), true);
assert.equal(policy.isOffsiteUploadDue(wib("2026-11-15T09:00:00+07:00"), null), true);
assert.equal(policy.isOffsiteUploadDue(wib("2026-11-15T09:00:00+07:00"), "rusak"), true);

// ── 2. Nama objek & retensi ─────────────────────────────────
const key = policy.offsiteObjectKey("erp-minimarket", "toko-a", wib("2026-11-15T06:00:12+07:00"));
assert.equal(key, "erp-minimarket/toko-a/backup_20261115-0600.db.gz.enc");
assert.equal(policy.parseOffsiteKeyTime(key).toISOString(), wib("2026-11-15T06:00:00+07:00").toISOString());
assert.equal(policy.slugForKey("Toko Pak Ali #2"), "toko-pak-ali-2");

const now = wib("2026-11-15T06:00:00+07:00");
const old = "erp-minimarket/toko-a/backup_20261014-1800.db.gz.enc"; // > 30 hari
const fresh = "erp-minimarket/toko-a/backup_20261110-0600.db.gz.enc";
const foreign = "erp-minimarket/toko-a/manual-export.zip"; // bukan pola kita → tidak boleh dihapus
assert.deepEqual(policy.expiredOffsiteKeys([old, fresh, foreign], now, 30, 1), [old]);
assert.deepEqual(policy.expiredOffsiteKeys([fresh], now, 30, 1), []);

// #238: prefix dinormalisasi — "erp/", "/erp", " erp ", "erp" menghasilkan kunci yang sama.
for (const raw of ["erp", "erp/", "/erp", "//erp//", " erp "]) {
  assert.equal(policy.normalizeOffsitePrefix(raw), "erp", raw);
  assert.equal(policy.offsiteObjectKey(raw, "toko-a", now), "erp/toko-a/backup_20261115-0600.db.gz.enc", raw);
  assert.equal(policy.offsiteOutletPrefix(raw, "toko-a"), "erp/toko-a/", raw);
}
for (const raw of ["", "/", "  ", undefined]) assert.equal(policy.normalizeOffsitePrefix(raw), "erp-minimarket", String(raw));

// #238: retensi selalu menyimpan 7 backup terbaru, walau semuanya "kedaluwarsa".
const series = (n: number, startDay: number) =>
  Array.from({ length: n }, (_, i) => `erp/toko-a/backup_202609${String(startDay + i).padStart(2, "0")}-0600.db.gz.enc`);
const ten = series(10, 1); // 1–10 Sep 2026, semua > 30 hari dari `now`
assert.deepEqual(policy.expiredOffsiteKeys(ten, now, 30), ten.slice(0, 3), "hanya 3 tertua yang dihapus");
assert.deepEqual(policy.expiredOffsiteKeys(ten.slice(0, 7), now, 30), [], "≤7 backup: tidak ada yang dihapus");
// Jam master maju 5 tahun: semua tampak kedaluwarsa, tetapi 7 terbaru (termasuk upload barusan) tetap ada.
const skewed = wib("2031-11-15T06:00:00+07:00");
const justUploaded = policy.offsiteObjectKey("erp", "toko-a", skewed);
const afterSkew = policy.expiredOffsiteKeys([...ten, justUploaded], skewed, 30);
assert.equal(afterSkew.length, 4);
assert.ok(!afterSkew.includes(justUploaded), "backup terbaru tidak boleh dihapus");
// keepMin tidak valid/0 → tetap minimal 1 (backup terbaru tidak pernah dihapus).
assert.deepEqual(policy.expiredOffsiteKeys([old], now, 30, 0), []);
assert.deepEqual(policy.expiredOffsiteKeys([old, fresh], now, 30, Number.NaN), []);

// ── 3. Enkripsi roundtrip ───────────────────────────────────
const dbFile = join(dir, "snap.db");
const db = new DatabaseSync(dbFile);
db.exec("CREATE TABLE t(x TEXT); INSERT INTO t VALUES ('halo-backup');");
db.close();
const original = readFileSync(dbFile);

const enc = join(dir, "snap.db.gz.enc");
await crypto.encryptBackupFile(dbFile, enc, "rahasia-kuat-1");
assert.ok(!readFileSync(enc).includes(Buffer.from("halo-backup")), "isi plaintext tidak boleh terlihat");

const out = join(dir, "restored.db");
await crypto.decryptBackupFile(enc, out, "rahasia-kuat-1");
assert.ok(readFileSync(out).equals(original), "hasil dekripsi harus identik");
const check = new DatabaseSync(out, { readOnly: true });
assert.equal(check.prepare("SELECT x FROM t").get().x, "halo-backup");
check.close();

await assert.rejects(crypto.decryptBackupFile(enc, join(dir, "bad.db"), "salah"));

const tampered = join(dir, "tampered.enc");
const bytes = readFileSync(enc);
bytes[Math.floor(bytes.length / 2)] ^= 0xff;
writeFileSync(tampered, bytes);
await assert.rejects(crypto.decryptBackupFile(tampered, join(dir, "bad2.db"), "rahasia-kuat-1"));
// Plaintext yang belum lolos verifikasi tag tidak boleh tertinggal.
assert.equal(existsSync(join(dir, "bad.db")), false, "output passphrase salah harus dihapus");
assert.equal(existsSync(join(dir, "bad2.db")), false, "output berkas rusak harus dihapus");

// ── 4. Konfigurasi ──────────────────────────────────────────
assert.deepEqual(svc.loadOffsiteConfig({}), { enabled: false });
const invalid = svc.loadOffsiteConfig({ OFFSITE_BACKUP_ENABLED: "1" });
assert.equal(invalid.enabled, "invalid");
assert.ok(invalid.missing.includes("OFFSITE_BACKUP_PASSPHRASE"));
const ok = svc.loadOffsiteConfig({
  OFFSITE_BACKUP_ENABLED: "1",
  OFFSITE_S3_ENDPOINT: "http://127.0.0.1:1",
  OFFSITE_S3_REGION: "us-east-1",
  OFFSITE_S3_BUCKET: "b",
  OFFSITE_S3_ACCESS_KEY_ID: "k",
  OFFSITE_S3_SECRET_ACCESS_KEY: "s",
  OFFSITE_BACKUP_PASSPHRASE: "p",
});
assert.equal(ok.enabled, true);
assert.equal(ok.config.retentionDays, 30);
assert.equal(ok.config.prefix, "erp-minimarket");

// ── 5. Offline: tidak ada jangkauan S3 → tidak ada state sukses, tidak crash ──
const storeDir = join(dir, "backups");
process.env.KIT_BACKUPS_DIR = storeDir;
const fakeStore = {
  filePath: () => join(dir, "kit-master.db"),
  snapshotTo: async (file: string) => {
    new DatabaseSync(file).close();
  },
  health: () => ({ ok: true, state: "ok", detail: [] }),
};
process.env.OFFSITE_BACKUP_ENABLED = "1";
process.env.OFFSITE_S3_ENDPOINT = "http://127.0.0.1:1";
process.env.OFFSITE_S3_REGION = "us-east-1";
process.env.OFFSITE_S3_BUCKET = "b";
process.env.OFFSITE_S3_ACCESS_KEY_ID = "k";
process.env.OFFSITE_S3_SECRET_ACCESS_KEY = "s";
process.env.OFFSITE_BACKUP_PASSPHRASE = "p";
process.env.OFFSITE_S3_FORCE_PATH_STYLE = "1";

const { OffsiteBackupService } = svc;
const service = new OffsiteBackupService(fakeStore);
const result = await service.tick(now);
assert.equal(result, "offline", `hasil offline diharapkan, dapat ${result}`);
assert.equal(service.readState().lastSuccessAt, null, "offline tidak boleh mencatat sukses");
assert.equal(existsSync(join(storeDir, "offsite-state.json")), false);

// Sudah ada sukses setelah slot terbaru → tidak perlu upload (tidak menyentuh jaringan).
writeFileSync(join(storeDir, "offsite-state.json"), JSON.stringify({ lastSuccessAt: wib("2026-11-15T06:10:00+07:00").toISOString(), lastKey: null, lastBytes: 1 }));
assert.equal(await service.tick(wib("2026-11-15T12:00:00+07:00")), "not-due");

// Konfigurasi/endpoint sampah tidak boleh membuat aplikasi gagal start atau tick melempar.
process.env.OFFSITE_S3_ENDPOINT = "bukan-url";
const broken = new OffsiteBackupService(fakeStore);
broken.onModuleInit();
assert.ok(["offline", "failed", "skipped"].includes(await broken.tick(new Date())));
broken.onModuleDestroy();

// ── 6. Retensi + daftar restore lewat S3 palsu, untuk berbagai bentuk prefix (#238) ──
const fakeS3 = (objects: string[]) => {
  const store = new Set(objects);
  const seenPrefixes: string[] = [];
  return {
    store,
    seenPrefixes,
    async send(cmd: any) {
      const name = cmd.constructor.name;
      if (name === "ListObjectsV2Command") {
        seenPrefixes.push(cmd.input.Prefix);
        const all = [...store].filter((k) => k.startsWith(cmd.input.Prefix));
        // Dua halaman agar paginasi ikut teruji.
        const page = cmd.input.ContinuationToken ? all.slice(5) : all.slice(0, 5);
        return { Contents: page.map((Key) => ({ Key, Size: 3 })), IsTruncated: !cmd.input.ContinuationToken && all.length > 5, NextContinuationToken: "p2" };
      }
      if (name === "DeleteObjectsCommand") {
        for (const o of cmd.input.Delete.Objects) store.delete(o.Key);
        return {};
      }
      throw new Error(`tak terduga: ${name}`);
    },
  };
};
process.env.OFFSITE_S3_ENDPOINT = "http://127.0.0.1:1";
process.env.OFFSITE_OUTLET_SLUG = "toko-a";
const nested = "erp/toko-a/arsip/backup_20260901-0600.db.gz.enc"; // folder lain → bukan milik kita
const foreignFile = "erp/toko-a/manual-export.zip";
for (const rawPrefix of ["erp/", "/erp", "erp"]) {
  process.env.OFFSITE_BACKUP_PREFIX = rawPrefix;
  const cfg = svc.loadOffsiteConfig(process.env);
  assert.equal(cfg.config.prefix, "erp", rawPrefix);
  const s = new OffsiteBackupService(fakeStore);
  const bucket = fakeS3([...ten, nested, foreignFile]);
  (s as any).s3 = bucket;

  const listed = await s.listRemote();
  assert.equal(listed.length, 10, `daftar restore berisi 10 backup (${rawPrefix})`);
  assert.equal(listed[0].key, ten[9], "terbaru dulu");
  assert.ok(bucket.seenPrefixes.every((p) => p === "erp/toko-a/"), `prefix list: ${bucket.seenPrefixes}`);

  const removed = await s.applyRetention(now);
  assert.equal(removed, 3, `retensi menghapus 3 backup lama (${rawPrefix})`);
  assert.deepEqual([...bucket.store].sort(), [...ten.slice(3), nested, foreignFile].sort());
  s.onModuleDestroy();
}
delete process.env.OFFSITE_BACKUP_PREFIX;
delete process.env.OFFSITE_OUTLET_SLUG;

service.onModuleDestroy();
rmSync(dir, { recursive: true, force: true });
console.log("offsite-backup-test: OK");
