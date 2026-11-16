/** #116 fase 1: snapshot replika — gzip valid, sha256 cocok, dipakai ulang dalam interval, tanpa sisa file. */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

process.env.KIT_LOG_STDOUT = "false";
const dir = mkdtempSync(join(tmpdir(), "replica-"));
process.env.KIT_BACKUPS_DIR = join(dir, "backups");
const { ReplicaService, REPLICA_MIN_INTERVAL_MS } = await import(new URL("../dist/system/replica.service.js", import.meta.url).href);

let epoch = 3;
let builds = 0;
const store = {
  filePath: () => join(dir, "kit-master.db"),
  dbEpoch: async () => epoch,
  latestCursor: async () => 42,
  snapshotTo: async (file: string) => {
    builds++;
    const db = new DatabaseSync(file);
    db.exec("CREATE TABLE entities(id TEXT); CREATE TABLE sync_log(id TEXT); INSERT INTO entities VALUES ('a'),('b');");
    db.close();
  },
};
const svc = new ReplicaService(store);
const t0 = Date.now();

const a = await svc.snapshot(t0);
assert.equal(a.epoch, 3);
assert.equal(a.cursor, "42");
assert.equal(a.entities, 2);
const gz = readFileSync(a.file);
assert.equal(createHash("sha256").update(gz).digest("hex"), a.sha256);
const out = join(dir, "restored.db");
(await import("node:fs")).writeFileSync(out, gunzipSync(gz));
const check = new DatabaseSync(out, { readOnly: true });
assert.equal(check.prepare("SELECT COUNT(*) n FROM entities").get().n, 2);
check.close();

// Permintaan serentak + dalam interval → satu pembuatan saja.
const [b, c] = await Promise.all([svc.snapshot(t0 + 1000), svc.snapshot(t0 + 2000)]);
assert.equal(b.sha256, a.sha256);
assert.equal(c.sha256, a.sha256);
assert.equal(builds, 1);

// Epoch berubah (restore/impor) → snapshot baru walau belum lewat interval.
epoch = 4;
const d = await svc.snapshot(t0 + 3000);
assert.equal(d.epoch, 4);
assert.equal(builds, 2);
// Lewat interval → snapshot baru; file lama dibersihkan.
const e = await svc.snapshot(t0 + 3000 + REPLICA_MIN_INTERVAL_MS + 1);
assert.equal(builds, 3);
assert.deepEqual(readdirSync(join(dir, "backups", "replica-tmp")).filter((f: string) => f.endsWith(".db")), []);
assert.equal(readdirSync(join(dir, "backups", "replica-tmp")).length, 1, "hanya snapshot terbaru yang disimpan");
assert.equal((await svc.manifest()).latest.sha256, e.sha256);

// Snapshot gagal → melempar, tanpa sisa, snapshot berikutnya bisa dicoba lagi.
epoch = 5;
store.snapshotTo = async () => { throw new Error("disk penuh"); };
await assert.rejects(svc.snapshot(t0 + 10 * REPLICA_MIN_INTERVAL_MS), /disk penuh/);
store.snapshotTo = async (file: string) => { const db = new DatabaseSync(file); db.exec("CREATE TABLE entities(id TEXT); CREATE TABLE sync_log(id TEXT);"); db.close(); };
await svc.snapshot(t0 + 10 * REPLICA_MIN_INTERVAL_MS + 5);

rmSync(dir, { recursive: true, force: true });
console.log("replica-test: OK");
