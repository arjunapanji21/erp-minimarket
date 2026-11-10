/**
 * Self-check #68: helper path API browser register (setelah tsc build).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const src = readFileSync(join(root, "src/devices/devices.service.ts"), "utf8");
const ctrl = readFileSync(join(root, "src/devices/devices.controller.ts"), "utf8");
const sessions = readFileSync(join(root, "src/auth/user-sessions.service.ts"), "utf8");

assert.match(src, /BROWSER_REGISTERS/);
assert.match(src, /pairBrowser/);
assert.match(src, /createBrowserRegister/);
assert.match(src, /clientKind: "browser"/);
assert.match(src, /Nama perangkat = label/);
assert.match(ctrl, /klaim saja/);
assert.match(ctrl, /browser-registers/);
assert.match(ctrl, /pair-browser/);
assert.match(sessions, /revokeAllForDevice/);
assert.match(sessions, /satu sesi aktif per perangkat/);
assert.match(sessions, /exclusiveDevice/);
assert.match(
  readFileSync(join(root, "src/auth/auth.controller.ts"), "utf8"),
  /clientKind === "browser"/,
);

// Klaim: 6 huruf kapital + angka via CSPRNG (bukan Math.random / jam / base64url panjang).
assert.match(src, /generateBrowserClaimCode/);
assert.match(src, /BROWSER_CLAIM_LEN = 6/);
assert.match(src, /ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/);
assert.doesNotMatch(src, /randomBytes\(9\)\.toString\("base64url"\)/);

const {
  generateBrowserClaimCode,
  normalizeBrowserClaimCode,
} = require("../dist/devices/devices.service.js") as {
  generateBrowserClaimCode: (length?: number) => string;
  normalizeBrowserClaimCode: (raw: string) => string;
};
const sample = generateBrowserClaimCode();
assert.equal(sample.length, 6);
assert.match(sample, /^[A-Z0-9]{6}$/);
assert.equal(normalizeBrowserClaimCode(" ab-c12 "), "ABC12");
assert.equal(normalizeBrowserClaimCode("abc12z"), "ABC12Z");
const hash = createHash("sha256").update(sample).digest("hex");
assert.equal(hash.length, 64);

console.log("browser-pair-self-check: ok");
