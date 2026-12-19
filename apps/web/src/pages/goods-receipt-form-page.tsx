"use client"

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom"
import {
  ArrowLeftIcon,
  ClipboardCheckIcon,
  PackageCheckIcon,
  SaveIcon,
  Undo2Icon,
  XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import { purchasePostingBlockedReason } from "@/lib/collection-write-policy"
import { FormSkeleton } from "@/components/loading-skeletons"
import { GrLinesKeyboardTable } from "@/components/goods-receipt/gr-lines-keyboard-table"
import { PurchaseReturnDialog } from "@/components/goods-receipt/purchase-return-dialog"
import { ShellMainContent } from "@/components/shell-main-content"
import { VendorCombobox } from "@/components/vendor-combobox"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent } from "@starter/ui/card"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { SearchableSelect } from "@/components/searchable-select"
import { useSidebar } from "@starter/ui/sidebar"
import { Textarea } from "@starter/ui/textarea"
import { formatMoney, loadCurrencySettings } from "@/lib/currency-settings"
import { useTx } from "@/lib/i18n"
import {
  factorToBase,
  INVENTORY_STORAGE_KEY,
  INVENTORY_UPDATED_EVENT,
  loadInventory,
  loadInventoryAsync,
  priceForUnit,
  type InventoryItem,
} from "@/lib/inventory-store"
import {
  canCancelGr,
  canEditGr,
  canPostGr,
  canReverseGr,
  cancelGoodsReceipt,
  createGoodsReceipt,
  createManualGrLine,
  GR_NO_BILL_TREATMENTS,
  GR_STORAGE_KEY,
  linesFromPo,
  listReceivablePos,
  loadGrStore,
  nextGrNumber,
  persistGrStore,
  postGoodsReceipt,
  postedQtyByPoLine,
  remainingQtyForPoLine,
  updateGoodsReceipt,
  type GoodsReceipt,
  type GrEditInput,
  type GrStore,
} from "@/lib/gr-store"
import { GR_PAY_MODES, grPayModeOf, resolveGrPayment } from "@/lib/gr-payment"
import {
  grPaidAtReceipt,
  resolveGrInvoiceAmount,
  listOpenApBillsForVendorName,
  grNumberHasJournal,
  postGrToAccountsPayable,
} from "@/lib/gr-ap-bridge"
import { reverseGoodsReceiptFully } from "@/lib/gr-reversal"
import { checkGrRevisable, reviseGoodsReceipt } from "@/lib/gr-revise"
import { GrReviseDialog } from "@/components/goods-receipt/gr-revise-dialog"
import { GrReverseDialog } from "@/components/goods-receipt/gr-reverse-dialog"
import {
  emptyGrForm,
  GR_NONE_PO,
  poKeyFor,
  resolvePoLink,
  resolveVendorId,
  toLineFormState,
  type GrFormState,
  type GrLineFormState,
} from "@/lib/gr-form-state"
import {
  formatMarginInput,
  formatMoneyInput,
  marginFromCostAndSell,
  parseMarginInput,
  parseMoneyInput,
  sellFromCostAndMargin,
} from "@/lib/gr-pricing"
import {
  computeGrPurchaseTaxTotals,
  GR_PURCHASE_TAX_MODES,
  type GrPurchaseTaxMode,
} from "@/lib/gr-purchase-tax"
import { loadTaxSettings } from "@/lib/tax-settings"
import { computeGrDiscountTotals, grNetCostLines } from "@/lib/gr-discount"
import { DiscountKindToggle } from "@/components/goods-receipt/gr-discount-kind-toggle"
import {
  loadValuationStore,
  unitCostFor,
} from "@/lib/valuation-store"
import { findVendorByIdOrName } from "@/lib/vendor-store"
import { loadPoStore, PO_STORAGE_KEY, type PurchaseOrder } from "@/lib/po-store"
import { formatTanggal } from "@/lib/format-date"
import { FileTextIcon, PackageIcon, PencilIcon, PrinterIcon } from "lucide-react"
import { ItemBarcodeLabelDialog } from "@/components/item-barcode-labels/item-barcode-label-dialog"
import {
  buildLabelLinesFromGr,
  type ItemBarcodeLabelLine,
} from "@/lib/item-barcode-label"

/** Empty → no discount; otherwise the raw number so the store can reject negatives. */
function parseDiscountInput(raw: string): number | undefined {
  const cleaned = raw.replace(/\s/g, "").replace(/,/g, ".")
  if (!cleaned) return undefined
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : undefined
}

function StatusBadge({ status }: { status: GoodsReceipt["status"] }) {
  const tx = useTx()
  if (status === "posted") {
    return (
      <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400">
        <PackageCheckIcon className="size-3.5" />
        {tx("Posted", "Diposting")}
      </Badge>
    )
  }
  if (status === "cancelled" || status === "reversed") {
    return (
      <Badge variant="outline" className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive">
        <XCircleIcon className="size-3.5" />
        {status === "reversed" ? tx("Reversed", "Dibalik") : tx("Cancelled", "Dibatalkan")}
      </Badge>
    )
  }
  return (
    <Badge variant="secondary" className="gap-1 px-1.5">
      <FileTextIcon className="size-3.5" />
      {tx("Draft", "Draft")}
    </Badge>
  )
}

/** Form fields for an existing receipt (editing a draft, viewing, or revising a posted one). */
function receiptToFormState(receipt: GoodsReceipt, receipts: GoodsReceipt[]): GrFormState {
  const already = postedQtyByPoLine(receipts, receipt.poId, receipt.id)
  return {
    number: receipt.number,
    poKey: receipt.poId && receipt.poNumber ? `${receipt.poId}::${receipt.poNumber}` : GR_NONE_PO,
    vendorId: resolveVendorId(receipt.vendorId, receipt.vendor),
    vendor: receipt.vendor,
    date: receipt.date,
    status: receipt.status,
    payMode: grPayModeOf(receipt.invoiceStatus, Boolean(receipt.poId)),
    paidFromKind: receipt.paidFromKind ?? "cash",
    invoiceAmount:
      receipt.invoiceAmount != null && receipt.invoiceAmount > 0 ? String(receipt.invoiceAmount) : "",
    invoiceAmountPaid:
      receipt.invoiceAmountPaid != null && receipt.invoiceAmountPaid > 0
        ? String(receipt.invoiceAmountPaid)
        : "",
    noBillTreatment: receipt.noBillTreatment ?? "cash",
    purchaseTaxMode: receipt.purchaseTaxMode ?? "none",
    purchaseTaxPercent: String(receipt.purchaseTaxPercent ?? loadTaxSettings().ratePercent ?? 11),
    discountKind: receipt.discountKind ?? "percent",
    discountValue:
      receipt.discountValue != null && receipt.discountValue > 0 ? String(receipt.discountValue) : "",
    notes: receipt.notes ?? "",
    lines: receipt.lines.map((line) => {
      const posted = already.get(line.poLineId) ?? 0
      return toLineFormState({
        ...line,
        key: line.id,
        remainingHint: remainingQtyForPoLine(line.orderedQty, posted),
      })
    }),
  }
}

