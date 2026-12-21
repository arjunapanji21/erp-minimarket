/**
 * Impor pack LUNAKERAS (JSON) → erp-minimarket.
 *
 * Pack dari skrip ETL → berkas `lunakeras-migration-pack`.
 * Live: catalog + HPP + vendors.
 * Batch sisa → `opening_balance` (informatif, tidak menambah qty).
 * PO/GR → arsip dokumen (tanpa apply stok).
 */

import {
  adjustInventoryQuantity,
  applyInventoryImport,
  loadInventory,
  parseLegacyCatalogCsv,
  persistInventory,
  toBaseQuantity,
  type InventoryImportMode,
  type InventoryItem,
} from "@/lib/inventory-store"
import {
  appendPosSale,
  loadPosSales,
  upsertPosSales,
  type PosSaleLine,
  type PosSaleRecord,
} from "@/lib/pos-sales-store"
import { enqueuePosItem } from "@/lib/pos-master-sync"
import {
  upsertShiftHistory,
  type ShiftHistoryEntry,
} from "@/lib/pos-security-store"
import {
  loadMovementStore,
  persistMovementStore,
  type StockMovement,
} from "@/lib/movement-store"
import {
  loadPoStore,
  persistPoStore,
  type PoLine,
  type PoStatus,
  type PurchaseOrder,
} from "@/lib/po-store"
import {
  loadGrStore,
  persistGrStore,
  type GoodsReceipt,
  type GrLine,
} from "@/lib/gr-store"
import {
  applyVendorImport,
  loadVendorStore,
  parseVendorsImportJson,
  persistVendorStore,
  type VendorImportMode,
} from "@/lib/vendor-store"
import {
  loadValuationStore,
  mergeItemUnitCosts,
  persistValuationStore,
} from "@/lib/valuation-store"
import { loadCurrencySettings } from "@/lib/currency-settings"
import { businessDate } from "@/lib/business-day"

export const MIGRATION_PACK_FORMAT = "lunakeras-migration-pack"

export type MigrationPackBatch = {
  legacyBatchId?: string
  sku: string
  qty: number
  unitCost?: number
  batchRef?: string
  date?: string
  unit?: string
  grnNumber?: string
  supplierName?: string
}

export type MigrationPackPoLine = {
  legacyLineId?: string
  sku?: string
  description: string
  unit: string
  quantity: number
  unitPrice: number
}

export type MigrationPackPo = {
  legacyPoId?: string
  number: string
  vendor: string
  vendorCode?: string
  date: string
  status?: string
  notes?: string
  lines: MigrationPackPoLine[]
}

export type MigrationPackGrLine = {
  legacyLineId?: string
  sku?: string
  description: string
  unit: string
  orderedQty: number
  receivedQty: number
  unitCost?: number
}

export type MigrationPackGr = {
  legacyGrnId?: string
  number: string
  legacyPoId?: string
  poNumber?: string
  vendor: string
  date: string
  status?: string
  notes?: string
  lines: MigrationPackGrLine[]
}

export type MigrationPackSaleLine = {
  sku: string
  name?: string
  unit?: string
  quantity: number
  unitPrice: number
  lineTotal?: number
  discount?: number
  /** HPP per satuan jual — untuk laba kotor. */
  unitCost?: number
}

export type MigrationPackSale = {
  legacyId?: string
  saleNo: string
  completedAt: string
  cashierName?: string
  cashierUsername?: string
  legacyShiftId?: string
  paymentMethod?: string
  tendered?: number
  change?: number
  subtotal?: number
  discount?: number
  tax?: number
  total: number
  /**
   * `none` = arsip laporan (qty sudah di DO) — default untuk historicalSales.
   * `deduct` = offline belum sync — potong stok + antre Nest.
   */
  stockEffect?: "none" | "deduct"
  lines: MigrationPackSaleLine[]
}

export type MigrationPackShift = {
  legacyShiftId: string
  cashierName?: string
  cashierUsername?: string
  openedAt: string
  closedAt?: string
  openingCash?: number
  expectedCash?: number
  countedCash?: number | null
  variance?: number | null
  shiftNumber?: number
  status?: string
  notes?: string
}

