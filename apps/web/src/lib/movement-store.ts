import { createSeedInventory } from "@/lib/inventory-store"
import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { businessDate } from "@/lib/business-day"
import { isKnownStockLocation, stockLocationLabel } from "@/lib/stock-locations"


/**
 * Movement & Transfers — frontend/localStorage only.
 *
 * Single key holding both transfer documents and the stock movement ledger
 * so a status change + its ledger entries persist atomically.
 *
 * Stock effect: `starter.inventory` tracks one global `quantity` per item
 * (no per-location stock anywhere in the app — POS checks that global qty).
 * A transfer between locations therefore must NOT change the global qty:
 * completing one only appends ledger entries here. Global qty stays correct
 * for POS / Item Master, and no parallel per-location stock is invented.
 */
export const MOVEMENT_STORAGE_KEY = "starter.inventory.movements"

export type TransferStatus = "draft" | "in_transit" | "completed" | "cancelled"

export type MovementType =
  | "transfer_out"
  | "transfer_in"
  | "adjustment"
  | "sales_out"
  | "sales_return_in"
  | "production_out"
  | "production_in"
  | "purchase_in"
  | "purchase_out"
  /** R9-04: saldo awal item baru (informatif — qty tidak diubah lagi oleh master). */
  | "opening_balance"
  /** R10: rekonsiliasi kartu stok dari Cek & Perbaiki Sistem (informatif — qty tidak diubah). */
  | "stock_reconcile"

export type { StockLocation } from "@/lib/stock-locations"

/** Label lokasi (E15: daftar dari `stock_locations`, default Toko/Gudang). */
export function locationLabel(id: string): string {
  return stockLocationLabel(id)
}

export type TransferLine = {
  id: string
  itemId: string
  sku: string
  name: string
  unit: string
  quantity: number
}

export type StockTransfer = {
  id: string
  number: string
  date: string
  fromLocationId: string
  toLocationId: string
  status: TransferStatus
  lines: TransferLine[]
  notes?: string
  createdBy: string
  updatedAt: string
}

export type StockMovement = {
  id: string
  date: string
  type: MovementType
  itemId: string
  sku: string
  name: string
  unit: string
  quantity: number
  fromLocationId: string
  toLocationId: string
  /** Human location this entry is booked against (source for out, destination for in). */
  locationId: string
  refNumber: string
  transferId: string
  notes?: string
  /**
   * `purchase_in` only: actual purchase cost per base unit (PPN treatment applied). The master
   * turns it into a FIFO cost layer for this receipt.
   */
  unitCost?: number
  /**
   * `purchase_out` only: the movement this one reverses (a `purchase_in` of the same goods
   * receipt), or `gr:<receiptId>…` when the original rows are gone. Marks counter-entries so
   * the ledger shows "Pembalik GRN-xxx" and a retried reversal never runs twice.
   */
  reversalOf?: string
  /** `purchase_in` of a revised goods receipt (revision ≥ 2); absent = revision 1. */
  grRevision?: number
}

export type MovementStore = {
  transfers: StockTransfer[]
  movements: StockMovement[]
}

export type MovementSummary = {
  transfersThisMonth: number
  inTransitCount: number
  draftCount: number
  totalUnitsMoved: number
}

export const TRANSFER_STATUSES: { label: string; value: TransferStatus }[] = [
  { label: "Draft", value: "draft" },
  { label: "Dalam perjalanan", value: "in_transit" },
  { label: "Selesai", value: "completed" },
  { label: "Dibatalkan", value: "cancelled" },
]

export const MOVEMENT_TYPES: { label: string; value: MovementType }[] = [
  { label: "Transfer keluar", value: "transfer_out" },
  { label: "Transfer masuk", value: "transfer_in" },
  { label: "Penyesuaian", value: "adjustment" },
  { label: "Penjualan keluar", value: "sales_out" },
  { label: "Retur penjualan masuk (void/refund POS)", value: "sales_return_in" },
  { label: "Produksi keluar", value: "production_out" },
  { label: "Produksi masuk", value: "production_in" },
  { label: "Pembelian masuk (penerimaan barang)", value: "purchase_in" },
  { label: "Pembelian keluar (balik penerimaan)", value: "purchase_out" },
  { label: "Saldo awal", value: "opening_balance" },
  { label: "Rekonsiliasi kartu stok", value: "stock_reconcile" },
]

