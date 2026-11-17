/** #184: batch ACL is checked per operation kind; append-only logs are never overwritten via batch. */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "batch-acl-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { EntitiesService } = require("../dist/entities/entities.service.js");
const { EntitiesController } = require("../dist/entities/entities.controller.js");
const { PosService } = require("../dist/pos/pos.service.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));

const db = await createDataStore();
const svc = new EntitiesService(db, new PosService(db, {}));
// Controller with only the dependency the batch route needs; epoch/sensitive checks stubbed.
const stub = Object.assign(Object.create(svc), {
  assertClientEpoch: async () => {},
  assertSensitiveWrite: async () => {},
  applyBatch: svc.applyBatch.bind(svc),
});
const ctl = new EntitiesController(stub);
const slave = { id: "dev-slave", name: "Kasir", role: "slave" };
const req = { device: slave, headers: {} } as never;
const call = (ops: unknown[]) => ctl.batch(req, "audit_logs", { ops } as never).then(() => "ok", (e: { status?: number }) => `err:${e?.status ?? e}`);

await svc.create("audit_logs", { id: "log1", action: "login", message: "orig" }, "dev-master");

check("create-only batch on audit_logs is allowed", (await call([{ kind: "create", body: { id: "log2", action: "x" } }])) === "ok");
check("mixed create+update batch is forbidden", (await call([{ kind: "create", body: { id: "log3", action: "y" } }, { kind: "update", id: "log1", body: { message: "tampered" } }])) === "err:403");
check("update-only batch is forbidden", (await call([{ kind: "update", id: "log1", body: { message: "tampered" } }])) === "err:403");
check("remove batch is forbidden", (await call([{ kind: "remove", id: "log1" }])) === "err:403");
check("log1 untouched", (await db.get("audit_logs", "log1")).message === "orig");

check("create-over-existing in batch is a no-op", (await call([{ kind: "create", body: { id: "log1", action: "login", message: "overwritten" } }])) === "ok");
const row = await db.get("audit_logs", "log1");
check("create-over-existing kept original row", row.message === "orig" && row.version === 1, row);

if (failures.length) {
  console.log(`batch-acl: ${failures.length} failed`);
  process.exit(1);
}
console.log(`batch-acl: ${passed} checks passed`);
process.exit(0);
