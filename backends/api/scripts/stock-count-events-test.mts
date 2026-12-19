/**
 * Stok opname dari banyak HP: POST /stock-taking/:sessionId/counts menerapkan event idempoten
 * (set/add/remove), 404/409, batas 2.000 baris, sync_log satu entri per permintaan, ACL.
 */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "stock-count-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { StockCountController } = require("../dist/inventory/stock-count.controller.js");
const { applyStockCountEvents, STOCK_COUNT_EVENTS, STOCK_COUNT_MAX_LINES } = require("../dist/inventory/stock-count.js");
const { assertCollectionReadable } = require("../dist/access/collection-policy.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));

const db = await createDataStore();
const ctl = new StockCountController(db);
const master = { id: "dev-master", name: "Master", role: "master" };
const slave = { id: "dev-slave", name: "Kasir", role: "slave" };
const manager = { accountId: "acc-1", role: "manager" };
const cashier = { accountId: "acc-2", role: "cashier" };
const reqOf = (device: unknown, user: unknown = null) => ({ device, user, headers: {} }) as never;
const run = (sessionId: string, events: unknown[], device: unknown = master, user: unknown = null) =>
  ctl.counts(reqOf(device, user), sessionId, { events });
const errStatus = (p: Promise<unknown>) => p.then(() => 0, (e: { status?: number; getStatus?: () => number }) => e?.status ?? e?.getStatus?.() ?? -1);

async function seedSession(id: string, status: string, lines: unknown[] = []) {
  const now = new Date().toISOString();
  await db.put("stock_taking", {
    id, number: `ST-${id}`, date: "2026-12-01", locationId: "loc-toko", status, countedBy: "x", lines,
    createdAt: now, updatedAt: now, version: 1, deletedAt: null, originDeviceId: "dev-master",
  });
}
const item = (n: number, quantity = 10) => ({ sku: `SKU-${n}`, name: `Barang ${n}`, unit: "pcs", quantity });
const ev = (id: string, itemId: string, mode: string, extra: Record<string, unknown> = {}) => ({
  id, itemId, mode, countedAt: new Date().toISOString(), countedBy: "Budi", ...extra,
});
const session = async (id: string) => db.get("stock_taking", id);

// ── set: baris baru dari item; draft → counting; version naik sekali.
await seedSession("s1", "draft");
let r = await run("s1", [ev("e1", "i1", "set", { qty: 5, item: item(1) })]);
check("set applies", r.applied === 1 && r.duplicates === 0 && r.rejected.length === 0, r);
let s = await session("s1");
check("draft became counting", s.status === "counting" && r.status === "counting", s.status);
check("line created from item", s.lines.length === 1 && s.lines[0].countedQty === 5 && s.lines[0].sku === "SKU-1" && s.lines[0].systemQty === 10, s.lines);
check("version bumped once", s.version === 2 && r.version === 2, s.version);
check("touched returns the line", r.touched.length === 1 && r.touched[0].itemId === "i1" && r.touched[0].line.countedQty === 5, r.touched);
check("event recorded in internal collection", Boolean(await db.get(STOCK_COUNT_EVENTS, "e1")));

// ── replay: id sama tidak mengubah qty, version, sync_log.
const before = await db.latestCursor();
r = await run("s1", [ev("e1", "i1", "set", { qty: 99, item: item(1) })]);
s = await session("s1");
check("replay = duplicate", r.applied === 0 && r.duplicates === 1, r);
check("replay leaves qty and version", s.lines[0].countedQty === 5 && s.version === 2, s.lines);
check("replay writes no sync_log", (await db.latestCursor()) === before);
check("replay reports the current line", r.touched[0]?.line?.countedQty === 5, r.touched);

// ── add: akumulasi; negatif tidak di bawah 0; set menimpa.
r = await run("s1", [ev("e2", "i1", "add", { qty: 3 }), ev("e3", "i1", "add", { qty: 2 })]);
s = await session("s1");
check("add accumulates in order", s.lines[0].countedQty === 10 && r.applied === 2, s.lines);
check("two events = one version bump", s.version === 3, s.version);
r = await run("s1", [ev("e4", "i1", "add", { qty: -50 })]);
s = await session("s1");
check("add never goes below zero", s.lines[0].countedQty === 0, s.lines);
r = await run("s1", [ev("e5", "i1", "set", { qty: 7, unitCost: 1500, item: item(1, 12) })]);
s = await session("s1");
check("set overwrites, refreshes book qty and cost", s.lines[0].countedQty === 7 && s.lines[0].systemQty === 12 && s.lines[0].unitCost === 1500, s.lines);

// ── dua HP, item berbeda: tidak saling menimpa.
r = await run("s1", [ev("p1-a", "i2", "set", { qty: 4, item: item(2) })], slave, manager);
r = await run("s1", [ev("p2-a", "i3", "set", { qty: 6, item: item(3) })], slave, manager);
s = await session("s1");
check("two phones keep each other's lines", s.lines.length === 3 && s.lines.find((l: any) => l.itemId === "i2")?.countedQty === 4 && s.lines.find((l: any) => l.itemId === "i3")?.countedQty === 6, s.lines);
check("new lines go to the top", s.lines[0].itemId === "i3", s.lines.map((l: any) => l.itemId));

// ── remove.
r = await run("s1", [ev("e6", "i2", "remove")]);
s = await session("s1");
check("remove deletes the line", r.applied === 1 && !s.lines.some((l: any) => l.itemId === "i2") && r.touched[0].line === null, s.lines);
r = await run("s1", [ev("e7", "i-none", "remove")]);
check("remove of a missing line is a no-op success", r.applied === 1 && r.rejected.length === 0, r);

// ── penolakan per event; sisanya tetap diterapkan.
r = await run("s1", [
  ev("bad1", "i9", "set", { qty: 3 }), // baris baru tanpa item
  ev("bad2", "i1", "set", { qty: "abc" }),
  ev("bad3", "i1", "teleport", { qty: 1 }),
  ev("bad4", "", "set", { qty: 1 }),
  { itemId: "i1", mode: "set", qty: 1 }, // tanpa id
  ev("good1", "i1", "set", { qty: 8 }),
]);
s = await session("s1");
const reasons = Object.fromEntries(r.rejected.map((x: any) => [x.id, x.reason]));
check("per-event rejections with reasons", reasons.bad1 === "item-required" && reasons.bad2 === "invalid-qty" && reasons.bad3 === "invalid-mode" && reasons.bad4 === "item-required" && reasons[""] === "id-required", reasons);
check("valid event in the same request still applied", r.applied === 1 && s.lines.find((l: any) => l.itemId === "i1").countedQty === 8, r);
check("rejected events are not recorded", !(await db.get(STOCK_COUNT_EVENTS, "bad1")));

// ── duplikat dalam satu permintaan.
r = await run("s1", [ev("dup", "i1", "add", { qty: 1 }), ev("dup", "i1", "add", { qty: 1 })]);
s = await session("s1");
check("same id twice in one request applies once", r.applied === 1 && r.duplicates === 1 && s.lines.find((l: any) => l.itemId === "i1").countedQty === 9, r);

// ── id event dipakai ulang di sesi lain ditolak.
await seedSession("s2", "counting");
r = await run("s2", [ev("e1", "i1", "set", { qty: 1, item: item(1) })]);
check("event id reused across sessions is rejected", r.applied === 0 && r.rejected[0]?.reason === "event-id-reused", r);

// ── 404 / 409.
check("unknown session = 404", (await errStatus(run("nope", [ev("x1", "i1", "set", { qty: 1, item: item(1) })]))) === 404);
await seedSession("done", "completed", [{ id: "l", itemId: "i1", sku: "A", name: "A", unit: "pcs", systemQty: 1, countedQty: 1, unitCost: 0 }]);
check("completed session = 409", (await errStatus(run("done", [ev("x2", "i1", "set", { qty: 5 })]))) === 409);
check("completed session untouched", (await session("done")).lines[0].countedQty === 1 && !(await db.get(STOCK_COUNT_EVENTS, "x2")));
await seedSession("canc", "cancelled");
check("cancelled session = 409", (await errStatus(run("canc", [ev("x3", "i1", "set", { qty: 5, item: item(1) })]))) === 409);
await db.put("stock_taking", { ...(await session("s2")), id: "gone", deletedAt: new Date().toISOString() });
check("deleted session = 404", (await errStatus(run("gone", [ev("x4", "i1", "set", { qty: 1, item: item(1) })]))) === 404);

// ── paket tidak valid.
check("empty events = 400", (await errStatus(run("s1", []))) === 400);
check("missing events = 400", (await errStatus(ctl.counts(reqOf(master), "s1", {}))) === 400);
check("more than 200 events = 400", (await errStatus(run("s1", Array.from({ length: 201 }, (_, i) => ev(`m${i}`, "i1", "add", { qty: 1 }))))) === 400);
r = await run("s1", Array.from({ length: 200 }, (_, i) => ev(`bulk${i}`, "i1", "add", { qty: 1 })));
check("exactly 200 events accepted in one request", r.applied === 200, r.applied);
s = await session("s1");
check("200 events = one version bump", s.version === r.version, [s.version, r.version]);

// ── batas 2.000 baris.
const full = Array.from({ length: STOCK_COUNT_MAX_LINES }, (_, i) => ({ id: `l${i}`, itemId: `f${i}`, sku: `F${i}`, name: `F${i}`, unit: "pcs", imageUrl: "", systemQty: 0, countedQty: null, unitCost: 0 }));
await seedSession("big", "counting", full);
r = await run("big", [ev("b1", "brand-new", "set", { qty: 1, item: item(1) }), ev("b2", "f10", "set", { qty: 3 })]);
s = await session("big");
check("2000-line cap rejects a new line", r.rejected.length === 1 && r.rejected[0].reason === "line-limit" && s.lines.length === STOCK_COUNT_MAX_LINES, r);
check("existing line at the cap can still be counted", r.applied === 1 && s.lines.find((l: any) => l.itemId === "f10").countedQty === 3);

// ── sync_log: satu entri per permintaan yang menerapkan sesuatu, berisi sesi lengkap.
const cursor0 = await db.latestCursor();
await run("s1", [ev("log1", "i1", "add", { qty: 1 }), ev("log2", "i1", "add", { qty: 1 })]);
const changes = await db.changesSince(cursor0, "other-device");
check("one sync_log entry per request", changes.rows.length === 1 && changes.rows[0].collection === "stock_taking" && changes.rows[0].operation === "update", changes.rows.length);
const logged = JSON.parse(String(changes.rows[0].payload));
check("sync_log payload carries the session lines", Array.isArray(logged.lines) && logged.lines.some((l: any) => l.itemId === "i1"));
check("sync_log origin is the calling device", changes.rows[0].origin_device_id === "dev-master");

// ── dua permintaan bersamaan pada sesi yang sama: tidak ada update yang hilang.
await seedSession("race", "counting");
await Promise.all([
  run("race", Array.from({ length: 20 }, (_, i) => ev(`ra${i}`, `ra-item${i}`, "set", { qty: i + 1, item: item(i) })), slave, manager),
  run("race", Array.from({ length: 20 }, (_, i) => ev(`rb${i}`, `rb-item${i}`, "set", { qty: i + 1, item: item(100 + i) })), master),
]);
s = await session("race");
check("concurrent requests both land (40 lines, version +2)", s.lines.length === 40 && s.version === 3, [s.lines.length, s.version]);

// ── ACL: kasir (bukan manager) dari slave ditolak; manager & master boleh; koleksi internal tertutup.
check("cashier on a slave is refused (403)", (await errStatus(run("s1", [ev("acl1", "i1", "add", { qty: 1 })], slave, cashier))) === 403);
check("slave without a session is refused (403)", (await errStatus(run("s1", [ev("acl2", "i1", "add", { qty: 1 })], slave, null))) === 403);
check("refused events are not recorded", !(await db.get(STOCK_COUNT_EVENTS, "acl1")));
r = await run("s1", [ev("acl3", "i1", "add", { qty: 1 })], slave, manager);
check("manager on a slave is allowed", r.applied === 1, r);
let internalHidden = false;
try { assertCollectionReadable(STOCK_COUNT_EVENTS, master, null); } catch { internalHidden = true; }
check("_stock_count_events is not reachable through the generic REST", internalHidden);

// ── helper murni dipakai langsung.
check("applyStockCountEvents is exported for reuse", typeof applyStockCountEvents === "function");

if (failures.length) {
  console.log(`stock-count-events: ${failures.length} failed`);
  process.exit(1);
}
console.log(`stock-count-events: ${passed} checks passed`);
process.exit(0);
