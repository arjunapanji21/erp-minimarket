import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { initSqliteSchemaAt } from "../database";
import { REPLICA_TABLES, replicaTable, type ReplicaBatch, type ReplicaRow } from "./replica-log";

/**
 * Reference consumer of the replica feed on SQLite (pilot): applies batches into a mirror database
 * that has the app schema, and rebuilds a restorable master `.db` from it. The cloud (Postgres)
 * ingest must follow the same rules: group commit, staging of `partial` groups, cursor checks.
 *
 * A new generation/epoch (master restored, reset, or resnapshot) is never merged into an existing
 * mirror: build a new mirror from cursor 0 and swap it in when complete (all or nothing).
 */

export class ReplicaResnapshotRequired extends Error {}
export class ReplicaCursorMismatch extends Error {
  constructor(readonly cursor: number, message: string) {
    super(message);
  }
}

const STATE_DDL = `
CREATE TABLE IF NOT EXISTS replica_apply_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  epoch INTEGER NOT NULL,
  generation TEXT NOT NULL,
  cursor_seq INTEGER NOT NULL,
  applied_seq INTEGER NOT NULL,
  backfill_end_seq INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS replica_staging (seq INTEGER PRIMARY KEY, row TEXT NOT NULL);
`;

type MirrorState = {
  epoch: number;
  generation: string;
  cursor_seq: number;
  applied_seq: number;
  backfill_end_seq: number;
};

export type MirrorInfo = MirrorState & { staged: number; complete: boolean };

function groupKey(row: ReplicaRow): string {
  return row.txn === 0 ? `s${row.seq}` : `t${row.txn}`;
}

export class ReplicaMirror {
  private constructor(private readonly db: DatabaseSync) {}

  static async open(file: string): Promise<ReplicaMirror> {
    if (!existsSync(file)) await initSqliteSchemaAt(file);
    const db = new DatabaseSync(file);
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
    db.exec(STATE_DDL);
    return new ReplicaMirror(db);
  }

  close(): void {
    this.db.close();
  }

  private state(): MirrorState | null {
    return (this.db.prepare("SELECT * FROM replica_apply_state WHERE id = 1").get() as MirrorState | undefined) ?? null;
  }

  info(): MirrorInfo | null {
    const st = this.state();
    if (!st) return null;
    const staged = Number((this.db.prepare("SELECT COUNT(*) AS n FROM replica_staging").get() as { n: number }).n);
    return { ...st, staged, complete: staged === 0 && Number(st.applied_seq) >= Number(st.backfill_end_seq) };
  }

  /** Cursor to send as `afterSeq` on the next pull (0 for an empty mirror). */
  cursor(): number {
    return Number(this.state()?.cursor_seq ?? 0);
  }

  /**
   * Apply one batch atomically (one SQLite transaction). Complete groups are applied; the trailing
   * group of a `partial` batch is staged until the batch that closes it arrives. Re-applying a batch
   * (retry, duplicate delivery) is a no-op; a batch that skips rows is rejected.
   */
  apply(batch: ReplicaBatch): { applied: number; staged: number; cursor: number } {
    if (batch.gap) throw new ReplicaResnapshotRequired(`Kursor replika tidak bisa dilanjutkan (${batch.gap})`);
    let st = this.state();
    if (st && (st.generation !== batch.generation || Number(st.epoch) !== batch.epoch)) {
      throw new ReplicaResnapshotRequired("Generasi/epoch master berubah — bangun mirror baru");
    }
    const cursor = Number(st?.cursor_seq ?? 0);
    if (batch.afterSeq > cursor) {
      throw new ReplicaCursorMismatch(cursor, `Batch mulai setelah ${batch.afterSeq}, mirror di ${cursor}`);
    }
    if (st && batch.toSeq <= cursor) return { applied: 0, staged: 0, cursor };

    const fresh = batch.rows.filter((r) => r.seq > cursor);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (!st) {
        st = { epoch: batch.epoch, generation: batch.generation, cursor_seq: 0, applied_seq: 0, backfill_end_seq: batch.backfillEndSeq };
        this.db
          .prepare("INSERT INTO replica_apply_state (id, epoch, generation, cursor_seq, applied_seq, backfill_end_seq) VALUES (1, ?, ?, 0, 0, ?)")
          .run(batch.epoch, batch.generation, batch.backfillEndSeq);
      }
      const staged = (this.db.prepare("SELECT row FROM replica_staging ORDER BY seq").all() as Array<{ row: string }>).map(
        (r) => JSON.parse(r.row) as ReplicaRow,
      );
      const all = [...staged, ...fresh];
      let tail: ReplicaRow[] = [];
      if (batch.partial && all.length) {
        const key = groupKey(all[all.length - 1]);
        let i = all.length;
        while (i > 0 && groupKey(all[i - 1]) === key) i -= 1;
        tail = all.slice(i);
        all.length = i;
      }
      for (const row of all) this.applyRow(row);
      this.db.exec("DELETE FROM replica_staging");
      const stage = this.db.prepare("INSERT INTO replica_staging (seq, row) VALUES (?, ?)");
      for (const row of tail) stage.run(row.seq, JSON.stringify(row));
      const appliedSeq = tail.length ? Math.max(Number(st.applied_seq), tail[0].seq - 1) : batch.toSeq;
      this.db
        .prepare("UPDATE replica_apply_state SET cursor_seq = ?, applied_seq = ?, backfill_end_seq = ? WHERE id = 1")
        .run(batch.toSeq, appliedSeq, batch.backfillEndSeq);
      this.db.exec("COMMIT");
      return { applied: all.length, staged: tail.length, cursor: batch.toSeq };
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        /* already rolled back */
      }
      throw error;
    }
  }

  private applyRow(row: ReplicaRow): void {
    const spec = replicaTable(row.table);
    if (row.op === "delete") {
      const where = spec.pk.map((c) => `${c} = ?`).join(" AND ");
      this.db.prepare(`DELETE FROM ${spec.name} WHERE ${where}`).run(...row.pk);
      return;
    }
    const values = spec.columns.map((c) => (row.row?.[c] ?? null) as string | number | null);
    const marks = spec.columns.map(() => "?").join(", ");
    this.db.prepare(`INSERT OR REPLACE INTO ${spec.name} (${spec.columns.join(", ")}) VALUES (${marks})`).run(...values);
  }

  /** Rows per replicated table (and per collection) — for manifests and export checks. */
  counts(): Record<string, number> {
    return tableCounts(this.db);
  }
}

