/**
 * Read-only: rows and payload size per collection, to decide which back-office
 * collections need server-side pagination (#119 tier C).
 *
 * Usage: node scripts/collection-sizes.mts <path-to-kit-master.db>
 * Run it against a COPY of the shop database (e.g. a backup), never the live file.
 * Prints only collection names and counts/sizes, no row contents.
 */
import { DatabaseSync } from "node:sqlite";

const file = process.argv[2];
if (!file) {
  console.error("usage: node scripts/collection-sizes.mts <db-file>");
  process.exit(2);
}

const db = new DatabaseSync(file, { readOnly: true });
const rows = db
  .prepare(
    `SELECT collection,
            COUNT(*) AS rows,
            SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END) AS live,
            SUM(LENGTH(data)) AS bytes,
            MAX(LENGTH(data)) AS maxRow
       FROM entities
      GROUP BY collection
      ORDER BY bytes DESC`,
  )
  .all() as Array<{ collection: string; rows: number; live: number; bytes: number; maxRow: number }>;

const mb = (n: number) => (n / 1024 / 1024).toFixed(2);
console.log("collection".padEnd(28), "live".padStart(8), "total".padStart(8), "MB".padStart(8), "maxRowKB".padStart(9), "flag");
for (const r of rows) {
  const flag = r.bytes > 5 * 1024 * 1024 || r.live > 20000 ? "PAGINATE" : r.bytes > 1024 * 1024 ? "watch" : "";
  console.log(
    r.collection.padEnd(28),
    String(r.live).padStart(8),
    String(r.rows).padStart(8),
    mb(r.bytes).padStart(8),
    (r.maxRow / 1024).toFixed(1).padStart(9),
    flag,
  );
}
db.close();
