/**
 * Klien jarak jauh (PC kasir slave & browser) tidak lagi menyimpan salinan data transaksi / back-office:
 * itu dibaca langsung dari master (ADR-017). Salinan yang tertinggal dari versi lama dibersihkan saat boot.
 *
 * Aturan keselamatan:
 * - Koleksi yang masih punya baris belum terkonfirmasi di `starter.bridge.pending-ledger` DITUNDA.
 * - Nota/kas/shift hanya boleh dipangkas bila master sudah mengonfirmasi (di-ack atau ada di jurnal "sent")
 *   dan bukan milik shift yang sedang terbuka; yang masih menunggu di antrean tidak pernah disentuh.
 *
 * Perencana murni (tanpa penyimpanan) + eksekutor tipis di bawah; tes: `scripts/remote-cache-purge-self-check.ts`.
 */

/** Koleksi back-office/transaksi yang tidak disimpan klien jarak jauh. Koleksi lain (paket kasir, akun, audit) tidak disentuh. */
export const REMOTE_PURGE_COLLECTIONS = [
  "vendors",
  "customers",
  "purchase_orders",
  "goods_receipts",
  "stock_movements",
  "stock_locations",
  "valuations",
  "cash_bank",
  "gl",
  "ap",
  "ar",
  "fixed_assets",
  "budgeting",
  "employees",
  "payroll",
  "performance",
  "attendance",
  "projects",
  "messages",
  "reminders",
  "files",
  "sales_orders",
  "quotations",
  "leads",
  "delivery_orders",
  "work_orders",
  "quality_checks",
  // stock_taking sengaja TIDAK di sini: halaman stok opname belum membaca dari master, jadi salinan lokal adalah satu-satunya riwayat di klien jarak jauh.
  "boms",
] as const

export type PurgePlanInput = {
  /** Kunci penyimpanan per koleksi (`binding.storageKey`); koleksi tanpa binding dilewati. */
  storageKeys: ReadonlyMap<string, string>
  /** Koleksi yang masih punya baris belum terkonfirmasi (ledger) — ditunda. */
  pendingCollections: ReadonlySet<string>
  /** Koleksi yang sedang mengantre kirim di memori — ditunda. */
  queuedCollections?: ReadonlySet<string>
}

export type PurgePlan = {
  /** Kunci penyimpanan yang dihapus (salinan + basis sync). */
  removeKeys: string[]
  /** Koleksi yang dibersihkan. */
  purged: string[]
  /** Koleksi yang ditunda karena masih ada yang belum terkonfirmasi. */
  deferred: string[]
}

export function planCollectionPurge(input: PurgePlanInput): PurgePlan {
  const removeKeys: string[] = []
  const purged: string[] = []
  const deferred: string[] = []
  for (const collection of REMOTE_PURGE_COLLECTIONS) {
    const storageKey = input.storageKeys.get(collection)
    if (!storageKey) continue
    if (input.pendingCollections.has(collection) || input.queuedCollections?.has(collection)) {
      deferred.push(collection)
      continue
    }
    removeKeys.push(storageKey, `starter.bridge.base.${collection}`)
    purged.push(collection)
  }
  return { removeKeys, purged, deferred }
}

export type WorkingSetInput<T> = {
  rows: readonly T[]
  idOf: (row: T) => string
  shiftOf: (row: T) => string | null | undefined
  /** Shift yang sedang terbuka di register ini. */
  openShiftId: string | null
  /** Master sudah mengonfirmasi item ini (di-ack atau ada di jurnal "sent"). */
  confirmed: (id: string) => boolean
  /** Masih di antrean aktif / dead letter: tidak pernah dipangkas. */
  pending: ReadonlySet<string>
}

/** Working set register: shift terbuka + yang belum terkonfirmasi + yang masih di antrean. Sisanya boleh dibuang. */
export function planWorkingSetPrune<T>(input: WorkingSetInput<T>): { keep: T[]; dropped: number } {
  const keep: T[] = []
  for (const row of input.rows) {
    const id = input.idOf(row)
    const shift = input.shiftOf(row)
    const inOpenShift = Boolean(input.openShiftId) && shift === input.openShiftId
    if (inOpenShift || input.pending.has(id) || !input.confirmed(id)) keep.push(row)
  }
  return { keep, dropped: input.rows.length - keep.length }
}

