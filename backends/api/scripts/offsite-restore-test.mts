/** #114: list + unduh + dekripsi + verifikasi backup offsite (S3 palsu, tanpa jaringan). */
import { mkdtempSync, readdirSync, rmSync, createReadStream, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

process.env.KIT_LOG_STDOUT = "false";
const dir = mkdtempSync(join(tmpdir(), "offsite-restore-"));
const crypto = await import("../dist/system/offsite-crypto.js");
const restore = await import("../dist/system/offsite-restore.js");

const dbFile = join(dir, "src.db");
const db = new DatabaseSync(dbFile);
db.exec("CREATE TABLE entities(id TEXT); CREATE TABLE sync_log(id TEXT); CREATE TABLE t(x TEXT); INSERT INTO t VALUES ('halo-restore');");
db.close();
const good = join(dir, "good.enc");
await crypto.encryptBackupFile(dbFile, good, "frasa-1");

const target = { bucket: "b", prefix: "erp-minimarket", outletSlug: "toko-a", passphrase: "frasa-1" };
const goodKey = "erp-minimarket/toko-a/backup_20261115-0600.db.gz.enc";
const oldKey = "erp-minimarket/toko-a/backup_20261114-1800.db.gz.enc";
const s3 = {
  async send(cmd: any) {
    const name = cmd.constructor.name;
    if (name === "ListObjectsV2Command")
      return { Contents: [{ Key: oldKey, Size: 5 }, { Key: goodKey, Size: 9 }, { Key: "erp-minimarket/toko-a/manual.zip", Size: 1 }], IsTruncated: false };
    if (name === "GetObjectCommand") return { Body: createReadStream(good) };
    throw new Error(name);
  },
};

// Daftar: terbaru dulu, file asing diabaikan.
const list = await restore.listRemoteBackups(s3, target);
assert.deepEqual(list.map((x: any) => x.key), [goodKey, oldKey]);

// Kunci berbahaya ditolak sebelum menyentuh S3.
for (const bad of ["../x", "erp-minimarket/toko-b/backup_20261115-0600.db.gz.enc", "erp-minimarket/toko-a/manual.zip", 42])
  assert.equal(restore.isRestorableKey(bad, target), false, String(bad));
await assert.rejects(restore.fetchRemoteBackup(s3, target, "erp-minimarket/toko-b/backup_20261115-0600.db.gz.enc", dir), /tidak valid/);

// Roundtrip: hasil lolos integrity_check dan berisi data asli.
const backups = join(dir, "backups");
const name = await restore.fetchRemoteBackup(s3, target, goodKey, backups, 111);
assert.equal(name, "backup_offsite-111.db");
const out = new DatabaseSync(join(backups, name));
assert.equal(out.prepare("SELECT x FROM t").get().x, "halo-restore");
assert.equal(out.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
out.close();
assert.deepEqual(readdirSync(backups), [name], "tidak boleh ada file sementara tersisa");

// Passphrase salah → galat jelas, tanpa sisa file.
await assert.rejects(restore.fetchRemoteBackup(s3, { ...target, passphrase: "salah" }, goodKey, backups, 222), /passphrase salah/);
assert.deepEqual(readdirSync(backups), [name]);
assert.equal(existsSync(join(backups, "backup_offsite-222.db")), false);

rmSync(dir, { recursive: true, force: true });
console.log("offsite-restore-test: OK");
