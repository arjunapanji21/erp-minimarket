import { Inject, Injectable } from "@nestjs/common";
import { DATA_STORE, type DataStore } from "../database";

type SyncChange = {
  changeId: string;
  entity: string;
  entityId: string;
  operation: "insert" | "update" | "delete";
  payload: Record<string, unknown>;
  version: number;
  originDeviceId: string;
  changedAt: string;
};

@Injectable()
export class SyncService {
  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {}

  async push(deviceId: string, changes: SyncChange[]) {
    const accepted: string[] = [];
    const rejected: { changeId: string; reason: string }[] = [];

    for (const change of changes) {
      // Idempoten: perubahan yang sama tidak diterapkan dua kali.
      if (await this.db.changeExists(change.changeId)) {
        accepted.push(change.changeId);
        continue;
      }
      const existing = (await this.db.get(change.entity, change.entityId)) as
        | (Record<string, unknown> & { version: number })
        | null;
      if (existing && Number(existing.version) >= Number(change.version)) {
        rejected.push({ changeId: change.changeId, reason: "stale-version" });
        continue;
      }
      const payload = { ...change.payload, id: change.entityId };
      await this.db.put(change.entity, payload);
      await this.db.appendChange({
        changeId: change.changeId,
        collection: change.entity,
        entityId: change.entityId,
        operation: change.operation,
        payload,
        version: Number(change.version),
        originDeviceId: change.originDeviceId || deviceId,
        changedAt: change.changedAt || new Date().toISOString(),
      });
      accepted.push(change.changeId);
    }

    const { nextCursor } = await this.db.changesSince(0);
    return { acceptedChangeIds: accepted, rejected, cursor: String(nextCursor) };
  }

  async pull(deviceId: string, sinceCursor?: string) {
    const cursor = Number(sinceCursor ?? 0) || 0;
    const { rows, nextCursor } = await this.db.changesSince(cursor, deviceId);
    return {
      changes: rows.map((row) => ({
        changeId: row.change_id,
        entity: row.collection,
        entityId: row.entity_id,
        operation: row.operation,
        payload: JSON.parse(row.payload),
        version: row.version,
        originDeviceId: row.origin_device_id,
        changedAt: row.changed_at,
      })),
      nextCursor: String(nextCursor),
      hasMore: false,
    };
  }
}
