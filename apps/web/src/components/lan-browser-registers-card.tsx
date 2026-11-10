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
  createBrowserRegister,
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

/** Master: terbitkan register tetap + klaim untuk browser server-only (#68). */
export function LanBrowserRegistersCard() {
  const tx = useTx()
  const canManage = isManagerRoleName(getSession()?.role)
  const [rows, setRows] = useState<BrowserRegisterInfo[]>([])
  const [label, setLabel] = useState("")
  const [busy, setBusy] = useState(false)
  const [issued, setIssued] = useState<BrowserRegisterIssue | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [authOpen, setAuthOpen] = useState(false)
  const [authBusy, setAuthBusy] = useState(false)
  const [pendingLabel, setPendingLabel] = useState<string | undefined>(undefined)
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

  function openManagerAuth(labelValue?: string) {
    setPendingLabel(labelValue)
    setAuthOpen(true)
  }

  async function issue() {
    if (!canManage) return
    setBusy(true)
    try {
      // Sesi Nest manager sudah ada → langsung terbitkan.
      if (hasManagerLanSession()) {
        setLanSessionReady(true)
        try {
          await doIssue()
          return
        } catch (e) {
          // Token perangkat diganti / sesi basi → minta login ulang ke sidecar.
          if (!isMissingUserSessionError(e)) throw e
          setLanSessionReady(false)
        }
      } else {
        setLanSessionReady(false)
      }
      openManagerAuth(label.trim() || undefined)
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
      setBusy(true)
      try {
        await doIssue(pendingLabel)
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

  return (
    <div className="grid gap-3 rounded-lg border p-3" data-testid="lan-browser-registers">
      <div className="space-y-1">
        <Label>{tx("Browser registers", "Register browser")}</Label>
        <p className="text-xs text-muted-foreground">
          {tx(
            "Issue a fixed register + one-time claim code for a phone/laptop. Claim codes use strong randomness (not the cashier pairing code).",
            "Terbitkan register tetap + kode klaim sekali pakai untuk HP/laptop. Kode klaim memakai acak kuat (bukan kode pairing kasir).",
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
              <Badge
                variant={
                  row.status === "pending"
                    ? "secondary"
                    : row.status === "claimed"
                      ? "outline"
                      : "destructive"
                }
              >
                {row.status}
              </Badge>
            </li>
          ))
        )}
      </ul>

      <ManagerCredentialsDialog
        open={authOpen}
        onOpenChange={setAuthOpen}
        title={tx("Confirm manager login", "Konfirmasi login manager")}
        description={tx(
          "Issuing a browser register needs a Nest user session (owner/admin/manager), not only the device token. Enter the account password or PIN.",
          "Menerbitkan register browser membutuhkan sesi pengguna Nest (owner/admin/manager), bukan hanya token perangkat. Masukkan kata sandi atau PIN akun.",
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