/** @deprecated gunakan MigrationPackSale */
export type MigrationPackOfflineSale = MigrationPackSale
/** @deprecated gunakan MigrationPackSaleLine */
export type MigrationPackOfflineSaleLine = MigrationPackSaleLine

export type MigrationPack = {
  format: typeof MIGRATION_PACK_FORMAT
  version: number
  source?: string
  generatedAt?: string
  catalogCsv: string
  vendors: unknown[]
  batches?: MigrationPackBatch[]
  purchaseOrders?: MigrationPackPo[]
  goodsReceipts?: MigrationPackGr[]
  /** Penjualan periode (omzet/laba) — default tanpa potong stok. */
  historicalSales?: MigrationPackSale[]
  /** Nota kasir offline belum sync — potong stok. */
  offlineSales?: MigrationPackSale[]
  /** Riwayat shift kasir. */
  shifts?: MigrationPackShift[]
  notes?: string[]
}

export type MigrationPackApplyResult = {
  ok: boolean
  error?: string
  itemsCreated: number
  itemsUpdated: number
  itemsSkipped: number
  hppUpdated: number
  vendorsCreated: number
  vendorsUpdated: number
  vendorsSkipped: number
  batchesLinked: number
  purchaseOrdersImported: number
  goodsReceiptsImported: number
  offlineSalesImported: number
  historicalSalesImported: number
  shiftsImported: number
  warnings: string[]
}

function emptyFail(error: string, warnings: string[] = []): MigrationPackApplyResult {
  return {
    ok: false,
    error,
    itemsCreated: 0,
    itemsUpdated: 0,
    itemsSkipped: 0,
    hppUpdated: 0,
    vendorsCreated: 0,
    vendorsUpdated: 0,
    vendorsSkipped: 0,
    batchesLinked: 0,
    purchaseOrdersImported: 0,
    goodsReceiptsImported: 0,
    offlineSalesImported: 0,
    historicalSalesImported: 0,
    shiftsImported: 0,
    warnings,
  }
}

function isPack(raw: unknown): raw is MigrationPack {
  if (!raw || typeof raw !== "object") return false
  const o = raw as Record<string, unknown>
  return (
    o.format === MIGRATION_PACK_FORMAT &&
    typeof o.catalogCsv === "string" &&
    Array.isArray(o.vendors)
  )
}

/** Parse teks file JSON pack (atau bungkus `{ pack: … }`). */
export function parseLunakerasMigrationPack(text: string): { pack: MigrationPack | null; error?: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { pack: null, error: "File JSON tidak valid." }
  }
  if (raw && typeof raw === "object" && "pack" in (raw as object)) {
    raw = (raw as { pack: unknown }).pack
  }
  if (!isPack(raw)) {
    return {
      pack: null,
      error:
        "Bukan pack LUNAKERAS (butuh format lunakeras-migration-pack + catalogCsv + vendors).",
    }
  }
  if (Number(raw.version) > 1) {
    return { pack: null, error: `Versi pack ${raw.version} belum didukung aplikasi ini.` }
  }
  return { pack: raw }
}

/** @deprecated Alias internal. */
export const parseMigrationPack = parseLunakerasMigrationPack

function mapPoStatus(raw: string | undefined): PoStatus {
  const s = String(raw || "").toLowerCase()
  if (s === "sent" || s === "submitted") return "sent"
  if (s === "partial") return "partial"
  if (s === "cancelled" || s === "canceled" || s === "rejected") return "cancelled"
  if (s === "closed") return "closed"
  if (s === "draft") return "draft"
  return "received"
}

function nowIso(): string {
  return new Date().toISOString()
}

function batchNotes(batch: MigrationPackBatch): string {
  const parts = ["Impor pack (batch sisa)"]
  const unitCost = Number(batch.unitCost)
  if (Number.isFinite(unitCost) && unitCost > 0) parts.push(`HPP ${unitCost}`)
  if (batch.supplierName) parts.push(batch.supplierName)
  return parts.join(" · ")
}

