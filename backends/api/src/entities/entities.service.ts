import { ConflictException, Inject, Injectable } from "@nestjs/common";
import { collectionHasSecrets, stripSecretFields } from "../access/collection-policy";
import { randomUUID } from "node:crypto";
import { DATA_STORE, putAndLog, type DataStore } from "../database";
import { withPriceHistory } from "../pos/pos-rules";
import { PosService } from "../pos/pos.service";
import { STOCK_MOVEMENTS } from "../inventory/stock-ledger";

/** R10: entitas + log sinkron dalam satu transaksi SQLite (tahan mati listrik). */
async function saveWithChange(
  db: DataStore,
  collection: string,
  entity: Entity,
  operation: "insert" | "update" | "delete",
): Promise<void> {
  await putAndLog(db, collection, entity, {
    changeId: `srv-${randomUUID()}`,
    collection,
    entityId: entity.id,
    operation,
    payload: entity,
    version: entity.version,
    originDeviceId: entity.originDeviceId,
    changedAt: entity.updatedAt,
  });
}

type Entity = Record<string, unknown> & {
  id: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  deletedAt: string | null;
  originDeviceId: string;
};

const BASE_KEYS = ["id", "createdAt", "updatedAt", "version", "deletedAt", "originDeviceId"];

function stripBase(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!BASE_KEYS.includes(key)) out[key] = value;
  }
  return out;
}

@Injectable()
export class EntitiesService {
  constructor(
    @Inject(DATA_STORE) private readonly db: DataStore,
    private readonly pos: PosService,
  ) {}

  /** originDeviceId = perangkat terautentikasi (bukan klaim klien). */
  private deviceOf(input: Record<string, unknown>, deviceId?: string): string {
    if (deviceId && deviceId !== "anonymous") return deviceId;
    return typeof input.originDeviceId === "string" && input.originDeviceId
      ? input.originDeviceId
      : "server";
  }

  async create(
    collection: string,
    input: Record<string, unknown>,
    deviceId?: string,
  ): Promise<Entity> {
    const now = new Date().toISOString();
    // Terima id klien (LAN offline-first / sync) bila valid; else UUID server.
    const clientId =
      typeof input.id === "string" && input.id.trim() ? input.id.trim() : null;
    const entity = {
      ...stripBase(input),
      id: clientId ?? randomUUID(),
      createdAt:
        typeof input.createdAt === "string" && input.createdAt
          ? input.createdAt
          : now,
      updatedAt: now,
      version: 1,
      deletedAt: null,
      originDeviceId: this.deviceOf(input, deviceId),
    } as Entity;
    // Mutasi stok hanya diterapkan saat baris BARU tiba (bukan saat klien
    // mengirim ulang baris lama yang sudah ada di master).
    const isNewRow = !(await this.db.get(collection, entity.id));
    const isNewMovement = collection === STOCK_MOVEMENTS && isNewRow;
    await saveWithChange(this.db, collection, entity, "insert");
    if (isNewMovement) await this.pos.applyStockMovement(entity, entity.originDeviceId);
    if (collection === "inventory" && isNewRow) await this.pos.recordOpeningBalance(entity, entity.originDeviceId);
    return entity;
  }

  /**
   * Daftar berhalaman + filter di SQL (B31). Tanpa `limit` tetap mengembalikan
   * semua baris (kompatibel dengan hydrate katalog), tetapi tanpa scan JS.
   */
  async list(
    collection: string,
    query: {
      search?: string;
      includeDeleted?: boolean;
      limit?: number;
      offset?: number;
      order?: "asc" | "desc";
      includeSecrets?: boolean;
    },
  ): Promise<Entity[]> {
    let rows = (await this.db.find(collection, {}, {
      includeDeleted: query.includeDeleted,
      search: query.search?.trim() || undefined,
      limit: typeof query.limit === "number" && Number.isFinite(query.limit) ? Math.min(query.limit, 5000) : undefined,
      offset: query.offset,
      order: query.order,
    })) as Entity[];
    if (collectionHasSecrets(collection) && !query.includeSecrets) {
      rows = rows.map((row) => stripSecretFields(row));
    }
    return rows;
  }

  async count(collection: string, query: { search?: string; includeDeleted?: boolean }): Promise<number> {
    return this.db.count(collection, {}, {
      includeDeleted: query.includeDeleted,
      search: query.search?.trim() || undefined,
    });
  }

  async getById(
    collection: string,
    id: string,
    opts?: { includeSecrets?: boolean },
  ): Promise<Entity | null> {
    const row = (await this.db.get(collection, id)) as Entity | null;
    if (!row) return null;
    if (collectionHasSecrets(collection) && !opts?.includeSecrets) {
      return stripSecretFields(row);
    }
    return row;
  }

  async update(
    collection: string,
    id: string,
    input: Record<string, unknown>,
    deviceId?: string,
  ): Promise<Entity | null> {
    const existing = await this.getById(collection, id, { includeSecrets: true });
    if (!existing) return null;
    const undelete = existing.deletedAt !== null && input.deletedAt === null;
    if (existing.deletedAt !== null && !undelete) return null;
    // Optimistic concurrency (B06): klien yang menyertakan versi basi ditolak.
    if (typeof input.version === "number" && input.version < existing.version) {
      throw new ConflictException(
        `Versi basi untuk ${collection}/${id} (klien v${input.version}, server v${existing.version}) — muat ulang data`,
      );
    }
    const stripped = stripBase(input);
    // Stok Item Master hanya diubah lewat POS adjust — tolak overwrite dari sync UI.
    if (collection === "inventory" && "quantity" in stripped) {
      delete stripped.quantity;
    }
    delete stripped.priceHistory;
    let next: Entity = {
      ...existing,
      ...stripped,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
      version: existing.version + 1,
      deletedAt: undelete ? null : existing.deletedAt,
      originDeviceId: this.deviceOf(input, deviceId),
    };
    if (collection === "inventory") next = withPriceHistory(existing, next, next.updatedAt) as Entity;
    await saveWithChange(this.db, collection, next, "update");
    return next;
  }

  async remove(collection: string, id: string, deviceId?: string): Promise<Entity | null> {
    const existing = await this.getById(collection, id, { includeSecrets: true });
    if (!existing || existing.deletedAt !== null) return null;
    const next: Entity = {
      ...existing,
      updatedAt: new Date().toISOString(),
      version: existing.version + 1,
      deletedAt: new Date().toISOString(),
      originDeviceId: this.deviceOf({}, deviceId),
    };
    await saveWithChange(this.db, collection, next, "delete");
    return next;
  }
}
