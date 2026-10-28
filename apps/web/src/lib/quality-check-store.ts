import { isSeedBlank } from "@/lib/seed-profile"
import {
  adjustInventoryQuantity,
  createSeedInventory,
  type InventoryItem,
} from "@/lib/inventory-store"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import {
  adjustmentMovementsFor,
  type MovementStore,
} from "@/lib/movement-store"
import { businessDate } from "@/lib/business-day"

/**
 * Quality Checks (Output QC) — frontend/localStorage only.
 *
 * STOCK MODEL (important — read before changing finalize):
 * Work Orders already post `production_in` for the produced quantity when
 * they complete, so finished units are in inventory *before* QC inspects
 * them. QC therefore NEVER adds stock. The only stock effect in this module
 * is the optional, exactly-once correction on finalize:
 *
 *   Finalize + failedQty > 0 + disposition "scrap"
 *     → deduct failedQty from the finished product's global quantity and
 *       book ONE signed `adjustment` movement (ref = QC number,
 *       notes "QC reject — scrap adjustment").
 *   Disposition "rework" / "use_as_is", or failedQty = 0
 *     → no stock change at all.
 *
 * Invariants:
 *  1. passedQty + failedQty === inspectedQty, all >= 0, inspectedQty > 0.
 *  2. The scrap adjustment runs exactly once per QC record: it only runs in
 *     `finalizeQualityCheck` (draft → finalized), sets `stockAdjusted: true`,
 *     and `canCancelQualityCheck` refuses finalized+adjusted records so the
 *     deduction can never be orphaned or repeated. Drafts never touch stock.
 *  3. Scrap finalize is BLOCKED (no state change) when current finished
 *     stock < failedQty — the inspector must change disposition instead.
 *  4. For Work-Order-sourced checks, cumulative inspected across FINALIZED
 *     QCs for that WO must not exceed the WO's producedQty (when known).
 *     Draft/cancelled QCs do not consume the allowance.
 *  5. Seeded finalized+scrap records carry `stockAdjusted: true` as a
 *     historical flag only — loading seed data never deducts stock.
 */
export const QUALITY_CHECK_STORAGE_KEY = "starter.manufacturing.quality-checks"
export const QUALITY_CHECK_UPDATED_EVENT = "starter:quality-check-updated"

export type QualityCheckStatus = "draft" | "finalized" | "cancelled"
export type QualityCheckSource = "work_order" | "standalone"
export type QualityCheckResult = "passed" | "failed" | "partial"
export type QualityCheckDisposition = "rework" | "scrap" | "use_as_is"
export type ChecklistResult = "pass" | "fail" | "na"

export type ChecklistItem = { id: string; label: string; result: ChecklistResult }
export type DefectEntry = { id: string; reason: string; qty: number; note?: string }

export type QualityCheck = {
  id: string
  number: string
  date: string
  sourceType: QualityCheckSource
  workOrderId?: string
  workOrderNumber?: string
  productItemId: string
  productSku: string
  productName: string
  unit: string
  inspectedQty: number
  passedQty: number
  failedQty: number
  checklist: ChecklistItem[]
  defects: DefectEntry[]
  inspector: string
  disposition?: QualityCheckDisposition
  status: QualityCheckStatus
  /** True once the scrap stock deduction has been applied (exactly once). */
  stockAdjusted: boolean
  finalizedAt?: string
  notes?: string
  createdAt: string
  updatedAt: string
}

export type QualityCheckStore = { checks: QualityCheck[] }

export const QUALITY_CHECK_STATUSES: { label: string; value: QualityCheckStatus }[] = [
  { label: "Draft", value: "draft" },
  { label: "Finalized", value: "finalized" },
  { label: "Dibatalkan", value: "cancelled" },
]
export const QUALITY_CHECK_RESULTS: { label: string; value: QualityCheckResult }[] = [
  { label: "Passed", value: "passed" },
  { label: "Failed", value: "failed" },
  { label: "Partial", value: "partial" },
]
export const QUALITY_CHECK_DISPOSITIONS: { label: string; value: QualityCheckDisposition }[] = [
  { label: "Rework", value: "rework" },
  { label: "Scrap / Reject", value: "scrap" },
  { label: "Use as-is", value: "use_as_is" },
]
export const DEFECT_REASONS = [
  "Scratch", "Wrong size", "Packaging damage", "Contamination", "Underweight", "Label error", "Other",
] as const
export const CHECKLIST_LABELS = ["Visual", "Packaging", "Weight / Size", "Function / Taste", "Labeling"] as const
export const QC_INSPECTORS = ["Ayu Lestari", "Bima Prasetyo", "Sari Wulandari", "Rizky Ramadhan", "Quality Lead"]

