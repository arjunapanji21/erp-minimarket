"use client"

import { useState, type FormEvent } from "react"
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
} from "@/lib/lan-role-store"
import { markSlaveSetupCompleted } from "@/lib/setup-store"

/** Pairing sekali untuk HP/laptop server-only (#68). */
export function BrowserPairPage() {
  const tx = useTx()
  const navigate = useNavigate()
  const [claimCode, setClaimCode] = useState("")
  const [name, setName] = useState("Browser SO")
  const [busy, setBusy] = useState(false)

  if (!isBrowserServerOnly()) {
    return <Navigate to="/login" replace />
  }
  if (loadLanDeviceToken()) {
    return <Navigate to="/login" replace />
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (!claimCode.trim()) {
      toast.error(
        tx(
          "Enter the claim code from the master PC",
          "Masukkan kode klaim dari PC master",
        ),
      )
      return
    }
    setBusy(true)
    try {
      const data = await pairBrowserDevice({ claimCode, name })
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
              "Ask an admin on the master PC (Settings → LAN role) for a browser claim code. The register stays fixed after refresh.",
              "Minta admin di PC master (Pengaturan → Peran LAN) untuk kode klaim browser. Kode register tetap setelah refresh.",
            )}
          </p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="browser-device-name">
            {tx("Device name", "Nama perangkat")}
          </Label>
          <Input
            id="browser-device-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="off"
          />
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
          />
        </div>
        <Button type="submit" className="w-full" disabled={busy}>
          {busy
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
