"use client"

import * as React from "react"
import { PencilIcon, PlusIcon, SearchIcon, TicketPercentIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { InventoryProductPicker } from "@/components/inventory-product-picker"
import { ShellMainContent } from "@/components/shell-main-content"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@starter/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import { Input } from "@starter/ui/input"
import {
  AmountInput,
  formatNominalDisplay,
  parseNominalInput,
} from "@/components/amount-input"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { Switch } from "@starter/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@starter/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { recordAudit } from "@/lib/audit-store"
import { useTx } from "@/lib/i18n"
import { loadPosSales } from "@/lib/pos-sales-store"
import {
  createVoucherProgram,
  loadVoucherPrograms,
  persistVoucherPrograms,
  updateVoucherProgram,
  type VoucherProgram,
  type VoucherProgramInput,
} from "@/lib/voucher-store"
import { formatMoney, loadCurrencySettings } from "@/lib/currency-settings"
import {
  INVENTORY_CATEGORIES,
  loadInventoryLabelsByIds,
} from "@/lib/inventory-store"
import {
  createPromo,
  loadPromos,
  persistPromos,
  promoKindLabel,
  promoScheduleLabel,
  promoStatus,
  PROMO_DAY_LABELS,
  PROMO_STATUS_LABELS,
  updatePromo,
  type Promo,
  type PromoInput,
  type PromoKind,
  type PromoScope,
} from "@/lib/promo-store"

type PromoFormState = {
  name: string
  code: string
  kind: PromoKind
  value: string
  scope: PromoScope
  scopeValue: string
  minSubtotal: string
  maxDiscount: string
  startsAt: string
  endsAt: string
  usageLimit: string
  memberOnly: boolean
  active: boolean
  buyQty: string
  getQty: string
  groupQty: string
  groupPrice: string
  bundleItemIds: string[]
  minQty: string
  maxQtyPerTransaction: string
  excludedItemIds: string[]
  excludedCategories: string[]
  scheduleDays: number[]
  scheduleStartTime: string
  scheduleEndTime: string
  paymentMethod: string
  maxUsesPerMemberPerDay: string
  redeemItemId: string
}

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]

const EMPTY_FORM: PromoFormState = {
  name: "",
  code: "",
  kind: "percent",
  value: "10",
  scope: "all",
  scopeValue: "",
  minSubtotal: "",
  maxDiscount: "",
  startsAt: "",
  endsAt: "",
  usageLimit: "",
  memberOnly: false,
  active: true,
  buyQty: "1",
  getQty: "1",
  groupQty: "2",
  groupPrice: "",
  bundleItemIds: [],
  minQty: "",
  maxQtyPerTransaction: "",
  excludedItemIds: [],
  excludedCategories: [],
  scheduleDays: [],
  scheduleStartTime: "",
  scheduleEndTime: "",
  paymentMethod: "",
  maxUsesPerMemberPerDay: "",
  redeemItemId: "",
}

function scopeLabel(
  promo: Promo,
  labels: Map<string, { id: string; name: string; sku: string }>,
): string {
  if (promo.kind === "redeem-cheap" || promo.kind === "free-gift") {
    const reward = labels.get(promo.redeemItemId)?.name ?? promo.redeemItemId
    return `Imbalan: ${reward}`
  }
  if (promo.scope === "all") return "Semua item"
  if (promo.scope === "category") {
    return INVENTORY_CATEGORIES.find((c) => c.value === promo.scopeValue)?.label ?? promo.scopeValue
  }
  return labels.get(promo.scopeValue)?.name ?? promo.scopeValue
}

function emptyPromoReport() {
  return { rows: [] as Array<{ promo: Promo; count: number; discount: number }>, transactions: 0, totalDiscount: 0 }
}

