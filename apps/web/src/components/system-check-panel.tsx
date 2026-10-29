"use client"

import { useCallback, useMemo, useState } from "react"
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  CircleDashedIcon,
  DownloadIcon,
  Loader2Icon,
  RotateCcwIcon,
  StethoscopeIcon,
  XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Progress } from "@starter/ui/progress"
import { Separator } from "@starter/ui/separator"
import { resolveLanDeviceRole } from "@/lib/lan-role-store"
import {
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
  requeuePosDeadLetters,
  saveBlob,
  SystemApi,
  SystemApiError,
  type BackupFile,
} from "@/lib/system-check"
import { formatTanggal } from "@/lib/format-date"

/** Perkiraan jumlah langkah untuk progress bar. */
const EXPECTED_STEPS = 11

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
  const [steps, setSteps] = useState<CheckStep[]>([])
  const [done, setDone] = useState(false)
  const [confirmPin, setConfirmPin] = useState("")
  const [pendingFix, setPendingFix] = useState<{ step: CheckStep; fix: StepFix } | null>(null)
  const [backups, setBackups] = useState<BackupFile[]>([])
  const [restoreName, setRestoreName] = useState("")
  const [extraDir, setExtraDir] = useState("")

  const run = useCallback(async () => {
    if (!api) return
    setBusy(true)
    setDone(false)
    setSteps([])
    try {
      const final = await runSystemCheck(buildDeps(api, licence), setSteps)
      setSteps(final)
      try {
        await api.report(final)
      } catch {
        /* laporan best-effort */
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
      setDone(true)
    }
  }, [api, licence])

  async function start() {
    if (!api) return
    setBusy(true)
    try {
      const who = await api.auth(username.trim(), pin)
      setAuthed(who.username)
      setPin("")
      if (role === "master") {
        api.settings().then((s) => setExtraDir(s.extraBackupDir ?? "")).catch(() => undefined)
      }
      setBusy(false)
      await run()
    } catch (error) {
      setBusy(false)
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
    try {
      if (fix.action === "restore") {
        if (!restoreName) throw new Error("Pilih file backup dulu")
        const out = await api.restore(restoreName, ownerPin ?? "")
        toast.success(`Database dipulihkan dari ${out.restoredFrom}. Kondisi sebelumnya disimpan sebagai ${out.preRestore}.`)
      } else if (fix.action === "reconcile") {
        const out = await api.reconcile(true, ownerPin)
        toast.success(`Kartu stok ${Number(out.applied ?? 0)} barang dilengkapi`)
      } else if (fix.action === "clock-ack") {
        await api.clockAck()
        toast.success("Jam ditandai sudah benar")
      } else if (fix.action === "backup") {
        const b = await api.backup()
        toast.success(`Backup dibuat: ${b.name}`)
      } else if (fix.action === "requeue") {
        const n = requeuePosDeadLetters()
        toast.success(`${n} transaksi dimasukkan lagi ke antrean kirim`)
      } else if (fix.action === "restart-service" && isDesktopRuntime()) {
        const { invoke } = await import("@tauri-apps/api/core")
        await invoke("restart_sidecar")
        toast.success("Layanan dijalankan ulang")
      }
      setPendingFix(null)
      setBusy(false)
      await run()
    } catch (error) {
      setBusy(false)
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  async function exportSupport() {
    if (!api) return
    setBusy(true)
    try {
      const out = await api.supportBundle(
        clientInfo({ lastCheck: steps.map(({ id, status, message, autoFixed }) => ({ id, status, message, autoFixed })) }),
      )
      const where = await saveBlob(out.blob, out.fileName)
      toast.success(`Paket support disimpan: ${where}. Kirim file ini ke teknisi (tidak berisi PIN, kata sandi, atau kunci lisensi).`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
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
    return <p className="text-muted-foreground text-sm">Alamat PC master belum diatur di perangkat ini.</p>
  }

  const worst = worstStatus(steps)
  const progress = done ? 100 : Math.min(95, Math.round((steps.length / EXPECTED_STEPS) * 100))

  return (
    <div className="space-y-5" data-testid="system-check-panel">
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
          {emergency ? " · mode darurat" : ""}
        </p>
      </div>
      <Separator />

      {!authed ? (
        <form
          className="grid max-w-sm gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void start()
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="sys-owner">Nama pengguna pemilik/admin</Label>
            <Input id="sys-owner" data-testid="system-check-username" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="sys-pin">PIN</Label>
            <Input
              id="sys-pin"
              data-testid="system-check-pin"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
            />
          </div>
          <Button type="submit" data-testid="system-check-start" disabled={busy || !username.trim() || pin.length < 4}>
            {busy ? <Loader2Icon className="size-4 animate-spin" /> : <StethoscopeIcon className="size-4" />}
            Mulai Cek &amp; Perbaiki
          </Button>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">Pemilik: {authed}</Badge>
            <Button type="button" size="sm" variant="outline" data-testid="system-check-rerun" disabled={busy} onClick={() => void run()}>
              <RotateCcwIcon className="size-3.5" />
              Cek ulang
            </Button>
            <Button type="button" size="sm" variant="outline" data-testid="system-check-support" disabled={busy} onClick={() => void exportSupport()}>
              <DownloadIcon className="size-3.5" />
              Ekspor paket support
            </Button>
          </div>
          <Progress value={progress} />
          {done && steps.length > 0 ? (
            <div role="status" data-testid="system-check-summary" data-status={worst} className={`rounded-md border px-3 py-2 text-sm font-medium ${SUMMARY_STYLE[worst]}`}>
              {summaryText(steps)}
            </div>
          ) : null}
          <ul className="divide-y rounded-md border" data-testid="system-check-steps">
            {steps.map((step) => (
              <li key={step.id} className="flex gap-3 px-3 py-2" data-testid={`system-step-${step.id}`} data-status={step.status}>
                <div className="pt-0.5">
                  <StepIcon status={step.status} />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-sm font-medium">{step.title}</p>
                  <p className="text-muted-foreground text-sm break-words">{step.message}</p>
                  {step.autoFixed ? <p className="text-xs text-emerald-700 dark:text-emerald-400">✓ Diperbaiki otomatis: {step.autoFixed}</p> : null}
                  {step.fix && done ? (
                    <Button
                      type="button"
                      size="sm"
                      variant={step.status === "error" ? "default" : "outline"}
                      data-testid={`system-fix-${step.fix.action}`}
                      disabled={busy}
                      onClick={() => void openFix(step, step.fix as StepFix)}
                    >
                      {step.fix.label}
                      {step.fix.needsPin ? " (PIN pemilik)" : ""}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>

          {pendingFix ? (
            <div className="space-y-3 rounded-md border border-amber-500/50 p-3" data-testid="system-fix-confirm">
              <p className="text-sm font-medium">Konfirmasi: {pendingFix.fix.label}</p>
              {pendingFix.fix.action === "restore" ? (
                <div className="grid gap-1.5">
                  <Label htmlFor="sys-restore">Pilih backup sehat</Label>
                  <select
                    id="sys-restore"
                    data-testid="system-restore-select"
                    className="border-input bg-background h-9 rounded-md border px-2 text-sm"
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
                  Lanjutkan
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setPendingFix(null)}>
                  Batal
                </Button>
              </div>
            </div>
          ) : null}

          {role === "master" ? (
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
        </div>
      )}
    </div>
  )
}
