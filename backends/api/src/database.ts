import { sortRows, type ListSort } from "./list-sort";
import { AsyncLocalStorage } from "node:async_hooks";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { Pool } from "pg";
import { businessDayKey, saleDaySql, wibDaySql } from "./business-day";
import { LEGACY_ARCHIVE_DDL } from "./migration/schema";
import { preUpgradeBackup } from "./system/backups";
import { recordClockSeen } from "./system/clock";
import {
  checkIntegrity,
  compareDbManifests,
  discardRetiredDatabase,
  readDbManifest,
  rollbackSwappedDatabase,
  swapDatabaseFile,
  type RestoreOutcome,
} from "./system/db-restore";
import type { EpochGrace } from "./system/db-epoch";
import { logEvent } from "./system/logger";
import { snapshotInWorker } from "./system/offload";
import { appVersion } from "./system/version";
import {
  ackReplicaLog,
  BUMP_TXN_SQL,
  ENTITY_PUT_LOG_SQL,
  installReplicaLog,
  pullReplicaLog,
  replicaCapturesCollection,
  replicaLogEnabled,
  replicaResnapshot,
  replicaStatus,
  uninstallReplicaLog,
  type ReplicaBatch,
  type ReplicaStatus,
} from "./sync/replica-log";

/**
 * Lapisan penyimpanan dialek-netral (ADR-005 Fase F): satu interface,
 * dua implementasi — SQLite (node:sqlite) dan PostgreSQL (pg).
 * Dipilih lewat env: DATABASE_KIND=sqlite|postgres (+DATABASE_FILE / DATABASE_URL).
 * Semua method async agar dialek jaringan (Postgres) tidak membocorkan
 * sifat sinkronnya SQLite ke lapisan layanan.
 */

export type EntityRow = Record<string, unknown>;

export type InventoryStockStatsRow = { total: number; low: number; out: number; attentionIds: string[] };

/** Aturan status stok yang sama dengan klien (`resolveRowStatus`): archived dilewati; qty<=0 habis; qty<=ambang menipis. */
export function stockStatusOf(row: EntityRow): "archived" | "out" | "low" | "ok" {
  if (row.status === "archived") return "archived";
  const qty = Number(row.quantity);
  const threshold = Number(row.lowStockThreshold);
  if (Number.isFinite(qty)) {
    if (qty <= 0) return "out";
    if (Number.isFinite(threshold) && qty <= threshold) return "low";
    return "ok";
  }
  if (row.status === "out_of_stock") return "out";
  if (row.status === "low_stock") return "low";
  return "ok";
}

export function computeStockStats(rows: EntityRow[], attentionLimit: number): InventoryStockStatsRow {
  let total = 0;
  let low = 0;
  let out = 0;
  const attention: Array<{ id: string; qty: number; rank: number }> = [];
  for (const row of rows) {
    const st = stockStatusOf(row);
    if (st === "archived") continue;
    total += 1;
    if (st === "out") {
      out += 1;
      attention.push({ id: String(row.id), qty: Number(row.quantity) || 0, rank: 0 });
    } else if (st === "low") {
      low += 1;
      attention.push({ id: String(row.id), qty: Number(row.quantity) || 0, rank: 1 });
    }
  }
  attention.sort((a, b) => a.rank - b.rank || a.qty - b.qty);
  return { total, low, out, attentionIds: attention.slice(0, attentionLimit).map((a) => a.id) };
}

export type CatalogPageOptions = {
  q: string;
  categories: string[];
  statuses: string[];
  stocks: string[];
  offset: number;
  limit: number;
  /** Whole filtered list sorted before paging; null = default order (most recently updated). */
  sort?: ListSort | null;
};

/** Master Item columns the master can sort by (`sort=<field>[:desc]`). */
export const CATALOG_SORT_FIELDS = ["name", "category", "quantity", "status", "updatedAt"] as const;

function catalogSortValue(row: EntityRow, field: string): unknown {
  if (field === "status") return resolvedStatusOf(row);
  if (field === "quantity") {
    const n = Number(row.quantity);
    return row.quantity === null || row.quantity === undefined || !Number.isFinite(n) ? null : n;
  }
  return row[field];
}

export type CatalogPageResult = {
  items: EntityRow[];
  total: number;
  facets: { category: Record<string, number>; status: Record<string, number>; stock: Record<string, number> };
};

/** Status yang dipakai filter UI (sama dengan `resolveRowStatus` klien). */
function resolvedStatusOf(row: EntityRow): string {
  const status = typeof row.status === "string" ? row.status : "";
  if (status === "archived") return "archived";
  const qty = Number(row.quantity);
  const threshold = Number(row.lowStockThreshold);
  if (row.quantity !== null && row.quantity !== undefined && Number.isFinite(qty)) {
    if (qty <= 0) return "out_of_stock";
    if (Number.isFinite(threshold) && row.lowStockThreshold !== null && qty <= threshold) return "low_stock";
  }
  if (status === "low_stock" || status === "out_of_stock" || status === "in_stock") return status;
  return "in_stock";
}

function clampPage(opts: CatalogPageOptions): { offset: number; limit: number } {
  const offset = Number.isFinite(opts.offset) ? Math.max(0, Math.floor(opts.offset)) : 0;
  const limit = Number.isFinite(opts.limit) ? Math.min(200, Math.max(1, Math.floor(opts.limit))) : 25;
  return { offset, limit };
}

/**
 * Terapkan filter facet pada baris ringan (id, category, quantity, lowStockThreshold, status) yang sudah
 * lolos kueri teks: hitung facet (atas hasil kueri), total, dan id halaman yang diminta.
 */
export function pageCatalogRows(rows: EntityRow[], opts: CatalogPageOptions): { total: number; pageIds: string[]; facets: CatalogPageResult["facets"] } {
  const facets: CatalogPageResult["facets"] = { category: {}, status: {}, stock: {} };
  const matched: EntityRow[] = [];
  for (const row of rows) {
    const status = resolvedStatusOf(row);
    const category = typeof row.category === "string" ? row.category : "";
    const stock = status === "low_stock" || status === "out_of_stock" ? "attention" : "healthy";
    facets.category[category] = (facets.category[category] ?? 0) + 1;
    facets.status[status] = (facets.status[status] ?? 0) + 1;
    facets.stock[stock] = (facets.stock[stock] ?? 0) + 1;
    if (opts.categories.length && !opts.categories.includes(category)) continue;
    if (opts.statuses.length && !opts.statuses.includes(status)) continue;
    if (opts.stocks.length && !opts.stocks.includes(stock)) continue;
    matched.push(row);
  }
  const ids = sortRows(matched, opts.sort ?? null, catalogSortValue).map((row) => String(row.id));
  const { offset, limit } = clampPage(opts);
  return { total: ids.length, pageIds: ids.slice(offset, offset + limit), facets };
}

