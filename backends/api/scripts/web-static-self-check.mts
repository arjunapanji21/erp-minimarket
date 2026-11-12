/**
 * Self-check path helpers untuk UI static (#67).
 * Jalankan: node --experimental-strip-types scripts/web-static-self-check.mts
 * atau setelah build: node -e "require('./dist/...')" — di sini import dari src via tsc dist.
 */
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { injectRuntimeMarker, isApiPath, resolveWebDistRoot, RUNTIME_MARKER_META } from "../dist/web-static.js";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

assert(isApiPath("/health"), "health is API");
assert(isApiPath("/collections/inventory"), "collections is API");
assert(isApiPath("/pos/sales"), "pos is API");
assert(!isApiPath("/"), "root is SPA");
assert(!isApiPath("/login"), "login is SPA");
assert(!isApiPath("/procurement/goods-receipt"), "app route is SPA");

// #79: penanda runtime disuntik tepat setelah <head>, idempoten.
{
  const out = injectRuntimeMarker('<!doctype html><html lang="id"><head><title>x</title></head></html>');
  assert(out.includes(`<head>${RUNTIME_MARKER_META}<title>`), `marker after head: ${out}`);
  assert(injectRuntimeMarker(out) === out, "marker idempotent");
  const attrs = injectRuntimeMarker('<html><HEAD data-x="1"><title>x</title></HEAD></html>');
  assert(attrs.includes(`<HEAD data-x="1">${RUNTIME_MARKER_META}`), `marker head attrs: ${attrs}`);
  assert(injectRuntimeMarker("<p>tanpa head</p>").startsWith(RUNTIME_MARKER_META), "marker no head");
}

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
