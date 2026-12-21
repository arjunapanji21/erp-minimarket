/**
 * Jembatan store lokal ↔ Nest `/collections/:name` (SQLite master).
 * Hydrate: Nest → localStorage.
 * Persist: delta (skip row tak berubah) + batch berurutan agar katalog besar tidak membanjiri API.
 */
import type { BaseEntity, Result } from "@starter/contracts"
import { getKitDataClient, prepareKitDataClient, resolveKitApiBaseUrl } from "@/lib/kit-data-client"
import {
  ensureLanDeviceToken,
  isLanSlaveDevice,
  loadLanDeviceId,
  loadLanDeviceToken,
} from "@/lib/lan-role-store"
import { lanUserSessionHeaders } from "@/lib/lan-user-session"
import { limitsSyncToCashierData } from "@/lib/sync-scope"
import { isCashierLiveCollection } from "@/lib/store-sync-policy"
import { storageBackendName } from "@/lib/big-storage"
import {
  applyOpToBase,
  BASE_META_KEYS,
  fieldHashes,
  hashValue,
  planSyncDirtyFromBase,
  planSyncFromBaseAsync,
  type AppendOnlyPolicy,
  type BaseSnapshot,
  type SyncOp,
  type SyncRow,
} from "@/lib/collection-sync-plan"
import {
  endHeavyWork,
  startHeavyWork,
  updateHeavyWork,
  yieldToUi,
} from "@/lib/heavy-work"
import {
  collectionPushScope,
  isForbiddenSyncError,
  isPurchaseCollection,
  isSlavePostingCollection,
  mayPushCollectionToMaster,
  opAllowedForScope,
  PURCHASE_MANAGER_REQUIRED,
} from "@/lib/collection-write-policy"
import { hasManagerLanSession } from "@/lib/lan-user-session"
import { markSyncFailing, markSyncHealthy } from "@/lib/sync-queue-status"
import { sendOpsInBatches, type SyncOpFailure } from "@/lib/collection-batch-send"
import {
  LEDGER_MAX_PAYLOAD_ROWS,
  ledgerAdd,
  ledgerConfirm,
  ledgerDrop,
  ledgerFail,
  ledgerSettleFull,
  updateCollectionSyncLedger,
  type LedgerIds,
} from "@/lib/collection-sync-ledger"
import { isStaleEpochMessage } from "@/lib/db-epoch"
import { guardStockTakingOps } from "@/lib/stock-taking-sync-guard"
import { snapshotsMayPush } from "@/lib/db-epoch-client"
import { onSnapshotGate, snapshotsMayDefer } from "@/lib/snapshot-push-gate"
import {
  inventoryUsesRowStorage,
  loadInventoryRows,
  persistInventoryRows,
  persistInventoryRowsFull,
  type InventoryPersistDirty,
} from "@/lib/inventory-row-storage"

/** Maks. op per batch (selaras maxSyncBatchSize kontrak / server). */
export const COLLECTION_SYNC_BATCH_SIZE = 100

/**
 * Batas byte JSON body per batch — di bawah default Nest ~100kb agar master lama
 * (belum naikkan KIT_HTTP_BODY_LIMIT) tidak 413 saat sync GRN/PO gemuk.
 * Setelah server 25mb, tetap berguna agar round-trip tidak membengkak.
 */
export const COLLECTION_SYNC_BATCH_MAX_BYTES = 80_000

function unwrapResult<T>(result: Result<T>, label: string): T {
  if (result.ok) return result.value
  throw new Error(`${label}: ${result.error.message}`)
}

export type CollectionEntity = BaseEntity & Record<string, unknown>

function deviceId(): string {
  return loadLanDeviceId() ?? "master-local"
}

function nowIso(): string {
  return new Date().toISOString()
}

/* ── Basis 3-arah (B06) ──────────────────────────────────────────────
 * Simpan sidik per-field dari data server terakhir yang dilihat perangkat ini.
 * Saat sync, hanya field yang benar-benar diubah lokal yang dikirim, dan hanya
 * baris yang dulu dikenal lalu dihapus lokal yang di-remove. Dengan begitu
 * snapshot lokal yang basi tidak menimpa perubahan perangkat lain.
 * Logika murni ada di collection-sync-plan.ts (diuji di Node).
 */
function baseKey(name: string): string {
  return `starter.bridge.base.${name}`
}

export function loadBase(name: string): BaseSnapshot | null {
  try {
    const raw = localStorage.getItem(baseKey(name))
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" ? (parsed as BaseSnapshot) : null
  } catch {
    return null
  }
}

function saveBase(name: string, base: BaseSnapshot): void {
  try {
    localStorage.setItem(baseKey(name), JSON.stringify(base))
  } catch {
    /* kuota penuh — sync tetap jalan dengan perilaku lama */
  }
}

/** Simpan basis hasil perubahan inkremental dari master (live refresh). */
export function saveServerBase(name: string, base: BaseSnapshot): void {
  saveBase(name, base)
}

/**
 * Catat data server terbaru sebagai basis merge (dipanggil setelah hydrate).
 * `merge`: update/tambah id dari `rows` tanpa membuang id lain (hydrate terbatas).
 */
export function rememberServerBase(
  name: string,
  rows: Array<Record<string, unknown>>,
  opts?: { merge?: boolean },
): void {
  const base: BaseSnapshot = opts?.merge ? { ...(loadBase(name) ?? {}) } : {}
  for (const row of rows) {
    if (typeof row.id !== "string" || !row.id) continue
    if (row.deletedAt) {
      if (opts?.merge) delete base[row.id]
      continue
    }
    base[row.id] = fieldHashes(row)
  }
  saveBase(name, base)
}

