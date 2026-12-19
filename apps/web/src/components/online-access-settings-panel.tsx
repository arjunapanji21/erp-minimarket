"use client"

import { useEffect, useMemo, useState } from "react"
import { encode } from "uqr"
import { toast } from "sonner"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Switch } from "@starter/ui/switch"
import { getSession } from "@/lib/auth"
import { useTx } from "@/lib/i18n"
import { isManagerRoleName } from "@/lib/lan-user-session"
import { isDesktopRuntime } from "@/lib/save-blob"
import {
  formatActivationInput,
  isCompleteActivationCode,
  presentStatus,
  publishTunnelReport,
  shopHost,
  subscribeTunnelStatus,
  tunnelActivate,
  tunnelDeactivate,
  tunnelErrorMessage,
  tunnelSetEnabled,
  tunnelTest,
  type StatusTone,
  type TunnelReport,
  type TunnelTestResult,
} from "@/lib/tunnel"

const TONE_CLASS: Record<StatusTone, string> = {
  ok: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  warn: "bg-amber-500/15 text-amber-800 dark:text-amber-200",
  bad: "bg-red-500/15 text-red-700 dark:text-red-300",
  muted: "bg-muted text-muted-foreground",
}

type Props = {
  /** Buka tab "Peran LAN" (daftar perangkat). */
  onOpenLanTab?: () => void
}

/**
 * Pengaturan → Akses Online (#84). Hanya PC master di aplikasi desktop.
 * Rahasia (token) tidak pernah sampai ke UI: aplikasi desktop menyimpannya terenkripsi.
 */
