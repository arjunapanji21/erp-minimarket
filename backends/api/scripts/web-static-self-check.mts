/**
 * Self-check path helpers untuk UI static (#67).
 * Jalankan: node --experimental-strip-types scripts/web-static-self-check.mts
 * atau setelah build: node -e "require('./dist/...')" — di sini import dari src via tsc dist.
 */
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isApiPath, resolveWebDistRoot } from "../dist/web-static.js";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

assert(isApiPath("/health"), "health is API");
assert(isApiPath("/collections/inventory"), "collections is API");
assert(isApiPath("/pos/sales"), "pos is API");
assert(!isApiPath("/"), "root is SPA");
assert(!isApiPath("/login"), "login is SPA");
assert(!isApiPath("/procurement/goods-receipt"), "app route is SPA");

const dir = mkdtempSync(join(tmpdir(), "kit-web-static-"));
try {
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>ok</title>");
  const prev = process.env.KIT_WEB_DIST;
  process.env.KIT_WEB_DIST = dir;
  const resolved = resolveWebDistRoot(join(dir, "fake-entry"));
  assert(resolved === dir || resolved?.endsWith(dir.split(/[/\\]/).pop()!), `resolve env: ${resolved}`);
  if (prev === undefined) delete process.env.KIT_WEB_DIST;
  else process.env.KIT_WEB_DIST = prev;
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// Missing KIT_WEB_DIST + no monorepo dist nearby from fake entry → null is OK
{
  const empty = mkdtempSync(join(tmpdir(), "kit-web-empty-"));
  try {
    mkdirSync(join(empty, "nest"), { recursive: true });
    const prev = process.env.KIT_WEB_DIST;
    delete process.env.KIT_WEB_DIST;
    const resolved = resolveWebDistRoot(join(empty, "nest"));
    // May find monorepo apps/web/dist if running from repo — only assert no throw.
    void resolved;
    if (prev !== undefined) process.env.KIT_WEB_DIST = prev;
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
}

console.log("web-static-self-check: ok");
