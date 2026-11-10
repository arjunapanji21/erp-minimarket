"use client"

import { useEffect, useState } from "react"
import { Loader2Icon } from "lucide-react"
import { Button } from "@starter/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { PasswordInput } from "@/components/password-input"
import { useTx } from "@/lib/i18n"

export type ManagerCredentials = {
  login: string
  password: string
}

type ManagerCredentialsDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmLabel: string
  busy?: boolean
  defaultLogin?: string
  contentTestId?: string
  onConfirm: (credentials: ManagerCredentials) => void | Promise<void>
}

/**
 * Dialog username/email + kata sandi untuk aksi yang butuh sesi Nest
 * owner/admin/manager (`x-user-session`), bukan hanya token perangkat.
 */
export function ManagerCredentialsDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  busy = false,
  defaultLogin = "",
  contentTestId = "manager-credentials-dialog",
  onConfirm,
}: ManagerCredentialsDialogProps) {
  const tx = useTx()
  const [login, setLogin] = useState(defaultLogin)
  const [password, setPassword] = useState("")

  useEffect(() => {
    if (!open) return
    setLogin(defaultLogin)
    setPassword("")
  }, [open, defaultLogin])

  async function submit() {
    const next: ManagerCredentials = {
      login: login.trim(),
      password,
    }
    if (!next.login || !next.password) return
    await onConfirm(next)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return
        onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-md" data-testid={contentTestId}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 py-1">
          <div className="grid gap-1.5">
            <Label htmlFor="manager-cred-login">
              {tx("Username or email", "Username atau email")}
            </Label>
            <Input
              id="manager-cred-login"
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              autoComplete="username"
              disabled={busy}
              autoFocus={!defaultLogin}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="manager-cred-password">
              {tx("Password / PIN", "Kata sandi / PIN")}
            </Label>
            <PasswordInput
              id="manager-cred-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              disabled={busy}
              autoFocus={Boolean(defaultLogin)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && login.trim() && password) {
                  e.preventDefault()
                  void submit()
                }
              }}
            />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            {tx("Cancel", "Batal")}
          </Button>
          <Button
            type="button"
            disabled={busy || !login.trim() || !password}
            data-testid="manager-credentials-confirm"
            onClick={() => void submit()}
          >
            {busy ? <Loader2Icon className="size-4 animate-spin" /> : null}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
