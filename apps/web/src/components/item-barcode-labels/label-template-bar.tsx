"use client"

import { useState } from "react"
import { RotateCcwIcon, SaveIcon, Trash2Icon } from "lucide-react"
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
import { STANDARD_TEMPLATE_ID, type LabelTemplate } from "@/lib/label-template"

const DRAFT_VALUE = "__draft"

type LabelTemplateBarProps = {
  templates: LabelTemplate[]
  activeId: string
  activeName: string
  isStandard: boolean
  isSaved: boolean
  dirty: boolean
  onSelect: (id: string) => void
  onSave: (name: string, asNew: boolean) => void
  onDelete: () => void
}

/** Choose, name, save, and delete label templates (stored on this device). */
export function LabelTemplateBar({
  templates,
  activeId,
  activeName,
  isStandard,
  isSaved,
  dirty,
  onSelect,
  onSave,
  onDelete,
}: LabelTemplateBarProps) {
  // Parent remounts this bar (key) when the active template changes.
  const [name, setName] = useState(isStandard ? "" : activeName)

  const selectValue = isStandard ? STANDARD_TEMPLATE_ID : isSaved ? activeId : DRAFT_VALUE

  function save(asNew: boolean) {
    if (!name.trim()) {
      toast.error("Isi nama template dulu")
      return
    }
    onSave(name, asNew)
    toast.success(`Template "${name.trim()}" disimpan di perangkat ini`)
  }

  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
      <div className="min-w-0 space-y-1">
        <Label className="text-xs">Template</Label>
        <Select value={selectValue} onValueChange={(v) => v !== DRAFT_VALUE && onSelect(v)}>
          <SelectTrigger className="h-8 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={STANDARD_TEMPLATE_ID}>Standar (bawaan)</SelectItem>
            {templates.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.name} · {t.widthMm}×{t.heightMm} mm
              </SelectItem>
            ))}
            {!isStandard && !isSaved ? (
              <SelectItem value={DRAFT_VALUE}>Belum disimpan</SelectItem>
            ) : null}
          </SelectContent>
        </Select>
      </div>
      <div className="min-w-0 space-y-1">
        <Label htmlFor="ibl-template-name" className="text-xs">
          Nama template{dirty ? " · ada perubahan" : ""}
        </Label>
        <Input
          id="ibl-template-name"
          className="h-8"
          value={name}
          placeholder="mis. Rak 33×15"
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {isSaved ? (
          <Button type="button" size="sm" onClick={() => save(false)} disabled={!dirty && name.trim() === activeName}>
            <SaveIcon /> Simpan
          </Button>
        ) : null}
        <Button type="button" size="sm" variant={isSaved ? "outline" : "default"} onClick={() => save(true)}>
          <SaveIcon /> {isSaved ? "Simpan baru" : "Simpan template"}
        </Button>
        {!isStandard ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onDelete}
            aria-label={isSaved ? "Hapus template" : "Kembali ke standar"}
          >
            {isSaved ? <Trash2Icon /> : <RotateCcwIcon />}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
