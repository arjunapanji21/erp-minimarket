/** Tabel arsip baca-saja. Bukan ledger POS / stok / GL. */
export const LEGACY_ARCHIVE_DDL = `
CREATE TABLE IF NOT EXISTS legacy_archive_docs (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  kind TEXT NOT NULL,
  doc_no TEXT NOT NULL,
  doc_date TEXT NOT NULL,
  party_name TEXT NOT NULL DEFAULT '',
  party_code TEXT NOT NULL DEFAULT '',
  cashier_name TEXT NOT NULL DEFAULT '',
  total REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  tax REAL NOT NULL DEFAULT 0,
  paid REAL NOT NULL DEFAULT 0,
  UNIQUE (source, kind, doc_no)
);
CREATE INDEX IF NOT EXISTS idx_legacy_docs_date ON legacy_archive_docs(kind, doc_date);
CREATE INDEX IF NOT EXISTS idx_legacy_docs_party ON legacy_archive_docs(kind, party_name);
CREATE INDEX IF NOT EXISTS idx_legacy_docs_source ON legacy_archive_docs(source, kind);
CREATE TABLE IF NOT EXISTS legacy_archive_lines (
  doc_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  qty REAL NOT NULL,
  unit TEXT NOT NULL,
  unit_price REAL NOT NULL,
  line_total REAL NOT NULL,
  unit_cost REAL
);
CREATE INDEX IF NOT EXISTS idx_legacy_lines_doc ON legacy_archive_lines(doc_id);
CREATE INDEX IF NOT EXISTS idx_legacy_lines_sku ON legacy_archive_lines(sku);
CREATE TABLE IF NOT EXISTS legacy_archive_stage_lines (
  source TEXT NOT NULL,
  kind TEXT NOT NULL,
  doc_no TEXT NOT NULL,
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  qty REAL NOT NULL,
  unit TEXT NOT NULL,
  unit_price REAL NOT NULL,
  line_total REAL NOT NULL,
  unit_cost REAL
);
CREATE INDEX IF NOT EXISTS idx_legacy_stage_doc ON legacy_archive_stage_lines(source, kind, doc_no);
CREATE TABLE IF NOT EXISTS legacy_import_runs (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  actor TEXT NOT NULL,
  mode TEXT NOT NULL,
  summary_json TEXT NOT NULL
);
`;
