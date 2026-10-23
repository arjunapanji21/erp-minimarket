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

function stripBase(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!BASE_KEYS.includes(key)) out[key] = value;
  }
  return out;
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
    const entity = {
      ...stripBase(input),
      id: randomUUID(),
      createdAt: now,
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
    query: { search?: string; includeDeleted?: boolean; limit?: number; offset?: number },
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
    return rows;
  }

  async getById(collection: string, id: string): Promise<Entity | null> {
    return (await this.db.get(collection, id)) as Entity | null;
  }

  async update(collection: string, id: string, input: Record<string, unknown>): Promise<Entity | null> {
    const existing = await this.getById(collection, id);
    if (!existing || existing.deletedAt !== null) return null;
    const next: Entity = {
      ...existing,
      ...stripBase(input),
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
    const existing = await this.getById(collection, id);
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