export function OnlineAccessSettingsPanel({ onOpenLanTab }: Props) {
  const tx = useTx()
  const desktop = isDesktopRuntime()
  const canManage = isManagerRoleName(getSession()?.role)
  const [report, setReport] = useState<TunnelReport | null>(null)
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState<null | "activate" | "toggle" | "test" | "remove">(null)
  const [error, setError] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<TunnelTestResult | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)

  useEffect(() => {
    if (!desktop) return
    return subscribeTunnelStatus(setReport)
  }, [desktop])

  const view = presentStatus(report?.status)
  const url = report?.activated ? report.publicUrl : null
  const qr = useMemo(() => (url ? encode(url) : null), [url])

  async function run<T>(kind: NonNullable<typeof busy>, task: () => Promise<T>): Promise<T | null> {
    setBusy(kind)
    setError(null)
    try {
      return await task()
    } catch (e) {
      const message = tunnelErrorMessage(e)
      setError(message)
      toast.error(message)
      return null
    } finally {
      setBusy(null)
    }
  }

  async function activate() {
    if (!canManage || !isCompleteActivationCode(code)) return
    const next = await run("activate", () => tunnelActivate(code))
    if (next) {
      setReport(next)
      publishTunnelReport(next)
      setCode("")
      toast.success(tx("Online access activated", "Akses online diaktifkan"))
    }
  }

  async function toggle(enabled: boolean) {
    if (!canManage) return
    const next = await run("toggle", () => tunnelSetEnabled(enabled))
    if (next) {
      setReport(next)
      publishTunnelReport(next)
      setTestResult(null)
    }
  }

  async function test() {
    const result = await run("test", () => tunnelTest())
    if (result) setTestResult(result)
  }

  async function remove() {
    if (!canManage) return
    const next = await run("remove", () => tunnelDeactivate())
    setConfirmRemove(false)
    if (next) {
      setReport(next)
      publishTunnelReport(next)
      setTestResult(null)
      toast.success(tx("Activation removed from this PC", "Aktivasi dihapus dari PC ini"))
    }
  }

  async function copyUrl() {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      toast.success(tx("URL copied", "URL disalin"))
    } catch {
      toast.message(url)
    }
  }

  if (!desktop) {
    return (
      <p className="text-sm text-muted-foreground">
        {tx(
          "Online access is configured on the master PC desktop app.",
          "Akses online diatur di aplikasi desktop PC master.",
        )}
      </p>
    )
  }

  if (report && !report.available) {
    return (
      <p className="text-sm text-muted-foreground">
        {tx(
          "Online access is only available on the master PC with the bundled tunnel component.",
          "Akses online hanya tersedia di PC master dengan komponen tunnel bawaan.",
        )}
      </p>
    )
  }

  return (
    <div className="grid gap-4" data-testid="online-access-panel">
      <div className="grid gap-3 rounded-lg border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-1">
            <Label>{tx("Online access", "Akses online")}</Label>
            <p className="text-xs text-muted-foreground">
              {tx(
                "Open this store's ERP from a phone or laptop anywhere, through a secure outbound connection from this PC. No router or firewall changes needed.",
                "Buka ERP toko ini dari HP atau laptop di mana saja lewat koneksi keluar yang aman dari PC ini. Tanpa ubah router atau firewall.",
              )}
            </p>
          </div>
          <span
            data-testid="online-status"
            data-status={report?.status ?? "disabled"}
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${TONE_CLASS[view.tone]}`}
            role="status"
            aria-live="polite"
          >
            <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
            {tx(view.en, view.id)}
          </span>
        </div>

        {report?.lastError ? (
          <p className="rounded-md border border-amber-500/30 bg-amber-500/5 p-2 text-xs" data-testid="online-last-error">
            {report.lastError}
          </p>
        ) : null}
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        {!canManage ? (
          <p className="text-xs text-muted-foreground">
            {tx(
              "Only owner/admin/manager can change online access.",
              "Hanya owner/admin/manager yang dapat mengubah akses online.",
            )}
          </p>
        ) : null}

        {!report?.activated ? (
          <div className="grid gap-2">
            <Label htmlFor="online-activation-code" className="text-xs">
              {tx("Activation code", "Kode aktivasi")}
            </Label>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="online-activation-code"
                className="max-w-xs font-mono tracking-widest"
                value={code}
                onChange={(e) => setCode(formatActivationInput(e.target.value))}
                placeholder="XXXX-XXXX-XXXX-XXXX"
                autoComplete="off"
                spellCheck={false}
                disabled={!canManage || busy !== null}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void activate()
                }}
              />
              <Button
                type="button"
                size="sm"
                disabled={!canManage || busy !== null || !isCompleteActivationCode(code)}
                onClick={() => void activate()}
              >
                {busy === "activate" ? tx("Activating…", "Mengaktifkan…") : tx("Activate", "Aktifkan")}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {tx(
                "Get a one-time activation code from your LUNAKERAS vendor (valid 24 hours). Needs internet on this PC.",
                "Minta kode aktivasi sekali pakai ke vendor LUNAKERAS (berlaku 24 jam). PC ini harus terhubung internet.",
              )}
            </p>
          </div>
        ) : (
          <div className="grid gap-3">
            <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
              <Label htmlFor="online-toggle" className="text-sm">
                {tx("Enable online access", "Aktifkan akses online")}
              </Label>
              <Switch
                id="online-toggle"
                checked={report.enabled}
                disabled={!canManage || busy !== null}
                onCheckedChange={(checked) => void toggle(checked)}
                aria-label={tx("Enable online access", "Aktifkan akses online")}
              />
            </div>

            {url ? (
              <div className="flex flex-wrap items-start gap-4">
                {qr && report.enabled ? (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox={`0 0 ${qr.size} ${qr.size}`}
                    className="size-32 shrink-0 rounded-md border bg-white p-1"
                    role="img"
                    aria-label={tx("QR code for the store address", "Kode QR alamat toko")}
                  >
                    <rect width={qr.size} height={qr.size} fill="#fff" />
                    {qr.data.map((row, y) =>
                      row.map((cell, x) =>
                        cell ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#000" /> : null,
                      ),
                    )}
                  </svg>
                ) : null}
                <div className="grid min-w-0 flex-1 gap-2">
                  <Label className="text-xs">{tx("Store address", "Alamat toko")}</Label>
                  <code className="break-all rounded-md bg-muted px-2 py-1.5 font-mono text-xs" data-testid="online-url">
                    {url}
                  </code>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => void copyUrl()}>
                      {tx("Copy URL", "Salin URL")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy !== null || report.status === "disabled"}
                      onClick={() => void test()}
                    >
                      {busy === "test" ? tx("Testing…", "Menguji…") : tx("Test connection", "Tes koneksi")}
                    </Button>
                  </div>
                  {testResult ? (
                    <p className={`text-xs ${testResult.ok ? "text-emerald-700 dark:text-emerald-300" : "text-amber-800 dark:text-amber-200"}`} data-testid="online-test-result">
                      {testResult.ok
                        ? tx(
                            `Reachable from the internet (${testResult.latencyMs ?? "?"} ms).`,
                            `Terjangkau dari internet (${testResult.latencyMs ?? "?"} ms).`,
                          )
                        : testResult.message}
                    </p>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    {tx("Address", "Alamat")}: <span className="font-mono">{shopHost(url)}</span>
                  </p>
                </div>
              </div>
            ) : null}

            {canManage ? (
              confirmRemove ? (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-xs">
                  <span className="flex-1">
                    {tx(
                      "Remove activation from this PC? Online access stops. You will need a new code to enable it again.",
                      "Hapus aktivasi dari PC ini? Akses online berhenti. Anda butuh kode baru untuk mengaktifkannya lagi.",
                    )}
                  </span>
                  <Button type="button" size="sm" variant="destructive" disabled={busy !== null} onClick={() => void remove()}>
                    {busy === "remove" ? tx("Removing…", "Menghapus…") : tx("Yes, remove", "Ya, hapus")}
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setConfirmRemove(false)}>
                    {tx("Cancel", "Batal")}
                  </Button>
                </div>
              ) : (
                <div>
                  <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => setConfirmRemove(true)}>
                    {tx("Remove activation", "Hapus aktivasi")}
                  </Button>
                </div>
              )
            ) : null}
          </div>
        )}
      </div>

      <div className="grid gap-2 rounded-lg border p-3 text-sm">
        <div className="flex items-center gap-2">
          <Label>{tx("Before you use it", "Sebelum dipakai")}</Label>
          <Badge variant="secondary">{tx("Important", "Penting")}</Badge>
        </div>
        <ul className="list-disc space-y-1.5 pl-5 text-xs text-muted-foreground">
          <li>
            {tx(
              "Use a strong password for owner/admin/manager accounts — the store address is reachable from the internet.",
              "Pakai kata sandi yang kuat untuk akun owner/admin/manager — alamat toko dapat dijangkau dari internet.",
            )}
          </li>
          <li>
            {tx(
              "A phone only needs the store address and a login. Any role (cashier, manager, owner) can sign in; the session stays until you sign out or revoke the device in Settings → LAN role.",
              "HP cukup membuka alamat toko lalu login. Semua peran (kasir, manajer, pemilik) boleh masuk; sesi tersimpan sampai keluar sendiri atau perangkatnya dicabut di Pengaturan → Peran LAN.",
            )}{" "}
            {onOpenLanTab ? (
              <button type="button" className="font-medium text-foreground underline underline-offset-2" onClick={onOpenLanTab}>
                {tx("Open LAN role settings", "Buka pengaturan Peran LAN")}
              </button>
            ) : null}
          </li>
          <li>
            {tx(
              "POS and the store LAN keep working if the internet goes down; only online access pauses and reconnects by itself.",
              "POS dan LAN toko tetap jalan bila internet putus; hanya akses online yang berhenti sementara dan tersambung lagi otomatis.",
            )}
          </li>
          <li>
            {tx(
              "Keep this PC on. Emergency tools, factory reset and migration are never available over online access.",
              "Biarkan PC ini menyala. Menu darurat, factory reset, dan migrasi tidak pernah tersedia lewat akses online.",
            )}
          </li>
        </ul>
      </div>
    </div>
  )
}
