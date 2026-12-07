import { UnprocessableEntityException } from "@nestjs/common";
import { logEvent } from "../system/logger";
import { verifyLic1 } from "./lic1-verify";
import { configuredPublicKey, LICENSE_GRACE_DAYS, PRODUCT_ID } from "./license-enforcement.service";

/**
 * Guard for writes to `license_status` (the master's published licence row that the sidecar and
 * every slave trust). A row that would turn a working licence into "trial expired" is refused and
 * the last good row stays — 6 Dec 2026 the master published a fallback HWID next to its key and
 * every write in the shop got HTTP 402 for a day.
 *
 * Accepted: a key genuinely signed for this product and for the row's own HWID (an expired signed
 * key is a signed status and is accepted too), or a key-less row while no valid licence is stored.
 * Refused: broken / foreign-HWID / wrongly signed keys, dropping the key of a valid licence, and
 * deleting a valid licence row. Without a configured public key (dev) everything passes.
 */
export type LicenseStatusWriteReason =
  | "hwid-missing"
  | "malformed"
  | "bad-signature"
  | "bad-config"
  | "unsupported-version"
  | "product-mismatch"
  | "hwid-mismatch"
  | "drop-valid-license"
  | "delete-valid-license";

export type LicenseStatusWriteCheck =
  | { ok: true }
  | { ok: false; reason: LicenseStatusWriteReason; message: string };

const MESSAGES: Record<LicenseStatusWriteReason, string> = {
  "hwid-missing": "HWID master kosong",
  malformed: "format kunci LIC1 rusak",
  "bad-signature": "tanda tangan kunci LIC1 tidak sah",
  "bad-config": "public key lisensi di server tidak valid",
  "unsupported-version": "versi kunci LIC1 tidak didukung",
  "product-mismatch": "kunci LIC1 untuk produk lain",
  "hwid-mismatch": "kunci LIC1 bukan untuk HWID yang dikirim (HWID master berubah?)",
  "drop-valid-license": "baris baru tanpa kunci akan menghapus lisensi yang masih berlaku",
  "delete-valid-license": "menghapus baris lisensi yang masih berlaku tidak diizinkan (pencabutan harus lewat kunci bertanda tangan)",
};

export function licenseStatusRejectMessage(reason: LicenseStatusWriteReason): string {
  return `Status lisensi ditolak: ${MESSAGES[reason]}. Status lisensi lama tetap dipakai.`;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isLive(row: Record<string, unknown> | null | undefined): row is Record<string, unknown> {
  return !!row && (row.deletedAt === null || row.deletedAt === undefined);
}

export function checkLicenseStatusWrite(input: {
  existing: Record<string, unknown> | null;
  /** Row as it would be stored; null (or a row with deletedAt) = delete. */
  next: Record<string, unknown> | null;
  publicKey: string | null;
  nowSec?: number;
}): LicenseStatusWriteCheck {
  const { publicKey } = input;
  if (!publicKey) return { ok: true };
  const opts = (hwid: string) => ({
    publicKeyB64Url: publicKey,
    hwid,
    product: PRODUCT_ID,
    nowSec: input.nowSec,
    graceSec: LICENSE_GRACE_DAYS * 86_400,
  });
  const refuse = (reason: LicenseStatusWriteReason): LicenseStatusWriteCheck => ({
    ok: false,
    reason,
    message: licenseStatusRejectMessage(reason),
  });
  const existing = isLive(input.existing) ? input.existing : null;
  const existingKey = text(existing?.licenseKey);
  const existingHwid = text(existing?.hwid);
  const existingValid =
    !!existingKey && !!existingHwid && verifyLic1(existingKey, opts(existingHwid)).valid;

  if (!isLive(input.next)) return existingValid ? refuse("delete-valid-license") : { ok: true };

  const key = text(input.next.licenseKey);
  const hwid = text(input.next.hwid);
  if (!key) return existingValid ? refuse("drop-valid-license") : { ok: true };
  if (!hwid) return refuse("hwid-missing");
  const result = verifyLic1(key, opts(hwid));
  if (result.valid || result.reason === "expired") return { ok: true };
  return refuse(result.reason as LicenseStatusWriteReason);
}

const LOG_WINDOW_MS = 10 * 60_000;
const lastLogged = new Map<string, number>();

/** Check + operator log (`license.publish_rejected`, rate-limited). Returns the refusal or null. */
export function licenseStatusWriteRejection(
  existing: Record<string, unknown> | null,
  next: Record<string, unknown> | null,
  deviceId: string | undefined,
  via: "collections" | "sync",
): LicenseStatusWriteCheck & { ok: false } | null {
  const check = checkLicenseStatusWrite({ existing, next, publicKey: configuredPublicKey() });
  if (check.ok) return null;
  const hwid = text(next?.hwid);
  const mark = `${check.reason}|${hwid}|${deviceId ?? ""}`;
  const now = Date.now();
  if ((lastLogged.get(mark) ?? 0) + LOG_WINDOW_MS <= now) {
    lastLogged.set(mark, now);
    // HWID prefix only (not a secret, shown to users); never the LIC1 key.
    logEvent("warn", "license.publish_rejected", {
      deviceId: deviceId ?? null,
      via,
      reason: check.reason,
      hwid: hwid ? `${hwid.slice(0, 8)}…` : null,
      storedHwid: text(existing?.hwid) ? `${text(existing?.hwid).slice(0, 8)}…` : null,
      detail: check.message,
    });
  }
  return check;
}

/** REST path: throw 422 with the operator message when the write is refused. */
export function assertLicenseStatusWrite(
  existing: Record<string, unknown> | null,
  next: Record<string, unknown> | null,
  deviceId: string | undefined,
): void {
  const rejection = licenseStatusWriteRejection(existing, next, deviceId, "collections");
  if (rejection) throw new UnprocessableEntityException(rejection.message);
}
