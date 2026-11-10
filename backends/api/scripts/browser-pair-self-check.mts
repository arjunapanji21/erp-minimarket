/**
 * Self-check #68: helper path API browser register (setelah tsc build).
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(join(root, "src/devices/devices.service.ts"), "utf8");
const ctrl = readFileSync(join(root, "src/devices/devices.controller.ts"), "utf8");
const sessions = readFileSync(join(root, "src/auth/user-sessions.service.ts"), "utf8");

assert.match(src, /BROWSER_REGISTERS/);
assert.match(src, /pairBrowser/);
assert.match(src, /createBrowserRegister/);
assert.match(src, /clientKind: "browser"/);
assert.match(ctrl, /browser-registers/);
assert.match(ctrl, /pair-browser/);
assert.match(sessions, /revokeAllForDevice/);
assert.match(sessions, /satu sesi aktif per perangkat/);
assert.match(sessions, /exclusiveDevice/);
assert.match(
  readFileSync(join(root, "src/auth/auth.controller.ts"), "utf8"),
  /clientKind === "browser"/,
);

// Klaim harus CSPRNG-ish (bukan Math.random / jam).
assert.match(src, /randomBytes\(9\)/);
const sample = randomBytes(9).toString("base64url");
assert.ok(sample.length >= 10);
const hash = createHash("sha256").update(sample).digest("hex");
assert.equal(hash.length, 64);

console.log("browser-pair-self-check: ok");