/* ── Eksekutor ─────────────────────────────────────────────────────────── */

export type PurgeResult = {
  purged: string[]
  deferred: string[]
  salesDropped: number
  cashMovementsDropped: number
  shiftHistoryDropped: number
}

/** Riwayat shift yang tetap disimpan walau sudah dikonfirmasi (cukup untuk tampilan terakhir di kasir). */
export const SHIFT_HISTORY_KEEP = 10

export async function purgeRemoteCaches(): Promise<PurgeResult> {
  const empty: PurgeResult = { purged: [], deferred: [], salesDropped: 0, cashMovementsDropped: 0, shiftHistoryDropped: 0 }
  if (typeof localStorage === "undefined") return empty
  const { isLanSlaveDevice } = await import("@/lib/lan-role-store")
  if (!isLanSlaveDevice()) return empty
  const [{ ALL_COLLECTION_BINDINGS }, ledgerMod, bridge, sync, sales, security] = await Promise.all([
    import("@/lib/business-collections"),
    import("@/lib/collection-sync-ledger"),
    import("@/lib/collection-bridge"),
    import("@/lib/pos-master-sync"),
    import("@/lib/pos-sales-store"),
    import("@/lib/pos-security-store"),
  ])

  const storageKeys = new Map<string, string>(ALL_COLLECTION_BINDINGS.map((b) => [b.collection, b.storageKey]))
  const pendingCollections = new Set(Object.keys(ledgerMod.loadCollectionSyncLedger()))
  const queuedCollections = new Set(
    ALL_COLLECTION_BINDINGS.filter((b) => bridge.isCollectionSyncQueued(b.collection)).map((b) => b.collection),
  )
  const plan = planCollectionPurge({ storageKeys, pendingCollections, queuedCollections })
  for (const key of plan.removeKeys) {
    try {
      localStorage.removeItem(key)
    } catch {
      /* dicoba lagi pada boot berikutnya */
    }
  }

  // Working set register: hanya yang sudah dikonfirmasi master dan bukan milik shift terbuka yang boleh dipangkas.
  const confirmedSales = sync.confirmedSaleOpIds()
  const pendingOps = sync.pendingOutboxOpIds()
  const openShiftId = security.peekActiveShift()?.id ?? null

  const prunedSales = planWorkingSetPrune({
    rows: sales.loadPosSales(),
    idOf: (sale) => sale.id,
    shiftOf: (sale) => sale.shiftId,
    openShiftId,
    confirmed: (id) => confirmedSales.has(`sale:${id}`) || sync.isSaleAckedByMaster(id),
    pending: new Set([...pendingOps].filter((op) => op.startsWith("sale:")).map((op) => op.slice(5))),
  })
  if (prunedSales.dropped > 0) sales.savePosSales(prunedSales.keep)

  const prunedCash = planWorkingSetPrune({
    rows: sales.loadCashMovements(),
    idOf: (movement) => movement.id,
    shiftOf: (movement) => movement.shiftId,
    openShiftId,
    confirmed: (id) => confirmedSales.has(`cash:${id}`),
    pending: new Set([...pendingOps].filter((op) => op.startsWith("cash:")).map((op) => op.slice(5))),
  })
  if (prunedCash.dropped > 0) sales.saveCashMovements(prunedCash.keep)

  let shiftHistoryDropped = 0
  const history = security.loadShiftHistory()
  if (history.length > SHIFT_HISTORY_KEEP) {
    const keep = history.filter(
      (entry, index) => index < SHIFT_HISTORY_KEEP || entry.id === openShiftId || !confirmedSales.has(`close:${entry.id}`),
    )
    shiftHistoryDropped = history.length - keep.length
    if (shiftHistoryDropped > 0) security.saveShiftHistory(keep)
  }

  return {
    purged: plan.purged,
    deferred: plan.deferred,
    salesDropped: prunedSales.dropped,
    cashMovementsDropped: prunedCash.dropped,
    shiftHistoryDropped,
  }
}