export function transferStatusLabel(status: TransferStatus): string {
  return TRANSFER_STATUSES.find((i) => i.value === status)?.label ?? status
}

export function movementTypeLabel(type: MovementType): string {
  return MOVEMENT_TYPES.find((i) => i.value === type)?.label ?? type
}

function today(): string {
  return businessDate(new Date())
}

function nowIso(): string {
  return new Date().toISOString()
}

function createId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function isTransferStatus(v: unknown): v is TransferStatus {
  return v === "draft" || v === "in_transit" || v === "completed" || v === "cancelled"
}

function isMovementType(v: unknown): v is MovementType {
  return (
    v === "transfer_out" ||
    v === "transfer_in" ||
    v === "adjustment" ||
    v === "sales_out" ||
    v === "sales_return_in" ||
    v === "production_out" ||
    v === "production_in" ||
    v === "purchase_in" ||
    v === "purchase_out" ||
    v === "opening_balance" ||
    v === "stock_reconcile"
  )
}

function isSameMonth(dateStr: string, reference = new Date()): boolean {
  const d = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(d.getTime())) return false
  return d.getFullYear() === reference.getFullYear() && d.getMonth() === reference.getMonth()
}

export function nextTransferNumber(transfers: StockTransfer[]): string {
  let max = 1000
  for (const t of transfers) {
    const m = /^TRF-(\d+)$/i.exec(t.number.trim())
    if (!m) continue
    const n = Number(m[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  return `TRF-${max + 1}`
}

export function transferQtySummary(t: StockTransfer): string {
  const units = t.lines.reduce((s, l) => s + Math.max(0, l.quantity), 0)
  const unitsLabel = Number.isInteger(units) ? String(units) : units.toFixed(2)
  return `${t.lines.length} item${t.lines.length === 1 ? "" : "s"} · ${unitsLabel} units`
}

export function transferTotalQty(t: StockTransfer): number {
  return t.lines.reduce((s, l) => s + Math.max(0, l.quantity), 0)
}

function movementsFor(
  transfer: StockTransfer,
  type: MovementType,
  date: string,
  notes?: string,
): StockMovement[] {
  return transfer.lines.map((line) => ({
    id: createId("mov"),
    date,
    type,
    itemId: line.itemId,
    sku: line.sku,
    name: line.name,
    unit: line.unit,
    quantity: line.quantity,
    fromLocationId: transfer.fromLocationId,
    toLocationId: transfer.toLocationId,
    locationId: type === "transfer_out" ? transfer.fromLocationId : transfer.toLocationId,
    refNumber: transfer.number,
    transferId: transfer.id,
    notes,
  }))
}

/**
 * Signed stock-taking adjustment entries (variance = counted − system).
 * Booked against the counted location; `transferId` holds the source
 * document id (transfer id for transfers, session id for stock taking).
 */
export function adjustmentMovementsFor(input: {
  date: string
  locationId: string
  refNumber: string
  refId: string
  notes?: string
  lines: Array<{
    itemId: string
    sku: string
    name: string
    unit: string
    /** Signed variance (counted − system). Zero lines are skipped. */
    quantity: number
  }>
}): StockMovement[] {
  return input.lines
    .filter((line) => line.quantity !== 0)
    .map((line) => ({
      id: createId("mov"),
      date: input.date,
      type: "adjustment" as const,
      itemId: line.itemId,
      sku: line.sku,
      name: line.name,
      unit: line.unit,
      quantity: line.quantity,
      fromLocationId: input.locationId,
      toLocationId: input.locationId,
      locationId: input.locationId,
      refNumber: input.refNumber,
      transferId: input.refId,
      notes: input.notes,
    }))
}

/** Sales delivery-out entries: stock leaves the warehouse for a Sales Order. `transferId` holds the SO id. */
export function salesOutMovementsFor(input: {
  date: string
  refNumber: string
  refId: string
  notes?: string
  lines: Array<{ itemId: string; sku: string; name: string; unit: string; quantity: number }>
}): StockMovement[] {
  return input.lines
    .filter((line) => line.quantity > 0)
    .map((line) => ({
      id: createId("mov"),
      date: input.date,
      type: "sales_out" as const,
      itemId: line.itemId,
      sku: line.sku,
      name: line.name,
      unit: line.unit,
      quantity: line.quantity,
      fromLocationId: "warehouse",
      toLocationId: "",
      locationId: "warehouse",
      refNumber: input.refNumber,
      transferId: input.refId,
      notes: input.notes,
    }))
}

type ProductionLine = { itemId: string; sku: string; name: string; unit: string; quantity: number }

function productionMovementsFor(
  type: "production_out" | "production_in",
  input: { date: string; refNumber: string; refId: string; notes?: string; lines: ProductionLine[] },
): StockMovement[] {
  return input.lines
    .filter((line) => line.quantity > 0)
    .map((line) => ({
      id: createId("mov"),
      date: input.date,
      type,
      itemId: line.itemId,
      sku: line.sku,
      name: line.name,
      unit: line.unit,
      quantity: line.quantity,
      fromLocationId: type === "production_out" ? "warehouse" : "",
      toLocationId: type === "production_in" ? "warehouse" : "",
      locationId: "warehouse",
      refNumber: input.refNumber,
      transferId: input.refId,
      notes: input.notes,
    }))
}

/** Production consumption entries: components leave stock for a Work Order. `transferId` holds the WO id. */
export function productionOutMovementsFor(input: {
  date: string
  refNumber: string
  refId: string
  notes?: string
  lines: ProductionLine[]
}): StockMovement[] {
  return productionMovementsFor("production_out", input)
}

/** Production output entries: finished goods enter stock from a Work Order. `transferId` holds the WO id. */
export function productionInMovementsFor(input: {
  date: string
  refNumber: string
  refId: string
  notes?: string
  lines: ProductionLine[]
}): StockMovement[] {
  return productionMovementsFor("production_in", input)
}

type PurchaseLine = {
  itemId: string
  sku: string
  name: string
  unit: string
  /** Qty in the line's unit (positive). */
  quantity: number
  /** Receipts: purchase cost per base unit (FIFO layer cost). */
  unitCost?: number
  /** Reversals (`purchase_out`): id of the movement this line reverses. */
  reversalOf?: string
  /** Receipts (`purchase_in`) of revision ≥ 2. */
  grRevision?: number
}

function purchaseMovementsFor(
  type: "purchase_in" | "purchase_out",
  input: {
    date: string
    refNumber: string
    refId: string
    notes?: string
    lines: PurchaseLine[]
  },
): StockMovement[] {
  return input.lines
    .filter((line) => line.quantity > 0)
    .map((line) => ({
      id: createId("mov"),
      date: input.date,
      type,
      itemId: line.itemId,
      sku: line.sku,
      name: line.name,
      unit: line.unit,
      quantity: line.quantity,
      fromLocationId: type === "purchase_out" ? "warehouse" : "",
      toLocationId: type === "purchase_in" ? "warehouse" : "",
      locationId: "warehouse",
      refNumber: input.refNumber,
      transferId: input.refId,
      notes: input.notes,
      ...(type === "purchase_in" && line.unitCost !== undefined && Number.isFinite(line.unitCost)
        ? { unitCost: Math.max(0, line.unitCost) }
        : {}),
      ...(type === "purchase_out" && line.reversalOf ? { reversalOf: line.reversalOf } : {}),
      ...(type === "purchase_in" && line.grRevision && line.grRevision > 1 ? { grRevision: line.grRevision } : {}),
    }))
}

/** Goods receipt posting: stock enters warehouse. `transferId` holds the GR id. */
export function purchaseInMovementsFor(input: {
  date: string
  refNumber: string
  refId: string
  notes?: string
  lines: PurchaseLine[]
}): StockMovement[] {
  return purchaseMovementsFor("purchase_in", input)
}

/** Reverse goods receipt: stock leaves warehouse. `transferId` holds the GR id. */
export function purchaseOutMovementsFor(input: {
  date: string
  refNumber: string
  refId: string
  notes?: string
  lines: PurchaseLine[]
}): StockMovement[] {
  return purchaseMovementsFor("purchase_out", input)
}

export function createSeedMovementStore(): MovementStore  {
  if (isSeedBlank()) return { transfers: [], movements: [] }
  const items = createSeedInventory()
  const bySku = (sku: string) => items.find((i) => i.sku === sku)!
  const line = (id: string, sku: string, quantity: number): TransferLine => {
    const item = bySku(sku)
    return { id, itemId: item.id, sku: item.sku, name: item.name, unit: item.unit, quantity }
  }

  const transfers: StockTransfer[] = [
    {
      id: "trf_seed_01", number: "TRF-1001", date: "2026-10-05",
      fromLocationId: "warehouse", toLocationId: "main", status: "completed",
      lines: [line("trl_s01a", "BEV-ESP-1KG", 10), line("trl_s01b", "SUP-CUP-12", 40)],
      notes: "Weekly cafe restock.", createdBy: "Warehouse Admin",
      updatedAt: "2026-10-06T09:00:00.000Z",
    },
    {
      id: "trf_seed_02", number: "TRF-1002", date: "2026-10-12",
      fromLocationId: "warehouse", toLocationId: "downtown", status: "completed",
      lines: [line("trl_s02a", "MRCH-MUG-01", 12), line("trl_s02b", "MRCH-TOTE-01", 6)],
      notes: "Merch display refill.", createdBy: "Warehouse Admin",
      updatedAt: "2026-10-13T10:30:00.000Z",
    },
    {
      id: "trf_seed_03", number: "TRF-1003", date: "2026-10-18",
      fromLocationId: "main", toLocationId: "downtown", status: "in_transit",
      lines: [line("trl_s03a", "BEV-OAT-1L", 12), line("trl_s03b", "FOOD-CRS-01", 24)],
      notes: "Weekend cover for Downtown.", createdBy: "Main Outlet Lead",
      updatedAt: "2026-10-18T15:00:00.000Z",
    },
    {
      id: "trf_seed_04", number: "TRF-1004", date: "2026-10-19",
      fromLocationId: "downtown", toLocationId: "main", status: "draft",
      lines: [line("trl_s04a", "MRCH-TOTE-01", 4)],
      notes: "Return slow-moving totes.", createdBy: "Downtown Lead",
      updatedAt: "2026-10-19T11:00:00.000Z",
    },
    {
      id: "trf_seed_05", number: "TRF-1005", date: "2026-10-19",
      fromLocationId: "warehouse", toLocationId: "main", status: "completed",
      lines: [line("trl_s05a", "SUP-LID-12", 20), line("trl_s05b", "SUP-CUP-12", 60)],
      notes: "Cups and lids top-up.", createdBy: "Warehouse Admin",
      updatedAt: "2026-10-19T16:20:00.000Z",
    },
    {
      id: "trf_seed_06", number: "TRF-1006", date: "2026-10-09",
      fromLocationId: "warehouse", toLocationId: "downtown", status: "cancelled",
      lines: [line("trl_s06a", "EQ-WTR-FLT", 1)],
      notes: "Duplicate request — cancelled.", createdBy: "Warehouse Admin",
      updatedAt: "2026-10-09T08:30:00.000Z",
    },
  ]

  // Ledger mirrors the documents: completed = out + in, in-transit = out only.
  const movements: StockMovement[] = []
  const seedMovement = (t: StockTransfer, type: MovementType, date: string, suffix: string) => {
    for (const entry of movementsFor(t, type, date)) movements.push({ ...entry, id: `mov_seed_${suffix}_${entry.sku}` })
  }
  seedMovement(transfers[0]!, "transfer_out", "2026-10-05", "01o")
  seedMovement(transfers[0]!, "transfer_in", "2026-10-06", "01i")
  seedMovement(transfers[1]!, "transfer_out", "2026-10-12", "02o")
  seedMovement(transfers[1]!, "transfer_in", "2026-10-13", "02i")
  seedMovement(transfers[2]!, "transfer_out", "2026-10-18", "03o")
  seedMovement(transfers[4]!, "transfer_out", "2026-10-19", "05o")
  seedMovement(transfers[4]!, "transfer_in", "2026-10-19", "05i")

  // Ledger for the seeded completed stock taking ST-1001 (see stock-taking-store).
  for (const entry of adjustmentMovementsFor({
    date: "2026-10-12",
    locationId: "warehouse",
    refNumber: "ST-1001",
    refId: "st_seed_01",
    notes: "Stock taking adjustment",
    lines: [
      { itemId: bySku("BEV-ESP-1KG").id, sku: "BEV-ESP-1KG", name: bySku("BEV-ESP-1KG").name, unit: bySku("BEV-ESP-1KG").unit, quantity: -2 },
      { itemId: bySku("FOOD-CRS-01").id, sku: "FOOD-CRS-01", name: bySku("FOOD-CRS-01").name, unit: bySku("FOOD-CRS-01").unit, quantity: 2 },
      { itemId: bySku("SUP-CUP-12").id, sku: "SUP-CUP-12", name: bySku("SUP-CUP-12").name, unit: bySku("SUP-CUP-12").unit, quantity: -5 },
    ],
  })) {
    movements.push({ ...entry, id: `mov_seed_adj_${entry.sku}` })
  }

  // Ledger for the seeded completed work order WO-1001 (see work-order-store):
  // 4 mug gift sets consumed 4 totes + 8.4 croissants and received 4 mugs.
  const woItem = (sku: string) => bySku(sku)
  for (const entry of productionOutMovementsFor({
    date: "2026-10-14", refNumber: "WO-1001", refId: "wo_seed_01", notes: "Production consumption WO-1001",
    lines: [
      { itemId: woItem("MRCH-TOTE-01").id, sku: "MRCH-TOTE-01", name: woItem("MRCH-TOTE-01").name, unit: woItem("MRCH-TOTE-01").unit, quantity: 4 },
      { itemId: woItem("FOOD-CRS-01").id, sku: "FOOD-CRS-01", name: woItem("FOOD-CRS-01").name, unit: woItem("FOOD-CRS-01").unit, quantity: 8.4 },
    ],
  })) movements.push({ ...entry, id: `mov_seed_prod_out_${entry.sku}` })
  for (const entry of productionInMovementsFor({
    date: "2026-10-14", refNumber: "WO-1001", refId: "wo_seed_01", notes: "Production output WO-1001",
    lines: [
      { itemId: woItem("MRCH-MUG-01").id, sku: "MRCH-MUG-01", name: woItem("MRCH-MUG-01").name, unit: woItem("MRCH-MUG-01").unit, quantity: 4 },
    ],
  })) movements.push({ ...entry, id: `mov_seed_prod_in_${entry.sku}` })

  return { transfers, movements }
}

function normalizeLine(raw: Partial<TransferLine> & { id?: string }): TransferLine | null {
  const sku = String(raw.sku || "").trim()
  const name = String(raw.name || "").trim()
  const quantity = Number(raw.quantity) || 0
  if (!sku || !name || quantity <= 0) return null
  return {
    id: raw.id ? String(raw.id) : createId("trl"),
    itemId: String(raw.itemId || ""),
    sku, name, quantity,
    unit: String(raw.unit || "pcs").trim() || "pcs",
  }
}

export function normalizeTransfer(raw: Partial<StockTransfer> & { id: string }): StockTransfer | null {
  if (!raw.id || !raw.number) return null
  const lines = Array.isArray(raw.lines)
    ? raw.lines.map((l) => normalizeLine(l as Partial<TransferLine>)).filter((l): l is TransferLine => Boolean(l))
    : []
  return {
    id: raw.id,
    number: String(raw.number).trim(),
    date: String(raw.date || today()).slice(0, 10),
    fromLocationId: String(raw.fromLocationId || "warehouse"),
    toLocationId: String(raw.toLocationId || "main"),
    status: isTransferStatus(raw.status) ? raw.status : "draft",
    lines,
    notes: raw.notes ? String(raw.notes).trim() : undefined,
    createdBy: String(raw.createdBy || "Warehouse Admin"),
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

export function normalizeMovement(raw: Partial<StockMovement> & { id: string }): StockMovement | null {
  if (!raw.id || !isMovementType(raw.type)) return null
  return {
    id: raw.id,
    date: String(raw.date || today()).slice(0, 10),
    type: raw.type,
    itemId: String(raw.itemId || ""),
    sku: String(raw.sku || ""),
    name: String(raw.name || ""),
    unit: String(raw.unit || "pcs"),
    // Adjustments keep their signed variance; transfers are always positive.
    quantity:
      raw.type === "adjustment"
        ? Number(raw.quantity) || 0
        : Math.max(0, Number(raw.quantity) || 0),
    fromLocationId: String(raw.fromLocationId || ""),
    toLocationId: String(raw.toLocationId || ""),
    locationId: String(raw.locationId || ""),
    refNumber: String(raw.refNumber || ""),
    transferId: String(raw.transferId || ""),
    notes: raw.notes ? String(raw.notes) : undefined,
    ...(raw.unitCost !== undefined && raw.unitCost !== null && Number.isFinite(Number(raw.unitCost))
      ? { unitCost: Math.max(0, Number(raw.unitCost)) }
      : {}),
    ...(raw.reversalOf ? { reversalOf: String(raw.reversalOf) } : {}),
    ...(Number(raw.grRevision) > 1 ? { grRevision: Math.floor(Number(raw.grRevision)) } : {}),
  }
}

/**
 * E06: catat penyesuaian qty manual (dialog Sesuaikan stok / edit qty item /
 * impor CSV) sebagai mutasi `adjustment`; master menerapkan delta-nya ke stok.
 */
export function recordStockAdjustments(input: {
  refNumber: string
  notes?: string
  lines: Array<{ itemId: string; sku: string; name: string; unit: string; quantity: number }>
}): number {
  return recordStockAdjustmentEntries(input).length
}

/** Same as `recordStockAdjustments`, returning the movement rows (for the FIFO journal). */
export function recordStockAdjustmentEntries(input: {
  refNumber: string
  notes?: string
  lines: Array<{ itemId: string; sku: string; name: string; unit: string; quantity: number }>
}): StockMovement[] {
  const entries = adjustmentMovementsFor({
    date: today(),
    locationId: "warehouse",
    refNumber: input.refNumber,
    refId: input.refNumber,
    notes: input.notes,
    lines: input.lines,
  })
  if (entries.length === 0) return []
  const store = loadMovementStore()
  persistMovementStore({ ...store, movements: [...entries, ...store.movements] })
  return entries
}

export function persistMovementStore(store: MovementStore) {
  localStorage.setItem(MOVEMENT_STORAGE_KEY, JSON.stringify(store))
  syncStorageKeyToNest(MOVEMENT_STORAGE_KEY, store)
}

export function loadMovementStore(): MovementStore {
  try {
    const raw = localStorage.getItem(MOVEMENT_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { transfers: [], movements: [] }
      const seed = createSeedMovementStore()
      persistMovementStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<MovementStore>
    const transfers = Array.isArray(parsed.transfers)
      ? parsed.transfers.map((r) => normalizeTransfer(r as Partial<StockTransfer> & { id: string })).filter((t): t is StockTransfer => Boolean(t))
      : []
    const movements = Array.isArray(parsed.movements)
      ? parsed.movements.map((r) => normalizeMovement(r as Partial<StockMovement> & { id: string })).filter((m): m is StockMovement => Boolean(m))
      : []
    // Dulu: tanpa transfer → seluruh riwayat mutasi dibuang (mutasi dari GR/opname hilang).
    if (transfers.length === 0 && movements.length === 0) {
      if (isSeedBlank()) return { transfers: [], movements: [] }
      const seed = createSeedMovementStore()
      persistMovementStore(seed)
      return seed
    }
    return { transfers, movements }
  } catch {
    if (isSeedBlank()) return { transfers: [], movements: [] }
    const seed = createSeedMovementStore()
    persistMovementStore(seed)
    return seed
  }
}

export function sortTransfersNewestFirst(transfers: StockTransfer[]): StockTransfer[] {
  return [...transfers].sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))
}

export function sortMovementsNewestFirst(movements: StockMovement[]): StockMovement[] {
  return [...movements].sort((a, b) => b.date.localeCompare(a.date) || b.refNumber.localeCompare(a.refNumber))
}

export function summarizeMovements(store: MovementStore): MovementSummary {
  return {
    transfersThisMonth: store.transfers.filter((t) => t.status !== "cancelled" && isSameMonth(t.date)).length,
    inTransitCount: store.transfers.filter((t) => t.status === "in_transit").length,
    draftCount: store.transfers.filter((t) => t.status === "draft").length,
    totalUnitsMoved: store.transfers
      .filter((t) => t.status === "completed")
      .reduce((s, t) => s + transferTotalQty(t), 0),
  }
}

type TransferInput = {
  number: string
  date: string
  fromLocationId: string
  toLocationId: string
  createdBy: string
  notes?: string
  lines: Array<{ id?: string; itemId: string; sku: string; name: string; unit: string; quantity: number }>
}

function validateTransferInput(store: MovementStore, input: TransferInput, excludeId?: string): string | null {
  if (!input.number.trim()) return "Transfer number is required"
  if (store.transfers.some((t) => t.id !== excludeId && t.number.trim().toLowerCase() === input.number.trim().toLowerCase()))
    return "Transfer number already exists"
  if (!isKnownStockLocation(input.fromLocationId)) return "Pilih lokasi asal"
  if (!isKnownStockLocation(input.toLocationId)) return "Pilih lokasi tujuan"
  if (input.fromLocationId === input.toLocationId) return "Source and destination must be different"
  if (input.lines.length === 0) return "Add at least one line item"
  for (const line of input.lines) {
    if (!line.sku.trim() || !line.name.trim()) return "Each line needs an inventory item"
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) return `Quantity for "${line.name || line.sku}" must be greater than 0`
  }
  return null
}

function toLines(input: TransferInput): TransferLine[] {
  return input.lines.map((l) => ({
    id: l.id ? String(l.id) : createId("trl"),
    itemId: l.itemId, sku: l.sku.trim(), name: l.name.trim(),
    unit: l.unit.trim() || "pcs", quantity: l.quantity,
  }))
}

export function createTransfer(store: MovementStore, input: TransferInput): MovementStore | { error: string } {
  const error = validateTransferInput(store, input)
  if (error) return { error }
  const transfer: StockTransfer = {
    id: createId("trf"),
    number: input.number.trim(),
    date: (input.date || today()).slice(0, 10),
    fromLocationId: input.fromLocationId,
    toLocationId: input.toLocationId,
    status: "draft",
    lines: toLines(input),
    notes: input.notes?.trim() || undefined,
    createdBy: input.createdBy.trim() || "Warehouse Admin",
    updatedAt: nowIso(),
  }
  return { transfers: [transfer, ...store.transfers], movements: store.movements }
}

export function updateTransfer(store: MovementStore, id: string, input: TransferInput): MovementStore | { error: string } {
  const existing = store.transfers.find((t) => t.id === id)
  if (!existing) return { error: "Transfer tidak ditemukan" }
  if (existing.status !== "draft") return { error: "Hanya transfer draf yang bisa diubah" }
  const error = validateTransferInput(store, input, id)
  if (error) return { error }
  return {
    ...store,
    transfers: store.transfers.map((t) =>
      t.id === id
        ? { ...t, number: input.number.trim(), date: (input.date || today()).slice(0, 10), fromLocationId: input.fromLocationId, toLocationId: input.toLocationId, lines: toLines(input), notes: input.notes?.trim() || undefined, createdBy: input.createdBy.trim() || t.createdBy, updatedAt: nowIso() }
        : t,
    ),
  }
}

export function deleteTransfer(store: MovementStore, id: string): MovementStore | { error: string } {
  const existing = store.transfers.find((t) => t.id === id)
  if (!existing) return { error: "Transfer tidak ditemukan" }
  if (!canDeleteTransfer(existing.status)) return { error: `Transfer berstatus ${transferStatusLabel(existing.status)} tidak bisa dihapus` }
  return { ...store, transfers: store.transfers.filter((t) => t.id !== id) }
}

/** draft → in_transit. Books `transfer_out` ledger entries at the source. Global item qty is unchanged. */
export function sendTransfer(store: MovementStore, id: string): MovementStore | { error: string } {
  const existing = store.transfers.find((t) => t.id === id)
  if (!existing) return { error: "Transfer tidak ditemukan" }
  if (existing.status !== "draft") return { error: "Hanya transfer draf yang bisa dikirim" }
  if (existing.lines.length === 0) return { error: "Tambahkan minimal satu baris item sebelum mengirim" }
  const sent: StockTransfer = { ...existing, status: "in_transit", updatedAt: nowIso() }
  return {
    transfers: store.transfers.map((t) => (t.id === id ? sent : t)),
    movements: [...movementsFor(sent, "transfer_out", today()), ...store.movements],
  }
}

/** in_transit → completed. Books `transfer_in` ledger entries at the destination. Global item qty is unchanged. */
export function receiveTransfer(store: MovementStore, id: string): MovementStore | { error: string } {
  const existing = store.transfers.find((t) => t.id === id)
  if (!existing) return { error: "Transfer tidak ditemukan" }
  if (existing.status !== "in_transit") return { error: "Hanya transfer dalam perjalanan yang bisa diterima" }
  const done: StockTransfer = { ...existing, status: "completed", updatedAt: nowIso() }
  return {
    transfers: store.transfers.map((t) => (t.id === id ? done : t)),
    movements: [...movementsFor(done, "transfer_in", today()), ...store.movements],
  }
}

export function cancelTransfer(store: MovementStore, id: string): MovementStore | { error: string } {
  const existing = store.transfers.find((t) => t.id === id)
  if (!existing) return { error: "Transfer tidak ditemukan" }
  if (!canCancelTransfer(existing.status)) return { error: `Transfer berstatus ${transferStatusLabel(existing.status).toLowerCase()} tidak bisa dibatalkan` }
  const cancelled: StockTransfer = { ...existing, status: "cancelled", updatedAt: nowIso() }
  // In-transit goods never arrived: book them back into the source so the ledger balances.
  const reversal = existing.status === "in_transit"
    ? movementsFor(cancelled, "transfer_in", today(), "Reversal — transfer cancelled in transit").map((m) => ({ ...m, locationId: existing.fromLocationId }))
    : []
  return {
    transfers: store.transfers.map((t) => (t.id === id ? cancelled : t)),
    movements: [...reversal, ...store.movements],
  }
}

export function canEditTransfer(s: TransferStatus) { return s === "draft" }
export function canSendTransfer(s: TransferStatus) { return s === "draft" }
export function canReceiveTransfer(s: TransferStatus) { return s === "in_transit" }
export function canCancelTransfer(s: TransferStatus) { return s === "draft" || s === "in_transit" }
export function canDeleteTransfer(s: TransferStatus) { return s === "draft" || s === "cancelled" }
