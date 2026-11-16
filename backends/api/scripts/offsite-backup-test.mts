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
assert.deepEqual(policy.expiredOffsiteKeys([old, fresh, foreign], now, 30), [old]);
assert.deepEqual(policy.expiredOffsiteKeys([fresh], now, 30), []);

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

service.onModuleDestroy();
rmSync(dir, { recursive: true, force: true });
console.log("offsite-backup-test: OK");
