"use client"

import { formatTanggal } from "@/lib/format-date"
import { useEffect, useMemo, useState, type FormEvent } from "react"
import { createPortal } from "react-dom"
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type DropAnimation,
  defaultDropAnimationSideEffects,
} from "@dnd-kit/core"
import { CSS } from "@dnd-kit/utilities"
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  EllipsisVerticalIcon,
  GripVerticalIcon,
  PlusIcon,
  StarIcon,
  TrophyIcon,
  UsersIcon,
  WalletIcon,
  XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import { CreateSheet, CreateSheetSubmit } from "@/components/create-sheet"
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
import { WindowedList } from "@/components/windowed-list"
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
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { Textarea } from "@starter/ui/textarea"
import { formatMoney } from "@/lib/currency-settings"
import { useTx } from "@/lib/i18n"
import {
  createLead,
  deleteLead,
  isOpenLead,
  LEAD_OWNERS,
  LEAD_SOURCES,
  LEAD_STAGES,
  LEAD_STORAGE_KEY,
  LEAD_TEMPERATURES,
  leadSourceLabel,
  leadStageLabel,
  leadTemperatureLabel,
  loadLeadStore,
  nextLeadStage,
  persistLeadStore,
  setLeadStage,
  sortLeadsNewestFirst,
  stageProbability,
  summarizeLeads,
  updateLead,
  weightedLeadValue,
  type Lead,
  type LeadSource,
  type LeadStage,
  type LeadStore,
  type LeadTemperature,
} from "@/lib/lead-store"
import { pageSlice, type TablePaginationState } from "@/lib/table-page"
import { cn } from "@/lib/utils"
import { businessDate } from "@/lib/business-day"

/** Cap kartu terlihat per kolom kanban (sisanya di-window). */
const PIPELINE_COLUMN_MAX_HEIGHT = "max-h-[28rem]"

const columnHelper = createResourceColumnHelper<Lead>()

type LeadFormState = {
  name: string
  company: string
  contactPerson: string
  email: string
  phone: string
  source: LeadSource
  stage: LeadStage
  temperature: LeadTemperature
  estimatedValue: string
  expectedClose: string
  owner: string
  notes: string
  lostReason: string
}

function todayStr(): string {
  return businessDate(new Date())
}

function emptyLeadForm(): LeadFormState {
  return {
    name: "",
    company: "",
    contactPerson: "",
    email: "",
    phone: "",
    source: "website",
    stage: "new",
    temperature: "warm",
    estimatedValue: "",
    expectedClose: todayStr(),
    owner: LEAD_OWNERS[0],
    notes: "",
    lostReason: "",
  }
}

function formFromLead(lead: Lead, stageOverride?: LeadStage): LeadFormState {
  return {
    name: lead.name,
    company: lead.company,
    contactPerson: lead.contactPerson,
    email: lead.email,
    phone: lead.phone,
    source: lead.source,
    stage: stageOverride ?? lead.stage,
    temperature: lead.temperature,
    estimatedValue: lead.estimatedValue ? String(lead.estimatedValue) : "",
    expectedClose: lead.expectedClose,
    owner: lead.owner,
    notes: lead.notes ?? "",
    lostReason: lead.lostReason ?? "",
  }
}

function StageBadge({ stage }: { stage: LeadStage }) {
  const className =
    stage === "won"
      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
      : stage === "lost"
        ? "border-destructive/30 bg-destructive/10 text-destructive"
        : stage === "negotiation" || stage === "proposal"
          ? "border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-400"
          : stage === "qualified"
            ? "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-400"
            : "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400"
  return (
    <Badge variant="outline" className={cn("px-1.5", className)}>
      {leadStageLabel(stage)}
      <span className="tabular-nums opacity-70">{stageProbability(stage)}%</span>
    </Badge>
  )
}