export function PromotionsPage() {
  const tx = useTx()
  const [promos, setPromos] = React.useState<Promo[]>(() => loadPromos())
  const [query, setQuery] = React.useState("")
  const [activeTab, setActiveTab] = React.useState("promos")
  const [formOpen, setFormOpen] = React.useState(false)
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [form, setForm] = React.useState<PromoFormState>(EMPTY_FORM)
  const [deleting, setDeleting] = React.useState<Promo | null>(null)
  const [promoReport, setPromoReport] = React.useState(emptyPromoReport)
  const [reportReady, setReportReady] = React.useState(false)
  const [programs, setPrograms] = React.useState<VoucherProgram[]>(() => loadVoucherPrograms())
  const [programFormOpen, setProgramFormOpen] = React.useState(false)
  const [editingProgramId, setEditingProgramId] = React.useState<string | null>(null)
  const [programForm, setProgramForm] = React.useState({
    name: "",
    minSpend: "100",
    kind: "fixed" as "percent" | "fixed",
    value: "5",
    validityDays: "14",
    active: true,
  })
  const currencySettings = React.useMemo(() => loadCurrencySettings(), [])

  // #227: show quota usage counted on the master (all cashier PCs), not just this device.
  React.useEffect(() => {
    let cancelled = false
    void import("@/lib/promo-usage-sync").then(({ refreshPromoUsageFromMaster }) =>
      refreshPromoUsageFromMaster().then((changed) => {
        if (!cancelled && changed > 0) setPromos(loadPromos())
      }),
    )
    return () => {
      cancelled = true
    }
  }, [])

  const itemLabelIds = React.useMemo(() => {
    const ids = new Set<string>()
    for (const promo of promos) {
      if (promo.scopeValue) ids.add(promo.scopeValue)
      if (promo.redeemItemId) ids.add(promo.redeemItemId)
      for (const id of promo.bundleItemIds) ids.add(id)
      for (const id of promo.excludedItemIds) ids.add(id)
    }
    for (const id of form.bundleItemIds) ids.add(id)
    for (const id of form.excludedItemIds) ids.add(id)
    if (form.scopeValue) ids.add(form.scopeValue)
    if (form.redeemItemId) ids.add(form.redeemItemId)
    return [...ids]
  }, [promos, form.bundleItemIds, form.excludedItemIds, form.scopeValue, form.redeemItemId])

  const itemLabels = React.useMemo(
    () => loadInventoryLabelsByIds(itemLabelIds),
    [itemLabelIds],
  )

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return promos
    return promos.filter(
      (promo) =>
        promo.name.toLowerCase().includes(q) || promo.code.toLowerCase().includes(q),
    )
  }, [promos, query])

  const stats = React.useMemo(
    () => ({
      total: promos.length,
      active: promos.filter((promo) => promoStatus(promo) === "active").length,
      automatic: promos.filter((promo) => !promo.code && promoStatus(promo) === "active").length,
      redemptions: promos.reduce((sum, promo) => sum + promo.usedCount, 0),
    }),
    [promos],
  )

  // Laporan: scan ledger hanya saat tab aktif (idle) — jangan di mount.
  React.useEffect(() => {
    if (activeTab !== "report") return
    let cancelled = false
    setReportReady(false)
    const run = () => {
      if (cancelled) return
      const sales = loadPosSales()
      const completed = sales.filter((sale) => sale.status === "completed" && sale.promoId)
      const byPromo = new Map<string, { count: number; discount: number }>()
      for (const sale of completed) {
        const key = sale.promoId as string
        const entry = byPromo.get(key) ?? { count: 0, discount: 0 }
        entry.count += 1
        entry.discount += sale.promoDiscount ?? 0
        byPromo.set(key, entry)
      }
      const rows = promos
        .map((promo) => ({
          promo,
          count: byPromo.get(promo.id)?.count ?? 0,
          discount: byPromo.get(promo.id)?.discount ?? 0,
        }))
        .filter((row) => row.count > 0 || row.promo.usedCount > 0)
        .sort((a, b) => b.discount - a.discount)
      if (cancelled) return
      setPromoReport({
        rows,
        transactions: completed.length,
        totalDiscount: rows.reduce((sum, row) => sum + row.discount, 0),
      })
      setReportReady(true)
    }
    const useIdle = typeof window.requestIdleCallback === "function"
    const idleId = useIdle
      ? window.requestIdleCallback(run, { timeout: 1500 })
      : window.setTimeout(run, 0)
    return () => {
      cancelled = true
      if (useIdle) window.cancelIdleCallback(idleId as number)
      else window.clearTimeout(idleId as number)
    }
  }, [activeTab, promos])

  function savePrograms(next: VoucherProgram[]) {
    setPrograms(next)
    persistVoucherPrograms(next)
  }

  function onSubmitProgram(event: React.FormEvent) {
    event.preventDefault()
    const input: VoucherProgramInput = {
      name: programForm.name,
      minSpend: Math.max(0, parseNominalInput(programForm.minSpend) || 0),
      kind: programForm.kind,
      value: programForm.kind === "percent"
        ? Math.max(0, Number(programForm.value) || 0)
        : Math.max(0, parseNominalInput(programForm.value) || 0),
      validityDays: Math.max(1, Math.floor(Number(programForm.validityDays) || 14)),
      active: programForm.active,
    }
    if (editingProgramId) {
      const result = updateVoucherProgram(programs, editingProgramId, input)
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      savePrograms(result)
      toast.success("Program voucher diperbarui")
    } else {
      const result = createVoucherProgram(input)
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      savePrograms([result, ...programs])
      toast.success("Program voucher dibuat")
    }
    setProgramFormOpen(false)
  }

  function save(next: Promo[]) {
    setPromos(next)
    persistPromos(next)
  }

  function openCreate() {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setFormOpen(true)
  }

  function openEdit(promo: Promo) {
    setEditingId(promo.id)
    setForm({
      name: promo.name,
      code: promo.code,
      kind: promo.kind,
      value: promo.kind === "percent" ? String(promo.value) : formatNominalDisplay(promo.value),
      scope: promo.scope,
      scopeValue: promo.scopeValue,
      minSubtotal: formatNominalDisplay(promo.minSubtotal),
      maxDiscount: formatNominalDisplay(promo.maxDiscount),
      startsAt: promo.startsAt,
      endsAt: promo.endsAt,
      usageLimit: String(promo.usageLimit),
      memberOnly: promo.memberOnly,
      active: promo.active,
      buyQty: String(promo.buyQty || 1),
      getQty: String(promo.getQty || 1),
      groupQty: String(promo.groupQty || 2),
      groupPrice: formatNominalDisplay(promo.groupPrice || 0),
      bundleItemIds: [...promo.bundleItemIds],
      minQty: String(promo.minQty),
      maxQtyPerTransaction: String(promo.maxQtyPerTransaction),
      excludedItemIds: [...promo.excludedItemIds],
      excludedCategories: [...promo.excludedCategories],
      scheduleDays: [...promo.scheduleDays],
      scheduleStartTime: promo.scheduleStartTime,
      scheduleEndTime: promo.scheduleEndTime,
      paymentMethod: promo.paymentMethod,
      maxUsesPerMemberPerDay: String(promo.maxUsesPerMemberPerDay),
      redeemItemId: promo.redeemItemId,
    })
    setFormOpen(true)
  }

  function onSubmit(event: React.FormEvent) {
    event.preventDefault()
    const input: PromoInput = {
      name: form.name,
      code: form.code,
      kind: form.kind,
      value: form.kind === "percent"
        ? Number(form.value) || 0
        : Math.max(0, parseNominalInput(form.value) || 0),
      scope: form.kind === "bundle" ? "all" : form.scope,
      scopeValue: form.kind === "bundle" || form.scope === "all" ? "" : form.scopeValue,
      minSubtotal: Math.max(0, parseNominalInput(form.minSubtotal) || 0),
      maxDiscount: Math.max(0, parseNominalInput(form.maxDiscount) || 0),
      startsAt: form.startsAt,
      endsAt: form.endsAt,
      usageLimit: Math.max(0, Math.floor(Number(form.usageLimit) || 0)),
      memberOnly: form.memberOnly,
      active: form.active,
      buyQty: Math.max(0, Math.floor(Number(form.buyQty) || 0)),
      getQty: Math.max(0, Math.floor(Number(form.getQty) || 0)),
      groupQty: Math.max(0, Math.floor(Number(form.groupQty) || 0)),
      groupPrice: Math.max(0, parseNominalInput(form.groupPrice) || 0),
      bundleItemIds: form.bundleItemIds,
      minQty: Math.max(0, Math.floor(Number(form.minQty) || 0)),
      maxQtyPerTransaction: Math.max(0, Math.floor(Number(form.maxQtyPerTransaction) || 0)),
      excludedItemIds: form.excludedItemIds,
      excludedCategories: form.excludedCategories,
      scheduleDays: form.scheduleDays,
      scheduleStartTime: form.scheduleStartTime,
      scheduleEndTime: form.scheduleEndTime,
      paymentMethod: form.paymentMethod,
      maxUsesPerMemberPerDay: Math.max(0, Math.floor(Number(form.maxUsesPerMemberPerDay) || 0)),
      redeemItemId: form.redeemItemId,
    }
    if (editingId) {
      const result = updatePromo(promos, editingId, input)
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      save(result)
      recordAudit({
        action: "update",
        module: "Sales & CRM",
        entity: `Promo ${input.name}`,
        details: "Definisi promo diperbarui.",
      })
      toast.success("Promo diperbarui")
    } else {
      const result = createPromo(promos, input)
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      save([result, ...promos])
      recordAudit({
        action: "create",
        module: "Sales & CRM",
        entity: `Promo ${result.name}`,
        details: `Promo dibuat (${result.kind === "percent" ? `${result.value}%` : result.value}${result.code ? `, kode ${result.code}` : ", otomatis"}).`,
      })
      toast.success("Promo dibuat")
    }
    setFormOpen(false)
  }

  function openCreateProgram() {
    setEditingProgramId(null)
    setProgramForm({ name: "", minSpend: "100", kind: "fixed", value: "5", validityDays: "14", active: true })
    setProgramFormOpen(true)
  }

  return (
    <ShellMainContent className="flex flex-1 flex-col gap-4 py-4 md:gap-6 md:py-6">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">{tx("Promotions", "Promosi")}</h2>
        <p className="text-sm text-muted-foreground">
          Promo otomatis dan kode voucher untuk Point of Sale. Satu promo terbaik berlaku per transaksi (tidak dapat digabung sesama promo).
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Total Promo", value: stats.total },
          { label: "Sedang Aktif", value: stats.active },
          { label: "Promo Otomatis Aktif", value: stats.automatic },
          { label: "Total Pemakaian", value: stats.redemptions },
        ].map((card) => (
          <Card key={card.label} size="sm">
            <CardHeader className="pb-1">
              <CardTitle className="text-xs font-medium text-muted-foreground">{card.label}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold tabular-nums">{card.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="min-w-0 gap-4">
        <TabsList variant="line" className="w-full justify-start">
          <TabsTrigger value="promos">
            Promo
            <Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">
              {promos.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="vouchers">
            Voucher
            <Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">
              {programs.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="report">
            Laporan
            <Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">
              {reportReady ? promoReport.rows.length : "…"}
            </Badge>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="promos" className="min-w-0 outline-none">
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h3 className="text-base font-semibold tracking-tight">Daftar Promo</h3>
                <p className="text-sm text-muted-foreground">
                  Definisi diskon otomatis dan kode voucher yang dipakai di POS.
                </p>
              </div>
              <Button type="button" onClick={openCreate}>
                <PlusIcon /> Buat Promo
              </Button>
            </div>
            <div className="relative max-w-sm">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Cari nama atau kode promo…"
                className="ps-8"
              />
            </div>
            <Card>
              <CardContent className="px-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="ps-4">Promo</TableHead>
                      <TableHead>Nilai</TableHead>
                      <TableHead>Cakupan</TableHead>
                      <TableHead>Periode</TableHead>
                      <TableHead>Pemakaian</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Aktif</TableHead>
                      <TableHead className="pe-4 text-right">Aksi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">
                          Belum ada promo yang cocok.
                        </TableCell>
                      </TableRow>
                    ) : (
                      filtered.map((promo) => {
                        const status = promoStatus(promo)
                        return (
                          <TableRow key={promo.id}>
                            <TableCell className="ps-4">
                              <div className="flex items-center gap-2">
                                <TicketPercentIcon className="size-4 shrink-0 text-muted-foreground" />
                                <div className="min-w-0">
                                  <p className="truncate font-medium">{promo.name}</p>
                                  <p className="font-mono text-xs text-muted-foreground">
                                    {promo.code ? `Kode ${promo.code}` : "Otomatis (tanpa kode)"}
                                    {promo.memberOnly ? " · Khusus member" : ""}
                                  </p>
                                </div>
                              </div>
                            </TableCell>
                            <TableCell className="tabular-nums">
                              {promoKindLabel(promo)}
                              {promo.kind === "percent" && promo.maxDiscount > 0 ? (
                                <p className="text-xs text-muted-foreground">
                                  Maks {formatMoney(promo.maxDiscount, currencySettings)}
                                </p>
                              ) : null}
                              {promo.minSubtotal > 0 ? (
                                <p className="text-xs text-muted-foreground">
                                  Min. {formatMoney(promo.minSubtotal, currencySettings)}
                                </p>
                              ) : null}
                              {promo.minQty > 0 ? (
                                <p className="text-xs text-muted-foreground">Min. {promo.minQty} item</p>
                              ) : null}
                            </TableCell>
                            <TableCell>{scopeLabel(promo, itemLabels)}</TableCell>
                            <TableCell className="text-sm text-muted-foreground">
                              {promo.startsAt || "—"} s/d {promo.endsAt || "—"}
                              <p className="text-xs">{promoScheduleLabel(promo)}</p>
                            </TableCell>
                            <TableCell className="tabular-nums">
                              {promo.usedCount}
                              {promo.usageLimit > 0 ? ` / ${promo.usageLimit}` : ""}
                            </TableCell>
                            <TableCell>
                              <Badge variant={status === "active" ? "default" : "secondary"}>
                                {PROMO_STATUS_LABELS[status]}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              <Switch
                                checked={promo.active}
                                onCheckedChange={(checked) =>
                                  save(promos.map((p) => (p.id === promo.id ? { ...p, active: checked } : p)))
                                }
                                aria-label={`Aktifkan ${promo.name}`}
                              />
                            </TableCell>
                            <TableCell className="pe-4">
                              <div className="flex justify-end gap-1">
                                <Button type="button" size="icon-sm" variant="ghost" onClick={() => openEdit(promo)} aria-label={`Edit ${promo.name}`}>
                                  <PencilIcon />
                                </Button>
                                <Button
                                  type="button"
                                  size="icon-sm"
                                  variant="ghost"
                                  className="text-destructive hover:text-destructive"
                                  onClick={() => setDeleting(promo)}
                                  aria-label={`Hapus ${promo.name}`}
                                >
                                  <Trash2Icon />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        )
                      })
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="vouchers" className="min-w-0 outline-none">
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h3 className="text-base font-semibold tracking-tight">Voucher Belanja Berikutnya</h3>
                <p className="text-sm text-muted-foreground">
                  Struk menerbitkan kode voucher sekali pakai bila total belanja mencapai ambang. Program dengan ambang tertinggi yang tercapai yang diterbitkan.
                </p>
              </div>
              <Button type="button" variant="outline" onClick={openCreateProgram}>
                <PlusIcon /> Program Baru
              </Button>
            </div>
            <Card>
              <CardContent className="grid gap-2 pt-4">
                {programs.length === 0 ? (
                  <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                    Belum ada program voucher.
                  </p>
                ) : (
                  programs.map((program) => (
                    <div key={program.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{program.name}</p>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          Belanja ≥ {formatMoney(program.minSpend, currencySettings)} → voucher{" "}
                          {program.kind === "percent" ? `${program.value}%` : formatMoney(program.value, currencySettings)} ·
                          berlaku {program.validityDays} hari
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <Switch
                          checked={program.active}
                          onCheckedChange={(checked) =>
                            savePrograms(programs.map((entry) => (entry.id === program.id ? { ...entry, active: checked } : entry)))
                          }
                          aria-label={`Aktifkan ${program.name}`}
                        />
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Edit ${program.name}`}
                          onClick={() => {
                            setEditingProgramId(program.id)
                            setProgramForm({
                              name: program.name,
                              minSpend: formatNominalDisplay(program.minSpend),
                              kind: program.kind,
                              value: program.kind === "percent" ? String(program.value) : formatNominalDisplay(program.value),
                              validityDays: String(program.validityDays),
                              active: program.active,
                            })
                            setProgramFormOpen(true)
                          }}
                        >
                          <PencilIcon />
                        </Button>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          className="text-destructive hover:text-destructive"
                          aria-label={`Hapus ${program.name}`}
                          onClick={() => {
                            savePrograms(programs.filter((entry) => entry.id !== program.id))
                            toast.success("Program voucher dihapus")
                          }}
                        >
                          <Trash2Icon />
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="report" className="min-w-0 outline-none">
          <div className="flex flex-col gap-3">
            <div>
              <h3 className="text-base font-semibold tracking-tight">Laporan Efektivitas Promo</h3>
              <p className="text-sm text-muted-foreground">
                {!reportReady
                  ? "Memuat laporan dari ledger penjualan…"
                  : `Dari ledger penjualan lokal perangkat ini (status selesai): ${promoReport.transactions} transaksi memakai promo, total diskon promo ${formatMoney(promoReport.totalDiscount, currencySettings)}.`}
              </p>
            </div>
            <Card>
              <CardContent className="px-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="ps-4">Promo</TableHead>
                      <TableHead>Transaksi</TableHead>
                      <TableHead>Total Diskon Diberikan</TableHead>
                      <TableHead>Rata-rata / Transaksi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {!reportReady ? (
                      <TableRow>
                        <TableCell colSpan={4} className="py-8 text-center text-sm text-muted-foreground">
                          Memuat laporan…
                        </TableCell>
                      </TableRow>
                    ) : promoReport.rows.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4} className="py-8 text-center text-sm text-muted-foreground">
                          Belum ada pemakaian promo pada ledger penjualan perangkat ini.
                        </TableCell>
                      </TableRow>
                    ) : (
                      promoReport.rows.map((row) => (
                        <TableRow key={row.promo.id}>
                          <TableCell className="ps-4">
                            <p className="font-medium">{row.promo.name}</p>
                            <p className="font-mono text-xs text-muted-foreground">{row.promo.code || "Otomatis"}</p>
                          </TableCell>
                          <TableCell className="tabular-nums">{row.count || row.promo.usedCount}</TableCell>
                          <TableCell className="tabular-nums">{formatMoney(row.discount, currencySettings)}</TableCell>
                          <TableCell className="tabular-nums">
                            {row.count > 0 ? formatMoney(row.discount / row.count, currencySettings) : "—"}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      <Dialog open={programFormOpen} onOpenChange={setProgramFormOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editingProgramId ? "Ubah Program Voucher" : "Program Voucher Baru"}</DialogTitle>
            <DialogDescription>Voucher terbit otomatis di struk dan hanya dapat dipakai satu kali sebelum tanggal berakhirnya.</DialogDescription>
          </DialogHeader>
          <form onSubmit={onSubmitProgram} className="grid gap-3">
            <div className="grid gap-2">
              <Label htmlFor="vprog-name">Nama program</Label>
              <Input id="vprog-name" value={programForm.name} onChange={(e) => setProgramForm((p) => ({ ...p, name: e.target.value }))} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="vprog-min">Belanja minimum</Label>
                <AmountInput id="vprog-min" value={programForm.minSpend} onValueChange={(minSpend) => setProgramForm((p) => ({ ...p, minSpend }))} required />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="vprog-kind">Jenis voucher</Label>
                <Select value={programForm.kind} onValueChange={(value) => setProgramForm((p) => ({ ...p, kind: value as "percent" | "fixed" }))}>
                  <SelectTrigger id="vprog-kind"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="fixed">Nominal tetap</SelectItem>
                    <SelectItem value="percent">Persen (%)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="vprog-value">Nilai voucher</Label>
                {programForm.kind === "percent" ? (
                  <Input id="vprog-value" type="number" min={0} max={100} step="0.01" value={programForm.value} onChange={(e) => setProgramForm((p) => ({ ...p, value: e.target.value }))} required />
                ) : (
                  <AmountInput id="vprog-value" value={programForm.value} onValueChange={(value) => setProgramForm((p) => ({ ...p, value }))} required />
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="vprog-validity">Berlaku (hari)</Label>
                <Input id="vprog-validity" type="number" min={1} step={1} value={programForm.validityDays} onChange={(e) => setProgramForm((p) => ({ ...p, validityDays: e.target.value }))} required />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Switch id="vprog-active" checked={programForm.active} onCheckedChange={(checked) => setProgramForm((p) => ({ ...p, active: checked }))} />
              <Label htmlFor="vprog-active">Aktif</Label>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setProgramFormOpen(false)}>Batal</Button>
              <Button type="submit">{editingProgramId ? "Simpan" : "Buat Program"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingId ? "Edit Promo" : "Buat Promo"}</DialogTitle>
            <DialogDescription>
              Kosongkan kode untuk promo otomatis. Promo persen dihitung dari subtotal item yang memenuhi cakupan.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={onSubmit} className="grid gap-3">
            <div className="grid gap-2">
              <Label htmlFor="promo-name">Nama promo</Label>
              <Input id="promo-name" value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="promo-code">Kode voucher (opsional)</Label>
                <Input
                  id="promo-code"
                  value={form.code}
                  onChange={(e) => setForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                  placeholder="HEMAT10"
                  className="font-mono"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="promo-kind">Jenis</Label>
                <Select value={form.kind} onValueChange={(value) => setForm((p) => ({ ...p, kind: value as PromoKind }))}>
                  <SelectTrigger id="promo-kind"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="percent">Persen (%)</SelectItem>
                    <SelectItem value="fixed">Nominal tetap</SelectItem>
                    <SelectItem value="special-price">Harga spesial per pcs</SelectItem>
                    <SelectItem value="buy-x-get-y">Beli X Gratis Y</SelectItem>
                    <SelectItem value="multi-buy">Multi-beli (grup seharga)</SelectItem>
                    <SelectItem value="bundle">Paket bundel</SelectItem>
                    <SelectItem value="redeem-cheap">Tebus murah</SelectItem>
                    <SelectItem value="free-gift">Hadiah langsung gratis</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {form.kind === "buy-x-get-y" ? (
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-2">
                  <Label htmlFor="promo-buy">Beli (unit)</Label>
                  <Input id="promo-buy" type="number" min={1} step={1} value={form.buyQty} onChange={(e) => setForm((p) => ({ ...p, buyQty: e.target.value }))} required />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="promo-get">Gratis (unit)</Label>
                  <Input id="promo-get" type="number" min={1} step={1} value={form.getQty} onChange={(e) => setForm((p) => ({ ...p, getQty: e.target.value }))} required />
                </div>
              </div>
            ) : form.kind === "multi-buy" ? (
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-2">
                  <Label htmlFor="promo-group-qty">Unit per grup</Label>
                  <Input id="promo-group-qty" type="number" min={2} step={1} value={form.groupQty} onChange={(e) => setForm((p) => ({ ...p, groupQty: e.target.value }))} required />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="promo-group-price">Harga per grup</Label>
                  <AmountInput id="promo-group-price" value={form.groupPrice} onValueChange={(groupPrice) => setForm((p) => ({ ...p, groupPrice }))} placeholder="0" />
                </div>
              </div>
            ) : form.kind === "bundle" ? (
              <div className="grid gap-2">
                <Label htmlFor="promo-bundle-price">Harga satu paket</Label>
                <AmountInput id="promo-bundle-price" value={form.groupPrice} onValueChange={(groupPrice) => setForm((p) => ({ ...p, groupPrice }))} placeholder="0" />
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-2">
                  <Label htmlFor="promo-value">{form.kind === "percent" ? "Nilai (%)" : form.kind === "special-price" ? "Harga spesial per pcs" : "Nilai potongan"}</Label>
                  {form.kind === "percent" ? (
                    <Input id="promo-value" type="number" min={0} max={100} step="0.01" value={form.value} onChange={(e) => setForm((p) => ({ ...p, value: e.target.value }))} required />
                  ) : (
                    <AmountInput id="promo-value" value={form.value} onValueChange={(value) => setForm((p) => ({ ...p, value }))} required />
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="promo-scope">Cakupan</Label>
                  <Select value={form.scope} onValueChange={(value) => setForm((p) => ({ ...p, scope: value as PromoScope, scopeValue: "" }))}>
                    <SelectTrigger id="promo-scope"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Semua item</SelectItem>
                      <SelectItem value="category">Per kategori</SelectItem>
                      <SelectItem value="item">Per item</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}
            {form.kind === "buy-x-get-y" || form.kind === "multi-buy" || form.kind === "special-price" ? (
              <InventoryProductPicker
                id="promo-scope-item-kind"
                label="Item sasaran"
                value={form.scopeValue}
                onValueChange={(value) => setForm((p) => ({ ...p, scope: "item", scopeValue: value }))}
              />
            ) : null}
            {form.kind === "bundle" ? (
              <div className="grid gap-2">
                <Label>Item penyusun paket (minimal 2)</Label>
                <InventoryProductPicker
                  id="promo-bundle-add"
                  value=""
                  excludeIds={form.bundleItemIds}
                  placeholder="Cari lalu klik untuk menambah ke paket…"
                  onValueChange={(id) =>
                    setForm((p) =>
                      p.bundleItemIds.includes(id)
                        ? p
                        : { ...p, bundleItemIds: [...p.bundleItemIds, id] },
                    )
                  }
                />
                {form.bundleItemIds.length > 0 ? (
                  <ul className="grid max-h-36 gap-1 overflow-y-auto rounded-lg border p-2">
                    {form.bundleItemIds.map((id) => {
                      const item = itemLabels.get(id)
                      if (!item) return null
                      return (
                        <li key={id} className="flex items-center justify-between gap-2 text-sm">
                          <span>
                            {item.name} ({item.sku})
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setForm((p) => ({
                                ...p,
                                bundleItemIds: p.bundleItemIds.filter((x) => x !== id),
                              }))
                            }
                          >
                            Hapus
                          </Button>
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <p className="text-muted-foreground text-xs">Belum ada item paket.</p>
                )}
              </div>
            ) : null}
            {form.kind === "redeem-cheap" || form.kind === "free-gift" ? (
              <div className="grid gap-3">
                <InventoryProductPicker
                  id="promo-redeem-item"
                  label="Item imbalan"
                  value={form.redeemItemId}
                  onValueChange={(value) => setForm((p) => ({ ...p, redeemItemId: value }))}
                />
                <p className="text-xs text-muted-foreground">
                  Syarat dihitung dari belanja item lain (Min. belanja / Min. kuantitas di bawah). Kasir akan ditawari menambahkan item ini saat syarat terpenuhi.
                </p>
                {form.kind === "redeem-cheap" ? (
                  <div className="grid gap-2">
                    <Label htmlFor="promo-redeem-price">Harga tebus per pcs</Label>
                    <AmountInput id="promo-redeem-price" value={form.value} onValueChange={(value) => setForm((p) => ({ ...p, value }))} required />
                  </div>
                ) : (
                  <div className="grid gap-2">
                    <Label htmlFor="promo-gift-qty">Jumlah hadiah gratis</Label>
                    <Input id="promo-gift-qty" type="number" min={1} step={1} value={form.getQty} onChange={(e) => setForm((p) => ({ ...p, getQty: e.target.value }))} required />
                  </div>
                )}
              </div>
            ) : null}
            {form.scope === "category" && (form.kind === "percent" || form.kind === "fixed") ? (
              <div className="grid gap-2">
                <Label htmlFor="promo-scope-category">Kategori</Label>
                <Select value={form.scopeValue} onValueChange={(value) => setForm((p) => ({ ...p, scopeValue: value }))}>
                  <SelectTrigger id="promo-scope-category"><SelectValue placeholder="Pilih kategori" /></SelectTrigger>
                  <SelectContent>
                    {INVENTORY_CATEGORIES.map((category) => (
                      <SelectItem key={category.value} value={category.value}>{category.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            {form.scope === "item" && (form.kind === "percent" || form.kind === "fixed") ? (
              <InventoryProductPicker
                id="promo-scope-item"
                label="Barang"
                value={form.scopeValue}
                onValueChange={(value) => setForm((p) => ({ ...p, scopeValue: value }))}
              />
            ) : null}
            <div className="grid grid-cols-3 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="promo-min">Min. belanja</Label>
                <AmountInput id="promo-min" value={form.minSubtotal} onValueChange={(minSubtotal) => setForm((p) => ({ ...p, minSubtotal }))} placeholder="0" />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="promo-max">Maks. diskon</Label>
                <AmountInput id="promo-max" value={form.maxDiscount} onValueChange={(maxDiscount) => setForm((p) => ({ ...p, maxDiscount }))} placeholder="0" disabled={form.kind !== "percent"} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="promo-limit">Batas pakai (0=∞)</Label>
                <Input id="promo-limit" type="number" min={0} step={1} value={form.usageLimit} onChange={(e) => setForm((p) => ({ ...p, usageLimit: e.target.value }))} placeholder="0" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="promo-min-qty">Min. kuantitas item</Label>
                <Input id="promo-min-qty" type="number" min={0} step={1} value={form.minQty} onChange={(e) => setForm((p) => ({ ...p, minQty: e.target.value }))} placeholder="0" />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="promo-max-qty">Maks. unit promo / transaksi (0=∞)</Label>
                <Input id="promo-max-qty" type="number" min={0} step={1} value={form.maxQtyPerTransaction} onChange={(e) => setForm((p) => ({ ...p, maxQtyPerTransaction: e.target.value }))} placeholder="0" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="promo-payment">Khusus metode bayar</Label>
                <Select value={form.paymentMethod || "all"} onValueChange={(value) => setForm((p) => ({ ...p, paymentMethod: value === "all" ? "" : value }))}>
                  <SelectTrigger id="promo-payment"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Semua metode</SelectItem>
                    <SelectItem value="cash">Tunai</SelectItem>
                    <SelectItem value="card">Kartu</SelectItem>
                    <SelectItem value="qr">QR / Dompet digital</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="promo-member-limit">Maks. pakai / member / hari (0=∞)</Label>
                <Input id="promo-member-limit" type="number" min={0} step={1} value={form.maxUsesPerMemberPerDay} onChange={(e) => setForm((p) => ({ ...p, maxUsesPerMemberPerDay: e.target.value }))} placeholder="0" />
              </div>
            </div>
            <div className="grid gap-2">
              <Label>Jadwal hari (kosong = setiap hari) &amp; jam</Label>
              <div className="flex flex-wrap gap-1.5">
                {DAY_ORDER.map((day) => (
                  <Button
                    key={day}
                    type="button"
                    size="sm"
                    variant={form.scheduleDays.includes(day) ? "default" : "outline"}
                    onClick={() =>
                      setForm((p) => ({
                        ...p,
                        scheduleDays: p.scheduleDays.includes(day)
                          ? p.scheduleDays.filter((d) => d !== day)
                          : [...p.scheduleDays, day],
                      }))
                    }
                  >
                    {PROMO_DAY_LABELS[day]}
                  </Button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Input type="time" aria-label="Jam mulai" value={form.scheduleStartTime} onChange={(e) => setForm((p) => ({ ...p, scheduleStartTime: e.target.value }))} />
                <Input type="time" aria-label="Jam berakhir" value={form.scheduleEndTime} onChange={(e) => setForm((p) => ({ ...p, scheduleEndTime: e.target.value }))} />
              </div>
              <p className="text-xs text-muted-foreground">Contoh pola JSM: pilih Jum, Sab, Min. Jam mendukung lintas tengah malam (mis. 20:00–02:00).</p>
            </div>
            <div className="grid gap-2">
              <Label>Pengecualian kategori</Label>
              <div className="flex flex-wrap gap-1.5">
                {INVENTORY_CATEGORIES.map((category) => (
                  <Button
                    key={category.value}
                    type="button"
                    size="sm"
                    variant={form.excludedCategories.includes(category.value) ? "default" : "outline"}
                    onClick={() =>
                      setForm((p) => ({
                        ...p,
                        excludedCategories: p.excludedCategories.includes(category.value)
                          ? p.excludedCategories.filter((c) => c !== category.value)
                          : [...p.excludedCategories, category.value],
                      }))
                    }
                  >
                    {category.label}
                  </Button>
                ))}
              </div>
            </div>
            <div className="grid gap-2">
              <Label>Pengecualian item</Label>
              <InventoryProductPicker
                value=""
                excludeIds={form.excludedItemIds}
                onValueChange={(id) => {
                  if (!id || form.excludedItemIds.includes(id)) return
                  setForm((p) => ({
                    ...p,
                    excludedItemIds: [...p.excludedItemIds, id],
                  }))
                }}
                placeholder="Cari SKU untuk dikecualikan…"
              />
              {form.excludedItemIds.length > 0 ? (
                <ul className="grid max-h-32 gap-1 overflow-y-auto rounded-lg border p-2 text-sm">
                  {form.excludedItemIds.map((id) => {
                    const item = itemLabels.get(id)
                    return (
                      <li key={id} className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate">
                          {item ? `${item.name} (${item.sku})` : id}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setForm((p) => ({
                              ...p,
                              excludedItemIds: p.excludedItemIds.filter((x) => x !== id),
                            }))
                          }
                        >
                          Hapus
                        </Button>
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <p className="text-muted-foreground text-xs">Belum ada item dikecualikan.</p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="promo-start">Mulai</Label>
                <Input id="promo-start" type="date" value={form.startsAt} onChange={(e) => setForm((p) => ({ ...p, startsAt: e.target.value }))} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="promo-end">Berakhir</Label>
                <Input id="promo-end" type="date" value={form.endsAt} onChange={(e) => setForm((p) => ({ ...p, endsAt: e.target.value }))} />
              </div>
            </div>
            <div className="flex flex-wrap gap-6">
              <div className="flex items-center gap-2">
                <Switch id="promo-member-only" checked={form.memberOnly} onCheckedChange={(checked) => setForm((p) => ({ ...p, memberOnly: checked }))} />
                <Label htmlFor="promo-member-only">Khusus member</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch id="promo-active" checked={form.active} onCheckedChange={(checked) => setForm((p) => ({ ...p, active: checked }))} />
                <Label htmlFor="promo-active">Aktif</Label>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>Batal</Button>
              <Button type="submit">{editingId ? "Simpan" : "Buat Promo"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Hapus Promo</DialogTitle>
            <DialogDescription>
              Promo “{deleting?.name}” akan dihapus dari daftar. Riwayat penjualan yang sudah memakai promo ini tidak berubah.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleting(null)}>Batal</Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                if (!deleting) return
                save(promos.filter((promo) => promo.id !== deleting.id))
                recordAudit({
                  action: "delete",
                  module: "Sales & CRM",
                  entity: `Promo ${deleting.name}`,
                  details: "Definisi promo dihapus.",
                })
                toast.success("Promo dihapus")
                setDeleting(null)
              }}
            >
              Hapus
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ShellMainContent>
  )
}
