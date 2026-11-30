/**
 * Uji masa tenggang LIC1 (soft 14 hari setelah expiresAt).
 * Jalankan: cd backends/api && node scripts/license-grace-test.mts
 */
import assert from "node:assert/strict";
import { ed25519 } from "@noble/curves/ed25519";
import { verifyLic1 } from "../dist/licensing/lic1-verify.js";

const b64url = (buf: Uint8Array | string) =>
  Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const priv = ed25519.utils.randomPrivateKey();
const pub = b64url(ed25519.getPublicKey(priv));
const HWID = "abc123hwid";
const PRODUCT = "offline-app-starter";
const DAY = 86_400;
const GRACE = 14 * DAY;
const EXPIRES = 1_800_000_000;

function makeKey(expiresAt: number, hwid = HWID): string {
  const payloadSeg = b64url(
    JSON.stringify({ v: 1, product: PRODUCT, hwid, issuedAt: EXPIRES - 365 * DAY, expiresAt, features: [] }),
  );
  const sig = ed25519.sign(Buffer.from(`LIC1.${payloadSeg}`, "utf8"), priv);
  return `LIC1.${payloadSeg}.${b64url(sig)}`;
}

const opts = (nowSec: number, graceSec = GRACE, hwid = HWID) => ({
  publicKeyB64Url: pub,
  hwid,
  product: PRODUCT,
  nowSec,
  graceSec,
});

let n = 0;
const ok = (cond: boolean, label: string) => {
  assert.equal(cond, true, label);
  n += 1;
};

const key = makeKey(EXPIRES);

// 1. Belum kedaluwarsa: valid, bukan tenggang.
const before = verifyLic1(key, opts(EXPIRES - 1));
ok(before.valid && before.inGrace === false, "active license is valid without grace");

// 2. Lewat expiresAt, masih dalam 14 hari: valid dalam tenggang.
const inGrace = verifyLic1(key, opts(EXPIRES + 5 * DAY));
ok(inGrace.valid && inGrace.inGrace === true, "5 days after expiry is inside grace");

// 3. Tepat di batas tenggang: masih valid.
const edge = verifyLic1(key, opts(EXPIRES + GRACE));
ok(edge.valid && edge.inGrace === true, "exactly at grace boundary is still inside grace");

// 4. Lewat 14 hari: expired.
const after = verifyLic1(key, opts(EXPIRES + GRACE + 1));
ok(!after.valid && after.reason === "expired", "after 14 days the license is expired");

// 5. Tanpa graceSec (perilaku lama): expired langsung.
const noGrace = verifyLic1(key, opts(EXPIRES + 1, 0));
ok(!noGrace.valid && noGrace.reason === "expired", "without grace the license expires at expiresAt");

// 6. Tenggang tidak melewati HWID: HWID salah tetap ditolak walau masih dalam tenggang.
const wrongHwid = verifyLic1(key, opts(EXPIRES + 2 * DAY, GRACE, "other-hwid"));
ok(!wrongHwid.valid && wrongHwid.reason === "hwid-mismatch", "grace does not bypass HWID check");

// 7. Tenggang tidak melewati tanda tangan: payload diubah tetap ditolak.
const [v, seg, sig] = key.split(".");
const tamperedSeg = b64url(JSON.stringify({ v: 1, product: PRODUCT, hwid: HWID, issuedAt: 0, expiresAt: EXPIRES + 99 * DAY, features: [] }));
const tampered = verifyLic1(`${v}.${tamperedSeg}.${sig}`, opts(EXPIRES + 2 * DAY));
ok(!tampered.valid && tampered.reason === "bad-signature", "grace does not bypass signature check");
ok(seg !== tamperedSeg, "tamper fixture differs from original");

// 8. Bayar terlambat: kunci baru dengan expiresAt baru langsung valid penuh.
const renewed = makeKey(EXPIRES + 365 * DAY);
const renewedRes = verifyLic1(renewed, opts(EXPIRES + 5 * DAY));
ok(renewedRes.valid && renewedRes.inGrace === false, "renewed license is fully valid, not in grace");

console.log(`license-grace-test: ${n} checks passed`);
