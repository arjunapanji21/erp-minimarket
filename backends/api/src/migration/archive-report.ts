import type { DataStore } from "../database";

export type ArchiveSummary = {
  sales: { docs: number; total: number; discount: number; tax: number };
  purchases: { docs: number; total: number };
  margin: number;
  sources: string[];
};

function day(value: unknown, fallback: string): string {
  const s = String(value ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback;
}

export function archiveRange(query: { from?: string; to?: string }): { from: string; to: string } {
  return { from: day(query.from, "1970-01-01"), to: day(query.to, "2999-12-31") };
}

export function archiveKind(value: unknown): "sale" | "purchase" {
  return value === "purchase" ? "purchase" : "sale";
}

export async function archiveSummary(db: DataStore, from: string, to: string, source?: string): Promise<ArchiveSummary> {
  const params: Array<string | number | null> = [from, to];
  const sourceSql = source ? " AND source = ?" : "";
  if (source) params.push(source);
  const rows = await db.query!(
    `SELECT kind, COUNT(*) AS docs, COALESCE(SUM(total), 0) AS total, COALESCE(SUM(discount), 0) AS discount, COALESCE(SUM(tax), 0) AS tax
     FROM legacy_archive_docs WHERE doc_date >= ? AND doc_date <= ?${sourceSql} GROUP BY kind`,
    params,
  );
  const sales = { docs: 0, total: 0, discount: 0, tax: 0 };
  const purchases = { docs: 0, total: 0 };
  for (const row of rows) {
    if (row.kind === "sale") {
      sales.docs = Number(row.docs ?? 0);
      sales.total = Number(row.total ?? 0);
      sales.discount = Number(row.discount ?? 0);
      sales.tax = Number(row.tax ?? 0);
    } else if (row.kind === "purchase") {
      purchases.docs = Number(row.docs ?? 0);
      purchases.total = Number(row.total ?? 0);
    }
  }
  const marginRows = await db.query!(
    `SELECT COALESCE(SUM(l.line_total - l.qty * l.unit_cost), 0) AS margin
     FROM legacy_archive_lines l
     JOIN legacy_archive_docs d ON d.id = l.doc_id
     WHERE d.kind = 'sale' AND l.unit_cost IS NOT NULL AND d.doc_date >= ? AND d.doc_date <= ?${sourceSql}`,
    params,
  );
  const sources = await db.query!("SELECT DISTINCT source FROM legacy_archive_docs ORDER BY source");
  return {
    sales,
    purchases,
    margin: Number(marginRows[0]?.margin ?? 0),
    sources: sources.map((row) => String(row.source ?? "")),
  };
}

export async function archiveGrouped(
  db: DataStore,
  kind: "sale" | "purchase",
  by: "item" | "party",
  from: string,
  to: string,
  q: string,
): Promise<Array<Record<string, unknown>>> {
  const like = `%${q.trim().toLowerCase()}%`;
  if (by === "party") {
    return db.query!(
      `SELECT party_name AS name, party_code AS code, COUNT(*) AS docs, COALESCE(SUM(total), 0) AS total
       FROM legacy_archive_docs
       WHERE kind = ? AND doc_date >= ? AND doc_date <= ?
         AND (? = '%%' OR lower(party_name) LIKE ? OR lower(party_code) LIKE ?)
       GROUP BY party_name, party_code
       ORDER BY total DESC
       LIMIT 200`,
      [kind, from, to, like, like, like],
    );
  }
  return db.query!(
    `SELECT l.sku AS sku, MAX(l.name) AS name, COALESCE(SUM(l.qty), 0) AS qty, COALESCE(SUM(l.line_total), 0) AS total
     FROM legacy_archive_lines l
     JOIN legacy_archive_docs d ON d.id = l.doc_id
     WHERE d.kind = ? AND d.doc_date >= ? AND d.doc_date <= ?
       AND (? = '%%' OR lower(l.sku) LIKE ? OR lower(l.name) LIKE ?)
     GROUP BY l.sku
     ORDER BY total DESC
     LIMIT 200`,
    [kind, from, to, like, like, like],
  );
}

export async function archiveDocs(
  db: DataStore,
  kind: "sale" | "purchase",
  from: string,
  to: string,
  q: string,
  limit: number,
  offset: number,
): Promise<{ rows: Array<Record<string, unknown>>; total: number }> {
  const like = `%${q.trim().toLowerCase()}%`;
  const count = await db.query!(
    `SELECT COUNT(*) AS n FROM legacy_archive_docs
     WHERE kind = ? AND doc_date >= ? AND doc_date <= ?
       AND (? = '%%' OR lower(doc_no) LIKE ? OR lower(party_name) LIKE ? OR lower(cashier_name) LIKE ?)`,
    [kind, from, to, like, like, like, like],
  );
  const rows = await db.query!(
    `SELECT id, source, doc_no, doc_date, party_name, party_code, cashier_name, total, discount, tax, paid
     FROM legacy_archive_docs
     WHERE kind = ? AND doc_date >= ? AND doc_date <= ?
       AND (? = '%%' OR lower(doc_no) LIKE ? OR lower(party_name) LIKE ? OR lower(cashier_name) LIKE ?)
     ORDER BY doc_date DESC, doc_no DESC
     LIMIT ? OFFSET ?`,
    [kind, from, to, like, like, like, like, limit, offset],
  );
  return { rows, total: Number(count[0]?.n ?? 0) };
}
