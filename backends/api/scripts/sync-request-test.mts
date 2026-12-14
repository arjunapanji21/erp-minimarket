/**
 * Master "Sinkronkan sekarang" → cashier PCs sync too: the master records a request, GET /sync/cursor
 * carries it (cashier PCs poll it), only a master device may record one, and the request is internal
 * (not in /sync/pull, not readable/writable as an entity).
 */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "sync-request-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { SyncService } = require("../dist/sync/sync.service.js");
const { SyncController } = require("../dist/sync/sync.controller.js");
const { SYNC_REQUESTS } = require("../dist/sync/sync-request.js");
const { assertCollectionReadable, assertCollectionWritable } = require("../dist/access/collection-policy.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));
const throws = async (fn: () => unknown) => {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
};

const db = await createDataStore();
const svc = new SyncService(db, {} as never, {} as never);
const ctl = new SyncController(svc);
const master = { id: "dev-master", name: "Master", role: "master", registerCode: null };
const slave = { id: "dev-k1", name: "Kasir 1", role: "slave", registerCode: "K1" };
const req = (device: unknown) => ({ headers: {}, device, user: null });

check("no request yet → cursor has syncRequest null", (await ctl.cursor()).syncRequest === null);
const cursorBefore = (await ctl.cursor()).cursor;

check("cashier PC cannot request a sync of all PCs", await throws(() => ctl.request(req(slave))));
const first = await ctl.request(req(master));
check("master request returns id + time", typeof first.id === "string" && first.id.length > 0 && typeof first.at === "string", first);
const seen = (await ctl.cursor()).syncRequest;
check("cursor carries the latest request (what cashier PCs poll)", seen?.id === first.id && seen?.at === first.at, seen);

const second = await ctl.request(req(master));
check("each press is a new request id", second.id !== first.id && (await ctl.cursor()).syncRequest?.id === second.id);

check("request does not enter the sync log (no data push to slaves)", (await ctl.cursor()).cursor === cursorBefore);
const pulled = await svc.pull(slave, "0", "1000", undefined, null);
check("request not in /sync/pull", !(pulled.changes ?? []).some((c: { entity?: string }) => c.entity === SYNC_REQUESTS), pulled);
check("request collection not readable as entity", await throws(() => assertCollectionReadable(SYNC_REQUESTS, master, null)));
check("request collection not writable as entity", await throws(() => assertCollectionWritable(SYNC_REQUESTS, master, null)));

if (failures.length) {
  console.log(`sync-request: ${failures.length} failed`);
  process.exit(1);
}
console.log(`sync-request: ${passed} checks passed`);
process.exit(0);
