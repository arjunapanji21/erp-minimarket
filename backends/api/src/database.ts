import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { Pool } from "pg";

/**
 * Lapisan penyimpanan dialek-netral (ADR-005 Fase F): satu interface,
 * dua implementasi — SQLite (node:sqlite) dan PostgreSQL (pg).
 * Dipilih lewat env: DATABASE_KIND=sqlite|postgres (+DATABASE_FILE / DATABASE_URL).
 * Semua method async agar dialek jaringan (Postgres) tidak membocorkan
 * sifat sinkronnya SQLite ke lapisan layanan.
 */

export type EntityRow = Record<string, unknown>;

export interface ChangeInput {
  changeId: string;
  collection: string;
  entityId: string;
  operation: string;
  payload: EntityRow;
  version: number;
  originDeviceId: string;
  changedAt: string;
}

export interface ChangeRow {
  seq: number;
  change_id: string;
  collection: string;
  entity_id: string;
  operation: string;
  payload: string;
  version: number;
  origin_device_id: string;
  changed_at: string;
}

export interface DataStore {
  init(): Promise<void>;
  all(collection: string): Promise<EntityRow[]>;
  get(collection: string, id: string): Promise<EntityRow | null>;
  put(collection: string, entity: EntityRow): Promise<void>;
  addDevice(id: string, name: string, tokenHash: string): Promise<void>;
  findDeviceByTokenHash(tokenHash: string): Promise<{ id: string; name: string } | null>;
  listDevices(): Promise<{ id: string; name: string; created_at: string; revoked_at: string | null }[]>;
  revokeDevice(id: string): Promise<boolean>;
  appendChange(change: ChangeInput): Promise<boolean>;
  changeExists(changeId: string): Promise<boolean>;
  changesSince(cursor: number, excludeDeviceId?: string): Promise<{ rows: ChangeRow[]; nextCursor: number }>;
  /** Snapshot konsisten (SQLite `VACUUM INTO`) — aman saat server berjalan (B32). */
  snapshotTo?(file: string): Promise<void>;
}

const SQL_CREATE = `
  CREATE TABLE IF NOT EXISTS entities (
    collection TEXT NOT NULL,
    id TEXT NOT NULL,
    data TEXT NOT NULL,
    version INTEGER NOT NULL,
    deleted_at TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (collection, id)
  );
  CREATE INDEX IF NOT EXISTS idx_entities_collection ON entities(collection);
  CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  );
  CREATE TABLE IF NOT EXISTS sync_log (
    change_id TEXT NOT NULL UNIQUE,
    collection TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    payload TEXT NOT NULL,
    version INTEGER NOT NULL,
    origin_device_id TEXT NOT NULL,
    changed_at TEXT NOT NULL
  );
`;

// ---------------------------------------------------------------- SQLite

class SqliteStore implements DataStore {
  private db: DatabaseSync;

