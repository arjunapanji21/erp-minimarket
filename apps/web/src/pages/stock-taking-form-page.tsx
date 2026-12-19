"use client"

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { Link, useNavigate, useParams } from "react-router-dom"
import {
  ArrowLeftIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ClipboardCheckIcon,
  CloudUploadIcon,
  PlayIcon,
  SaveIcon,
  Trash2Icon,
  XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import { FormSkeleton } from "@/components/loading-skeletons"
import { ShellMainContent } from "@/components/shell-main-content"
import { StockLocationSelect } from "@/components/stock-location-select"
import { StockOpnameCountingPanel } from "@/components/stock-opname/counting-panel"
import { StockTakingStatusBadge } from "@/components/stock-opname/status-badge"
import { useSessionUser } from "@/hooks/use-session-user"
import { formatTanggal } from "@/lib/format-date"
import { useTx } from "@/lib/i18n"
import type { InventoryItem } from "@/lib/inventory-store"
import { loadLanDeviceId } from "@/lib/lan-role-store"
import { locationLabel } from "@/lib/movement-store"
import {
  getCountQueueState, OUTDATED_MASTER_MESSAGE, pendingCountEvents, recordLineCount, recordLineRemoval,
  recordStockCount, retryCountQueueNow, startStockCountAutoFlush, STOCK_COUNT_NOTICE_EVENT,
  STOCK_COUNT_QUEUE_EVENT, STOCK_TAKING_UPDATED_EVENT, withPendingCounts, type StockCountNotice,
} from "@/lib/stock-count-queue"
import { completeAndPostStockTaking, loadStockTakingForPosting } from "@/lib/stock-taking-complete"
import { currentActorName, defaultCountLocationId } from "@/lib/stock-locations"
import {
  canCancelSession, canCompleteSession, canDeleteSession, canEditSession, canStartCounting,
  cancelStockTakingSession, claimStockTakingSession, createAndStartStockTakingSession,
  deleteStockTakingSession, isStockTakingClaimHeldByOther, loadStockTakingStore,
  nextStockTakingNumber, persistStockTakingStore, releaseStockTakingClaim,
  startCountingSession, STOCK_TAKING_STORAGE_KEY, updateStockTakingSession,
  type StockTakingActor, type StockTakingSession, type StockTakingStatus, type StockTakingStore,
} from "@/lib/stock-taking-store"
import { businessDate } from "@/lib/business-day"
import { Button } from "@starter/ui/button"
import { Card, CardContent } from "@starter/ui/card"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { useSidebar } from "@starter/ui/sidebar"
import { Textarea } from "@starter/ui/textarea"

const LIST_PATH = "/inventory/stock-taking"

type HeaderForm = {
  number: string
  date: string
  locationId: string
  countedBy: string
  notes: string
  status: StockTakingStatus
}

function emptyHeader(number = ""): HeaderForm {
  return {
    number,
    date: businessDate(new Date()),
    locationId: defaultCountLocationId(),
    countedBy: currentActorName(),
    notes: "",
    status: "draft",
  }
}

function headerFromSession(session: StockTakingSession): HeaderForm {
  return {
    number: session.number,
    date: session.date,
    locationId: session.locationId,
    countedBy: session.countedBy,
    notes: session.notes ?? "",
    status: session.status,
  }
}

export function StockTakingFormPage() {
  const tx = useTx()
  const navigate = useNavigate()
  const sessionUser = useSessionUser()
  const { setOpen: setSidebarOpen } = useSidebar()
  const { id: routeId } = useParams<{ id: string }>()
  const editingId = !routeId || routeId === "new" ? null : routeId

  const [store, setStore] = useState<StockTakingStore>({ sessions: [] })
  const [form, setForm] = useState<HeaderForm>(() => emptyHeader())
  const [hydrated, setHydrated] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)

  // Full focus like Goods Receipt / PO: hide the sidebar on mount only,
  // so the user can still reopen it manually.
  const setSidebarOpenRef = useRef(setSidebarOpen)
  setSidebarOpenRef.current = setSidebarOpen
  useEffect(() => {
    setSidebarOpenRef.current(false)
    return () => setSidebarOpenRef.current(true)
  }, [])

  function actorFor(countedBy = form.countedBy): StockTakingActor {
    return {
      name: sessionUser.name || countedBy || "Petugas",
      deviceId: loadLanDeviceId() ?? undefined,
    }
  }
  const actorRef = useRef(actorFor)
  actorRef.current = actorFor

  // Load the session and soft-claim it; release the claim when leaving the page.
  useEffect(() => {
    const loaded = loadStockTakingStore()
    if (!editingId) {
      setStore(loaded)
      setForm(emptyHeader(nextStockTakingNumber(loaded.sessions)))
      setHydrated(true)
      return
    }
    const session = loaded.sessions.find((s) => s.id === editingId)
    if (!session) {
      toast.error(tx("Session not found", "Sesi tidak ditemukan"))
      navigate(LIST_PATH, { replace: true })
      return
    }
    setForm(headerFromSession(session))
    let next = loaded
    if (canEditSession(session.status)) {
      // Soft-claim; conflict surfaces as banner + toast, counting still viewable.
      const result = claimStockTakingSession(loaded, session.id, actorRef.current(session.countedBy))
      if ("error" in result) {
        toast.message(result.error)
      } else {
        next = result
        void persistStockTakingStore(result, { upsertIds: [session.id] })
      }
    }
    setStore(next)
    setHydrated(true)
    return () => {
      const fresh = loadStockTakingStore()
      const live = fresh.sessions.find((s) => s.id === editingId)
      const actor = actorRef.current()
      if (!live || !canEditSession(live.status) || isStockTakingClaimHeldByOther(live, actor)) return
      const released = releaseStockTakingClaim(fresh, editingId, actor)
      if (!("error" in released)) void persistStockTakingStore(released, { upsertIds: [editingId] })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId])

  // Counts are sent as events through a durable queue (stock-count-queue.ts): the page shows the
  // cached session + whatever is still waiting to be sent, and reacts to the queue and cache changing.
  const [queueTick, setQueueTick] = useState(0)
  useEffect(() => {
    startStockCountAutoFlush()
    const reload = () => setStore(loadStockTakingStore())
    const onStorage = (e: StorageEvent) => {
      if (e.key === STOCK_TAKING_STORAGE_KEY || e.key === null) reload()
    }
    const onQueue = () => setQueueTick((n) => n + 1)
    const onNotice = (e: Event) => {
      const notice = (e as CustomEvent<StockCountNotice>).detail
      if (!notice || (editingId && notice.sessionId !== editingId)) return
      toast.error(notice.message, { duration: 12_000 })
    }
    window.addEventListener("storage", onStorage)
    window.addEventListener(STOCK_TAKING_UPDATED_EVENT, reload)
    window.addEventListener(STOCK_COUNT_QUEUE_EVENT, onQueue)
    window.addEventListener(STOCK_COUNT_NOTICE_EVENT, onNotice)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener(STOCK_TAKING_UPDATED_EVENT, reload)
      window.removeEventListener(STOCK_COUNT_QUEUE_EVENT, onQueue)
      window.removeEventListener(STOCK_COUNT_NOTICE_EVENT, onNotice)
    }
  }, [editingId])

  const storedSession = editingId ? store.sessions.find((s) => s.id === editingId) : undefined
  const pendingEvents = useMemo(
    () => (editingId ? pendingCountEvents(editingId) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editingId, queueTick],
  )
  const pendingCount = pendingEvents.length
  const queueState = getCountQueueState()
  const editingSession = useMemo(
    () => (storedSession ? withPendingCounts(storedSession, pendingEvents) : undefined),
    [storedSession, pendingEvents],
  )
  const formReadOnly = Boolean(editingSession && !canEditSession(editingSession.status))
  const claimHeldByOther = Boolean(
    editingSession &&
      canEditSession(editingSession.status) &&
      isStockTakingClaimHeldByOther(editingSession, actorFor()),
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
  ): boolean {
    setStore(next)
    if (!persistStockTakingStore(next, dirty)) {
      toast.error(tx("Could not save — storage may be full", "Gagal menyimpan — penyimpanan mungkin penuh"))
      return false
    }
    if (success) toast.success(success)
    return true
  }

  function syncForm(next: StockTakingStore) {
    const session = editingId ? next.sessions.find((s) => s.id === editingId) : undefined
    if (session) setForm(headerFromSession(session))
  }

  /** Create an empty session and start counting right away (SO pattern). */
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
    const claimed = claimStockTakingSession(result, session.id, actorFor(), { force: true })
    const next = "error" in claimed ? result : claimed
    commitStore(
      next,
      tx("Counting started — scan or search items", "Penghitungan dimulai — scan atau cari item"),
      { upsertIds: [session.id] },
    )
    navigate(`${LIST_PATH}/${session.id}`, { replace: true })
  }

  /** Save session header (location, notes, …) and return to the list. */
  function onSaveHeader(event: FormEvent) {
    event.preventDefault()
    if (!editingId || !editingSession || !storedSession || formReadOnly) return
    const result = updateStockTakingSession(store, editingId, {
      number: form.number,
      date: form.date,
      locationId: form.locationId,
      countedBy: form.countedBy,
      notes: form.notes,
      lines: storedSession.lines.map((l) => ({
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
    })
    if ("error" in result) { toast.error(result.error); return }
    if (commitStore(result, tx("Session details saved", "Detail sesi disimpan"), { upsertIds: [editingId] })) {
      navigate(LIST_PATH)
    }
  }

  function guardClaim(): boolean {
    if (!claimHeldByOther) return true
    toast.error(tx("Take over the claim before counting", "Ambil alih klaim sebelum menghitung"))
    return false
  }

  function afterRecord(result: { ok: true } | { ok: false; error: string }) {
    if (!result.ok) toast.error(result.error)
  }

  function onCountItem(item: InventoryItem, quantity: number, opts?: { accumulate?: boolean }) {
    if (!editingId || !editingSession || !guardClaim()) return
    afterRecord(recordStockCount(editingSession, actorFor(), { item, countedQty: quantity, accumulate: opts?.accumulate }))
  }

  function onUpdateCountedLine(lineId: string, quantity: number) {
    if (!editingId || !editingSession || !guardClaim()) return
    afterRecord(recordLineCount(editingSession, actorFor(), lineId, quantity))
  }

  function onRemoveCountedLine(lineId: string) {
    if (!editingId || !editingSession || !guardClaim()) return
    afterRecord(recordLineRemoval(editingSession, actorFor(), lineId))
  }

  function onTakeOverClaim() {
    if (!editingId) return
    const result = claimStockTakingSession(store, editingId, actorFor(), { force: true })
    if ("error" in result) { toast.error(result.error); return }
    commitStore(result, tx("Claim taken over", "Klaim diambil alih"), { upsertIds: [editingId] })
  }

  function onStart(id: string) {
    const result = startCountingSession(store, id)
    if ("error" in result) { toast.error(result.error); return }
    commitStore(result, tx("Counting started", "Penghitungan dimulai"), { upsertIds: [id] })
    syncForm(result)
  }

  function onCancelSession(id: string) {
    const result = cancelStockTakingSession(store, id)
    if ("error" in result) { toast.error(result.error); return }
    commitStore(result, tx("Session cancelled", "Sesi dibatalkan"), { upsertIds: [id] })
    syncForm(result)
  }

  function onDelete(id: string) {
    const result = deleteStockTakingSession(store, id)
    if ("error" in result) { toast.error(result.error); return }
    commitStore(result, tx("Session removed", "Sesi dihapus"), { deletedIds: [id] })
    navigate(LIST_PATH)
  }

  const [posting, setPosting] = useState(false)
  async function onComplete(id: string) {
    if (posting) return
    setPosting(true)
    try {
      // All counts must be at the master; the session is reloaded from it before posting.
      const fresh = await loadStockTakingForPosting(id, tx)
      if (!fresh) return
      const posted = completeAndPostStockTaking(fresh, id, tx)
      if (!posted) return
      setStore(posted.store)
      navigate(LIST_PATH)
    } finally {
      setPosting(false)
    }
  }

  if (!hydrated) {
    return <FormSkeleton />
  }

  const title = editingId
    ? formReadOnly
      ? tx("View Session", "Lihat Stok Opname")
      : tx("Count Session", "Hitung Stok Opname")
    : tx("New Session", "Stok Opname Baru")

  const headerFields = (
    <div className="grid gap-4">
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="st-number">{tx("Number", "Nomor")}</Label>
          <Input id="st-number" className="h-11 md:h-9" value={form.number} onChange={(e) => setForm((p) => ({ ...p, number: e.target.value }))} placeholder="ST-1004" disabled={formReadOnly} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="st-date">{tx("Date", "Tanggal")}</Label>
          <Input id="st-date" type="date" className="h-11 md:h-9" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} disabled={formReadOnly} />
        </div>
        <div className="grid gap-2">
          <Label>{tx("Location", "Lokasi")}</Label>
          <StockLocationSelect testId="st-location" value={form.locationId} onChange={(v) => setForm((p) => ({ ...p, locationId: v }))} placeholder={tx("Location", "Lokasi")} disabled={formReadOnly} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="st-counted-by">{tx("Counted By", "Dihitung oleh")}</Label>
          <Input id="st-counted-by" className="h-11 md:h-9" value={form.countedBy} onChange={(e) => setForm((p) => ({ ...p, countedBy: e.target.value }))} placeholder={tx("Counter name", "Nama penghitung")} disabled={formReadOnly} />
        </div>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="st-notes">{tx("Notes", "Catatan")}</Label>
        <Textarea id="st-notes" value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} placeholder={tx("Optional session notes", "Catatan sesi (opsional)")} rows={2} disabled={formReadOnly} />
      </div>
      {editingSession?.postedAt ? (
        <p className="text-xs text-muted-foreground">{tx("Posted", "Diposting")} {formatTanggal(editingSession.postedAt.slice(0, 10))}</p>
      ) : null}
    </div>
  )

  const sessionActions =
    editingSession && !formReadOnly &&
    (canStartCounting(editingSession.status) || canCancelSession(editingSession.status) || canDeleteSession(editingSession.status)) ? (
      <div className="flex flex-wrap gap-2 border-t pt-3">
        {canStartCounting(editingSession.status) ? (
          <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => onStart(editingSession.id)}>
            <PlayIcon />{tx("Start Counting", "Mulai Hitung")}
          </Button>
        ) : null}
        {canCancelSession(editingSession.status) ? (
          <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => onCancelSession(editingSession.id)}>
            <XCircleIcon />{tx("Cancel session", "Batalkan sesi")}
          </Button>
        ) : null}
        {canDeleteSession(editingSession.status) ? (
          <Button type="button" variant="outline" className="h-11 text-destructive md:h-9" onClick={() => onDelete(editingSession.id)}>
            <Trash2Icon />{tx("Delete", "Hapus")}
          </Button>
        ) : null}
      </div>
    ) : null

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col">
        <form
          id="stock-taking-form"
          className="flex flex-1 flex-col gap-4 pt-4 md:gap-5 md:pt-6"
          onSubmit={editingId ? onSaveHeader : onCreateAndStart}
        >
          <div className="flex items-start gap-2 sm:gap-3">
            <Button type="button" variant="ghost" size="icon" asChild className="size-10 shrink-0">
              <Link to={LIST_PATH} aria-label={tx("Back", "Kembali")}>
                <ArrowLeftIcon />
              </Link>
            </Button>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
                {editingSession ? <StockTakingStatusBadge status={form.status} /> : null}
              </div>
              <p className="text-sm text-muted-foreground">
                {editingSession
                  ? `${form.number} · ${locationLabel(form.locationId)} · ${formatTanggal(form.date)}`
                  : tx(
                      "Set location and counter, then start counting.",
                      "Atur lokasi dan penghitung, lalu mulai hitung.",
                    )}
              </p>
            </div>
          </div>

          {editingSession && pendingCount > 0 ? (
            <div
              role="status"
              data-testid="st-unsent-counts"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm"
            >
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 font-medium text-amber-900 dark:text-amber-200">
                  <CloudUploadIcon className="size-4 shrink-0" />
                  {tx(`${pendingCount} counts not sent yet`, `${pendingCount} hitungan belum terkirim`)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {queueState.blocked === "outdated-master"
                    ? OUTDATED_MASTER_MESSAGE
                    : queueState.blocked === "needs-login"
                      ? tx("Sign in again to send the counts. They stay saved on this device.", "Login ulang untuk mengirim hitungan. Hitungan tetap tersimpan di perangkat ini.")
                      : queueState.blocked === "offline"
                        ? tx("Master unreachable — counts are saved on this device and will be sent automatically.", "Master belum terjangkau — hitungan tersimpan di perangkat ini dan dikirim otomatis saat tersambung.")
                        : tx("Sending to the master…", "Sedang dikirim ke master…")}
                </p>
              </div>
              <Button type="button" size="sm" variant="outline" onClick={() => void retryCountQueueNow()}>
                {tx("Send now", "Kirim sekarang")}
              </Button>
            </div>
          ) : null}

          {editingSession ? (
            <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-6">
              <div className="min-w-0">
                <StockOpnameCountingPanel
                  session={editingSession}
                  readOnly={formReadOnly || claimHeldByOther}
                  claimWarning={claimWarning}
                  onTakeOverClaim={claimHeldByOther ? onTakeOverClaim : undefined}
                  onCount={onCountItem}
                  onUpdateLine={onUpdateCountedLine}
                  onRemoveLine={onRemoveCountedLine}
                />
              </div>
              <Card className="order-first gap-0 py-0 lg:order-none lg:sticky lg:top-4">
                <CardContent className="p-0">
                  <button
                    type="button"
                    className="flex min-h-12 w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm font-medium lg:pointer-events-none"
                    aria-expanded={detailsOpen}
                    onClick={() => setDetailsOpen((v) => !v)}
                  >
                    <span>{tx("Session details", "Detail sesi")}</span>
                    <ChevronDownIcon className={`size-4 text-muted-foreground transition-transform lg:hidden ${detailsOpen ? "rotate-180" : ""}`} />
                  </button>
                  <div className={`${detailsOpen ? "grid" : "hidden"} gap-4 px-4 pb-4 lg:grid`}>
                    {headerFields}
                    {sessionActions}
                  </div>
                </CardContent>
              </Card>
            </div>
          ) : (
            <Card>
              <CardContent className="grid gap-4">
                {headerFields}
                <p className="flex items-start gap-1.5 rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                  <ClipboardCheckIcon className="mt-0.5 size-3.5 shrink-0" />
                  {tx(
                    "After starting, scan barcodes or search SKU/name, enter physical qty on the numpad, then complete to post adjustments.",
                    "Setelah mulai, scan barcode atau cari SKU/nama, isi qty fisik di numpad, lalu selesaikan untuk posting penyesuaian.",
                  )}
                </p>
              </CardContent>
            </Card>
          )}

          <div className="sticky bottom-0 z-20 -mx-4 mt-auto border-t bg-background/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur supports-[backdrop-filter]:bg-background/80 lg:-mx-6 lg:px-6">
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" className="h-12 sm:h-9" asChild>
                <Link to={LIST_PATH}>{formReadOnly ? tx("Close", "Tutup") : tx("Cancel", "Batal")}</Link>
              </Button>
              {!formReadOnly ? (
                editingSession ? (
                  <>
                    <Button type="submit" variant={canCompleteSession(editingSession.status) ? "outline" : "default"} className="h-12 sm:h-9">
                      <SaveIcon />{tx("Save & Back", "Simpan & Kembali")}
                    </Button>
                    {canCompleteSession(editingSession.status) ? (
                      <Button
                        type="button"
                        className="h-12 bg-emerald-600 text-white hover:bg-emerald-600/90 sm:h-9"
                        disabled={pendingCount > 0 || posting}
                        title={pendingCount > 0 ? tx(`${pendingCount} counts not sent yet`, `${pendingCount} hitungan belum terkirim`) : undefined}
                        onClick={() => void onComplete(editingSession.id)}
                      >
                        <CheckCircle2Icon />{pendingCount > 0 ? tx(`Waiting to send (${pendingCount})`, `Menunggu terkirim (${pendingCount})`) : tx("Complete & Post", "Selesai & Posting")}
                      </Button>
                    ) : null}
                  </>
                ) : (
                  <Button type="submit" className="h-12 sm:h-9">
                    <PlayIcon />{tx("Create & Start Counting", "Buat & Mulai Hitung")}
                  </Button>
                )
              ) : null}
            </div>
          </div>
        </form>
      </ShellMainContent>
    </div>
  )
}
