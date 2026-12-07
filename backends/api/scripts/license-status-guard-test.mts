/**
 * A: the master refuses a `license_status` row that would break a working licence
 * (6 Dec 2026: fallback HWID published next to the key → every write HTTP 402).
 * Jalankan: cd backends/api && pnpm build && node scripts/license-status-guard-test.mts
 */
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ed25519 } from "@noble/curves/ed25519";

const dir = mkdtempSync(join(tmpdir(), "lic-guard-"));
process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(dir, "t.db");
process.env.KIT_LOG_DIR = join(dir, "logs");
process.env.KIT_LOG_STDOUT = "false";

const b64url = (buf: Uint8Array | string) =>
  Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const priv = ed25519.utils.randomPrivateKey();
const pub = b64url(ed25519.getPublicKey(priv));
const otherPriv = ed25519.utils.randomPrivateKey();
process.env.KIT_LICENSE_PUBLIC_KEY_B64URL = pub;

const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { SyncService } = require("../dist/sync/sync.service.js");
const { EntitiesService } = require("../dist/entities/entities.service.js");
const { LicenseEnforcementService } = require("../dist/licensing/license-enforcement.service.js");
const { checkLicenseStatusWrite } = require("../dist/licensing/license-status-guard.js");

const PRODUCT = "offline-app-starter";
const DAY = 86_400;
const NOW = Math.floor(Date.now() / 1000);
const hwidOf = (raw: string) => createHash("sha256").update(`starter-license-hwid:v1:${raw}`).digest("hex");
const HWID_MASTER = hwidOf("DESKTOP:11111111-2222-3333-4444-555555555555");
const HWID_FALLBACK = hwidOf("WEBDEV:STARTER-WEB-DEV-DEVICE-V1");

function makeKey(opts: { hwid?: string; expiresAt?: number; issuedAt?: number; product?: string; key?: Uint8Array } = {}) {
  const payloadSeg = b64url(
    JSON.stringify({
      v: 1,
      product: opts.product ?? PRODUCT,
      hwid: opts.hwid ?? HWID_MASTER,
      issuedAt: opts.issuedAt ?? NOW - 7 * DAY,
      expiresAt: opts.expiresAt ?? 4_102_358_400, // 2099-12-31 (lifetime)
      features: ["pos"],
      edition: "Pro",
    }),
  );
  const sig = ed25519.sign(Buffer.from(`LIC1.${payloadSeg}`, "utf8"), opts.key ?? priv);
  return `LIC1.${payloadSeg}.${b64url(sig)}`;
}

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (ok) passed += 1;
  else {
    failures.push(name);
    console.log(`  FAIL ${name}`, detail === undefined ? "" : JSON.stringify(detail).slice(0, 300));
  }
};

const lifetime = makeKey();
const row = (hwid: string, licenseKey: string | null) => ({ id: "master", hwid, licenseKey, deletedAt: null });

// ── Pure rule ────────────────────────────────────────────────────────────
const pure = (existing: unknown, next: unknown, publicKey: string | null = pub) =>
  checkLicenseStatusWrite({ existing, next, publicKey, nowSec: NOW });
check("valid key + its own HWID is accepted", pure(null, row(HWID_MASTER, lifetime)).ok === true);
const mismatch = pure(row(HWID_MASTER, lifetime), row(HWID_FALLBACK, lifetime));
check("same key with another (fallback) HWID is refused: hwid-mismatch", !mismatch.ok && mismatch.reason === "hwid-mismatch", mismatch);
const forged = pure(null, row(HWID_MASTER, makeKey({ key: otherPriv })));
check("key signed by another private key is refused", !forged.ok && forged.reason === "bad-signature", forged);
const product = pure(null, row(HWID_MASTER, makeKey({ product: "other-app" })));
check("key for another product is refused", !product.ok && product.reason === "product-mismatch", product);
const drop = pure(row(HWID_MASTER, lifetime), row(HWID_MASTER, null));
check("key-less row over a valid licence is refused", !drop.ok && drop.reason === "drop-valid-license", drop);
check("key-less row while unlicensed (trial) is accepted", pure(null, row(HWID_MASTER, null)).ok === true);
const del = pure(row(HWID_MASTER, lifetime), null);
check("deleting a valid licence row is refused", !del.ok && del.reason === "delete-valid-license", del);
const revoked = makeKey({ issuedAt: NOW - DAY, expiresAt: NOW - 30 * DAY });
check("expired but signed key (revocation) is accepted", pure(row(HWID_MASTER, lifetime), row(HWID_MASTER, revoked)).ok === true);
check("no public key (dev) → no guard", pure(row(HWID_MASTER, lifetime), row(HWID_FALLBACK, lifetime), null).ok === true);

