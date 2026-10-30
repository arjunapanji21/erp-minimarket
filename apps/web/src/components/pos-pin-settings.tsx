"use client"

import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { getSession } from "@/lib/auth"
import { useTx } from "@/lib/i18n"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { posMasterEnabled, registerUserOnMaster } from "@/lib/pos-master-sync"
import {
  hasPosPin,
  isPrivilegedRole,
  loadPosOperators,
  setPosPin,
  type PosOperator,
} from "@/lib/pos-security-store"

export type PosPinSettingsMode = "self" | "admin"

function resolveSelfOperator(operators: PosOperator[]): PosOperator | null {
  const session = getSession()
  if (!session) return null
  const email = (session.email ?? "").trim().toLowerCase()
  const name = (session.name ?? "").trim().toLowerCase()
  if (email) {
    const hit = operators.find((o) => o.email.trim().toLowerCase() === email)
    if (hit) return hit
  }
  const local = email.includes("@") ? email.split("@")[0]! : email
  if (local) {
    const hit = operators.find((o) => o.username === local)
    if (hit) return hit
  }
  if (name) {
    const hit = operators.find((o) => o.name.trim().toLowerCase() === name)
    if (hit) return hit
  }
  // Fallback: username dari email sesi bila belum ada di team list.
  if (local) {
    return {
      username: local,
      name: session.name || local,
      email: session.email ?? "",
      role: session.role ?? "cashier",
      status: "active",
    }
  }
  return null
}

/**
 * Form PIN POS.
 * - `self`: user login mengatur PIN sendiri (Profil & Akun).
 * - `admin`: pemilik/manager memilih pengguna (Pengguna & Peran).
 */
