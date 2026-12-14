"use client"

import { useEffect, useState, type FormEvent } from "react"
import { Link, Navigate, useNavigate } from "react-router-dom"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { useTx } from "@/lib/i18n"
import {
  isBrowserServerOnly,
  loadLanDeviceToken,
  pairBrowserDevice,
  syncBrowserDeviceSession,
} from "@/lib/lan-role-store"
import { markSlaveSetupCompleted } from "@/lib/setup-store"

/** Pairing sekali untuk HP/laptop server-only (#68) — hanya kode klaim. */
export function BrowserPairPage() {
  const tx = useTx()
  const navigate = useNavigate()
  const [claimCode, setClaimCode] = useState("")
  const [busy, setBusy] = useState(false)
  const [restoring, setRestoring] = useState(() => isBrowserServerOnly() && !loadLanDeviceToken())

  // #79 Safari: the browser may still be paired (master cookie) even though localStorage
  // was wiped — restore silently before asking for a claim code.
  useEffect(() => {
    if (!restoring) return
    let cancelled = false
    void syncBrowserDeviceSession().then((result) => {
      if (cancelled) return
      // Full reload so boot re-enables hydration with the restored token.
      if (result === "restored") window.location.replace("/login")
      else setRestoring(false)
    })
    return () => {
      cancelled = true
    }
  }, [restoring])

  if (!isBrowserServerOnly()) {
    return <Navigate to="/login" replace />
  }
  if (loadLanDeviceToken()) {
    return <Navigate to="/login" replace />
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (claimCode.trim().length !== 6) {
      toast.error(
        tx(
          "Enter the 6-character claim code from the master PC",
          "Masukkan kode klaim 6 karakter dari PC master",
        ),
      )
      return
    }
    setBusy(true)
    try {
      const data = await pairBrowserDevice({ claimCode })
      markSlaveSetupCompleted(false)
      toast.success(
        tx(
          `Paired · register ${data.registerCode}`,
          `Terpasang · register ${data.registerCode}`,
        ),
      )
      navigate("/login", { replace: true })
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : tx("Pairing failed", "Pairing gagal"),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-svh flex-col items-center justify-center bg-muted/30 p-4">
      <form
        onSubmit={(e) => void onSubmit(e)}
        className="w-full max-w-md space-y-4 rounded-xl border bg-background p-6 shadow-sm"
      >
        <div className="space-y-1">
          <h1 className="text-lg font-semibold tracking-tight">
            {tx("Pair this browser", "Pasangkan browser ini")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {tx(
              "Enter only the claim code from the master PC (Settings → LAN role). The device name was set when the register was issued.",
              "Cukup masukkan kode klaim dari PC master (Pengaturan → Peran LAN). Nama perangkat sudah diisi saat register diterbitkan.",
            )}
          </p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="browser-claim-code">
            {tx("Claim code", "Kode klaim")}
          </Label>
          <Input
            id="browser-claim-code"
            value={claimCode}
            onChange={(e) =>
              setClaimCode(
                e.target.value
                  .toUpperCase()
                  .replace(/[^A-Z0-9]/g, "")
                  .slice(0, 6),
              )
            }
            className="font-mono tracking-[0.35em]"
            autoComplete="off"
            inputMode="text"
            maxLength={6}
            placeholder="A1B2C3"
            autoFocus
          />
        </div>
        <Button type="submit" className="w-full" disabled={busy || restoring || claimCode.length !== 6}>
          {restoring
            ? tx("Checking this browser…", "Memeriksa browser ini…")
            : busy
              ? tx("Pairing…", "Memasangkan…")
              : tx("Pair device", "Pasangkan perangkat")}
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          {tx("Already paired?", "Sudah dipasangkan?")}{" "}
          <Link to="/login" className="underline underline-offset-2">
            {tx("Go to login", "Ke login")}
          </Link>
        </p>
      </form>
    </div>
  )
}