export function qualityCheckStatusLabel(s: QualityCheckStatus): string {
  return QUALITY_CHECK_STATUSES.find((x) => x.value === s)?.label ?? s
}
export function dispositionLabel(d?: QualityCheckDisposition): string {
  return QUALITY_CHECK_DISPOSITIONS.find((x) => x.value === d)?.label ?? "—"
}
export function defaultChecklist(): ChecklistItem[] {
  return CHECKLIST_LABELS.map((label, i) => ({ id: `chk_${i + 1}`, label, result: "pass" as const }))
}

function today(): string { return businessDate(new Date()) }
function nowIso(): string { return new Date().toISOString() }
function createId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}
function isStatus(v: unknown): v is QualityCheckStatus { return v === "draft" || v === "finalized" || v === "cancelled" }
function isSource(v: unknown): v is QualityCheckSource { return v === "work_order" || v === "standalone" }
function isDisposition(v: unknown): v is QualityCheckDisposition { return v === "rework" || v === "scrap" || v === "use_as_is" }
function isChecklistResult(v: unknown): v is ChecklistResult { return v === "pass" || v === "fail" || v === "na" }
function isSameMonth(dateStr: string, ref = new Date()): boolean {
  const d = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(d.getTime())) return false
  return d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth()
}

/* ------------------------------------------------------------------ */
/* Derived                                                             */
/* ------------------------------------------------------------------ */

