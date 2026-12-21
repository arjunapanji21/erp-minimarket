"use client"

import { useCallback, useMemo, useState } from "react"
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  CircleDashedIcon,
  DownloadIcon,
  KeyRoundIcon,
  Loader2Icon,
  RotateCcwIcon,
  ShieldCheckIcon,
  StethoscopeIcon,
  Trash2Icon,
  WrenchIcon,
  XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import { formatRestoreFailure } from "@/lib/db-epoch"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Checkbox } from "@starter/ui/checkbox"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Progress } from "@starter/ui/progress"
import { Separator } from "@starter/ui/separator"
import { resolveLanDeviceRole } from "@/lib/lan-role-store"
import {
  autoFixSteps,
  isSafeFix,
  runSystemCheck,
  summaryText,
  worstStatus,
  type CheckStep,
  type StepFix,
  type SystemCheckDeps,
} from "@/lib/system-check-core"
import {
  buildDeps,
  clientInfo,
  isDesktopRuntime,
  localSupportFile,
  saveBlob,
  SystemApi,
  SystemApiError,
  type BackupFile,
} from "@/lib/system-check"
import { runUnifiedStoreSync } from "@/lib/store-sync-now"
import { formatTanggal } from "@/lib/format-date"
import { businessDate } from "@/lib/business-day"
import { cn } from "@/lib/utils"

const DAY_MS = 86_400_000
const SNAPSHOT_MAX_DAYS = 366

/** Default snapshot: 90 hari terakhir (termasuk hari ini). */
function defaultSnapshotRange(): { from: string; to: string } {
  const to = businessDate()
  const toMs = Date.parse(`${to}T00:00:00Z`)
  return { from: Number.isFinite(toMs) ? new Date(toMs - 89 * DAY_MS).toISOString().slice(0, 10) : to, to }
}

/** Pesan kesalahan rentang tanggal snapshot, atau null bila valid. */
function snapshotRangeError(from: string, to: string): string | null {
  const f = Date.parse(`${from}T00:00:00Z`)
  const t = Date.parse(`${to}T00:00:00Z`)
  if (!from || !to || !Number.isFinite(f) || !Number.isFinite(t)) return "Isi tanggal dari dan sampai untuk snapshot data keuangan."
  if (f > t) return "Tanggal dari tidak boleh setelah tanggal sampai."
  if (Math.round((t - f) / DAY_MS) + 1 > SNAPSHOT_MAX_DAYS) return `Rentang snapshot maksimal ${SNAPSHOT_MAX_DAYS} hari.`
  return null
}

/** Perkiraan jumlah langkah untuk progress bar. */
const EXPECTED_STEPS = 13

const PREVIEW_CHECKS_MASTER = [
  "Layanan PC master",
  "Akses LAN dari PC kasir (firewall)",
  "Backup sebelum perbaikan",
  "Database & ruang disk",
  "Stok, shift, jam, lisensi",
  "Antrean kirim penjualan",
] as const

const PREVIEW_CHECKS_KASIR = [
  "Jaringan ke PC master",
  "Backup sebelum perbaikan",
  "Database & ruang disk",
  "Stok, shift, jam, lisensi",
  "Antrean kirim penjualan",
] as const

function StepIcon({ status }: { status: CheckStep["status"] }) {
  if (status === "running") return <Loader2Icon className="size-4 animate-spin text-sky-600" />
  if (status === "ok") return <CheckCircle2Icon className="size-4 text-emerald-600" />
  if (status === "warn") return <AlertTriangleIcon className="size-4 text-amber-500" />
  if (status === "error") return <XCircleIcon className="size-4 text-red-600" />
  return <CircleDashedIcon className="text-muted-foreground size-4" />
}

const SUMMARY_STYLE = {
  ok: "border-emerald-500/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-100",
  warn: "border-amber-500/40 bg-amber-500/10 text-amber-950 dark:text-amber-100",
  error: "border-red-500/40 bg-red-500/10 text-red-900 dark:text-red-100",
} as const

function formatDbSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

/**
 * R10 "Cek & Perbaiki Sistem" — satu tombol, langkah berurutan, laporan hijau/kuning/merah
 * dalam bahasa kasir. Hanya pemilik/admin (PIN POS pemilik). `emergency` = dari layar
 * masuk / layar error (tanpa login aplikasi).
 */
