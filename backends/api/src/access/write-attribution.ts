/**
 * Who recorded a stock / purchasing row: stamped by the master from the authenticated device and
 * user session when the row first arrives (never taken from the client, never overwritten later).
 * A stock adjustment from a cashier PC therefore always shows the login and the PC that made it.
 */
import type { AuthedDevice } from "../devices/device-auth.guard";
import type { AuthedUser } from "../auth/user-sessions.service";

const ATTRIBUTED = new Set(["stock_movements", "inventory", "goods_receipts", "purchase_orders"]);

export type RecordedBy = {
  deviceId: string;
  deviceName: string;
  deviceRole: string;
  registerCode: string | null;
  accountId: string | null;
  role: string | null;
  at: string;
};

export function recordedByOf(device: AuthedDevice, user: AuthedUser | null | undefined): RecordedBy {
  return {
    deviceId: device.id,
    deviceName: device.name,
    deviceRole: device.role,
    registerCode: device.registerCode ?? null,
    accountId: user?.accountId ?? null,
    role: user?.role ?? null,
    at: new Date().toISOString(),
  };
}

/**
 * Body to store: a client-sent `recordedBy` is dropped; a NEW row of an attributed collection gets
 * the master's stamp. Updates keep the stamp the row already has.
 */
export function withRecordedBy<T extends Record<string, unknown> | undefined>(
  collection: string,
  body: T,
  isNew: boolean,
  device: AuthedDevice,
  user: AuthedUser | null | undefined,
): T {
  if (!body || typeof body !== "object" || !ATTRIBUTED.has(collection)) return body;
  const { recordedBy: _ignored, ...rest } = body as Record<string, unknown>;
  return (isNew ? { ...rest, recordedBy: recordedByOf(device, user) } : rest) as T;
}
