import { isSeedBlank } from "@/lib/seed-profile"
import {
  adjustInventoryQuantity,
  findInventoryItemBySku,
  loadInventory,
  persistInventory,
  toBaseQuantity,
  type InventoryItem,
} from "@/lib/inventory-store"
import {
  loadMovementStore,
  persistMovementStore,
  purchaseInMovementsFor,
  purchaseOutMovementsFor,
} from "@/lib/movement-store"
import {
  applyPoReceiptProgress,
  listReceivablePosForGr,
  loadPoStore,
  persistPoStore,
  type PurchaseOrder,
} from "@/lib/po-store"
import { normalizeUnitCode } from "@/lib/unit-master-store"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { businessDate } from "@/lib/business-day"

export const GR_STORAGE_KEY = "starter.procurement.gr"

export type GrStatus = "draft" | "posted" | "cancelled"

export type GrLine = {
  id: string
  poLineId: string
  description: string
  unit: string
  orderedQty: number
  receivedQty: number
  /** Link ke Item Master — wajib untuk baris dengan qty diterima > 0 saat post. */
  itemId?: string
  sku?: string
}

export type GoodsReceipt = {
  id: string
  number: string
  poId: string
  poNumber: string
  vendor: string
  date: string
  status: GrStatus
  lines: GrLine[]
  notes?: string
  updatedAt: string
}

export type GrStore = {
  receipts: GoodsReceipt[]
}

export type GrSummary = {
  draftCount: number
  pendingPoCount: number
  postedThisMonthCount: number
}

export const GR_STATUSES: {
  label: string
  value: GrStatus
}[] = [
  { label: "Draft", value: "draft" },
  { label: "Terposting", value: "posted" },
  { label: "Dibatalkan", value: "cancelled" },
]

export function grStatusLabel(status: GrStatus): string {
  return GR_STATUSES.find((item) => item.value === status)?.label ?? status
}

function today(): string {
  return businessDate(new Date())
}

function nowIso(): string {
  return new Date().toISOString()
}

function createGrId(): string {
  return `gr_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function createLineId(): string {
  return `grl_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function isGrStatus(value: unknown): value is GrStatus {
  return value === "draft" || value === "posted" || value === "cancelled"
}

function isSameMonth(dateStr: string, reference = new Date()): boolean {
  const date = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(date.getTime())) return false
  return (
    date.getFullYear() === reference.getFullYear() &&
    date.getMonth() === reference.getMonth()
  )
}

