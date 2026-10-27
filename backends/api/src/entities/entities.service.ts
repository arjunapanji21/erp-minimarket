import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { DATA_STORE, type DataStore } from "../database";

async function logChange(
  db: DataStore,
  collection: string,
  entity: Entity,
  operation: "insert" | "update" | "delete",
): Promise<void> {
  await db.appendChange({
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

/** Jangan expose hash/salt ke GET generik kecuali includeSecrets (B11). */
const SECRET_KEYS = new Set([
  "salt",
  "hash",
  "pinSalt",
  "pinHash",
  "password",
  "passwordHash",
  "pin",
]);

function stripBase(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!BASE_KEYS.includes(key)) out[key] = value;
  }
  return out;
}

function stripSecrets(row: Entity): Entity {
  const out: Record<string, unknown> = { ...row };
  for (const key of SECRET_KEYS) {
    if (key in out) delete out[key];
  }
  return out as Entity;
}

function collectionNeedsSecretStrip(collection: string): boolean {
  return (
    collection === "auth_accounts" ||
    collection === "pos_users" ||
    collection === "users"
  );
}

@Injectable()
export class EntitiesService {
  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {}

  private deviceOf(input: Record<string, unknown>): string {
    return typeof input.originDeviceId === "string" && input.originDeviceId
      ? input.originDeviceId
      : "server";
  }

  async create(collection: string, input: Record<string, unknown>): Promise<Entity> {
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
      originDeviceId: this.deviceOf(input),
    } as Entity;
    await this.db.put(collection, entity);
    await logChange(this.db, collection, entity, "insert");
    return entity;
  }

  async list(
    collection: string,
    query: {
      search?: string;
      includeDeleted?: boolean;
      limit?: number;
      offset?: number;
      includeSecrets?: boolean;
    },
  ): Promise<Entity[]> {
    let rows = (await this.db.all(collection)) as Entity[];
    if (!query.includeDeleted) rows = rows.filter((row) => row.deletedAt === null);
    if (query.search) {
      const q = query.search.toLowerCase();
      rows = rows.filter((row) =>
        Object.values(row).some(
          (value) => typeof value === "string" && value.toLowerCase().includes(q),
        ),
      );
    }
    if (query.offset) rows = rows.slice(query.offset);
    if (typeof query.limit === "number") rows = rows.slice(0, query.limit);
    if (collectionNeedsSecretStrip(collection) && !query.includeSecrets) {
      rows = rows.map(stripSecrets);
    }
    return rows;
  }

  async getById(
    collection: string,
    id: string,
    opts?: { includeSecrets?: boolean },
  ): Promise<Entity | null> {
    const row = (await this.db.get(collection, id)) as Entity | null;
    if (!row) return null;
    if (collectionNeedsSecretStrip(collection) && !opts?.includeSecrets) {
      return stripSecrets(row);
    }
    return row;
  }

  async update(collection: string, id: string, input: Record<string, unknown>): Promise<Entity | null> {
    const existing = await this.getById(collection, id, { includeSecrets: true });
    if (!existing || existing.deletedAt !== null) return null;
    const stripped = stripBase(input);
    // Stok Item Master hanya diubah lewat POS adjust — tolak overwrite dari sync UI.
    if (collection === "inventory" && "quantity" in stripped) {
      delete stripped.quantity;
    }
    const next: Entity = {
      ...existing,
      ...stripped,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
      version: existing.version + 1,
      deletedAt: existing.deletedAt,
      originDeviceId: this.deviceOf(input),
    };
    await this.db.put(collection, next);
    await logChange(this.db, collection, next, "update");
    return next;
  }

  async remove(collection: string, id: string): Promise<Entity | null> {
    const existing = await this.getById(collection, id, { includeSecrets: true });
    if (!existing || existing.deletedAt !== null) return null;
    const next: Entity = {
      ...existing,
      updatedAt: new Date().toISOString(),
      version: existing.version + 1,
      deletedAt: new Date().toISOString(),
    };
    await this.db.put(collection, next);
    await logChange(this.db, collection, next, "delete");
    return next;
  }
}