export function SystemCheckPanel({
  licence,
  emergency = false,
}: {
  licence: SystemCheckDeps["licence"]
  emergency?: boolean
}) {
  const api = useMemo(() => SystemApi.forThisDevice(), [])
  const role = resolveLanDeviceRole()
  const [username, setUsername] = useState("")
  const [pin, setPin] = useState("")
  const [authed, setAuthed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [phase, setPhase] = useState<"idle" | "checking" | "repairing" | "done">("idle")
  const [steps, setSteps] = useState<CheckStep[]>([])
  const [done, setDone] = useState(false)
  const [autoFixedCount, setAutoFixedCount] = useState(0)
  const [confirmPin, setConfirmPin] = useState("")
  const [pendingFix, setPendingFix] = useState<{ step: CheckStep; fix: StepFix } | null>(null)
  const [backups, setBackups] = useState<BackupFile[]>([])
  const [restoreName, setRestoreName] = useState("")
  const [extraDir, setExtraDir] = useState("")
  const [syncLogRows, setSyncLogRows] = useState<number | null>(null)
  const [dbBytes, setDbBytes] = useState<number | null>(null)
  const [pruneKeepRows, setPruneKeepRows] = useState(100_000)
  const [pruneConfirm, setPruneConfirm] = useState(false)
  const [includeSnapshot, setIncludeSnapshot] = useState(false)
  const [snapFrom, setSnapFrom] = useState(() => defaultSnapshotRange().from)
  const [snapTo, setSnapTo] = useState(() => defaultSnapshotRange().to)
  const [snapshotConfirm, setSnapshotConfirm] = useState(false)

  const refreshDiagnostics = useCallback(async () => {
    if (!api || !api.token) return
    try {
      const d = await api.diagnostics(new Date().toISOString())
      // Rows kept in sync_log (newest − oldest seq), not the ever-growing cursor.
      const rows = d.counts?.syncLogRows ?? d.counts?.syncLogApprox ?? null
      setSyncLogRows(typeof rows === "number" ? rows : null)
      setDbBytes(typeof d.db?.bytes === "number" ? d.db.bytes : null)
    } catch {
      /* best-effort */
    }
  }, [api])

  const applyFixAction = useCallback(
    async (fix: StepFix, ownerPin?: string, opts?: { silent?: boolean }) => {
      if (!api) return
      const notify = (msg: string) => {
        if (!opts?.silent) toast.success(msg)
      }
      if (fix.action === "restore") {
        if (!restoreName) throw new Error("Pilih file backup dulu")
        const out = await api.restore(restoreName, ownerPin ?? "")
        if (out.ok !== true) throw new Error(formatRestoreFailure(out))
        const rows = out.manifest?.restored?.entities
        notify(
          `Database dipulihkan dari ${out.restoredFrom}. Kondisi sebelumnya disimpan sebagai ${out.preRestore}${rows != null ? `. ${rows} baris cocok dengan backup` : ""}. Memuat ulang…`,
        )
        const { reloadAppAfterRestore } = await import("@/lib/db-epoch-client")
        await reloadAppAfterRestore()
        return
      } else if (fix.action === "reconcile") {
        const out = await api.reconcile(true, ownerPin)
        notify(`Kartu stok ${Number(out.applied ?? 0)} barang dilengkapi`)
      } else if (fix.action === "clock-ack") {
        await api.clockAck()
        notify("Jam ditandai sudah benar")
      } else if (fix.action === "backup") {
        const b = await api.backup()
        const pruned = Number(b.syncLogPruned ?? 0)
        notify(
          pruned > 0
            ? `Backup dibuat: ${b.name} (sync_log dipangkas ${pruned.toLocaleString("id-ID")} baris)`
            : `Backup dibuat: ${b.name}`,
        )
        void refreshDiagnostics()
      } else if (fix.action === "replay-ledger") {
        const { reconcileLocalSalesToOutbox } = await import("@/lib/pos-master-sync")
        const found = reconcileLocalSalesToOutbox()
        const result = await runUnifiedStoreSync({ quiet: false })
        notify(
          result.ok
            ? `${found} nota lokal dimasukkan antrean. ${result.detail}`
            : result.error || "Sync gagal — cek jaringan LAN",
        )
      } else if (fix.action === "requeue") {
        const result = await runUnifiedStoreSync({ quiet: false })
        notify(
          result.ok
            ? result.detail || "Sync selesai"
            : result.error || "Sync gagal — cek jaringan LAN",
        )
      } else if (fix.action === "fix-firewall" && isDesktopRuntime()) {
        const { invoke } = await import("@tauri-apps/api/core")
        const after = await invoke<{ ruleExists: boolean; publicNetworks: string[] }>("lan_firewall_fix")
        notify(
          after.ruleExists && after.publicNetworks.length === 0
            ? "Akses LAN diperbaiki: jaringan Private dan aturan firewall port 8787 aktif"
            : "Perbaikan dijalankan, tetapi akses LAN belum lengkap — cek ulang atau ikuti panduan operator",
        )
      } else if (fix.action === "restart-service" && isDesktopRuntime()) {
        const { invoke } = await import("@tauri-apps/api/core")
        await invoke("restart_sidecar")
        notify("Layanan dijalankan ulang")
      } else if (fix.action === "repair-orphan-shifts") {
        const out = await api.repairOrphanShifts()
        notify(`Shift penanda ${out.shiftsCreated} untuk ${out.salesLinked} nota`)
      } else if (fix.action === "repair-costing") {
        const out = await api.repairCosting()
        notify(
          `HPP ${out.hppFilled} · baris jual ${out.saleLinesFilled} (${out.salesTouched} nota) · shift ${out.shiftsFixed.length}`,
        )
      } else if (fix.action === "repair-return-drawer") {
        const out = await api.repairReturnDrawer()
        notify(
          `Retur ditautkan ke laci ${out.linked} (shift berjalan ${out.toOpenShift}, penyesuaian shift tertutup ${out.adjustments}) · belum bisa ditentukan ${out.unresolved} · tanggal retur lama dicatat ${out.returnDatesLinked ?? 0}`,
        )
      } else if (fix.action === "repair-gr-reversal") {
        // Posts finance journals: re-verify the owner PIN typed in the confirmation box first.
        if (!ownerPin || !authed) throw new Error("Ketik PIN pemilik untuk memposting jurnal pembalik")
        await api.auth(authed, ownerPin)
        const { repairCancelledGrReversals } = await import("@/lib/gr-reversal")
        const out = repairCancelledGrReversals()
        if (out.failed.length > 0) {
          throw new Error(
            `Sebagian gagal: ${out.failed.map((f) => `${f.number} (${f.error})`).join("; ")}${out.repaired.length ? `. Berhasil: ${out.repaired.join(", ")}` : ""}`,
          )
        }
        notify(`Jurnal pembalik diposting untuk ${out.repaired.length} penerimaan: ${out.repaired.join(", ") || "—"}`)
      } else if (fix.action === "repair-sync-batch") {
        const { repairOversizedCollectionSync } = await import("@/lib/repair-sync-batch")
        const out = await repairOversizedCollectionSync()
        notify(
          out.restarted
            ? `Layanan dijalankan ulang · sync ulang ${out.queued.join(", ") || "koleksi besar"}`
            : `Sync ulang diantrekan: ${out.queued.join(", ") || "—"}`,
        )
      }
    },
    [api, restoreName, refreshDiagnostics, authed],
  )

  async function runPruneSyncLog() {
    if (!api) return
    setBusy(true)
    try {
      const out = await api.pruneSyncLog(pruneKeepRows)
      setPruneConfirm(false)
      toast.success(
        out.deleted > 0
          ? `sync_log dipangkas ${out.deleted.toLocaleString("id-ID")} baris (menyimpan ~${out.keepRows.toLocaleString("id-ID")} terbaru)`
          : "Tidak ada baris sync_log yang perlu dipangkas",
      )
      await refreshDiagnostics()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const run = useCallback(
    async (opts?: { applySafe?: boolean }) => {
      if (!api) return
      const applySafe = opts?.applySafe !== false
      setBusy(true)
      setDone(false)
      setPhase("checking")
      setSteps([])
      setAutoFixedCount(0)
      try {
        let final = await runSystemCheck(buildDeps(api, licence), setSteps)
        setSteps(final)

        const safeFixes = autoFixSteps(final)
        if (applySafe && safeFixes.length > 0) {
          setPhase("repairing")
          let applied = 0
          for (const step of safeFixes) {
            const fix = step.fix
            if (!fix) continue
            try {
              await applyFixAction(fix, undefined, { silent: true })
              applied += 1
            } catch (error) {
              toast.error(`${fix.label}: ${error instanceof Error ? error.message : String(error)}`)
            }
          }
          if (applied > 0) {
            setAutoFixedCount(applied)
            toast.success(`${applied} perbaikan aman diterapkan otomatis`)
            final = await runSystemCheck(buildDeps(api, licence), setSteps)
            setSteps(final)
          }
        }

        try {
          await api.report(final)
        } catch {
          /* laporan best-effort */
        }
        setPhase("done")
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error))
        setPhase("idle")
      } finally {
        setBusy(false)
        setDone(true)
      }
    },
    [api, licence, applyFixAction],
  )

  async function start() {
    if (!api) return
    setBusy(true)
    setPhase("checking")
    try {
      const who = await api.auth(username.trim(), pin)
      setAuthed(who.username)
      setPin("")
      if (role === "master") {
        api.settings().then((s) => setExtraDir(s.extraBackupDir ?? "")).catch(() => undefined)
        void refreshDiagnostics()
      }
      setBusy(false)
      await run({ applySafe: true })
      if (role === "master") void refreshDiagnostics()
    } catch (error) {
      setBusy(false)
      setPhase("idle")
      toast.error(error instanceof SystemApiError || error instanceof Error ? error.message : String(error))
    }
  }

  async function openFix(step: CheckStep, fix: StepFix) {
    if (!api) return
    if (fix.action === "restore") {
      try {
        const list = (await api.backups()).files.filter((f) => f.kind !== "pre-restore")
        setBackups(list)
        setRestoreName(list[0]?.name ?? "")
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error))
        return
      }
    }
    if (fix.needsPin || fix.action === "restore") {
      setConfirmPin("")
      setPendingFix({ step, fix })
      return
    }
    await applyFix(fix)
  }

  async function applyFix(fix: StepFix, ownerPin?: string) {
    if (!api) return
    setBusy(true)
    setPhase("repairing")
    try {
      await applyFixAction(fix, ownerPin)
      if (fix.action === "restore") return
      setPendingFix(null)
      setBusy(false)
      await run({ applySafe: true })
    } catch (error) {
      setBusy(false)
      setPhase("done")
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  /** Klik "Paket support": dengan snapshot keuangan, minta konfirmasi isi dulu (tidak langsung unduh). */
  function requestSupport() {
    if (!includeSnapshot) {
      void exportSupport()
      return
    }
    const problem = snapshotRangeError(snapFrom, snapTo)
    if (problem) {
      toast.error(problem)
      return
    }
    setSnapshotConfirm(true)
  }

  async function exportSupport() {
    if (!api) return
    setSnapshotConfirm(false)
    setBusy(true)
    try {
      const out = await api.supportBundle(
        clientInfo({ lastCheck: steps.map(({ id, status, message, autoFixed }) => ({ id, status, message, autoFixed })) }),
        includeSnapshot ? { includeFinanceSnapshot: true, dateFrom: snapFrom, dateTo: snapTo } : undefined,
      )
      const where = await saveBlob(out.blob, out.fileName)
      toast.success(
        includeSnapshot
          ? `Paket support + snapshot keuangan disimpan: ${where}. Kirim hanya ke teknisi Anda (data pribadi, PIN, kata sandi, dan kunci lisensi tidak disertakan).`
          : `Paket support disimpan: ${where}. Kirim file ini ke teknisi (tidak berisi PIN, kata sandi, atau kunci lisensi).`,
      )
    } catch (error) {
      // Cashier PC without the master: still give the technician this PC's own information.
      if (role !== "master" && !(error instanceof SystemApiError)) {
        await exportLocalSupport()
        return
      }
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function exportLocalSupport() {
    try {
      const out = localSupportFile({ lastCheck: steps.map(({ id, status, message, autoFixed }) => ({ id, status, message, autoFixed })) })
      const where = await saveBlob(out.blob, out.fileName)
      toast.success(`PC master tidak terjangkau — info PC kasir ini disimpan: ${where}. Kirim ke teknisi bersama paket dari PC master.`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  async function saveExtraDir() {
    if (!api) return
    try {
      const out = await api.updateSettings(extraDir.trim() || null)
      setExtraDir(out.extraBackupDir ?? "")
      toast.success(out.extraBackupDir ? "Folder backup tambahan disimpan" : "Folder backup tambahan dimatikan")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  if (!api) {
    return (
      <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-950 dark:text-amber-100">
        Alamat PC master belum diatur di perangkat ini. Buka aplikasi di PC master, atau atur IP master di Pengaturan →
        Peran LAN.
      </div>
    )
  }

  const worst = worstStatus(steps)
  const progress = done ? 100 : Math.min(95, Math.round((steps.length / EXPECTED_STEPS) * 100))
  const previewChecks = role === "master" ? PREVIEW_CHECKS_MASTER : PREVIEW_CHECKS_KASIR
  const duringRunAutoFixed = steps.filter((s) => s.autoFixed).length
  const needsOwnerAction = done ? steps.filter((s) => s.fix && (s.fix.needsPin || s.fix.action === "restore")) : []
  const remainingSafe = done ? steps.filter((s) => s.fix && isSafeFix(s.fix)) : []

  const phaseLabel =
    phase === "checking"
      ? "Sedang memeriksa sistem…"
      : phase === "repairing"
        ? "Memperbaiki yang aman secara otomatis…"
        : phase === "done"
          ? "Pemeriksaan selesai"
          : null

  return (
    <div className={cn("space-y-5", emergency && "space-y-6")} data-testid="system-check-panel">
      {!emergency ? (
        <>
          <div className="space-y-1">
            <h3 className="flex items-center gap-2 text-lg font-medium">
              <StethoscopeIcon className="size-5" />
              Cek &amp; Perbaiki Sistem
            </h3>
            <p className="text-muted-foreground text-sm">
              Satu tombol untuk memeriksa layanan, jaringan, database, backup, stok, shift, jam, dan lisensi. Backup selalu
              dibuat dulu. Perbaikan otomatis hanya yang aman; perbaikan berisiko meminta PIN pemilik. Semua perbaikan
              tercatat di Log Audit.
            </p>
            <p className="text-muted-foreground text-xs">
              Perangkat ini: <span className="font-medium">{role === "master" ? "PC master" : "PC kasir"}</span>
            </p>
          </div>
          <Separator />
        </>
      ) : null}

      {!authed ? (
        <div
          className={cn(
            "overflow-hidden rounded-2xl border bg-card shadow-sm",
            emergency && "border-border/80 ring-1 ring-black/5 dark:ring-white/10",
          )}
        >
          {emergency ? (
            <div className="border-b bg-muted/40 px-5 py-4 sm:px-6">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="border-destructive/30 bg-destructive/10 text-destructive">
                  Mode Darurat
                </Badge>
                <Badge variant="outline">{role === "master" ? "PC master" : "PC kasir"}</Badge>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-foreground/80">
                Masukkan akun pemilik atau admin, lalu tekan tombol di bawah. Sistem akan{" "}
                <strong className="font-semibold text-foreground">backup dulu</strong>, memeriksa semua poin penting, dan{" "}
                <strong className="font-semibold text-foreground">memperbaiki yang aman sendiri</strong>. Perbaikan berisiko
                (mis. pulihkan database) tetap minta konfirmasi PIN Anda.
              </p>
            </div>
          ) : null}

          <form
            className="grid gap-4 p-5 sm:p-6"
            onSubmit={(e) => {
              e.preventDefault()
              void start()
            }}
          >
            {emergency ? (
              <div className="grid gap-2">
                <p className="text-sm font-medium">Yang akan diperiksa</p>
                <ul className="grid gap-1.5 sm:grid-cols-2">
                  {previewChecks.map((label) => (
                    <li key={label} className="text-muted-foreground flex items-center gap-2 text-sm">
                      <ShieldCheckIcon className="size-3.5 shrink-0 text-emerald-600" aria-hidden />
                      {label}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="sys-owner">Nama pengguna pemilik / admin</Label>
                <Input
                  id="sys-owner"
                  data-testid="system-check-username"
                  autoComplete="username"
                  autoFocus={emergency}
                  placeholder="contoh: pemilik"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="h-11"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="sys-pin">PIN pemilik</Label>
                <Input
                  id="sys-pin"
                  data-testid="system-check-pin"
                  type="password"
                  inputMode="numeric"
                  autoComplete="current-password"
                  placeholder="••••"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  className="h-11 tracking-[0.35em]"
                />
              </div>
            </div>

            <Button
              type="submit"
              size="lg"
              className={cn("h-12 w-full text-base", emergency && "bg-destructive text-destructive-foreground hover:bg-destructive/90")}
              data-testid="system-check-start"
              disabled={busy || !username.trim() || pin.length < 4}
            >
              {busy ? <Loader2Icon className="size-4 animate-spin" /> : <StethoscopeIcon className="size-4" />}
              Mulai Cek &amp; Perbaiki Otomatis
            </Button>

            {role !== "master" && !emergency ? (
              <Button type="button" variant="outline" size="sm" data-testid="system-check-local-support" onClick={() => void exportLocalSupport()}>
                <DownloadIcon className="size-4" />
                Simpan info PC kasir ini (tanpa PC master)
              </Button>
            ) : null}

            {emergency ? (
              <p className="text-muted-foreground text-center text-xs leading-relaxed">
                Semua perbaikan tercatat di Log Audit. Tidak mengubah harga atau menghapus penjualan.
              </p>
            ) : null}
          </form>
        </div>
      ) : (
        <div className={cn("space-y-4", emergency && "rounded-2xl border bg-card p-5 shadow-sm sm:p-6")}>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="gap-1">
              <KeyRoundIcon className="size-3" />
              {authed}
            </Badge>
            {emergency ? (
              <Badge variant="outline" className="border-destructive/30 bg-destructive/10 text-destructive">
                Mode Darurat
              </Badge>
            ) : null}
            <Badge variant="outline">{role === "master" ? "PC master" : "PC kasir"}</Badge>
            <div className="ml-auto flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" data-testid="system-check-rerun" disabled={busy} onClick={() => void run({ applySafe: true })}>
                <RotateCcwIcon className="size-3.5" />
                Cek ulang
              </Button>
              <Button type="button" size="sm" variant="outline" data-testid="system-check-support" disabled={busy} onClick={requestSupport}>
                <DownloadIcon className="size-3.5" />
                Paket support
              </Button>
            </div>
          </div>

          <div className="space-y-2 rounded-xl border px-3 py-2.5" data-testid="system-support-snapshot">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox
                data-testid="system-support-snapshot-toggle"
                checked={includeSnapshot}
                disabled={busy}
                onCheckedChange={(value) => {
                  setIncludeSnapshot(value === true)
                  setSnapshotConfirm(false)
                }}
              />
              <span>Sertakan snapshot data keuangan (tanpa data pribadi)</span>
            </label>
            <div className="flex flex-wrap items-end gap-2">
              <div className="grid gap-1">
                <Label htmlFor="sys-snap-from" className="text-xs">
                  Dari tanggal
                </Label>
                <Input
                  id="sys-snap-from"
                  data-testid="system-support-snapshot-from"
                  type="date"
                  className="h-8 w-40"
                  value={snapFrom}
                  max={snapTo || undefined}
                  disabled={!includeSnapshot || busy}
                  onChange={(e) => {
                    setSnapFrom(e.target.value)
                    setSnapshotConfirm(false)
                  }}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="sys-snap-to" className="text-xs">
                  Sampai tanggal
                </Label>
                <Input
                  id="sys-snap-to"
                  data-testid="system-support-snapshot-to"
                  type="date"
                  className="h-8 w-40"
                  value={snapTo}
                  min={snapFrom || undefined}
                  disabled={!includeSnapshot || busy}
                  onChange={(e) => {
                    setSnapTo(e.target.value)
                    setSnapshotConfirm(false)
                  }}
                />
              </div>
              <p className="text-muted-foreground pb-1.5 text-xs">Bawaan 90 hari terakhir, maksimal {SNAPSHOT_MAX_DAYS} hari.</p>
            </div>
            {snapshotConfirm ? (
              <div role="alert" data-testid="system-support-snapshot-confirm" className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
                <p>
                  Paket akan memuat <strong>nota, retur/void, kas laci, shift, jurnal, dan mutasi Kas &amp; Bank</strong> tanggal {snapFrom} s/d {snapTo}. Nama,
                  telepon, alamat, email, nomor identitas, PIN, token, dan kunci lisensi <strong>tidak disertakan</strong>. Kirim hanya ke teknisi Anda.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" data-testid="system-support-snapshot-go" disabled={busy} onClick={() => void exportSupport()}>
                    <DownloadIcon className="size-3.5" />
                    Unduh paket + snapshot
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setSnapshotConfirm(false)}>
                    Batal
                  </Button>
                </div>
              </div>
            ) : null}
          </div>

          {(busy || phaseLabel) && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="flex items-center gap-2 font-medium">
                  {busy ? <Loader2Icon className="size-3.5 animate-spin text-sky-600" /> : <CheckCircle2Icon className="size-3.5 text-emerald-600" />}
                  {phaseLabel}
                </span>
                <span className="text-muted-foreground tabular-nums">{progress}%</span>
              </div>
              <Progress value={progress} className="h-2" />
            </div>
          )}

          {done && steps.length > 0 ? (
            <div
              role="status"
              data-testid="system-check-summary"
              data-status={worst}
              className={`rounded-xl border px-4 py-3 text-sm font-medium ${SUMMARY_STYLE[worst]}`}
            >
              <p>{summaryText(steps)}</p>
              {(duringRunAutoFixed > 0 || autoFixedCount > 0) && (
                <p className="mt-1 flex items-center gap-1.5 text-xs font-normal opacity-90">
                  <WrenchIcon className="size-3.5" />
                  {duringRunAutoFixed + autoFixedCount} perbaikan aman sudah diterapkan otomatis.
                </p>
              )}
            </div>
          ) : null}

          {needsOwnerAction.length > 0 ? (
            <div className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4" data-testid="system-owner-actions">
              <div>
                <p className="text-sm font-semibold">Perlu tindakan Anda ({needsOwnerAction.length})</p>
                <p className="text-muted-foreground text-xs">Perbaikan berisiko — konfirmasi dengan PIN pemilik.</p>
              </div>
              <ul className="space-y-2">
                {needsOwnerAction.map((step) => (
                  <li key={step.id} className="flex flex-col gap-2 rounded-lg border bg-background/80 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{step.title}</p>
                      <p className="text-muted-foreground text-xs break-words">{step.message}</p>
                    </div>
                    {step.fix ? (
                      <Button
                        type="button"
                        size="sm"
                        className="shrink-0"
                        data-testid={`system-fix-${step.fix.action}`}
                        disabled={busy}
                        onClick={() => void openFix(step, step.fix as StepFix)}
                      >
                        {step.fix.label}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {remainingSafe.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/30 bg-sky-500/5 px-4 py-3">
              <p className="text-sm">
                Masih ada <strong>{remainingSafe.length}</strong> perbaikan aman yang belum diterapkan.
              </p>
              <Button type="button" size="sm" disabled={busy} onClick={() => void run({ applySafe: true })} data-testid="system-apply-safe">
                <WrenchIcon className="size-3.5" />
                Perbaiki sekarang
              </Button>
            </div>
          ) : null}

          <ul className="divide-y overflow-hidden rounded-xl border" data-testid="system-check-steps">
            {steps.map((step) => (
              <li
                key={step.id}
                className={cn(
                  "flex gap-3 px-3 py-2.5 sm:px-4",
                  step.status === "error" && "bg-red-500/[0.04]",
                  step.status === "warn" && "bg-amber-500/[0.04]",
                  step.status === "ok" && step.autoFixed && "bg-emerald-500/[0.04]",
                )}
                data-testid={`system-step-${step.id}`}
                data-status={step.status}
              >
                <div className="pt-0.5">
                  <StepIcon status={step.status} />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-sm font-medium">{step.title}</p>
                  <p className="text-muted-foreground text-sm break-words">{step.message}</p>
                  {step.autoFixed ? (
                    <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">✓ Diperbaiki otomatis: {step.autoFixed}</p>
                  ) : null}
                  {step.fix && done && !step.fix.needsPin && step.fix.action !== "restore" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-testid={`system-fix-${step.fix.action}`}
                      disabled={busy}
                      onClick={() => void openFix(step, step.fix as StepFix)}
                    >
                      {step.fix.label}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
            {busy && steps.length === 0 ? (
              <li className="text-muted-foreground flex items-center gap-2 px-4 py-6 text-sm">
                <Loader2Icon className="size-4 animate-spin" />
                Menyiapkan pemeriksaan…
              </li>
            ) : null}
          </ul>

          {pendingFix ? (
            <div className="space-y-3 rounded-xl border border-amber-500/50 bg-amber-500/5 p-4" data-testid="system-fix-confirm">
              <p className="text-sm font-medium">Konfirmasi: {pendingFix.fix.label}</p>
              {pendingFix.fix.action === "restore" ? (
                <div className="grid gap-1.5">
                  <Label htmlFor="sys-restore">Pilih backup sehat</Label>
                  <select
                    id="sys-restore"
                    data-testid="system-restore-select"
                    className="border-input bg-background h-10 rounded-md border px-2 text-sm"
                    value={restoreName}
                    onChange={(e) => setRestoreName(e.target.value)}
                  >
                    {backups.map((b) => (
                      <option key={b.name} value={b.name}>
                        {b.name} · {formatTanggal(b.modifiedAt)}
                      </option>
                    ))}
                  </select>
                  <p className="text-muted-foreground text-xs">
                    Data setelah jam backup akan hilang dari PC master (penjualan dari PC kasir yang masih di antrean tetap
                    terkirim ulang). Kondisi sekarang disimpan dulu sebagai cadangan pre_restore.
                  </p>
                </div>
              ) : null}
              <div className="grid max-w-xs gap-1.5">
                <Label htmlFor="sys-confirm-pin">Ketik ulang PIN pemilik</Label>
                <Input
                  id="sys-confirm-pin"
                  data-testid="system-confirm-pin"
                  type="password"
                  inputMode="numeric"
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  className="h-11 tracking-[0.35em]"
                />
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  data-testid="system-fix-apply"
                  disabled={busy || confirmPin.length < 4}
                  onClick={() => void applyFix(pendingFix.fix, confirmPin)}
                >
                  {busy ? <Loader2Icon className="size-4 animate-spin" /> : null}
                  Lanjutkan perbaikan
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setPendingFix(null)}>
                  Batal
                </Button>
              </div>
            </div>
          ) : null}

          {role === "master" && authed ? (
            <div
              className={cn(
                "grid max-w-xl gap-3 rounded-md border p-3",
                syncLogRows != null && syncLogRows > 100_000 && "border-amber-500/40 bg-amber-500/5",
              )}
              data-testid="system-prune-sync-log"
            >
              <div className="flex items-start gap-2">
                <Trash2Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-medium">Pangkas riwayat sync (sync_log)</p>
                  <p className="text-muted-foreground text-xs">
                    {syncLogRows != null
                      ? `Baris sync_log tersimpan: ${syncLogRows.toLocaleString("id-ID")}`
                      : "Ukuran sync_log belum terbaca"}
                    {dbBytes != null ? ` · database ${formatDbSize(dbBytes)}` : ""}
                    . Backup otomatis sudah memangkas; tombol ini untuk bersihkan manual jika PC terasa lambat.
                  </p>
                </div>
              </div>
              {!pruneConfirm ? (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="grid gap-1">
                    <Label htmlFor="sys-prune-keep">Simpan baris terbaru</Label>
                    <Input
                      id="sys-prune-keep"
                      data-testid="system-prune-keep"
                      type="number"
                      min={10_000}
                      step={10_000}
                      className="h-9 w-36"
                      value={pruneKeepRows}
                      onChange={(e) => setPruneKeepRows(Math.max(10_000, Number(e.target.value) || 100_000))}
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="system-prune-open"
                    disabled={busy}
                    onClick={() => setPruneConfirm(true)}
                  >
                    <Trash2Icon className="size-3.5" />
                    Pangkas sekarang
                  </Button>
                </div>
              ) : (
                <div className="space-y-2 rounded-md border border-amber-500/40 bg-background/80 p-3">
                  <p className="text-sm">
                    Hapus baris sync_log lama, simpan ~{pruneKeepRows.toLocaleString("id-ID")} terbaru? Kasir yang
                    tertinggal jauh akan sync ulang penuh — aman tapi sedikit lebih lama.
                  </p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      data-testid="system-prune-confirm"
                      disabled={busy}
                      onClick={() => void runPruneSyncLog()}
                    >
                      {busy ? <Loader2Icon className="size-4 animate-spin" /> : <Trash2Icon className="size-3.5" />}
                      Ya, pangkas
                    </Button>
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setPruneConfirm(false)}>
                      Batal
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {role === "master" && !emergency ? (
            <div className="grid max-w-xl gap-1.5 rounded-md border p-3">
              <Label htmlFor="sys-extra">Folder backup tambahan (flashdisk / drive lain)</Label>
              <div className="flex gap-2">
                <Input id="sys-extra" data-testid="system-extra-dir" placeholder={"mis. E:\\ atau D:\\Backup"} value={extraDir} onChange={(e) => setExtraDir(e.target.value)} />
                <Button type="button" variant="outline" onClick={() => void saveExtraDir()}>
                  Simpan
                </Button>
              </div>
              <p className="text-muted-foreground text-xs">
                Backup harian otomatis juga disalin ke sini. Kosongkan lalu Simpan untuk mematikan.
              </p>
            </div>
          ) : null}

          {role === "master" && emergency && done ? (
            <details className="rounded-xl border px-4 py-3">
              <summary className="cursor-pointer text-sm font-medium">Pengaturan backup tambahan</summary>
              <div className="mt-3 grid gap-1.5">
                <Label htmlFor="sys-extra">Folder backup tambahan (flashdisk / drive lain)</Label>
                <div className="flex gap-2">
                  <Input id="sys-extra" data-testid="system-extra-dir" placeholder={"mis. E:\\ atau D:\\Backup"} value={extraDir} onChange={(e) => setExtraDir(e.target.value)} />
                  <Button type="button" variant="outline" onClick={() => void saveExtraDir()}>
                    Simpan
                  </Button>
                </div>
                <p className="text-muted-foreground text-xs">Backup harian otomatis juga disalin ke sini.</p>
              </div>
            </details>
          ) : null}

          {emergency && done && worst === "ok" ? (
            <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-muted-foreground text-sm">Sistem siap. Anda bisa kembali masuk dan memakai toko.</p>
              <Button asChild className="sm:w-auto">
                <a href="/login">Kembali ke halaman masuk</a>
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}
