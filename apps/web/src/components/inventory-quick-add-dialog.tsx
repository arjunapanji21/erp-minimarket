"use client"

import { findCatalogCodeHolders, mergeRemoteCatalogRows, usesRemoteCatalog } from "@/lib/inventory-remote"
import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import {
  AmountInput,
  formatNominalDisplay,
  parseNominalInput,
} from "@/components/amount-input"
import { UnitCombobox } from "@/components/unit-combobox"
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
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { useTx } from "@/lib/i18n"
import {
  buildQuickAddPrefill,
  canQuickAddInventoryItem,
  generateUniqueSku,
  persistQuickAddInventoryItem,
  unauthorizedQuickAddMessage,
  type QuickAddPrefill,
} from "@/lib/inventory-quick-add"
import {
  categorySelectOptions,
  ensureCategoryExists,
} from "@/lib/category-master-store"
import {
  loadInventory,
  type InventoryItem,
} from "@/lib/inventory-store"

export type InventoryQuickAddDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Teks pencarian / barcode yang gagal ditemukan. */
  query?: string
  /** Mode pra-isi: sku/barcode vs nama. */
  queryMode?: "sku" | "name" | "auto"
  onCreated: (item: InventoryItem) => void
  /** Dipakai saat konflik: tawarkan pakai item yang sudah ada. */
  onUseExisting?: (item: InventoryItem) => void
}

type FormState = {
  name: string
  sku: string
  barcode: string
  unit: string
  category: string
  sellPrice: string
  buyPrice: string
}

function emptyForm(prefill: QuickAddPrefill): FormState {
  // SKU/barcode stay empty (placeholder explains auto-generation) unless the
  // scanned/typed query already supplied a code.
  const sku = prefill.sku.trim()
  const barcode = prefill.barcode.trim()
  return {
    name: prefill.name,
    sku,
    barcode,
    unit: "pcs",
    category: "",
    sellPrice: "",
    buyPrice: "",
  }
}

