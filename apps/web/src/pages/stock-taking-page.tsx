"use client"

import { formatTanggal } from "@/lib/format-date"
import { StockLocationSelect } from "@/components/stock-location-select"
import { currentActorName, defaultCountLocationId } from "@/lib/stock-locations"
import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  CheckCircle2Icon,
  ClipboardCheckIcon,
  EllipsisVerticalIcon,
  FileTextIcon,
  PlayIcon,
  PlusIcon,
  ScanSearchIcon,
  Trash2Icon,
  XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import { CreateSheet, CreateSheetSubmit } from "@/components/create-sheet"
import { computeFacetCounts, DataTableFacetedFilter } from "@/components/data-table-faceted-filter"
import { DataTableToolbarReset } from "@/components/data-table-toolbar-reset"
import {
  createResourceColumnHelper,
  ResourceColumnHeader,
  ResourceDataTable,
  resourceBaseColumns,
} from "@/components/resource-data-table"
import { ShellMainContent } from "@/components/shell-main-content"
import { StockOpnameCountingPanel } from "@/components/stock-opname/counting-panel"
import { useSessionUser } from "@/hooks/use-session-user"
import { canViewStockOpnameSystemQty } from "@/lib/access-control"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
import { formatNominalDisplay } from "@/components/amount-input"
import { Label } from "@starter/ui/label"
import { Textarea } from "@starter/ui/textarea"
import { formatMoney } from "@/lib/currency-settings"
import { useTx } from "@/lib/i18n"
import { postInventoryAdjustmentToGl } from "@/lib/ops-gl-bridge"
import { adjustmentValue } from "@/lib/stock-adjustment"
import { loadValuationStore, unitCostFor } from "@/lib/valuation-store"
import {
  loadInventory,
  persistInventory,
  type InventoryItem,
} from "@/lib/inventory-store"
import {
  locationLabel,
  loadMovementStore,
  persistMovementStore,
} from "@/lib/movement-store"
import { loadLanDeviceId } from "@/lib/lan-role-store"
import {
  canCancelSession, canCompleteSession, canDeleteSession, canEditSession, canStartCounting,
  cancelStockTakingSession, claimStockTakingSession, completeStockTakingSession,
  createAndStartStockTakingSession,
  deleteStockTakingSession,
  isStockTakingClaimHeldByOther, lineVariance,
  loadStockTakingStore, nextStockTakingNumber, persistStockTakingStore,
  releaseStockTakingClaim, removeStockTakingLine, sessionTotals,
  sortSessionsNewestFirst, startCountingSession, STOCK_TAKING_STATUSES, STOCK_TAKING_STORAGE_KEY,
  summarizeStockTaking, updateStockTakingLineCount, updateStockTakingSession,
  upsertStockTakingCount,
  type StockTakingActor, type StockTakingSession, type StockTakingStatus, type StockTakingStore,
} from "@/lib/stock-taking-store"
import { cn } from "@/lib/utils"
import { businessDate } from "@/lib/business-day"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

const columnHelper = createResourceColumnHelper<StockTakingSession>()

type LineFormState = {
  key: string
  id?: string
  itemId: string
  sku: string
  name: string
  unit: string
  imageUrl: string
  systemQty: string
  countedQty: string
  unitCost: string
}
type FormState = {
  number: string
  date: string
  locationId: string
  countedBy: string
  notes: string
  status: StockTakingStatus
  lines: LineFormState[]
}

function emptyForm(number = ""): FormState {
  return {
    number,
    date: businessDate(new Date()),
    locationId: defaultCountLocationId(),
    countedBy: currentActorName(),
    notes: "",
    status: "draft",
    lines: [],
  }
}

function fmtQty(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2)
}
function signedQty(value: number): string {
  if (value === 0) return "0"
  return `${value > 0 ? "+" : "−"}${fmtQty(Math.abs(value))}`
}
function signedMoney(value: number): string {
  if (value === 0) return formatMoney(0)
  return `${value > 0 ? "+" : "−"}${formatMoney(Math.abs(value))}`
}

