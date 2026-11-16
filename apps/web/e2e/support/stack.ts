/** Menyalakan API lokal (sidecar) dengan DB sementara + dist web, dan menanam data uji. */
import { spawn, type ChildProcess } from "node:child_process"
import { pbkdf2Sync, randomBytes } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { DatabaseSync } from "node:sqlite"

const here = dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = join(here, "..", "..", "..", "..")
const API_DIR = join(REPO_ROOT, "backends", "api")
const WEB_DIST = join(REPO_ROOT, "apps", "web", "dist")

export const OWNER = { username: "owner", password: "rahasia123" }

export type StackInfo = {
  base: string
  pid: number
  dir: string
  masterToken: string
  ownerSession: string
  claimCode: string
  skuCount: number
}

export type SeedOptions = { skuCount: number }

async function waitHealthy(base: string, child: ChildProcess) {
  const until = Date.now() + 20_000
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error("API berhenti saat start")
    try {
      if ((await fetch(`${base}/health`)).ok) return
    } catch {
      /* belum siap */
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error("API tidak siap")
}

function spawnApi(port: number, dbFile: string, code: string): ChildProcess {
  return spawn(process.execPath, [...(process.env.E2E_API_HEAP_MB ? [`--max-old-space-size=${process.env.E2E_API_HEAP_MB}`] : []), "dist/main.js"], {
    cwd: API_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      REQUIRE_DEVICE_TOKEN: "true",
      PAIRING_CODE: code,
      DATABASE_FILE: dbFile,
      DATABASE_KIND: "sqlite",
      KIT_WEB_DIST: WEB_DIST,
      MAX_PAIRED_DEVICES: "500",
    },
    stdio: ["ignore", "ignore", "ignore"],
    detached: false,
  })
}

async function json(base: string, method: string, path: string, token: string | null, body?: unknown, session?: string) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { "x-device-token": token } : {}),
      ...(session ? { "x-user-session": session } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let parsed: any = text
  try {
    parsed = text ? JSON.parse(text) : null
  } catch {
    /* teks */
  }
  return { status: res.status, body: parsed }
}

export function seedInventory(dbFile: string, count: number) {
  const db = new DatabaseSync(dbFile)
  db.exec("BEGIN")
  const ins = db.prepare(
    "INSERT INTO entities (collection, id, data, version, deleted_at, updated_at) VALUES ('inventory', ?, ?, 1, NULL, ?)",
  )
  for (let i = 0; i < count; i++) {
    const id = `sku-${i}`
    const now = new Date(Date.now() - (count - i) * 1000).toISOString()
    const row = {
      id, createdAt: now, updatedAt: now, version: 1, deletedAt: null, originDeviceId: "seed",
      sku: `SKU${String(i).padStart(6, "0")}`, barcode: `899${String(i).padStart(10, "0")}`,
      name: `Produk contoh nomor ${i}`, category: `Kategori ${i % 40}`, unit: "pcs", quantity: 50 + (i % 50),
      sellPrice: 1000 + (i % 500) * 100, status: "in_stock", lowStockThreshold: 5,
      conversions: [], imageUrl: "", images: [], showOnPublic: false, brand: "", description: "",
    }
    ins.run(id, JSON.stringify(row), now)
  }
  // Item stok tipis untuk uji oversell (stok hanya boleh berubah lewat penjualan/ledger, bukan PUT).
  const nowIso = new Date().toISOString()
  const low = {
    id: "sku-low", createdAt: nowIso, updatedAt: nowIso, version: 1, deletedAt: null, originDeviceId: "seed",
    sku: "LOW0001", barcode: "8990000099999", name: "Produk stok tipis", category: "Kategori 1", unit: "pcs", quantity: 1,
    sellPrice: 5000, status: "in_stock", lowStockThreshold: 5,
    conversions: [], imageUrl: "", images: [], showOnPublic: false, brand: "", description: "",
  }
  ins.run(low.id, JSON.stringify(low), nowIso)
  db.exec("COMMIT")
  db.close()
}

export async function startStack(opts: SeedOptions): Promise<{ info: StackInfo; child: ChildProcess }> {
  const dir = mkdtempSync(join(tmpdir(), "kit-e2e-"))
  const dbFile = join(dir, "e2e.db")
  const port = 25000 + Math.floor(Math.random() * 2000)
  const base = `http://127.0.0.1:${port}`
  const code = "M" + randomBytes(6).toString("hex")

  // Boot pertama membuat skema, lalu tanam katalog langsung ke SQLite.
  let child = spawnApi(port, dbFile, code)
  await waitHealthy(base, child)
  child.kill()
  await new Promise((r) => child.once("exit", r))
  if (process.env.E2E_CLIENT_DB) {
    // Opsi: pakai salinan DB hasil impor klien (VACUUM INTO = salinan konsisten termasuk WAL).
    for (const ext of ["", "-wal", "-shm"]) rmSync(dbFile + ext, { force: true })
    const src = new DatabaseSync(process.env.E2E_CLIENT_DB, { readOnly: true })
    src.exec(`VACUUM INTO '${dbFile.replace(/'/g, "''")}'`)
    src.close()
  } else {
    seedInventory(dbFile, opts.skuCount)
  }

  child = spawnApi(port, dbFile, code)
  await waitHealthy(base, child)

  const pair = await json(base, "POST", "/devices/pair", null, { code, name: "Master" })
  const masterToken = pair.body.token as string
  const salt = randomBytes(16).toString("hex")
  const hash = pbkdf2Sync(OWNER.password, Buffer.from(salt, "utf8"), 100_000, 32, "sha256").toString("hex")
  await json(base, "POST", "/collections/auth_accounts", masterToken, {
    id: "acc-owner", email: "owner@toko.id", username: OWNER.username, name: "Owner", role: "owner", salt, hash,
  })
  const verify = await json(base, "POST", "/auth/verify", masterToken, { login: OWNER.username, password: OWNER.password })
  const ownerSession = verify.body.sessionToken as string
  const reg = await json(base, "POST", "/devices/browser-registers", masterToken, { label: "Kasir E2E" }, ownerSession)
  if (reg.status >= 300) throw new Error(`browser-register gagal: ${reg.status} ${JSON.stringify(reg.body)}`)
  const claimCode = (reg.body.claimCode ?? reg.body.claim ?? reg.body.code) as string
  return {
    child,
    info: { base, pid: child.pid!, dir, masterToken, ownerSession, claimCode, skuCount: opts.skuCount },
  }
}

export function cleanupDir(dir: string) {
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {
    /* abaikan */
  }
}