function TemperatureBadge({ temperature }: { temperature: LeadTemperature }) {
  const dot =
    temperature === "hot"
      ? "bg-red-500"
      : temperature === "warm"
        ? "bg-amber-500"
        : "bg-sky-500"
  const className =
    temperature === "hot"
      ? "border-red-500/25 bg-red-500/10 text-red-700 dark:text-red-400"
      : temperature === "warm"
        ? "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400"
        : "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-400"
  return (
    <Badge variant="outline" className={cn("gap-1 px-1.5", className)}>
      <span className={cn("size-1.5 rounded-full", dot)} aria-hidden />
      {leadTemperatureLabel(temperature)}
    </Badge>
  )
}

function LeadCardBody({ lead }: { lead: Lead }) {
  const overdue = isOpenLead(lead) && lead.expectedClose < todayStr()
  return (
    <>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{lead.name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {lead.company || "—"}
        </span>
      </div>
      {lead.contactPerson ? (
        <p className="truncate text-xs text-muted-foreground">
          {lead.contactPerson}
          {lead.phone ? ` · ${lead.phone}` : ""}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <TemperatureBadge temperature={lead.temperature} />
        <Badge variant="secondary" className="px-1.5 text-[10px]">
          {leadSourceLabel(lead.source)}
        </Badge>
      </div>
      <div className="flex items-end justify-between gap-2">
        <span className="text-sm font-semibold tabular-nums">
          {formatMoney(lead.estimatedValue)}
        </span>
        <span
          className={cn(
            "text-xs tabular-nums text-muted-foreground",
            overdue && "font-medium text-destructive",
          )}
        >
          {overdue ? "Lewat tempo ·" : "Tutup"}
          {lead.expectedClose}
        </span>
      </div>
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">{lead.owner || "Belum ditugaskan"}</span>
        <span className="shrink-0 tabular-nums">
          Tertimbang {formatMoney(weightedLeadValue(lead))}
        </span>
      </div>
      {lead.stage === "lost" && lead.lostReason ? (
        <p className="line-clamp-2 text-xs text-destructive/80">
          {lead.lostReason}
        </p>
      ) : null}
    </>
  )
}

function DraggableLeadCard({
  lead,
  onOpen,
  menu,
}: {
  lead: Lead
  onOpen: (lead: Lead) => void
  menu: React.ReactNode
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({ id: lead.id })
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform) }}
      className={cn(
        "flex flex-col gap-2 rounded-lg border bg-card p-3 shadow-xs",
        isDragging && "opacity-40",
      )}
      onClick={() => onOpen(lead)}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === "Enter") onOpen(lead)
      }}
    >
      <div className="flex items-start gap-1">
        <button
          type="button"
          aria-label={`Seret ${lead.name}`}
          title="Seret ke tahap lain"
          className="mt-0.5 shrink-0 cursor-grab touch-none text-muted-foreground hover:text-foreground active:cursor-grabbing"
          onClick={(event) => event.stopPropagation()}
          {...attributes}
          {...listeners}
        >
          <GripVerticalIcon className="size-4" />
        </button>
        <div className="min-w-0 flex-1">
          <LeadCardBody lead={lead} />
        </div>
        <div onClick={(event) => event.stopPropagation()}>{menu}</div>
      </div>
    </div>
  )
}

