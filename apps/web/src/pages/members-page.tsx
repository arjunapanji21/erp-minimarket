"use client"

import * as React from "react"
import { CrownIcon, PencilIcon, PlusIcon, SearchIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { ShellMainContent } from "@/components/shell-main-content"
import { ListRowsSkeleton } from "@/components/loading-skeletons"
import { LoyaltySettingsCard } from "@/components/loyalty-settings-card"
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
import { ListDateFilterPicker } from "@/components/list-date-filter-picker"
import { useListDateFilter } from "@/lib/use-list-date-filter"
import { DATE_FILTERS } from "@/lib/list-date-filters"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@starter/ui/table"
import { Textarea } from "@starter/ui/textarea"
import { recordAudit } from "@/lib/audit-store"
import { useTx } from "@/lib/i18n"
import { formatMoney, loadCurrencySettings } from "@/lib/currency-settings"
import {
  adjustMemberPoints,
  createMember,
  loadMembers,
  memberTier,
  persistMembers,
  tierConfig,
  updateMember,
  type Member,
  type MemberInput,
  type MemberStatus,
} from "@/lib/member-store"
import { loadPosSales, type PosSaleRecord } from "@/lib/pos-sales-store"

type MemberFormState = {
  name: string
  phone: string
  email: string
  status: MemberStatus
  notes: string
}

const MEMBER_PAGE_SIZE = 100

const EMPTY_FORM: MemberFormState = {
  name: "",
  phone: "",
  email: "",
  status: "active",
  notes: "",
}

const TIER_BADGE_CLASS: Record<string, string> = {
  bronze: "bg-amber-700/15 text-amber-800 dark:text-amber-300",
  silver: "bg-slate-400/20 text-slate-700 dark:text-slate-200",
  gold: "bg-yellow-500/20 text-yellow-700 dark:text-yellow-300",
  platinum: "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300",
}

export function MembersPage() {
  const tx = useTx()
  const [members, setMembers] = React.useState<Member[]>(() => {
    const list = loadMembers()
    void import("@/lib/party-bridges").then(({ syncCustomersFromMembers }) => {
      syncCustomersFromMembers(list)
    })
    return list
  })
  const [detailSales, setDetailSales] = React.useState<PosSaleRecord[]>([])
  const [detailSalesLoading, setDetailSalesLoading] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [formOpen, setFormOpen] = React.useState(false)
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [form, setForm] = React.useState<MemberFormState>(EMPTY_FORM)
  const [deleting, setDeleting] = React.useState<Member | null>(null)
  const [detail, setDetail] = React.useState<Member | null>(null)
  const [pointsDraft, setPointsDraft] = React.useState("")
  const currencySettings = React.useMemo(() => loadCurrencySettings(), [])

  // Phase 4/Wave 3: sales lokal dulu; bila kurang, lengkapi dari master by memberId.
  React.useEffect(() => {
    if (!detail) {
      setDetailSales([])
      setDetailSalesLoading(false)
      return
    }
    const memberId = detail.id
    const rows: PosSaleRecord[] = []
    for (const sale of loadPosSales()) {
      if (sale.memberId !== memberId) continue
      rows.push(sale)
      if (rows.length >= 10) break
    }
    setDetailSales(rows)
    if (rows.length >= 10) {
      setDetailSalesLoading(false)
      return
    }
    let cancelled = false
    setDetailSalesLoading(true)
    void import("@/lib/pos-master-sync").then(({ fetchPosSalesPage }) =>
      fetchPosSalesPage({ limit: 10, offset: 0, memberId }),
    ).catch(() => null).then((page) => {
      if (cancelled) return
      setDetailSalesLoading(false)
      if (!page?.rows.length) return
      const seen = new Set(rows.map((r) => r.id))
      const merged = [...rows]
      for (const sale of page.rows) {
        if (seen.has(sale.id)) continue
        merged.push(sale)
        if (merged.length >= 10) break
      }
      setDetailSales(merged)
    })
    return () => {
      cancelled = true
    }
  }, [detail])

  const deferredQuery = React.useDeferredValue(query)
  const dateFiltered = useListDateFilter(DATE_FILTERS.memberJoined, members)
  const dateRows = dateFiltered.rows
  const filtered = React.useMemo(() => {
    const q = deferredQuery.trim().toLowerCase()
    if (!q) return dateRows
    // #138: cocokkan telepon hanya bila query memuat digit (sebelumnya includes("") cocok ke semua).
    const digits = q.replace(/\D/g, "")
    return dateRows.filter(
      (member) =>
        member.name.toLowerCase().includes(q) ||
        member.code.toLowerCase().includes(q) ||
        (digits !== "" && member.phone.includes(digits)),
    )
  }, [dateRows, deferredQuery])
  // Jumlah baris tampil terikat pada query: query berubah → kembali ke halaman pertama (tanpa effect).
  const [pageState, setPageState] = React.useState({ q: "", n: MEMBER_PAGE_SIZE })
  const visibleCount = pageState.q === deferredQuery ? pageState.n : MEMBER_PAGE_SIZE
  const visibleMembers = React.useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount])

  const stats = React.useMemo(
    () => ({
      total: members.length,
      active: members.filter((member) => member.status === "active").length,
      pointsOutstanding: members.reduce((sum, member) => sum + member.points, 0),
      goldPlus: members.filter((member) =>
        ["gold", "platinum"].includes(memberTier(member)),
      ).length,
    }),
    [members],
  )

  function save(next: Member[]) {
    setMembers(next)
    persistMembers(next)
    void import("@/lib/party-bridges").then(({ syncCustomersFromMembers }) => {
      syncCustomersFromMembers(next)
    })
    setDetail((prev) => (prev ? (next.find((member) => member.id === prev.id) ?? null) : prev))
  }

  function openCreate() {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setFormOpen(true)
  }

  function openEdit(member: Member) {
    setEditingId(member.id)
    setForm({
      name: member.name,
      phone: member.phone,
      email: member.email,
      status: member.status,
      notes: member.notes ?? "",
    })
    setFormOpen(true)
  }

  function onSubmit(event: React.FormEvent) {
    event.preventDefault()
    const input: MemberInput = {
      name: form.name,
      phone: form.phone,
      email: form.email,
      status: form.status,
      notes: form.notes,
    }
    if (editingId) {
      const result = updateMember(members, editingId, input)
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      save(result)
      toast.success("Member diperbarui")
    } else {
      const result = createMember(members, input)
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      save([result, ...members])
      recordAudit({
        action: "create",
        module: "Sales & CRM",
        entity: `Member ${result.code}`,
        details: `Member ${result.name} terdaftar dengan nomor ${result.phone}.`,
      })
      toast.success(`Member ${result.code} terdaftar (juga di Manajemen Pelanggan)`)
    }
    setFormOpen(false)
  }

  return (
    <ShellMainContent className="flex flex-1 flex-col gap-4 py-4 md:gap-6 md:py-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{tx("Members", "Member")}</h2>
          <p className="text-sm text-muted-foreground">
            Program loyalitas pelanggan ritel: tier otomatis dari total belanja, poin diperoleh di setiap transaksi POS dan dapat ditukar menjadi potongan sesuai aturan di bawah.
          </p>
        </div>
        <Button type="button" onClick={openCreate}>
          <PlusIcon /> Daftarkan Member
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Total Member", value: stats.total },
          { label: "Member Aktif", value: stats.active },
          { label: "Poin Beredar", value: stats.pointsOutstanding },
          { label: "Member Gold+", value: stats.goldPlus },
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

      <LoyaltySettingsCard onChange={() => setMembers(loadMembers())} />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-sm">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Cari nama, kode, atau nomor telepon…"
            className="ps-8"
          />
        </div>
        {dateFiltered.selection ? (
          <ListDateFilterPicker
            config={DATE_FILTERS.memberJoined}
            selection={dateFiltered.selection}
            onChange={dateFiltered.setSelection}
            shown={dateRows.length}
            total={members.length}
          />
        ) : null}
      </div>

      <Card>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="ps-4">Member</TableHead>
                <TableHead>Tingkat</TableHead>
                <TableHead>Poin</TableHead>
                <TableHead>Total Belanja</TableHead>
                <TableHead>Kunjungan</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pe-4 text-right">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                    Belum ada member yang cocok.
                  </TableCell>
                </TableRow>
              ) : (
                visibleMembers.map((member) => {
                  const tier = memberTier(member)
                  return (
                    <TableRow key={member.id} className="cursor-pointer" onClick={() => { setDetail(member); setPointsDraft("") }}>
                      <TableCell className="ps-4">
                        <p className="font-medium">{member.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {member.code} · {member.phone}
                        </p>
                      </TableCell>
                      <TableCell>
                        <Badge className={TIER_BADGE_CLASS[tier]} variant="secondary">
                          <CrownIcon /> {tierConfig(tier).label}
                        </Badge>
                      </TableCell>
                      <TableCell className="tabular-nums">{member.points.toLocaleString()}</TableCell>
                      <TableCell className="tabular-nums">{formatMoney(member.lifetimeSpend, currencySettings)}</TableCell>
                      <TableCell className="tabular-nums">{member.visits}×</TableCell>
                      <TableCell>
                        <Badge variant={member.status === "active" ? "default" : "secondary"}>
                          {member.status === "active" ? "Aktif" : "Nonaktif"}
                        </Badge>
                      </TableCell>
                      <TableCell className="pe-4">
                        <div className="flex justify-end gap-1">
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Edit ${member.name}`}
                            onClick={(event) => { event.stopPropagation(); openEdit(member) }}
                          >
                            <PencilIcon />
                          </Button>
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            className="text-destructive hover:text-destructive"
                            aria-label={`Hapus ${member.name}`}
                            onClick={(event) => { event.stopPropagation(); setDeleting(member) }}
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
          {filtered.length > visibleMembers.length ? (
            <div className="flex items-center justify-between gap-2 border-t px-4 py-3 text-sm text-muted-foreground">
              <span>
                Menampilkan {visibleMembers.length.toLocaleString()} dari {filtered.length.toLocaleString()} member
              </span>
              <Button variant="outline" size="sm" onClick={() => setPageState({ q: deferredQuery, n: visibleCount + MEMBER_PAGE_SIZE })}>
                Tampilkan lebih banyak
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editingId ? "Edit Member" : "Daftarkan Member"}</DialogTitle>
            <DialogDescription>Nomor telepon menjadi kunci pencarian member di kasir dan tidak boleh ganda.</DialogDescription>
          </DialogHeader>
          <form onSubmit={onSubmit} className="grid gap-3">
            <div className="grid gap-2">
              <Label htmlFor="member-name">Nama</Label>
              <Input id="member-name" value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="member-phone">Nomor telepon</Label>
                <Input id="member-phone" inputMode="tel" value={form.phone} onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))} placeholder="+62812…" required />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="member-status">Status</Label>
                <Select value={form.status} onValueChange={(value) => setForm((p) => ({ ...p, status: value as MemberStatus }))}>
                  <SelectTrigger id="member-status"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Aktif</SelectItem>
                    <SelectItem value="inactive">Nonaktif</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="member-email">Email (opsional)</Label>
              <Input id="member-email" type="email" value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="member-notes">Catatan</Label>
              <Textarea id="member-notes" value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} rows={2} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>Batal</Button>
              <Button type="submit">{editingId ? "Simpan" : "Daftarkan"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={detail !== null} onOpenChange={(open) => { if (!open) setDetail(null) }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{detail?.name}</DialogTitle>
            <DialogDescription>
              {detail?.code} · {detail?.phone} · Bergabung {detail?.joinedAt}
            </DialogDescription>
          </DialogHeader>
          {detail ? (
            <div className="grid gap-4">
              <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div>
                  <p className="text-xs text-muted-foreground">Tingkat</p>
                  <p className="font-medium">{tierConfig(memberTier(detail)).label} (×{tierConfig(memberTier(detail)).earnMultiplier} poin)</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Saldo poin</p>
                  <p className="font-medium tabular-nums">{detail.points.toLocaleString()}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Total belanja</p>
                  <p className="font-medium tabular-nums">{formatMoney(detail.lifetimeSpend, currencySettings)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Kunjungan</p>
                  <p className="font-medium tabular-nums">{detail.visits}×</p>
                </div>
              </div>
              <div className="flex items-end gap-2">
                <div className="grid flex-1 gap-1">
                  <Label htmlFor="member-points-adjust">Sesuaikan poin (+/−)</Label>
                  <Input
                    id="member-points-adjust"
                    type="number"
                    step={1}
                    value={pointsDraft}
                    onChange={(e) => setPointsDraft(e.target.value)}
                    placeholder="Mis. 100 atau -50"
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const delta = Math.floor(Number(pointsDraft) || 0)
                    if (!delta) {
                      toast.error("Isi jumlah penyesuaian poin.")
                      return
                    }
                    save(adjustMemberPoints(members, detail.id, delta))
                    recordAudit({
                      action: "update",
                      module: "Sales & CRM",
                      entity: `Member ${detail.code}`,
                      details: `Poin disesuaikan ${delta > 0 ? "+" : ""}${delta} secara manual.`,
                      metadata: { memberId: detail.id, delta },
                    })
                    setPointsDraft("")
                    toast.success("Poin member diperbarui")
                  }}
                >
                  Terapkan
                </Button>
              </div>
              <div className="grid gap-2">
                <p className="text-sm font-medium">Transaksi POS Terakhir</p>
                {detailSales.length === 0 && detailSalesLoading ? (
                  <ListRowsSkeleton rows={3} className="rounded-lg border px-3 py-2" />
                ) : detailSales.length === 0 ? (
                  <p className="rounded-lg border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
                    Belum ada transaksi POS atas member ini.
                  </p>
                ) : (
                  detailSales.map((sale) => (
                    <div key={sale.id} className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
                      <span>
                        {sale.saleNo}
                        {sale.status !== "completed" ? (
                          <Badge variant="destructive" className="ml-2">{sale.status}</Badge>
                        ) : null}
                      </span>
                      <span className="text-muted-foreground tabular-nums">
                        {formatMoney(sale.total, currencySettings)} · +{sale.pointsEarned ?? 0} poin · {new Date(sale.completedAt).toLocaleDateString()}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Hapus Member</DialogTitle>
            <DialogDescription>
              Member “{deleting?.name}” beserta saldo poinnya akan dihapus. Transaksi lama tetap tercatat atas nama member tersebut.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleting(null)}>Batal</Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                if (!deleting) return
                save(members.filter((member) => member.id !== deleting.id))
                recordAudit({
                  action: "delete",
                  module: "Sales & CRM",
                  entity: `Member ${deleting.code}`,
                  details: `Member ${deleting.name} dihapus dari program loyalitas.`,
                })
                toast.success("Member dihapus")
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