/**
 * Sama seperti rememberServerBase, tetapi yield tiap chunk agar hydrate katalog
 * besar tidak memblok UI saat hash field (Phase 3).
 */
export async function rememberServerBaseAsync(
  name: string,
  rows: Array<Record<string, unknown>>,
  opts?: { merge?: boolean; chunkSize?: number },
): Promise<void> {
  const chunk = Math.max(50, opts?.chunkSize ?? 250)
  const base: BaseSnapshot = opts?.merge ? { ...(loadBase(name) ?? {}) } : {}
  const { yieldEvery } = await import("@/lib/heavy-work")
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    if (typeof row.id !== "string" || !row.id) continue
    if (row.deletedAt) {
      if (opts?.merge) delete base[row.id]
    } else {
      base[row.id] = fieldHashes(row)
    }
    await yieldEvery(i + 1, chunk)
  }
  saveBase(name, base)
}

/** Bandingkan payload domain (abaikan metadata BaseEntity yang sering berubah di server). */
function domainFingerprint(row: Record<string, unknown>): string {
  const {
    createdAt: _c,
    updatedAt: _u,
    version: _v,
    deletedAt: _d,
    originDeviceId: _o,
    id: _id,
    ...rest
  } = row
  const keys = Object.keys(rest).sort()
  const normalized: Record<string, unknown> = {}
  for (const key of keys) normalized[key] = rest[key]
  return JSON.stringify(normalized)
}

/** Halaman default — lebih kecil dari 1000 agar WebView tidak OOM/timeout di katalog impor. */
export const HYDRATE_PAGE_SIZE = 500
/** Fallback bila halaman 500 gagal (retry dengan potongan lebih kecil). */
export const HYDRATE_PAGE_SIZE_FALLBACK = 200
const HYDRATE_PAGE_RETRIES = 3

