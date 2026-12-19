import { BadRequestException, ConflictException, Inject, Injectable } from "@nestjs/common";
import {
  assertMasterSensitiveWrite,
  collectionHasSecrets,
  stripSecretFields,
  type WriteOperation,
} from "../access/collection-policy";
import type { AuthedDevice } from "../devices/device-auth.guard";
import type { AuthedUser } from "../auth/user-sessions.service";
import { randomUUID } from "node:crypto";
import { DATA_STORE, putAndLog, type DataStore } from "../database";
import { withPriceHistory } from "../pos/pos-rules";
import { PosService } from "../pos/pos.service";
import { STOCK_MOVEMENTS } from "../inventory/stock-ledger";
import { GOODS_RECEIPTS, validateGrDiscountRow } from "../inventory/gr-discount";
import { clientEpochIsStale, MASTER_BEHIND_MESSAGE, masterIsBehind, STALE_EPOCH_MESSAGE } from "../system/db-epoch";
import { LICENSE_STATUS } from "../licensing/license-enforcement.service";
import { assertLicenseStatusWrite } from "../licensing/license-status-guard";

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

/**
 * Kolom tanggal yang boleh dipakai untuk filter `from`/`to` pada GET /collections/:name.
 * Daftar putih (bukan sekadar regex) — nama lain ditolak 400 sebelum menyentuh SQL.
 */
export const COLLECTION_DATE_FIELDS: ReadonlySet<string> = new Set([
  "date",
  "issueDate",
  "dueDate",
  "payDate",
  "runDate",
  "startDate",
  "endDate",
  "createdAt",
  "updatedAt",
  "completedAt",
  "joinedAt",
  "hiredAt",
  "acquisitionDate",
  "businessDate",
]);

export function resolveDateField(query: { from?: string; to?: string; dateField?: string }): string | undefined {
  const requested = query.dateField?.trim();
  if (requested) {
    if (!COLLECTION_DATE_FIELDS.has(requested)) {
      throw new BadRequestException(`dateField tidak diizinkan: ${requested.slice(0, 40)}`);
    }
    return requested;
  }
  return query.from || query.to ? "date" : undefined;
}

@Injectable()
export class EntitiesService {
  constructor(
    @Inject(DATA_STORE) private readonly db: DataStore,
    private readonly pos: PosService,
  ) {}

  /** Tolak tulis cache yang epoch-nya lebih tua dari pemulihan terakhir. */
  async assertClientEpoch(header: string | string[] | undefined): Promise<void> {
    const master = this.db.dbEpoch ? await this.db.dbEpoch() : 0;
    if (masterIsBehind(master, header)) throw new ConflictException(MASTER_BEHIND_MESSAGE);
    const grace = this.db.epochGrace ? await this.db.epochGrace() : null;
    if (clientEpochIsStale(master, header, grace)) throw new ConflictException(STALE_EPOCH_MESSAGE);
  }

