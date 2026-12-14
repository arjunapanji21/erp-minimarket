"use client"

import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import {
  ManagerCredentialsDialog,
  type ManagerCredentials,
} from "@/components/manager-credentials-dialog"
import { getSession } from "@/lib/auth"
import { useTx } from "@/lib/i18n"
import {
  cleanupBrowserRegisters,
  createBrowserRegister,
  deleteBrowserRegister,
  listBrowserRegisters,
  type BrowserRegisterInfo,
  type BrowserRegisterIssue,
} from "@/lib/lan-role-store"
import {
  establishManagerLanSession,
  hasManagerLanSession,
  isManagerRoleName,
  isMissingUserSessionError,
} from "@/lib/lan-user-session"

/** Action waiting for the manager login dialog. */
type PendingAction =
  | { kind: "issue"; label?: string }
  | { kind: "delete"; row: BrowserRegisterInfo }
  | { kind: "cleanup" }

/** Used, revoked or expired claim — removable by "Bersihkan". Active pending claims stay. */
function isStaleBrowserRegisterRow(row: BrowserRegisterInfo): boolean {
  return row.status === "claimed" || row.status === "revoked" || row.expired === true
}

/** Master: terbitkan register tetap + klaim untuk browser server-only (#68). */
export function LanBrowserRegistersCard() {
  const tx = useTx()
  const canManage = isManagerRoleName(getSession()?.role)
  const [rows, setRows] = useState<BrowserRegisterInfo[]>([])
  const [label, setLabel] = useState("")
  const [busy, setBusy] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [issued, setIssued] = useState<BrowserRegisterIssue | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [authOpen, setAuthOpen] = useState(false)
  const [authBusy, setAuthBusy] = useState(false)
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)
  const [lanSessionReady, setLanSessionReady] = useState(() => hasManagerLanSession())

  const refresh = useCallback(async () => {
    try {
      setRows(await listBrowserRegisters())
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  async function doIssue(labelValue?: string) {
    const next = await createBrowserRegister({
      label: (labelValue ?? label).trim() || undefined,
    })
    setIssued(next)
    setLabel("")
    toast.success(
      tx(
        `Register ${next.registerCode} issued — copy the claim code now`,
        `Register ${next.registerCode} diterbitkan — salin kode klaim sekarang`,
      ),
    )
    await refresh()
  }

  async function doDelete(row: BrowserRegisterInfo) {
    await deleteBrowserRegister(row.id)
    toast.success(
      tx(`Claim code ${row.registerCode} deleted`, `Kode klaim ${row.registerCode} dihapus`),
    )
    await refresh()
  }

  async function doCleanup() {
    const { removed } = await cleanupBrowserRegisters()
    toast.success(
      removed > 0
        ? tx(`${removed} unused claim codes removed`, `${removed} kode klaim tidak terpakai dihapus`)
        : tx("Nothing to clean up", "Tidak ada yang perlu dibersihkan"),
    )
    await refresh()
  }

  function runAction(action: PendingAction): Promise<void> {
    if (action.kind === "issue") return doIssue(action.label)
    if (action.kind === "delete") return doDelete(action.row)
    return doCleanup()
  }

  function openManagerAuth(action: PendingAction) {
    setPendingAction(action)
    setAuthOpen(true)
  }

  /** Runs right away with a manager session; otherwise asks for the manager login first. */
  async function withManagerSession(action: PendingAction) {
    // Sesi Nest manager sudah ada → langsung jalankan.
    if (hasManagerLanSession()) {
      setLanSessionReady(true)
      try {
        await runAction(action)
        return
      } catch (e) {
        // Token perangkat diganti / sesi basi → minta login ulang ke sidecar.
        if (!isMissingUserSessionError(e)) throw e
        setLanSessionReady(false)
      }
    } else {
      setLanSessionReady(false)
    }
    openManagerAuth(action)
  }

  async function issue() {
    if (!canManage) return
    setBusy(true)
    try {
      await withManagerSession({ kind: "issue", label: label.trim() || undefined })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function remove(row: BrowserRegisterInfo) {
    if (!canManage) return
    const active = row.status === "pending" && !row.expired
    const ok = window.confirm(
      active
        ? `Hapus kode klaim ${row.registerCode} (${row.label})? Kode yang belum dipakai ini langsung tidak berlaku.`
        : `Hapus kode klaim ${row.registerCode} (${row.label}) dari daftar? Perangkat yang sudah terpasang tidak ikut dicabut.`,
    )
    if (!ok) return
    setBusyId(row.id)
    try {
      await withManagerSession({ kind: "delete", row })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyId(null)
    }
  }

  async function cleanup() {
    if (!canManage) return
    setBusy(true)
    try {
      await withManagerSession({ kind: "cleanup" })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function onAuthConfirm(credentials: ManagerCredentials) {
    setAuthBusy(true)
    try {
      const result = await establishManagerLanSession(credentials)
      if (result === "rejected") {
        toast.error(
          tx("Invalid username/email or password.", "Username/email atau kata sandi salah."),
        )
        return
      }
      if (result === "not-manager") {
        toast.error(
          tx(
            "Owner/admin/manager account required.",
            "Diperlukan akun owner/admin/manager.",
          ),
        )
        return
      }
      if (result === "unreachable") {
        toast.error(
          tx(
            "Could not create a user session — is the Nest sidecar running on :8787?",
            "Tidak bisa membuat sesi pengguna — pastikan sidecar Nest berjalan di :8787.",
          ),
        )
        return
      }
      setLanSessionReady(true)
      setAuthOpen(false)
      const action = pendingAction
      setPendingAction(null)
      if (!action) return
      setBusy(true)
      try {
        await runAction(action)
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    } finally {
      setAuthBusy(false)
    }
  }

  async function copyClaim() {
    if (!issued?.claimCode) return
    try {
      await navigator.clipboard.writeText(issued.claimCode)
      toast.success(tx("Claim code copied", "Kode klaim disalin"))
    } catch {
      toast.message(issued.claimCode)
    }
  }

  const defaultLogin = getSession()?.email ?? ""
  const staleCount = rows.filter(isStaleBrowserRegisterRow).length

  return (
    <div className="grid gap-3 rounded-lg border p-3" data-testid="lan-browser-registers">
      <div className="space-y-1">
        <Label>{tx("Browser registers", "Register browser")}</Label>
        <p className="text-xs text-muted-foreground">
          {tx(
            "Issue a fixed register + one-time 6-character claim code (A–Z, 0–9) for a phone/laptop.",
            "Terbitkan register tetap + kode klaim 6 karakter (A–Z, 0–9) sekali pakai untuk HP/laptop.",
          )}
        </p>
        {canManage && !lanSessionReady ? (
          <p className="text-xs text-amber-800 dark:text-amber-200">
            {tx(
              "Nest user session not detected — you will be asked for owner/admin/manager password when issuing.",
              "Sesi pengguna Nest belum terdeteksi — Anda akan diminta kata sandi owner/admin/manager saat menerbitkan.",
            )}
          </p>
        ) : null}
      </div>

      {canManage ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="grid min-w-[12rem] flex-1 gap-1">
            <Label htmlFor="browser-reg-label" className="text-xs">
              {tx("Label (optional)", "Label (opsional)")}
            </Label>
            <Input
              id="browser-reg-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Tim SO 1"
            />
          </div>
          <Button type="button" size="sm" disabled={busy || authBusy} onClick={() => void issue()}>
            {busy
              ? tx("Issuing…", "Menerbitkan…")
              : tx("Issue register", "Terbitkan register")}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void refresh()}>
            {tx("Refresh", "Muat ulang")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || authBusy || staleCount === 0}
            onClick={() => void cleanup()}
            data-testid="browser-register-cleanup"
          >
            {tx(`Clean up (${staleCount})`, `Bersihkan (${staleCount})`)}
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {tx(
            "Owner/admin/manager login required to issue registers.",
            "Login owner/admin/manager diperlukan untuk menerbitkan register.",
          )}
        </p>
      )}

      {issued ? (
        <div className="space-y-2 rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm">
          <p>
            {tx("Register", "Register")}:{" "}
            <code className="font-mono font-semibold">{issued.registerCode}</code>
          </p>
          <p className="break-all">
            {tx("Claim code (show once)", "Kode klaim (sekali tampil)")}:{" "}
            <code className="font-mono tracking-wider">{issued.claimCode}</code>
          </p>
          <p className="text-xs text-muted-foreground">
            {tx("Valid until", "Berlaku sampai")}{" "}
            {new Date(issued.expiresAt).toLocaleString("id-ID", {
              timeZone: "Asia/Jakarta",
            })}{" "}
            WIB
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => void copyClaim()}>
            {tx("Copy claim code", "Salin kode klaim")}
          </Button>
        </div>
      ) : null}

      {error ? <p className="text-xs text-destructive">{error}</p> : null}

      <ul className="grid gap-1.5 text-sm">
        {rows.length === 0 ? (
          <li className="text-xs text-muted-foreground">
            {tx("No browser registers yet.", "Belum ada register browser.")}
          </li>
        ) : (
          rows.slice(0, 12).map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-2 py-1.5"
            >
              <span className="font-mono text-xs font-medium">{row.registerCode}</span>
              <span className="truncate text-xs text-muted-foreground">{row.label}</span>
              <span className="flex items-center gap-2">
                <Badge
                  variant={
                    row.expired
                      ? "outline"
                      : row.status === "pending"
                        ? "secondary"
                        : row.status === "claimed"
                          ? "outline"
                          : "destructive"
                  }
                >
                  {row.expired ? tx("expired", "kedaluwarsa") : row.status}
                </Badge>
                {canManage ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    disabled={busyId === row.id || authBusy}
                    onClick={() => void remove(row)}
                  >
                    {tx("Delete", "Hapus")}
                  </Button>
                ) : null}
              </span>
            </li>
          ))
        )}
      </ul>

      <ManagerCredentialsDialog
        open={authOpen}
        onOpenChange={setAuthOpen}
        title={tx("Confirm manager login", "Konfirmasi login manager")}
        description={tx(
          "Issuing or deleting browser registers needs a Nest user session (owner/admin/manager), not only the device token. Enter the account password or PIN.",
          "Menerbitkan atau menghapus register browser membutuhkan sesi pengguna Nest (owner/admin/manager), bukan hanya token perangkat. Masukkan kata sandi atau PIN akun.",
        )}
        confirmLabel={tx("Continue", "Lanjutkan")}
        busy={authBusy}
        defaultLogin={defaultLogin}
        contentTestId="browser-register-manager-auth"
        onConfirm={onAuthConfirm}
      />
    </div>
  )
}
