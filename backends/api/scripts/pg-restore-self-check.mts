/**
 * Self-check resolver pg_restore (iPOS5 .i5bu).
 * Jalankan setelah `pnpm --filter @starter/api build`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolvePgRestore } from "../dist/migration/pg-restore.js";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

const prev = process.env.KIT_PG_RESTORE;
const dir = mkdtempSync(join(tmpdir(), "kit-pg-restore-"));
try {
  const fake = join(dir, "pg_restore.exe");
  writeFileSync(fake, "x");
  process.env.KIT_PG_RESTORE = fake;
  assert(resolvePgRestore(join(dir, "nest")) === fake, "env override");

  delete process.env.KIT_PG_RESTORE;
  const entry = join(dir, "api");
  mkdirSync(join(dir, "pg"), { recursive: true });
  mkdirSync(entry, { recursive: true });
  const sibling = join(dir, "pg", "pg_restore.exe");
  writeFileSync(sibling, "x");
  assert(resolvePgRestore(entry) === sibling, `sibling layout: got ${resolvePgRestore(entry)}`);

  console.log("pg-restore-self-check: ok");
} finally {
  if (prev === undefined) delete process.env.KIT_PG_RESTORE;
  else process.env.KIT_PG_RESTORE = prev;
  rmSync(dir, { recursive: true, force: true });
}