export type MigrationPackProgress = {
  phase: string
  detail: string
  percent: number
}

/**
 * Terapkan pack ke store lokal + sync Nest (async, yield ke UI antar fase).
 * Mode default inventory=`update`, vendor=`skip` — cocok cutover PC master fresh.
 */
export async function applyMigrationPack(
  pack: MigrationPack,
  opts?: {
    inventoryMode?: InventoryImportMode
    vendorMode?: VendorImportMode
    onProgress?: (p: MigrationPackProgress) => void
  },
): Promise<MigrationPackApplyResult> {
  const { yieldEvery, yieldToUi } = await import("@/lib/heavy-work")
  const report = (phase: string, detail: string, percent: number) => {
    opts?.onProgress?.({ phase, detail, percent })
  }
  const warnings: string[] = []
  const inventoryMode = opts?.inventoryMode ?? "update"
  const vendorMode = opts?.vendorMode ?? "skip"

  report("katalog", "Membaca CSV katalog…", 2)
  await yieldToUi()
  const parsed = parseLegacyCatalogCsv(pack.catalogCsv)
  if (parsed.drafts.length === 0) {
    return emptyFail(
      "Pack tidak berisi baris katalog valid.",
      parsed.errors.map((e) => e.message),
    )
  }
  for (const err of parsed.errors.slice(0, 20)) {
    warnings.push(`Katalog baris ${err.line}: ${err.message}`)
  }

  report(
    "katalog",
    `Mengimpor ${parsed.drafts.length.toLocaleString("id-ID")} item…`,
    8,
  )
  await yieldToUi()
  const invResult = applyInventoryImport(loadInventory(), parsed.drafts, inventoryMode)
  await yieldToUi()
  if (!persistInventory(invResult.items)) {
    return {
      ...emptyFail("Penyimpanan penuh — katalog tidak bisa disimpan.", warnings),
      itemsCreated: invResult.created,
      itemsUpdated: invResult.updated,
      itemsSkipped: invResult.skipped,
    }
  }
  if (Object.keys(invResult.costsByItemId).length > 0) {
    persistValuationStore(mergeItemUnitCosts(loadValuationStore(), invResult.costsByItemId))
  }
  await yieldToUi()

  const { drafts: vendorDrafts, errors: vendorParseErrors } = parseVendorsImportJson(
    JSON.stringify(pack.vendors),
  )
  for (const err of vendorParseErrors.slice(0, 10)) warnings.push(err.message)
  const vendorResult = applyVendorImport(loadVendorStore(), vendorDrafts, vendorMode)
  persistVendorStore(vendorResult.store)
  for (const err of vendorResult.errors.slice(0, 10)) warnings.push(err.message)

  const itemsBySku = new Map(
    invResult.items.map((item) => [item.sku.toUpperCase(), item] as const),
  )

  /**
   * Batch sisa → opening_balance (tidak mengubah qty live).
   * Batch pertama per SKU memakai id `opening-{itemId}` agar sync Nest
   * tidak menulis SALDO-AWAL ganda untuk item baru.
   */
  const batches = Array.isArray(pack.batches) ? pack.batches : []
  report("batch", `Memproses ${batches.length.toLocaleString("id-ID")} batch…`, 18)
  await yieldToUi()
  const claimedOpeningId = new Set<string>()
  const batchMovements: StockMovement[] = []
  for (let bi = 0; bi < batches.length; bi++) {
    const batch = batches[bi]
    await yieldEvery(bi, 80)
    if (bi > 0 && bi % 400 === 0) {
      report(
        "batch",
        `Batch ${bi.toLocaleString("id-ID")}/${batches.length.toLocaleString("id-ID")}…`,
        18 + Math.round((bi / Math.max(1, batches.length)) * 12),
      )
    }
    const sku = String(batch.sku || "").trim().toUpperCase()
    const item = itemsBySku.get(sku)
    if (!item) {
      warnings.push(`Batch SKU tidak ada di katalog: ${sku || "(kosong)"}`)
      continue
    }
    const qty = Number(batch.qty)
    if (!Number.isFinite(qty) || qty <= 0) continue
    const legacyId = String(batch.legacyBatchId || "").trim()
    const openingId = `opening-${item.id}`
    const id = claimedOpeningId.has(item.id)
      ? `opening-batch-${legacyId || `${item.id}-${batchMovements.length}`}`
      : openingId
    claimedOpeningId.add(item.id)
    const ref = String(batch.batchRef || batch.grnNumber || legacyId || "BATCH").trim()
    batchMovements.push({
      id,
      date: (batch.date || businessDate(new Date())).slice(0, 10),
      type: "opening_balance",
      itemId: item.id,
      sku: item.sku,
      name: item.name,
      unit: String(batch.unit || item.unit || "pcs"),
      quantity: qty,
      fromLocationId: "",
      toLocationId: "warehouse",
      locationId: "warehouse",
      refNumber: ref.slice(0, 64),
      transferId: legacyId ? `legacy-batch-${legacyId}` : "",
      notes: batchNotes(batch),
    })
  }

  const movementStore = loadMovementStore()
  const existingIds = new Set(movementStore.movements.map((m) => m.id))
  const newBatchMoves = batchMovements.filter((m) => !existingIds.has(m.id))
  if (newBatchMoves.length > 0) {
    persistMovementStore({
      ...movementStore,
      movements: [...newBatchMoves, ...movementStore.movements],
    })
  }

  report("dokumen", "Mengimpor PO / GR arsip…", 32)
  await yieldToUi()
  const currency = loadCurrencySettings().code
  const poStore = loadPoStore()
  const poByLegacy = new Map<string, string>()
  for (const order of poStore.orders) {
    const m = /legacy_po_id=([^\s|]+)/.exec(order.notes || "")
    if (m?.[1]) poByLegacy.set(m[1], order.id)
  }
  const existingPoNumbers = new Set(poStore.orders.map((o) => o.number.toUpperCase()))
  const importedPos: PurchaseOrder[] = []
  for (const draft of pack.purchaseOrders ?? []) {
    const legacy = String(draft.legacyPoId || "").trim()
    if (legacy && poByLegacy.has(legacy)) continue
    const number = String(draft.number || "").trim()
    if (!number || existingPoNumbers.has(number.toUpperCase())) continue
    const lines: PoLine[] = (draft.lines || [])
      .map((line, i) => ({
        id: `pol_mig_${legacy || number}_${i}`,
        description: String(line.description || line.sku || "Item").trim(),
        quantity: Math.max(0, Number(line.quantity) || 0),
        unit: String(line.unit || "pcs").trim() || "pcs",
        unitPrice: Math.max(0, Number(line.unitPrice) || 0),
      }))
      .filter((l) => l.quantity > 0)
    if (lines.length === 0) continue
    const id = `po_mig_${legacy || number.replace(/\W+/g, "_").slice(0, 24)}`
    const order: PurchaseOrder = {
      id,
      number,
      vendor: String(draft.vendor || "Pemasok").trim(),
      date: (draft.date || businessDate(new Date())).slice(0, 10),
      status: mapPoStatus(draft.status),
      currency,
      lines,
      notes: [draft.notes, legacy ? `legacy_po_id=${legacy}` : null, "imported-from-legacy-pack"]
        .filter(Boolean)
        .join(" | "),
      updatedAt: nowIso(),
    }
    importedPos.push(order)
    existingPoNumbers.add(number.toUpperCase())
    if (legacy) poByLegacy.set(legacy, id)
  }
  if (importedPos.length > 0) {
    persistPoStore({ orders: [...importedPos, ...poStore.orders] })
  }

  const grStore = loadGrStore()
  const existingGrNumbers = new Set(grStore.receipts.map((r) => r.number.toUpperCase()))
  const importedGrs: GoodsReceipt[] = []
  const grDrafts = pack.goodsReceipts ?? []
  for (let gi = 0; gi < grDrafts.length; gi++) {
    const draft = grDrafts[gi]
    await yieldEvery(gi, 40)
    const legacy = String(draft.legacyGrnId || "").trim()
    const number = String(draft.number || "").trim()
    if (!number || existingGrNumbers.has(number.toUpperCase())) continue
    if (legacy && grStore.receipts.some((r) => r.notes?.includes(`legacy_grn_id=${legacy}`))) {
      continue
    }
    const poId = draft.legacyPoId ? poByLegacy.get(String(draft.legacyPoId)) : undefined
    const lines: GrLine[] = (draft.lines || []).map((line, i) => {
      const sku = String(line.sku || "").trim().toUpperCase()
      const item = sku ? itemsBySku.get(sku) : undefined
      const unitCost = Math.max(0, Number(line.unitCost) || 0)
      return {
        id: `grl_mig_${legacy || number}_${i}`,
        poLineId: "",
        description: String(line.description || line.sku || "Item").trim(),
        unit: String(line.unit || "pcs").trim() || "pcs",
        orderedQty: Math.max(0, Number(line.orderedQty) || 0),
        receivedQty: Math.max(0, Number(line.receivedQty) || 0),
        itemId: item?.id,
        sku: item?.sku || line.sku,
        unitCost: unitCost > 0 ? unitCost : undefined,
      }
    })
    const id = `gr_mig_${legacy || number.replace(/\W+/g, "_").slice(0, 24)}`
    importedGrs.push({
      id,
      number,
      poId: poId || "",
      poNumber: String(draft.poNumber || "").trim(),
      vendor: String(draft.vendor || "Pemasok").trim(),
      date: (draft.date || businessDate(new Date())).slice(0, 10),
      status: "posted",
      invoiceStatus: "none",
      lines,
      notes: [
        draft.notes,
        legacy ? `legacy_grn_id=${legacy}` : null,
        "imported-from-legacy-pack-archive",
        "stok tidak diubah (qty dari katalog cutover)",
      ]
        .filter(Boolean)
        .join(" | "),
      updatedAt: nowIso(),
    })
    existingGrNumbers.add(number.toUpperCase())
  }
  if (importedGrs.length > 0) {
    persistGrStore({ receipts: [...importedGrs, ...grStore.receipts] })
  }

  const builtSales: PosSaleRecord[] = []
  let inventoryAfterSales: InventoryItem[] = invResult.items
  let offlineSalesImported = 0
  let historicalSalesImported = 0

  const saleDrafts: Array<MigrationPackSale & { _deduct: boolean }> = [
    ...(pack.historicalSales ?? []).map((s) => ({
      ...s,
      _deduct: s.stockEffect === "deduct",
    })),
    ...(pack.offlineSales ?? []).map((s) => ({
      ...s,
      _deduct: s.stockEffect !== "none",
    })),
  ]

  report(
    "penjualan",
    `Mengimpor ${saleDrafts.length.toLocaleString("id-ID")} nota penjualan…`,
    48,
  )
  await yieldToUi()

  const existingSales = loadPosSales()
  const existingSaleNos = new Set(existingSales.map((s) => s.saleNo.toUpperCase()))
  const existingSaleIds = new Set(existingSales.map((s) => s.id))

  for (let si = 0; si < saleDrafts.length; si++) {
    const draft = saleDrafts[si]
    await yieldEvery(si, 40)
    if (si > 0 && si % 200 === 0) {
      report(
        "penjualan",
        `Nota ${si.toLocaleString("id-ID")}/${saleDrafts.length.toLocaleString("id-ID")}…`,
        48 + Math.round((si / Math.max(1, saleDrafts.length)) * 35),
      )
    }
    const saleNo = String(draft.saleNo || "").trim()
    const legacyId = String(draft.legacyId || "").trim()
    const saleId = legacyId
      ? `sale_mig_${legacyId}`
      : `sale_mig_${saleNo.replace(/\W+/g, "_").slice(0, 40)}`
    if (!saleNo) {
      warnings.push("Nota penjualan tanpa nomor — dilewati.")
      continue
    }
    if (existingSaleNos.has(saleNo.toUpperCase()) || existingSaleIds.has(saleId)) {
      continue
    }
    const lines: PosSaleLine[] = []
    for (const line of draft.lines || []) {
      const sku = String(line.sku || "").trim().toUpperCase()
      const item = itemsBySku.get(sku)
      if (!item) {
        warnings.push(`Nota ${saleNo}: SKU tidak ada di katalog (${sku || "kosong"})`)
        continue
      }
      const qty = Math.max(0, Number(line.quantity) || 0)
      if (qty <= 0) continue
      const unit = String(line.unit || item.unit || "pcs").trim() || item.unit
      const unitPrice = Math.max(0, Number(line.unitPrice) || 0)
      const lineTotal =
        Number.isFinite(Number(line.lineTotal)) && Number(line.lineTotal) > 0
          ? Number(line.lineTotal)
          : unitPrice * qty
      const unitCost = Math.max(0, Number(line.unitCost) || 0)
      const baseQuantity = toBaseQuantity(item, qty, unit)
      lines.push({
        productId: item.id,
        name: String(line.name || item.name).trim() || item.name,
        sku: item.sku,
        quantity: qty,
        unit,
        baseQuantity,
        unitPrice,
        lineTotal,
        ...(unitCost > 0 ? { unitCost } : {}),
      })
    }
    if (lines.length === 0) {
      warnings.push(`Nota ${saleNo}: tidak ada baris valid.`)
      continue
    }
    const cashierName = String(draft.cashierName || "Kasir migrasi").trim() || "Kasir migrasi"
    const cashierUsername = String(
      draft.cashierUsername || cashierName.toLowerCase().replace(/\s+/g, ".") || "kasir",
    )
      .trim()
      .slice(0, 64)
    const completedRaw = String(draft.completedAt || nowIso())
    const completedAt = completedRaw.includes("T")
      ? completedRaw.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(completedRaw)
        ? completedRaw
        : `${completedRaw}Z`
      : completedRaw
    const total = Math.max(0, Number(draft.total) || lines.reduce((s, l) => s + l.lineTotal, 0))
    const subtotal = Math.max(
      0,
      Number(draft.subtotal) || lines.reduce((s, l) => s + l.lineTotal, 0),
    )
    const discount = Math.max(0, Number(draft.discount) || 0)
    const tax = Math.max(0, Number(draft.tax) || 0)
    const tendered = Math.max(0, Number(draft.tendered) || total)
    const change = Math.max(0, Number(draft.change) || Math.max(0, tendered - total))
    const paymentMethod = String(draft.paymentMethod || "cash").toLowerCase() || "cash"
    const legacyShift = String(draft.legacyShiftId || "").trim()
    const sale: PosSaleRecord = {
      id: saleId,
      saleNo,
      registerCode: "MIG",
      shiftId: legacyShift ? `shift_mig_${legacyShift}` : null,
      cashierUsername,
      cashierName,
      completedAt,
      lines,
      itemCount: lines.reduce((s, l) => s + l.quantity, 0),
      subtotal,
      discount,
      tax,
      total,
      paymentMethod,
      paymentAccountId: null,
      tendered,
      change,
      paymentReference: legacyId || null,
      status: "completed",
    }
    if (draft._deduct) {
      for (const line of lines) {
        const item = inventoryAfterSales.find((i) => i.id === line.productId)
        if (!item) continue
        const next = adjustInventoryQuantity(item, -(line.baseQuantity ?? line.quantity))
        inventoryAfterSales = inventoryAfterSales.map((c) =>
          c.id === item.id ? next : c,
        )
        itemsBySku.set(next.sku.toUpperCase(), next)
      }
      appendPosSale(sale)
      // A bulk import of offline receipts has no cashier waiting on it, so it goes through the outbox
      // journal (batched, retried) instead of one awaited POST per receipt. A full disk throws here.
      enqueuePosItem({ kind: "sale", sale })
      offlineSalesImported += 1
    } else {
      builtSales.push(sale)
      historicalSalesImported += 1
    }
    existingSaleNos.add(saleNo.toUpperCase())
    existingSaleIds.add(saleId)
  }

  if (builtSales.length > 0) {
    report("penjualan", `Menyimpan ${builtSales.length.toLocaleString("id-ID")} nota historis…`, 88)
    await yieldToUi()
    upsertPosSales(builtSales)
    // SoT Nest: arsip laporan tanpa potong stok — agar slave hydrate omzet sama.
    report(
      "penjualan",
      `Mempublikasikan ${builtSales.length.toLocaleString("id-ID")} nota arsip ke Nest…`,
      90,
    )
    await yieldToUi()
    try {
      const { publishArchiveSalesToMaster } = await import("@/lib/pos-master-sync")
      await publishArchiveSalesToMaster(builtSales, {
        onProgress: (done, total) => {
          report(
            "penjualan",
            `Arsip Nest ${done.toLocaleString("id-ID")}/${total.toLocaleString("id-ID")}…`,
            90 + Math.round((done / Math.max(1, total)) * 5),
          )
        },
      })
    } catch (error) {
      warnings.push(
        `Gagal publikasi arsip penjualan ke Nest: ${
          error instanceof Error ? error.message : String(error)
        } — gunakan Pengaturan → Peran LAN → Sync sekarang.`,
      )
    }
  }
  if (offlineSalesImported > 0) {
    persistInventory(inventoryAfterSales)
  }

  report("shift", "Mengimpor riwayat shift kasir…", 92)
  await yieldToUi()
  const shiftEntries: ShiftHistoryEntry[] = []
  for (const draft of pack.shifts ?? []) {
    const legacy = String(draft.legacyShiftId || "").trim()
    if (!legacy) continue
    const openedAt = String(draft.openedAt || "").trim()
    if (!openedAt) continue
    const closedAt = String(draft.closedAt || openedAt).trim() || openedAt
    const cashierName = String(draft.cashierName || "Kasir").trim() || "Kasir"
    const cashierUsername = String(
      draft.cashierUsername || cashierName.toLowerCase().replace(/\s+/g, ".") || "kasir",
    )
      .trim()
      .slice(0, 64)
    const openingCash = Math.max(0, Number(draft.openingCash) || 0)
    const expectedCash = Math.max(0, Number(draft.expectedCash) || openingCash)
    const countedCash =
      draft.countedCash == null || !Number.isFinite(Number(draft.countedCash))
        ? null
        : Number(draft.countedCash)
    const variance =
      draft.variance == null || !Number.isFinite(Number(draft.variance))
        ? countedCash == null
          ? null
          : countedCash - expectedCash
        : Number(draft.variance)
    shiftEntries.push({
      id: `shift_mig_${legacy}`,
      cashierUsername,
      cashierName,
      openedAt: openedAt.includes("T")
        ? openedAt.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(openedAt)
          ? openedAt
          : `${openedAt}Z`
        : openedAt,
      openingCash,
      transactionCount: 0,
      cashSalesTotal: 0,
      virtual: false,
      closedAt: closedAt.includes("T")
        ? closedAt.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(closedAt)
          ? closedAt
          : `${closedAt}Z`
        : closedAt,
      countedCash,
      expectedCash,
      variance,
      closedBy: cashierUsername,
    })
  }
  const shiftsImported = upsertShiftHistory(shiftEntries)
  report("selesai", "Menyelesaikan impor…", 98)
  await yieldToUi()

  return {
    ok: true,
    itemsCreated: invResult.created,
    itemsUpdated: invResult.updated,
    itemsSkipped: invResult.skipped,
    hppUpdated: Object.keys(invResult.costsByItemId).length,
    vendorsCreated: vendorResult.created,
    vendorsUpdated: vendorResult.updated,
    vendorsSkipped: vendorResult.skipped,
    batchesLinked: newBatchMoves.length,
    purchaseOrdersImported: importedPos.length,
    goodsReceiptsImported: importedGrs.length,
    offlineSalesImported,
    historicalSalesImported,
    shiftsImported,
    warnings,
  }
}
