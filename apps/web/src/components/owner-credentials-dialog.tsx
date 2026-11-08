"use client"

import { useEffect, useState, type ReactNode } from "react"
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
import { useTx } from "@/lib/i18n"

export type OwnerCredentials = {
  username: string
  pin: string
}

type OwnerCredentialsDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmLabel: string
  confirmVariant?: "default" | "destructive"
  confirmTestId?: string
  contentTestId?: string
  busy?: boolean
  defaultUsername?: string
  children?: ReactNode
  onConfirm: (credentials: OwnerCredentials) => void | Promise<void>
}

/** Dialog username + PIN pemilik — dibuka per aksi sensitif di Pengaturan. */
export function OwnerCredentialsDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  confirmVariant = "default",
  confirmTestId,
  contentTestId = "owner-credentials-dialog",
  busy = false,
  defaultUsername = "owner",
  children,
  onConfirm,
}: OwnerCredentialsDialogProps) {
  const tx = useTx()
  const [username, setUsername] = useState(defaultUsername)
  const [pin, setPin] = useState("")

  useEffect(() => {
    if (!open) return
    setUsername(defaultUsername || "owner")
    setPin("")
  }, [open, defaultUsername])

  async function submit() {
    const next: OwnerCredentials = {
      username: username.trim() || "owner",
      pin: pin.trim(),
    }
    if (!/^\d{4,6}$/.test(next.pin)) return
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
          {children}
          <div className="grid gap-1.5">
            <Label htmlFor="owner-cred-user">{tx("Owner username", "Username pemilik")}</Label>
            <Input
              id="owner-cred-user"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              disabled={busy}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="owner-cred-pin">{tx("Owner PIN", "PIN pemilik")}</Label>
            <Input
              id="owner-cred-pin"
              type="password"
              inputMode="numeric"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
              autoComplete="current-password"
              disabled={busy}
              placeholder="••••"
              className="tracking-[0.35em]"
              onKeyDown={(e) => {
                if (e.key === "Enter" && /^\d{4,6}$/.test(pin.trim())) {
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
            variant={confirmVariant}
            disabled={busy || !/^\d{4,6}$/.test(pin.trim())}
            data-testid={confirmTestId}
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
