/**
 * #116 fase 2: promosi replika → master baru. Data ikut, epoch naik, epoch lama diberi grace,
 * DB lama dipindah (bukan dihapus), dan snapshot rusak/tidak cocok tidak mengubah apa pun.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(tmpdir(), "replica-promote-"));
process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(dir, "old-master.db");
process.env.KIT_BACKUPS_DIR = join(dir, "backups");
process.env.KIT_APP_VERSION = "t";
process.env.KIT_LOG_STDOUT = "false";

const { createDataStore } = await import(new URL("../dist/database.js", import.meta.url).href);
const { ReplicaService } = await import(new URL("../dist/system/replica.service.js", import.meta.url).href);
const { promoteFromSnapshot, PROMOTE_GRACE_MS } = await import(new URL("../dist/system/promote.js", import.meta.url).href);
const { clientEpochIsStale } = await import(new URL("../dist/system/db-epoch.js", import.meta.url).href);

const row = (id: string, name: string) => ({ id, name, version: 1, deletedAt: null, updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(), originDeviceId: "t" });

// Master lama membuat snapshot.
const oldMaster = await createDataStore();
await oldMaster.put("inventory", row("a", "Teh"));
const snap = await new ReplicaService(oldMaster).snapshot();
const oldEpoch = await oldMaster.dbEpoch();

// Salinan di PC slave yang akan dipromosikan (belum punya DB master).
const target = join(dir, "kit-master.db");
const now = 1_700_000_000_000;

// 1) SHA salah → ditolak, tidak ada DB baru.
const bad = await promoteFromSnapshot({ snapshotGz: snap.file, expectedSha256: "0".repeat(64), dbFile: target, now });
assert.equal(bad.ok, false);
assert.ok(!existsSync(target) && !existsSync(`${target}.promote-tmp`), "tidak ada sisa berkas");

// 2) Berkas bukan gzip/sqlite → ditolak (SHA cocok tapi isi rusak).
const junk = join(dir, "junk.gz");
writeFileSync(junk, "bukan gzip");
const { createHash } = await import("node:crypto");
const junkSha = createHash("sha256").update(readFileSync(junk)).digest("hex");
assert.equal((await promoteFromSnapshot({ snapshotGz: junk, expectedSha256: junkSha, dbFile: target, now })).ok, false);
assert.ok(!existsSync(target) && !existsSync(`${target}.promote-tmp`));

// 3) Sukses tanpa DB sebelumnya.
const ok = await promoteFromSnapshot({ snapshotGz: snap.file, expectedSha256: snap.sha256, dbFile: target, now });
assert.ok(ok.ok);
assert.ok(existsSync(`${snap.file}.promoted`), "konfirmasi sukses untuk Rust");
if (ok.ok) {
  assert.equal(ok.fromEpoch, oldEpoch);
  assert.equal(ok.toEpoch, oldEpoch + 1);
  assert.equal(ok.grace.until, now + PROMOTE_GRACE_MS);
  assert.equal(ok.retiredTo, null);
}

// 4) Promosi lagi di atas DB yang ada → DB lama dipindah, bukan dihapus.
const again = await promoteFromSnapshot({ snapshotGz: snap.file, expectedSha256: snap.sha256, dbFile: target, now: now + 1 });
assert.ok(again.ok && again.retiredTo && existsSync(again.retiredTo), "DB sebelumnya diamankan");

// 5) Buka DB hasil promosi lewat store sungguhan: data ada, epoch naik, grace terbaca.
process.env.DATABASE_FILE = target;
const promoted = await createDataStore();
assert.equal((await promoted.all("inventory")).length, 1);
const epoch = await promoted.dbEpoch();
assert.equal(epoch, oldEpoch + 1);
const grace = await promoted.epochGrace();
assert.equal(grace?.fromEpoch, oldEpoch);
assert.equal(clientEpochIsStale(epoch, String(oldEpoch), grace, now + 1000), false, "antrean epoch lama masih diterima");
assert.equal(clientEpochIsStale(epoch, String(oldEpoch), grace, now + PROMOTE_GRACE_MS + 1), true, "setelah jendela ditolak");

rmSync(dir, { recursive: true, force: true });
console.log("promosi replika: semua lulus");
