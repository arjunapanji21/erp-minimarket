/** #172: setelah sync_log dipangkas, pull memberi tanda `gap` bagi cursor yang tertinggal. */
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "sync-gap-"));
process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(dir, "t.db");
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { SyncService } = require("../dist/sync/sync.service.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`)));

const db = await createDataStore();
for (let i = 1; i <= 30; i += 1) {
  await db.appendChange({
    changeId: `c${i}`, collection: "vendors", entityId: `v${i}`, operation: "update",
    payload: { id: `v${i}` }, version: 1, originDeviceId: "other", changedAt: new Date().toISOString(),
  });
}
const svc = new SyncService(db, {} as never, {} as never);
const master = { id: "dev1", name: "kasir", role: "master" } as never;
const pull = (cursor: number) => svc.pull(master, String(cursor), "1000", "vendors") as Promise<{ gap?: boolean; changes: unknown[] }>;

check("belum dipangkas: cursor lama tanpa gap", !(await pull(3)).gap);
check("oldest = 1 sebelum pangkas", (await db.oldestSyncSeq()) === 1);

const r = await db.pruneSyncLog(21);
check("pangkas 20 baris", r.deleted === 20);
check("oldest = 21 setelah pangkas", (await db.oldestSyncSeq()) === 21);
check("cursor 5 (tertinggal) → gap", (await pull(5)).gap === true);
check("cursor 19 → gap", (await pull(19)).gap === true);
check("cursor 20 (tepat sebelum baris tersisa) → tanpa gap", !(await pull(20)).gap);
const ok = await pull(25);
check("cursor 25 → tanpa gap + sisa perubahan", !ok.gap && ok.changes.length === 5);
check("cursor 0 (perangkat baru) → tanpa gap", !(await pull(0)).gap);

rmSync(dir, { recursive: true, force: true });
if (failures.length) {
  console.log(`sync-gap-test: ${failures.length} gagal`);
  process.exit(1);
}
console.log(`sync-gap-test: ${passed} lulus`);
process.exit(0);
