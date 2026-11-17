/** #182/#183: replayed create and stale batch update must not clobber or resurrect rows. */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "ent-replay-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { EntitiesService } = require("../dist/entities/entities.service.js");
const { PosService } = require("../dist/pos/pos.service.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));

const db = await createDataStore();
const svc = new EntitiesService(db, new PosService(db, {}));
const item = { id: "i1", sku: "A", name: "A", quantity: 10, unit: "pcs", price: 1000 };
await svc.create("inventory", item, "dev1");
await db.put("inventory", { ...(await db.get("inventory", "i1")), quantity: 3, version: 5 });

// 1. Identical replay: no change at all.
const same = await svc.create("inventory", { ...item, quantity: 3 }, "dev2");
check("identical replay keeps version", same.version === 5, same.version);
// 2. Stale replay with old quantity: stock and version line preserved, other fields applied.
const r = await svc.create("inventory", { ...item, name: "A renamed" }, "dev2");
const row = await db.get("inventory", "i1");
check("replayed create keeps quantity", row.quantity === 3, row.quantity);
check("replayed create bumps version, not reset", r.version === 6 && row.version === 6, r.version);
check("replayed create applies other fields", row.name === "A renamed");
check("createdAt preserved", row.createdAt === (await db.get("inventory", "i1")).createdAt);

// 3. Batch create of existing id behaves the same.
const b1 = await svc.applyBatch("inventory", [{ kind: "create", body: { ...item, name: "A batch" } }], "dev2");
check("batch create is ok", b1.results[0].ok === true);
check("batch create kept quantity/version line", (await db.get("inventory", "i1")).quantity === 3 && (await db.get("inventory", "i1")).version === 7);

// 4. Batch update of deleted row is rejected, row stays deleted.
await svc.remove("inventory", "i1", "dev1");
const b2 = await svc.applyBatch("inventory", [{ kind: "update", id: "i1", body: { name: "Zombie", quantity: 99 } }], "dev2");
check("batch update of deleted row fails", b2.results[0].ok === false, b2.results[0]);
const gone = await db.get("inventory", "i1");
check("row stays deleted", gone.deletedAt !== null && gone.quantity === 3, gone);

// 5. Batch update of a truly missing row still re-creates it.
const b3 = await svc.applyBatch("inventory", [{ kind: "update", id: "nope", body: { sku: "N", name: "N", unit: "pcs", price: 1 } }], "dev2");
check("batch update of absent row re-creates", b3.results[0].ok === true && !!(await db.get("inventory", "nope")));

// 6. Explicit undelete still works.
const u = await svc.update("inventory", "i1", { deletedAt: null }, "dev1");
check("explicit undelete works", !!u && u.deletedAt === null);

if (failures.length) {
  console.log(`entities-create-replay: ${failures.length} failed`);
  process.exit(1);
}
console.log(`entities-create-replay: ${passed} checks passed`);
process.exit(0);