function tableCounts(db: DatabaseSync, schema = "main"): Record<string, number> {
  const out: Record<string, number> = {};
  for (const spec of REPLICA_TABLES) {
    out[spec.name] = Number((db.prepare(`SELECT COUNT(*) AS n FROM ${schema}.${spec.name}`).get() as { n: number }).n);
  }
  for (const r of db.prepare(`SELECT collection, COUNT(*) AS n FROM ${schema}.entities GROUP BY collection`).all() as Array<{ collection: string; n: number }>) {
    out[`entities:${r.collection}`] = Number(r.n);
  }
  return out;
}

export type ExportReport = {
  ok: boolean;
  file: string;
  epoch: number;
  integrity: string[];
  counts: Record<string, number>;
  mismatches: string[];
};

/** Epoch margin so every slave holding an older cache is treated as stale after the restore. */
export const EXPORT_EPOCH_MARGIN = 10;

/**
 * Rebuild a complete master `.db` from a mirror: app schema via `initSqliteSchemaAt`, replicated
 * tables copied verbatim (legacy lines keep their rowid), runtime state left empty (sync_log,
 * devices, sessions), `db_epoch` = master epoch + margin. Verified with `PRAGMA integrity_check`
 * and a per-table / per-collection row count against the mirror.
 */
export async function exportMirrorToSqlite(mirrorFile: string, outFile: string, opts: { epochMargin?: number } = {}): Promise<ExportReport> {
  if (existsSync(outFile)) throw new Error(`Berkas tujuan sudah ada: ${outFile}`);
  const mirror = await ReplicaMirror.open(mirrorFile);
  const info = mirror.info();
  const expected = mirror.counts();
  mirror.close();
  if (!info) throw new Error("Mirror kosong");
  if (!info.complete) throw new Error("Mirror belum lengkap (backfill/grup masih berjalan) — ekspor ditolak");

  await initSqliteSchemaAt(outFile);
  const out = new DatabaseSync(outFile);
  const epoch = Number(info.epoch) + (opts.epochMargin ?? EXPORT_EPOCH_MARGIN);
  try {
    out.exec(`ATTACH DATABASE '${mirrorFile.replace(/'/g, "''")}' AS m`);
    out.exec("BEGIN IMMEDIATE");
    for (const spec of REPLICA_TABLES) {
      const cols = spec.columns.join(", ");
      out.exec(`INSERT INTO main.${spec.name} (${cols}) SELECT ${cols} FROM m.${spec.name}`);
    }
    out
      .prepare("INSERT INTO store_meta (key, value) VALUES ('db_epoch', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(String(epoch));
    out.exec("DELETE FROM store_meta WHERE key = 'epoch_grace'");
    out.exec("COMMIT");
    out.exec("DETACH DATABASE m");
    const integrity = (out.prepare("PRAGMA integrity_check").all() as Array<Record<string, unknown>>).map((r) => String(Object.values(r)[0]));
    const counts = tableCounts(out);
    const mismatches: string[] = [];
    for (const key of new Set([...Object.keys(expected), ...Object.keys(counts)])) {
      if ((expected[key] ?? 0) !== (counts[key] ?? 0)) mismatches.push(`${key}: mirror ${expected[key] ?? 0} ≠ ekspor ${counts[key] ?? 0}`);
    }
    for (const runtime of ["sync_log", "devices"]) {
      const n = Number((out.prepare(`SELECT COUNT(*) AS n FROM ${runtime}`).get() as { n: number }).n);
      if (n) mismatches.push(`${runtime} harus kosong (${n})`);
    }
    const ok = integrity.length === 1 && integrity[0] === "ok" && mismatches.length === 0;
    return { ok, file: outFile, epoch, integrity, counts, mismatches };
  } finally {
    out.close();
  }
}