export function PosPinSettings({ mode }: { mode: PosPinSettingsMode }) {
  const tx = useTx()
  const operators = useMemo(() => loadPosOperators(), [])
  const selfOp = useMemo(() => resolveSelfOperator(operators), [operators])
  const session = getSession()
  const canManage = isPrivilegedRole(session?.role)

  const [pinUser, setPinUser] = useState(() =>
    mode === "self" ? (selfOp?.username ?? "") : (operators[0]?.username ?? ""),
  )
  const [newPin, setNewPin] = useState("")
  const [currentPin, setCurrentPin] = useState("")
  const [approverUser, setApproverUser] = useState("")
  const [approverPin, setApproverPin] = useState("")
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (mode === "self" && selfOp?.username) setPinUser(selfOp.username)
  }, [mode, selfOp?.username])

  if (mode === "admin" && !canManage) {
    return (
      <p className="text-muted-foreground text-sm">
        {tx(
          "Only owner/admin/manager can reset another user’s POS PIN.",
          "Hanya owner/admin/manager yang dapat mereset PIN POS pengguna lain.",
        )}
      </p>
    )
  }

  if (mode === "self" && !pinUser) {
    return (
      <p className="text-muted-foreground text-sm">
        {tx(
          "No POS username found for this login. Ask the owner to add you under Users & Roles.",
          "Username POS untuk login ini tidak ditemukan. Minta pemilik menambah Anda di Pengguna & Peran.",
        )}
      </p>
    )
  }

  async function savePin() {
    if (!/^\d{4,6}$/.test(newPin)) {
      toast.error(tx("PIN must be 4–6 digits", "PIN harus 4–6 digit angka"))
      return
    }
    const operator =
      mode === "self"
        ? selfOp
        : operators.find((o) => o.username === pinUser) ?? null
    if (!operator && !pinUser) {
      toast.error(tx("Select a user", "Pilih pengguna"))
      return
    }
    const username = (operator?.username ?? pinUser).trim().toLowerCase()
    const name = operator?.name ?? username
    const role = operator?.role ?? "cashier"
    const slave = isLanSlaveDevice()

    setBusy(true)
    try {
      if (posMasterEnabled()) {
        const result = await registerUserOnMaster({
          username,
          name,
          role,
          pin: newPin,
          ...(currentPin ? { currentPin } : {}),
          ...(approverUser && approverPin
            ? { approverUsername: approverUser, approverPin }
            : {}),
        })
        if (result.status === "rejected") {
          toast.error(
            tx(`Master rejected: ${result.message}`, `Master menolak: ${result.message}`),
          )
          return
        }
        if (result.status === "unreachable" && slave) {
          toast.error(
            tx(
              "Master unreachable — PIN can only be changed while connected.",
              "Master tak terjangkau — PIN hanya bisa diubah saat terhubung ke master.",
            ),
          )
          return
        }
        await setPosPin(username, newPin, { skipMaster: true })
        setNewPin("")
        setCurrentPin("")
        setApproverPin("")
        if (result.status === "ok") {
          toast.success(
            tx(
              `POS PIN for ${username} updated locally and on master`,
              `PIN POS untuk ${username} diperbarui lokal & di master`,
            ),
          )
        } else {
          toast.message(
            tx(
              `PIN ${username} saved locally; master unreachable — register again when available`,
              `PIN ${username} disimpan lokal; master tak terjangkau — daftarkan ulang saat tersedia`,
            ),
          )
        }
        return
      }
      await setPosPin(username, newPin, { skipMaster: true })
      setNewPin("")
      toast.success(
        tx(`POS PIN for ${username} updated`, `PIN POS untuk ${username} diperbarui`),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <h4 className="text-sm font-medium">
          {mode === "self"
            ? tx("My POS PIN", "PIN POS saya")
            : tx("Reset POS PIN", "Reset PIN POS pengguna")}
        </h4>
        <p className="text-muted-foreground max-w-xl text-xs">
          {mode === "self"
            ? tx(
                "4–6 digit PIN for drawer open and POS overrides. Stored as PBKDF2 hash, never plain text.",
                "PIN 4–6 digit untuk buka laci dan override POS. Disimpan sebagai hash PBKDF2, bukan teks biasa.",
              )
            : tx(
                "Owner/manager can set or reset a user’s POS PIN. Prefer users changing their own PIN under Profile & Account.",
                "Pemilik/manager dapat mengatur atau mereset PIN POS pengguna. Lebih baik pengguna mengatur sendiri di Profil & Akun.",
              )}
        </p>
      </div>
      <div className="flex max-w-xl flex-wrap items-end gap-2">
        {mode === "admin" ? (
          <div className="grid min-w-44 flex-1 gap-2">
            <Label htmlFor={`pos-pin-user-${mode}`}>{tx("User", "Pengguna")}</Label>
            <Select value={pinUser} onValueChange={setPinUser}>
              <SelectTrigger id={`pos-pin-user-${mode}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {operators.map((op) => (
                  <SelectItem key={op.username} value={op.username}>
                    {op.name} ({op.role})
                    {hasPosPin(op.username) ? " · PIN aktif" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : (
          <div className="grid min-w-44 flex-1 gap-2">
            <Label>{tx("POS username", "Username POS")}</Label>
            <Input value={pinUser} readOnly className="bg-muted" />
          </div>
        )}
        <div className="grid gap-2">
          <Label htmlFor={`pos-pin-new-${mode}`}>
            {tx("New PIN (4–6 digits)", "PIN baru (4–6 digit)")}
          </Label>
          <Input
            type="password"
            autoComplete="off"
            id={`pos-pin-new-${mode}`}
            inputMode="numeric"
            maxLength={6}
            value={newPin}
            onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))}
            className="w-36"
          />
        </div>
        {isLanSlaveDevice() && mode === "self" ? (
          <div className="grid gap-2">
            <Label htmlFor={`pos-pin-current-${mode}`}>
              {tx("Current PIN", "PIN lama")}
            </Label>
            <Input
              type="password"
              autoComplete="off"
              id={`pos-pin-current-${mode}`}
              inputMode="numeric"
              maxLength={6}
              value={currentPin}
              onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, ""))}
              className="w-36"
            />
          </div>
        ) : null}
        {isLanSlaveDevice() && mode === "admin" && !canManage ? (
          <>
            <div className="grid min-w-44 gap-2">
              <Label htmlFor={`pos-pin-approver-${mode}`}>
                {tx("Approver", "Penyetuju")}
              </Label>
              <Select value={approverUser} onValueChange={setApproverUser}>
                <SelectTrigger id={`pos-pin-approver-${mode}`}>
                  <SelectValue placeholder={tx("Select manager", "Pilih manager")} />
                </SelectTrigger>
                <SelectContent>
                  {operators
                    .filter((op) => isPrivilegedRole(op.role))
                    .map((op) => (
                      <SelectItem key={op.username} value={op.username}>
                        {op.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`pos-pin-approver-pin-${mode}`}>
                {tx("Approver PIN", "PIN penyetuju")}
              </Label>
              <Input
                type="password"
                autoComplete="off"
                id={`pos-pin-approver-pin-${mode}`}
                inputMode="numeric"
                maxLength={6}
                value={approverPin}
                onChange={(e) => setApproverPin(e.target.value.replace(/\D/g, ""))}
                className="w-36"
              />
            </div>
          </>
        ) : null}
        <Button type="button" variant="outline" disabled={busy} onClick={() => void savePin()}>
          {mode === "self"
            ? tx("Set my PIN", "Atur PIN saya")
            : tx("Set PIN", "Atur PIN")}
        </Button>
      </div>
      {hasPosPin(pinUser) ? (
        <p className="text-muted-foreground text-xs">
          {tx("A POS PIN is already set for this user.", "PIN POS sudah aktif untuk pengguna ini.")}
        </p>
      ) : null}
    </div>
  )
}