function PipelineColumn({
  stage,
  leads,
  onOpen,
  renderMenu,
}: {
  stage: (typeof LEAD_STAGES)[number]
  leads: Lead[]
  onOpen: (lead: Lead) => void
  renderMenu: (lead: Lead) => React.ReactNode
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.value })
  const total = leads.reduce((sum, lead) => sum + lead.estimatedValue, 0)
  const terminal = stage.value === "won" || stage.value === "lost"
  return (
    <div
      className={cn(
        "flex shrink-0 flex-col rounded-xl bg-muted/40 ring-1 ring-foreground/5",
        terminal ? "w-[min(78vw,15rem)]" : "w-[min(85vw,17rem)]",
        isOver && "bg-muted/70 ring-primary/30",
      )}
    >
      <div className="flex items-center gap-2 px-3 py-3">
        <h3
          className={cn(
            "text-sm font-medium",
            stage.value === "won" &&
              "text-emerald-700 dark:text-emerald-400",
            stage.value === "lost" && "text-destructive",
          )}
        >
          {stage.label}
        </h3>
        <span className="text-xs tabular-nums text-muted-foreground">
          {stage.probability}%
        </span>
        <Badge
          variant="secondary"
          className="ms-auto rounded-sm px-1.5 py-0 font-normal tabular-nums"
        >
          {leads.length}
        </Badge>
      </div>
      <p className="-mt-1 px-3 pb-2 text-xs tabular-nums text-muted-foreground">
        {formatMoney(total)}
        {stage.value !== "won" && stage.value !== "lost"
          ? `· tertimbang ${formatMoney(leads.reduce((s, l) => s + weightedLeadValue(l), 0))}`
          : ""}
      </p>
      <div
        ref={setNodeRef}
        className="flex min-h-28 flex-1 flex-col gap-2 px-2 pb-3"
      >
        {leads.length === 0 ? (
          <p className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
            Belum ada prospek — seret kartu ke sini
          </p>
        ) : (
          <WindowedList
            items={leads}
            estimateRowHeight={96}
            overscan={4}
            maxHeightClassName={PIPELINE_COLUMN_MAX_HEIGHT}
            getKey={(lead) => lead.id}
            renderRow={(lead) => (
              <div className="pb-2">
                <DraggableLeadCard
                  lead={lead}
                  onOpen={onOpen}
                  menu={renderMenu(lead)}
                />
              </div>
            )}
          />
        )}
      </div>
    </div>
  )
}