function statusLabelTx(
  status: StockTakingStatus,
  tx: (en: string, id: string) => string,
): string {
  if (status === "counting") return tx("Counting", "Sedang dihitung")
  if (status === "completed") return tx("Completed", "Selesai")
  if (status === "cancelled") return tx("Cancelled", "Dibatalkan")
  return tx("Draft", "Draft")
}

function StatusBadge({ status }: { status: StockTakingStatus }) {
  const tx = useTx()
  const label = statusLabelTx(status, tx)
  if (status === "completed") return <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"><CheckCircle2Icon className="size-3.5" />{label}</Badge>
  if (status === "counting") return <Badge variant="outline" className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"><ScanSearchIcon className="size-3.5" />{label}</Badge>
  if (status === "cancelled") return <Badge variant="outline" className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"><XCircleIcon className="size-3.5" />{label}</Badge>
  return <Badge variant="secondary" className="gap-1 px-1.5"><FileTextIcon className="size-3.5" />{label}</Badge>
}

function VarianceText({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("tabular-nums font-medium", value > 0 && "text-emerald-600 dark:text-emerald-400", value < 0 && "text-destructive", value === 0 && "text-muted-foreground", className)}>
      {signedQty(value)}
    </span>
  )
}

export function StockTakingPage() {
  const tx = useTx()
  const sessionUser = useSessionUser()
  const canViewStock = canViewStockOpnameSystemQty(sessionUser.role)
  const [store, setStore] = useState<StockTakingStore>({ sessions: [] })
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(() => emptyForm())

  useEffect(() => {
    setStore(loadStockTakingStore())
  }, [])

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STOCK_TAKING_STORAGE_KEY || e.key === null) setStore(loadStockTakingStore())
    }
    window.addEventListener("storage", onStorage)
    return () => {
      window.removeEventListener("storage", onStorage)
    }
  }, [])

  const summary = useMemo(() => summarizeStockTaking(store.sessions), [store.sessions])

  const sorted = useMemo(() => sortSessionsNewestFirst(store.sessions), [store.sessions])
  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter((s) =>
      s.number.toLowerCase().includes(q) ||
      locationLabel(s.locationId).toLowerCase().includes(q) ||
      statusLabelTx(s.status, tx).toLowerCase().includes(q) ||
      s.countedBy.toLowerCase().includes(q) ||
      (s.notes?.toLowerCase().includes(q) ?? false) ||
      s.lines.some((l) => l.name.toLowerCase().includes(q) || l.sku.toLowerCase().includes(q)))
  }, [sorted, query, tx])
  const statusFacets = useMemo(() => computeFacetCounts(queryFiltered, (s) => s.status), [queryFiltered])
  const filtered = useMemo(
    () => queryFiltered.filter((s) => statusFilters.length === 0 || statusFilters.includes(s.status)),
    [queryFiltered, statusFilters])
  const isFiltered = query.trim().length > 0 || statusFilters.length > 0

  const editingSession = editingId ? store.sessions.find((s) => s.id === editingId) : undefined
  const formReadOnly = Boolean(editingId && editingSession && !canEditSession(editingSession.status))

  function currentActor(): StockTakingActor {
    return {
      name: sessionUser.name || form.countedBy || "Petugas",
      deviceId: loadLanDeviceId() ?? undefined,
    }
  }

  const claimHeldByOther = Boolean(
    editingSession &&
      canEditSession(editingSession.status) &&
      isStockTakingClaimHeldByOther(editingSession, currentActor()),
  )
  const claimWarning = claimHeldByOther
    ? tx(
        `This session is claimed by ${editingSession?.claimedBy || "another counter"}. Take over only if that device is idle.`,
        `Sesi ini diklaim oleh ${editingSession?.claimedBy || "petugas lain"}. Ambil alih hanya jika perangkat itu sudah tidak aktif.`,
      )
    : null

  function commitStore(
    next: StockTakingStore,
    success?: string,
    dirty?: { upsertIds?: string[]; deletedIds?: string[] },
  ) {
    setStore(next)
    if (!persistStockTakingStore(next, dirty)) {
      toast.error(tx("Could not save — storage may be full", "Gagal menyimpan — penyimpanan mungkin penuh"))
    } else if (success) toast.success(success)
  }

  function tryClaimSession(id: string, force = false): boolean {
    const result = claimStockTakingSession(store, id, currentActor(), { force })
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result, undefined, { upsertIds: [id] })
    return true
  }

  function sessionToForm(session: StockTakingSession): FormState {
    return {
      number: session.number,
      date: session.date,
      locationId: session.locationId,
      countedBy: session.countedBy,
      notes: session.notes ?? "",
      status: session.status,
      lines: session.lines.map((l) => ({
        key: l.id,
        id: l.id,
        itemId: l.itemId,
        sku: l.sku,
        name: l.name,
        unit: l.unit,
        imageUrl: l.imageUrl,
        systemQty: String(l.systemQty),
        countedQty: l.countedQty === null ? "" : String(l.countedQty),
        unitCost: l.unitCost ? formatNominalDisplay(l.unitCost) : "",
      })),
    }
  }

  function syncFormFromSession(session: StockTakingSession) {
    setForm(sessionToForm(session))
  }

  function resetForm() {
    setForm(emptyForm(nextStockTakingNumber(store.sessions)))
    setEditingId(null)
  }

  function onSheetOpenChange(open: boolean) {
    if (!open && editingId) {
      const actor = currentActor()
      const session = store.sessions.find((s) => s.id === editingId)
      if (session && canEditSession(session.status) && !isStockTakingClaimHeldByOther(session, actor)) {
        const released = releaseStockTakingClaim(store, editingId, actor)
        if (!("error" in released)) {
          commitStore(released, undefined, { upsertIds: [editingId] })
        }
      }
    }
    setSheetOpen(open)
    if (!open) resetForm()
  }

  function openCreate() {
    setEditingId(null)
    setForm(emptyForm(nextStockTakingNumber(store.sessions)))
    setSheetOpen(true)
  }

  function openEdit(session: StockTakingSession) {
    setEditingId(session.id)
    setForm(sessionToForm(session))
    setSheetOpen(true)
    if (canEditSession(session.status)) {
      // Soft-claim; conflict surfaces as banner + toast, counting still viewable.
      const result = claimStockTakingSession(store, session.id, currentActor())
      if ("error" in result) {
        toast.message(result.error)
      } else {
        setStore(result)
        void persistStockTakingStore(result, { upsertIds: [session.id] })
      }
    }
  }

  function buildMetaInput(lines: StockTakingSession["lines"] = editingSession?.lines ?? []) {
    return {
      number: form.number,
      date: form.date,
      locationId: form.locationId,
      countedBy: form.countedBy,
      notes: form.notes,
      lines: lines.map((l) => ({
        id: l.id,
        itemId: l.itemId,
        sku: l.sku,
        name: l.name,
        unit: l.unit,
        imageUrl: l.imageUrl,
        systemQty: l.systemQty,
        countedQty: l.countedQty,
        unitCost: l.unitCost,
      })),
    }
  }

  /** Buat sesi kosong + langsung counting (pola SO). */
  function onCreateAndStart(event: FormEvent) {
    event.preventDefault()
    if (editingId) return
    const result = createAndStartStockTakingSession(store, {
      number: form.number,
      date: form.date,
      locationId: form.locationId,
      countedBy: form.countedBy,
      notes: form.notes,
      lines: [],
    })
    if ("error" in result) { toast.error(result.error); return }
    const session = result.sessions[0]
    if (!session) { toast.error(tx("Could not create session", "Gagal membuat sesi")); return }
    const claimed = claimStockTakingSession(result, session.id, currentActor(), { force: true })
    const next = "error" in claimed ? result : claimed
    commitStore(
      next,
      tx("Counting started — scan or search items", "Penghitungan dimulai — scan atau cari item"),
      { upsertIds: [session.id] },
    )
    setEditingId(session.id)
    const live = next.sessions.find((s) => s.id === session.id) ?? session
    syncFormFromSession(live)
  }

  /** Simpan header sesi (lokasi, catatan, dll) tanpa menutup panel hitung. */
  function onSaveHeader(event: FormEvent) {
    event.preventDefault()
    if (!editingId || formReadOnly) return
    const lines = store.sessions.find((s) => s.id === editingId)?.lines ?? []
    const result = updateStockTakingSession(store, editingId, buildMetaInput(lines))
    if ("error" in result) { toast.error(result.error); return }
    commitStore(result, tx("Session details saved", "Detail sesi disimpan"), { upsertIds: [editingId] })
    const session = result.sessions.find((s) => s.id === editingId)
    if (session) syncFormFromSession(session)
  }

  function applyCountMutation(result: StockTakingStore | { error: string }) {
    if ("error" in result) { toast.error(result.error); return }
    commitStore(result, undefined, editingId ? { upsertIds: [editingId] } : undefined)
    if (!editingId) return
    const session = result.sessions.find((s) => s.id === editingId)
    if (session) syncFormFromSession(session)
  }

  function onCountItem(
    item: InventoryItem,
    quantity: number,
    opts?: { accumulate?: boolean },
  ) {
    if (!editingId || !editingSession) return
    if (claimHeldByOther) {
      toast.error(
        tx("Take over the claim before counting", "Ambil alih klaim sebelum menghitung"),
      )
      return
    }
    applyCountMutation(
      upsertStockTakingCount(store, editingId, {
        item,
        countedQty: quantity,
        accumulate: opts?.accumulate,
        actor: currentActor(),
        expectedUpdatedAt: editingSession.updatedAt,
      }),
    )
  }

  function onUpdateCountedLine(lineId: string, quantity: number) {
    if (!editingId || !editingSession) return
    if (claimHeldByOther) {
      toast.error(
        tx("Take over the claim before counting", "Ambil alih klaim sebelum menghitung"),
      )
      return
    }
    applyCountMutation(
      updateStockTakingLineCount(store, editingId, lineId, quantity, {
        actor: currentActor(),
        expectedUpdatedAt: editingSession.updatedAt,
      }),
    )
  }

  function onRemoveCountedLine(lineId: string) {
    if (!editingId || !editingSession) return
    if (claimHeldByOther) {
      toast.error(
        tx("Take over the claim before counting", "Ambil alih klaim sebelum menghitung"),
      )
      return
    }
    applyCountMutation(
      removeStockTakingLine(store, editingId, lineId, {
        actor: currentActor(),
        expectedUpdatedAt: editingSession.updatedAt,
      }),
    )
  }

  function applySimple(
    result: StockTakingStore | { error: string },
    success: string,
    dirty?: { upsertIds?: string[]; deletedIds?: string[] },
  ): boolean {
    if ("error" in result) { toast.error(result.error); return false }
    commitStore(result, success, dirty)
    return true
  }

  function onStart(id: string) {
    if (applySimple(startCountingSession(store, id), tx("Counting started", "Penghitungan dimulai"), { upsertIds: [id] })) {
      const session = loadStockTakingStore().sessions.find((s) => s.id === id)
      if (editingId === id && session) syncFormFromSession(session)
      else if (session) openEdit(session)
    }
  }

  function onCancel(id: string) {
    if (applySimple(cancelStockTakingSession(store, id), tx("Session cancelled", "Sesi dibatalkan"), { upsertIds: [id] })) {
      if (editingId === id) setForm((p) => ({ ...p, status: "cancelled" }))
    }
  }

  function onDelete(id: string) {
    if (applySimple(deleteStockTakingSession(store, id), tx("Session removed", "Sesi dihapus"), { deletedIds: [id] }) && editingId === id) onSheetOpenChange(false)
  }

  function onBulkDelete(ids: string[]) {
    let next = store
    let removed = 0
    for (const id of ids) {
      const result = deleteStockTakingSession(next, id)
      if ("error" in result) continue
      next = result; removed += 1
    }
    if (removed === 0) { toast.error(tx("No sessions could be deleted", "Tidak ada sesi yang bisa dihapus")); return }
    commitStore(
      next,
      tx(
        `${removed} sesi dihapus`,
        `${removed} sesi dihapus`,
      ),
      { deletedIds: ids },
    )
  }

  /** Post a counting session: adjust global inventory + book ledger adjustments. */
  function onComplete(id: string) {
    const freshInventory = loadInventory()
    const freshMovements = loadMovementStore()
    const result = completeStockTakingSession(store, id, freshInventory, freshMovements)
    if ("error" in result) { toast.error(result.error); return }
    const countedIds = (store.sessions.find((s) => s.id === id)?.lines ?? []).map((l) => l.itemId)
    if (!persistInventory(result.inventory, { dirtyIds: countedIds })) { toast.error(tx("Could not update inventory — storage may be full", "Gagal memperbarui persediaan — penyimpanan mungkin penuh")); return }
    persistMovementStore(result.movements)
    setStore(result.stockTaking)
    if (!persistStockTakingStore(result.stockTaking, { upsertIds: [id] })) {
      toast.error(tx("Session saved locally but storage may be full", "Sesi tersimpan lokal tetapi penyimpanan mungkin penuh"))
    }
    if (editingId === id) syncFormFromSession(result.session)
    // Audit: count differences move Persediaan in the GL at current cost (shrinkage → Selisih Persediaan).
    const valuation = loadValuationStore()
    const value = adjustmentValue(
      result.session.lines.map((l) => ({ itemId: l.itemId, sku: l.sku, quantity: lineVariance(l) })),
      (line) => unitCostFor(valuation, { id: line.itemId, sku: line.sku }),
    )
    const gl = postInventoryAdjustmentToGl({
      ref: `ST ${result.session.id}`,
      valueDelta: value,
      memo: `Stok opname ${result.session.number}`,
    })
    if (!gl.ok) toast.error(tx(`Stock adjusted, but the GL journal failed: ${gl.error}`, `Stok disesuaikan, tetapi jurnal GL gagal: ${gl.error}`))
    const totals = sessionTotals(result.session)
    toast.success(
      totals.varianceLines > 0
        ? tx(
            `Selesai — stok disesuaikan pada ${totals.varianceLines} baris selisih`,
            `Selesai — persediaan disesuaikan pada ${totals.varianceLines} baris selisih`,
          )
        : tx("Completed — counts matched system quantities", "Selesai — hitungan sesuai qty sistem"),
    )
  }

  const rowActions = useLatestHandlers({ onDelete, onStart, onCancel, onComplete })
  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<StockTakingSession>(),
        columnHelper.accessor("number", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Session #", "No. Sesi")} />,
          cell: ({ row }) => (
            <button type="button" className="text-left font-medium hover:underline" onClick={() => openEdit(row.original)}>
              {row.original.number}
            </button>
          ),
        }),
        columnHelper.accessor("date", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Date", "Tanggal")} />,
          cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{formatTanggal(row.original.date)}</span>,
        }),
        columnHelper.accessor("locationId", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Location", "Lokasi")} />,
          cell: ({ row }) => <span className="font-medium">{locationLabel(row.original.locationId)}</span>,
        }),
        columnHelper.accessor("status", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Status", "Status")} />,
          cell: ({ row }) => <StatusBadge status={row.original.status} />,
        }),
        columnHelper.display({
          id: "counted",
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Items Counted", "Item dihitung")} />,
          cell: ({ row }) => {
            const t = sessionTotals(row.original)
            return <span className="tabular-nums text-muted-foreground">{t.countedLines} / {t.totalLines} {tx("items", "item")}</span>
          },
        }),
        ...(canViewStock
          ? [
              columnHelper.display({
                id: "variance",
                header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Total Variance", "Total selisih")} />,
                cell: ({ row }) => {
                  const t = sessionTotals(row.original)
                  if (t.totalLines === 0) return <span className="text-muted-foreground">—</span>
                  return (
                    <div className="grid">
                      <span className="flex items-baseline gap-1">
                        <VarianceText value={t.netVariance} />
                        <span className="text-xs text-muted-foreground">{tx("units", "satuan")}{t.hasCost ? ` · ${signedMoney(t.netVarianceValue)}` : ""}</span>
                      </span>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {t.absVariance} {tx("abs", "mutlak")} · {t.varianceLines}{" "}
                        {t.varianceLines === 1 ? tx("variance line", "baris selisih") : tx("variance lines", "baris selisih")}
                      </span>
                    </div>
                  )
                },
              }),
            ]
          : []),
        columnHelper.accessor("countedBy", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Counted By", "Dihitung oleh")} />,
          cell: ({ row }) => <span className="text-muted-foreground">{row.original.countedBy}</span>,
        }),
        columnHelper.display({
          id: "actions",
          cell: ({ row }) => {
            const s = row.original
            return (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}>
                    <EllipsisVerticalIcon /><span className="sr-only">{tx("Open menu", "Buka menu")}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onClick={() => openEdit(s)}>{canEditSession(s.status) ? tx("Edit / count", "Edit / hitung") : tx("View details", "Lihat detail")}</DropdownMenuItem>
                  {canStartCounting(s.status) ? <DropdownMenuItem onClick={() => rowActions.onStart(s.id)}><PlayIcon className="size-3.5" />{tx("Start counting", "Mulai hitung")}</DropdownMenuItem> : null}
                  {s.status === "counting" ? <DropdownMenuItem onClick={() => openEdit(s)}><ScanSearchIcon className="size-3.5" />{tx("Continue counting", "Lanjut hitung")}</DropdownMenuItem> : null}
                  {canCompleteSession(s.status) ? <DropdownMenuItem onClick={() => rowActions.onComplete(s.id)}><CheckCircle2Icon className="size-3.5" />{tx("Complete & post adjustments", "Selesai & posting penyesuaian")}</DropdownMenuItem> : null}
                  {canCancelSession(s.status) ? <DropdownMenuItem onClick={() => rowActions.onCancel(s.id)}><XCircleIcon className="size-3.5" />{tx("Cancel", "Batalkan")}</DropdownMenuItem> : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" disabled={!canDeleteSession(s.status)} onClick={() => rowActions.onDelete(s.id)}>{tx("Delete", "Hapus")}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          },
        }),
      ]),
    [store, tx, rowActions, canViewStock],
  )

  const summaryCards = useMemo(() => {
    const cards = [
      {
        label: tx("Sessions This Month", "Sesi bulan ini"),
        value: summary.sessionsThisMonth as string | number,
        hint: tx("excluding cancelled", "tidak termasuk dibatalkan"),
        icon: ClipboardCheckIcon,
      },
      {
        label: tx("In Progress", "Sedang berjalan"),
        value: summary.inProgressCount,
        hint: tx("currently counting", "sedang dihitung"),
        icon: ScanSearchIcon,
      },
      {
        label: tx("Completed", "Selesai"),
        value: summary.completedCount,
        hint: tx("posted to inventory", "diposting ke persediaan"),
        icon: CheckCircle2Icon,
      },
    ]
    if (canViewStock) {
      cards.push({
        label: tx("Total Variance This Month", "Total selisih bulan ini"),
        value: `${fmtQty(summary.varianceUnitsThisMonth)} ${tx("units", "satuan")}`,
        hint:
          summary.varianceValueThisMonth > 0
            ? tx(
                `${formatMoney(summary.varianceValueThisMonth)} absolute variance value`,
                `${formatMoney(summary.varianceValueThisMonth)} nilai selisih mutlak`,
              )
            : tx("posted sessions only", "hanya sesi ter-posting"),
        icon: FileTextIcon,
      })
    }
    return cards
  }, [summary, tx, canViewStock])

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">{tx("Stock Taking", "Stok Opname")}</h2>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "Scan or search items, enter physical qty on the numpad, review variance, then post adjustments to Item Master.",
                  "Scan atau cari item, isi qty fisik di numpad, tinjau selisih, lalu posting penyesuaian ke Master Item.",
                )}
              </p>
            </div>
            <Button size="sm" onClick={openCreate}><PlusIcon />{tx("New Session", "Sesi Baru")}</Button>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @4xl/main:grid-cols-4">
            {summaryCards.map((card) => (
              <Card key={card.label}>
                <CardHeader className="pb-2">
                  <CardDescription className="flex items-center gap-1.5"><card.icon className="size-3.5" />{card.label}</CardDescription>
                  <CardTitle className="text-2xl tabular-nums">{card.value}</CardTitle>
                </CardHeader>
                <CardContent><p className="text-sm text-muted-foreground">{card.hint}</p></CardContent>
              </Card>
            ))}
          </div>

          <div className="flex flex-col gap-3">
            <div>
              <h3 className="text-base font-semibold tracking-tight">{tx("Sessions", "Daftar sesi")}</h3>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "New session → scan/search → numpad qty → complete to post counts to inventory and the movement ledger.",
                  "Sesi baru → scan/cari → qty di numpad → selesai untuk posting ke persediaan dan buku pergerakan.",
                )}
              </p>
            </div>
            <ResourceDataTable
              data={filtered}
              columns={columns}
              searchValue={query}
              onSearchChange={setQuery}
              searchPlaceholder={tx("Search ST, location, item, SKU…", "Cari ST, lokasi, item, SKU…")}
              batchEntityName={tx("session", "sesi")}
              onBatchDelete={onBulkDelete}
              addLabel={tx("New Session", "Sesi Baru")}
              onAddClick={openCreate}
              filterSlot={
                <div className="flex flex-wrap items-center gap-2">
                  <DataTableFacetedFilter
                    title={tx("Status", "Status")}
                    options={STOCK_TAKING_STATUSES.map((s) => ({
                      value: s.value,
                      label: statusLabelTx(s.value, tx),
                    }))}
                    value={statusFilters}
                    onValueChange={setStatusFilters}
                    facets={statusFacets}
                  />
                  {isFiltered ? <DataTableToolbarReset onReset={() => { setQuery(""); setStatusFilters([]) }} /> : null}
                </div>
              }
            />
          </div>

          <p className="text-xs text-muted-foreground">
            {tx(
              "Note: Item Master tracks one global quantity per item. Completing a session sets that quantity to the counted qty for every counted line, so POS availability stays in sync. Variance lines are booked as signed Adjustment entries in Movement & Transfers.",
              "Catatan: Master Item menyimpan satu qty global per item. Menyelesaikan sesi mengatur qty tersebut ke qty hitung untuk setiap baris yang dihitung, sehingga ketersediaan POS tetap selaras. Baris selisih dicatat sebagai entri Penyesuaian bertanda di Pergerakan & Transfer.",
            )}
          </p>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={sheetOpen}
        onOpenChange={onSheetOpenChange}
        contentClassName="sm:max-w-lg md:max-w-2xl"
        title={
          editingId
            ? formReadOnly
              ? tx("View Session", "Lihat Sesi")
              : tx("Count Session", "Hitung Sesi")
            : tx("New Session", "Sesi Baru")
        }
        description={
          formReadOnly
            ? tx("Completed and cancelled sessions are read-only.", "Sesi selesai dan dibatalkan hanya baca.")
            : editingId
              ? tx(
                  "Scan or search products, enter physical qty on the numpad, then complete to post adjustments.",
                  "Scan atau cari produk, isi qty fisik di numpad, lalu selesaikan untuk posting penyesuaian.",
                )
              : tx(
                  "Set location and counter, then start counting — add items by scan/search like the SO app.",
                  "Atur lokasi dan penghitung, lalu mulai hitung — tambah item lewat scan/cari seperti aplikasi SO.",
                )
        }
        footer={
          formReadOnly ? (
            <Button type="button" variant="outline" className="w-full" onClick={() => onSheetOpenChange(false)}>{tx("Close", "Tutup")}</Button>
          ) : editingId ? (
            <div className="flex w-full flex-col gap-2 sm:flex-row">
              <CreateSheetSubmit form="stock-taking-form" className="flex-1">
                {tx("Save Details", "Simpan Detail")}
              </CreateSheetSubmit>
              {editingSession && canCompleteSession(editingSession.status) ? (
                <Button
                  type="button"
                  className="flex-1 bg-emerald-600 text-white hover:bg-emerald-600/90"
                  onClick={() => onComplete(editingSession.id)}
                >
                  <CheckCircle2Icon />
                  {tx("Complete & Post", "Selesai & Posting")}
                </Button>
              ) : null}
            </div>
          ) : (
            <CreateSheetSubmit form="stock-taking-form">
              <PlayIcon />
              {tx("Create & Start Counting", "Buat & Mulai Hitung")}
            </CreateSheetSubmit>
          )
        }
      >
        <form
          id="stock-taking-form"
          className="grid gap-4"
          onSubmit={editingId ? onSaveHeader : onCreateAndStart}
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="st-number">{tx("Number", "Nomor")}</Label>
              <Input id="st-number" value={form.number} onChange={(e) => setForm((p) => ({ ...p, number: e.target.value }))} placeholder="ST-1004" disabled={formReadOnly} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="st-date">{tx("Date", "Tanggal")}</Label>
              <Input id="st-date" type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} disabled={formReadOnly} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label>{tx("Location", "Lokasi")}</Label>
              <StockLocationSelect testId="st-location" value={form.locationId} onChange={(v) => setForm((p) => ({ ...p, locationId: v }))} placeholder={tx("Location", "Lokasi")} disabled={formReadOnly} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="st-counted-by">{tx("Counted By", "Dihitung oleh")}</Label>
              <Input id="st-counted-by" value={form.countedBy} onChange={(e) => setForm((p) => ({ ...p, countedBy: e.target.value }))} placeholder={tx("Counter name", "Nama penghitung")} disabled={formReadOnly} />
            </div>
          </div>

          {editingId ? (
            <div className="grid gap-2">
              <Label>{tx("Status", "Status")}</Label>
              <div className="flex h-9 items-center gap-2">
                <StatusBadge status={form.status} />
                {editingSession?.postedAt ? <span className="text-xs text-muted-foreground">{tx("Posted", "Diposting")} {editingSession.postedAt.slice(0, 10)}</span> : null}
              </div>
            </div>
          ) : null}

          <div className="grid gap-2">
            <Label htmlFor="st-notes">{tx("Notes", "Catatan")}</Label>
            <Textarea id="st-notes" value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} placeholder={tx("Optional session notes", "Catatan sesi (opsional)")} rows={2} disabled={formReadOnly} />
          </div>

          {editingSession ? (
            <>
              <div className="border-t pt-3">
                <StockOpnameCountingPanel
                  session={editingSession}
                  readOnly={formReadOnly || claimHeldByOther}
                  claimWarning={claimWarning}
                  onTakeOverClaim={
                    claimHeldByOther && editingId
                      ? () => {
                          if (tryClaimSession(editingId, true)) {
                            toast.success(
                              tx("Claim taken over", "Klaim diambil alih"),
                            )
                          }
                        }
                      : undefined
                  }
                  onCount={onCountItem}
                  onUpdateLine={onUpdateCountedLine}
                  onRemoveLine={onRemoveCountedLine}
                />
              </div>

              {!formReadOnly ? (
                <div className="flex flex-wrap gap-2 border-t pt-3">
                  {canStartCounting(editingSession.status) ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => onStart(editingSession.id)}>
                      <PlayIcon />{tx("Start Counting", "Mulai Hitung")}
                    </Button>
                  ) : null}
                  {canCancelSession(editingSession.status) ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => onCancel(editingSession.id)}>
                      <XCircleIcon />{tx("Cancel", "Batalkan")}
                    </Button>
                  ) : null}
                  {canDeleteSession(editingSession.status) ? (
                    <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={() => onDelete(editingSession.id)}>
                      <Trash2Icon />{tx("Delete", "Hapus")}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : (
            <p className="flex items-start gap-1.5 rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
              <ClipboardCheckIcon className="mt-0.5 size-3.5 shrink-0" />
              {tx(
                "After starting, scan barcodes or search SKU/name, enter physical qty on the numpad, then complete to post adjustments.",
                "Setelah mulai, scan barcode atau cari SKU/nama, isi qty fisik di numpad, lalu selesaikan untuk posting penyesuaian.",
              )}
            </p>
          )}
        </form>
      </CreateSheet>
    </div>
  )
}