function catalogPageText(row: EntityRow): string {
  return [row.name, row.sku, row.barcode, row.brand].map((v) => (typeof v === "string" ? v : "")).join(" ").toLowerCase();
}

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
  /**
   * Wave 3: rentang tanggal inklusif pada field JSON tingkat atas (YYYY-MM-DD).
   * Default field di layer service biasanya `date` (GL/movements) atau `completedAt` (POS).
   */
  dateField?: string;
  dateFrom?: string;
  dateTo?: string;
}

export interface DataStore {
  init(): Promise<void>;
  all(collection: string): Promise<EntityRow[]>;
  /** Query terindeks (B31): hindari `all()` + filter JS pada koleksi besar. */
  find(collection: string, where?: WhereClause, opts?: FindOptions): Promise<EntityRow[]>;
  count(
    collection: string,
    where?: WhereClause,
    opts?: Pick<FindOptions, "includeDeleted" | "search" | "dateField" | "dateFrom" | "dateTo">,
  ): Promise<number>;
  get(collection: string, id: string): Promise<EntityRow | null>;
  /**
   * Katalog POS: kode tepat (sku/barcode/barcode konversi) lebih dulu, lalu teks bebas
   * (semua kata harus cocok di nama/sku/barcode). Tanpa memuat seluruh koleksi.
   */
  searchCatalog(collection: string, term: string, limit: number): Promise<EntityRow[]>;
  /** Hitungan stok (total/menipis/habis) + id yang perlu perhatian — tanpa memuat katalog ke klien. */
  inventoryStockStats(collection: string, attentionLimit: number): Promise<InventoryStockStatsRow>;
  catalogPage(collection: string, opts: CatalogPageOptions): Promise<CatalogPageResult>;
  /** Satu baris dengan `sku`/`name` sama tanpa memperhatikan huruf besar-kecil (terindeks; #169). */
  lookupCaseInsensitive?(collection: string, field: "sku" | "name", value: string): Promise<EntityRow | null>;
  /** Kolom ringan seluruh item aktif (laporan valuasi) — tanpa memuat JSON penuh. */
  inventoryValuationRows(collection: string): Promise<EntityRow[]>;
  /** Counter bumped on every write to the collection (undefined = store cannot tell; do not cache). */
  collectionRevision?(collection: string): number;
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
  /**
   * Hapus baris sync_log dengan seq &lt; keepMinSeq (perf: cegah DB membengkak).
   * Perangkat dengan cursor lebih tua akan full-hydrate (sudah ditangani live-refresh).
   */
  pruneSyncLog?(keepMinSeq: number): Promise<{ deleted: number }>;
  /** Seq terkecil yang masih ada di sync_log (0 bila kosong) — untuk mendeteksi celah setelah pemangkasan. */
  oldestSyncSeq?(): Promise<number>;
  /** Snapshot konsisten (SQLite `VACUUM INTO`) — aman saat server berjalan (B32). */
  snapshotTo?(file: string): Promise<void>;
  /**
   * R10: tulis entitas + baris sync_log dalam SATU transaksi (tahan mati listrik:
   * tidak ada entitas tanpa log sinkron atau sebaliknya). Hasil = log baru ditulis.
   */
  putWithChange?(collection: string, entity: EntityRow, change: ChangeInput): Promise<boolean>;
  /** R10: kesehatan database saat start (quick_check) — dipakai mode darurat. */
  health?(): StoreHealth;
  /** R10: `PRAGMA quick_check` (cepat) atau `integrity_check` (lengkap). */
  integrityCheck?(full?: boolean): Promise<{ ok: boolean; detail: string[] }>;
  /** R10: ganti isi database dengan file backup. `ok: false` = file hidup tidak diganti. */
  restoreFrom?(file: string): Promise<RestoreOutcome>;
  /** Epoch naik setiap pemulihan / impor master berhasil. 0 = tidak didukung. */
  dbEpoch?(): Promise<number>;
  /** Naikkan epoch agar klien membuang snapshot lokal yang basi. */
  bumpDbEpoch?(): Promise<number>;
  /** #116: jendela penerimaan antrean epoch lama setelah promosi replika (null = tidak ada). */
  epochGrace?(): Promise<EpochGrace | null>;
  setEpochGrace?(grace: EpochGrace | null): Promise<void>;
  /** Path file database (null = memori / Postgres). */
  filePath?(): string | null;
  /** Byte JSON terbesar satu dokumen di koleksi (0 bila kosong / tidak didukung). */
  maxEntityBytes?(collection: string): Promise<number>;
  /** SQL parameter `?` — arsip migrasi & laporan. */
  exec?(sql: string, params?: Array<string | number | null>): Promise<{ changes: number }>;
  query?(sql: string, params?: Array<string | number | null>): Promise<EntityRow[]>;
  runInTransaction?(steps: Array<{ sql: string; params?: Array<string | number | null> }>): Promise<void>;
  putMany?(rows: Array<{ collection: string; entity: EntityRow; change: ChangeInput }>): Promise<number>;
  /**
   * Jalankan `fn` dalam SATU transaksi (satu fsync). Panggilan bersarang
   * (putWithChange/putMany/runInTransaction) bergabung ke transaksi ini; error → rollback semua.
   * `fn` sebaiknya hanya memanggil store (tanpa I/O jaringan). Store tanpa dukungan menjalankan `fn` apa adanya.
   */
  transaction?<T>(fn: () => Promise<T>): Promise<T>;
  /**
   * Cloud replica change log (pilot, SQLite only, `KIT_REPLICA_LOG=true`). Separate from sync_log:
   * includes `_` collections, legacy tables, physical deletes and password/PIN hashes (admin only).
   */
  replicaPull?(afterSeq: number, maxBytes?: number): Promise<ReplicaBatch>;
  replicaAck?(seq: number): Promise<{ pruned: number; ackedSeq: number }>;
  replicaResnapshot?(): Promise<ReplicaStatus>;
  replicaStatus?(): Promise<ReplicaStatus | null>;
}

/** Jalankan `fn` atomik bila store mendukung (SQLite), selain itu langsung. */
export function inTransaction<T>(db: DataStore, fn: () => Promise<T>): Promise<T> {
  return db.transaction ? db.transaction(fn) : fn();
}

export type { RestoreOutcome } from "./system/db-restore";

export type StoreHealth = {
  ok: boolean;
  /** ok | corrupt (quick_check gagal) | unreadable (bukan file database / tidak bisa dibuka). */
  state: "ok" | "corrupt" | "unreadable";
  detail: string[];
  checkedAt: string;
};

/** Entitas + log sinkron secara atomik bila store mendukung (SQLite), selain itu berurutan. */
export async function putAndLog(db: DataStore, collection: string, entity: EntityRow, change: ChangeInput): Promise<boolean> {
  if (db.putWithChange) return db.putWithChange(collection, entity, change);
  await db.put(collection, entity);
  return db.appendChange(change);
}