export function LeadsPipelinePage() {
  const tx = useTx()
  const [store, setStore] = useState<LeadStore>({ leads: [] })
  const [activeTab, setActiveTab] = useState("pipeline")
  const [query, setQuery] = useState("")
  const [stageFilters, setStageFilters] = useState<string[]>([])
  const [sourceFilters, setSourceFilters] = useState<string[]>([])
  const [temperatureFilters, setTemperatureFilters] = useState<string[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<LeadFormState>(() => emptyLeadForm())
  const [activeDragId, setActiveDragId] = useState<string | null>(null)
  const [pagination, setPagination] = useState<TablePaginationState>({
    pageIndex: 0,
    pageSize: 25,
  })

  useEffect(() => {
    setStore(loadLeadStore())
  }, [])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === LEAD_STORAGE_KEY || event.key === null) {
        setStore(loadLeadStore())
      }
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 150, tolerance: 8 },
    }),
    useSensor(KeyboardSensor),
  )

  const dropAnimation: DropAnimation = {
    duration: 220,
    easing: "cubic-bezier(0.18, 0.67, 0.6, 1.22)",
    sideEffects: defaultDropAnimationSideEffects({
      styles: { active: { opacity: "0.4" } },
    }),
  }

  const summary = useMemo(() => summarizeLeads(store.leads), [store.leads])
  const sorted = useMemo(
    () => sortLeadsNewestFirst(store.leads),
    [store.leads],
  )

  const byStage = useMemo(() => {
    const map = new Map<LeadStage, Lead[]>()
    for (const stage of LEAD_STAGES) map.set(stage.value, [])
    for (const lead of sorted) map.get(lead.stage)?.push(lead)
    return map
  }, [sorted])

  const activeDragLead = activeDragId
    ? store.leads.find((item) => item.id === activeDragId) ?? null
    : null

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter((item) =>
      [
        item.name,
        item.company,
        item.contactPerson,
        item.email,
        item.phone,
        item.owner,
        leadSourceLabel(item.source),
        leadStageLabel(item.stage),
        leadTemperatureLabel(item.temperature),
        item.notes ?? "",
        item.lostReason ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(q),
    )
  }, [sorted, query])

  const stageFacets = useMemo(
    () => computeFacetCounts(queryFiltered, (item) => item.stage),
    [queryFiltered],
  )
  const sourceFacets = useMemo(
    () => computeFacetCounts(queryFiltered, (item) => item.source),
    [queryFiltered],
  )
  const temperatureFacets = useMemo(
    () => computeFacetCounts(queryFiltered, (item) => item.temperature),
    [queryFiltered],
  )

  const filtered = useMemo(
    () =>
      queryFiltered.filter((item) => {
        if (stageFilters.length > 0 && !stageFilters.includes(item.stage))
          return false
        if (sourceFilters.length > 0 && !sourceFilters.includes(item.source))
          return false
        if (
          temperatureFilters.length > 0 &&
          !temperatureFilters.includes(item.temperature)
        )
          return false
        return true
      }),
    [queryFiltered, stageFilters, sourceFilters, temperatureFilters],
  )

  const pagedLeads = useMemo(
    () => pageSlice(filtered, pagination),
    [filtered, pagination],
  )

  useEffect(() => {
    setPagination((p) => (p.pageIndex === 0 ? p : { ...p, pageIndex: 0 }))
  }, [query, stageFilters, sourceFilters, temperatureFilters])

  const isFiltered =
    query.trim().length > 0 ||
    stageFilters.length > 0 ||
    sourceFilters.length > 0 ||
    temperatureFilters.length > 0

  const editingLead = editingId
    ? store.leads.find((item) => item.id === editingId) ?? null
    : null

  function commitStore(next: LeadStore) {
    setStore(next)
    persistLeadStore(next)
  }

  function resetForm() {
    setForm(emptyLeadForm())
    setEditingId(null)
  }

  function onSheetOpenChange(open: boolean) {
    setSheetOpen(open)
    if (!open) resetForm()
  }

  function openCreate() {
    setEditingId(null)
    setForm(emptyLeadForm())
    setSheetOpen(true)
  }

  function openEdit(lead: Lead, stageOverride?: LeadStage) {
    setEditingId(lead.id)
    setForm(formFromLead(lead, stageOverride))
    setSheetOpen(true)
  }

  function onSave(event: FormEvent) {
    event.preventDefault()
    const input = {
      name: form.name,
      company: form.company,
      contactPerson: form.contactPerson,
      email: form.email,
      phone: form.phone,
      source: form.source,
      stage: form.stage,
      temperature: form.temperature,
      estimatedValue: Number(form.estimatedValue) || 0,
      expectedClose: form.expectedClose,
      owner: form.owner,
      notes: form.notes,
      lostReason: form.lostReason,
    }
    if (editingId) {
      const result = updateLead(store, editingId, input)
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      toast.success("Lead updated")
    } else {
      const created = createLead(input)
      if ("error" in created) {
        toast.error(created.error)
        return
      }
      commitStore({ leads: [created, ...store.leads] })
      toast.success("Prospek dibuat")
    }
    setSheetOpen(false)
    resetForm()
  }

  function onDelete(id: string) {
    const result = deleteLead(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success("Prospek dihapus")
  }

  function onBulkDelete(ids: string[]) {
    let next = store
    let removed = 0
    for (const id of ids) {
      const result = deleteLead(next, id)
      if ("error" in result) continue
      next = result
      removed += 1
    }
    commitStore(next)
    if (removed === 0) {
      toast.error("Tidak ada prospek yang bisa dihapus")
      return
    }
    toast.success(`${removed} prospek dihapus`)
  }

  /** Move a lead to a stage. Lost goes through the sheet so a reason is captured. */
  function onMoveStage(lead: Lead, stage: LeadStage) {
    if (stage === lead.stage) return
    if (stage === "lost") {
      openEdit(lead, "lost")
      toast.message("Isi alasan kalah, lalu simpan untuk menandai prospek ini kalah")
      return
    }
    const result = setLeadStage(store, lead.id, stage)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    if (editingId === lead.id) {
      setForm((prev) => ({ ...prev, stage, lostReason: "" }))
    }
    toast.success(
      stage === "won"
        ? `“${lead.name}” ditandai menang`
        : `Dipindah ke ${leadStageLabel(stage)}`,
    )
  }

  function onDragStart(event: DragStartEvent) {
    setActiveDragId(String(event.active.id))
  }

  function onDragEnd(event: DragEndEvent) {
    setActiveDragId(null)
    const { active, over } = event
    if (!over) return
    const lead = store.leads.find((item) => item.id === String(active.id))
    if (!lead) return
    const overId = String(over.id)
    const targetStage = LEAD_STAGES.some((s) => s.value === overId)
      ? (overId as LeadStage)
      : store.leads.find((item) => item.id === overId)?.stage
    if (!targetStage || targetStage === lead.stage) return
    onMoveStage(lead, targetStage)
  }

  function renderLeadMenu(lead: Lead) {
    const next = nextLeadStage(lead.stage)
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 text-muted-foreground data-[state=open]:bg-muted"
            onClick={(event) => event.stopPropagation()}
          >
            <EllipsisVerticalIcon />
            <span className="sr-only">Buka menu</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onClick={() => openEdit(lead)}>
            Ubah / Lihat detail
          </DropdownMenuItem>
          {next ? (
            <DropdownMenuItem onClick={() => onMoveStage(lead, next)}>
              <ArrowRightIcon className="size-3.5" />
              Pindah ke {leadStageLabel(next)}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Pindah tahap</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {LEAD_STAGES.map((stage) => (
                <DropdownMenuItem
                  key={stage.value}
                  disabled={stage.value === lead.stage}
                  onClick={() => onMoveStage(lead, stage.value)}
                >
                  {stage.label}
                  <span className="ms-auto text-xs tabular-nums text-muted-foreground">
                    {stage.probability}%
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          {lead.stage !== "won" ? (
            <DropdownMenuItem onClick={() => onMoveStage(lead, "won")}>
              <CheckCircle2Icon className="size-3.5" />
              Tandai Menang
            </DropdownMenuItem>
          ) : null}
          {lead.stage !== "lost" ? (
            <DropdownMenuItem onClick={() => onMoveStage(lead, "lost")}>
              <XCircleIcon className="size-3.5" />
              Tandai Kalah
            </DropdownMenuItem>
          ) : null}
          {lead.stage === "won" || lead.stage === "lost" ? (
            <DropdownMenuItem onClick={() => onMoveStage(lead, "new")}>
              <ArrowRightIcon className="size-3.5" />
              Buka lagi sebagai Baru
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={() => onDelete(lead.id)}
          >
            Hapus
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<Lead>(),
        columnHelper.accessor("name", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Prospek" />
          ),
          cell: ({ row }) => (
            <div className="flex min-w-44 flex-col gap-0.5">
              <button
                type="button"
                className="text-left font-medium hover:underline"
                onClick={() => openEdit(row.original)}
              >
                {row.original.name}
              </button>
              <span className="text-xs text-muted-foreground">
                {row.original.company || "—"}
              </span>
            </div>
          ),
        }),
        columnHelper.display({
          id: "contact",
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Kontak" />
          ),
          cell: ({ row }) => {
            const { contactPerson, email, phone } = row.original
            const primary = contactPerson || email || phone
            if (!primary)
              return <span className="text-muted-foreground">—</span>
            return (
              <div className="flex min-w-40 flex-col gap-0.5">
                <span className="font-medium">{primary}</span>
                {email && email !== primary ? (
                  <span className="text-xs text-muted-foreground">{email}</span>
                ) : null}
                {phone && phone !== primary ? (
                  <span className="text-xs text-muted-foreground">{phone}</span>
                ) : null}
              </div>
            )
          },
        }),
        columnHelper.accessor("source", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Sumber" />
          ),
          cell: ({ row }) => (
            <span className="text-muted-foreground">
              {leadSourceLabel(row.original.source)}
            </span>
          ),
        }),
        columnHelper.accessor("stage", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Tahap" />
          ),
          cell: ({ row }) => <StageBadge stage={row.original.stage} />,
        }),
        columnHelper.accessor("temperature", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Suhu" />
          ),
          cell: ({ row }) => (
            <TemperatureBadge temperature={row.original.temperature} />
          ),
        }),
        columnHelper.accessor("estimatedValue", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Est. Value" />
          ),
          cell: ({ row }) => (
            <div className="flex flex-col gap-0.5">
              <span className="font-medium tabular-nums">
                {formatMoney(row.original.estimatedValue)}
              </span>
              <span className="text-xs tabular-nums text-muted-foreground">
                Tertimbang {formatMoney(weightedLeadValue(row.original))}
              </span>
            </div>
          ),
        }),
        columnHelper.accessor("expectedClose", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Perkiraan Closing" />
          ),
          cell: ({ row }) => {
            const overdue =
              isOpenLead(row.original) &&
              row.original.expectedClose < todayStr()
            return (
              <span
                className={cn(
                  "tabular-nums text-muted-foreground",
                  overdue && "font-medium text-destructive",
                )}
              >
                {row.original.expectedClose}
                {overdue ? "· lewat tempo" : ""}
              </span>
            )
          },
        }),
        columnHelper.accessor("owner", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Pemilik" />
          ),
          cell: ({ row }) => (
            <span className="text-muted-foreground">
              {row.original.owner || "—"}
            </span>
          ),
        }),
        columnHelper.accessor("createdAt", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Dibuat" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {formatTanggal(row.original.createdAt)}
            </span>
          ),
        }),
        columnHelper.display({
          id: "actions",
          cell: ({ row }) => renderLeadMenu(row.original),
        }),
      ]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store],
  )

  const filterSlot = (
    <div className="flex flex-wrap items-center gap-2">
      <DataTableFacetedFilter
        title="Tahap"
        options={LEAD_STAGES}
        value={stageFilters}
        onValueChange={setStageFilters}
        facets={stageFacets}
      />
      <DataTableFacetedFilter
        title="Sumber"
        options={LEAD_SOURCES}
        value={sourceFilters}
        onValueChange={setSourceFilters}
        facets={sourceFacets}
      />
      <DataTableFacetedFilter
        title="Suhu"
        options={LEAD_TEMPERATURES}
        value={temperatureFilters}
        onValueChange={setTemperatureFilters}
        facets={temperatureFacets}
      />
      {isFiltered ? (
        <DataTableToolbarReset
          onReset={() => {
            setQuery("")
            setStageFilters([])
            setSourceFilters([])
            setTemperatureFilters([])
          }}
        />
      ) : null}
    </div>
  )

  const summaryCards = [
    {
      label: "Total Prospek",
      value: String(summary.totalCount),
      hint: `${summary.openCount} terbuka di pipeline`,
      icon: UsersIcon,
    },
    {
      label: "Nilai Pipeline Terbuka",
      value: formatMoney(summary.openPipelineValue),
      hint: "tidak termasuk yang menang & kalah",
      icon: WalletIcon,
    },
    {
      label: "Nilai Tertimbang",
      value: formatMoney(summary.weightedValue),
      hint: "nilai × peluang tahap",
      icon: StarIcon,
    },
    {
      label: "Menang Bulan Ini",
      value: String(summary.wonThisMonthCount),
      hint: `${formatMoney(summary.wonThisMonthValue)} menang · ${summary.conversionRate.toFixed(0)}% dari prospek selesai dimenangkan`,
      icon: TrophyIcon,
    },
    {
      label: "Prospek Panas",
      value: String(summary.hotCount),
      hint: "prospek terbuka bertanda panas",
      icon: CheckCircle2Icon,
    },
  ]

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                {tx("Lead & Pipeline", "Prospek & Pipeline")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {tx("CRM leads and deal stages — drag cards between stages, offline in localStorage.", "Prospek CRM dan tahapan penjualan — seret kartu antar tahapan, offline di penyimpanan lokal.")}
              </p>
            </div>
            <Button size="sm" onClick={openCreate}>
              <PlusIcon />
              Prospek baru
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @3xl/main:grid-cols-3 @5xl/main:grid-cols-5">
            {summaryCards.map((card) => (
              <Card key={card.label}>
                <CardHeader className="pb-2">
                  <CardDescription className="flex items-center gap-1.5">
                    <card.icon className="size-3.5" />
                    {card.label}
                  </CardDescription>
                  <CardTitle className="text-2xl tabular-nums">
                    {card.value}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground">{card.hint}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            className="min-w-0 gap-4"
          >
            <TabsList variant="line" className="w-full justify-start">
              <TabsTrigger value="pipeline">
                Pipeline
                <Badge
                  variant="secondary"
                  className="ms-1 h-5 px-1.5 text-[10px]"
                >
                  {summary.openCount}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="leads">
                Prospek
                <Badge
                  variant="secondary"
                  className="ms-1 h-5 px-1.5 text-[10px]"
                >
                  {filtered.length}
                </Badge>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="pipeline" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div>
                  <h3 className="text-base font-semibold tracking-tight">
                    Papan Pipeline
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    Seret kartu lewat pegangannya ke kolom lain — atau pakai menu kartu — untuk mengubah tahap. Menang dan Kalah adalah tahap akhir; memindahkan ke Kalah akan meminta alasan.
                  </p>
                </div>
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCorners}
                  onDragStart={onDragStart}
                  onDragEnd={onDragEnd}
                  onDragCancel={() => setActiveDragId(null)}
                >
                  <div className="-mx-1 flex min-h-[22rem] min-w-0 gap-3 overflow-x-auto overscroll-x-contain px-1 pb-2">
                    {LEAD_STAGES.map((stage) => (
                      <PipelineColumn
                        key={stage.value}
                        stage={stage}
                        leads={byStage.get(stage.value) ?? []}
                        onOpen={(lead) => openEdit(lead)}
                        renderMenu={renderLeadMenu}
                      />
                    ))}
                  </div>
                  {typeof document !== "undefined"
                    ? createPortal(
                        <DragOverlay dropAnimation={dropAnimation}>
                          {activeDragLead ? (
                            <div className="flex w-60 flex-col gap-2 rounded-lg border bg-card p-3 shadow-lg">
                              <LeadCardBody lead={activeDragLead} />
                            </div>
                          ) : null}
                        </DragOverlay>,
                        document.body,
                      )
                    : null}
                </DndContext>
                <p className="text-xs text-muted-foreground">
                  Peluang per tahap: Baru 10% · Dihubungi 25% · Terkualifikasi 50% · Proposal 70% · Negosiasi 85% · Menang 100% · Kalah 0% — dipakai untuk nilai pipeline tertimbang.
                </p>
              </div>
            </TabsContent>

            <TabsContent value="leads" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div>
                  <h3 className="text-base font-semibold tracking-tight">
                    Prospek
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    Semua prospek di semua tahap. Buka prospek untuk mengubah detail, memindah tahap, atau menandai menang / kalah.
                  </p>
                </div>
                <ResourceDataTable
                  data={pagedLeads}
                  columns={columns}
                  searchValue={query}
                  onSearchChange={setQuery}
                  searchPlaceholder="Cari prospek, perusahaan, kontak, pemilik…"
                  batchEntityName="prospek"
                  onBatchDelete={onBulkDelete}
                  addLabel="Prospek baru"
                  onAddClick={openCreate}
                  filterSlot={filterSlot}
                  manualPagination
                  rowCount={filtered.length}
                  pagination={pagination}
                  onPaginationChange={setPagination}
                />
              </div>
            </TabsContent>
          </Tabs>

          <p className="text-xs text-muted-foreground">
            Konversi ke Pelanggan dilakukan di Manajemen Pelanggan — untuk saat ini tutup prospek dengan Tandai Menang.
          </p>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={sheetOpen}
        onOpenChange={onSheetOpenChange}
        title={editingId ? "Ubah prospek" : "Prospek baru"}
        description="Detail prospek — tahap, nilai, dan penanggung jawab di pipeline."
        footer={
          <CreateSheetSubmit form="lead-form">
            <PlusIcon />
            {editingId ? "Simpan perubahan" : "Buat prospek"}
          </CreateSheetSubmit>
        }
      >
        <form id="lead-form" className="grid gap-4" onSubmit={onSave}>
          <div className="grid gap-2">
            <Label htmlFor="lead-name">Nama Prospek</Label>
            <Input
              id="lead-name"
              value={form.name}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder="e.g. POS rollout for 3 cafés"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="lead-company">Perusahaan</Label>
              <Input
                id="lead-company"
                value={form.company}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, company: e.target.value }))
                }
                placeholder="Nama perusahaan"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="lead-contact">Narahubung</Label>
              <Input
                id="lead-contact"
                value={form.contactPerson}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    contactPerson: e.target.value,
                  }))
                }
                placeholder="Kontak utama"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="lead-email">Email</Label>
              <Input
                id="lead-email"
                type="email"
                value={form.email}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, email: e.target.value }))
                }
                placeholder="nama@perusahaan.co.id"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="lead-phone">Telepon</Label>
              <Input
                id="lead-phone"
                value={form.phone}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, phone: e.target.value }))
                }
                placeholder="+62 …"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label>Sumber</Label>
              <Select
                value={form.source}
                onValueChange={(value) =>
                  setForm((prev) => ({ ...prev, source: value as LeadSource }))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Sumber" />
                </SelectTrigger>
                <SelectContent>
                  {LEAD_SOURCES.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Suhu</Label>
              <Select
                value={form.temperature}
                onValueChange={(value) =>
                  setForm((prev) => ({
                    ...prev,
                    temperature: value as LeadTemperature,
                  }))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Suhu" />
                </SelectTrigger>
                <SelectContent>
                  {LEAD_TEMPERATURES.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label>Tahap</Label>
              <Select
                value={form.stage}
                onValueChange={(value) =>
                  setForm((prev) => ({ ...prev, stage: value as LeadStage }))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Tahap" />
                </SelectTrigger>
                <SelectContent>
                  {LEAD_STAGES.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label} · {option.probability}%
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {stageProbability(form.stage)}% peluang · tertimbang{" "}
                {formatMoney(
                  ((Number(form.estimatedValue) || 0) *
                    stageProbability(form.stage)) /
                    100,
                )}
              </p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="lead-value">Estimated Value</Label>
              <Input
                id="lead-value"
                type="number"
                min={0}
                step="any"
                inputMode="decimal"
                value={form.estimatedValue}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    estimatedValue: e.target.value,
                  }))
                }
                placeholder="0"
              />
            </div>
          </div>

          {form.stage === "lost" ? (
            <div className="grid gap-2">
              <Label htmlFor="lead-lost-reason">Alasan Kalah</Label>
              <Textarea
                id="lead-lost-reason"
                value={form.lostReason}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, lostReason: e.target.value }))
                }
                placeholder="Wajib — mengapa prospek ini kalah?"
                rows={2}
              />
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="lead-close">Perkiraan Closing</Label>
              <Input
                id="lead-close"
                type="date"
                value={form.expectedClose}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    expectedClose: e.target.value,
                  }))
                }
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="lead-owner">Pemilik</Label>
              <Input
                id="lead-owner"
                list="lead-owner-options"
                value={form.owner}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, owner: e.target.value }))
                }
                placeholder="Penanggung jawab"
              />
              <datalist id="lead-owner-options">
                {LEAD_OWNERS.map((owner) => (
                  <option key={owner} value={owner} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="lead-notes">Catatan</Label>
            <Textarea
              id="lead-notes"
              value={form.notes}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, notes: e.target.value }))
              }
              placeholder="Catatan internal (opsional)"
              rows={2}
            />
          </div>

          {editingId && editingLead ? (
            <div className="grid gap-3 rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">
                Dibuat {editingLead.createdAt} · Diperbarui{" "}
                {editingLead.updatedAt.slice(0, 10)}
                {editingLead.closedAt
                  ? `· Ditutup ${editingLead.closedAt}`
                  : ""}
              </p>
              <div className="flex flex-wrap gap-2">
                {nextLeadStage(form.stage) ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      onMoveStage(
                        editingLead,
                        nextLeadStage(form.stage) as LeadStage,
                      )
                    }
                  >
                    <ArrowRightIcon />
                    Pindah ke{" "}
                    {leadStageLabel(nextLeadStage(form.stage) as LeadStage)}
                  </Button>
                ) : null}
                {form.stage !== "won" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onMoveStage(editingLead, "won")}
                  >
                    <CheckCircle2Icon />
                    Tandai Menang
                  </Button>
                ) : null}
                {form.stage !== "lost" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setForm((prev) => ({ ...prev, stage: "lost" }))
                    }
                  >
                    <XCircleIcon />
                    Tandai Kalah
                  </Button>
                ) : null}
                {form.stage === "won" || form.stage === "lost" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onMoveStage(editingLead, "new")}
                  >
                    Buka lagi sebagai Baru
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </form>
      </CreateSheet>
    </div>
  )
}