export type HydrateCollectionOpts = {
  /** Hanya N baris terbaru (log/riwayat). */
  limit?: number
  /** Paksa ukuran halaman (uji / catch-up agresif). */
  pageSize?: number
  /**
   * Dipanggil setelah tiap halaman sukses (akumulasi sudah termasuk halaman ini).
   * Dipakai untuk menulis cache progresif supaya crash di tengah tidak meninggalkan 0.
   */
  onPage?: (page: CollectionEntity[], accumulated: CollectionEntity[]) => void | Promise<void>
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

type HydrateListRepo = {
  list: (query?: {
    includeDeleted?: boolean
    includeSecrets?: boolean
    limit?: number
    offset?: number
    order?: "asc" | "desc"
    skipCount?: boolean
  }) => Promise<CollectionEntity[]>
}

async function listHydratePage(
  repo: HydrateListRepo,
  args: {
    includeSecrets: boolean
    limit: number
    offset?: number
    order: "asc" | "desc"
  },
): Promise<CollectionEntity[]> {
  let lastError: unknown
  for (let attempt = 0; attempt < HYDRATE_PAGE_RETRIES; attempt++) {
    try {
      const page = await repo.list({
        includeDeleted: false,
        includeSecrets: args.includeSecrets,
        limit: args.limit,
        offset: args.offset,
        order: args.order,
        skipCount: true,
      })
      if (!Array.isArray(page)) throw new Error("respons list bukan array")
      return page
    } catch (error) {
      lastError = error
      await yieldToUi()
      await sleepMs(150 * (attempt + 1))
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError ?? "list gagal"))
}

/**
 * Permintaan baca identik yang datang berdekatan (mis. beberapa komponen/gate memeriksa kesehatan sinkron
 * saat muat halaman) berbagi satu hasil selama 250 ms sejak permintaan dimulai. Dikosongkan setiap kali
 * hydrate koleksi selesai, supaya pemeriksaan sesudahnya tidak menerima angka basi.
 */
const SHARE_WINDOW_MS = 250
const sharedReads = new Map<string, { startedAt: number; promise: Promise<unknown> }>()
export function invalidateSharedReads(): void {
  sharedReads.clear()
}
export function shareRead<T>(key: string, run: () => Promise<T>): Promise<T> {
  const hit = sharedReads.get(key)
  if (hit && Date.now() - hit.startedAt < SHARE_WINDOW_MS) return hit.promise as Promise<T>
  const entry = { startedAt: Date.now(), promise: undefined as unknown as Promise<unknown> }
  // Kegagalan tidak dipakai ulang.
  entry.promise = run().catch((error) => {
    if (sharedReads.get(key) === entry) sharedReads.delete(key)
    throw error
  })
  sharedReads.set(key, entry)
  return entry.promise as Promise<T>
}

/**
 * Baca X-Total-Count Nest (limit=1) — dipakai menolak unduhan kosong saat Nest penuh.
 */
export function peekCollectionTotal(name: string): Promise<number | null> {
  return shareRead(`total:${name}`, () => peekCollectionTotalNow(name))
}

async function peekCollectionTotalNow(name: string): Promise<number | null> {
  const api = resolveKitApiBaseUrl()
  if (!api) return null
  try {
    const token = (await ensureLanDeviceToken().catch(() => null)) ?? loadLanDeviceToken()
    const res = await fetch(`${api}/collections/${encodeURIComponent(name)}?limit=1`, {
      headers: token
        ? { "x-device-token": token, ...lanUserSessionHeaders() }
        : { ...lanUserSessionHeaders() },
      cache: "no-store",
    })
    if (!res.ok) return null
    const header = res.headers.get("X-Total-Count")
    if (header == null || header === "") return null
    const n = Number(header)
    return Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

/**
 * Jumlah banyak koleksi dalam satu request (`GET /collections/_counts`).
 * Master lama tanpa rute ini → `null` (pemanggil jatuh ke `peekCollectionTotal` per koleksi).
 */
export function peekCollectionTotals(names: readonly string[]): Promise<Record<string, number> | null> {
  if (names.length === 0) return Promise.resolve(null)
  return shareRead(`totals:${names.join(",")}`, () => peekCollectionTotalsNow(names))
}

async function peekCollectionTotalsNow(names: readonly string[]): Promise<Record<string, number> | null> {
  const api = resolveKitApiBaseUrl()
  if (!api || names.length === 0) return null
  try {
    const token = (await ensureLanDeviceToken().catch(() => null)) ?? loadLanDeviceToken()
    const res = await fetch(`${api}/collections/_counts?names=${encodeURIComponent(names.join(","))}`, {
      headers: token ? { "x-device-token": token, ...lanUserSessionHeaders() } : { ...lanUserSessionHeaders() },
      cache: "no-store",
    })
    if (!res.ok) return null
    const body = (await res.json()) as { counts?: Record<string, unknown> }
    if (!body || typeof body.counts !== "object" || body.counts == null) return null
    const out: Record<string, number> = {}
    for (const [k, v] of Object.entries(body.counts)) if (typeof v === "number" && Number.isFinite(v)) out[k] = v
    return out
  } catch {
    return null
  }
}

/**
 * Ambil semua row hidup dari koleksi Nest (berhalaman agar LAN/katalog besar
 * tidak timeout satu request dan UI sempat bernapas).
 * `null` = gagal jaringan — biarkan cache lokal (jangan tulis kosong).
 *
 * Mitigasi impor besar: retry per halaman, fallback page size lebih kecil,
 * dan callback onPage untuk tulis cache progresif.
 */
export async function hydrateCollection(
  name: string,
  opts: HydrateCollectionOpts = {},
): Promise<CollectionEntity[] | null> {
  try {
    await prepareKitDataClient()
    const repo = getKitDataClient().collection<CollectionEntity>(name)
    const includeSecrets = name === "auth_accounts" && !isLanSlaveDevice()
    // Koleksi log besar: hanya N baris terbaru (sisanya via "muat lebih banyak").
    if (opts.limit) {
      return await listHydratePage(repo, {
        includeSecrets,
        limit: opts.limit,
        order: "desc",
      })
    }

    const pageSizes = opts.pageSize
      ? [opts.pageSize]
      : [HYDRATE_PAGE_SIZE, HYDRATE_PAGE_SIZE_FALLBACK]

    let lastError: unknown
    for (const pageSize of pageSizes) {
      try {
        const all: CollectionEntity[] = []
        for (let offset = 0; ; offset += pageSize) {
          if (limitsSyncToCashierData() && !isCashierLiveCollection(name)) return null
          const page = await listHydratePage(repo, {
            includeSecrets,
            limit: pageSize,
            offset,
            order: "asc",
          })
          if (page.length === 0) break
          all.push(...page)
          if (opts.onPage) await opts.onPage(page, all)
          if (page.length < pageSize) break
          await yieldToUi()
        }
        return all
      } catch (error) {
        lastError = error
        console.warn(
          `[collection-bridge] hydrate ${name} pageSize=${pageSize} gagal — coba ukuran lebih kecil:`,
          error,
        )
      }
    }
    console.warn(`[collection-bridge] hydrate ${name} gagal:`, lastError)
    return null
  } catch (error) {
    console.warn(`[collection-bridge] hydrate ${name} gagal:`, error)
    return null
  }
}

export type CollectionDirtyHint = {
  upsertIds?: string[]
  deletedIds?: string[]
}

type SyncOptions = {
  appendOnly?: AppendOnlyPolicy
  dirty?: CollectionDirtyHint
}

/** Dirty-set per koleksi — digabung lintas schedule yang di-coalesce. */
const collectionDirty = new Map<
  string,
  { upsertIds: Set<string>; deletedIds: Set<string> }
>()

export function markCollectionDirty(
  name: string,
  hint: CollectionDirtyHint,
): void {
  let entry = collectionDirty.get(name)
  if (!entry) {
    entry = { upsertIds: new Set(), deletedIds: new Set() }
    collectionDirty.set(name, entry)
  }
  for (const id of hint.upsertIds ?? []) {
    if (!id) continue
    entry.upsertIds.add(id)
    entry.deletedIds.delete(id)
  }
  for (const id of hint.deletedIds ?? []) {
    if (!id) continue
    entry.deletedIds.add(id)
    entry.upsertIds.delete(id)
  }
}

function takeCollectionDirty(name: string): CollectionDirtyHint | null {
  const entry = collectionDirty.get(name)
  if (!entry) return null
  if (entry.upsertIds.size === 0 && entry.deletedIds.size === 0) return null
  const hint: CollectionDirtyHint = {
    upsertIds: [...entry.upsertIds],
    deletedIds: [...entry.deletedIds],
  }
  collectionDirty.delete(name)
  return hint
}

/** Kembalikan dirty yang gagal terkirim agar sync ulang tetap O(dirty). */
function restoreCollectionDirty(name: string, hint: CollectionDirtyHint | null): void {
  if (!hint) return
  markCollectionDirty(name, hint)
}

function repoFor(name: string) {
  return getKitDataClient().collection<CollectionEntity>(name)
}
type CollectionRepo = ReturnType<typeof repoFor>

function toBatchPayload(op: SyncOp):
  | { kind: "create"; body: CollectionEntity }
  | { kind: "update"; id: string; body: Record<string, unknown> }
  | { kind: "remove"; id: string } {
  if (op.kind === "create") {
    const { id, ...rest } = op.row
    return {
      kind: "create",
      body: {
        id,
        createdAt: typeof rest.createdAt === "string" ? rest.createdAt : nowIso(),
        updatedAt: typeof rest.updatedAt === "string" ? rest.updatedAt : nowIso(),
        version: typeof rest.version === "number" ? rest.version : 1,
        deletedAt: null,
        originDeviceId: deviceId(),
        ...rest,
      } as CollectionEntity,
    }
  }
  if (op.kind === "update") return { kind: "update", id: op.id, body: op.patch }
  return { kind: "remove", id: op.id }
}

/** Pecah ops agar tiap POST /batch ≤ maxBytes (estimasi JSON) dan ≤ maxCount. */
export function chunkSyncOpsByPayloadSize(
  ops: SyncOp[],
  maxCount: number = COLLECTION_SYNC_BATCH_SIZE,
  maxBytes: number = COLLECTION_SYNC_BATCH_MAX_BYTES,
): SyncOp[][] {
  if (ops.length === 0) return []
  const out: SyncOp[][] = []
  let current: SyncOp[] = []
  let currentBytes = 11 // {"ops":[]}
  for (const op of ops) {
    const piece = JSON.stringify(toBatchPayload(op))
    const add = piece.length + (current.length > 0 ? 1 : 0)
    if (
      current.length > 0 &&
      (current.length >= maxCount || currentBytes + add > maxBytes)
    ) {
      out.push(current)
      current = []
      currentBytes = 11
    }
    current.push(op)
    currentBytes += add
  }
  if (current.length) out.push(current)
  return out
}

function isPayloadTooLargeError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "")
  return /\b413\b/.test(msg) || /payload too large/i.test(msg)
}

async function executeOpsSequential(
  name: string,
  repo: CollectionRepo,
  ops: SyncOp[],
  base: BaseSnapshot,
): Promise<void> {
  for (const op of ops) {
    if (op.kind === "create") {
      const payload = toBatchPayload(op)
      if (payload.kind !== "create") continue
      unwrapResult(await repo.create(payload.body), `create ${name}/${payload.body.id}`)
    } else if (op.kind === "update") {
      let result = await repo.update(op.id, op.patch)
      if (!result.ok && result.error.code === "not-found") {
        const current = await repo.getById(op.id)
        result = current
          ? await repo.update(op.id, { ...op.patch, deletedAt: null })
          : await repo.create({ id: op.id, ...op.patch, originDeviceId: deviceId() } as CollectionEntity)
      }
      unwrapResult(result, `update ${name}/${op.id}`)
    } else {
      const result = await repo.remove(op.id)
      if (!result.ok && result.error.code !== "not-found") unwrapResult(result, `remove ${name}/${op.id}`)
    }
    applyOpToBase(base, op)
  }
}

function syncOpId(op: SyncOp): string {
  return op.kind === "create" ? op.row.id : op.id
}

/**
 * Sends ops in batches (see collection-batch-send.ts). A row the master refuses does not hold
 * back the others: accepted rows are recorded in `base`, refused rows are returned with the
 * master's reason and planned again on the next sync. Network / epoch errors still abort.
 */
async function executeOps(
  name: string,
  repo: CollectionRepo,
  ops: SyncOp[],
  base: BaseSnapshot,
  opts?: { onProgress?: (done: number, total: number) => void },
): Promise<SyncOpFailure[]> {
  const applyBatch =
    "applyBatch" in repo && typeof (repo as { applyBatch?: unknown }).applyBatch === "function"
      ? (
          repo as CollectionRepo & {
            applyBatch: (
              batchOps: ReturnType<typeof toBatchPayload>[],
            ) => Promise<Result<{ results: Array<{ ok: boolean; error?: string }> }> | null>
          }
        ).applyBatch.bind(repo)
      : null

  let done = 0
  return sendOpsInBatches(chunkSyncOpsByPayloadSize(ops), {
    send: async (batch) => {
      if (!applyBatch) return null
      const batchResult = await applyBatch(batch.map(toBatchPayload))
      // Server lama tanpa endpoint batch → fallback (null).
      return batchResult === null ? null : unwrapResult(batchResult, `batch ${name}`)
    },
    sendSequential: (batch) => executeOpsSequential(name, repo, batch, base),
    onAccepted: (op) => applyOpToBase(base, op),
    idOf: syncOpId,
    isCreate: (op) => op.kind === "create",
    // 413: belah dua (atau fallback 1-per-1) — master lama dengan limit 100kb.
    isTooLarge: isPayloadTooLargeError,
    isForbidden: (error) =>
      isForbiddenSyncError(error) && !isStaleEpochMessage(error instanceof Error ? error.message : String(error)),
    isLoginWide: isLoginWideRefusal,
    afterBatch: async (sent) => {
      done += sent
      opts?.onProgress?.(done, ops.length)
      await yieldToUi()
    },
  })
}

/** Refusals that apply to every row of this login (purchases / stock without a verified login). */
function isLoginWideRefusal(message: string): boolean {
  return /Pembelian \(PO\/GR\)/.test(message) || /wajib login/i.test(message)
}

/** Jalur lama (belum ada basis): bandingkan dengan daftar server (berhalaman). */
async function planAgainstServer(
  name: string,
  repo: CollectionRepo,
  rows: SyncRow[],
  base: BaseSnapshot | null,
): Promise<{ ops: SyncOp[]; base: BaseSnapshot }> {
  const includeSecrets = name === "auth_accounts" && !isLanSlaveDevice()
  const existing: CollectionEntity[] = []
  try {
    for (let offset = 0; ; offset += HYDRATE_PAGE_SIZE) {
      const page = await repo.list({
        includeDeleted: true,
        includeSecrets,
        limit: HYDRATE_PAGE_SIZE,
        offset,
        order: "asc",
      })
      if (!Array.isArray(page) || page.length === 0) break
      existing.push(...page)
      if (page.length < HYDRATE_PAGE_SIZE) break
      await yieldToUi()
    }
  } catch (error) {
    // A cashier login may post purchases but not read the master's list back: send this PC's
    // rows as creates (the master treats a create of a known id as an idempotent replay).
    if (!(isLanSlaveDevice() && isSlavePostingCollection(name) && isForbiddenSyncError(error))) throw error
    existing.length = 0
  }
  const byId = new Map(existing.map((row) => [row.id, row]))
  const ops: SyncOp[] = []
  // Basis awal = keadaan server sekarang (agar sync berikutnya cukup dari basis).
  const serverBase: BaseSnapshot = {}
  for (const row of existing) if (!row.deletedAt) serverBase[row.id] = fieldHashes(row)
  for (const row of rows) {
    const { id, version: _version, ...rest } = row
    const prev = byId.get(id)
    const domain =
      name === "inventory" && prev && !prev.deletedAt
        ? (() => {
            const { quantity: _q, ...meta } = rest as Record<string, unknown> & { quantity?: unknown }
            return meta
          })()
        : rest
    if (prev && !prev.deletedAt) {
      const known = base?.[id]
      let patch: Record<string, unknown> = domain
      if (known) {
        patch = {}
        for (const [key, value] of Object.entries(domain)) {
          if (BASE_META_KEYS.has(key)) continue
          if (known[key] !== hashValue(value)) patch[key] = value
        }
        if (Object.keys(patch).length === 0) continue
      }
      if (domainFingerprint({ ...prev, ...patch, id }) === domainFingerprint(prev)) continue
      ops.push({ kind: "update", id, patch })
    } else if (prev?.deletedAt) {
      const known = base?.[id]
      const changedLocally =
        !known || Object.entries(domain).some(([k, v]) => !BASE_META_KEYS.has(k) && known[k] !== hashValue(v))
      if (changedLocally) ops.push({ kind: "update", id, patch: { ...domain, deletedAt: null } })
    } else {
      ops.push({ kind: "create", row })
    }
  }
  // Tanpa basis, perangkat ini tidak tahu baris mana yang ia hapus → tidak ada remove.
  return { ops, base: { ...serverBase, ...(base ?? {}) } }
}

export type CollectionSyncOutcome = "ok" | "failed" | "skipped"

/**
 * Sync snapshot lokal → Nest:
 * - ada basis: rencana dihitung lokal (tanpa GET seluruh koleksi) — B31
 * - append-only (log): baris yang dipangkas lokal TIDAK dihapus di master
 * - batch `COLLECTION_SYNC_BATCH_SIZE`, diserialkan per koleksi
 * - slave kasir: koleksi di luar allow-list E14 di-skip (hindari toast 403)
 */
const HELD_FOR_MANAGER =
  "Menunggu login Admin, Pemilik, atau Manager di PC ini — perubahan ini tidak bisa dikirim dengan login kasir."

/**
 * Durable pending ledger, every role: a change saved on the master PC but not yet confirmed by its
 * own local server (PC switched off, API still starting) is re-sent on the next sync tick instead of
 * being lost to the next full hydrate. A slave does not get a second queue: the ledger is keyed by
 * collection and id, so tracking the same ids twice is a no-op (ledgerAdd is idempotent).
 */
function trackLedger(fn: Parameters<typeof updateCollectionSyncLedger>[0]): void {
  updateCollectionSyncLedger(fn)
}

/**
 * Rows the server just accepted outside the outbox (collection-direct.ts): make them the new base so
 * the next sync does not plan them again. Without an existing base nothing is written: a base holding
 * only these rows would make the next sync create every other local row (overwriting server values).
 */
export function adoptCommittedRows(
  name: string,
  change: { upserts?: ReadonlyArray<Record<string, unknown>>; deletes?: readonly string[] },
): void {
  const base = loadBase(name)
  if (!base) return
  for (const row of change.upserts ?? []) {
    if (typeof row.id === "string" && row.id) base[row.id] = fieldHashes(row)
  }
  for (const id of change.deletes ?? []) delete base[id]
  saveBase(name, base)
}

function opIdsOf(ops: readonly SyncOp[], rows?: readonly SyncRow[]): LedgerIds {
  const upsertIds = ops.filter((op) => op.kind !== "remove").map(syncOpId)
  const ids: LedgerIds = { upsertIds, deletedIds: ops.filter((op) => op.kind === "remove").map(syncOpId) }
  // Isi baris ikut dicatat (bukan hanya id) supaya input yang belum sampai ke master tahan unduh ulang.
  if (rows && upsertIds.length > 0 && upsertIds.length <= LEDGER_MAX_PAYLOAD_ROWS) {
    const wanted = new Set(upsertIds)
    const payloads: Record<string, Record<string, unknown>> = {}
    for (const row of rows) {
      const id = String((row as { id?: unknown }).id ?? "")
      if (wanted.has(id)) payloads[id] = row as Record<string, unknown>
    }
    if (Object.keys(payloads).length > 0) ids.rows = payloads
  }
  return ids
}

/** Purchase rows on a cashier PC without an owner/admin/manager login: held, retried later. */
function isHeldPurchase(name: string): boolean {
  return isLanSlaveDevice() && isPurchaseCollection(name)
}

export async function syncCollectionSnapshot(
  name: string,
  rows: SyncRow[],
  options: SyncOptions = {},
): Promise<CollectionSyncOutcome> {
  // Held purchases (cashier login) are still planned locally so the ledger lists exactly which
  // rows wait for a manager login; nothing is sent (scope "none" holds every op).
  if (!mayPushCollectionToMaster(name) && !isHeldPurchase(name)) return "skipped"

  const heavy =
    rows.length >= 400
      ? startHeavyWork({
          id: `sync-${name}`,
          title: `Sinkron ${name}`,
          detail: `Menyiapkan ${rows.length.toLocaleString("id-ID")} baris ke master…`,
          percent: 0,
        })
      : null
  // Ambil dirty sebelum try agar bisa di-restore di catch bila sync gagal.
  const queuedDirty = takeCollectionDirty(name)
  const dirtyHint = queuedDirty ?? options.dirty ?? null
  const dirtyUpserts = dirtyHint?.upsertIds?.filter(Boolean) ?? []
  const dirtyDeletes = dirtyHint?.deletedIds?.filter(Boolean) ?? []
  try {
    await prepareKitDataClient()
    const repo = getKitDataClient().collection<CollectionEntity>(name)
    const base = loadBase(name)
    // Jaring pengaman: cache lokal kosong + basis server penuh = jangan mass-delete Nest
    // (terjadi setelah drop epoch / gagal hydrate menulis cache).
    if (rows.length === 0 && base && Object.keys(base).length > 0) {
      console.warn(
        `[collection-bridge] menolak sync kosong ${name} — akan menghapus ${Object.keys(base).length} baris di master`,
      )
      if (heavy) endHeavyWork(heavy)
      restoreCollectionDirty(name, dirtyHint)
      return "skipped"
    }
    let ops: SyncOp[]
    let plannedBase: BaseSnapshot
    const useDirtyPlan =
      Boolean(base) && (dirtyUpserts.length > 0 || dirtyDeletes.length > 0)
    if (base && useDirtyPlan) {
      if (heavy) {
        updateHeavyWork(heavy, {
          detail: `Menghitung ${dirtyUpserts.length + dirtyDeletes.length} perubahan lokal…`,
          percent: 5,
        })
      }
      const rowsById = new Map<string, SyncRow>()
      for (const row of rows) {
        if (row?.id) rowsById.set(row.id, row)
      }
      ops = planSyncDirtyFromBase({
        collection: name,
        rowsById,
        base,
        upsertIds: dirtyUpserts,
        deletedIds: dirtyDeletes,
        appendOnly: options.appendOnly,
      })
      plannedBase = base
    } else if (base) {
      if (heavy) {
        updateHeavyWork(heavy, {
          detail: `Menghitung perubahan lokal (${rows.length.toLocaleString("id-ID")} baris)…`,
          percent: 5,
        })
      }
      ops = await planSyncFromBaseAsync(
        { collection: name, rows, base, appendOnly: options.appendOnly },
        {
          yieldFn: yieldToUi,
          onProgress: (done, total) => {
            if (!heavy || total <= 0) return
            updateHeavyWork(heavy, {
              detail: `Menghitung perubahan… ${done.toLocaleString("id-ID")}/${total.toLocaleString("id-ID")}`,
              percent: 5 + Math.round((done / total) * 25),
            })
          },
        },
      )
      plannedBase = base
    } else {
      if (heavy) {
        updateHeavyWork(heavy, {
          detail: "Membandingkan dengan data master…",
          percent: 10,
        })
      }
      const planned = await planAgainstServer(name, repo, rows, base)
      ops = planned.ops
      plannedBase = planned.base
      await yieldToUi()
    }
    // Stok opname: hitungan berjalan lewat event (stock-count-queue); sinkron koleksi tidak menulis ulang `lines`.
    if (name === "stock_taking") ops = guardStockTakingOps(name, ops, new Map(rows.map((r) => [r.id, r])))
    // Slave: every planned row is on the durable ledger until the master confirms it.
    trackLedger((l) => ledgerAdd(l, name, opIdsOf(ops, rows), Date.now()))
    // Cashier login: purchasing ops it may send (deletes / item edits stay manager-only and are
    // planned again on a later sync, not discarded).
    const scope = collectionPushScope(name)
    const ctx = { slave: isLanSlaveDevice(), manager: hasManagerLanSession(), collection: name }
    const held: SyncOp[] = []
    ops = ops.filter((op) => {
      const allowed = opAllowedForScope(op.kind === "update" ? { kind: op.kind, patch: op.patch } : { kind: op.kind }, scope, ctx)
      if (!allowed) held.push(op)
      return allowed
    })
    // Held edits stay listed (with why); held deletes are not this PC's data to report.
    const heldUpserts = held.filter((op) => op.kind !== "remove").map(syncOpId)
    const settle = (failures: SyncOpFailure[]) =>
      trackLedger((l) => {
        const keep = [...heldUpserts, ...failures.map((f) => f.id)]
        const keepSet = new Set(keep)
        let next = useDirtyPlan
          ? ledgerConfirm(l, name, [...dirtyUpserts, ...dirtyDeletes, ...ops.map(syncOpId)].filter((id) => !keepSet.has(id)))
          : ledgerSettleFull(l, name, keep)
        // Held deletes are not tracked: drop them if an earlier plan put them on the ledger.
        next = ledgerConfirm(next, name, held.filter((op) => op.kind === "remove").map(syncOpId))
        if (heldUpserts.length > 0) {
          next = ledgerFail(next, name, isPurchaseCollection(name) ? PURCHASE_MANAGER_REQUIRED : HELD_FOR_MANAGER, Date.now())
        }
        if (failures.length > 0) next = ledgerFail(next, name, failures[0]!.error, Date.now(), failures)
        return next
      })
    if (ops.length === 0 && base) {
      settle([])
      if (heavy) endHeavyWork(heavy)
      // Purchases waiting for a manager login keep retrying (and stay on the banner).
      return scope === "none" && heldUpserts.length > 0 ? "failed" : "ok"
    }
    if (heavy) {
      updateHeavyWork(heavy, {
        detail: `Mengirim ${ops.length.toLocaleString("id-ID")} perubahan ke master…`,
        percent: 35,
      })
    }
    const nextBase: BaseSnapshot = { ...plannedBase }
    let failures: SyncOpFailure[] = []
    try {
      failures = await executeOps(name, repo, ops, nextBase, {
        onProgress: (done, total) => {
          if (!heavy || total <= 0) return
          updateHeavyWork(heavy, {
            detail: `Mengirim ke master… ${done.toLocaleString("id-ID")}/${total.toLocaleString("id-ID")}`,
            percent: 35 + Math.round((done / total) * 60),
          })
        },
      })
    } finally {
      // Simpan kemajuan parsial juga agar op sukses tidak diulang.
      saveBase(name, nextBase)
    }
    settle(failures)
    if (failures.length > 0) {
      // Accepted rows are in; refused rows stay queued and listed with the master's reason.
      const more = failures.length > 1 ? ` (+${failures.length - 1} baris lain)` : ""
      throw new Error(`batch ${name}: ${failures[0]!.error}${more}`)
    }
    if (heavy) {
      endHeavyWork(heavy, {
        ok: true,
        title: `Sinkron ${name} selesai`,
        detail: `${ops.length.toLocaleString("id-ID")} perubahan terkirim.`,
      })
    }
    return "ok"
  } catch (error) {
    console.warn(`[collection-bridge] sync ${name} gagal:`, error)
    if (heavy) {
      endHeavyWork(heavy, {
        ok: false,
        title: `Sinkron ${name} gagal`,
        detail: error instanceof Error ? error.message : String(error),
      })
    }
    // 403 kebijakan / 413 payload: jangan retry tanpa perubahan (spam log setiap 15 dtk).
    // 413 sudah dipecah di executeOps; bila tetap gagal → one-click "Perbaiki sync GRN".
    const message = error instanceof Error ? error.message : String(error)
    if (isStaleEpochMessage(message)) {
      // Master database was restored: by design the old local snapshot is not pushed again.
      trackLedger((l) => ledgerDrop(l, name))
      forgetPendingSync(name)
      const { reconcileDbEpochFromMaster } = await import("@/lib/db-epoch-client")
      await reconcileDbEpochFromMaster()
      return "skipped"
    }
    trackLedger((l) => ledgerFail(l, name, message, Date.now()))
    // Stock / purchasing from a cashier PC is never dropped: keep it queued and retry (no master
    // login yet, manager session expired, or a master not updated yet).
    if (isForbiddenSyncError(error) && isLanSlaveDevice() && (isSlavePostingCollection(name) || isPurchaseCollection(name))) {
      restoreCollectionDirty(name, dirtyHint)
      return "failed"
    }
    if (isForbiddenSyncError(error) || isPayloadTooLargeError(error)) {
      // Kebijakan/payload: jangan retry dirty yang sama tanpa perubahan.
      return "skipped"
    }
    // Dirty sudah di-take; kembalikan agar retry tetap O(dirty).
    restoreCollectionDirty(name, dirtyHint)
    return "failed"
  }
}

/* Antrian per koleksi: satu sync berjalan, perubahan berikutnya digabung (snapshot terbaru menang).
 * Gagal (master offline) → coba lagi otomatis dengan snapshot TERBARU, bukan snapshot lama. */
const SYNC_RETRY_MS = 15_000
const syncRunning = new Map<string, Promise<void>>()
const syncPending = new Map<string, { rows: SyncRow[]; options: SyncOptions }>()
const syncLatest = new Map<string, { rows: SyncRow[]; options: SyncOptions }>()
const syncRetry = new Map<string, ReturnType<typeof setTimeout>>()

/** A send for this collection is running, waiting, or scheduled to retry in this session. */
export function isCollectionSyncQueued(name: string): boolean {
  return syncRunning.has(name) || syncPending.has(name) || syncRetry.has(name)
}

function forgetPendingSync(name: string): void {
  markSyncHealthy(name)
  syncPending.delete(name)
  syncLatest.delete(name)
  collectionDirty.delete(name)
}

/**
 * Saved before the master's epoch was checked (boot; on the master PC the API may still be
 * starting). Sent when the gate first opens; dropped on restore/import (gate blocked).
 * Used to be dropped silently: edits made right after a cold boot never reached Nest and the
 * next full hydrate put the old values back.
 */
const deferredSyncs = new Map<string, { rows: SyncRow[]; appendOnly?: AppendOnlyPolicy }>()

onSnapshotGate((event) => {
  const held = [...deferredSyncs.entries()]
  deferredSyncs.clear()
  if (event !== "release") return
  // Full plan against the base (no dirty hint): covers every change held, not only the last one.
  for (const [name, next] of held) void scheduleCollectionSync(name, next.rows, { appendOnly: next.appendOnly })
})

export function scheduleCollectionSync(name: string, rows: SyncRow[], options: SyncOptions = {}): Promise<void> {
  // Epoch master lebih baru (baru dipulihkan): jangan dorong snapshot lama.
  if (!snapshotsMayPush()) {
    if (snapshotsMayDefer()) deferredSyncs.set(name, { rows, appendOnly: options.appendOnly })
    return Promise.resolve()
  }
  // E14: jangan antre push yang pasti ditolak (mis. gl dari kasir slave). Purchases made on this
  // PC stay queued until an owner/admin/manager is logged in again (never dropped).
  if (!mayPushCollectionToMaster(name) && !isHeldPurchase(name)) {
    syncPending.delete(name)
    syncLatest.delete(name)
    collectionDirty.delete(name)
    markSyncHealthy(name)
    const timer = syncRetry.get(name)
    if (timer) {
      clearTimeout(timer)
      syncRetry.delete(name)
    }
    return Promise.resolve()
  }
  if (options.dirty) {
    markCollectionDirty(name, options.dirty)
    // Survives closing the app: re-sent by resumePendingCollectionSyncs on the next tick/boot.
    const dirty = options.dirty
    trackLedger((l) => ledgerAdd(l, name, dirty, Date.now()))
  }
  syncPending.set(name, { rows, options })
  syncLatest.set(name, { rows, options })
  const timer = syncRetry.get(name)
  if (timer) {
    clearTimeout(timer)
    syncRetry.delete(name)
  }
  const running = syncRunning.get(name)
  if (running) return running
  const run = (async () => {
    let failed = false
    try {
      for (let next = syncPending.get(name); next; next = syncPending.get(name)) {
        syncPending.delete(name)
        failed = (await syncCollectionSnapshot(name, next.rows, next.options)) === "failed"
      }
    } finally {
      syncRunning.delete(name)
    }
    if (failed) markSyncFailing(name)
    else markSyncHealthy(name)
    if (failed && !syncRetry.has(name)) {
      syncRetry.set(
        name,
        setTimeout(() => {
          syncRetry.delete(name)
          const latest = syncLatest.get(name)
          if (latest) void scheduleCollectionSync(name, latest.rows, latest.options)
        }, SYNC_RETRY_MS),
      )
    }
  })()
  syncRunning.set(name, run)
  return run
}

/**
 * Tulis cache lokal dari hasil hydrate Nest.
 * Mengembalikan `false` bila kuota penuh / tulis gagal / isi tidak terbaca kembali
 * (dulu gagal diam-diam → slave tetap menampilkan katalog lama).
 */
export function writeLocalCache(
  key: string,
  value: unknown,
  dirty?: InventoryPersistDirty,
): boolean {
  try {
    // Inventori: simpan per-id, bukan satu blob array.
    if (key === "starter.inventory" && Array.isArray(value)) {
      const rows = value.filter(
        (row): row is Record<string, unknown> & { id: string } =>
          Boolean(row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string"),
      )
      // Dirty patch (live sync) — jangan rewrite 25k row.
      if (dirty && ((dirty.dirtyIds?.length ?? 0) > 0 || (dirty.deletedIds?.length ?? 0) > 0)) {
        return persistInventoryRows(rows, dirty)
      }
      return persistInventoryRowsFull(rows)
    }
    const serialized = JSON.stringify(value)
    localStorage.setItem(key, serialized)
    const raw = localStorage.getItem(key)
    if (raw == null) return false
    // SQLite tidak memotong nilai. Parse ulang dokumen besar hanya menggandakan
    // memori WebView (katalog/GR) dan bisa menjatuhkan proses di tengah kasir.
    const skipVerify = storageBackendName() === "sqlite" && serialized.length > 256 * 1024
    if (!skipVerify && Array.isArray(value)) {
      try {
        const parsed = JSON.parse(raw) as unknown
        if (!Array.isArray(parsed) || parsed.length !== value.length) return false
      } catch {
        return false
      }
    }
    return true
  } catch {
    return false
  }
}

/**
 * Tulis cache dengan satu retry setelah yield — mitigasi kuota/WebView sibuk
 * saat hydrate katalog impor (~4k+ SKU).
 */
export async function writeLocalCacheReliable(key: string, value: unknown): Promise<boolean> {
  if (writeLocalCache(key, value)) return true
  await yieldToUi()
  try {
    const { flushBigStorage } = await import("@/lib/big-storage")
    await flushBigStorage(true)
  } catch {
    /* lanjut coba tulis lagi */
  }
  await yieldToUi()
  return writeLocalCache(key, value)
}

export function readLocalCache<T>(key: string, fallback: T): T {
  try {
    if (key === "starter.inventory" && inventoryUsesRowStorage()) {
      const rows = loadInventoryRows()
      return (rows ?? fallback) as T
    }
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}
