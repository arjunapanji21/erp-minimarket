"use client"

import * as React from "react"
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { useTx } from "@/lib/i18n"
import {
  OUTLET_KINDS,
  type OutletRecord,
} from "@/lib/outlets-store"

export type OutletFormValues = {
  name: string
  description: string
  kind: OutletRecord["kind"]
}

type OutletFormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: "create" | "edit"
  initial?: Partial<OutletFormValues> | null
  onSubmit: (values: OutletFormValues) => void | Promise<void>
}

export function OutletFormDialog({
  open,
  onOpenChange,
  mode,
  initial,
  onSubmit,
}: OutletFormDialogProps) {
  const tx = useTx()
  const [name, setName] = React.useState("")
  const [description, setDescription] = React.useState("")
  const [kind, setKind] = React.useState<OutletRecord["kind"]>("store")
  const [busy, setBusy] = React.useState(false)

  React.useEffect(() => {
    if (!open) return
    setName(initial?.name ?? "")
    setDescription(initial?.description ?? "")
    setKind(initial?.kind ?? "store")
    setBusy(false)
  }, [open, initial])

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    try {
      await onSubmit({
        name: name.trim(),
        description: description.trim(),
        kind,
      })
      onOpenChange(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {mode === "create"
              ? tx("Add outlet", "Tambah outlet")
              : tx("Edit outlet", "Ubah outlet")}
          </DialogTitle>
          <DialogDescription>
            {mode === "create"
              ? tx(
                  "Create a store or warehouse location for this workspace.",
                  "Buat lokasi toko atau gudang untuk workspace ini.",
                )
              : tx(
                  "Update name and details for this outlet.",
                  "Perbarui nama dan detail outlet ini.",
                )}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={handleSubmit}>
          <div className="grid gap-2">
            <Label htmlFor="outlet-name">{tx("Name", "Nama")}</Label>
            <Input
              id="outlet-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={tx("e.g. Main store", "mis. Toko utama")}
              autoFocus
              required
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="outlet-description">
              {tx("Description", "Deskripsi")}
            </Label>
            <Input
              id="outlet-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={tx("Short label", "Label singkat")}
            />
          </div>
          <div className="grid gap-2">
            <Label>{tx("Type", "Jenis")}</Label>
            <Select
              value={kind}
              onValueChange={(value) => setKind(value as OutletRecord["kind"])}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {OUTLET_KINDS.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {tx(item.labelEn, item.labelId)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              {tx("Cancel", "Batal")}
            </Button>
            <Button type="submit" disabled={busy || !name.trim()}>
              {mode === "create"
                ? tx("Create", "Buat")
                : tx("Save", "Simpan")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