export function nextGrNumber(receipts: GoodsReceipt[]): string {
  let max = 4000
  for (const item of receipts) {
    const match = /^GR-(\d+)$/i.exec(item.number.trim())
    if (!match) continue
    const n = Number(match[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  return `GR-${max + 1}`
}

export function grReceivedSummary(receipt: GoodsReceipt): string {
  const received = receipt.lines.reduce(
    (sum, line) => sum + Math.max(0, line.receivedQty),
    0,
  )
  const ordered = receipt.lines.reduce(
    (sum, line) => sum + Math.max(0, line.orderedQty),
    0,
  )
  const receivedRounded = Number.isInteger(received)
    ? String(received)
    : received.toFixed(2)
  const orderedRounded = Number.isInteger(ordered)
    ? String(ordered)
    : ordered.toFixed(2)
  return `${receivedRounded} / ${orderedRounded}`
}

export function listReceivablePos(): PurchaseOrder[] {
  return listReceivablePosForGr()
}

/**
 * Qty already posted against each PO line (optionally excluding one GR).
 */
export function postedQtyByPoLine(
  receipts: GoodsReceipt[],
  poId: string,
  excludeReceiptId?: string,
): Map<string, number> {
  const map = new Map<string, number>()
  for (const receipt of receipts) {
    if (receipt.poId !== poId) continue
    if (receipt.status !== "posted") continue
    if (excludeReceiptId && receipt.id === excludeReceiptId) continue
    for (const line of receipt.lines) {
      const prev = map.get(line.poLineId) ?? 0
      map.set(line.poLineId, prev + Math.max(0, line.receivedQty))
    }
  }
  return map
}

export function remainingQtyForPoLine(
  orderedQty: number,
  alreadyPosted: number,
): number {
  return Math.max(0, orderedQty - Math.max(0, alreadyPosted))
}

export function isPoFullyReceived(
  po: PurchaseOrder,
  receipts: GoodsReceipt[],
  excludeReceiptId?: string,
): boolean {
  const posted = postedQtyByPoLine(receipts, po.id, excludeReceiptId)
  if (po.lines.length === 0) return false
  return po.lines.every((line) => {
    const got = posted.get(line.id) ?? 0
    return got >= line.quantity
  })
}

export function createSeedGrStore(): GrStore  {
  if (isSeedBlank()) return { receipts: [] }
  const receipts: GoodsReceipt[] = [
    {
      id: "gr_seed_01",
      number: "GR-4001",
      poId: "po_seed_02",
      poNumber: "PO-3002",
      vendor: "TechSource Asia",
      date: "2026-10-18",
      status: "posted",
      notes: "First shipment — 2 of 3 laptops. Docks outstanding.",
      lines: [
        {
          id: "grl_seed_01a",
          poLineId: "pol_seed_02a",
          description: 'Laptop 14" business',
          unit: "pcs",
          orderedQty: 3,
          receivedQty: 2,
        },
        {
          id: "grl_seed_01b",
          poLineId: "pol_seed_02b",
          description: "USB-C docking station",
          unit: "pcs",
          orderedQty: 3,
          receivedQty: 0,
        },
      ],
      updatedAt: "2026-10-18T14:20:00.000Z",
    },
    {
      id: "gr_seed_02",
      number: "GR-4002",
      poId: "po_seed_01",
      poNumber: "PO-3001",
      vendor: "PrintHouse Bali",
      date: "2026-10-19",
      status: "draft",
      notes: "Awaiting warehouse confirmation before posting — Item Master linked.",
      lines: [
        {
          id: "grl_seed_02a",
          poLineId: "pol_seed_01a",
          description: "12oz paper cups",
          unit: "pcs",
          orderedQty: 500,
          receivedQty: 500,
          itemId: "inv_sup_cups",
          sku: "SUP-CUP-12",
        },
        {
          id: "grl_seed_02b",
          poLineId: "pol_seed_01b",
          description: "Butter croissant",
          unit: "pcs",
          orderedQty: 48,
          receivedQty: 48,
          itemId: "inv_food_croissant",
          sku: "FOOD-CRS-01",
        },
      ],
      updatedAt: "2026-10-19T11:00:00.000Z",
    },
    {
      id: "gr_seed_03",
      number: "GR-4003",
      poId: "po_seed_03",
      poNumber: "PO-3003",
      vendor: "SafetyFirst Supplies",
      date: "2026-10-19",
      status: "posted",
      notes: "Full PPE restock received.",
      lines: [
        {
          id: "grl_seed_03a",
          poLineId: "pol_seed_03a",
          description: "Safety gloves — nitrile L",
          unit: "box",
          orderedQty: 40,
          receivedQty: 40,
        },
        {
          id: "grl_seed_03b",
          poLineId: "pol_seed_03b",
          description: "Cable ties assortment",
          unit: "pack",
          orderedQty: 20,
          receivedQty: 20,
        },
      ],
      updatedAt: "2026-10-19T09:00:00.000Z",
    },
    {
      id: "gr_seed_04",
      number: "GR-4004",
      poId: "po_seed_01",
      poNumber: "PO-3001",
      vendor: "PrintHouse Bali",
      date: "2026-10-12",
      status: "cancelled",
      notes: "Wrong warehouse dock — cancelled and re-created as GR-4002.",
      lines: [
        {
          id: "grl_seed_04a",
          poLineId: "pol_seed_01a",
          description: "12oz paper cups",
          unit: "pcs",
          orderedQty: 500,
          receivedQty: 100,
          itemId: "inv_sup_cups",
          sku: "SUP-CUP-12",
        },
      ],
      updatedAt: "2026-10-12T16:30:00.000Z",
    },
  ]

  return { receipts }
}

function normalizeLine(
  raw: Partial<GrLine> & { id?: string },
): GrLine | null {
  const description = String(raw.description || "").trim()
  if (!description) return null
  const itemId = raw.itemId ? String(raw.itemId).trim() : ""
  const sku = raw.sku ? String(raw.sku).trim() : ""
  return {
    id: raw.id ? String(raw.id) : createLineId(),
    poLineId: String(raw.poLineId || "").trim() || createLineId(),
    description,
    unit: normalizeUnitCode(raw.unit, "pcs"),
    orderedQty: Math.max(0, Number(raw.orderedQty) || 0),
    receivedQty: Math.max(0, Number(raw.receivedQty) || 0),
    ...(itemId ? { itemId } : {}),
    ...(sku ? { sku } : {}),
  }
}

/** Cocokkan baris GR/PO ke Item Master: itemId → SKU → nama. */
export function resolveInventoryForGrLine(
  line: Pick<GrLine, "itemId" | "sku" | "description">,
  items: InventoryItem[] = loadInventory(),
): InventoryItem | undefined {
  if (line.itemId) {
    const byId = items.find((item) => item.id === line.itemId)
    if (byId) return byId
  }
  if (line.sku) {
    const bySku = findInventoryItemBySku(items, line.sku)
    if (bySku) return bySku
  }
  const needle = line.description.trim().toLowerCase()
  if (!needle) return undefined
  return items.find((item) => {
    const name = item.name.toLowerCase()
    return name === needle || name.includes(needle) || needle.includes(name)
  })
}

function normalizeReceipt(
  raw: Partial<GoodsReceipt> & { id: string },
): GoodsReceipt | null {
  if (!raw.id || !raw.number) return null
  const lines = Array.isArray(raw.lines)
    ? raw.lines
        .map((line) => normalizeLine(line as Partial<GrLine> & { id?: string }))
        .filter((line): line is GrLine => Boolean(line))
    : []

  return {
    id: raw.id,
    number: String(raw.number).trim(),
    poId: String(raw.poId || "").trim(),
    poNumber: String(raw.poNumber || "").trim() || "—",
    vendor: String(raw.vendor || "").trim() || "Unknown",
    date: String(raw.date || today()).slice(0, 10),
    status: isGrStatus(raw.status) ? raw.status : "draft",
    lines,
    notes: raw.notes ? String(raw.notes).trim() : undefined,
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

export function persistGrStore(store: GrStore) {
  localStorage.setItem(GR_STORAGE_KEY, JSON.stringify(store))
  syncStorageKeyToNest(GR_STORAGE_KEY, store)
}

export function loadGrStore(): GrStore {
  try {
    const raw = localStorage.getItem(GR_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { receipts: [] }
      const seed = createSeedGrStore()
      persistGrStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<GrStore>
    const receipts = Array.isArray(parsed.receipts)
      ? parsed.receipts
          .map((row) =>
            normalizeReceipt(row as Partial<GoodsReceipt> & { id: string }),
          )
          .filter((item): item is GoodsReceipt => Boolean(item))
      : []

    if (receipts.length === 0) {
      if (isSeedBlank()) return { receipts: [] }
      const seed = createSeedGrStore()
      persistGrStore(seed)
      return seed
    }

    return { receipts }
  } catch {
    if (isSeedBlank()) return { receipts: [] }
    const seed = createSeedGrStore()
    persistGrStore(seed)
    return seed
  }
}

export function sortReceiptsNewestFirst(
  receipts: GoodsReceipt[],
): GoodsReceipt[] {
  return [...receipts].sort((a, b) => {
    const byDate = b.date.localeCompare(a.date)
    if (byDate !== 0) return byDate
    return b.number.localeCompare(a.number)
  })
}

export function summarizeGr(
  receipts: GoodsReceipt[],
  pendingPoCount: number,
): GrSummary {
  const draftCount = receipts.filter((item) => item.status === "draft").length
  const postedThisMonthCount = receipts.filter(
    (item) => item.status === "posted" && isSameMonth(item.updatedAt),
  ).length

  return {
    draftCount,
    pendingPoCount,
    postedThisMonthCount,
  }
}

export function linesFromPo(
  po: PurchaseOrder,
  alreadyPosted: Map<string, number>,
  inventory: InventoryItem[] = loadInventory(),
): GrLine[] {
  return po.lines.map((line) => {
    const posted = alreadyPosted.get(line.id) ?? 0
    const remaining = remainingQtyForPoLine(line.quantity, posted)
    const matched = resolveInventoryForGrLine(
      {
        itemId: line.itemId,
        sku: line.sku,
        description: line.description,
      },
      inventory,
    )
    return {
      id: createLineId(),
      poLineId: line.id,
      description: matched?.name ?? line.description,
      unit: normalizeUnitCode(line.unit || matched?.unit, "pcs"),
      orderedQty: line.quantity,
      receivedQty: remaining,
      ...(matched
        ? { itemId: matched.id, sku: matched.sku }
        : {
            ...(line.itemId ? { itemId: line.itemId } : {}),
            ...(line.sku ? { sku: line.sku } : {}),
          }),
    }
  })
}

export function createGoodsReceipt(input: {
  number: string
  poId: string
  poNumber: string
  vendor: string
  date: string
  status?: GrStatus
  lines: Array<{
    poLineId: string
    description: string
    unit: string
    orderedQty: number
    receivedQty: number
    itemId?: string
    sku?: string
  }>
  notes?: string
}): GoodsReceipt | { error: string } {
  const number = input.number.trim()
  const vendor = input.vendor.trim()
  const poId = input.poId.trim()
  if (!number) return { error: "Nomor GR wajib diisi" }
  if (!vendor) return { error: "Vendor wajib diisi" }

  const lines: GrLine[] = []
  for (const line of input.lines) {
    const normalized = normalizeLine(line)
    if (!normalized) continue
    // GRN langsung (tanpa PO): ordered = received agar validasi posting konsisten.
    if (!poId && normalized.orderedQty <= 0 && normalized.receivedQty > 0) {
      normalized.orderedQty = normalized.receivedQty
    }
    lines.push(normalized)
  }
  if (lines.length === 0) {
    return { error: "Tambahkan minimal satu baris item" }
  }

  const hasReceive = lines.some((line) => line.receivedQty > 0)
  if (!hasReceive) {
    return { error: "Isi qty diterima pada minimal satu baris" }
  }

  return {
    id: createGrId(),
    number,
    poId,
    poNumber: poId ? input.poNumber.trim() || "—" : "—",
    vendor,
    date: (input.date || today()).slice(0, 10),
    status: input.status ?? "draft",
    lines,
    notes: input.notes?.trim() || undefined,
    updatedAt: nowIso(),
  }
}

export function updateGoodsReceipt(
  store: GrStore,
  id: string,
  input: {
    number: string
    poId: string
    poNumber: string
    vendor: string
    date: string
    lines: Array<{
      id?: string
      poLineId: string
      description: string
      unit: string
      orderedQty: number
      receivedQty: number
      itemId?: string
      sku?: string
    }>
    notes?: string
  },
): GrStore | { error: string } {
  const existing = store.receipts.find((item) => item.id === id)
  if (!existing) return { error: "Penerimaan barang tidak ditemukan" }
  if (existing.status !== "draft") {
    return { error: "Hanya penerimaan draf yang bisa diubah" }
  }

  const number = input.number.trim()
  const vendor = input.vendor.trim()
  const poId = input.poId.trim()
  if (!number) return { error: "Nomor GR wajib diisi" }
  if (!vendor) return { error: "Vendor wajib diisi" }

  const duplicate = store.receipts.some(
    (item) =>
      item.id !== id &&
      item.number.trim().toLowerCase() === number.toLowerCase(),
  )
  if (duplicate) return { error: "Nomor GR sudah dipakai" }

  const lines: GrLine[] = []
  for (const line of input.lines) {
    const normalized = normalizeLine(line)
    if (!normalized) continue
    if (!poId && normalized.orderedQty <= 0 && normalized.receivedQty > 0) {
      normalized.orderedQty = normalized.receivedQty
    }
    lines.push(normalized)
  }
  if (lines.length === 0) {
    return { error: "Tambahkan minimal satu baris item" }
  }

  const hasReceive = lines.some((line) => line.receivedQty > 0)
  if (!hasReceive) {
    return { error: "Isi qty diterima pada minimal satu baris" }
  }

  return {
    receipts: store.receipts.map((item) =>
      item.id === id
        ? {
            ...item,
            number,
            poId,
            poNumber: poId ? input.poNumber.trim() || "—" : "—",
            vendor,
            date: (input.date || today()).slice(0, 10),
            lines,
            notes: input.notes?.trim() || undefined,
            updatedAt: nowIso(),
          }
        : item,
    ),
  }
}

export function deleteGoodsReceipt(
  store: GrStore,
  id: string,
): GrStore | { error: string } {
  const existing = store.receipts.find((item) => item.id === id)
  if (!existing) return { error: "Penerimaan barang tidak ditemukan" }
  if (existing.status === "posted") {
    return { error: "Penerimaan yang sudah diposting tidak bisa dihapus" }
  }
  return {
    receipts: store.receipts.filter((item) => item.id !== id),
  }
}

export type PostGoodsReceiptResult =
  | {
      store: GrStore
      stockLines: number
      baseUnitsAdded: number
    }
  | { error: string }

function applyStockFromReceipt(
  receipt: GoodsReceipt,
  direction: 1 | -1,
): { error?: string; stockLines: number; baseUnits: number } {
  const inventory = loadInventory()
  let next = inventory
  let stockLines = 0
  let baseUnits = 0
  const movementLines: Array<{
    itemId: string
    sku: string
    name: string
    unit: string
    quantity: number
  }> = []

  for (const line of receipt.lines) {
    if (line.receivedQty <= 0) continue
    const item = resolveInventoryForGrLine(line, next)
    if (!item) {
      return {
        error: `Tautkan Master Item untuk "${line.description}" sebelum posting (stok tidak bisa diperbarui tanpanya).`,
        stockLines: 0,
        baseUnits: 0,
      }
    }
    const baseQty = toBaseQuantity(item, line.receivedQty, line.unit)
    if (baseQty <= 0) continue
    // Izinkan hasil negatif saat reverse (stok boleh minus setelah jual dulu).
    next = next.map((candidate) =>
      candidate.id === item.id
        ? adjustInventoryQuantity(item, direction * baseQty)
        : candidate,
    )
    stockLines += 1
    baseUnits += baseQty
    movementLines.push({
      itemId: item.id,
      sku: item.sku,
      name: item.name,
      unit: item.unit,
      quantity: baseQty,
    })
  }

  if (movementLines.length > 0) {
    const movementStore = loadMovementStore()
    const entries =
      direction > 0
        ? purchaseInMovementsFor({
            date: receipt.date,
            refNumber: receipt.number,
            refId: receipt.id,
            notes: `Goods receipt ${receipt.number}`,
            lines: movementLines,
          })
        : purchaseOutMovementsFor({
            date: today(),
            refNumber: receipt.number,
            refId: receipt.id,
            notes: `Reverse goods receipt ${receipt.number}`,
            lines: movementLines,
          })
    persistMovementStore({
      ...movementStore,
      movements: [...entries, ...movementStore.movements],
    })
  }

  if (stockLines > 0 && !persistInventory(next)) {
    return {
      error: "Gagal menyimpan inventaris setelah pembaruan stok penerimaan barang.",
      stockLines: 0,
      baseUnits: 0,
    }
  }

  return { stockLines, baseUnits }
}

function hasAnyPostedQty(receipts: GoodsReceipt[], poId: string): boolean {
  const map = postedQtyByPoLine(receipts, poId)
  for (const qty of map.values()) {
    if (qty > 0) return true
  }
  return false
}

function syncPoAfterGr(store: GrStore, poId: string): void {
  try {
    const poStore = loadPoStore()
    const po = poStore.orders.find((item) => item.id === poId)
    if (!po) return
    if (
      po.status === "sent" ||
      po.status === "partial" ||
      po.status === "received"
    ) {
      const fully = isPoFullyReceived(po, store.receipts)
      const anyPosted = hasAnyPostedQty(store.receipts, poId)
      const synced = applyPoReceiptProgress(poStore, po.id, fully, anyPosted)
      if (!("error" in synced)) {
        persistPoStore(synced)
      }
    }
  } catch {
    // PO sync is best-effort
  }
}

export function postGoodsReceipt(
  store: GrStore,
  id: string,
): PostGoodsReceiptResult {
  const existing = store.receipts.find((item) => item.id === id)
  if (!existing) return { error: "Penerimaan barang tidak ditemukan" }
  if (existing.status !== "draft") {
    return { error: "Hanya penerimaan draf yang bisa diposting" }
  }
  if (existing.lines.length === 0) {
    return { error: "Tambahkan minimal satu baris sebelum posting" }
  }
  const hasReceive = existing.lines.some((line) => line.receivedQty > 0)
  if (!hasReceive) {
    return { error: "Isi qty diterima pada minimal satu baris" }
  }

  // Batas ordered/sisa PO hanya berlaku bila GRN tertaut PO.
  if (existing.poId) {
    for (const line of existing.lines) {
      if (line.orderedQty > 0 && line.receivedQty > line.orderedQty) {
        return {
          error: `Qty diterima "${line.description}" melebihi qty dipesan`,
        }
      }
    }

    const already = postedQtyByPoLine(store.receipts, existing.poId, existing.id)
    for (const line of existing.lines) {
      const posted = already.get(line.poLineId) ?? 0
      const remaining = remainingQtyForPoLine(line.orderedQty, posted)
      if (line.receivedQty > remaining) {
        return {
          error: `Qty diterima "${line.description}" melebihi sisa PO (${remaining})`,
        }
      }
    }
  }

  // Resolve & stamp item links before stock apply (persist on receipt).
  const inventory = loadInventory()
  const stampedLines: GrLine[] = []
  for (const line of existing.lines) {
    if (line.receivedQty <= 0) {
      stampedLines.push(line)
      continue
    }
    const item = resolveInventoryForGrLine(line, inventory)
    if (!item) {
      return {
        error: `Tautkan Item Master untuk "${line.description}" sebelum posting.`,
      }
    }
    stampedLines.push({
      ...line,
      itemId: item.id,
      sku: item.sku,
      description: line.description || item.name,
      unit: normalizeUnitCode(line.unit, item.unit),
    })
  }

  const stamped: GoodsReceipt = { ...existing, lines: stampedLines }
  const stock = applyStockFromReceipt(stamped, 1)
  if (stock.error) return { error: stock.error }

  const nextGr: GrStore = {
    receipts: store.receipts.map((item) =>
      item.id === id
        ? {
            ...stamped,
            status: "posted" as const,
            updatedAt: nowIso(),
          }
        : item,
    ),
  }

  if (existing.poId) syncPoAfterGr(nextGr, existing.poId)

  return {
    store: nextGr,
    stockLines: stock.stockLines,
    baseUnitsAdded: stock.baseUnits,
  }
}

export function cancelGoodsReceipt(
  store: GrStore,
  id: string,
): GrStore | { error: string } {
  const existing = store.receipts.find((item) => item.id === id)
  if (!existing) return { error: "Penerimaan barang tidak ditemukan" }
  if (existing.status !== "draft") {
    return { error: "Hanya penerimaan draf yang bisa dibatalkan" }
  }
  return {
    receipts: store.receipts.map((item) =>
      item.id === id
        ? { ...item, status: "cancelled" as const, updatedAt: nowIso() }
        : item,
    ),
  }
}

/**
 * Batalkan GRN yang sudah diposting: stok dikembalikan, PO dihitung ulang.
 * Pola production (erp-master): void posted receipt dengan reverse stock.
 */
export function reversePostedGoodsReceipt(
  store: GrStore,
  id: string,
): PostGoodsReceiptResult {
  const existing = store.receipts.find((item) => item.id === id)
  if (!existing) return { error: "Penerimaan barang tidak ditemukan" }
  if (existing.status !== "posted") {
    return { error: "Hanya penerimaan terposting yang bisa dibalik" }
  }

  const stock = applyStockFromReceipt(existing, -1)
  if (stock.error) return { error: stock.error }

  const nextGr: GrStore = {
    receipts: store.receipts.map((item) =>
      item.id === id
        ? { ...item, status: "cancelled" as const, updatedAt: nowIso() }
        : item,
    ),
  }

  if (existing.poId) syncPoAfterGr(nextGr, existing.poId)

  return {
    store: nextGr,
    stockLines: stock.stockLines,
    baseUnitsAdded: -stock.baseUnits,
  }
}

/** Buat baris kosong untuk GRN langsung (tanpa PO). */
export function createManualGrLine(partial?: {
  description?: string
  unit?: string
  receivedQty?: number
  itemId?: string
  sku?: string
}): GrLine {
  const receivedQty = Math.max(0, partial?.receivedQty ?? 0)
  return {
    id: createLineId(),
    poLineId: createLineId(),
    description: partial?.description?.trim() || "",
    unit: normalizeUnitCode(partial?.unit, "pcs"),
    orderedQty: receivedQty,
    receivedQty,
    ...(partial?.itemId ? { itemId: partial.itemId } : {}),
    ...(partial?.sku ? { sku: partial.sku } : {}),
  }
}

export function canEditGr(status: GrStatus): boolean {
  return status === "draft"
}

export function canPostGr(status: GrStatus): boolean {
  return status === "draft"
}

export function canCancelGr(status: GrStatus): boolean {
  return status === "draft"
}

export function canReverseGr(status: GrStatus): boolean {
  return status === "posted"
}

export function canDeleteGr(status: GrStatus): boolean {
  return status === "draft" || status === "cancelled"
}
