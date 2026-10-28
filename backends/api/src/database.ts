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

/** Filter kesetaraan pada field JSON tingkat atas (nama field divalidasi). */
export type WhereClause = Record<string, string | number | boolean | null>;

export interface FindOptions {
  limit?: number;
  offset?: number;
  includeDeleted?: boolean;
  /** Urutan updated_at (default asc, sama dengan `all`). */
  order?: "asc" | "desc";
  /** Substring (case-insensitive) pada nilai string tingkat atas. */
  search?: string;
}

export interface DataStore {
  init(): Promise<void>;
  all(collection: string): Promise<EntityRow[]>;
  /** Query terindeks (B31): hindari `all()` + filter JS pada koleksi besar. */
  find(collection: string, where?: WhereClause, opts?: FindOptions): Promise<EntityRow[]>;
  count(collection: string, where?: WhereClause, opts?: Pick<FindOptions, "includeDeleted" | "search">): Promise<number>;
  get(collection: string, id: string): Promise<EntityRow | null>;
  put(collection: string, entity: EntityRow): Promise<void>;
  addDevice(id: string, name: string, tokenHash: string): Promise<void>;
  findDeviceByTokenHash(tokenHash: string): Promise<{ id: string; name: string } | null>;
  listDevices(): Promise<{ id: string; name: string; created_at: string; revoked_at: string | null }[]>;
  revokeDevice(id: string): Promise<boolean>;
  appendChange(change: ChangeInput): Promise<boolean>;
  changeExists(changeId: string): Promise<boolean>;
  changesSince(
    cursor: number,
    excludeDeviceId?: string,
    limit?: number,
    collections?: string[],
    /** Koleksi yang tidak boleh dikirim ke perangkat ini (ACL, E14). */
    excludeCollections?: string[],
  ): Promise<{ rows: ChangeRow[]; nextCursor: number; hasMore: boolean }>;
  /** seq terakhir sync_log (tanpa memuat seluruh log). */
  latestCursor(): Promise<number>;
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
  CREATE INDEX IF NOT EXISTS idx_entities_updated ON entities(collection, updated_at);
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


const FIELD_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function assertField(field: string): string {
  if (!FIELD_RE.test(field)) throw new Error(`Nama field tidak valid: ${field}`);
  return field;
}

/** Indeks ekspresi untuk query POS/laporan yang sering (B31). Hanya SQLite. */
const SQLITE_JSON_INDEXES: Array<[string, string[]]> = [
  ["idx_e_sale_no", ["registerCode", "saleNo"]],
  ["idx_e_shift", ["shiftId"]],
  ["idx_e_refund_shift", ["refundedInShiftId"]],
  ["idx_e_status", ["status"]],
  ["idx_e_sku", ["sku"]],
  ["idx_e_barcode", ["barcode"]],
  ["idx_e_register", ["registerCode"]],
  ["idx_e_sale_id", ["saleId"]],
];

function clampLimit(limit: number | undefined): number | undefined {
  if (limit === undefined || limit === null || !Number.isFinite(Number(limit))) return undefined;
  return Math.max(0, Math.floor(Number(limit)));
}

/** Filter generik (dipakai Postgres / fallback) — semantik sama dengan SQL SQLite. */
export function filterRowsInMemory(rows: EntityRow[], where: WhereClause = {}, opts: FindOptions = {}): EntityRow[] {
  let out = rows;
  if (!opts.includeDeleted) out = out.filter((r) => !r.deletedAt);
  for (const [field, value] of Object.entries(where)) {
    assertField(field);
    out = out.filter((r) => (value === null ? r[field] === null || r[field] === undefined : r[field] === value));
  }
  if (opts.search) {
    const q = opts.search.toLowerCase();
    out = out.filter((r) => Object.values(r).some((v) => typeof v === "string" && v.toLowerCase().includes(q)));
  }
  if (opts.order === "desc") out = [...out].reverse();
  const offset = clampLimit(opts.offset) ?? 0;
  const limit = clampLimit(opts.limit);
  return out.slice(offset, limit === undefined ? undefined : offset + limit);
}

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
    // WAL: pembaca tidak memblok penulis (2+ kasir bersamaan); FULL = tahan mati listrik.
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;");
    // sync_log SQLite memakai seq AUTOINCREMENT lokal.
    this.db.exec(SQL_CREATE.replace("CREATE TABLE IF NOT EXISTS sync_log (", "CREATE TABLE IF NOT EXISTS sync_log (\n    seq INTEGER PRIMARY KEY AUTOINCREMENT,"));
    for (const [name, fields] of SQLITE_JSON_INDEXES) {
      const cols = fields.map((f) => `json_extract(data, '$.${assertField(f)}')`).join(", ");
      this.db.exec(`CREATE INDEX IF NOT EXISTS ${name} ON entities(collection, ${cols})`);
    }
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_sync_origin ON sync_log(origin_device_id, seq)");
  }

  private whereSql(
    collection: string,
    where: WhereClause = {},
    opts: Pick<FindOptions, "includeDeleted" | "search"> = {},
  ): { sql: string; params: Array<string | number | null> } {
    const parts = ["collection = ?"];
    const params: Array<string | number | null> = [collection];
    if (!opts.includeDeleted) parts.push("deleted_at IS NULL");
    for (const [field, value] of Object.entries(where)) {
      const expr = `json_extract(data, '$.${assertField(field)}')`;
      if (value === null) {
        parts.push(`${expr} IS NULL`);
      } else {
        parts.push(`${expr} = ?`);
        params.push(typeof value === "boolean" ? (value ? 1 : 0) : value);
      }
    }
    if (opts.search) {
      const term = opts.search.toLowerCase();
      // Prafilter cepat di teks JSON mentah (LIKE ASCII case-insensitive), lalu cek
      // tepat per nilai string. Lewati prafilter bila term berisi karakter yang di-escape JSON.
      if (!/["\\\u0000-\u001f]/.test(term)) {
        parts.push("data LIKE ? ESCAPE '\\'");
        params.push(`%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
      }
      parts.push(
        "EXISTS (SELECT 1 FROM json_each(entities.data) je WHERE je.type = 'text' AND lower(je.value) LIKE ? ESCAPE '\\')",
      );
      params.push(`%${opts.search.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    }
    return { sql: parts.join(" AND "), params };
  }

  async find(collection: string, where: WhereClause = {}, opts: FindOptions = {}): Promise<EntityRow[]> {
    const { sql, params } = this.whereSql(collection, where, opts);
    const dir = opts.order === "desc" ? "DESC" : "ASC";
    const limit = clampLimit(opts.limit);
    const offset = clampLimit(opts.offset) ?? 0;
    const paging = limit !== undefined ? ` LIMIT ${limit} OFFSET ${offset}` : offset ? ` LIMIT -1 OFFSET ${offset}` : "";
    const rows = this.db
      // `+updated_at` bila ada filter field: paksa planner memakai indeks filter (B31),
      // bukan indeks urutan (yang memindai seluruh koleksi).
      .prepare(
        `SELECT data FROM entities WHERE ${sql} ORDER BY ${Object.keys(where).length ? "+" : ""}updated_at ${dir}, id ${dir}${paging}`,
      )
      .all(...params) as { data: string }[];
    return rows.map((row) => JSON.parse(row.data) as EntityRow);
  }

  async count(collection: string, where: WhereClause = {}, opts: Pick<FindOptions, "includeDeleted" | "search"> = {}): Promise<number> {
    const { sql, params } = this.whereSql(collection, where, opts);
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM entities WHERE ${sql}`).get(...params) as { n: number };
    return Number(row.n);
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

  async changesSince(
    cursor: number,
    excludeDeviceId?: string,
    limit = 1000,
    collections?: string[],
    excludeCollections?: string[],
  ) {
    // Halaman terbatas (B31): limit+1 untuk mendeteksi hasMore. Tanpa origin
    // filter, perangkat sendiri juga menerima (dipakai master). Dibatasi ke seq
    // terakhir saat ini agar cursor bisa maju melewati baris yang tersaring
    // (perangkat sendiri / koleksi lain) tanpa memindai ulang tiap poll.
    const take = Math.max(1, Math.min(5000, Math.floor(limit))) + 1;
    const latest = await this.latestCursor();
    const where: string[] = ["seq > ?", "seq <= ?"];
    const params: Array<string | number> = [cursor, latest];
    if (excludeDeviceId) {
      where.push("origin_device_id != ?");
      params.push(excludeDeviceId);
    }
    if (collections?.length) {
      where.push(`collection IN (${collections.map(() => "?").join(",")})`);
      params.push(...collections);
    }
    if (excludeCollections?.length) {
      where.push(`collection NOT IN (${excludeCollections.map(() => "?").join(",")})`);
      params.push(...excludeCollections);
    }
    params.push(take);
    const rows = this.db
      .prepare(`SELECT * FROM sync_log WHERE ${where.join(" AND ")} ORDER BY seq ASC LIMIT ?`)
      .all(...params) as unknown as ChangeRow[];
    const hasMore = rows.length === take;
    const page = hasMore ? rows.slice(0, take - 1) : rows;
    const nextCursor = hasMore ? page[page.length - 1].seq : Math.max(cursor, latest);
    return { rows: page, nextCursor, hasMore };
  }

  async latestCursor(): Promise<number> {
    const row = this.db.prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM sync_log").get() as { seq: number };
    return Number(row.seq);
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

  async find(collection: string, where: WhereClause = {}, opts: FindOptions = {}): Promise<EntityRow[]> {
    return filterRowsInMemory(await this.all(collection), where, opts);
  }

  async count(collection: string, where: WhereClause = {}, opts: Pick<FindOptions, "includeDeleted" | "search"> = {}): Promise<number> {
    return filterRowsInMemory(await this.all(collection), where, opts).length;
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

  async changesSince(
    cursor: number,
    excludeDeviceId?: string,
    limit = 1000,
    collections?: string[],
    excludeCollections?: string[],
  ) {
    const take = Math.max(1, Math.min(5000, Math.floor(limit))) + 1;
    const latest = await this.latestCursor();
    const where: string[] = ["seq > $1", "seq <= $2"];
    const params: unknown[] = [cursor, latest];
    if (excludeDeviceId) {
      params.push(excludeDeviceId);
      where.push(`origin_device_id != $${params.length}`);
    }
    if (collections?.length) {
      params.push(collections);
      where.push(`collection = ANY($${params.length})`);
    }
    if (excludeCollections?.length) {
      params.push(excludeCollections);
      where.push(`NOT (collection = ANY($${params.length}))`);
    }
    params.push(take);
    const { rows } = await this.pool.query(
      `SELECT * FROM sync_log WHERE ${where.join(" AND ")} ORDER BY seq ASC LIMIT $${params.length}`,
      params,
    );
    const mapped = (rows as ChangeRow[]).map((row) => ({ ...row, seq: Number(row.seq) }));
    const hasMore = mapped.length === take;
    const page = hasMore ? mapped.slice(0, take - 1) : mapped;
    const nextCursor = hasMore ? page[page.length - 1].seq : Math.max(cursor, latest);
    return { rows: page, nextCursor, hasMore };
  }

  async latestCursor(): Promise<number> {
    const { rows } = await this.pool.query("SELECT COALESCE(MAX(seq), 0) AS seq FROM sync_log");
    return Number(rows[0]?.seq ?? 0);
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
