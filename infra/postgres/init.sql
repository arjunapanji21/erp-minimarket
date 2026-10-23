-- Server-side schema mirrored by Electric shapes into local SQLite.

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  header TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  target TEXT NOT NULL,
  "limit" TEXT NOT NULL,
  reviewer TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at TIMESTAMPTZ
);

INSERT INTO documents (id, header, type, status, target, "limit", reviewer) VALUES
  ('1', 'Cover page', 'Cover page', 'In Process', '18', '5', 'Eddie Lake'),
  ('2', 'Table of contents', 'Table of contents', 'Done', '29', '24', 'Eddie Lake'),
  ('3', 'Executive summary', 'Narrative', 'Done', '10', '13', 'Eddie Lake'),
  ('4', 'Technical approach', 'Narrative', 'Done', '27', '23', 'Jamik Tashpulatov'),
  ('5', 'Design', 'Narrative', 'In Process', '2', '16', 'Jamik Tashpulatov')
ON CONFLICT (id) DO NOTHING;
