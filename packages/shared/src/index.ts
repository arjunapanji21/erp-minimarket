export * from './types'
export * from './electric'

/** Raw SQL schema applied on first open of the local SQLite database. */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  avatar_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY NOT NULL,
  header TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  target TEXT NOT NULL,
  "limit" TEXT NOT NULL,
  reviewer TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  synced_at TEXT
);

CREATE TABLE IF NOT EXISTS outbox (
  id TEXT PRIMARY KEY NOT NULL,
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('insert', 'update', 'delete')),
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  attempts INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(status);
CREATE INDEX IF NOT EXISTS idx_outbox_created ON outbox(created_at);
`

export const SEED_DOCUMENTS_SQL = `
INSERT OR IGNORE INTO documents (id, header, type, status, target, "limit", reviewer) VALUES
  ('1', 'Cover page', 'Cover page', 'In Process', '18', '5', 'Eddie Lake'),
  ('2', 'Table of contents', 'Table of contents', 'Done', '29', '24', 'Eddie Lake'),
  ('3', 'Executive summary', 'Narrative', 'Done', '10', '13', 'Eddie Lake'),
  ('4', 'Technical approach', 'Narrative', 'Done', '27', '23', 'Jamik Tashpulatov'),
  ('5', 'Design', 'Narrative', 'In Process', '2', '16', 'Jamik Tashpulatov'),
  ('6', 'Capabilities', 'Narrative', 'Not Started', '20', '8', 'Jamik Tashpulatov'),
  ('7', 'Integration with existing systems', 'Narrative', 'In Process', '19', '21', 'Jamik Tashpulatov'),
  ('8', 'Innovation and Advantages', 'Narrative', 'Done', '25', '26', 'Not Assigned'),
  ('9', 'Overview of EMR''s Innovative Solutions', 'Technical content', 'Done', '7', '23', 'Not Assigned'),
  ('10', 'Advanced Algorithms and Machine Learning', 'Narrative', 'Done', '30', '28', 'Not Assigned');
`
