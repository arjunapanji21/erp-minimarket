"use client"

import { formatTanggal } from "@/lib/format-date"
import { useEffect, useMemo, useState, type FormEvent } from "react"
import { useTx } from "@/lib/i18n"
import {
  CheckCircle2Icon,
  ClipboardCheckIcon,
  EllipsisVerticalIcon,
  FileTextIcon,
  InboxIcon,
  PackageCheckIcon,
  PackageSearchIcon,
  PlusIcon,
  ShoppingCartIcon,
  Trash2Icon,
  XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import {
  CreateSheet,
  CreateSheetSubmit,
} from "@/components/create-sheet"
import {
  computeFacetCounts,
  DataTableFacetedFilter,
} from "@/components/data-table-faceted-filter"
import { DataTableToolbarReset } from "@/components/data-table-toolbar-reset"
import {
  createResourceColumnHelper,
  ResourceColumnHeader,
  ResourceDataTable,
  resourceBaseColumns,
} from "@/components/resource-data-table"
import { ShellMainContent } from "@/components/shell-main-content"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@starter/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { Textarea } from "@starter/ui/textarea"
import { UnitCombobox } from "@/components/unit-combobox"
import {
  canCancelGr,
  canDeleteGr,
  canEditGr,
  canPostGr,
  canReverseGr,
  cancelGoodsReceipt,
  createGoodsReceipt,
  createManualGrLine,
  deleteGoodsReceipt,
  GR_STATUSES,
  GR_STORAGE_KEY,
  grReceivedSummary,
  grStatusLabel,
  linesFromPo,
  listReceivablePos,
  loadGrStore,
  nextGrNumber,
  persistGrStore,
  postGoodsReceipt,
  postedQtyByPoLine,
  remainingQtyForPoLine,
  reversePostedGoodsReceipt,
  sortReceiptsNewestFirst,
  summarizeGr,
  updateGoodsReceipt,
  type GoodsReceipt,
  type GrStatus,
  type GrStore,
} from "@/lib/gr-store"
import {
  loadInventory,
  type InventoryItem,
} from "@/lib/inventory-store"
import {
  loadPoStore,
  PO_STORAGE_KEY,
  type PurchaseOrder,
} from "@/lib/po-store"
import { unitLabel } from "@/lib/unit-master-store"
import { businessDate } from "@/lib/business-day"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

const columnHelper = createResourceColumnHelper<GoodsReceipt>()

const NONE_PO = "__none__"

type LineFormState = {
  key: string
  id?: string
  poLineId: string
  description: string
  unit: string
  orderedQty: string
  receivedQty: string
  remainingHint: number
  itemId: string
  sku: string
}

const NONE_ITEM = "__none__"

type GrFormState = {
  number: string
  poKey: string
  vendor: string
  date: string
  status: GrStatus
  notes: string
  lines: LineFormState[]
}

function emptyGrForm(number = ""): GrFormState {
  return {
    number,
    poKey: NONE_PO,
    vendor: "",
    date: businessDate(new Date()),
    status: "draft",
    notes: "",
    lines: [],
  }
}

function poKeyFor(po: PurchaseOrder): string {
  return `${po.id}::${po.number}`
}

function statusLabelTx(
  status: GrStatus,
  tx: (en: string, id: string) => string,
): string {
  if (status === "posted") return tx("Posted", "Diposting")
  if (status === "cancelled") return tx("Cancelled", "Dibatalkan")
  return tx("Draft", "Draft")
}

function StatusBadge({ status }: { status: GrStatus }) {
  const tx = useTx()
  const label = statusLabelTx(status, tx)
  if (status === "posted") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"
      >
        <PackageCheckIcon className="size-3.5" />
        {label}
      </Badge>
    )
  }
  if (status === "cancelled") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"
      >
        <XCircleIcon className="size-3.5" />
        {label}
      </Badge>
    )
  }
  return (
    <Badge variant="secondary" className="gap-1 px-1.5">
      <FileTextIcon className="size-3.5" />
      {label}
    </Badge>
  )
}