/** Store sehat? (Postgres / store tanpa `health` dianggap sehat.) */
export function storeHealthy(db: DataStore): boolean {
  return db.health ? db.health().ok : true;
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


/** Pecah kueri bebas jadi kata huruf kecil (maks 6) — dipakai kedua dialek. */
export function catalogTokens(term: string): string[] {
  return term
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 6);
}

function catalogText(row: EntityRow): string {
  return [row.name, row.sku, row.barcode].map((v) => (typeof v === "string" ? v : "")).join(" ").toLowerCase();
}

function catalogExact(row: EntityRow, code: string): boolean {
  const up = code.toUpperCase();
  if (String(row.sku ?? "").toUpperCase() === up || String(row.barcode ?? "").toUpperCase() === up) return true;
  const conv = Array.isArray(row.conversions) ? (row.conversions as Array<{ barcode?: unknown }>) : [];
  return conv.some((c) => typeof c?.barcode === "string" && c.barcode.toUpperCase() === up);
}

function clampCatalogLimit(limit: number): number {
  return Number.isFinite(limit) ? Math.min(200, Math.max(1, Math.floor(limit))) : 40;
}

function clampLimit(limit: number | undefined): number | undefined {
  if (limit === undefined || limit === null || !Number.isFinite(Number(limit))) return undefined;
  return Math.max(0, Math.floor(Number(limit)));
}

function dayKey(value: unknown): string {
  return businessDayKey(value);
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
  if (opts.dateField && (opts.dateFrom || opts.dateTo)) {
    assertField(opts.dateField);
    const from = opts.dateFrom ? opts.dateFrom.slice(0, 10) : "";
    const to = opts.dateTo ? opts.dateTo.slice(0, 10) : "";
    out = out.filter((r) => {
      const day = dayKey(r[opts.dateField!]);
      if (day.length !== 10) return false;
      if (from && day < from) return false;
      if (to && day > to) return false;
      return true;
    });
  }
  if (opts.order === "desc") out = [...out].reverse();
  const offset = clampLimit(opts.offset) ?? 0;
  const limit = clampLimit(opts.limit);
  return out.slice(offset, limit === undefined ? undefined : offset + limit);
}

// ---------------------------------------------------------------- SQLite

const STATEMENT_CACHE_MAX = 300;
/** Raw SQL that writes rows (wrapped in a transaction when the replica log is on). */
const DML_RE = /^\s*(INSERT|UPDATE|DELETE|REPLACE|WITH)\b/i;

class SqliteStore implements DataStore {
  private db: DatabaseSync;
  private readonly stmts = new Map<string, StatementSync>();
  private state: StoreHealth = { ok: true, state: "ok", detail: [], checkedAt: new Date().toISOString() };

  /** Change log for the cloud replica is active (triggers installed). */
  private replicaOn: boolean;