  /** P1 #15: koleksi sensitif di PC master butuh sesi manager (bootstrap akun pertama OK). */
  async assertSensitiveWrite(
    name: string,
    device: AuthedDevice,
    user: AuthedUser | null | undefined,
    operation: WriteOperation,
  ): Promise<void> {
    await assertMasterSensitiveWrite(name, device, user, operation, () =>
      this.db.count("auth_accounts"),
    );
  }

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
    // #182: a create for an id that already exists (outbox retry, stale client) must not
    // reset the live row to version 1 or overwrite stock/price history.
    const prior = clientId ? ((await this.db.get(collection, clientId)) as Entity | null) : null;
    if (prior && prior.deletedAt === null) {
      if (collection === STOCK_MOVEMENTS) {
        // Idempotent replay: re-run the (ledger-guarded) apply so a half-finished earlier attempt completes (#23).
        await this.pos.applyStockMovement(prior, prior.originDeviceId);
        return prior;
      }
      const { version: _ignored, ...rest } = input;
      const incoming = stripBase(rest);
      // Identical payload = pure retry: no new version / sync_log entry.
      if (Object.entries(incoming).every(([key, value]) => JSON.stringify(prior[key]) === JSON.stringify(value))) return prior;
      const updated = await this.update(collection, clientId as string, rest, deviceId);
      if (updated) return updated;
    }
    if (collection === GOODS_RECEIPTS) assertValidGrDiscounts(input);
    const entity = {
      ...stripBase(input),
      id: clientId ?? randomUUID(),
      createdAt:
        typeof input.createdAt === "string" && input.createdAt
          ? input.createdAt
          : now,
      updatedAt: now,
      // Re-creating a soft-deleted id continues its version line so other devices accept it.
      version: prior ? prior.version + 1 : 1,
      deletedAt: null,
      originDeviceId: this.deviceOf(input, deviceId),
    } as Entity;
    if (collection === LICENSE_STATUS) assertLicenseStatusWrite(prior, entity, deviceId);
    // Mutasi stok: apply idempoten lewat _stock_ledger. Selalu coba apply untuk
    // stock_movements agar retry setelah put sukses / apply gagal tetap menuntaskan efek (#23).
    const isNewRow = !(await this.db.get(collection, entity.id));
    await saveWithChange(this.db, collection, entity, "insert");
    if (collection === STOCK_MOVEMENTS) {
      const row = (await this.db.get(collection, entity.id)) ?? entity;
      await this.pos.applyStockMovement(row, entity.originDeviceId);
    }
    if (collection === "inventory" && isNewRow) await this.pos.recordOpeningBalance(entity, entity.originDeviceId);
    return entity;
  }

  /**
   * Daftar berhalaman + filter di SQL (B31).
   * Default limit 500 bila klien tidak mengirim `limit` (hindari unduhan
   * unbounded). Hydrate katalog/desktop selalu mengirim limit eksplisit.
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
      /** Wave 3: filter `_kind` (journal / movement / account / …). */
      kind?: string;
      /** Wave 3: rentang tanggal (field default `date`). */
      from?: string;
      to?: string;
      dateField?: string;
    },
  ): Promise<Entity[]> {
    const DEFAULT_LIST_LIMIT = 500;
    const MAX_LIST_LIMIT = 5000;
    const rawLimit =
      typeof query.limit === "number" && Number.isFinite(query.limit) ? query.limit : DEFAULT_LIST_LIMIT;
    const limit = Math.min(Math.max(1, Math.floor(rawLimit)), MAX_LIST_LIMIT);
    const where: Record<string, string | number | boolean | null> = {};
    const kind = query.kind?.trim();
    if (kind) where._kind = kind;
    const dateField = resolveDateField(query);
    let rows = (await this.db.find(collection, where, {
      includeDeleted: query.includeDeleted,
      search: query.search?.trim() || undefined,
      limit,
      offset: query.offset,
      order: query.order,
      dateField,
      dateFrom: query.from?.slice(0, 10),
      dateTo: query.to?.slice(0, 10),
    })) as Entity[];
    if (collectionHasSecrets(collection) && !query.includeSecrets) {
      rows = rows.map((row) => stripSecretFields(row));
    }
    return rows;
  }

  async count(
    collection: string,
    query: {
      search?: string;
      includeDeleted?: boolean;
      kind?: string;
      from?: string;
      to?: string;
      dateField?: string;
    },
  ): Promise<number> {
    const where: Record<string, string | number | boolean | null> = {};
    const kind = query.kind?.trim();
    if (kind) where._kind = kind;
    const dateField = resolveDateField(query);
    return this.db.count(collection, where, {
      includeDeleted: query.includeDeleted,
      search: query.search?.trim() || undefined,
      dateField,
      dateFrom: query.from?.slice(0, 10),
      dateTo: query.to?.slice(0, 10),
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
    if (collection === GOODS_RECEIPTS) assertValidGrDiscounts(next);
    if (collection === LICENSE_STATUS) assertLicenseStatusWrite(existing, next, deviceId);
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
    if (collection === LICENSE_STATUS) assertLicenseStatusWrite(existing, null, deviceId);
    await saveWithChange(this.db, collection, next, "delete");
    return next;
  }

  /**
   * Batch mutasi satu koleksi dalam satu request HTTP (perf).
   * Tiap op memakai create/update/remove yang sama (termasuk efek samping stok).
   */
  async applyBatch(
    collection: string,
    ops: Array<{
      kind: "create" | "update" | "remove";
      id?: string;
      body?: Record<string, unknown>;
    }>,
    deviceId: string,
    opts: { appendOnly?: boolean } = {},
  ): Promise<{
    results: Array<
      | { ok: true; kind: string; id: string; entity: Entity }
      | { ok: false; kind: string; id?: string; error: string }
    >;
  }> {
    const results: Array<
      | { ok: true; kind: string; id: string; entity: Entity }
      | { ok: false; kind: string; id?: string; error: string }
    > = [];
    for (const op of ops) {
      try {
        if (op.kind === "create") {
          // #184: append-only logs — re-sending an existing row is an idempotent no-op, never an overwrite.
          const priorId = typeof op.body?.id === "string" ? op.body.id.trim() : "";
          const prior = opts.appendOnly && priorId ? await this.db.get(collection, priorId) : null;
          if (prior) {
            results.push({ ok: true, kind: "create", id: priorId, entity: prior as Entity });
            continue;
          }
          const entity = await this.create(collection, op.body ?? {}, deviceId);
          results.push({ ok: true, kind: "create", id: entity.id, entity });
        } else if (op.kind === "update") {
          const id = String(op.id ?? "").trim();
          if (!id) {
            results.push({ ok: false, kind: "update", error: "id wajib" });
            continue;
          }
          let entity = await this.update(collection, id, op.body ?? {}, deviceId);
          if (!entity) {
            // #183: a soft-deleted row is a conflict, not "missing"; only a truly absent row is re-created.
            if (await this.db.get(collection, id)) {
              results.push({ ok: false, kind: "update", id, error: `Baris ${collection}/${id} sudah dihapus` });
              continue;
            }
            // Sama seperti bridge: baris hilang → create ulang.
            entity = await this.create(collection, { ...(op.body ?? {}), id }, deviceId);
          }
          results.push({ ok: true, kind: "update", id: entity.id, entity });
        } else {
          const id = String(op.id ?? "").trim();
          if (!id) {
            results.push({ ok: false, kind: "remove", error: "id wajib" });
            continue;
          }
          const entity = await this.remove(collection, id, deviceId);
          if (!entity) {
            results.push({ ok: true, kind: "remove", id, entity: { id } as Entity });
            continue;
          }
          results.push({ ok: true, kind: "remove", id: entity.id, entity });
        }
      } catch (error) {
        results.push({
          ok: false,
          kind: op.kind,
          id: op.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return { results };
  }
}

/** GR discounts: non-negative, ≤ 100 % / ≤ line or receipt value (rows without discounts pass). */
function assertValidGrDiscounts(row: Record<string, unknown>): void {
  const error = validateGrDiscountRow(row);
  if (error) throw new BadRequestException(error);
}