export function qcResult(qc: Pick<QualityCheck, "passedQty" | "failedQty">): QualityCheckResult {
  if (qc.failedQty <= 0) return "passed"
  if (qc.passedQty <= 0) return "failed"
  return "partial"
}
export function qcResultLabel(r: QualityCheckResult): string {
  return QUALITY_CHECK_RESULTS.find((x) => x.value === r)?.label ?? r
}
export function passRate(qc: Pick<QualityCheck, "passedQty" | "inspectedQty">): number {
  return qc.inspectedQty > 0 ? (Math.max(0, qc.passedQty) / qc.inspectedQty) * 100 : 0
}
export function nextQualityCheckNumber(checks: QualityCheck[]): string {
  let max = 1000
  for (const c of checks) {
    const m = /^QC-(\d+)$/i.exec(c.number.trim())
    if (!m) continue
    const n = Number(m[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  return `QC-${max + 1}`
}
export function sortQualityChecksNewestFirst(checks: QualityCheck[]): QualityCheck[] {
  return [...checks].sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))
}
/** Inspected qty already consumed by FINALIZED QCs for a WO (drafts/cancelled excluded). */
export function finalizedInspectedForWorkOrder(checks: QualityCheck[], workOrderId: string, excludeId?: string): number {
  return checks
    .filter((c) => c.status === "finalized" && c.sourceType === "work_order" && c.workOrderId === workOrderId && c.id !== excludeId)
    .reduce((s, c) => s + Math.max(0, c.inspectedQty), 0)
}

export type QualityCheckSummary = {
  inspectionsThisMonth: number
  unitsInspected: number
  overallPassRate: number
  failedThisMonth: number
  scrapAdjustedThisMonth: number
}
export function summarizeQualityChecks(checks: QualityCheck[], ref = new Date()): QualityCheckSummary {
  const finalized = checks.filter((c) => c.status === "finalized")
  const inspected = finalized.reduce((s, c) => s + Math.max(0, c.inspectedQty), 0)
  const passed = finalized.reduce((s, c) => s + Math.max(0, c.passedQty), 0)
  const thisMonthFinalized = finalized.filter((c) => isSameMonth(c.date, ref))
  return {
    inspectionsThisMonth: checks.filter((c) => c.status !== "cancelled" && isSameMonth(c.date, ref)).length,
    unitsInspected: inspected,
    overallPassRate: inspected > 0 ? (passed / inspected) * 100 : 0,
    failedThisMonth: thisMonthFinalized.reduce((s, c) => s + Math.max(0, c.failedQty), 0),
    scrapAdjustedThisMonth: thisMonthFinalized
      .filter((c) => c.stockAdjusted)
      .reduce((s, c) => s + Math.max(0, c.failedQty), 0),
  }
}

export type ProductDefectSummary = {
  id: string; productItemId: string; productSku: string; productName: string
  inspected: number; passed: number; failed: number; passRate: number
}
export type DefectReasonSummary = { reason: string; qty: number; occurrences: number }

/** Defect analysis derived from FINALIZED checks only. */
export function defectAnalysis(checks: QualityCheck[]): { byProduct: ProductDefectSummary[]; byReason: DefectReasonSummary[] } {
  const finalized = checks.filter((c) => c.status === "finalized")
  const productMap = new Map<string, ProductDefectSummary>()
  for (const c of finalized) {
    const key = c.productItemId || c.productSku
    const row = productMap.get(key) ?? {
      id: key, productItemId: c.productItemId, productSku: c.productSku, productName: c.productName,
      inspected: 0, passed: 0, failed: 0, passRate: 0,
    }
    row.inspected += Math.max(0, c.inspectedQty); row.passed += Math.max(0, c.passedQty); row.failed += Math.max(0, c.failedQty)
    productMap.set(key, row)
  }
  const byProduct = [...productMap.values()]
    .map((r) => ({ ...r, passRate: r.inspected > 0 ? (r.passed / r.inspected) * 100 : 0 }))
    .sort((a, b) => b.inspected - a.inspected || a.productName.localeCompare(b.productName))
  const reasonMap = new Map<string, DefectReasonSummary>()
  for (const c of finalized) {
    for (const d of c.defects) {
      const row = reasonMap.get(d.reason) ?? { reason: d.reason, qty: 0, occurrences: 0 }
      row.qty += Math.max(0, d.qty); row.occurrences += 1
      reasonMap.set(d.reason, row)
    }
  }
  const byReason = [...reasonMap.values()].sort((a, b) => b.qty - a.qty || a.reason.localeCompare(b.reason))
  return { byProduct, byReason }
}

export function canEditQualityCheck(c: Pick<QualityCheck, "status">): boolean { return c.status === "draft" }
export function canFinalizeQualityCheck(c: Pick<QualityCheck, "status">): boolean { return c.status === "draft" }
export function canCancelQualityCheck(c: Pick<QualityCheck, "status" | "stockAdjusted">): boolean {
  return c.status === "draft" || (c.status === "finalized" && !c.stockAdjusted)
}
export function canDeleteQualityCheck(c: Pick<QualityCheck, "status">): boolean { return c.status === "draft" }

/* ------------------------------------------------------------------ */
/* Seed                                                                */
/* ------------------------------------------------------------------ */

export function createSeedQualityCheckStore(): QualityCheckStore  {
  if (isSeedBlank()) return { checks: [] }
  const items = createSeedInventory()
  const bySku = (sku: string) => items.find((i) => i.sku === sku)!
  const checklist = (overrides: Partial<Record<string, ChecklistResult>> = {}): ChecklistItem[] =>
    CHECKLIST_LABELS.map((label, i) => ({ id: `chk_s_${i + 1}`, label, result: overrides[label] ?? "pass" }))
  const base = {
    checklist: checklist(), defects: [] as DefectEntry[], stockAdjusted: false,
  }
  const mug = bySku("MRCH-MUG-01")
  const tote = bySku("MRCH-TOTE-01")
  const espresso = bySku("BEV-ESP-1KG")
  // WO-1001 (seed WO) produced 4 mugs: QC-1001 (2) + QC-1002 (2) = 4 — at the cap, never over.
  return {
    checks: [
      {
        ...base, id: "qc_seed_01", number: "QC-1001", date: "2026-10-14",
        sourceType: "work_order", workOrderId: "wo_seed_01", workOrderNumber: "WO-1001",
        productItemId: mug.id, productSku: mug.sku, productName: mug.name, unit: mug.unit,
        inspectedQty: 2, passedQty: 2, failedQty: 0,
        inspector: "Ayu Lestari", status: "finalized", finalizedAt: "2026-10-14T15:30:00.000Z",
        notes: "First half of the WO-1001 mug gift sets — all checks passed.",
        createdAt: "2026-10-14T14:00:00.000Z", updatedAt: "2026-10-14T15:30:00.000Z",
      },
      {
        ...base, id: "qc_seed_02", number: "QC-1002", date: "2026-10-15",
        sourceType: "work_order", workOrderId: "wo_seed_01", workOrderNumber: "WO-1001",
        productItemId: mug.id, productSku: mug.sku, productName: mug.name, unit: mug.unit,
        inspectedQty: 2, passedQty: 1, failedQty: 1,
        checklist: checklist({ Packaging: "fail" }),
        defects: [{ id: "def_s02a", reason: "Packaging damage", qty: 1, note: "Crushed gift box corner" }],
        inspector: "Sari Wulandari", disposition: "scrap", status: "finalized",
        // Historical: stock was already deducted when this was finalized.
        // This flag is data only — loading seeds never deducts again.
        stockAdjusted: true, finalizedAt: "2026-10-15T11:00:00.000Z",
        notes: "One unit scrapped for packaging damage — finished stock adjusted at finalize.",
        createdAt: "2026-10-15T10:00:00.000Z", updatedAt: "2026-10-15T11:00:00.000Z",
      },
      {
        ...base, id: "qc_seed_03", number: "QC-1003", date: "2026-10-17",
        sourceType: "standalone",
        productItemId: tote.id, productSku: tote.sku, productName: tote.name, unit: tote.unit,
        inspectedQty: 3, passedQty: 0, failedQty: 3,
        checklist: checklist({ Visual: "fail", "Weight / Size": "fail" }),
        defects: [
          { id: "def_s03a", reason: "Wrong size", qty: 2, note: "Strap length out of tolerance" },
          { id: "def_s03b", reason: "Label error", qty: 1 },
        ],
        inspector: "Bima Prasetyo", disposition: "rework", status: "finalized", finalizedAt: "2026-10-17T13:00:00.000Z",
        notes: "Whole batch sent back for rework — no stock change.",
        createdAt: "2026-10-17T12:00:00.000Z", updatedAt: "2026-10-17T13:00:00.000Z",
      },
      {
        ...base, id: "qc_seed_04", number: "QC-1004", date: "2026-10-20",
        sourceType: "work_order", workOrderId: "wo_seed_02", workOrderNumber: "WO-1002",
        productItemId: tote.id, productSku: tote.sku, productName: tote.name, unit: tote.unit,
        inspectedQty: 2, passedQty: 1, failedQty: 1,
        checklist: checklist({ Packaging: "fail" }),
        defects: [{ id: "def_s04a", reason: "Scratch", qty: 1 }],
        inspector: "Ayu Lestari", disposition: "rework", status: "draft",
        notes: "Draft — tote bundles from WO-1002 still being inspected.",
        createdAt: "2026-10-20T09:00:00.000Z", updatedAt: "2026-10-20T09:30:00.000Z",
      },
      {
        ...base, id: "qc_seed_05", number: "QC-1005", date: "2026-10-19",
        sourceType: "standalone",
        productItemId: espresso.id, productSku: espresso.sku, productName: espresso.name, unit: espresso.unit,
        inspectedQty: 5, passedQty: 5, failedQty: 0,
        inspector: "Quality Lead", status: "finalized", finalizedAt: "2026-10-19T10:00:00.000Z",
        notes: "Standalone spot check of espresso bags before retail kitting.",
        createdAt: "2026-10-19T09:00:00.000Z", updatedAt: "2026-10-19T10:00:00.000Z",
      },
    ],
  }
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

function normalizeChecklist(raw: unknown): ChecklistItem[] {
  if (!Array.isArray(raw)) return defaultChecklist()
  const out = raw
    .map((r, i) => {
      const item = r as Partial<ChecklistItem>
      const label = String(item.label || "").trim()
      if (!label) return null
      return { id: String(item.id || `chk_${i + 1}`), label, result: isChecklistResult(item.result) ? item.result : "pass" as const }
    })
    .filter((c): c is ChecklistItem => Boolean(c))
  return out.length > 0 ? out : defaultChecklist()
}
function normalizeDefects(raw: unknown): DefectEntry[] {
  if (!Array.isArray(raw)) return []
  const out: DefectEntry[] = []
  raw.forEach((r, i) => {
    const d = r as Partial<DefectEntry>
    const reason = String(d.reason || "").trim()
    if (!reason) return
    out.push({ id: String(d.id || `def_${i + 1}`), reason, qty: Math.max(0, Number(d.qty) || 0), ...(d.note ? { note: String(d.note) } : {}) })
  })
  return out
}
function normalizeCheck(raw: Partial<QualityCheck> & { id: string }): QualityCheck | null {
  if (!raw.id || !raw.number || !raw.productName) return null
  return {
    id: raw.id,
    number: String(raw.number).trim(),
    date: String(raw.date || today()).slice(0, 10),
    sourceType: isSource(raw.sourceType) ? raw.sourceType : "standalone",
    workOrderId: raw.workOrderId ? String(raw.workOrderId) : undefined,
    workOrderNumber: raw.workOrderNumber ? String(raw.workOrderNumber) : undefined,
    productItemId: String(raw.productItemId || ""),
    productSku: String(raw.productSku || ""),
    productName: String(raw.productName),
    unit: String(raw.unit || "pcs"),
    inspectedQty: Math.max(0, Number(raw.inspectedQty) || 0),
    passedQty: Math.max(0, Number(raw.passedQty) || 0),
    failedQty: Math.max(0, Number(raw.failedQty) || 0),
    checklist: normalizeChecklist(raw.checklist),
    defects: normalizeDefects(raw.defects),
    inspector: String(raw.inspector || ""),
    disposition: isDisposition(raw.disposition) ? raw.disposition : undefined,
    status: isStatus(raw.status) ? raw.status : "draft",
    stockAdjusted: Boolean(raw.stockAdjusted),
    finalizedAt: raw.finalizedAt ? String(raw.finalizedAt) : undefined,
    notes: raw.notes ? String(raw.notes) : undefined,
    createdAt: String(raw.createdAt || nowIso()),
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

export function persistQualityCheckStore(store: QualityCheckStore): boolean {
  try {
    localStorage.setItem(QUALITY_CHECK_STORAGE_KEY, JSON.stringify(store))
    syncStorageKeyToNest(QUALITY_CHECK_STORAGE_KEY, store)
  } catch { return false }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(QUALITY_CHECK_UPDATED_EVENT))
  return true
}
export function loadQualityCheckStore(): QualityCheckStore {
  try {
    const raw = localStorage.getItem(QUALITY_CHECK_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { checks: [] }
      const seed = createSeedQualityCheckStore(); persistQualityCheckStore(seed); return seed
    }
    const parsed = JSON.parse(raw) as Partial<QualityCheckStore>
    const checks = Array.isArray(parsed.checks)
      ? parsed.checks.map((r) => normalizeCheck(r as Partial<QualityCheck> & { id: string })).filter((c): c is QualityCheck => Boolean(c))
      : []
    if (checks.length === 0) {
      if (isSeedBlank()) return { checks: [] }
      const seed = createSeedQualityCheckStore(); persistQualityCheckStore(seed); return seed
    }
    return { checks }
  } catch {
    if (isSeedBlank()) return { checks: [] }
    const seed = createSeedQualityCheckStore(); persistQualityCheckStore(seed); return seed
  }
}

/* ------------------------------------------------------------------ */
/* CRUD + lifecycle                                                    */
/* ------------------------------------------------------------------ */

export type QualityCheckInput = {
  date: string
  sourceType: QualityCheckSource
  workOrderId?: string
  workOrderNumber?: string
  productItemId: string
  productSku: string
  productName: string
  unit: string
  inspectedQty: number
  passedQty: number
  failedQty: number
  checklist: ChecklistItem[]
  defects: DefectEntry[]
  inspector: string
  disposition?: QualityCheckDisposition
  notes?: string
  /** Caller's view of the WO cap, when known. Enforced for WO-sourced checks. */
  producedQty?: number | null
}

function validateQuantities(input: QualityCheckInput): string | null {
  if (!input.productItemId) return "Select a product to inspect"
  if (!Number.isFinite(input.inspectedQty) || input.inspectedQty <= 0) return "Inspected quantity must be greater than 0"
  if (!Number.isFinite(input.passedQty) || input.passedQty < 0) return "Passed quantity cannot be negative"
  if (!Number.isFinite(input.failedQty) || input.failedQty < 0) return "Failed quantity cannot be negative"
  if (input.passedQty + input.failedQty !== input.inspectedQty)
    return `Passed + failed must equal inspected (${input.passedQty} + ${input.failedQty} ≠ ${input.inspectedQty})`
  if (input.failedQty > 0 && !input.disposition) return "Select a disposition for the failed units"
  for (const d of input.defects) {
    if (!d.reason.trim()) return "Each defect needs a reason"
    if (!Number.isFinite(d.qty) || d.qty <= 0) return "Defect quantity must be greater than 0"
  }
  return null
}

/** WO cap check (invariant 4). `producedQty` null/undefined = WO unknown → no cap. */
function validateWorkOrderCap(
  checks: QualityCheck[], input: QualityCheckInput, excludeId?: string,
): string | null {
  if (input.sourceType !== "work_order" || !input.workOrderId) return null
  if (input.producedQty === null || input.producedQty === undefined) return null
  const already = finalizedInspectedForWorkOrder(checks, input.workOrderId, excludeId)
  if (already + input.inspectedQty > input.producedQty)
    return `Inspected total for ${input.workOrderNumber ?? "this work order"} would exceed produced qty — already inspected ${already} of ${input.producedQty}, this check adds ${input.inspectedQty}`
  return null
}

function toFields(input: QualityCheckInput) {
  return {
    date: (input.date || today()).slice(0, 10),
    sourceType: input.sourceType,
    workOrderId: input.sourceType === "work_order" ? input.workOrderId : undefined,
    workOrderNumber: input.sourceType === "work_order" ? input.workOrderNumber : undefined,
    productItemId: input.productItemId,
    productSku: input.productSku.trim(),
    productName: input.productName.trim(),
    unit: input.unit.trim() || "pcs",
    inspectedQty: input.inspectedQty,
    passedQty: input.passedQty,
    failedQty: input.failedQty,
    checklist: input.checklist.map((c) => ({ ...c })),
    defects: input.defects.map((d) => ({ id: d.id || createId("def"), reason: d.reason.trim(), qty: d.qty, note: d.note?.trim() || undefined })),
    inspector: input.inspector.trim(),
    disposition: input.failedQty > 0 ? input.disposition : undefined,
    notes: input.notes?.trim() || undefined,
  }
}

export function createQualityCheck(store: QualityCheckStore, input: QualityCheckInput): QualityCheckStore | { error: string } {
  const error = validateQuantities(input) ?? validateWorkOrderCap(store.checks, input)
  if (error) return { error }
  const check: QualityCheck = {
    id: createId("qc"),
    number: nextQualityCheckNumber(store.checks),
    ...toFields(input),
    status: "draft",
    stockAdjusted: false,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
  return { checks: [check, ...store.checks] }
}

export function updateQualityCheck(store: QualityCheckStore, id: string, input: QualityCheckInput): QualityCheckStore | { error: string } {
  const existing = store.checks.find((c) => c.id === id)
  if (!existing) return { error: "Quality check not found" }
  if (!canEditQualityCheck(existing)) return { error: "Only draft quality checks can be edited" }
  const error = validateQuantities(input) ?? validateWorkOrderCap(store.checks, input, id)
  if (error) return { error }
  return { checks: store.checks.map((c) => (c.id === id ? { ...c, ...toFields(input), updatedAt: nowIso() } : c)) }
}

export function deleteQualityCheck(store: QualityCheckStore, id: string): QualityCheckStore | { error: string } {
  const existing = store.checks.find((c) => c.id === id)
  if (!existing) return { error: "Quality check not found" }
  if (!canDeleteQualityCheck(existing)) return { error: "Only draft quality checks can be deleted" }
  return { checks: store.checks.filter((c) => c.id !== id) }
}

export function cancelQualityCheck(store: QualityCheckStore, id: string): QualityCheckStore | { error: string } {
  const existing = store.checks.find((c) => c.id === id)
  if (!existing) return { error: "Quality check not found" }
  if (existing.status === "cancelled") return { error: "This quality check is already cancelled" }
  if (!canCancelQualityCheck(existing))
    return { error: "Cannot cancel a finalized check whose scrap stock was already adjusted — the deduction would be orphaned" }
  return { checks: store.checks.map((c) => (c.id === id ? { ...c, status: "cancelled" as const, updatedAt: nowIso() } : c)) }
}

export type FinalizeQualityCheckResult = {
  qualityChecks: QualityCheckStore
  inventory: InventoryItem[]
  movements: MovementStore
  check: QualityCheck
  stockAdjusted: boolean
}

/**
 * Draft → Finalized. The ONLY stock-touching operation in this module.
 * Callers must persist all three returned stores. Guarded by status +
 * `stockAdjusted`, so the scrap deduction can never run twice.
 * `producedQty` (when known) enforces the per-WO inspected cap.
 */
export function finalizeQualityCheck(
  store: QualityCheckStore,
  id: string,
  inventory: InventoryItem[],
  movementStore: MovementStore,
  producedQty?: number | null,
): FinalizeQualityCheckResult | { error: string } {
  const existing = store.checks.find((c) => c.id === id)
  if (!existing) return { error: "Quality check not found" }
  if (existing.status === "finalized") return { error: "This quality check has already been finalized" }
  if (!canFinalizeQualityCheck(existing)) return { error: `Cannot finalize a ${qualityCheckStatusLabel(existing.status).toLowerCase()} quality check` }
  if (existing.stockAdjusted) return { error: "Stock for this quality check has already been adjusted" }

  const qtyError = validateQuantities(existing)
  if (qtyError) return { error: qtyError }
  // Invariant 4: cumulative finalized inspected for this WO must not exceed producedQty (when known).
  if (producedQty !== undefined && producedQty !== null && existing.sourceType === "work_order" && existing.workOrderId) {
    const already = finalizedInspectedForWorkOrder(store.checks, existing.workOrderId, id)
    if (already + existing.inspectedQty > producedQty)
      return { error: `Inspected total for ${existing.workOrderNumber ?? "this work order"} would exceed produced qty — already inspected ${already} of ${producedQty}, this check adds ${existing.inspectedQty}` }
  }

  const wantsScrap = existing.failedQty > 0 && existing.disposition === "scrap"
  let nextInventory = inventory
  let nextMovements = movementStore
  let stockAdjusted = false

  if (wantsScrap) {
    const item = inventory.find((i) => i.id === existing.productItemId)
    if (!item) return { error: `Finished product "${existing.productName}" was not found in inventory — cannot adjust stock` }
    if (item.quantity < existing.failedQty)
      return {
        error: `Insufficient finished stock to scrap ${existing.failedQty} unit${existing.failedQty === 1 ? "" : "s"} of ${existing.productName} — only ${item.quantity} on hand. Change the disposition to Rework or Use as-is, or restock first.`,
      }
    nextInventory = inventory.map((i) => (i.id === item.id ? adjustInventoryQuantity(i, -existing.failedQty) : i))
    const adjustments = adjustmentMovementsFor({
      date: today(),
      locationId: "warehouse",
      refNumber: existing.number,
      refId: existing.id,
      notes: "QC reject — scrap adjustment",
      lines: [{ itemId: item.id, sku: item.sku, name: item.name, unit: item.unit, quantity: -existing.failedQty }],
    })
    nextMovements = { ...movementStore, movements: [...adjustments, ...movementStore.movements] }
    stockAdjusted = true
  }

  const finalized: QualityCheck = {
    ...existing,
    status: "finalized",
    stockAdjusted,
    finalizedAt: nowIso(),
    updatedAt: nowIso(),
  }
  return {
    qualityChecks: { checks: store.checks.map((c) => (c.id === id ? finalized : c)) },
    inventory: nextInventory,
    movements: nextMovements,
    check: finalized,
    stockAdjusted,
  }
}