// ── Sync push + sidecar access (the incident path) ───────────────────────
const db = await createDataStore();
const license = new LicenseEnforcementService(db);
// Trial long over (shop activated after day 30).
await db.put("_license_enforcement", {
  id: "default", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  version: 1, deletedAt: null, originDeviceId: "server", trialStartedAt: NOW - 60 * DAY,
});
const sync = new SyncService(db, { withStockLock: (fn: () => Promise<void>) => fn() } as never, license);
const master = { id: "master-device", name: "Master", role: "master" } as never;
const owner = { username: "owner", role: "owner" } as never;
let seq = 0;
const push = (operation: "insert" | "update" | "delete", payload: Record<string, unknown>, version: number) =>
  sync.push(master, [{
    changeId: `lic-${++seq}`, entity: "license_status", entityId: "master", operation,
    payload, version, originDeviceId: "master-device", changedAt: new Date().toISOString(),
  }], owner) as Promise<{ acceptedChangeIds: string[]; rejected: { changeId: string; reason: string }[] }>;
const access = async () => {
  license.invalidateAccessCache();
  return (await license.resolveAccess()).mode;
};

let r = await push("insert", { hwid: HWID_MASTER, licenseKey: lifetime, trialStartedAt: NOW - 60 * DAY }, 1);
check("sync: valid row lands", r.acceptedChangeIds.length === 1, r);
check("sync: sidecar is full with the valid row", (await access()) === "full");

r = await push("update", { hwid: HWID_FALLBACK, licenseKey: lifetime, trialStartedAt: NOW - 60 * DAY }, 2);
check("sync: fallback-HWID row is rejected", r.rejected.length === 1 && /HWID/.test(r.rejected[0]!.reason), r);
const stored = (await db.get("license_status", "master")) as Record<string, unknown>;
check("sync: stored row keeps the master HWID", stored.hwid === HWID_MASTER && stored.version === 1, stored.version);
check("sync: sidecar stays full (no HTTP 402 for the shop)", (await access()) === "full");

r = await push("update", { hwid: HWID_MASTER, licenseKey: null }, 3);
check("sync: key-less row over a valid licence is rejected", r.rejected.length === 1, r);
r = await push("delete", { deletedAt: new Date().toISOString() }, 4);
check("sync: deleting the valid row is rejected", r.rejected.length === 1, r);
check("sync: sidecar still full", (await access()) === "full");

// Revocation only by a signed status: an expired key for the same HWID lands and locks writes.
r = await push("update", { hwid: HWID_MASTER, licenseKey: revoked }, 5);
check("sync: signed expired key (revocation) lands", r.acceptedChangeIds.length === 1, r);
check("sync: sidecar becomes read-only after the signed revocation", (await access()) === "readonly");

// ── REST /collections path ───────────────────────────────────────────────
const entities = new EntitiesService(db, {} as never);
await db.put("license_status", { ...row(HWID_MASTER, lifetime), createdAt: "x", updatedAt: "x", version: 9, originDeviceId: "m" });
let status = 0;
try {
  await entities.update("license_status", "master", { hwid: HWID_FALLBACK }, "master-device");
} catch (error) {
  status = (error as { getStatus?: () => number }).getStatus?.() ?? -1;
}
check("rest: PUT with fallback HWID → 422", status === 422, status);
status = 0;
try {
  await entities.remove("license_status", "master", "master-device");
} catch (error) {
  status = (error as { getStatus?: () => number }).getStatus?.() ?? -1;
}
check("rest: DELETE of a valid licence → 422", status === 422, status);
const ok = await entities.update("license_status", "master", { hwid: HWID_MASTER, licenseKey: lifetime, publishedAt: "now" }, "master-device");
check("rest: PUT with matching HWID passes", ok?.version === 10, ok?.version);

// Operator log: readable reason, HWID prefix only, never the LIC1 key.
const log = readFileSync(join(dir, "logs", "kit-api.jsonl"), "utf8");
const rejectedLines = log.split("\n").filter((l) => l.includes("license.publish_rejected"));
check("log: rejection written to kit-api.jsonl", rejectedLines.some((l) => l.includes("hwid-mismatch")), rejectedLines.length);
check("log: no LIC1 key and no full HWID in the log", !log.includes("LIC1.") && !log.includes(HWID_FALLBACK));

rmSync(dir, { recursive: true, force: true });
if (failures.length) {
  console.log(`license-status-guard-test: ${failures.length} gagal`);
  process.exit(1);
}
console.log(`license-status-guard-test: ${passed} lulus`);
process.exit(0);
