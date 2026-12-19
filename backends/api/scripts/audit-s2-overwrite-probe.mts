/**
 * AUDIT PROBE S2 (not registered in `test`): can a stale client overwrite a newer edit of the same row?
 * Runs at EntitiesService level (the controller only adds ACL checks before calling these methods).
 * Run: pnpm build && node scripts/audit-s2-overwrite-probe.mts
 */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "s2-probe-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { EntitiesService } = require("../dist/entities/entities.service.js");
const { PosService } = require("../dist/pos/pos.service.js");

const db = await createDataStore();
const svc = new EntitiesService(db, new PosService(db, {}));

const rows: Array<[string, string, string]> = [];
const report = (scenario: string, outcome: string, verdict: string) => rows.push([scenario, outcome, verdict]);
const price = async (id: string) => (await db.get("inventory", id)) as { price: number; name: string; version: number };

async function fresh(id: string) {
  // Both devices start from the same row (v1, price 1000, name "Gula").
  await svc.create("inventory", { id, sku: id, name: "Gula", quantity: 10, unit: "pcs", price: 1000 }, "master");
  // Device B (slave) now goes offline holding this v1 copy. Device A (master) edits: price 1500.
  await svc.update("inventory", id, { price: 1500 }, "master");
  return price(id);
}

// 1. Stale create (full row, version 1, price 1000) for an id that already has the newer edit.
{
  const id = "s2-create";
  const before = await fresh(id);
  await svc.create("inventory", { id, sku: id, name: "Gula", quantity: 10, unit: "pcs", price: 1000, version: 1 }, "slave-b");
  const after = await price(id);
  report("1. stale CREATE (v1, price 1000) over master edit (price 1500)",
    `price ${before.price} -> ${after.price}, version ${before.version} -> ${after.version}`,
    after.price === 1000 ? "OVERWRITTEN (newer edit lost, no 409)" : "kept");
}

// 2. Same through batch create.
{
  const id = "s2-batch-create";
  const before = await fresh(id);
  const res = await svc.applyBatch("inventory", [{ kind: "create", body: { id, sku: id, name: "Gula", quantity: 10, unit: "pcs", price: 1000, version: 1 } }], "slave-b");
  const after = await price(id);
  report("2. stale BATCH create over master edit",
    `ok=${res.results[0].ok}, price ${before.price} -> ${after.price}`,
    after.price === 1000 ? "OVERWRITTEN (no 409)" : "kept");
}

// 3. Stale update that carries its base version: server must reject (existing optimistic check).
{
  const id = "s2-update-versioned";
  await fresh(id);
  let status = "accepted";
  try { await svc.update("inventory", id, { price: 1000, version: 1 }, "slave-b"); } catch (e) { status = `rejected: ${(e as Error).constructor.name}`; }
  const after = await price(id);
  report("3. stale UPDATE with version=1", `${status}; price now ${after.price}`, status.startsWith("rejected") && after.price === 1500 ? "PROTECTED (409)" : "OVERWRITTEN");
}

// 4. Stale update WITHOUT version (what the web client sends: planner strips `version`).
{
  const id = "s2-update-noversion";
  await fresh(id);
  await svc.update("inventory", id, { price: 1000 }, "slave-b");
  const after = await price(id);
  report("4. stale UPDATE without version (price 1000)", `price now ${after.price}`, after.price === 1000 ? "OVERWRITTEN (last write wins)" : "kept");
}

// 5. Stale BATCH update without version, touching a different field than the master edit.
{
  const id = "s2-batch-update-other-field";
  await fresh(id);
  await svc.applyBatch("inventory", [{ kind: "update", id, body: { name: "Gula Pasir" } }], "slave-b");
  const after = await price(id);
  report("5. stale batch UPDATE of another field (name)", `price ${after.price}, name "${after.name}"`, after.price === 1500 && after.name === "Gula Pasir" ? "MERGED (field-level, ok)" : "unexpected");
}

// 6. Stale create over a row that master has soft-deleted (resurrection).
{
  const id = "s2-deleted";
  await fresh(id);
  await svc.remove("inventory", id, "master");
  await svc.create("inventory", { id, sku: id, name: "Gula", quantity: 10, unit: "pcs", price: 1000, version: 1 }, "slave-b");
  const row = (await db.get("inventory", id)) as { deletedAt: string | null; price: number };
  report("6. stale CREATE over a row master deleted", `deletedAt=${row.deletedAt}, price ${row.price}`, row.deletedAt === null ? "RESURRECTED (delete lost)" : "stays deleted");
}

console.log("scenario".padEnd(66), "result".padEnd(52), "verdict");
for (const [s, o, v] of rows) console.log(s.padEnd(66), o.padEnd(52), v);
process.exit(0);
