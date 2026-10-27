import { ForbiddenException } from "@nestjs/common";
import type { AuthedDevice } from "../devices/device-auth.guard";

/**
 * ACL per koleksi untuk REST generik `/collections` dan `/sync` (B06/B11/B20).
 * - Koleksi berawalan "_" adalah internal server (metadata perangkat, register).
 * - Koleksi keamanan/konfigurasi hanya ditulis dari PC master.
 * - Koleksi POS hanya ditulis lewat `/pos/*` (aturan bisnis ditegakkan di sana).
 * - Hash/salt/PIN tidak pernah keluar ke slave.
 */

export const SECRET_KEYS = new Set([
  "salt",
  "hash",
  "pinSalt",
  "pinHash",
  "password",
  "passwordHash",
  "pin",
]);

const SECRET_COLLECTIONS = new Set(["auth_accounts", "pos_users", "users"]);

const MASTER_WRITE_ONLY = new Set([
  "auth_accounts",
  "pos_users",
  "users",
  "roles",
  "pos_security_policy",
  "company_profile",
  "pos_server_settings",
  "license_status",
]);

const POS_MANAGED = new Set(["pos_sales", "pos_shifts", "pos_approvals", "pos_exceptions", "pos_cash_movements"]);

export function isReservedCollection(name: string): boolean {
  return name.startsWith("_");
}

export function collectionHasSecrets(name: string): boolean {
  return SECRET_COLLECTIONS.has(name);
}

export function stripSecretFields<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = { ...row };
  for (const key of SECRET_KEYS) delete out[key];
  return out as T;
}

export function assertCollectionReadable(name: string): void {
  if (isReservedCollection(name)) {
    throw new ForbiddenException(`Koleksi ${name} internal server`);
  }
}

export function assertCollectionWritable(name: string, device: AuthedDevice): void {
  if (isReservedCollection(name)) {
    throw new ForbiddenException(`Koleksi ${name} internal server`);
  }
  if (POS_MANAGED.has(name)) {
    throw new ForbiddenException(`Koleksi ${name} hanya bisa diubah lewat endpoint /pos`);
  }
  if (MASTER_WRITE_ONLY.has(name) && device.role !== "master") {
    throw new ForbiddenException(`Koleksi ${name} hanya bisa diubah dari PC master`);
  }
}

/** Secrets hanya untuk PC master (pemilik data akun); slave tidak pernah menerima hash. */
export function mayReadSecrets(device: AuthedDevice, requested: boolean): boolean {
  return requested && device.role === "master";
}
