/** #189: logged-out / long-expired sessions are physically removed; live ones stay. */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "sess-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { UserSessionsService, USER_SESSIONS } = require("../dist/auth/user-sessions.service.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));

const db = await createDataStore();
const svc = new UserSessionsService(db);
const day = 24 * 60 * 60_000;
const now = Date.now();
const iso = (offset: number) => new Date(now + offset).toISOString();
const row = (id: string, extra: Record<string, unknown>) => ({ id, version: 1, createdAt: iso(-90 * day), updatedAt: iso(-90 * day), deviceId: "d", accountId: "a", deletedAt: null, expiresAt: "", ...extra });
await db.put(USER_SESSIONS, row("live-no-expiry", {}));
await db.put(USER_SESSIONS, row("live-future", { expiresAt: iso(+5 * day) }));
await db.put(USER_SESSIONS, row("recent-logout", { deletedAt: iso(-2 * day) }));
await db.put(USER_SESSIONS, row("old-logout", { deletedAt: iso(-40 * day) }));
await db.put(USER_SESSIONS, row("old-expired", { expiresAt: iso(-45 * day) }));
await db.put(USER_SESSIONS, row("recently-expired", { expiresAt: iso(-3 * day) }));

const removed = await svc.pruneStale(now);
check("removes exactly the two stale rows", removed === 2, removed);
check("old logout gone", !(await db.get(USER_SESSIONS, "old-logout")));
check("old expired gone", !(await db.get(USER_SESSIONS, "old-expired")));
for (const id of ["live-no-expiry", "live-future", "recent-logout", "recently-expired"]) check(`${id} kept`, !!(await db.get(USER_SESSIONS, id)));
check("second run is a no-op", (await svc.pruneStale(now)) === 0);

if (failures.length) {
  console.log(`session-prune: ${failures.length} failed`);
  process.exit(1);
}
console.log(`session-prune: ${passed} checks passed`);
process.exit(0);
