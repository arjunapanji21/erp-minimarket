"use client"

import { useEffect, useMemo, useState } from "react"
import { PlusIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@starter/ui/badge"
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
import { Switch } from "@starter/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@starter/ui/table"
import { useTx } from "@/lib/i18n"
import { yieldToUi } from "@/lib/heavy-work"
import { loadInventoryAsync, type InventoryItem } from "@/lib/inventory-store"
import {
  loadUnitMaster,
  normalizeUnitCode,
  persistUnitMaster,
  setMasterUnitActive,
  UNIT_MASTER_EVENT,
  upsertMasterUnit,
  type MasterUnit,
  type UnitKind,
} from "@/lib/unit-master-store"

const KIND_OPTIONS: { value: UnitKind; labelEn: string; labelId: string }[] = [
  { value: "count", labelEn: "Count", labelId: "Hitungan" },
  { value: "weight", labelEn: "Weight", labelId: "Berat" },
  { value: "volume", labelEn: "Volume", labelId: "Volume" },
  { value: "length", labelEn: "Length", labelId: "Panjang" },
  { value: "other", labelEn: "Other", labelId: "Lainnya" },
]

function collectUsedUnitCodesFromItems(items: InventoryItem[]): Set<string> {
  const used = new Set<string>()
  for (const item of items) {
    used.add(item.unit)
    for (const conversion of item.conversions) used.add(conversion.unit)
  }
  return used
}

async function scanUsedUnitCodes(): Promise<Set<string>> {
  try {
    const items = await loadInventoryAsync()
    return collectUsedUnitCodesFromItems(items)
  } catch {
    return new Set()
  }
}

export function UnitMasterSettingsPanel() {
  const tx = useTx()
  const [units, setUnits] = useState<MasterUnit[]>(() => loadUnitMaster())
  const [usedCodes, setUsedCodes] = useState<Set<string>>(() => new Set())
  const [newCode, setNewCode] = useState("")
  const [newLabel, setNewLabel] = useState("")
  const [newKind, setNewKind] = useState<UnitKind>("count")

  useEffect(() => {
    let cancelled = false
    const refreshUnits = () => setUnits(loadUnitMaster())
    const refreshUsed = () => {
      void scanUsedUnitCodes().then((used) => {
        if (!cancelled) setUsedCodes(used)
      })
    }
    void yieldToUi().then(() => {
      if (!cancelled) refreshUsed()
    })
    const refresh = () => {
      refreshUnits()
      refreshUsed()
    }
    window.addEventListener(UNIT_MASTER_EVENT, refresh)
    window.addEventListener("storage", refresh)
    return () => {
      cancelled = true
      window.removeEventListener(UNIT_MASTER_EVENT, refresh)
      window.removeEventListener("storage", refresh)
    }
  }, [])

  const previewCode = useMemo(
    () => (newCode.trim() ? normalizeUnitCode(newCode, "") : ""),
    [newCode],
  )

  function refresh() {
    setUnits(loadUnitMaster())
    void scanUsedUnitCodes().then(setUsedCodes)
  }

  function onAdd(event: React.FormEvent) {
    event.preventDefault()
    const code = normalizeUnitCode(newCode || newLabel, "")
    if (!code) {
      toast.error(tx("Code or label is required", "Kode atau label wajib diisi"))
      return
    }
    if (units.some((u) => u.code === code)) {
      toast.error(tx("Unit code already exists", "Kode satuan sudah ada"))
      return
    }
    upsertMasterUnit({
      code,
      label: newLabel.trim() || newCode.trim() || code,
      kind: newKind,
      active: true,
    })
    setNewCode("")
    setNewLabel("")
    setNewKind("count")
    refresh()
    toast.success(tx("Unit added", "Satuan ditambahkan"))
  }

  function onLabelBlur(unit: MasterUnit, label: string) {
    const next = label.trim() || unit.code
    if (next === unit.label) return
    upsertMasterUnit({ ...unit, label: next })
    refresh()
    toast.success(tx("Label updated", "Label diperbarui"))
  }

  function onKindChange(unit: MasterUnit, kind: UnitKind) {
    upsertMasterUnit({ ...unit, kind })
    refresh()
  }

  function onToggleActive(unit: MasterUnit, active: boolean) {
    if (!active && usedCodes.has(unit.code)) {
      toast.message(
        tx(
          "Unit is used by inventory items — deactivated but kept for existing data.",
          "Satuan dipakai item persediaan — dinonaktifkan tetapi tetap untuk data lama.",
        ),
      )
    }
    setMasterUnitActive(unit.code, active)
    refresh()
  }

  function onRemoveCustom(unit: MasterUnit) {
    if (unit.system) {
      toast.error(tx("System units cannot be deleted", "Satuan sistem tidak bisa dihapus"))
      return
    }
    if (usedCodes.has(unit.code)) {
      toast.error(
        tx(
          "Unit is in use — deactivate instead of deleting.",
          "Satuan masih dipakai — nonaktifkan saja, jangan hapus.",
        ),
      )
      return
    }
    const next = units.filter((u) => u.code !== unit.code)
    persistUnitMaster(next)
    refresh()
    toast.success(tx("Unit removed", "Satuan dihapus"))
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h3 className="text-lg font-medium">{tx("Units of measure", "Satuan (UoM)")}</h3>
        <p className="text-muted-foreground text-sm">
          {tx(
            "Master list for inventory and POS. Codes stay stable; labels can change. Prefer deactivate over delete when a unit is already used.",
            "Daftar induk untuk persediaan dan POS. Kode tetap stabil; label boleh diubah. Lebih baik nonaktifkan daripada hapus jika satuan sudah dipakai.",
          )}
        </p>
      </div>

      <form
        className="grid max-w-2xl gap-3 rounded-lg border p-4 sm:grid-cols-[1fr_1fr_8rem_auto]"
        onSubmit={onAdd}
      >
        <div className="grid gap-2">
          <Label htmlFor="unit-new-code">{tx("Code", "Kode")}</Label>
          <Input
            id="unit-new-code"
            value={newCode}
            onChange={(e) => setNewCode(e.target.value)}
            placeholder="dus"
            autoComplete="off"
          />
          {previewCode ? (
            <p className="text-muted-foreground font-mono text-[10px]">→ {previewCode}</p>
          ) : null}
        </div>
        <div className="grid gap-2">
          <Label htmlFor="unit-new-label">{tx("Label", "Label")}</Label>
          <Input
            id="unit-new-label"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder={tx("Dus", "Dus")}
            autoComplete="off"
          />
        </div>
        <div className="grid gap-2">
          <Label>{tx("Kind", "Jenis")}</Label>
          <Select value={newKind} onValueChange={(v) => setNewKind(v as UnitKind)}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {KIND_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {tx(opt.labelEn, opt.labelId)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-end">
          <Button type="submit" className="w-full sm:w-auto">
            <PlusIcon data-icon="inline-start" />
            {tx("Add", "Tambah")}
          </Button>
        </div>
      </form>

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{tx("Code", "Kode")}</TableHead>
              <TableHead>{tx("Label", "Label")}</TableHead>
              <TableHead>{tx("Kind", "Jenis")}</TableHead>
              <TableHead>{tx("Active", "Aktif")}</TableHead>
              <TableHead className="w-24" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {units.map((unit) => (
              <TableRow key={unit.code} className={!unit.active ? "opacity-60" : undefined}>
                <TableCell className="font-mono text-xs">
                  {unit.code}
                  {unit.system ? (
                    <Badge variant="secondary" className="ml-2 align-middle text-[10px]">
                      {tx("system", "sistem")}
                    </Badge>
                  ) : null}
                  {usedCodes.has(unit.code) ? (
                    <Badge variant="outline" className="ml-2 align-middle text-[10px]">
                      {tx("in use", "dipakai")}
                    </Badge>
                  ) : null}
                </TableCell>
                <TableCell>
                  <Input
                    defaultValue={unit.label}
                    className="h-8 max-w-[12rem]"
                    onBlur={(e) => onLabelBlur(unit, e.target.value)}
                  />
                </TableCell>
                <TableCell>
                  <Select
                    value={unit.kind}
                    onValueChange={(v) => onKindChange(unit, v as UnitKind)}
                  >
                    <SelectTrigger size="sm" className="w-[8.5rem]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {KIND_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {tx(opt.labelEn, opt.labelId)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell>
                  <Switch
                    checked={unit.active}
                    onCheckedChange={(checked) => onToggleActive(unit, checked)}
                    aria-label={tx("Active", "Aktif")}
                  />
                </TableCell>
                <TableCell>
                  {!unit.system ? (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={tx("Delete", "Hapus")}
                      onClick={() => onRemoveCustom(unit)}
                    >
                      <Trash2Icon />
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