export function InventoryQuickAddDialog({
  open,
  onOpenChange,
  query = "",
  queryMode = "auto",
  onCreated,
  onUseExisting,
}: InventoryQuickAddDialogProps) {
  const tx = useTx()
  const allowed = canQuickAddInventoryItem()
  const [form, setForm] = useState<FormState>(() =>
    emptyForm(buildQuickAddPrefill(query, queryMode)),
  )
  const [busy, setBusy] = useState(false)
  const [conflictItem, setConflictItem] = useState<InventoryItem | null>(null)
  const [conflictMessage, setConflictMessage] = useState<string | null>(null)
  const [catalogTick, setCatalogTick] = useState(0)

  const categoryGroups = useMemo(
    () => categorySelectOptions(),
    [catalogTick, open],
  )

  useEffect(() => {
    if (!open) return
    setForm(emptyForm(buildQuickAddPrefill(query, queryMode)))
    setBusy(false)
    setConflictItem(null)
    setConflictMessage(null)
    setCatalogTick((n) => n + 1)
  }, [open, query, queryMode])

  function patch(partial: Partial<FormState>) {
    setForm((prev) => ({ ...prev, ...partial }))
    setConflictItem(null)
    setConflictMessage(null)
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!allowed) {
      toast.error(unauthorizedQuickAddMessage())
      return
    }

    const sellPrice = parseNominalInput(form.sellPrice) || 0
    const buyPrice = parseNominalInput(form.buyPrice) || 0
    const category = form.category.trim()
    if (!category) {
      toast.error(tx("Category is required", "Kategori wajib diisi"))
      return
    }

    setBusy(true)
    try {
      // Generate the codes here (not as pre-filled input values) so blank
      // fields still save an auto SKU and a barcode equal to the SKU.
      const sku = form.sku.trim() || generateUniqueSku(loadInventory())
      const barcode = form.barcode.trim() || sku
      if (usesRemoteCatalog()) {
        // Hanya himpunan kerja kecil di perangkat ini: kode unik harus dicek ke master.
        const holders = await findCatalogCodeHolders([sku, barcode])
        if (!holders) {
          toast.error(tx("Master is unreachable", "Master tidak terjangkau"))
          return
        }
        mergeRemoteCatalogRows(holders as unknown as Array<Record<string, unknown>>)
      }
      ensureCategoryExists(category)
      const result = persistQuickAddInventoryItem({
        name: form.name,
        unit: form.unit,
        sellPrice,
        buyPrice,
        category,
        sku,
        barcode,
      })
      if (!result.ok) {
        setConflictMessage(result.error)
        setConflictItem(result.conflict?.item ?? null)
        toast.error(result.error)
        return
      }
      toast.success(
        tx(`Item ${result.item.sku} created`, `Barang ${result.item.sku} dibuat`),
      )
      onCreated(result.item)
      onOpenChange(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {tx("Add new item", "Tambah barang baru")}
          </DialogTitle>
          <DialogDescription>
            {tx(
              "Saved to Item Master (stock 0). Attached to the current PO/GRN line.",
              "Disimpan ke Master Item (stok 0). Langsung masuk ke baris PO/GRN yang sedang diisi.",
            )}
          </DialogDescription>
        </DialogHeader>

        {!allowed ? (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-3 text-sm text-amber-900 dark:text-amber-200">
            {unauthorizedQuickAddMessage()}
          </div>
        ) : (
          <form className="grid gap-3" onSubmit={handleSubmit}>
            <div className="grid gap-1.5">
              <Label htmlFor="qa-name">{tx("Name", "Nama")}</Label>
              <Input
                id="qa-name"
                value={form.name}
                onChange={(e) => patch({ name: e.target.value })}
                placeholder={tx("Product name", "Nama barang")}
                required
                autoFocus
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="qa-sku">SKU</Label>
                <Input
                  id="qa-sku"
                  value={form.sku}
                  onChange={(e) => patch({ sku: e.target.value.toUpperCase() })}
                  placeholder={tx("Auto if left empty", "Otomatis jika dikosongkan")}
                  className="font-mono text-xs"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="qa-barcode">
                  {tx("Barcode", "Barcode")}
                </Label>
                <Input
                  id="qa-barcode"
                  value={form.barcode}
                  onChange={(e) => patch({ barcode: e.target.value })}
                  placeholder={tx("Same as SKU if empty", "Samakan dengan SKU jika kosong")}
                  className="font-mono text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label>{tx("Unit", "Satuan")}</Label>
                <UnitCombobox
                  value={form.unit}
                  onValueChange={(unit) => patch({ unit })}
                />
              </div>
              <div className="grid gap-1.5">
                <Label>{tx("Category", "Kategori")}</Label>
                <Select
                  value={form.category || undefined}
                  onValueChange={(category) => patch({ category })}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue
                      placeholder={tx("Select category", "Pilih kategori")}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {categoryGroups.map((group) => (
                      <SelectGroup key={group.groupId}>
                        <SelectLabel>{group.groupName}</SelectLabel>
                        {group.categories.map((cat) => (
                          <SelectItem key={cat.value} value={cat.value}>
                            {cat.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="qa-buy">
                  {tx("Buy price (COGS)", "Harga beli")}
                </Label>
                <AmountInput
                  id="qa-buy"
                  value={form.buyPrice}
                  onValueChange={(buyPrice) => patch({ buyPrice })}
                  placeholder={formatNominalDisplay(0)}
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="qa-sell">
                  {tx("Sell price", "Harga jual")}
                </Label>
                <AmountInput
                  id="qa-sell"
                  value={form.sellPrice}
                  onValueChange={(sellPrice) => patch({ sellPrice })}
                  placeholder={formatNominalDisplay(0)}
                  required
                />
              </div>
            </div>

            <p className="text-xs text-muted-foreground">
              {tx(
                "Stock stays 0 until a goods receipt is posted. SKU/barcode auto-generate when left empty.",
                "Stok tetap 0 sampai GRN diposting. SKU/barcode digenerate otomatis jika dikosongkan.",
              )}
            </p>

            {conflictMessage ? (
              <div className="grid gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
                <p>{conflictMessage}</p>
                {conflictItem && onUseExisting ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      onUseExisting(conflictItem)
                      onOpenChange(false)
                    }}
                  >
                    {tx(
                      `Use existing · ${conflictItem.sku}`,
                      `Pakai item yang ada · ${conflictItem.sku}`,
                    )}
                  </Button>
                ) : null}
              </div>
            ) : null}

            <DialogFooter className="gap-2 sm:gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={busy}
              >
                {tx("Cancel", "Batal")}
              </Button>
              <Button type="submit" disabled={busy}>
                {busy
                  ? tx("Saving…", "Menyimpan…")
                  : tx("Save item", "Simpan barang")}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