export function GoodsReceiptFormPage() {
  const tx = useTx()
  const navigate = useNavigate()
  const { setOpen: setSidebarOpen } = useSidebar()
  const { id: routeId } = useParams<{ id: string }>()
  const [searchParams] = useSearchParams()
  const isCreate = !routeId || routeId === "new"
  const editingId = isCreate ? null : routeId

  const [store, setStore] = useState<GrStore>({ receipts: [] })
  const [receivablePos, setReceivablePos] = useState<PurchaseOrder[]>([])
  // Deferred: start empty so first paint is not blocked by 25k+ SKU sync parse.
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([])
  const [inventoryReady, setInventoryReady] = useState(false)
  const [form, setForm] = useState<GrFormState>(() => emptyGrForm())
  const [hydrated, setHydrated] = useState(false)
  const [labelDialogOpen, setLabelDialogOpen] = useState(false)
  const [returnDialogOpen, setReturnDialogOpen] = useState(false)
  const [reverseDialogOpen, setReverseDialogOpen] = useState(false)
  const [reviseMode, setReviseMode] = useState(false)
  const [reviseDialogOpen, setReviseDialogOpen] = useState(false)
  const [labelLines, setLabelLines] = useState<ItemBarcodeLabelLine[]>([])
  const [navigateAfterLabels, setNavigateAfterLabels] = useState(false)

  function openLabelPrint(
    receipt: GoodsReceipt,
    opts?: { navigateAfter?: boolean },
  ) {
    let inventory = inventoryItems
    try {
      inventory = loadInventory()
    } catch {
      /* keep deferred snapshot */
    }
    const lines = buildLabelLinesFromGr(receipt, inventory)
    setLabelLines(lines)
    setNavigateAfterLabels(Boolean(opts?.navigateAfter))
    setLabelDialogOpen(true)
  }

  // Fokus penuh seperti erp-master create GRN: sembunyikan sidebar saat entri.
  // Hanya saat mount/unmount: `setOpen` berubah identitas tiap sidebar dibuka/ditutup,
  // jika dijadikan dependency efek ini menutup ulang sidebar sehingga tak bisa dibuka.
  const setSidebarOpenRef = useRef(setSidebarOpen)
  setSidebarOpenRef.current = setSidebarOpen
  useEffect(() => {
    setSidebarOpenRef.current(false)
    return () => setSidebarOpenRef.current(true)
  }, [])

  // Alt+S → simpan draft (pola erp-master).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.altKey && (e.key === "s" || e.key === "S"))) return
      if (e.isComposing) return
      e.preventDefault()
      document.getElementById("gr-save-draft-btn")?.click()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  function refreshPos() {
    setReceivablePos(listReceivablePos())
  }

  async function refreshInventory() {
    try {
      const items = await loadInventoryAsync()
      setInventoryItems(items.filter((item) => item.status !== "archived"))
    } catch {
      setInventoryItems([])
    } finally {
      setInventoryReady(true)
    }
  }

  function commitStore(next: GrStore) {
    setStore(next)
    persistGrStore(next)
    refreshPos()
  }

  useEffect(() => {
    const nextStore = loadGrStore()
    setStore(nextStore)
    refreshPos()
    void refreshInventory()

    if (isCreate) {
      const base = emptyGrForm(nextGrNumber(nextStore.receipts))
      const poParam = searchParams.get("po")
      if (poParam) {
        const po =
          listReceivablePos().find((p) => p.id === poParam) ??
          loadPoStore().orders.find((p) => p.id === poParam)
        if (po) {
          const already = postedQtyByPoLine(nextStore.receipts, po.id)
          const seeded = linesFromPo(po, already)
          const matched = findVendorByIdOrName(po.vendor)
          setForm({
            ...base,
            poKey: poKeyFor(po),
            vendorId: matched?.id ?? "",
            vendor: po.vendor,
            payMode: "credit",
            lines: seeded.map((line) =>
              toLineFormState({
                ...line,
                key: line.id,
                remainingHint: remainingQtyForPoLine(line.orderedQty, already.get(line.poLineId) ?? 0),
              }),
            ),
          })
          setHydrated(true)
          return
        }
      }
      // Baris kosong di tabel (add-row) — pola erp-master, tanpa seed palsu.
      setForm(base)
      setHydrated(true)
      return
    }

    const receipt = nextStore.receipts.find((r) => r.id === editingId)
    if (!receipt) {
      toast.error(tx("Receipt not found", "Penerimaan tidak ditemukan"))
      navigate("/procurement/goods-receipt", { replace: true })
      return
    }
    setForm(receiptToFormState(receipt, nextStore.receipts))
    setHydrated(true)
  }, [editingId, isCreate, navigate, searchParams, tx])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === PO_STORAGE_KEY || event.key === GR_STORAGE_KEY || event.key === null) {
        refreshPos()
        if (event.key === GR_STORAGE_KEY || event.key === null) setStore(loadGrStore())
      }
      if (event.key === INVENTORY_STORAGE_KEY || event.key === null) {
        void refreshInventory()
      }
    }
    const onInventoryUpdated = () => {
      void refreshInventory()
    }
    window.addEventListener("storage", onStorage)
    window.addEventListener(INVENTORY_UPDATED_EVENT, onInventoryUpdated)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener(INVENTORY_UPDATED_EVENT, onInventoryUpdated)
    }
  }, [])

  const editingReceipt = editingId
    ? store.receipts.find((r) => r.id === editingId)
    : undefined
  // A posted receipt opens read-only; "Ubah GRN" unlocks it for a revision.
  const formReadOnly = Boolean(editingReceipt && !canEditGr(editingReceipt.status)) && !reviseMode
  const vendorLocked = reviseMode && Boolean(editingReceipt && grPaidAtReceipt(editingReceipt) > 0)
  const isDirectReceipt = form.poKey === GR_NONE_PO
  const linksToAp = form.payMode !== "none"

  const openApBills = useMemo(
    () => (form.vendor.trim() ? listOpenApBillsForVendorName(form.vendor) : []),
    [form.vendor],
  )

  // Total tagihan = nilai GRN yang sama persis dengan yang dipakai saat posting (resolveGrInvoiceAmount).
  const grTotal = useMemo(() => {
    const { poId, poNumber } = resolvePoLink(form.poKey)
    const docDiscount = parseDiscountInput(form.discountValue)
    const draftReceipt: GoodsReceipt = {
      id: "tmp",
      number: form.number || "TMP",
      poId,
      poNumber,
      vendor: form.vendor,
      vendorId: form.vendorId || undefined,
      date: form.date,
      status: "draft",
      invoiceAmount: Number(form.invoiceAmount) || undefined,
      purchaseTaxMode: form.purchaseTaxMode,
      purchaseTaxPercent: Number(form.purchaseTaxPercent) || 11,
      ...(docDiscount !== undefined
        ? { discountKind: form.discountKind, discountValue: docDiscount }
        : {}),
      lines: form.lines.map((line) => {
        const lineDiscount = parseDiscountInput(line.discountValue)
        return {
          id: line.id || line.key,
          poLineId: line.poLineId,
          description: line.description,
          unit: line.unit,
          orderedQty: Number(line.orderedQty) || 0,
          receivedQty: Number(line.receivedQty) || 0,
          itemId: line.itemId || undefined,
          sku: line.sku || undefined,
          ...(line.unitCost.trim() !== "" ? { unitCost: parseMoneyInput(line.unitCost) } : {}),
          ...(lineDiscount !== undefined
            ? { discountKind: line.discountKind, discountValue: lineDiscount }
            : {}),
        }
      }),
      updatedAt: form.date,
    }
    return resolveGrInvoiceAmount(draftReceipt)
  }, [form])
  const downPaymentInput = Number(form.invoiceAmountPaid) || 0
  const payment = useMemo(
    () => resolveGrPayment({ mode: form.payMode, total: grTotal, downPayment: downPaymentInput }),
    [form.payMode, grTotal, downPaymentInput],
  )

  const totalReceived = useMemo(
    () => form.lines.reduce((sum, l) => sum + (Number(l.receivedQty) || 0), 0),
    [form.lines],
  )

  // Discounts first (line, then final), then PPN on the discounted amount — same order as posting.
  const discountInput = useMemo(
    () => ({
      lines: form.lines.map((line) => ({
        receivedQty: Number(line.receivedQty) || 0,
        unitCost: parseMoneyInput(line.unitCost),
        discountKind: line.discountKind,
        discountValue: parseMoneyInput(line.discountValue),
      })),
      discountKind: form.discountKind,
      discountValue: parseMoneyInput(form.discountValue),
    }),
    [form.lines, form.discountKind, form.discountValue],
  )
  const discountTotals = useMemo(() => computeGrDiscountTotals(discountInput), [discountInput])

  const purchaseTaxTotals = useMemo(
    () =>
      computeGrPurchaseTaxTotals({
        lines: grNetCostLines(discountInput),
        mode: form.purchaseTaxMode,
        ratePercent: Number(form.purchaseTaxPercent) || 0,
      }),
    [discountInput, form.purchaseTaxMode, form.purchaseTaxPercent],
  )

  const poSelectOptions = useMemo(() => {
    const map = new Map<string, PurchaseOrder>()
    for (const po of receivablePos) map.set(poKeyFor(po), po)
    if (form.poKey !== GR_NONE_PO && !map.has(form.poKey)) {
      const [poId, ...rest] = form.poKey.split("::")
      const poNumber = rest.join("::")
      if (poId && poNumber) {
        const fromAll = loadPoStore().orders.find((item) => item.id === poId)
        map.set(
          form.poKey,
          fromAll ?? {
            id: poId,
            number: poNumber,
            vendor: form.vendor,
            date: form.date,
            status: "sent",
            currency: "USD",
            lines: [],
            updatedAt: "",
          },
        )
      }
    }
    return [...map.values()]
  }, [receivablePos, form.poKey, form.vendor, form.date])

  function updateLine(key: string, patch: Partial<Omit<GrLineFormState, "key">>) {
    setForm((prev) => ({
      ...prev,
      lines: prev.lines.map((line) => {
        if (line.key !== key) return line
        let next = { ...line, ...patch }

        // Ganti satuan → seed ulang harga dari master/valuation untuk satuan baru.
        if (patch.unit !== undefined && line.itemId) {
          const item = inventoryItems.find((row) => row.id === line.itemId)
          if (item) {
            const pricing = pricingFieldsForItem(item, patch.unit)
            next = {
              ...next,
              unitCost: formatMoneyInput(pricing.unitCost),
              sellPrice: formatMoneyInput(pricing.sellPrice),
              marginPercent: formatMarginInput(pricing.marginPercent),
            }
            return next
          }
        }

        const costTouched = patch.unitCost !== undefined
        const marginTouched = patch.marginPercent !== undefined
        const sellTouched = patch.sellPrice !== undefined
        if (!costTouched && !marginTouched && !sellTouched) return next

        const unitCost = parseMoneyInput(next.unitCost)
        if (sellTouched && !marginTouched) {
          next.marginPercent = formatMarginInput(
            marginFromCostAndSell(unitCost, parseMoneyInput(next.sellPrice)),
          )
        } else if (marginTouched && !sellTouched) {
          next.sellPrice = formatMoneyInput(
            sellFromCostAndMargin(unitCost, parseMarginInput(next.marginPercent)),
          )
        } else if (costTouched && !sellTouched && !marginTouched) {
          const marginPercent = parseMarginInput(next.marginPercent)
          if (marginPercent !== 0 || next.marginPercent.trim() !== "") {
            next.sellPrice = formatMoneyInput(
              sellFromCostAndMargin(unitCost, marginPercent),
            )
          } else if (next.sellPrice.trim() !== "") {
            next.marginPercent = formatMarginInput(
              marginFromCostAndSell(unitCost, parseMoneyInput(next.sellPrice)),
            )
          }
        }
        return next
      }),
    }))
  }

  function onPoChange(value: string) {
    setForm((prev) => {
      if (value === GR_NONE_PO) return { ...prev, poKey: GR_NONE_PO, lines: [] }
      const po =
        receivablePos.find((item) => poKeyFor(item) === value) ??
        loadPoStore().orders.find((item) => poKeyFor(item) === value)
      if (!po) return { ...prev, poKey: value }
      const already = postedQtyByPoLine(store.receipts, po.id, editingId ?? undefined)
      const seeded = linesFromPo(po, already)
      const matched = findVendorByIdOrName(po.vendor)
      return {
        ...prev,
        poKey: value,
        vendorId: matched?.id ?? "",
        vendor: po.vendor,
        payMode: prev.payMode === "none" ? "credit" : prev.payMode,
        lines: seeded.map((line) => {
          const posted = already.get(line.poLineId) ?? 0
          return toLineFormState({
            ...line,
            key: line.id,
            remainingHint: remainingQtyForPoLine(line.orderedQty, posted),
          })
        }),
      }
    })
  }

  function pricingFieldsForItem(item: InventoryItem, unit: string) {
    const valuation = loadValuationStore()
    const factor = factorToBase(item, unit)
    const unitCost = unitCostFor(valuation, item) * (factor > 0 ? factor : 1)
    const sellPrice = priceForUnit(item, unit)
    const marginPercent =
      unitCost > 0 && sellPrice > 0 ? marginFromCostAndSell(unitCost, sellPrice) : 0
    return { unitCost, sellPrice, marginPercent }
  }

  function addManualLine() {
    const line = createManualGrLine({ receivedQty: 1 })
    setForm((prev) => ({
      ...prev,
      lines: [
        ...prev.lines,
        toLineFormState({
          ...line,
          key: line.id,
          description: "",
          orderedQty: 1,
          receivedQty: 1,
        }),
      ],
    }))
  }

  function removeLine(key: string) {
    setForm((prev) => ({
      ...prev,
      lines: prev.lines.filter((l) => l.key !== key),
    }))
  }

  function applyInventoryItem(
    target: { kind: "row"; key: string } | { kind: "add" },
    item: InventoryItem,
    unit?: string,
  ) {
    if (formReadOnly || !isDirectReceipt) return
    const resolvedUnit = unit || item.unit
    const pricing = pricingFieldsForItem(item, resolvedUnit)

    if (target.kind === "add") {
      const existing = form.lines.find((line) => line.itemId === item.id)
      if (existing) {
        const nextQty = (Number(existing.receivedQty) || 0) + 1
        updateLine(existing.key, {
          receivedQty: String(nextQty),
          orderedQty: String(nextQty),
        })
        toast.success(`+1 ${item.name}`)
        return
      }
      const line = createManualGrLine({ receivedQty: 1 })
      setForm((prev) => ({
        ...prev,
        lines: [
          ...prev.lines,
          toLineFormState({
            ...line,
            key: line.id,
            description: item.name,
            unit: resolvedUnit,
            orderedQty: 1,
            receivedQty: 1,
            itemId: item.id,
            sku: item.sku,
            unitCost: pricing.unitCost,
            marginPercent: pricing.marginPercent,
            sellPrice: pricing.sellPrice,
          }),
        ],
      }))
      toast.success(tx(`Added ${item.sku}`, `Ditambah ${item.sku}`))
      return
    }

    setForm((prev) => ({
      ...prev,
      lines: prev.lines.map((line) => {
        if (line.key !== target.key) return line
        const received = Number(line.receivedQty) || 1
        return {
          ...line,
          itemId: item.id,
          sku: item.sku,
          description: item.name,
          unit: resolvedUnit,
          receivedQty: String(received),
          orderedQty: String(received),
          unitCost: formatMoneyInput(pricing.unitCost),
          sellPrice: formatMoneyInput(pricing.sellPrice),
          marginPercent: formatMarginInput(pricing.marginPercent),
        }
      }),
    }))
  }

  /** Read the form into store input (validates payment); null after showing the error. */
  function collectFormInput(): GrEditInput | null {
    const { poId, poNumber } = resolvePoLink(form.poKey)
    const lines = form.lines.map((line) => {
      const receivedQty = Number(line.receivedQty) || 0
      const orderedQty =
        !poId && (Number(line.orderedQty) || 0) <= 0
          ? receivedQty
          : Number(line.orderedQty) || 0
      const hasCost = line.unitCost.trim() !== ""
      const hasMargin = line.marginPercent.trim() !== ""
      const hasSell = line.sellPrice.trim() !== ""
      const unitCost = parseMoneyInput(line.unitCost)
      const marginPercent = parseMarginInput(line.marginPercent)
      const sellPrice = parseMoneyInput(line.sellPrice)
      const discountValue = parseDiscountInput(line.discountValue)
      return {
        id: line.id,
        poLineId: line.poLineId,
        description: line.description,
        unit: line.unit,
        orderedQty,
        receivedQty,
        itemId: line.itemId || undefined,
        sku: line.sku || undefined,
        ...(hasCost ? { unitCost } : {}),
        ...(hasMargin ? { marginPercent } : {}),
        ...(hasSell ? { sellPrice } : {}),
        ...(discountValue !== undefined ? { discountKind: line.discountKind, discountValue } : {}),
      }
    })
    const docDiscountValue = parseDiscountInput(form.discountValue)
    const docDiscount =
      docDiscountValue !== undefined ? { discountKind: form.discountKind, discountValue: docDiscountValue } : {}
    // Nilai tagihan lama (GRN lama) hanya dipertahankan; form tidak lagi menulis nilai invoice.
    const invoiceAmount = Number(form.invoiceAmount) || 0
    const resolvedPayment = resolveGrPayment({
      mode: form.payMode,
      total: grTotal,
      downPayment: Number(form.invoiceAmountPaid) || 0,
    })
    if (!resolvedPayment.ok) {
      toast.error(resolvedPayment.error)
      return null
    }
    const invoiceStatus = resolvedPayment.invoiceStatus
    // "Lunas" memakai total saat posting; hanya DP sebagian yang disimpan.
    const invoiceAmountPaid = invoiceStatus === "partial" ? resolvedPayment.amountPaid : 0
    const paidFromKind = form.payMode === "none" ? undefined : form.paidFromKind

    return {
      number: form.number,
      poId,
      poNumber,
      vendor: form.vendor,
      vendorId: form.vendorId || undefined,
      date: form.date,
      invoiceStatus,
      invoiceAmount,
      invoiceAmountPaid,
      paidFromKind,
      noBillTreatment: form.noBillTreatment,
      purchaseTaxMode: form.purchaseTaxMode,
      purchaseTaxPercent: Number(form.purchaseTaxPercent) || 11,
      ...docDiscount,
      lines,
      notes: form.notes,
    }
  }

  function persistDraft(): string | null {
    const blocked = purchasePostingBlockedReason()
    if (blocked) {
      toast.error(blocked)
      return null
    }
    if (formReadOnly) {
      toast.error(tx("This receipt cannot be edited", "Penerimaan ini tidak bisa diedit"))
      return null
    }
    const input = collectFormInput()
    if (!input) return null

    if (editingId) {
      const result = updateGoodsReceipt(store, editingId, input)
      if ("error" in result) {
        toast.error(result.error)
        return null
      }
      commitStore(result)
      toast.success(tx("Goods receipt updated", "Penerimaan diperbarui"))
      return editingId
    }

    const created = createGoodsReceipt({ ...input, status: "draft" })
    if ("error" in created) {
      toast.error(created.error)
      return null
    }
    const duplicate = store.receipts.some(
      (item) => item.number.trim().toLowerCase() === created.number.trim().toLowerCase(),
    )
    if (duplicate) {
      toast.error(tx("GR number already exists", "Nomor GR sudah dipakai"))
      return null
    }
    commitStore({ receipts: [created, ...store.receipts] })
    toast.success(tx("Goods receipt created", "Penerimaan dibuat"))
    return created.id
  }

  function onStartRevise() {
    if (!editingReceipt) return
    const guard = checkGrRevisable(editingReceipt)
    if (!guard.ok) {
      toast.error(guard.error)
      return
    }
    setReviseMode(true)
    toast.info(
      tx(
        "Change the lines or payment, then press Save revision. The old version is reversed and the new one posted.",
        "Ubah baris atau pembayaran, lalu tekan Simpan revisi. Versi lama dibalik dan versi baru diposting.",
      ),
    )
  }

  function onCancelRevise() {
    setReviseMode(false)
    setReviseDialogOpen(false)
    const latest = loadGrStore()
    const receipt = latest.receipts.find((r) => r.id === editingId)
    if (receipt) setForm(receiptToFormState(receipt, latest.receipts))
  }

  function onOpenReviseDialog() {
    if (collectFormInput()) setReviseDialogOpen(true)
  }

  function confirmRevise(reason: string) {
    if (!editingId) return
    const input = collectFormInput()
    if (!input) {
      setReviseDialogOpen(false)
      return
    }
    const result = reviseGoodsReceipt(loadGrStore(), editingId, input, { reason })
    if (!result.ok) {
      toast.error(result.error, {
        description: result.summary.length > 0 ? result.summary.join("; ") : undefined,
      })
      return
    }
    setReviseDialogOpen(false)
    commitStore(result.store)
    void refreshInventory()
    setReviseMode(false)
    setForm(receiptToFormState(result.receipt, result.store.receipts))
    toast.success(
      tx(`Revision ${result.receipt.revision} saved`, `Revisi ${result.receipt.revision} tersimpan`),
      { description: result.summary.join("; ") || undefined },
    )
  }

  function onSave(event: FormEvent) {
    event.preventDefault()
    const id = persistDraft()
    if (!id) return
    if (isCreate) navigate(`/procurement/goods-receipt/${id}`, { replace: true })
  }

  function onSaveAndPost(event: FormEvent) {
    event.preventDefault()
    const id = persistDraft()
    if (!id) return
    const latest = loadGrStore()
    const result = postGoodsReceipt(latest, id, { numberHasJournal: grNumberHasJournal })
    if ("error" in result) {
      toast.error(result.error)
      if (isCreate) navigate(`/procurement/goods-receipt/${id}`, { replace: true })
      return
    }
    commitStore(result.store)
    void refreshInventory()
    const posted = result.store.receipts.find((r) => r.id === id)
    let apNote = ""
    if (posted) {
      const ap = postGrToAccountsPayable(posted)
      if (ap.ok) {
        apNote = tx(
          ` AP ${ap.billNumber} (${ap.status}) · ${formatMoney(ap.amount, loadCurrencySettings())}.`,
          ` Utang ${ap.billNumber} (${ap.status}) · ${formatMoney(ap.amount, loadCurrencySettings())}.`,
        )
      } else if ("skipped" in ap && ap.skipped) {
        apNote = ` ${ap.reason}`
      } else if ("error" in ap) {
        apNote = tx(` AP skipped: ${ap.error}`, ` AP dilewati: ${ap.error}`)
      }
    }
    toast.success(tx("Goods receipt posted", "Penerimaan diposting"), {
      description: tx(
        `Stock +${result.baseUnitsAdded} base units across ${result.stockLines} item(s).${apNote}`,
        `Stok +${result.baseUnitsAdded} satuan dasar pada ${result.stockLines} item.${apNote}`,
      ),
    })
    if (posted) {
      openLabelPrint(posted, { navigateAfter: true })
    } else {
      navigate("/procurement/goods-receipt")
    }
  }

  function onPostExisting() {
    if (!editingId) return
    const id = persistDraft()
    if (!id) return
    const latest = loadGrStore()
    const result = postGoodsReceipt(latest, id, { numberHasJournal: grNumberHasJournal })
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result.store)
    void refreshInventory()
    const posted = result.store.receipts.find((r) => r.id === id)
    if (posted) postGrToAccountsPayable(posted)
    toast.success(tx("Goods receipt posted", "Penerimaan diposting"))
    setForm((p) => ({ ...p, status: "posted" }))
    if (posted) openLabelPrint(posted)
  }

  function onCancelDraft() {
    if (!editingId) return
    const result = cancelGoodsReceipt(store, editingId)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success(tx("Goods receipt cancelled", "Penerimaan dibatalkan"))
    navigate("/procurement/goods-receipt")
  }

  function onReverse() {
    if (!editingId) return
    setReverseDialogOpen(true)
  }

  function confirmReverse(reason: string) {
    setReverseDialogOpen(false)
    if (!editingId) return
    const result = reverseGoodsReceiptFully(store, editingId, { reason })
    if (!result.ok) {
      toast.error(result.error, {
        description: result.summary.length > 0 ? result.summary.join("; ") : undefined,
      })
      return
    }
    commitStore(result.store)
    void refreshInventory()
    toast.success(tx("Receipt reversed", "Penerimaan dibalik"), {
      description: result.summary.join("; ") || undefined,
    })
    navigate("/procurement/goods-receipt")
  }

  if (!hydrated) {
    return <FormSkeleton />
  }

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <form
          id="gr-nota-form"
          className="flex flex-col gap-4 py-4 md:gap-5 md:py-6"
          onSubmit={onSave}
        >
          {/* Document header */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <Button type="button" variant="ghost" size="icon" asChild className="mt-0.5 shrink-0">
                <Link to="/procurement/goods-receipt" aria-label={tx("Back", "Kembali")}>
                  <ArrowLeftIcon />
                </Link>
              </Button>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold tracking-tight">
                    {tx("Goods Receipt Note", "Nota Penerimaan Barang")}
                  </h2>
                  <StatusBadge status={form.status} />
                  {(editingReceipt?.revision ?? 1) > 1 ? (
                    <Badge variant="outline" className="px-1.5" data-testid="gr-revision-badge">
                      {tx("Revision", "Revisi")} {editingReceipt?.revision}
                    </Badge>
                  ) : null}
                  {reviseMode ? (
                    <Badge variant="secondary" className="px-1.5">
                      {tx("Revising", "Sedang direvisi")}
                    </Badge>
                  ) : null}
                </div>
                <p className="text-sm text-muted-foreground">
                  {isCreate
                    ? tx(
                        "Scan barcode or type name in the add row — F2 / Alt+S like desktop GRN.",
                        "Scan barcode atau ketik nama di baris tambah — F2 / Alt+S seperti GRN desktop.",
                      )
                    : reviseMode
                      ? tx(
                          `Revising ${form.number} — a reason is required when saving.`,
                          `Merevisi ${form.number} — alasan wajib diisi saat menyimpan.`,
                        )
                      : formReadOnly
                        ? editingReceipt?.status === "posted"
                          ? tx("Posted — press Edit receipt to correct it.", "Sudah diposting — tekan Ubah GRN untuk memperbaikinya.")
                          : tx("View only — cancelled/reversed receipts cannot be edited.", "Hanya lihat — penerimaan batal/dibalik tidak bisa diedit.")
                        : tx(`Editing ${form.number}`, `Mengedit ${form.number}`)}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 sm:justify-end">
              <Button type="button" variant="outline" asChild>
                <Link to="/procurement/goods-receipt">{tx("Back to list", "Ke daftar")}</Link>
              </Button>
              {reviseMode ? (
                <>
                  <Button type="button" data-testid="gr-save-revision-btn" onClick={onOpenReviseDialog}>
                    <SaveIcon />
                    {tx("Save revision", "Simpan revisi")}
                  </Button>
                  <Button type="button" variant="outline" onClick={onCancelRevise}>
                    {tx("Discard changes", "Batal ubah")}
                  </Button>
                </>
              ) : null}
              {editingReceipt?.status === "posted" && !reviseMode ? (
                <Button type="button" variant="outline" data-testid="gr-revise-btn" onClick={onStartRevise}>
                  <PencilIcon />
                  {tx("Edit receipt", "Ubah GRN")}
                </Button>
              ) : null}
              {!formReadOnly && !reviseMode ? (
                <>
                  <Button id="gr-save-draft-btn" type="submit" variant="outline">
                    <SaveIcon />
                    {tx("Save draft", "Simpan draft")}
                  </Button>
                  <Button type="button" onClick={onSaveAndPost}>
                    <ClipboardCheckIcon />
                    {tx("Save & post", "Simpan & posting")}
                  </Button>
                </>
              ) : null}
              {editingId && canPostGr(form.status) && !formReadOnly ? (
                <Button type="button" variant="secondary" onClick={onPostExisting}>
                  <PackageCheckIcon />
                  {tx("Post", "Posting")}
                </Button>
              ) : null}
              {editingId && canCancelGr(form.status) ? (
                <Button type="button" variant="outline" onClick={onCancelDraft}>
                  <XCircleIcon />
                  {tx("Cancel draft", "Batalkan draft")}
                </Button>
              ) : null}
              {editingId && canReverseGr(form.status) && !reviseMode ? (
                <Button type="button" variant="outline" onClick={onReverse}>
                  <XCircleIcon />
                  {tx("Reverse receipt", "Batalkan & balik penerimaan")}
                </Button>
              ) : null}
              {editingId && form.status === "posted" && !reviseMode ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const receipt = store.receipts.find((r) => r.id === editingId)
                    if (receipt) openLabelPrint(receipt)
                  }}
                >
                  <PrinterIcon />
                  {tx("Print labels", "Cetak label")}
                </Button>
              ) : null}
              {editingReceipt && editingReceipt.status === "posted" && !reviseMode ? (
                <Button type="button" variant="outline" onClick={() => setReturnDialogOpen(true)}>
                  <Undo2Icon />
                  Retur pembelian
                </Button>
              ) : null}
            </div>
          </div>

          {editingReceipt?.status === "reversed" ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm" data-testid="gr-reversal-info">
              <p className="font-medium">{tx("This receipt was reversed", "Penerimaan ini sudah dibalik")}</p>
              <p className="text-muted-foreground">
                {editingReceipt.reversedAt ? formatTanggal(editingReceipt.reversedAt.slice(0, 10)) : "—"}
                {editingReceipt.reversedBy ? ` · ${editingReceipt.reversedBy}` : ""}
                {editingReceipt.reversalReason ? ` · ${editingReceipt.reversalReason}` : ""}
              </p>
              <p className="text-muted-foreground">
                {tx(
                  "Stock, journals, payment and the supplier bill have counter-entries. The document stays for audit.",
                  "Stok, jurnal, pembayaran, dan tagihan pemasok sudah punya catatan pembalik. Dokumen tetap ada sebagai jejak audit.",
                )}
              </p>
            </div>
          ) : null}

          {editingReceipt?.revisions?.length ? (
            <div className="rounded-lg border p-3 text-sm" data-testid="gr-revision-history">
              <p className="mb-2 font-medium">{tx("Revision history", "Riwayat revisi")}</p>
              <ul className="grid gap-2">
                {[...editingReceipt.revisions].reverse().map((rev) => (
                  <li key={`${rev.revision}-${rev.revisedAt}`} className="grid gap-0.5">
                    <span className="font-medium">
                      {tx("Revision", "Revisi")} {rev.revision} → {rev.revision + 1} · {formatTanggal(rev.revisedAt.slice(0, 10))}
                      {rev.revisedBy ? ` · ${rev.revisedBy}` : ""}
                    </span>
                    <span className="text-muted-foreground">
                      {tx("Reason", "Alasan")}: {rev.reason || "—"} · {tx("old total", "total lama")}{" "}
                      {formatMoney(rev.total, loadCurrencySettings())}
                      {rev.paid > 0 ? ` · DP ${formatMoney(rev.paid, loadCurrencySettings())}` : ""}
                    </span>
                    <span className="text-muted-foreground">
                      {rev.lines
                        .map((l) => `${l.description} ${l.qty} ${l.unit}${l.unitCost ? ` @ ${formatMoney(l.unitCost, loadCurrencySettings())}` : ""}`)
                        .join("; ")}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {editingReceipt?.returns?.length ? (
            <div className="rounded-lg border p-3 text-sm" data-testid="gr-returns">
              <p className="mb-2 font-medium">Retur pembelian</p>
              <ul className="grid gap-1">
                {editingReceipt.returns.map((ret) => (
                  <li key={ret.id} className="flex flex-wrap justify-between gap-2">
                    <span>
                      {ret.number} · {ret.date} · {ret.reason}
                    </span>
                    <span className="tabular-nums">{formatMoney(ret.amount, loadCurrencySettings())}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* Nota card — tanpa border luar (paritas dokumen penawaran) */}
          <Card className="overflow-hidden border-0 shadow-none ring-0">
            <div className="border-b bg-muted/30 px-4 py-3 md:px-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <PackageIcon className="size-5 text-primary" />
                  <span className="font-semibold tracking-tight">
                    {tx("Receiving document", "Dokumen penerimaan")}
                  </span>
                </div>
                <span className="text-xs text-muted-foreground">
                  {form.date ? formatTanggal(form.date) : "—"}
                </span>
              </div>
            </div>
            <CardContent className="grid gap-5 p-4 md:p-6">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="grid gap-1.5">
                  <Label htmlFor="gr-number">{tx("Number", "Nomor")}</Label>
                  <Input
                    id="gr-number"
                    value={form.number}
                    onChange={(e) => setForm((p) => ({ ...p, number: e.target.value }))}
                    disabled={formReadOnly || reviseMode}
                    className="font-mono"
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="gr-date">{tx("Date", "Tanggal")}</Label>
                  <Input
                    id="gr-date"
                    type="date"
                    value={form.date}
                    onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
                    disabled={formReadOnly}
                  />
                </div>
                <div className="grid gap-1.5 sm:col-span-2">
                  <Label>{tx("Source", "Sumber")}</Label>
                  <SearchableSelect
                    value={form.poKey}
                    onValueChange={onPoChange}
                    disabled={formReadOnly || reviseMode}
                    options={[{ value: GR_NONE_PO, label: tx("Direct receipt (no PO)", "Penerimaan langsung (tanpa PO)") }, ...poSelectOptions.map((po) => ({ value: poKeyFor(po), label: `${po.number} · ${po.vendor}` }))]}
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div className="grid gap-1.5">
                  <Label>{tx("Vendor", "Vendor")}</Label>
                  <VendorCombobox
                    value={{ vendorId: form.vendorId, name: form.vendor }}
                    onValueChange={(next) =>
                      setForm((p) => ({
                        ...p,
                        vendorId: next.vendorId,
                        vendor: next.name,
                      }))
                    }
                    disabled={formReadOnly || vendorLocked}
                    allowCreate={!formReadOnly && !vendorLocked}
                    placeholder={tx("Select or create supplier", "Pilih atau buat pemasok")}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label>{tx("Payment method", "Cara bayar")}</Label>
                  <Select
                    value={form.payMode}
                    onValueChange={(v) =>
                      setForm((p) => ({
                        ...p,
                        payMode: v as GrFormState["payMode"],
                        invoiceAmountPaid: v === "credit" ? p.invoiceAmountPaid : "",
                      }))
                    }
                    disabled={formReadOnly}
                  >
                    <SelectTrigger id="gr-pay-mode">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {GR_PAY_MODES.map((m) => (
                        <SelectItem key={m.value} value={m.value}>
                          {m.value === "credit"
                            ? tx("Credit (payable)", "Tempo (utang)")
                            : m.value === "paid"
                              ? tx("Paid on receipt", "Lunas saat terima")
                              : tx("No bill", "Tanpa tagihan")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {GR_PAY_MODES.find((m) => m.value === form.payMode)?.hint}
                  </p>
                </div>
                {form.payMode === "none" ? (
                  <div className="grid gap-1.5">
                    <Label>{tx("Booked as", "Dicatat sebagai")}</Label>
                    <Select
                      value={form.noBillTreatment}
                      onValueChange={(v) =>
                        setForm((p) => ({
                          ...p,
                          noBillTreatment: v as GrFormState["noBillTreatment"],
                        }))
                      }
                      disabled={formReadOnly}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {GR_NO_BILL_TREATMENTS.map((t) => (
                          <SelectItem key={t.value} value={t.value}>
                            {t.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-muted-foreground text-xs">
                      {GR_NO_BILL_TREATMENTS.find((t) => t.value === form.noBillTreatment)?.hint}
                    </p>
                  </div>
                ) : null}
                <div className="grid gap-1.5">
                  <Label>{tx("Purchase VAT type", "Jenis PPN pembelian")}</Label>
                  <Select
                    value={form.purchaseTaxMode}
                    onValueChange={(v) => {
                      const mode = v as GrPurchaseTaxMode
                      setForm((p) => ({
                        ...p,
                        purchaseTaxMode: mode,
                        purchaseTaxPercent:
                          mode === "none"
                            ? p.purchaseTaxPercent
                            : p.purchaseTaxPercent ||
                              String(loadTaxSettings().ratePercent || 11),
                      }))
                    }}
                    disabled={formReadOnly}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {GR_PURCHASE_TAX_MODES.map((m) => (
                        <SelectItem key={m.value} value={m.value}>
                          {m.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {GR_PURCHASE_TAX_MODES.find((m) => m.value === form.purchaseTaxMode)?.hint}
                  </p>
                </div>
              </div>

              {form.purchaseTaxMode !== "none" ? (
                <div className="grid max-w-xs gap-1.5">
                  <Label htmlFor="gr-purchase-tax-rate">
                    {tx("Purchase VAT rate (%)", "Tarif PPN pembelian (%)")}
                  </Label>
                  <Input
                    id="gr-purchase-tax-rate"
                    type="number"
                    min={0}
                    max={100}
                    step={0.01}
                    value={form.purchaseTaxPercent}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, purchaseTaxPercent: e.target.value }))
                    }
                    disabled={formReadOnly}
                  />
                  <p className="text-xs text-muted-foreground">
                    {tx(
                      "Purchase VAT is set on this receipt. Sales VAT (POS) is configured in Settings → Tax.",
                      "PPN pembelian diatur di form ini. PPN penjualan (POS) diatur di Pengaturan → Pajak.",
                    )}
                  </p>
                </div>
              ) : null}

              {linksToAp ? (
                <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="gr-payment-panel">
                  <div className="grid gap-1.5">
                    <Label>{tx("Receipt total", "Total penerimaan")}</Label>
                    <p className="text-lg font-semibold tabular-nums" data-testid="gr-total">
                      {formatMoney(grTotal, loadCurrencySettings())}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {tx("Calculated from the lines (discount + VAT).", "Dihitung dari baris (diskon + PPN).")}
                    </p>
                  </div>
                  {form.payMode === "credit" ? (
                    <div className="grid gap-1.5">
                      <Label htmlFor="gr-inv-paid">{tx("Down payment (DP)", "DP / bayar dimuka")}</Label>
                      <Input
                        id="gr-inv-paid"
                        type="number"
                        min={0}
                        step="any"
                        inputMode="decimal"
                        placeholder="0"
                        value={form.invoiceAmountPaid}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, invoiceAmountPaid: e.target.value }))
                        }
                        disabled={formReadOnly}
                      />
                      {!payment.ok && grTotal > 0 ? (
                        <p className="text-xs text-destructive">{payment.error}</p>
                      ) : null}
                    </div>
                  ) : null}
                  {(form.payMode === "paid" || downPaymentInput > 0) ? (
                    <div className="grid gap-1.5">
                      <Label>{tx("Paid from", "Dibayar dari")}</Label>
                      <Select
                        value={form.paidFromKind}
                        onValueChange={(v) =>
                          setForm((p) => ({ ...p, paidFromKind: v as GrFormState["paidFromKind"] }))
                        }
                        disabled={formReadOnly}
                      >
                        <SelectTrigger id="gr-paid-from">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="cash">{tx("Cash (store / drawer)", "Kas (toko / laci)")}</SelectItem>
                          <SelectItem value="bank">{tx("Bank", "Bank")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  ) : null}
                  <div className="grid gap-1.5">
                    <Label>{tx("Remaining payable", "Sisa bayar")}</Label>
                    <p className="text-lg font-semibold tabular-nums" data-testid="gr-remaining">
                      {formatMoney(payment.ok ? payment.remaining : Math.max(0, grTotal - downPaymentInput), loadCurrencySettings())}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {tx("Total − DP. Becomes the supplier payable.", "Total − DP. Menjadi utang ke pemasok.")}
                    </p>
                  </div>
                  {Number(form.invoiceAmount) > 0 ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground sm:col-span-2 lg:col-span-4">
                      <span>
                        {tx("Supplier bill amount (legacy)", "Nilai tagihan pemasok (lama)")}:{" "}
                        <span className="tabular-nums font-medium">
                          {formatMoney(Number(form.invoiceAmount), loadCurrencySettings())}
                        </span>
                        {" · "}
                        {tx("this older value is used as the total.", "nilai lama ini dipakai sebagai total.")}
                      </span>
                      {!formReadOnly ? (
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="h-auto p-0 text-xs"
                          onClick={() => setForm((p) => ({ ...p, invoiceAmount: "" }))}
                        >
                          {tx("Use total from lines", "Pakai total dari baris")}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                  {openApBills.length > 0 ? (
                    <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-4">
                      {tx(
                        `${openApBills.length} open AP bill(s) for this vendor`,
                        `${openApBills.length} tagihan utang terbuka untuk vendor ini`,
                      )}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="grid gap-1.5">
                <Label htmlFor="gr-notes">{tx("Notes", "Catatan")}</Label>
                <Textarea
                  id="gr-notes"
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                  disabled={formReadOnly}
                  placeholder={tx(
                    "Delivery / warehouse notes (optional)",
                    "Catatan pengiriman / gudang (opsional)",
                  )}
                />
              </div>

              <div className="border-t pt-4">
                <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold tracking-tight">
                      {tx("Line items", "Baris item")}
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      {tx(
                        `${form.lines.length} line(s) · total qty received ${totalReceived}`,
                        `${form.lines.length} baris · total qty diterima ${totalReceived}`,
                      )}
                    </p>
                  </div>
                </div>
                <GrLinesKeyboardTable
                  lines={form.lines}
                  inventoryItems={inventoryItems}
                  inventoryReady={inventoryReady}
                  isDirectReceipt={isDirectReceipt}
                  readOnly={formReadOnly}
                  lineNets={discountTotals.lines.map((l) => l.net)}
                  onUpdateLine={updateLine}
                  onApplyItem={applyInventoryItem}
                  onAddBlankLine={isDirectReceipt && !formReadOnly ? addManualLine : undefined}
                  onRemoveLine={isDirectReceipt && !formReadOnly ? removeLine : undefined}
                />
              </div>

              <div className="ms-auto grid w-full max-w-sm gap-1.5 rounded-lg bg-muted/40 px-4 py-3 text-sm">
                <div className="flex justify-between gap-4">
                  <span className="text-muted-foreground">
                    {tx("Subtotal (cost × qty)", "Subtotal (harga modal × qty)")}
                  </span>
                  <span className="tabular-nums font-medium">
                    {formatMoney(discountTotals.subtotal, loadCurrencySettings())}
                  </span>
                </div>
                {discountTotals.lineDiscountTotal > 0 ? (
                  <div className="flex justify-between gap-4">
                    <span className="text-muted-foreground">{tx("Line discounts", "Total diskon baris")}</span>
                    <span className="tabular-nums">
                      −{formatMoney(discountTotals.lineDiscountTotal, loadCurrencySettings())}
                    </span>
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-4">
                  <Label htmlFor="gr-discount" className="font-normal text-muted-foreground">
                    {tx("Final discount", "Diskon akhir")}
                  </Label>
                  <div className="flex items-center gap-1">
                    <DiscountKindToggle
                      value={form.discountKind}
                      disabled={formReadOnly}
                      onChange={(discountKind) => setForm((p) => ({ ...p, discountKind }))}
                    />
                    <Input
                      id="gr-discount"
                      type="number"
                      min={0}
                      max={form.discountKind === "percent" ? 100 : undefined}
                      step="any"
                      inputMode="decimal"
                      value={form.discountValue}
                      disabled={formReadOnly}
                      placeholder="0"
                      onChange={(e) => setForm((p) => ({ ...p, discountValue: e.target.value }))}
                      className="h-8 w-28 text-right tabular-nums"
                    />
                  </div>
                </div>
                {discountTotals.globalDiscount > 0 ? (
                  <div className="flex justify-between gap-4">
                    <span className="text-muted-foreground">
                      {tx("Final discount amount", "Nilai diskon akhir")}
                    </span>
                    <span className="tabular-nums">
                      −{formatMoney(discountTotals.globalDiscount, loadCurrencySettings())}
                    </span>
                  </div>
                ) : null}
                {discountTotals.lineDiscountTotal > 0 || discountTotals.globalDiscount > 0 ? (
                  <div className="flex justify-between gap-4">
                    <span className="text-muted-foreground">{tx("After discounts", "Setelah diskon")}</span>
                    <span className="tabular-nums font-medium">
                      {formatMoney(purchaseTaxTotals.lineGross, loadCurrencySettings())}
                    </span>
                  </div>
                ) : null}
                {purchaseTaxTotals.mode !== "none" ? (
                  <>
                    <div className="flex justify-between gap-4">
                      <span className="text-muted-foreground">
                        {tx("Tax base (DPP)", "DPP")}
                      </span>
                      <span className="tabular-nums">
                        {formatMoney(purchaseTaxTotals.dpp, loadCurrencySettings())}
                      </span>
                    </div>
                    <div className="flex justify-between gap-4">
                      <span className="text-muted-foreground">
                        {tx(
                          `Purchase VAT (${purchaseTaxTotals.ratePercent}%)`,
                          `PPN pembelian (${purchaseTaxTotals.ratePercent}%)`,
                        )}
                      </span>
                      <span className="tabular-nums">
                        {formatMoney(purchaseTaxTotals.taxAmount, loadCurrencySettings())}
                      </span>
                    </div>
                  </>
                ) : null}
                <div className="flex justify-between gap-4 border-t pt-2 text-base font-semibold">
                  <span>{tx("Document total", "Nilai akhir")}</span>
                  <span className="tabular-nums">
                    {formatMoney(purchaseTaxTotals.total, loadCurrencySettings())}
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>
        </form>
      </ShellMainContent>

      {editingReceipt && editingReceipt.status === "posted" ? (
        <PurchaseReturnDialog
          receipt={editingReceipt}
          open={returnDialogOpen}
          onOpenChange={setReturnDialogOpen}
          onCommitted={(next) => {
            commitStore(next)
            void refreshInventory()
          }}
        />
      ) : null}

      <GrReviseDialog
        key={reviseDialogOpen ? "open" : "closed"}
        number={editingReceipt?.number ?? form.number}
        nextRevision={(editingReceipt?.revision ?? 1) + 1}
        open={reviseDialogOpen}
        onOpenChange={setReviseDialogOpen}
        onConfirm={confirmRevise}
      />

      <GrReverseDialog
        receipt={editingReceipt ?? null}
        open={reverseDialogOpen}
        onOpenChange={setReverseDialogOpen}
        onConfirm={confirmReverse}
      />

      <ItemBarcodeLabelDialog
        open={labelDialogOpen}
        onOpenChange={(open) => {
          setLabelDialogOpen(open)
          if (!open && navigateAfterLabels) {
            setNavigateAfterLabels(false)
            navigate("/procurement/goods-receipt")
          }
        }}
        lines={labelLines}
        title={tx("Print barcode labels", "Cetak label barcode")}
        description={tx(
          "Default qty = received qty. Edit before printing. Uses the OS print dialog (Blueprint BP-TR110 TSPL driver).",
          "Qty default = qty diterima. Edit sebelum cetak. Memakai dialog print OS (driver TSPL Blueprint BP-TR110).",
        )}
      />
    </div>
  )
}
