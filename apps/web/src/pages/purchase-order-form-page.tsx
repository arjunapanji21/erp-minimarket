"use client"

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { Link, useNavigate, useParams } from "react-router-dom"
import {
  ArrowLeftIcon,
  CheckCircle2Icon,
  CircleDotIcon,
  PackageCheckIcon,
  PlusIcon,
  PrinterIcon,
  SendIcon,
  Share2Icon,
  Trash2Icon,
  XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import { purchasePostingBlockedReason } from "@/lib/collection-write-policy"
import {
  AmountInput,
  formatNominalDisplay,
  parseNominalInput,
} from "@/components/amount-input"
import { FormSkeleton } from "@/components/loading-skeletons"
import { InventoryProductPicker } from "@/components/inventory-product-picker"
import { InventoryQuickAddDialog } from "@/components/inventory-quick-add-dialog"
import { PoStatusBadge } from "@/components/po-status-badge"
import { usePoPrintShare } from "@/components/use-po-print-share"
import { ShellMainContent } from "@/components/shell-main-content"
import { Button } from "@starter/ui/button"
import { Card, CardContent } from "@starter/ui/card"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { SearchableSelect } from "@/components/searchable-select"
import { useSidebar } from "@starter/ui/sidebar"
import { Textarea } from "@starter/ui/textarea"
import {
  CURRENCY_OPTIONS,
  formatMoney,
  loadCurrencySettings,
  type CurrencyCode,
} from "@/lib/currency-settings"
import {
  canCancelPo,
  canClosePo,
  canEditPo,
  canMarkPartial,
  canMarkReceived,
  canSendPo,
  cancelPurchaseOrder,
  closePurchaseOrder,
  createPurchaseOrder,
  formatPoMoney,
  loadPoStore,
  markPurchaseOrderPartial,
  markPurchaseOrderReceived,
  nextPoNumber,
  persistPoStore,
  sendPurchaseOrder,
  updatePurchaseOrder,
  type PoStatus,
  type PoStore,
} from "@/lib/po-store"
import { listActiveVendorNames, VENDOR_STORAGE_KEY } from "@/lib/vendor-store"
import { cn } from "@/lib/utils"
import { useTx } from "@/lib/i18n"
import { businessDate } from "@/lib/business-day"
import {
  canQuickAddInventoryItem,
  unauthorizedQuickAddMessage,
} from "@/lib/inventory-quick-add"
import {
  loadInventoryRowsByIds,
  type InventoryItem,
} from "@/lib/inventory-store"
import { loadValuationStore, unitCostFor } from "@/lib/valuation-store"
import { blankAs } from "@/lib/form-defaults"

const PO_LIST_PATH = "/procurement/purchase-orders"

type LineFormState = {
  key: string
  id?: string
  itemId?: string
  sku?: string
  description: string
  quantity: string
  unit: string
  unitPrice: string
}

type PoFormState = {
  number: string
  vendor: string
  date: string
  status: PoStatus
  currency: CurrencyCode
  notes: string
  lines: LineFormState[]
}

/** A blank line quantity saves as 1 (the value the form used to pre-fill). */
const DEFAULT_LINE_QTY = "1"

function emptyLine(): LineFormState {
  return {
    key: `line_${Math.random().toString(36).slice(2, 9)}`,
    itemId: undefined,
    sku: undefined,
    description: "",
    quantity: "",
    unit: "pcs",
    unitPrice: "",
  }
}

function lineFromInventoryItem(
  item: InventoryItem,
  existing?: Partial<LineFormState>,
): LineFormState {
  const cost = unitCostFor(loadValuationStore(), item)
  return {
    key: existing?.key ?? `line_${Math.random().toString(36).slice(2, 9)}`,
    id: existing?.id,
    itemId: item.id,
    sku: item.sku,
    description: item.name,
    quantity: existing?.quantity ?? "",
    unit: item.unit || existing?.unit || "pcs",
    unitPrice:
      existing?.unitPrice && existing.unitPrice.trim()
        ? existing.unitPrice
        : cost > 0
          ? formatNominalDisplay(cost)
          : "",
  }
}

function emptyPoForm(currency: CurrencyCode, number = ""): PoFormState {
  return {
    number,
    vendor: "",
    date: businessDate(new Date()),
    status: "draft",
    currency,
    notes: "",
    lines: [emptyLine()],
  }
}

export function PurchaseOrderFormPage() {
  const tx = useTx()
  const navigate = useNavigate()
  const { setOpen: setSidebarOpen } = useSidebar()
  const { id: routeId } = useParams<{ id: string }>()
  const isCreate = !routeId || routeId === "new"
  const editingId = isCreate ? null : routeId

  const [store, setStore] = useState<PoStore>({ orders: [] })
  const [activeVendorNames, setActiveVendorNames] = useState<string[]>([])
  const [form, setForm] = useState<PoFormState>(() => emptyPoForm("USD"))
  const [hydrated, setHydrated] = useState(false)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [quickAddQuery, setQuickAddQuery] = useState("")
  const [quickAddLineKey, setQuickAddLineKey] = useState<string | null>(null)

  // Fokus penuh seperti Penerimaan Barang: sembunyikan sidebar saat entri.
  // Hanya saat mount/unmount agar sidebar tetap bisa dibuka manual.
  const setSidebarOpenRef = useRef(setSidebarOpen)
  setSidebarOpenRef.current = setSidebarOpen
  useEffect(() => {
    setSidebarOpenRef.current(false)
    return () => setSidebarOpenRef.current(true)
  }, [])

  useEffect(() => {
    const loaded = loadPoStore()
    const currency = loadCurrencySettings()
    setStore(loaded)
    setActiveVendorNames(listActiveVendorNames())
    if (!editingId) {
      setForm(emptyPoForm(currency.code, nextPoNumber(loaded.orders)))
      setHydrated(true)
      return
    }
    const order = loaded.orders.find((item) => item.id === editingId)
    if (!order) {
      toast.error(tx("Purchase order not found", "Pesanan pembelian tidak ditemukan"))
      navigate(PO_LIST_PATH, { replace: true })
      return
    }
    setForm({
      number: order.number,
      vendor: order.vendor,
      date: order.date,
      status: order.status,
      currency: order.currency,
      notes: order.notes ?? "",
      lines:
        order.lines.length > 0
          ? order.lines.map((line) => ({
              key: line.id,
              id: line.id,
              itemId: line.itemId,
              sku: line.sku,
              description: line.description,
              quantity: String(line.quantity),
              unit: line.unit,
              unitPrice: formatNominalDisplay(line.unitPrice),
            }))
          : [emptyLine()],
    })
    setHydrated(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === VENDOR_STORAGE_KEY || event.key === null) {
        setActiveVendorNames(listActiveVendorNames())
      }
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])

  const formTotal = useMemo(() => {
    return form.lines.reduce((acc, line) => {
      const qty = Math.max(0, Number(blankAs(line.quantity, DEFAULT_LINE_QTY)) || 0)
      const price = Math.max(0, parseNominalInput(line.unitPrice) || 0)
      return acc + qty * price
    }, 0)
  }, [form.lines])

  const poPrint = usePoPrintShare()
  const savedOrder = editingId
    ? store.orders.find((item) => item.id === editingId) ?? null
    : null

  const formReadOnly = Boolean(
    editingId &&
      store.orders.find((item) => item.id === editingId) &&
      !canEditPo(store.orders.find((item) => item.id === editingId)!.status),
  )

  function commitStore(next: PoStore) {
    setStore(next)
    persistPoStore(next)
  }

  function applyInventoryToLine(lineKey: string, item: InventoryItem) {
    setForm((prev) => ({
      ...prev,
      lines: prev.lines.map((line) =>
        line.key === lineKey
          ? lineFromInventoryItem(item, {
              key: line.key,
              id: line.id,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
            })
          : line,
      ),
    }))
  }

  function openQuickAddForLine(lineKey: string, query = "") {
    if (!canQuickAddInventoryItem()) {
      toast.error(unauthorizedQuickAddMessage())
      return
    }
    setQuickAddLineKey(lineKey)
    setQuickAddQuery(query)
    setQuickAddOpen(true)
  }

  function updateLine(
    key: string,
    patch: Partial<Omit<LineFormState, "key">>,
  ) {
    setForm((prev) => ({
      ...prev,
      lines: prev.lines.map((line) =>
        line.key === key ? { ...line, ...patch } : line,
      ),
    }))
  }

  function onSend(id: string): boolean {
    const result = sendPurchaseOrder(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    toast.success("PO dikirim ke pemasok")
    return true
  }

  function onMarkPartial(id: string): boolean {
    const result = markPurchaseOrderPartial(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    toast.success("Ditandai diterima sebagian")
    return true
  }

  function onMarkReceived(id: string): boolean {
    const result = markPurchaseOrderReceived(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    toast.success("Ditandai diterima", {
      description: "Gunakan Penerimaan Barang untuk penerimaan resmi atas PO ini.",
    })
    return true
  }

  function onClose(id: string): boolean {
    const result = closePurchaseOrder(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    toast.success("PO ditutup")
    return true
  }

  function onCancel(id: string): boolean {
    const result = cancelPurchaseOrder(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    toast.success("PO dibatalkan")
    return true
  }

  function onSave(event: FormEvent) {
    event.preventDefault()
    const blocked = purchasePostingBlockedReason()
    if (blocked) {
      toast.error(blocked)
      return
    }
    if (formReadOnly) {
      toast.error("PO ini tidak bisa diubah")
      return
    }

    const missingMaster = form.lines.find(
      (line) =>
        line.description.trim() &&
        (!line.itemId?.trim() || !line.sku?.trim()),
    )
    if (missingMaster) {
      toast.error(
        tx(
          "Each line must be linked to Item Master (search or add new item).",
          "Setiap baris harus terhubung ke Master Item (cari atau tambah barang baru).",
        ),
      )
      return
    }

    const lines = form.lines.map((line) => ({
      id: line.id,
      description: line.description,
      quantity: Number(blankAs(line.quantity, DEFAULT_LINE_QTY)) || 0,
      unit: line.unit,
      unitPrice: parseNominalInput(line.unitPrice) || 0,
      itemId: line.itemId,
      sku: line.sku,
    }))

    if (editingId) {
      const result = updatePurchaseOrder(store, editingId, {
        number: form.number,
        vendor: form.vendor,
        date: form.date,
        currency: form.currency,
        lines,
        notes: form.notes,
      })
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      toast.success("Pesanan pembelian diperbarui")
    } else {
      const created = createPurchaseOrder({
        number: form.number,
        vendor: form.vendor,
        date: form.date,
        status: "draft",
        currency: form.currency,
        lines,
        notes: form.notes,
      })
      if ("error" in created) {
        toast.error(created.error)
        return
      }
      const duplicate = store.orders.some(
        (item) =>
          item.number.trim().toLowerCase() ===
          created.number.trim().toLowerCase(),
      )
      if (duplicate) {
        toast.error("Nomor PO sudah ada")
        return
      }
      commitStore({
        orders: [created, ...store.orders],
      })
      toast.success("Pesanan pembelian dibuat")
    }

    navigate(PO_LIST_PATH)
  }

  if (!hydrated) {
    return <FormSkeleton />
  }

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className={cn("@container/main flex flex-1 flex-col gap-2", poPrint.printingOrder && "print:hidden")}>
        <form
          id="po-form"
          className="flex flex-col gap-4 py-4 md:gap-5 md:py-6"
          onSubmit={onSave}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                asChild
                className="mt-0.5 shrink-0"
              >
                <Link to={PO_LIST_PATH} aria-label={tx("Back", "Kembali")}>
                  <ArrowLeftIcon />
                </Link>
              </Button>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold tracking-tight">
                    {editingId
                      ? formReadOnly
                        ? "Lihat pesanan pembelian"
                        : "Ubah pesanan pembelian"
                      : "Pesanan pembelian baru"}
                  </h2>
                  {editingId ? <PoStatusBadge status={form.status} /> : null}
                </div>
                <p className="text-sm text-muted-foreground">
                  {formReadOnly
                    ? "Status terkirim dan setelahnya hanya bisa dilihat. Gunakan aksi untuk memperbarui status penerimaan, menutup, atau membatalkan."
                    : "Header dan baris berharga."}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 sm:justify-end">
              <Button type="button" variant="outline" asChild>
                <Link to={PO_LIST_PATH}>
                  {formReadOnly ? "Tutup" : "Batal"}
                </Link>
              </Button>
              {savedOrder ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    title="Memakai data PO yang sudah disimpan"
                    onClick={() => void poPrint.onPrint(savedOrder)}
                  >
                    <PrinterIcon />
                    Cetak
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    title="Memakai data PO yang sudah disimpan"
                    disabled={poPrint.sharing}
                    onClick={() => void poPrint.onShare(savedOrder)}
                  >
                    <Share2Icon />
                    Kirim ke owner
                  </Button>
                </>
              ) : null}
              {!formReadOnly ? (
                <Button type="submit">
                  <PlusIcon />
                  {editingId ? "Simpan perubahan" : "Buat PO"}
                </Button>
              ) : null}
            </div>
          </div>

          <Card>
            <CardContent className="grid gap-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="po-number">Nomor</Label>
              <Input
                id="po-number"
                value={form.number}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, number: e.target.value }))
                }
                placeholder="PO-3007"
                disabled={formReadOnly}
              />
            </div>
            <div className="grid gap-2">
              <Label>Mata uang</Label>
              <SearchableSelect
                value={form.currency}
                onValueChange={(value) =>
                  setForm((prev) => ({
                    ...prev,
                    currency: value as CurrencyCode,
                  }))
                }
                disabled={formReadOnly}
                className="w-full"
                placeholder="Mata uang"
                options={CURRENCY_OPTIONS.map((option) => ({ value: option.code, label: option.code }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="po-vendor">Pemasok</Label>
              <Input
                id="po-vendor"
                value={form.vendor}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, vendor: e.target.value }))
                }
                placeholder="Nama pemasok"
                disabled={formReadOnly}
                list={formReadOnly ? undefined : "po-vendor-options"}
              />
              <datalist id="po-vendor-options">
                {activeVendorNames.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="po-date">Tanggal</Label>
              <Input
                id="po-date"
                type="date"
                value={form.date}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, date: e.target.value }))
                }
                disabled={formReadOnly}
              />
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="po-notes">Catatan</Label>
            <Textarea
              id="po-notes"
              value={form.notes}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, notes: e.target.value }))
              }
              placeholder="Catatan pengiriman atau pemasok (opsional)"
              rows={2}
              disabled={formReadOnly}
            />
          </div>

          <div className="grid gap-3">
            <div className="flex items-center justify-between">
              <Label>Rincian barang</Label>
              {!formReadOnly ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      lines: [...prev.lines, emptyLine()],
                    }))
                  }
                >
                  <PlusIcon />
                  Tambah baris
                </Button>
              ) : null}
            </div>

            {form.lines.map((line, index) => (
              <div
                key={line.key}
                className="grid gap-2 rounded-lg border p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="min-w-0 truncate text-xs font-medium text-muted-foreground"
                    title={line.sku || undefined}
                  >
                    Baris {index + 1}
                    {line.sku ? ` · ${line.sku}` : ""}
                  </span>
                  {!formReadOnly && form.lines.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-7 text-muted-foreground"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          lines: prev.lines.filter(
                            (item) => item.key !== line.key,
                          ),
                        }))
                      }
                    >
                      <Trash2Icon className="size-3.5" />
                      <span className="sr-only">Hapus baris</span>
                    </Button>
                  ) : null}
                </div>
                {!formReadOnly ? (
                  <div className="grid gap-2">
                    <InventoryProductPicker
                      value={line.itemId ?? ""}
                      onValueChange={(itemId) => {
                        if (!itemId) {
                          updateLine(line.key, {
                            itemId: undefined,
                            sku: undefined,
                          })
                          return
                        }
                        const item = loadInventoryRowsByIds<InventoryItem>([
                          itemId,
                        ])[0]
                        if (!item) {
                          toast.error(
                            tx("Item not found", "Item tidak ditemukan"),
                          )
                          return
                        }
                        applyInventoryToLine(line.key, item)
                      }}
                      placeholder={tx(
                        "Search name / SKU…",
                        "Cari nama / SKU…",
                      )}
                      emptyText={tx("No results", "Tidak ada hasil")}
                      emptyAction={{
                        label: tx("Add new item", "Tambah barang baru"),
                        onSelect: (query) =>
                          openQuickAddForLine(line.key, query),
                      }}
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          openQuickAddForLine(
                            line.key,
                            line.description || line.sku || "",
                          )
                        }
                      >
                        <PlusIcon />
                        {tx("Add new item", "Tambah barang baru")}
                      </Button>
                      {!line.itemId ? (
                        <p className="self-center text-xs text-amber-700 dark:text-amber-400">
                          {tx(
                            "Link to Item Master required",
                            "Wajib tautkan ke Master Item",
                          )}
                        </p>
                      ) : null}
                    </div>
                  </div>
                ) : null}
                <div className="grid gap-2">
                  <Label className="sr-only">
                    {tx("Description", "Deskripsi")}
                  </Label>
                  <Input
                    value={line.description}
                    onChange={(e) =>
                      updateLine(line.key, { description: e.target.value })
                    }
                    placeholder={tx(
                      "Item name / description",
                      "Nama barang / deskripsi",
                    )}
                    disabled={formReadOnly}
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="grid gap-1.5">
                    <Label className="text-xs">Qty</Label>
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      value={line.quantity}
                      onChange={(e) =>
                        updateLine(line.key, { quantity: e.target.value })
                      }
                      placeholder={DEFAULT_LINE_QTY}
                      disabled={formReadOnly}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label className="text-xs">Satuan</Label>
                    <Input
                      value={line.unit}
                      onChange={(e) =>
                        updateLine(line.key, { unit: e.target.value })
                      }
                      placeholder="pcs"
                      disabled={formReadOnly}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label className="text-xs">Harga satuan</Label>
                    <AmountInput
                      value={line.unitPrice}
                      onValueChange={(unitPrice) =>
                        updateLine(line.key, { unitPrice })
                      }
                      placeholder="0"
                      disabled={formReadOnly}
                    />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground tabular-nums">
                  Total baris:{" "}
                  {formatMoney(
                    Math.max(0, Number(blankAs(line.quantity, DEFAULT_LINE_QTY)) || 0) *
                      Math.max(0, parseNominalInput(line.unitPrice) || 0),
                    {
                      code: form.currency,
                      locale:
                        CURRENCY_OPTIONS.find(
                          (option) => option.code === form.currency,
                        )?.defaultLocale ?? "en-US",
                    },
                  )}
                </p>
              </div>
            ))}

            <div
              className={cn(
                "flex items-center justify-between rounded-lg border bg-muted/40 px-3 py-2 text-sm",
              )}
            >
              <span className="text-muted-foreground">Total pesanan</span>
              <span className="font-medium tabular-nums">
                {formatPoMoney(formTotal, form.currency)}
              </span>
            </div>
          </div>

          {editingId ? (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              {canSendPo(form.status) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onSend(editingId)) {
                      setForm((prev) => ({ ...prev, status: "sent" }))
                    }
                  }}
                >
                  <SendIcon />
                  Kirim
                </Button>
              ) : null}
              {canMarkPartial(form.status) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onMarkPartial(editingId)) {
                      setForm((prev) => ({ ...prev, status: "partial" }))
                    }
                  }}
                >
                  <CircleDotIcon />
                  Tandai sebagian
                </Button>
              ) : null}
              {canMarkReceived(form.status) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onMarkReceived(editingId)) {
                      setForm((prev) => ({ ...prev, status: "received" }))
                    }
                  }}
                >
                  <PackageCheckIcon />
                  Tandai diterima
                </Button>
              ) : null}
              {canClosePo(form.status) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onClose(editingId)) {
                      setForm((prev) => ({ ...prev, status: "closed" }))
                    }
                  }}
                >
                  <CheckCircle2Icon />
                  Tutup
                </Button>
              ) : null}
              {canCancelPo(form.status) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onCancel(editingId)) {
                      setForm((prev) => ({ ...prev, status: "cancelled" }))
                    }
                  }}
                >
                  <XCircleIcon />
                  Batal
                </Button>
              ) : null}
            </div>
          ) : null}

          <p className="text-xs text-muted-foreground">
            Pembaruan status di sini bersifat ringan. Gunakan Penerimaan Barang untuk penerimaan resmi atas PO ini.
          </p>
            </CardContent>
          </Card>
        </form>
      </ShellMainContent>
      {poPrint.printDocument}

      <InventoryQuickAddDialog
        open={quickAddOpen}
        onOpenChange={(open) => {
          setQuickAddOpen(open)
          if (!open) setQuickAddLineKey(null)
        }}
        query={quickAddQuery}
        queryMode="auto"
        onCreated={(item) => {
          if (quickAddLineKey) {
            applyInventoryToLine(quickAddLineKey, item)
          } else {
            setForm((prev) => ({
              ...prev,
              lines: [...prev.lines, lineFromInventoryItem(item)],
            }))
          }
          setQuickAddLineKey(null)
        }}
        onUseExisting={(item) => {
          if (quickAddLineKey) applyInventoryToLine(quickAddLineKey, item)
          setQuickAddLineKey(null)
        }}
      />
    </div>
  )
}
