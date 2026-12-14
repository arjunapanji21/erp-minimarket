/**
 * "Sinkronkan sekarang" on the master → every cashier PC syncs too.
 *
 * The master records one sync request (id + time) in an internal collection. Cashier PCs already
 * poll GET /sync/cursor (live refresh, every ~30 s on the POS screen); the cursor response carries
 * the latest request, and a PC that sees an id it has not handled yet runs its own outbox flush +
 * pull. A PC that is offline picks it up on its next contact. No new channel, no push to slaves.
 */
import { randomUUID } from "node:crypto";
import type { DataStore } from "../database";

/** Internal (reserved `_` prefix): never readable or writable through /entities or /sync. */
export const SYNC_REQUESTS = "_sync_requests";
const LATEST_ID = "latest";

export type SyncRequest = { id: string; at: string };

export async function latestSyncRequest(db: DataStore): Promise<SyncRequest | null> {
  const row = await db.get(SYNC_REQUESTS, LATEST_ID);
  if (!row || typeof row.requestId !== "string" || typeof row.requestedAt !== "string") return null;
  return { id: row.requestId, at: row.requestedAt };
}

export async function recordSyncRequest(
  db: DataStore,
  by: { deviceId: string; accountId?: string | null },
): Promise<SyncRequest> {
  const prev = await db.get(SYNC_REQUESTS, LATEST_ID);
  const at = new Date().toISOString();
  const request: SyncRequest = { id: randomUUID(), at };
  await db.put(SYNC_REQUESTS, {
    id: LATEST_ID,
    requestId: request.id,
    requestedAt: at,
    requestedByDeviceId: by.deviceId,
    requestedByAccountId: by.accountId ?? null,
    createdAt: (prev?.createdAt as string | undefined) ?? at,
    updatedAt: at,
    version: Number(prev?.version ?? 0) + 1,
    deletedAt: null,
  });
  return request;
}
