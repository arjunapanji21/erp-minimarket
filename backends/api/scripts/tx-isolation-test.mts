/** #181: an async transaction is isolated from writes of concurrent requests. */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "tx-iso-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));
const tick = () => new Promise((r) => setTimeout(r, 5));

const db = await createDataStore();

// 1. A rolls back after an await; B (transaction) and C (plain put) run meanwhile.
const A = db.transaction(async () => {
  await db.put("x", { id: "a", version: 1 });
  await tick();
  await tick();
  throw new Error("A fails");
}).then(() => "ok", () => "rolled-back");
const B = (async () => {
  await tick();
  await db.transaction(async () => {
    await db.put("x", { id: "b", version: 1 });
    await tick();
  });
})();
const C = (async () => {
  await tick();
  await db.put("x", { id: "c", version: 1 });
})();
check("A reports rollback", (await A) === "rolled-back");
await Promise.all([B, C]);
check("A's row is gone", !(await db.get("x", "a")));
check("B's row persisted", !!(await db.get("x", "b")));
check("C's plain write persisted", !!(await db.get("x", "c")));

// 2. A failing transaction must not take a concurrent transaction's writes with it, and vice versa.
const D = db.transaction(async () => {
  await db.put("y", { id: "d", version: 1 });
  await tick();
}).then(() => "ok");
const E = db.transaction(async () => {
  await db.put("y", { id: "e", version: 1 });
  throw new Error("E fails");
}).then(() => "ok", () => "rolled-back");
check("D ok / E rolled back", (await D) === "ok" && (await E) === "rolled-back");
check("D committed", !!(await db.get("y", "d")));
check("E discarded", !(await db.get("y", "e")));

// 3. Nested transaction joins the owner.
await db.transaction(async () => {
  await db.transaction(async () => {
    await db.put("z", { id: "n", version: 1 });
  });
});
check("nested transaction commits", !!(await db.get("z", "n")));

// 4. Many concurrent transactions do not deadlock.
await Promise.all(
  Array.from({ length: 50 }, (_, i) =>
    db.transaction(async () => {
      await db.put("w", { id: `w${i}`, version: 1 });
      await tick();
    }),
  ),
);
check("50 concurrent transactions all committed", (await Promise.all(Array.from({ length: 50 }, (_, i) => db.get("w", `w${i}`)))).every(Boolean));

if (failures.length) {
  console.log(`tx-isolation: ${failures.length} failed`);
  process.exit(1);
}
console.log(`tx-isolation: ${passed} checks passed`);
process.exit(0);
