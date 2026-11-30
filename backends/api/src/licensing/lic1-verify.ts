/**
 * Verifikasi LIC1 Ed25519 (subset mirror @starter/license-core) untuk sidecar Nest.
 * Public key saja — tanpa dependency workspace ESM.
 */
import { ed25519 } from "@noble/curves/ed25519";
import { timingSafeEqual } from "node:crypto";

export type Lic1Payload = {
  v: number;
  product: string;
  hwid: string;
  issuedAt: number;
  expiresAt: number;
  features: string[];
  edition?: string;
  licensee?: string;
};

export type Lic1Result =
  | { valid: true; payload: Lic1Payload; inGrace: boolean }
  | { valid: false; reason: string };

function b64urlDecode(s: string): Buffer {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64");
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** Verifikasi signature dulu, lalu product/hwid/expiry. */
export function verifyLic1(
  key: string,
  opts: { publicKeyB64Url: string; hwid: string; product: string; nowSec?: number; graceSec?: number },
): Lic1Result {
  try {
    const trimmed = String(key ?? "").trim();
    if (!trimmed || trimmed.length > 4096) return { valid: false, reason: "malformed" };
    const parts = trimmed.split(".");
    if (parts.length !== 3 || parts[0] !== "LIC1") return { valid: false, reason: "malformed" };
    const payloadSeg = parts[1]!;
    const sigSeg = parts[2]!;
    let payload: Lic1Payload;
    let signature: Uint8Array;
    try {
      const raw = JSON.parse(b64urlDecode(payloadSeg).toString("utf8")) as Record<string, unknown>;
      if (typeof raw.v !== "number" || typeof raw.product !== "string" || typeof raw.hwid !== "string") {
        return { valid: false, reason: "malformed" };
      }
      if (typeof raw.issuedAt !== "number" || typeof raw.expiresAt !== "number") {
        return { valid: false, reason: "malformed" };
      }
      const features = raw.features === undefined ? [] : raw.features;
      if (!Array.isArray(features) || features.some((f) => typeof f !== "string")) {
        return { valid: false, reason: "malformed" };
      }
      payload = {
        v: raw.v,
        product: raw.product,
        hwid: raw.hwid,
        issuedAt: raw.issuedAt,
        expiresAt: raw.expiresAt,
        features: features as string[],
        ...(typeof raw.edition === "string" ? { edition: raw.edition } : {}),
        ...(typeof raw.licensee === "string" ? { licensee: raw.licensee } : {}),
      };
      signature = new Uint8Array(b64urlDecode(sigSeg));
    } catch {
      return { valid: false, reason: "malformed" };
    }
    if (signature.length !== 64) return { valid: false, reason: "malformed" };

    const pub = new Uint8Array(b64urlDecode(opts.publicKeyB64Url.trim()));
    if (pub.length !== 32) return { valid: false, reason: "bad-config" };
    const message = Buffer.from(`LIC1.${payloadSeg}`, "utf8");
    let ok = false;
    try {
      ok = ed25519.verify(signature, message, pub);
    } catch {
      ok = false;
    }
    if (!ok) return { valid: false, reason: "bad-signature" };
    if (payload.v !== 1) return { valid: false, reason: "unsupported-version" };
    if (payload.product !== opts.product) return { valid: false, reason: "product-mismatch" };
    const want = opts.hwid.trim().toLowerCase();
    const got = payload.hwid.trim().toLowerCase();
    if (want.length !== got.length || !timingSafeEqualStr(want, got)) {
      return { valid: false, reason: "hwid-mismatch" };
    }
    const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
    if (payload.expiresAt < now) {
      // Masa tenggang: dihitung dari expiresAt (tidak bergeser saat bayar terlambat).
      const graceSec = Math.max(0, opts.graceSec ?? 0);
      if (now <= payload.expiresAt + graceSec) return { valid: true, payload, inGrace: true };
      return { valid: false, reason: "expired" };
    }
    return { valid: true, payload, inGrace: false };
  } catch {
    return { valid: false, reason: "malformed" };
  }
}
