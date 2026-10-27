import type { Database, SqlJsStatic } from 'sql.js'
import { SCHEMA_SQL, SEED_DOCUMENTS_SQL, type Document } from '@starter/shared'
import { isSeedBlank } from '@/lib/seed-profile'
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url'

const DB_KEY = 'offline-app-starter.sqlite'

let SQL: SqlJsStatic | null = null
let db: Database | null = null

type InitSqlJs = (config?: {
  locateFile?: (file: string) => string
}) => Promise<SqlJsStatic>

async function loadSqlJs(): Promise<SqlJsStatic> {
  // sql.js ships CJS/UMD — resolve default via Vite prebundle interop.
  const mod = (await import('sql.js')) as unknown as InitSqlJs | { default: InitSqlJs }
  const initSqlJs: InitSqlJs =
    typeof mod === 'function' ? mod : (mod as { default: InitSqlJs }).default
  if (typeof initSqlJs !== 'function') {
    throw new Error('Failed to load sql.js init function')
  }
  return initSqlJs({
    locateFile: (file: string) => (file.endsWith('.wasm') ? wasmUrl : file),
  })
}

function persist(database: Database) {
  try {
    const data = database.export()
    const buffer = Array.from(data)
    localStorage.setItem(DB_KEY, JSON.stringify(buffer))
  } catch {
    // localStorage may be unavailable (private mode / quota) — keep in-memory only
  }
}

function loadPersisted(SQLMod: SqlJsStatic): Database | null {
  const raw = localStorage.getItem(DB_KEY)
  if (!raw) return null
  try {
    const bytes = new Uint8Array(JSON.parse(raw) as number[])
    return new SQLMod.Database(bytes)
  } catch {
    return null
  }
}

export async function getDb(): Promise<Database> {
  if (db) return db

  SQL ??= await loadSqlJs()
  db = loadPersisted(SQL) ?? new SQL.Database()

  db.run(SCHEMA_SQL)

  // seedProfile blank: jangan inject dokumen demo
  if (!isSeedBlank()) {
    const count = db.exec('SELECT COUNT(*) AS c FROM documents')
    const existing = Number(count[0]?.values[0]?.[0] ?? 0)
    if (existing === 0) {
      db.run(SEED_DOCUMENTS_SQL)
    }
  }

  persist(db)
  return db
}

export function listDocuments(database: Database): Document[] {
  const result = database.exec(
    `SELECT id, header, type, status, target, "limit", reviewer, updated_at, synced_at
     FROM documents ORDER BY CAST(id AS INTEGER)`,
  )
  if (!result[0]) return []

  const { columns, values } = result[0]
  return values.map((row) => {
    const record: Record<string, unknown> = {}
    columns.forEach((col, i) => {
      record[col] = row[i]
    })
    return {
      id: String(record.id),
      header: String(record.header),
      type: String(record.type),
      status: String(record.status),
      target: String(record.target),
      limit: String(record.limit),
      reviewer: String(record.reviewer),
      updated_at: record.updated_at ? String(record.updated_at) : undefined,
      synced_at: record.synced_at ? String(record.synced_at) : null,
    }
  })
}

export function upsertDocuments(database: Database, docs: Document[]) {
  const stmt = database.prepare(
    `INSERT INTO documents (id, header, type, status, target, "limit", reviewer, synced_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(id) DO UPDATE SET
       header=excluded.header,
       type=excluded.type,
       status=excluded.status,
       target=excluded.target,
       "limit"=excluded."limit",
       reviewer=excluded.reviewer,
       synced_at=datetime('now'),
       updated_at=datetime('now')`,
  )

  for (const doc of docs) {
    stmt.run([
      doc.id,
      doc.header,
      doc.type,
      doc.status,
      doc.target,
      doc.limit,
      doc.reviewer,
    ])
  }
  stmt.free()
  persist(database)
}

export function setMeta(database: Database, key: string, value: string) {
  database.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [key, value])
  persist(database)
}

export function getMeta(database: Database, key: string): string | null {
  const result = database.exec('SELECT value FROM meta WHERE key = ?', [key])
  const value = result[0]?.values[0]?.[0]
  return value == null ? null : String(value)
}