export function GoodsReceiptPage() {
  const tx = useTx()
  const [store, setStore] = useState<GrStore>({ receipts: [] })
  const [receivablePos, setReceivablePos] = useState<PurchaseOrder[]>([])
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([])
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<GrFormState>(() => emptyGrForm())
  /** Fast GRN entry: type SKU / name and Enter to add a linked line. */
  const [quickAddQuery, setQuickAddQuery] = useState("")

  function refreshPos() {
    setReceivablePos(listReceivablePos())
  }

  function refreshInventory() {
    try {
      setInventoryItems(
        loadInventory().filter((item) => item.status !== "archived"),
      )
    } catch {
      setInventoryItems([])
    }
  }

  useEffect(() => {
    setStore(loadGrStore())
    refreshPos()
    refreshInventory()
  }, [])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === PO_STORAGE_KEY ||
        event.key === GR_STORAGE_KEY ||
        event.key === null
      ) {
        refreshPos()
        if (event.key === GR_STORAGE_KEY || event.key === null) {
          setStore(loadGrStore())
        }
      }
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])

  const pendingPoCount = useMemo(() => {
    try {
      return loadPoStore().orders.filter(
        (item) => item.status === "sent" || item.status === "partial",
      ).length
    } catch {
      return receivablePos.length
    }
  }, [receivablePos, store.receipts])

  const summary = useMemo(
    () => summarizeGr(store.receipts, pendingPoCount),
    [store.receipts, pendingPoCount],
  )

  const sorted = useMemo(
    () => sortReceiptsNewestFirst(store.receipts),
    [store.receipts],
  )

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter((item) => {
      const directMatch =
        !item.poId &&
        (q.includes("langsung") || q.includes("direct") || q === "—")
      return (
        directMatch ||
        item.number.toLowerCase().includes(q) ||
        item.poNumber.toLowerCase().includes(q) ||
        item.vendor.toLowerCase().includes(q) ||
        grStatusLabel(item.status).toLowerCase().includes(q) ||
        statusLabelTx(item.status, tx).toLowerCase().includes(q) ||
        (item.notes?.toLowerCase().includes(q) ?? false) ||
        item.lines.some((line) => line.description.toLowerCase().includes(q))
      )
    })
  }, [sorted, query, tx])

  const statusFacets = useMemo(
    () => computeFacetCounts(queryFiltered, (item) => item.status),
    [queryFiltered],
  )

  const filtered = useMemo(
    () =>
      queryFiltered.filter((item) => {
        if (statusFilters.length === 0) return true
        return statusFilters.includes(item.status)
      }),
    [queryFiltered, statusFilters],
  )

  const isFiltered = query.trim().length > 0 || statusFilters.length > 0

  const formReadOnly = Boolean(
    editingId &&
      store.receipts.find((item) => item.id === editingId) &&
      !canEditGr(
        store.receipts.find((item) => item.id === editingId)!.status,
      ),
  )

  function commitStore(next: GrStore) {
    setStore(next)
    persistGrStore(next)
    refreshPos()
  }

  function resetForm() {
    setForm(emptyGrForm(nextGrNumber(store.receipts)))
    setEditingId(null)
  }

  function onSheetOpenChange(open: boolean) {
    setSheetOpen(open)
    if (!open) resetForm()
  }

  function openCreate() {
    setEditingId(null)
    refreshPos()
    setForm(emptyGrForm(nextGrNumber(store.receipts)))
    setSheetOpen(true)
  }

  function openEdit(receipt: GoodsReceipt) {
    refreshPos()
    setEditingId(receipt.id)
    const already = postedQtyByPoLine(
      store.receipts,
      receipt.poId,
      receipt.id,
    )
    setForm({
      number: receipt.number,
      poKey:
        receipt.poId && receipt.poNumber
          ? `${receipt.poId}::${receipt.poNumber}`
          : NONE_PO,
      vendor: receipt.vendor,
      date: receipt.date,
      status: receipt.status,
      notes: receipt.notes ?? "",
      lines: receipt.lines.map((line) => {
        const posted = already.get(line.poLineId) ?? 0
        return {
          key: line.id,
          id: line.id,
          poLineId: line.poLineId,
          description: line.description,
          unit: line.unit,
          orderedQty: String(line.orderedQty),
          receivedQty: String(line.receivedQty),
          remainingHint: remainingQtyForPoLine(line.orderedQty, posted),
          itemId: line.itemId ?? "",
          sku: line.sku ?? "",
        }
      }),
    })
    setSheetOpen(true)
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

  function resolvePoLink(poKey: string): {
    poId: string
    poNumber: string
  } {
    if (!poKey || poKey === NONE_PO) return { poId: "", poNumber: "" }
    const [poId, poNumber] = poKey.split("::")
    if (!poId || !poNumber) return { poId: "", poNumber: "" }
    return { poId, poNumber }
  }

  const isDirectReceipt = form.poKey === NONE_PO

  function onPoChange(value: string) {
    setForm((prev) => {
      if (value === NONE_PO) {
        return { ...prev, poKey: NONE_PO, lines: [] }
      }

      const po =
        receivablePos.find((item) => poKeyFor(item) === value) ??
        loadPoStore().orders.find((item) => poKeyFor(item) === value)

      if (!po) {
        return { ...prev, poKey: value }
      }

      const already = postedQtyByPoLine(store.receipts, po.id, editingId ?? undefined)
      const seeded = linesFromPo(po, already)

      return {
        ...prev,
        poKey: value,
        vendor: po.vendor,
        lines: seeded.map((line) => {
          const posted = already.get(line.poLineId) ?? 0
          return {
            key: line.id,
            id: line.id,
            poLineId: line.poLineId,
            description: line.description,
            unit: line.unit,
            orderedQty: String(line.orderedQty),
            receivedQty: String(line.receivedQty),
            remainingHint: remainingQtyForPoLine(line.orderedQty, posted),
            itemId: line.itemId ?? "",
            sku: line.sku ?? "",
          }
        }),
      }
    })
  }

  function addManualLine() {
    const line = createManualGrLine({ receivedQty: 1 })
    setForm((prev) => ({
      ...prev,
      lines: [
        ...prev.lines,
        {
          key: line.id,
          id: line.id,
          poLineId: line.poLineId,
          description: line.description,
          unit: line.unit,
          orderedQty: String(line.orderedQty || 1),
          receivedQty: "1",
          remainingHint: 0,
          itemId: "",
          sku: "",
        },
      ],
    }))
  }

  /** Tambah baris GRN dari SKU/nama Item Master — Enter di kotak cepat. */
  function quickAddInventoryLine(raw: string) {
    const q = raw.trim()
    if (!q || formReadOnly || !isDirectReceipt) return
    const upper = q.toUpperCase()
    const exactSku = inventoryItems.find((item) => item.sku.toUpperCase() === upper)
    const matches = exactSku
      ? [exactSku]
      : inventoryItems.filter(
          (item) =>
            item.sku.toUpperCase().includes(upper) ||
            item.name.toLowerCase().includes(q.toLowerCase()),
        )
    if (matches.length === 0) {
      toast.error(tx("No Item Master match", "Tidak ada Item Master yang cocok"))
      return
    }
    if (matches.length > 1 && !exactSku) {
      toast.message(
        tx(
          `${matches.length} matches — type full SKU or pick from the list`,
          `${matches.length} cocok — ketik SKU lengkap atau pilih dari daftar`,
        ),
      )
      return
    }
    const item = matches[0]!
    const existing = form.lines.find((line) => line.itemId === item.id)
    if (existing) {
      const nextQty = (Number(existing.receivedQty) || 0) + 1
      updateLine(existing.key, {
        receivedQty: String(nextQty),
        orderedQty: String(nextQty),
      })
      setQuickAddQuery("")
      toast.success(tx(`+1 ${item.name}`, `+1 ${item.name}`))
      return
    }
    const line = createManualGrLine({ receivedQty: 1 })
    setForm((prev) => ({
      ...prev,
      lines: [
        ...prev.lines,
        {
          key: line.id,
          id: line.id,
          poLineId: line.poLineId,
          description: item.name,
          unit: item.unit,
          orderedQty: "1",
          receivedQty: "1",
          remainingHint: 0,
          itemId: item.id,
          sku: item.sku,
        },
      ],
    }))
    setQuickAddQuery("")
    toast.success(tx(`Added ${item.sku}`, `Ditambah ${item.sku}`))
  }

  function linkInventoryItem(lineKey: string, itemId: string) {
    if (itemId === NONE_ITEM) {
      updateLine(lineKey, { itemId: "", sku: "" })
      return
    }
    const item = inventoryItems.find((row) => row.id === itemId)
    if (!item) return
    setForm((prev) => ({
      ...prev,
      lines: prev.lines.map((line) => {
        if (line.key !== lineKey) return line
        const received = Number(line.receivedQty) || 1
        return {
          ...line,
          itemId: item.id,
          sku: item.sku,
          description: item.name,
          unit: item.unit,
          receivedQty: String(received),
          orderedQty:
            prev.poKey === NONE_PO
              ? String(received)
              : line.orderedQty,
        }
      }),
    }))
  }

  function onSave(event: FormEvent) {
    event.preventDefault()
    if (formReadOnly) {
      toast.error(tx("This receipt cannot be edited", "Penerimaan ini tidak bisa diedit"))
      return
    }

    const { poId, poNumber } = resolvePoLink(form.poKey)
    const lines = form.lines.map((line) => {
      const receivedQty = Number(line.receivedQty) || 0
      const orderedQty =
        !poId && (Number(line.orderedQty) || 0) <= 0
          ? receivedQty
          : Number(line.orderedQty) || 0
      return {
        id: line.id,
        poLineId: line.poLineId,
        description: line.description,
        unit: line.unit,
        orderedQty,
        receivedQty,
        itemId: line.itemId || undefined,
        sku: line.sku || undefined,
      }
    })

    if (editingId) {
      const result = updateGoodsReceipt(store, editingId, {
        number: form.number,
        poId,
        poNumber,
        vendor: form.vendor,
        date: form.date,
        lines,
        notes: form.notes,
      })
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      toast.success(tx("Goods receipt updated", "Penerimaan diperbarui"))
    } else {
      const created = createGoodsReceipt({
        number: form.number,
        poId,
        poNumber,
        vendor: form.vendor,
        date: form.date,
        status: "draft",
        lines,
        notes: form.notes,
      })
      if ("error" in created) {
        toast.error(created.error)
        return
      }
      const duplicate = store.receipts.some(
        (item) =>
          item.number.trim().toLowerCase() ===
          created.number.trim().toLowerCase(),
      )
      if (duplicate) {
        toast.error(tx("GR number already exists", "Nomor GR sudah dipakai"))
        return
      }
      commitStore({
        receipts: [created, ...store.receipts],
      })
      toast.success(tx("Goods receipt created", "Penerimaan dibuat"))
    }

    setSheetOpen(false)
    resetForm()
  }

  function onDelete(id: string) {
    const result = deleteGoodsReceipt(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success(tx("Goods receipt removed", "Penerimaan dihapus"))
  }

  function onBulkDelete(ids: string[]) {
    let next = store
    let removed = 0
    for (const id of ids) {
      const result = deleteGoodsReceipt(next, id)
      if ("error" in result) continue
      next = result
      removed += 1
    }
    commitStore(next)
    if (removed === 0) {
      toast.error(tx("No receipts could be deleted", "Tidak ada penerimaan yang bisa dihapus"))
      return
    }
    toast.success(
      tx(
        `${removed} penerimaan dihapus`,
        `${removed} penerimaan dihapus`,
      ),
    )
  }

  function onPost(id: string): boolean {
    const result = postGoodsReceipt(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result.store)
    refreshInventory()
    toast.success(tx("Goods receipt posted", "Penerimaan diposting"), {
      description: tx(
        `Stock +${result.baseUnitsAdded} base units across ${result.stockLines} item(s). PO updated when applicable.`,
        `Stok +${result.baseUnitsAdded} satuan dasar pada ${result.stockLines} item. PO diperbarui bila berlaku.`,
      ),
    })
    return true
  }

  function onCancel(id: string): boolean {
    const result = cancelGoodsReceipt(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    toast.success(tx("Goods receipt cancelled", "Penerimaan dibatalkan"))
    return true
  }

  function onReverse(id: string): boolean {
    const result = reversePostedGoodsReceipt(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result.store)
    refreshInventory()
    toast.success(tx("Posted receipt reversed", "Penerimaan ter-post dibatalkan"), {
      description: tx(
        `Stock reversed for ${result.stockLines} item(s).`,
        `Stok dikembalikan untuk ${result.stockLines} item.`,
      ),
    })
    return true
  }

  const poSelectOptions = useMemo(() => {
    const map = new Map<string, PurchaseOrder>()
    for (const po of receivablePos) {
      map.set(poKeyFor(po), po)
    }
    if (form.poKey !== NONE_PO && !map.has(form.poKey)) {
      const [poId, poNumber] = form.poKey.split("::")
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

  const rowActions = useLatestHandlers({ onDelete, openEdit, onPost, onReverse, onCancel })
  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<GoodsReceipt>(),
        columnHelper.accessor("number", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("GR #", "No. GR")} />
          ),
          cell: ({ row }) => (
            <button
              type="button"
              className="font-medium text-left hover:underline"
              onClick={() => rowActions.openEdit(row.original)}
            >
              {row.original.number}
            </button>
          ),
        }),
        columnHelper.accessor("poNumber", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("PO", "PO")} />
          ),
          cell: ({ row }) => (
            <span className="font-medium tabular-nums">
              {row.original.poId
                ? row.original.poNumber
                : tx("Direct", "Langsung")}
            </span>
          ),
        }),
        columnHelper.accessor("vendor", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("Vendor", "Vendor")} />
          ),
          cell: ({ row }) => (
            <span className="font-medium">{row.original.vendor}</span>
          ),
        }),
        columnHelper.accessor("date", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("Date", "Tanggal")} />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {formatTanggal(row.original.date)}
            </span>
          ),
        }),
        columnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("Status", "Status")} />
          ),
          cell: ({ row }) => <StatusBadge status={row.original.status} />,
        }),
        columnHelper.display({
          id: "qty",
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("Received", "Diterima")} />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {grReceivedSummary(row.original)}
            </span>
          ),
        }),
        columnHelper.display({
          id: "actions",
          cell: ({ row }) => {
            const item = row.original
            return (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    className="flex size-8 text-muted-foreground data-[state=open]:bg-muted"
                    size="icon"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <EllipsisVerticalIcon />
                    <span className="sr-only">{tx("Open menu", "Buka menu")}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onClick={() => rowActions.openEdit(item)}>
                    {canEditGr(item.status)
                      ? tx("Edit", "Edit")
                      : tx("View details", "Lihat detail")}
                  </DropdownMenuItem>
                  {canPostGr(item.status) ? (
                    <DropdownMenuItem onClick={() => rowActions.onPost(item.id)}>
                      <ClipboardCheckIcon className="size-3.5" />
                      {tx("Post receipt", "Posting penerimaan")}
                    </DropdownMenuItem>
                  ) : null}
                  {canReverseGr(item.status) ? (
                    <DropdownMenuItem onClick={() => rowActions.onReverse(item.id)}>
                      <XCircleIcon className="size-3.5" />
                      {tx("Reverse & void", "Batalkan & reverse stok")}
                    </DropdownMenuItem>
                  ) : null}
                  {canCancelGr(item.status) ? (
                    <DropdownMenuItem onClick={() => rowActions.onCancel(item.id)}>
                      <XCircleIcon className="size-3.5" />
                      {tx("Cancel draft", "Batalkan draft")}
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={!canDeleteGr(item.status)}
                    onClick={() => rowActions.onDelete(item.id)}
                  >
                    {tx("Delete", "Hapus")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          },
        }),
      ]),
    [store.receipts, tx, rowActions],
  )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                {tx("Goods Receipt", "Penerimaan Barang")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "Receive goods with or without a purchase order, then post to update stock — offline in local storage.",
                  "Terima barang dengan atau tanpa pesanan pembelian, lalu posting untuk memperbarui stok — offline di penyimpanan lokal.",
                )}
              </p>
            </div>
            <Button size="sm" onClick={openCreate}>
              <PlusIcon />
              {tx("New receipt", "Penerimaan baru")}
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <InboxIcon className="size-3.5" />
                  {tx("Pending against POs", "Menunggu dari PO")}
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.pendingPoCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  {tx("open POs awaiting receipt", "PO terbuka menunggu penerimaan")}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <FileTextIcon className="size-3.5" />
                  {tx("Draft receipts", "Draft penerimaan")}
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.draftCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  {tx("not yet posted", "belum diposting")}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <PackageCheckIcon className="size-3.5" />
                  {tx("Posted this month", "Diposting bulan ini")}
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.postedThisMonthCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  {tx("confirmed receipts this month", "penerimaan terkonfirmasi bulan ini")}
                </p>
              </CardContent>
            </Card>
          </div>

          <div className="flex flex-col gap-3">
            <div>
              <h3 className="text-base font-semibold tracking-tight">
                {tx("Receipts", "Daftar penerimaan")}
              </h3>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "Create a direct receipt or pick an open PO, enter quantities, link Item Master, then post to add stock.",
                  "Buat penerimaan langsung atau pilih PO terbuka, isi qty, tautkan Item Master, lalu posting untuk menambah stok.",
                )}
              </p>
            </div>
            <ResourceDataTable
              data={filtered}
              columns={columns}
              searchValue={query}
              onSearchChange={setQuery}
              searchPlaceholder={tx(
                "Search GR, PO, vendor, item…",
                "Cari GR, PO, vendor, item…",
              )}
              batchEntityName="penerimaan"
              onBatchDelete={onBulkDelete}
              addLabel={tx("New receipt", "Penerimaan baru")}
              onAddClick={openCreate}
              filterSlot={
                <div className="flex flex-wrap items-center gap-2">
                  <DataTableFacetedFilter
                    title={tx("Status", "Status")}
                    options={GR_STATUSES.map((s) => ({
                      value: s.value,
                      label: statusLabelTx(s.value, tx),
                    }))}
                    value={statusFilters}
                    onValueChange={setStatusFilters}
                    facets={statusFacets}
                  />
                  {isFiltered ? (
                    <DataTableToolbarReset
                      onReset={() => {
                        setQuery("")
                        setStatusFilters([])
                      }}
                    />
                  ) : null}
                </div>
              }
            />
          </div>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={sheetOpen}
        onOpenChange={onSheetOpenChange}
        title={
          editingId
            ? formReadOnly
              ? tx("View goods receipt", "Lihat penerimaan")
              : tx("Edit goods receipt", "Edit penerimaan")
            : tx("New goods receipt", "Penerimaan baru")
        }
        description={
          formReadOnly
            ? tx(
                "Posted and cancelled receipts are view-only.",
                "Penerimaan ter-posting atau dibatalkan hanya bisa dilihat.",
              )
            : tx(
                "Use a direct receipt (no PO) or pick an open PO, then save as draft or post later.",
                "Gunakan penerimaan langsung (tanpa PO) atau pilih PO terbuka, lalu simpan draft atau posting nanti.",
              )
        }
        footer={
          formReadOnly ? (
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => onSheetOpenChange(false)}
            >
              {tx("Close", "Tutup")}
            </Button>
          ) : (
            <CreateSheetSubmit form="gr-form">
              <PlusIcon />
              {editingId
                ? tx("Save changes", "Simpan perubahan")
                : tx("Create receipt", "Buat penerimaan")}
            </CreateSheetSubmit>
          )
        }
      >
        <form id="gr-form" className="grid gap-4" onSubmit={onSave}>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="gr-number">{tx("Number", "Nomor")}</Label>
              <Input
                id="gr-number"
                value={form.number}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, number: e.target.value }))
                }
                placeholder="GR-4005"
                disabled={formReadOnly}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="gr-date">{tx("Date", "Tanggal")}</Label>
              <Input
                id="gr-date"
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
            <Label className="flex items-center gap-1.5">
              <ShoppingCartIcon className="size-3.5 text-muted-foreground" />
              {tx("Source", "Sumber")}
            </Label>
            <Select
              value={form.poKey}
              onValueChange={onPoChange}
              disabled={formReadOnly || Boolean(editingId)}
            >
              <SelectTrigger className="w-full">
                <SelectValue
                  placeholder={tx("Direct or from PO", "Langsung atau dari PO")}
                />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_PO}>
                  {tx("Direct receipt (no PO)", "Penerimaan langsung (tanpa PO)")}
                </SelectItem>
                {poSelectOptions.map((po) => (
                  <SelectItem key={poKeyFor(po)} value={poKeyFor(po)}>
                    {po.number}
                    {po.vendor ? ` · ${po.vendor}` : ""}
                    {po.status === "partial"
                      ? tx(" (partial)", " (sebagian)")
                      : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {formReadOnly || editingId ? null : (
              <p className="text-xs text-muted-foreground">
                {isDirectReceipt
                  ? tx(
                      "Add lines manually and link each to Item Master before posting.",
                      "Tambah baris manual dan tautkan tiap baris ke Item Master sebelum posting.",
                    )
                  : tx(
                      "Only sent or partially received POs are listed. Lines seed from the PO with remaining qty.",
                      "Hanya PO terkirim atau sebagian diterima yang tercantum. Baris diisi dari sisa qty PO.",
                    )}
              </p>
            )}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="gr-vendor">{tx("Vendor", "Vendor")}</Label>
            <Input
              id="gr-vendor"
              value={form.vendor}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, vendor: e.target.value }))
              }
              placeholder={
                isDirectReceipt
                  ? tx("Supplier name", "Nama pemasok")
                  : tx("Filled from PO", "Terisi dari PO")
              }
              disabled={formReadOnly}
            />
          </div>

          {editingId ? (
            <div className="grid gap-2">
              <Label>{tx("Status", "Status")}</Label>
              <div className="flex h-9 items-center">
                <StatusBadge status={form.status} />
              </div>
            </div>
          ) : null}

          <div className="grid gap-2">
            <Label htmlFor="gr-notes">{tx("Notes", "Catatan")}</Label>
            <Textarea
              id="gr-notes"
              value={form.notes}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, notes: e.target.value }))
              }
              placeholder={tx(
                "Optional delivery or warehouse notes",
                "Catatan pengiriman atau gudang (opsional)",
              )}
              rows={2}
              disabled={formReadOnly}
            />
          </div>

          <div className="grid gap-3">
            <div className="flex items-center justify-between gap-2">
              <Label className="flex items-center gap-1.5">
                <PackageSearchIcon className="size-3.5 text-muted-foreground" />
                {tx("Line items", "Baris item")}
              </Label>
              {!formReadOnly && isDirectReceipt ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={addManualLine}
                >
                  <PlusIcon data-icon="inline-start" />
                  {tx("Add line", "Tambah baris")}
                </Button>
              ) : null}
            </div>

            {!formReadOnly && isDirectReceipt ? (
              <div className="grid gap-1.5">
                <Label htmlFor="gr-quick-add" className="text-xs text-muted-foreground">
                  {tx("Quick add (SKU or name + Enter)", "Tambah cepat (SKU atau nama + Enter)")}
                </Label>
                <Input
                  id="gr-quick-add"
                  value={quickAddQuery}
                  onChange={(e) => setQuickAddQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return
                    e.preventDefault()
                    quickAddInventoryLine(quickAddQuery)
                  }}
                  placeholder={tx("e.g. BEV-OAT-1L", "mis. BEV-OAT-1L")}
                  className="font-mono"
                  autoComplete="off"
                />
              </div>
            ) : null}

            {form.lines.length === 0 ? (
              <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                {isDirectReceipt
                  ? tx(
                      "Add a line and link Item Master, or switch to a PO to seed lines.",
                      "Tambah baris dan tautkan Item Master, atau pilih PO untuk mengisi baris.",
                    )
                  : tx(
                      "Select a purchase order to load receivable lines.",
                      "Pilih pesanan pembelian untuk memuat baris yang bisa diterima.",
                    )}
              </p>
            ) : (
              form.lines.map((line, index) => (
                <div
                  key={line.key}
                  className="grid gap-2 rounded-lg border p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      {tx("Line", "Baris")} {index + 1}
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
                  <div className="grid gap-1.5">
                    <Label className="text-xs">
                      {tx("Item Master", "Item Master")}
                    </Label>
                    <Select
                      value={line.itemId || NONE_ITEM}
                      onValueChange={(value) =>
                        linkInventoryItem(line.key, value)
                      }
                      disabled={formReadOnly}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue
                          placeholder={tx("Link inventory item", "Tautkan item inventaris")}
                        />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE_ITEM}>
                          {tx("Not linked", "Belum ditautkan")}
                        </SelectItem>
                        {inventoryItems.map((item) => (
                          <SelectItem key={item.id} value={item.id}>
                            {item.name} ({item.sku})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-2">
                    <Label className="sr-only">
                      {tx("Description", "Deskripsi")}
                    </Label>
                    <Input
                      value={line.description}
                      onChange={(e) =>
                        updateLine(line.key, { description: e.target.value })
                      }
                      placeholder={tx("Item or description", "Item atau deskripsi")}
                      disabled={formReadOnly}
                    />
                  </div>
                  <div
                    className={
                      isDirectReceipt
                        ? "grid grid-cols-2 gap-2"
                        : "grid grid-cols-3 gap-2"
                    }
                  >
                    {!isDirectReceipt ? (
                      <div className="grid gap-1.5">
                        <Label className="text-xs">{tx("Ordered", "Dipesan")}</Label>
                        <Input
                          type="number"
                          min={0}
                          step="any"
                          inputMode="decimal"
                          value={line.orderedQty}
                          disabled
                        />
                      </div>
                    ) : null}
                    <div className="grid gap-1.5">
                      <Label className="text-xs">{tx("Unit", "Satuan")}</Label>
                      {formReadOnly ? (
                        <Input value={unitLabel(line.unit)} disabled />
                      ) : (
                        <UnitCombobox
                          value={line.unit}
                          onValueChange={(code) =>
                            updateLine(line.key, { unit: code })
                          }
                          allowCreate
                        />
                      )}
                    </div>
                    <div className="grid gap-1.5">
                      <Label className="text-xs">{tx("Received", "Diterima")}</Label>
                      <Input
                        type="number"
                        min={0}
                        step="any"
                        inputMode="decimal"
                        value={line.receivedQty}
                        onChange={(e) => {
                          const receivedQty = e.target.value
                          if (isDirectReceipt) {
                            updateLine(line.key, {
                              receivedQty,
                              orderedQty: receivedQty,
                            })
                          } else {
                            updateLine(line.key, { receivedQty })
                          }
                        }}
                        disabled={formReadOnly}
                      />
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {!isDirectReceipt
                      ? `${tx("Remaining on PO", "Sisa di PO")}: ${line.remainingHint} ${unitLabel(line.unit)}`
                      : null}
                    {line.sku
                      ? `${!isDirectReceipt ? " · " : ""}${line.sku}`
                      : !isDirectReceipt
                        ? ""
                        : tx("Link Item Master to post stock", "Tautkan Item Master untuk posting stok")}
                  </p>
                </div>
              ))
            )}
          </div>

          {editingId && canEditGr(form.status) ? (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              {canPostGr(form.status) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onPost(editingId)) {
                      setForm((prev) => ({ ...prev, status: "posted" }))
                    }
                  }}
                >
                  <CheckCircle2Icon />
                  {tx("Post receipt", "Posting penerimaan")}
                </Button>
              ) : null}
              {canCancelGr(form.status) ? (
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
                  {tx("Cancel draft", "Batalkan draft")}
                </Button>
              ) : null}
            </div>
          ) : null}

          {editingId && canReverseGr(form.status) ? (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (onReverse(editingId)) {
                    setForm((prev) => ({ ...prev, status: "cancelled" }))
                  }
                }}
              >
                <XCircleIcon />
                {tx("Reverse & void", "Batalkan & reverse stok")}
              </Button>
            </div>
          ) : null}

          <p className="text-xs text-muted-foreground">
            {tx(
              "Posting adds stock to Item Master (base units via conversion) and writes a purchase movement. Linked POs update to partial/received when applicable.",
              "Posting menambah stok Item Master (satuan dasar via konversi) dan menulis pergerakan pembelian. PO tertaut diperbarui ke sebagian/diterima bila berlaku.",
            )}
          </p>
        </form>
      </CreateSheet>
    </div>
  )
}