  constructor(file: string) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
  }

  async snapshotTo(file: string): Promise<void> {
    mkdirSync(dirname(file), { recursive: true });
    this.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  }

  async init(): Promise<void> {
    // sync_log SQLite memakai seq AUTOINCREMENT lokal.
    this.db.exec(SQL_CREATE.replace("CREATE TABLE IF NOT EXISTS sync_log (", "CREATE TABLE IF NOT EXISTS sync_log (\n    seq INTEGER PRIMARY KEY AUTOINCREMENT,"));
  }

  async all(collection: string): Promise<EntityRow[]> {
    const rows = this.db
      .prepare("SELECT data FROM entities WHERE collection = ? ORDER BY updated_at ASC")
      .all(collection) as { data: string }[];
    return rows.map((row) => JSON.parse(row.data) as EntityRow);
  }

  async get(collection: string, id: string): Promise<EntityRow | null> {
    const row = this.db
      .prepare("SELECT data FROM entities WHERE collection = ? AND id = ?")
      .get(collection, id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as EntityRow) : null;
  }

  async put(collection: string, entity: EntityRow): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO entities (collection, id, data, version, deleted_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(collection, id) DO UPDATE SET
           data = excluded.data, version = excluded.version,
           deleted_at = excluded.deleted_at, updated_at = excluded.updated_at`,
      )
      .run(
        collection,
        String(entity.id),
        JSON.stringify(entity),
        Number(entity.version ?? 1),
        (entity.deletedAt as string | null) ?? null,
        String(entity.updatedAt ?? new Date().toISOString()),
      );
  }

  async addDevice(id: string, name: string, tokenHash: string): Promise<void> {
    this.db
      .prepare("INSERT INTO devices (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)")
      .run(id, name, tokenHash, new Date().toISOString());
  }

  async findDeviceByTokenHash(tokenHash: string): Promise<{ id: string; name: string } | null> {
    const row = this.db
      .prepare("SELECT id, name FROM devices WHERE token_hash = ? AND revoked_at IS NULL")
      .get(tokenHash) as { id: string; name: string } | undefined;
    return row ?? null;
  }

  async listDevices() {
    return this.db
      .prepare("SELECT id, name, created_at, revoked_at FROM devices ORDER BY created_at ASC")
      .all() as { id: string; name: string; created_at: string; revoked_at: string | null }[];
  }

  async revokeDevice(id: string): Promise<boolean> {
    const result = this.db
      .prepare("UPDATE devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
      .run(new Date().toISOString(), id);
    return result.changes > 0;
  }

  async appendChange(change: ChangeInput): Promise<boolean> {
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO sync_log
           (change_id, collection, entity_id, operation, payload, version, origin_device_id, changed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        change.changeId,
        change.collection,
        change.entityId,
        change.operation,
        JSON.stringify(change.payload),
        change.version,
        change.originDeviceId,
        change.changedAt,
      );
    return result.changes > 0;
  }

  async changeExists(changeId: string): Promise<boolean> {
    return Boolean(this.db.prepare("SELECT change_id FROM sync_log WHERE change_id = ?").get(changeId));
  }

  async changesSince(cursor: number, excludeDeviceId?: string) {
    const rows = (
      excludeDeviceId
        ? this.db
            .prepare("SELECT * FROM sync_log WHERE seq > ? AND origin_device_id != ? ORDER BY seq ASC")
            .all(cursor, excludeDeviceId)
        : this.db.prepare("SELECT * FROM sync_log WHERE seq > ? ORDER BY seq ASC").all(cursor)
    ) as unknown as ChangeRow[];
    return { rows, nextCursor: rows.length ? rows[rows.length - 1].seq : cursor };
  }
}

// ---------------------------------------------------------------- Postgres

class PostgresStore implements DataStore {
  private pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString });
  }

  async init(): Promise<void> {
    await this.pool.query(
      SQL_CREATE.replace(
        "CREATE TABLE IF NOT EXISTS sync_log (",
        "CREATE TABLE IF NOT EXISTS sync_log (\n    seq BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,",
      ),
    );
  }

  async all(collection: string): Promise<EntityRow[]> {
    const { rows } = await this.pool.query("SELECT data FROM entities WHERE collection = $1 ORDER BY updated_at ASC", [collection]);
    return rows.map((row) => JSON.parse(row.data as string) as EntityRow);
  }

  async get(collection: string, id: string): Promise<EntityRow | null> {
    const { rows } = await this.pool.query(
      "SELECT data FROM entities WHERE collection = $1 AND id = $2",
      [collection, id],
    );
    return rows[0] ? (JSON.parse(rows[0].data as string) as EntityRow) : null;
  }

  async put(collection: string, entity: EntityRow): Promise<void> {
    await this.pool.query(
      `INSERT INTO entities (collection, id, data, version, deleted_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (collection, id) DO UPDATE SET
         data = EXCLUDED.data, version = EXCLUDED.version,
         deleted_at = EXCLUDED.deleted_at, updated_at = EXCLUDED.updated_at`,
      [
        collection,
        String(entity.id),
        JSON.stringify(entity),
        Number(entity.version ?? 1),
        (entity.deletedAt as string | null) ?? null,
        String(entity.updatedAt ?? new Date().toISOString()),
      ],
    );
  }

  async addDevice(id: string, name: string, tokenHash: string): Promise<void> {
    await this.pool.query(
      "INSERT INTO devices (id, name, token_hash, created_at) VALUES ($1, $2, $3, $4)",
      [id, name, tokenHash, new Date().toISOString()],
    );
  }

  async findDeviceByTokenHash(tokenHash: string): Promise<{ id: string; name: string } | null> {
    const { rows } = await this.pool.query(
      "SELECT id, name FROM devices WHERE token_hash = $1 AND revoked_at IS NULL",
      [tokenHash],
    );
    return rows[0] ?? null;
  }

  async listDevices() {
    const { rows } = await this.pool.query(
      "SELECT id, name, created_at, revoked_at FROM devices ORDER BY created_at ASC",
    );
    return rows as { id: string; name: string; created_at: string; revoked_at: string | null }[];
  }

  async revokeDevice(id: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      "UPDATE devices SET revoked_at = $1 WHERE id = $2 AND revoked_at IS NULL",
      [new Date().toISOString(), id],
    );
    return (rowCount ?? 0) > 0;
  }

  async appendChange(change: ChangeInput): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `INSERT INTO sync_log (change_id, collection, entity_id, operation, payload, version, origin_device_id, changed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (change_id) DO NOTHING`,
      [
        change.changeId,
        change.collection,
        change.entityId,
        change.operation,
        JSON.stringify(change.payload),
        change.version,
        change.originDeviceId,
        change.changedAt,
      ],
    );
    return (rowCount ?? 0) > 0;
  }

  async changeExists(changeId: string): Promise<boolean> {
    const { rows } = await this.pool.query("SELECT change_id FROM sync_log WHERE change_id = $1", [changeId]);
    return rows.length > 0;
  }

  async changesSince(cursor: number, excludeDeviceId?: string) {
    const { rows } = excludeDeviceId
      ? await this.pool.query(
          "SELECT * FROM sync_log WHERE seq > $1 AND origin_device_id != $2 ORDER BY seq ASC",
          [cursor, excludeDeviceId],
        )
      : await this.pool.query("SELECT * FROM sync_log WHERE seq > $1 ORDER BY seq ASC", [cursor]);
    const mapped = (rows as ChangeRow[]).map((row) => ({ ...row, seq: Number(row.seq) }));
    return { rows: mapped, nextCursor: mapped.length ? mapped[mapped.length - 1].seq : cursor };
  }
}

// ---------------------------------------------------------------- Factory

export const DATA_STORE = "DATA_STORE";

export async function createDataStore(): Promise<DataStore> {
  const kind = (process.env.DATABASE_KIND ?? "sqlite").toLowerCase();
  const store: DataStore =
    kind === "postgres"
      ? new PostgresStore(
          process.env.DATABASE_URL ?? "postgresql://postgres:password@127.0.0.1:5432/starter",
        )
      : new SqliteStore(process.env.DATABASE_FILE ?? ":memory:");
  await store.init();
  return store;
}