  constructor(
    private readonly file: string,
    opts: { replicaLog?: boolean } = {},
  ) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.replicaOn = opts.replicaLog ?? replicaLogEnabled();
  }

  close(): void {
    this.stmts.clear();
    this.db.close();
  }

  filePath(): string | null {
    return this.file === ":memory:" ? null : this.file;
  }

  health(): StoreHealth {
    return this.state;
  }

  async integrityCheck(full = false): Promise<{ ok: boolean; detail: string[] }> {
    try {
      const rows = this.stmt(full ? "PRAGMA integrity_check(50)" : "PRAGMA quick_check(50)").all() as Array<Record<string, unknown>>;
      const detail = rows.map((r) => String(Object.values(r)[0] ?? ""));
      const ok = detail.length === 1 && detail[0] === "ok";
      return { ok, detail: ok ? [] : detail };
    } catch (error) {
      return { ok: false, detail: [error instanceof Error ? error.message : String(error)] };
    }
  }

  async dbEpoch(): Promise<number> {
    try {
      const row = this.stmt("SELECT value FROM store_meta WHERE key = 'db_epoch'").get() as { value: string } | undefined;
      const epoch = Number(row?.value ?? 0);
      return Number.isFinite(epoch) && epoch > 0 ? epoch : 0;
    } catch {
      return 0;
    }
  }

  private writeEpoch(epoch: number): void {
    this.stmt(
        `INSERT INTO store_meta (key, value) VALUES ('db_epoch', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(String(epoch));
  }

  async epochGrace(): Promise<EpochGrace | null> {
    try {
      const row = this.stmt("SELECT value FROM store_meta WHERE key = 'epoch_grace'").get() as { value: string } | undefined;
      if (!row) return null;
      const g = JSON.parse(row.value) as Partial<EpochGrace>;
      return Number.isFinite(g.fromEpoch) && Number.isFinite(g.toEpoch) && Number.isFinite(g.until) ? (g as EpochGrace) : null;
    } catch {
      return null;
    }
  }

  async setEpochGrace(grace: EpochGrace | null): Promise<void> {
    if (!grace) {
      this.stmt("DELETE FROM store_meta WHERE key = 'epoch_grace'").run();
      return;
    }
    this.stmt(
      `INSERT INTO store_meta (key, value) VALUES ('epoch_grace', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(JSON.stringify(grace));
  }

  async bumpDbEpoch(): Promise<number> {
    const current = await this.dbEpoch();
    const next = Math.max(1, current) + 1;
    this.writeEpoch(next);
    return next;
  }

  private reopen(): void {
    this.stmts.clear();
    this.txDepth = 0;
    this.db = new DatabaseSync(this.file);
  }

  /** Cache prepared statement per teks SQL (node:sqlite tidak punya cache internal); dikosongkan saat koneksi dibuka ulang. */
  private stmt(sql: string): StatementSync {
    let st = this.stmts.get(sql);
    if (!st) {
      if (this.stmts.size >= STATEMENT_CACHE_MAX) this.stmts.clear();
      st = this.db.prepare(sql);
      this.stmts.set(sql, st);
    }
    return st;
  }

  /**
   * Salin backup ke file sementara, `integrity_check`, tutup koneksi, ganti file
   * (hapus/pindah dulu — Windows menolak rename menimpa file yang ada), buka lagi,
   * lalu cocokkan jumlah baris dengan backup. Gagal → file lama dikembalikan.
   */
  async restoreFrom(source: string): Promise<RestoreOutcome> {
    if (this.file === ":memory:") return { ok: false, error: "Database memori tidak bisa dipulihkan dari file" };
    if (!existsSync(source)) return { ok: false, error: "File backup tidak ditemukan" };
    const tmp = `${this.file}.restore-tmp`;
    rmSync(tmp, { force: true });
    try {
      copyFileSync(source, tmp);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }

    let backupManifest: ReturnType<typeof readDbManifest> | null = null;
    let probe: DatabaseSync | null = null;
    try {
      probe = new DatabaseSync(tmp, { readOnly: true });
      const integrity = checkIntegrity(probe);
      if (!integrity.ok) {
        try {
          probe.close();
        } catch {
          /* tutup dulu agar file sementara bisa dihapus (Windows) */
        }
        probe = null;
        rmSync(tmp, { force: true });
        return { ok: false, error: `Salinan backup gagal integrity_check: ${integrity.detail}` };
      }
      backupManifest = readDbManifest(probe);
    } catch (error) {
      try {
        probe?.close();
      } catch {
        /* ignore */
      }
      probe = null;
      rmSync(tmp, { force: true });
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      try {
        probe?.close();
      } catch {
        /* probe read-only */
      }
    }
    if (!backupManifest) {
      rmSync(tmp, { force: true });
      return { ok: false, error: "Manifest backup tidak terbaca" };
    }

    let previousEpoch = 1;
    try {
      const current = await this.dbEpoch();
      if (current >= 1) previousEpoch = current;
    } catch {
      previousEpoch = 1;
    }

    const healthyBefore = this.state.ok;
    let checkpointError: string | null = null;
    try {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } catch (error) {
      checkpointError = error instanceof Error ? error.message : String(error);
    }
    try {
      this.stmts.clear();
      this.db.close();
    } catch {
      /* koneksi rusak — tetap lanjut */
    }
    if (healthyBefore && checkpointError) {
      this.reopen();
      await this.init();
      rmSync(tmp, { force: true });
      return { ok: false, error: `Database tidak bisa ditutup dengan aman: ${checkpointError}` };
    }
    for (const suffix of ["-wal", "-shm", "-journal"]) {
      rmSync(this.file + suffix, { force: true });
    }

    try {
      swapDatabaseFile(tmp, this.file);
    } catch (error) {
      this.reopen();
      await this.init();
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }

    const failAndRollback = async (error: string, manifest?: RestoreOutcome["manifest"]): Promise<RestoreOutcome> => {
      try {
        this.stmts.clear();
        this.db.close();
      } catch {
        /* belum terbuka / sudah tertutup */
      }
      try {
        rollbackSwappedDatabase(this.file);
      } catch (rollbackError) {
        const detail = rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
        this.reopen();
        await this.init();
        return { ok: false, error: `${error} Pemulihan file lama juga gagal: ${detail}`, manifest };
      }
      for (const suffix of ["-wal", "-shm", "-journal"]) rmSync(this.file + suffix, { force: true });
      this.reopen();
      await this.init();
      return { ok: false, error, manifest };
    };

    this.reopen();
    await this.init();
    if (!this.state.ok) {
      return failAndRollback(`Database setelah dipasang tidak sehat: ${this.state.detail.join("; ") || this.state.state}`);
    }

    let restoredManifest;
    try {
      restoredManifest = readDbManifest(this.db);
    } catch (error) {
      return failAndRollback(error instanceof Error ? error.message : String(error));
    }
    const manifest = compareDbManifests(backupManifest, restoredManifest);
    if (!manifest.ok) {
      return failAndRollback(`Isi database setelah pulih tidak sama dengan backup (${manifest.mismatches.join("; ")})`, manifest);
    }

    let epoch = previousEpoch + 1;
    try {
      const restoredEpoch = await this.dbEpoch();
      epoch = Math.max(previousEpoch, restoredEpoch) + 1;
      this.writeEpoch(epoch);
    } catch (error) {
      return failAndRollback(error instanceof Error ? error.message : String(error), manifest);
    }
    discardRetiredDatabase(this.file);
    rmSync(tmp, { force: true });
    return { ok: true, epoch, manifest };
  }

  async snapshotTo(file: string): Promise<void> {
    await this.settled();
    mkdirSync(dirname(file), { recursive: true });
    if (this.file !== ":memory:") {
      // Worker thread + own read-only connection: a large VACUUM INTO no longer freezes the API.
      try {
        await snapshotInWorker(this.file, file);
        return;
      } catch (error) {
        rmSync(file, { force: true });
        logEvent("warn", "backup.snapshot_worker_failed", { detail: error instanceof Error ? error.message : String(error) });
        await this.settled();
      }
    }
    this.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  }

  async init(): Promise<void> {
    const checkedAt = new Date().toISOString();
    try {
      // WAL: pembaca tidak memblok penulis (2+ kasir bersamaan); FULL = tahan mati listrik
      // (data POS bernilai uang — sedikit lebih lambat dari NORMAL, tidak ada transaksi hilang).
      this.db.exec(
        "PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;",
      );
    } catch (error) {
      // R10: file bukan database / rusak berat — server tetap hidup (mode darurat) agar
      // "Cek & Perbaiki Sistem" bisa memulihkan dari backup tanpa teknisi datang.
      this.state = { ok: false, state: "unreadable", detail: [error instanceof Error ? error.message : String(error)], checkedAt };
      return;
    }
    const quick = await this.integrityCheck(false);
    this.state = quick.ok
      ? { ok: true, state: "ok", detail: [], checkedAt }
      : { ok: false, state: "corrupt", detail: quick.detail, checkedAt };
    try {
      // sync_log SQLite memakai seq AUTOINCREMENT lokal.
      this.db.exec(SQL_CREATE.replace("CREATE TABLE IF NOT EXISTS sync_log (", "CREATE TABLE IF NOT EXISTS sync_log (\n    seq INTEGER PRIMARY KEY AUTOINCREMENT,"));
      for (const [name, fields] of SQLITE_JSON_INDEXES) {
        const cols = fields.map((f) => `json_extract(data, '$.${assertField(f)}')`).join(", ");
        this.db.exec(`CREATE INDEX IF NOT EXISTS ${name} ON entities(collection, ${cols})`);
      }
      // #131: indeks hari bisnis (ekspresi identik dengan laporan penjualan & listSales) agar
      // rentang tanggal tidak memindai seluruh pos_sales.
      this.db.exec(
        `CREATE INDEX IF NOT EXISTS idx_e_wib_day ON entities(collection, ${saleDaySql("data")})`,
      );
      this.db.exec(
        `CREATE INDEX IF NOT EXISTS idx_e_wib_completed_day ON entities(collection, ${wibDaySql("json_extract(data, '$.completedAt')")})`,
      );
      // #169: pencarian sku/nama tanpa peduli huruf (jalur cadangan penjualan) lewat indeks, bukan pindai LIKE.
      for (const field of ["sku", "name"] as const) {
        this.db.exec(
          `CREATE INDEX IF NOT EXISTS idx_e_lower_${field} ON entities(collection, lower(json_extract(data, '$.${field}')))`,
        );
      }
      // Indeks lama berbasis tanggal UTC tidak lagi dipakai (#167).
      this.db.exec("DROP INDEX IF EXISTS idx_e_biz_day");
      this.db.exec("DROP INDEX IF EXISTS idx_e_completed_day");
      this.db.exec("CREATE INDEX IF NOT EXISTS idx_devices_token ON devices(token_hash)");
      this.db.exec("CREATE INDEX IF NOT EXISTS idx_sync_origin ON sync_log(origin_device_id, seq)");
      this.db.exec("CREATE TABLE IF NOT EXISTS store_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
      this.db.exec(
        "INSERT INTO store_meta (key, value) SELECT 'db_epoch', '1' WHERE NOT EXISTS (SELECT 1 FROM store_meta WHERE key = 'db_epoch')",
      );
      this.db.exec(LEGACY_ARCHIVE_DDL);
    } catch (error) {
      this.state = {
        ok: false,
        state: this.state.state === "ok" ? "unreadable" : this.state.state,
        detail: [...this.state.detail, error instanceof Error ? error.message : String(error)],
        checkedAt,
      };
    }
    this.initReplicaLog();
  }

  /** Fail-open: a broken change log disables the cloud replica, never the cashier. */
  private initReplicaLog(): void {
    if (!this.state.ok) return;
    try {
      if (!this.replicaOn) {
        uninstallReplicaLog(this.db);
        return;
      }
      const epoch = this.readEpochSync();
      const result = installReplicaLog(this.db, epoch);
      if (result.resnapshot) logEvent("info", "replica_log.resnapshot", { epoch, rows: result.backfilled });
    } catch (error) {
      this.replicaOn = false;
      logEvent("error", "replica_log.install_failed", { detail: error instanceof Error ? error.message : String(error) });
    }
  }

  private readEpochSync(): number {
    const row = this.db.prepare("SELECT value FROM store_meta WHERE key = 'db_epoch'").get() as { value: string } | undefined;
    const epoch = Number(row?.value ?? 0);
    return Number.isFinite(epoch) ? epoch : 0;
  }

  private replicaReady(): void {
    if (!this.replicaOn) throw new Error("Pencatat replika tidak aktif (KIT_REPLICA_LOG)");
  }

  async replicaPull(afterSeq: number, maxBytes?: number): Promise<ReplicaBatch> {
    this.replicaReady();
    await this.settled();
    // Synchronous from here: no other request can write between the reads (one connection, WAL).
    return pullReplicaLog(this.db, { afterSeq, maxBytes, dbEpoch: this.readEpochSync() });
  }

  async replicaAck(seq: number): Promise<{ pruned: number; ackedSeq: number }> {
    this.replicaReady();
    while (this.txBlocked()) await this.txDone;
    return ackReplicaLog(this.db, seq);
  }

  async replicaResnapshot(): Promise<ReplicaStatus> {
    this.replicaReady();
    while (this.txBlocked()) await this.txDone;
    return replicaResnapshot(this.db, this.readEpochSync());
  }

  async replicaStatus(): Promise<ReplicaStatus | null> {
    if (!this.replicaOn) return null;
    await this.settled();
    return replicaStatus(this.db, this.readEpochSync());
  }

  private txDepth = 0;
  /** #181: marks the async call chain that owns the open transaction. */
  private readonly txScope = new AsyncLocalStorage<true>();
  private txDone: Promise<void> = Promise.resolve();
  private releaseTx: (() => void) | null = null;

  /**
   * #181: a request outside the owning call chain must not write while another
   * request's async transaction is open — it would be committed or rolled back
   * with it. Wait until the transaction ends (callers loop `while (this.txBlocked()) await this.txDone` inline so nothing yields between the last check and begin()).
   */
  private txBlocked(): boolean {
    return this.txDepth > 0 && !this.txScope.getStore();
  }

  /**
   * #227: reads and raw writes from other call chains wait for an open transaction to end, so
   * they never observe (or get committed/rolled back with) another request's uncommitted rows.
   * The owning chain is never blocked (AsyncLocalStorage scope).
   */
  private async settled(): Promise<void> {
    while (this.txBlocked()) await this.txDone;
  }

  /** Mulai transaksi bila belum ada; true = pemanggil pemilik (wajib memanggil `finish`). */
  private begin(): boolean {
    if (this.txDepth > 0) return false;
    this.db.exec("BEGIN IMMEDIATE");
    this.txDepth = 1;
    if (this.replicaOn) {
      // New replica group id for every row this transaction writes (one business operation).
      try {
        this.stmt(BUMP_TXN_SQL).run();
      } catch {
        /* log tables missing: triggers are fail-open too */
      }
    }
    this.txDone = new Promise<void>((resolve) => {
      this.releaseTx = resolve;
    });
    return true;
  }

  private finish(owner: boolean, ok: boolean): void {
    if (!owner) return;
    this.txDepth = 0;
    try {
      if (ok) {
        this.db.exec("COMMIT");
        return;
      }
      try {
        this.db.exec("ROLLBACK");
      } catch {
        /* sudah di-rollback SQLite */
      }
      // #170: snapshots loaded mid-transaction may hold rolled-back rows.
      this.rowCache.clear();
      for (const key of [...this.revisions.keys()]) this.revisions.set(key, (this.revisions.get(key) ?? 0) + 1);
    } finally {
      const release = this.releaseTx;
      this.releaseTx = null;
      release?.();
    }
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    while (this.txBlocked()) await this.txDone;
    const owner = this.begin();
    try {
      const result = owner ? await this.txScope.run(true, fn) : await fn();
      this.finish(owner, true);
      return result;
    } catch (error) {
      this.finish(owner, false);
      throw error;
    }
  }

  async putWithChange(collection: string, entity: EntityRow, change: ChangeInput): Promise<boolean> {
    // Sinkron penuh di antara begin..finish (tanpa await) — aman dari request lain.
    while (this.txBlocked()) await this.txDone;
    const owner = this.begin();
    try {
      this.putSync(collection, entity);
      const added = this.appendSync(change);
      this.finish(owner, true);
      return added;
    } catch (error) {
      this.finish(owner, false);
      throw error;
    }
  }

  private whereSql(
    collection: string,
    where: WhereClause = {},
    opts: Pick<FindOptions, "includeDeleted" | "search" | "dateField" | "dateFrom" | "dateTo"> = {},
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
    if (opts.dateField && (opts.dateFrom || opts.dateTo)) {
      const dayExpr = wibDaySql(`json_extract(data, '$.${assertField(opts.dateField)}')`);
      if (opts.dateFrom) {
        parts.push(`${dayExpr} >= ?`);
        params.push(opts.dateFrom.slice(0, 10));
      }
      if (opts.dateTo) {
        parts.push(`${dayExpr} <= ?`);
        params.push(opts.dateTo.slice(0, 10));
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
    await this.settled();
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

  async count(
    collection: string,
    where: WhereClause = {},
    opts: Pick<FindOptions, "includeDeleted" | "search" | "dateField" | "dateFrom" | "dateTo"> = {},
  ): Promise<number> {
    await this.settled();
    const { sql, params } = this.whereSql(collection, where, opts);
    const row = this.stmt(`SELECT COUNT(*) AS n FROM entities WHERE ${sql}`).get(...params) as { n: number };
    return Number(row.n);
  }

  private readonly revisions = new Map<string, number>();
  private readonly rowCache = new Map<string, { rev: number; rows: EntityRow[] }>();

  collectionRevision(collection: string): number {
    return this.revisions.get(collection) ?? 0;
  }

  /** Light-row snapshot reused until the collection is written again (#170). */
  private cachedRows(key: string, collection: string, load: () => EntityRow[]): EntityRow[] {
    const rev = this.collectionRevision(collection);
    const hit = this.rowCache.get(key);
    if (hit && hit.rev === rev) return hit.rows;
    const rows = load();
    this.rowCache.set(key, { rev, rows });
    return rows;
  }

  async inventoryStockStats(collection: string, attentionLimit: number): Promise<InventoryStockStatsRow> {
    await this.settled();
    const rows = this.cachedRows(`stats:${collection}`, collection, () => this.stmt(
      "SELECT json_extract(data, '$.id') AS id, json_extract(data, '$.quantity') AS quantity, json_extract(data, '$.lowStockThreshold') AS lowStockThreshold, json_extract(data, '$.status') AS status FROM entities WHERE collection = ? AND deleted_at IS NULL",
    ).all(collection) as EntityRow[]);
    return computeStockStats(rows, attentionLimit);
  }

  async lookupCaseInsensitive(collection: string, field: "sku" | "name", value: string): Promise<EntityRow | null> {
    await this.settled();
    const v = value.trim();
    if (!v || (field !== "sku" && field !== "name")) return null;
    const row = this.stmt(
      `SELECT data FROM entities WHERE collection = ? AND lower(json_extract(data, '$.${field}')) = lower(?) AND deleted_at IS NULL LIMIT 1`,
    ).get(collection, v) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as EntityRow) : null;
  }

  async inventoryValuationRows(collection: string): Promise<EntityRow[]> {
    await this.settled();
    return this.cachedRows(`val:${collection}`, collection, () => this.stmt(
      "SELECT json_extract(data, '$.id') AS id, json_extract(data, '$.sku') AS sku, json_extract(data, '$.name') AS name, json_extract(data, '$.category') AS category, json_extract(data, '$.unit') AS unit, json_extract(data, '$.status') AS status, json_extract(data, '$.quantity') AS quantity, json_extract(data, '$.lowStockThreshold') AS lowStockThreshold FROM entities WHERE collection = ? AND deleted_at IS NULL",
    ).all(collection) as EntityRow[]);
  }

  async catalogPage(collection: string, opts: CatalogPageOptions): Promise<CatalogPageResult> {
    await this.settled();
    const tokens = catalogTokens(opts.q);
    const textExpr =
      "lower(COALESCE(json_extract(data, '$.name'), '') || ' ' || COALESCE(json_extract(data, '$.sku'), '') || ' ' || COALESCE(json_extract(data, '$.barcode'), '') || ' ' || COALESCE(json_extract(data, '$.brand'), ''))";
    const like = tokens.map(() => ` AND ${textExpr} LIKE ? ESCAPE '\\'`).join("");
    const params = tokens.map((t) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const light = this.stmt(
      `SELECT id, json_extract(data, '$.category') AS category, json_extract(data, '$.quantity') AS quantity, json_extract(data, '$.lowStockThreshold') AS lowStockThreshold, json_extract(data, '$.status') AS status, json_extract(data, '$.name') AS name, COALESCE(json_extract(data, '$.updatedAt'), updated_at) AS updatedAt FROM entities WHERE collection = ? AND deleted_at IS NULL${like} ORDER BY +updated_at DESC, id DESC`,
    ).all(collection, ...params) as EntityRow[];
    const { total, pageIds, facets } = pageCatalogRows(light, opts);
    const items: EntityRow[] = [];
    for (const id of pageIds) {
      const row = this.stmt("SELECT data FROM entities WHERE collection = ? AND id = ?").get(collection, id) as { data: string } | undefined;
      if (row) items.push(JSON.parse(row.data) as EntityRow);
    }
    return { items, total, facets };
  }

  async searchCatalog(collection: string, term: string, limit: number): Promise<EntityRow[]> {
    await this.settled();
    const q = term.trim();
    const max = clampCatalogLimit(limit);
    if (!q) {
      const rows = this.stmt(
        "SELECT data FROM entities WHERE collection = ? AND deleted_at IS NULL ORDER BY +updated_at DESC, id DESC LIMIT ?",
      ).all(collection, max) as { data: string }[];
      return rows.map((row) => JSON.parse(row.data) as EntityRow);
    }
    const seen = new Set<string>();
    const out: EntityRow[] = [];
    const push = (rows: { data: string }[]) => {
      for (const row of rows) {
        const entity = JSON.parse(row.data) as EntityRow;
        const id = String(entity.id ?? "");
        if (seen.has(id) || out.length >= max) continue;
        seen.add(id);
        out.push(entity);
      }
    };
    // 1) Kode tepat lewat indeks idx_e_sku / idx_e_barcode (tanpa scan).
    for (const field of ["barcode", "sku"]) {
      for (const candidate of new Set([q, q.toUpperCase()])) {
        push(
          this.stmt(
            `SELECT data FROM entities WHERE collection = ? AND json_extract(data, '$.${field}') = ? AND deleted_at IS NULL LIMIT ?`,
          ).all(collection, candidate, max) as { data: string }[],
        );
      }
    }
    // 2) Teks bebas: semua kata cocok di nama/sku/barcode.
    // Kode tepat tanpa spasi = scan: cukup hasil tepat (hindari scan teks 30k baris).
    if (out.length < max && !(out.length > 0 && !/\s/.test(q))) {
      const tokens = catalogTokens(q);
      if (tokens.length) {
        const textExpr =
          "lower(COALESCE(json_extract(data, '$.name'), '') || ' ' || COALESCE(json_extract(data, '$.sku'), '') || ' ' || COALESCE(json_extract(data, '$.barcode'), ''))";
        const where = tokens.map(() => `${textExpr} LIKE ? ESCAPE '\\'`).join(" AND ");
        const params = tokens.map((t) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
        push(
          this.stmt(
            `SELECT data FROM entities WHERE collection = ? AND deleted_at IS NULL AND ${where} ORDER BY +updated_at DESC, id DESC LIMIT ?`,
          ).all(collection, ...params, max) as { data: string }[],
        );
      }
    }
    // 3) Barcode satuan konversi (dus/karton) hanya bila belum ada hasil — satu-satunya jalur yang memindai.
    if (out.length === 0 && !/\s/.test(q)) {
      push(
        this.stmt(
          "SELECT data FROM entities WHERE collection = ? AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM json_each(entities.data, '$.conversions') c WHERE upper(json_extract(c.value, '$.barcode')) = upper(?)) LIMIT ?",
        ).all(collection, q, max) as { data: string }[],
      );
    }
    return out;
  }

  async maxEntityBytes(collection: string): Promise<number> {
    await this.settled();
    const row = this.stmt("SELECT COALESCE(MAX(length(data)), 0) AS n FROM entities WHERE collection = ? AND deleted_at IS NULL")
      .get(collection) as { n: number };
    return Number(row?.n ?? 0);
  }

  async all(collection: string): Promise<EntityRow[]> {
    await this.settled();
    const rows = this.stmt("SELECT data FROM entities WHERE collection = ? ORDER BY updated_at ASC")
      .all(collection) as { data: string }[];
    return rows.map((row) => JSON.parse(row.data) as EntityRow);
  }

  async get(collection: string, id: string): Promise<EntityRow | null> {
    await this.settled();
    const row = this.stmt("SELECT data FROM entities WHERE collection = ? AND id = ?")
      .get(collection, id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as EntityRow) : null;
  }

  async exec(sql: string, params: Array<string | number | null> = []): Promise<{ changes: number }> {
    if (this.replicaOn && DML_RE.test(sql)) return this.writeTx(() => this.runSql(sql, params));
    await this.settled();
    return this.runSql(sql, params);
  }

  private runSql(sql: string, params: Array<string | number | null>): { changes: number } {
    const result = params.length ? this.stmt(sql).run(...params) : this.stmt(sql).run();
    return { changes: Number(result.changes ?? 0) };
  }

  /** Single write in its own BEGIN..COMMIT (same fsync as autocommit) so it gets its own replica group. */
  private async writeTx<T>(fn: () => T): Promise<T> {
    while (this.txBlocked()) await this.txDone;
    const owner = this.begin();
    try {
      const out = fn();
      this.finish(owner, true);
      return out;
    } catch (error) {
      this.finish(owner, false);
      throw error;
    }
  }

  async query(sql: string, params: Array<string | number | null> = []): Promise<EntityRow[]> {
    await this.settled();
    const rows = params.length ? this.stmt(sql).all(...params) : this.stmt(sql).all();
    return rows as EntityRow[];
  }

  async runInTransaction(steps: Array<{ sql: string; params?: Array<string | number | null> }>): Promise<void> {
    while (this.txBlocked()) await this.txDone;
    const owner = this.begin();
    try {
      for (const step of steps) {
        const params = step.params ?? [];
        if (params.length) this.stmt(step.sql).run(...params);
        else this.stmt(step.sql).run();
      }
      this.finish(owner, true);
    } catch (error) {
      this.finish(owner, false);
      throw error;
    }
  }

  async putMany(rows: Array<{ collection: string; entity: EntityRow; change: ChangeInput }>): Promise<number> {
    let written = 0;
    while (this.txBlocked()) await this.txDone;
    const owner = this.begin();
    try {
      for (const row of rows) {
        this.putSync(row.collection, row.entity);
        if (this.appendSync(row.change)) written += 1;
      }
      this.finish(owner, true);
      return written;
    } catch (error) {
      this.finish(owner, false);
      throw error;
    }
  }

  async put(collection: string, entity: EntityRow): Promise<void> {
    if (this.replicaOn) return this.writeTx(() => this.putSync(collection, entity));
    while (this.txBlocked()) await this.txDone;
    this.putSync(collection, entity);
  }

  private putSync(collection: string, entity: EntityRow): void {
    this.revisions.set(collection, (this.revisions.get(collection) ?? 0) + 1);
    const values: [string, string, string, number, string | null, string] = [
      collection,
      String(entity.id),
      JSON.stringify(entity),
      Number(entity.version ?? 1),
      (entity.deletedAt as string | null) ?? null,
      String(entity.updatedAt ?? new Date().toISOString()),
    ];
    this.stmt(
        `INSERT INTO entities (collection, id, data, version, deleted_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(collection, id) DO UPDATE SET
           data = excluded.data, version = excluded.version,
           deleted_at = excluded.deleted_at, updated_at = excluded.updated_at`,
      )
      .run(...values);
    if (this.replicaOn && replicaCapturesCollection(collection)) this.logReplicaPut(values);
  }

  /** Same transaction as the write. Fail-open: a log failure disables the replica, never the sale. */
  private logReplicaPut(values: [string, string, string, number, string | null, string]): void {
    try {
      this.stmt(ENTITY_PUT_LOG_SQL).run(...values);
    } catch (error) {
      this.replicaOn = false;
      logEvent("error", "replica_log.write_failed", { detail: error instanceof Error ? error.message : String(error) });
    }
  }

  async addDevice(id: string, name: string, tokenHash: string): Promise<void> {
    await this.settled();
    this.stmt("INSERT INTO devices (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)")
      .run(id, name, tokenHash, new Date().toISOString());
  }

  async findDeviceByTokenHash(tokenHash: string): Promise<{ id: string; name: string } | null> {
    await this.settled();
    const row = this.stmt("SELECT id, name FROM devices WHERE token_hash = ? AND revoked_at IS NULL")
      .get(tokenHash) as { id: string; name: string } | undefined;
    return row ?? null;
  }

  async listDevices() {
    await this.settled();
    return this.stmt("SELECT id, name, created_at, revoked_at FROM devices ORDER BY created_at ASC")
      .all() as { id: string; name: string; created_at: string; revoked_at: string | null }[];
  }

  async revokeDevice(id: string): Promise<boolean> {
    await this.settled();
    const result = this.stmt("UPDATE devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
      .run(new Date().toISOString(), id);
    return result.changes > 0;
  }

  async appendChange(change: ChangeInput): Promise<boolean> {
    while (this.txBlocked()) await this.txDone;
    return this.appendSync(change);
  }

  private appendSync(change: ChangeInput): boolean {
    const result = this.stmt(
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
    await this.settled();
    return Boolean(this.stmt("SELECT change_id FROM sync_log WHERE change_id = ?").get(changeId));
  }

  async changesSince(
    cursor: number,
    excludeDeviceId?: string,
    limit = 1000,
    collections?: string[],
    excludeCollections?: string[],
  ) {
    await this.settled();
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
    const rows = this.stmt(`SELECT * FROM sync_log WHERE ${where.join(" AND ")} ORDER BY seq ASC LIMIT ?`)
      .all(...params) as unknown as ChangeRow[];
    const hasMore = rows.length === take;
    const page = hasMore ? rows.slice(0, take - 1) : rows;
    const nextCursor = hasMore ? page[page.length - 1].seq : Math.max(cursor, latest);
    return { rows: page, nextCursor, hasMore };
  }

  async latestCursor(): Promise<number> {
    await this.settled();
    const row = this.stmt("SELECT COALESCE(MAX(seq), 0) AS seq FROM sync_log").get() as { seq: number };
    return Number(row.seq);
  }

  async oldestSyncSeq(): Promise<number> {
    await this.settled();
    const row = this.stmt("SELECT COALESCE(MIN(seq), 0) AS seq FROM sync_log").get() as { seq: number };
    return Number(row.seq);
  }

  async pruneSyncLog(keepMinSeq: number): Promise<{ deleted: number }> {
    const floor = Math.max(0, Math.floor(keepMinSeq));
    if (floor <= 0) return { deleted: 0 };
    while (this.txBlocked()) await this.txDone;
    const result = this.stmt("DELETE FROM sync_log WHERE seq < ?").run(floor);
    return { deleted: Number(result.changes ?? 0) };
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
    await this.pool.query(LEGACY_ARCHIVE_DDL);
  }

  async exec(sql: string, params: Array<string | number | null> = []): Promise<{ changes: number }> {
    const { text, values } = bindPg(sql, params);
    const result = await this.pool.query(text, values);
    return { changes: result.rowCount ?? 0 };
  }

  async query(sql: string, params: Array<string | number | null> = []): Promise<EntityRow[]> {
    const { text, values } = bindPg(sql, params);
    const result = await this.pool.query(text, values);
    return result.rows as EntityRow[];
  }

  async runInTransaction(steps: Array<{ sql: string; params?: Array<string | number | null> }>): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      for (const step of steps) {
        const { text, values } = bindPg(step.sql, step.params ?? []);
        await client.query(text, values);
      }
      await client.query("COMMIT");
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        /* sudah di-rollback */
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async putMany(rows: Array<{ collection: string; entity: EntityRow; change: ChangeInput }>): Promise<number> {
    let written = 0;
    for (const row of rows) {
      await this.put(row.collection, row.entity);
      if (await this.appendChange(row.change)) written += 1;
    }
    return written;
  }

  async all(collection: string): Promise<EntityRow[]> {
    const { rows } = await this.pool.query("SELECT data FROM entities WHERE collection = $1 ORDER BY updated_at ASC", [collection]);
    return rows.map((row) => JSON.parse(row.data as string) as EntityRow);
  }

  async find(collection: string, where: WhereClause = {}, opts: FindOptions = {}): Promise<EntityRow[]> {
    return filterRowsInMemory(await this.all(collection), where, opts);
  }

  async count(
    collection: string,
    where: WhereClause = {},
    opts: Pick<FindOptions, "includeDeleted" | "search" | "dateField" | "dateFrom" | "dateTo"> = {},
  ): Promise<number> {
    return filterRowsInMemory(await this.all(collection), where, opts).length;
  }

  async inventoryStockStats(collection: string, attentionLimit: number): Promise<InventoryStockStatsRow> {
    return computeStockStats((await this.all(collection)).filter((r) => !r.deletedAt), attentionLimit);
  }

  async inventoryValuationRows(collection: string): Promise<EntityRow[]> {
    return (await this.all(collection)).filter((r) => !r.deletedAt);
  }

  async catalogPage(collection: string, opts: CatalogPageOptions): Promise<CatalogPageResult> {
    const tokens = catalogTokens(opts.q);
    const rows = (await this.all(collection))
      .filter((r) => !r.deletedAt)
      .filter((r) => tokens.every((t) => catalogPageText(r).includes(t)))
      .reverse();
    const { total, pageIds, facets } = pageCatalogRows(rows, opts);
    const byId = new Map(rows.map((r) => [String(r.id), r]));
    return { items: pageIds.map((id) => byId.get(id)!).filter(Boolean), total, facets };
  }

  async searchCatalog(collection: string, term: string, limit: number): Promise<EntityRow[]> {
    const q = term.trim();
    const max = clampCatalogLimit(limit);
    const rows = (await this.all(collection)).filter((r) => !r.deletedAt);
    if (!q) return rows.slice(-max).reverse();
    const exact = rows.filter((r) => catalogExact(r, q));
    const tokens = catalogTokens(q);
    const text = tokens.length ? rows.filter((r) => tokens.every((t) => catalogText(r).includes(t))) : [];
    return [...new Set([...exact, ...text])].slice(0, max);
  }

  async maxEntityBytes(collection: string): Promise<number> {
    const { rows } = await this.pool.query(
      "SELECT COALESCE(MAX(octet_length(data)), 0) AS n FROM entities WHERE collection = $1 AND deleted_at IS NULL",
      [collection],
    );
    return Number(rows[0]?.n ?? 0);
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

  async oldestSyncSeq(): Promise<number> {
    const { rows } = await this.pool.query("SELECT COALESCE(MIN(seq), 0) AS seq FROM sync_log");
    return Number(rows[0]?.seq ?? 0);
  }

  async pruneSyncLog(keepMinSeq: number): Promise<{ deleted: number }> {
    const floor = Math.max(0, Math.floor(keepMinSeq));
    if (floor <= 0) return { deleted: 0 };
    const { rowCount } = await this.pool.query("DELETE FROM sync_log WHERE seq < $1", [floor]);
    return { deleted: Number(rowCount ?? 0) };
  }

}

function bindPg(sql: string, params: Array<string | number | null>): { text: string; values: Array<string | number | null> } {
  let n = 0;
  return { text: sql.replace(/\?/g, () => `$${++n}`), values: params };
}

// ---------------------------------------------------------------- Factory

export const DATA_STORE = "DATA_STORE";

/**
 * Build the app's own SQLite schema in `file` (no replica triggers) and close it. Used by the
 * replica export so a rebuilt master database has exactly the schema the app creates.
 */
export async function initSqliteSchemaAt(file: string): Promise<void> {
  const store = new SqliteStore(file, { replicaLog: false });
  await store.init();
  const health = store.health();
  store.close();
  if (!health.ok) throw new Error(`Skema SQLite gagal dibuat: ${health.detail.join("; ")}`);
}

export async function createDataStore(): Promise<DataStore> {
  const kind = (process.env.DATABASE_KIND ?? "sqlite").toLowerCase();
  // #31: tanpa default kredensial — mode Postgres wajib DATABASE_URL eksplisit.
  const pgUrl = (process.env.DATABASE_URL ?? "").trim();
  if (kind === "postgres" && !pgUrl) {
    throw new Error("DATABASE_KIND=postgres membutuhkan DATABASE_URL (tidak ada kredensial bawaan)");
  }
  const store: DataStore =
    kind === "postgres"
      ? new PostgresStore(pgUrl)
      : new SqliteStore(process.env.DATABASE_FILE ?? ":memory:");
  await store.init();
  if (store.filePath?.()) {
    // R10: backup sebelum migrasi start-up versi baru + catat jam (deteksi jam mundur).
    if (storeHealthy(store)) {
      try {
        await preUpgradeBackup(store, appVersion());
      } catch (error) {
        logEvent("error", "backup.pre_upgrade_failed", { detail: error instanceof Error ? error.message : String(error) });
      }
    } else {
      logEvent("error", "db.unhealthy_at_start", { ...store.health?.() });
    }
    recordClockSeen(store);
  }
  return store;
}
