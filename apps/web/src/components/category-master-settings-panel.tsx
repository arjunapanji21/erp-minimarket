"use client"

import { useEffect, useMemo, useState } from "react"
import { FolderTreeIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { SearchableSelect } from "@/components/searchable-select"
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
  CATEGORY_MASTER_EVENT,
  loadProductCategories,
  loadProductGroups,
  removeProductCategory,
  removeProductGroup,
  setProductCategoryActive,
  setProductGroupActive,
  upsertProductCategory,
  upsertProductGroup,
  type MasterProductCategory,
  type MasterProductGroup,
} from "@/lib/category-master-store"

function previewSlug(raw: string): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
}

function collectUsedCategoryCodesFromItems(items: InventoryItem[]): Set<string> {
  const used = new Set<string>()
  for (const item of items) {
    if (item.category) used.add(String(item.category))
  }
  return used
}

async function scanUsedCategoryCodes(): Promise<Set<string>> {
  try {
    const items = await loadInventoryAsync()
    return collectUsedCategoryCodesFromItems(items)
  } catch {
    return new Set()
  }
}

function collectUsedGroupIds(categories: MasterProductCategory[]): Set<string> {
  return new Set(categories.map((c) => c.groupId))
}

export function CategoryMasterSettingsPanel() {
  const tx = useTx()
  const [groups, setGroups] = useState<MasterProductGroup[]>(() => loadProductGroups())
  const [categories, setCategories] = useState<MasterProductCategory[]>(() =>
    loadProductCategories(),
  )
  const [usedCategories, setUsedCategories] = useState<Set<string>>(() => new Set())

  const [newGroupName, setNewGroupName] = useState("")
  const [newCatName, setNewCatName] = useState("")
  const [newCatGroupId, setNewCatGroupId] = useState("")

  useEffect(() => {
    let cancelled = false
    const refreshMasters = () => {
      setGroups(loadProductGroups())
      setCategories(loadProductCategories())
    }
    const refreshUsed = () => {
      void scanUsedCategoryCodes().then((used) => {
        if (!cancelled) setUsedCategories(used)
      })
    }
    void yieldToUi().then(() => {
      if (!cancelled) refreshUsed()
    })
    const refresh = () => {
      refreshMasters()
      refreshUsed()
    }
    window.addEventListener(CATEGORY_MASTER_EVENT, refresh)
    window.addEventListener("storage", refresh)
    return () => {
      cancelled = true
      window.removeEventListener(CATEGORY_MASTER_EVENT, refresh)
      window.removeEventListener("storage", refresh)
    }
  }, [])

  useEffect(() => {
    if (!newCatGroupId && groups[0]) setNewCatGroupId(groups[0].id)
  }, [groups, newCatGroupId])

  const usedGroups = useMemo(() => collectUsedGroupIds(categories), [categories])

  function refresh() {
    setGroups(loadProductGroups())
    setCategories(loadProductCategories())
    void scanUsedCategoryCodes().then(setUsedCategories)
  }

  /** Server menolak / tidak terjangkau: pesan jelas, tidak ada yang tersimpan lokal. */
  function failMessage(fallback: string, error: unknown): string {
    const reason = error instanceof Error ? error.message : ""
    return reason ? `${fallback}: ${reason}` : fallback
  }

  async function onAddGroup(event: React.FormEvent) {
    event.preventDefault()
    const name = newGroupName.trim()
    if (!name) {
      toast.error(tx("Group name is required", "Nama grup wajib diisi"))
      return
    }
    try {
      const created = await upsertProductGroup({ name, active: true })
      if (!created) {
        toast.error(tx("Could not add group", "Gagal menambah grup"))
        return
      }
    } catch (error) {
      toast.error(failMessage(tx("Could not add group", "Gagal menambah grup"), error))
      return
    }
    setNewGroupName("")
    refresh()
    toast.success(tx("Group added", "Grup ditambahkan"))
  }

  async function onAddCategory(event: React.FormEvent) {
    event.preventDefault()
    const name = newCatName.trim()
    if (!name) {
      toast.error(tx("Category name is required", "Nama kategori wajib diisi"))
      return
    }
    if (!newCatGroupId) {
      toast.error(tx("Select a group", "Pilih grup"))
      return
    }
    try {
      const created = await upsertProductCategory({ name, groupId: newCatGroupId, active: true })
      if (!created) {
        toast.error(tx("Could not add category", "Gagal menambah kategori"))
        return
      }
    } catch (error) {
      toast.error(failMessage(tx("Could not add category", "Gagal menambah kategori"), error))
      return
    }
    setNewCatName("")
    refresh()
    toast.success(tx("Category added", "Kategori ditambahkan"))
  }

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-lg font-medium">
          <FolderTreeIcon className="size-5" />
          {tx("Product groups & categories", "Grup & kategori barang")}
        </h3>
        <p className="text-muted-foreground text-sm">
          {tx(
            "Hierarchy: Group → Category → SKU. Use groups (e.g. Clothing, Accessories) so owners can see revenue by product group.",
            "Hierarki: Grup → Kategori → SKU. Pakai grup (mis. Pakaian, Aksesoris) agar pemilik bisa melihat omzet per grup barang.",
          )}
        </p>
      </div>

      <section className="space-y-3">
        <h4 className="text-sm font-medium">{tx("Groups", "Grup")}</h4>
        <form
          className="grid max-w-xl gap-3 rounded-lg border p-4 sm:grid-cols-[1fr_auto]"
          onSubmit={onAddGroup}
        >
          <div className="grid gap-2">
            <Label htmlFor="grp-new-name">{tx("Group name", "Nama grup")}</Label>
            <Input
              id="grp-new-name"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder={tx("Clothing", "Pakaian")}
              autoComplete="off"
            />
            {previewSlug(newGroupName) ? (
              <p className="text-muted-foreground font-mono text-[10px]">
                → {previewSlug(newGroupName)}
              </p>
            ) : null}
          </div>
          <div className="flex items-end">
            <Button type="submit" className="w-full sm:w-auto">
              <PlusIcon data-icon="inline-start" />
              {tx("Add group", "Tambah grup")}
            </Button>
          </div>
        </form>

        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tx("Code", "Kode")}</TableHead>
                <TableHead>{tx("Name", "Nama")}</TableHead>
                <TableHead>{tx("Active", "Aktif")}</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((group) => (
                <TableRow key={group.id} className={!group.active ? "opacity-60" : undefined}>
                  <TableCell className="font-mono text-xs">
                    {group.code}
                    {group.system ? (
                      <Badge variant="secondary" className="ml-2 align-middle text-[10px]">
                        {tx("system", "sistem")}
                      </Badge>
                    ) : null}
                    {usedGroups.has(group.id) ? (
                      <Badge variant="outline" className="ml-2 align-middle text-[10px]">
                        {tx("has categories", "punya kategori")}
                      </Badge>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <Input
                      defaultValue={group.name}
                      className="h-8 max-w-[14rem]"
                      onBlur={async (e) => {
                        const input = e.target
                        const next = input.value.trim() || group.name
                        if (next === group.name) return
                        try {
                          await upsertProductGroup({ ...group, name: next })
                        } catch (error) {
                          input.value = group.name
                          toast.error(failMessage(tx("Could not update group", "Gagal memperbarui grup"), error))
                          return
                        }
                        refresh()
                        toast.success(tx("Group updated", "Grup diperbarui"))
                      }}
                    />
                  </TableCell>
                  <TableCell>
                    <Switch
                      checked={group.active}
                      onCheckedChange={async (checked) => {
                        try {
                          await setProductGroupActive(group.id, checked)
                        } catch (error) {
                          toast.error(failMessage(tx("Could not update group", "Gagal memperbarui grup"), error))
                        }
                        refresh()
                      }}
                      aria-label={tx("Active", "Aktif")}
                    />
                  </TableCell>
                  <TableCell>
                    {!group.system ? (
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={tx("Delete", "Hapus")}
                        onClick={async () => {
                          if (usedGroups.has(group.id)) {
                            toast.error(
                              tx(
                                "Move or remove categories in this group first.",
                                "Pindahkan atau hapus kategori di grup ini dulu.",
                              ),
                            )
                            return
                          }
                          try {
                            if (!(await removeProductGroup(group.id))) {
                              toast.error(tx("Could not delete group", "Gagal menghapus grup"))
                              return
                            }
                          } catch (error) {
                            toast.error(failMessage(tx("Could not delete group", "Gagal menghapus grup"), error))
                            return
                          }
                          refresh()
                          toast.success(tx("Group removed", "Grup dihapus"))
                        }}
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
      </section>

      <section className="space-y-3">
        <h4 className="text-sm font-medium">{tx("Categories", "Kategori")}</h4>
        <form
          className="grid max-w-2xl gap-3 rounded-lg border p-4 sm:grid-cols-[1fr_1fr_auto]"
          onSubmit={onAddCategory}
        >
          <div className="grid gap-2">
            <Label htmlFor="cat-new-name">{tx("Category name", "Nama kategori")}</Label>
            <Input
              id="cat-new-name"
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              placeholder={tx("T-shirts", "Kaos")}
              autoComplete="off"
            />
          </div>
          <div className="grid gap-2">
            <Label>{tx("Group", "Grup")}</Label>
            <SearchableSelect
              value={newCatGroupId}
              onValueChange={setNewCatGroupId}
              className="w-full"
              placeholder={tx("Select group", "Pilih grup")}
              options={groups
                  .filter((g) => g.active).map((g) => ({ value: g.id, label: g.name }))}
            />
          </div>
          <div className="flex items-end">
            <Button type="submit" className="w-full sm:w-auto">
              <PlusIcon data-icon="inline-start" />
              {tx("Add category", "Tambah kategori")}
            </Button>
          </div>
        </form>

        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tx("Code", "Kode")}</TableHead>
                <TableHead>{tx("Name", "Nama")}</TableHead>
                <TableHead>{tx("Group", "Grup")}</TableHead>
                <TableHead>{tx("Active", "Aktif")}</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {categories.map((cat) => (
                <TableRow key={cat.id} className={!cat.active ? "opacity-60" : undefined}>
                  <TableCell className="font-mono text-xs">
                    {cat.code}
                    {cat.system ? (
                      <Badge variant="secondary" className="ml-2 align-middle text-[10px]">
                        {tx("system", "sistem")}
                      </Badge>
                    ) : null}
                    {usedCategories.has(cat.code) ? (
                      <Badge variant="outline" className="ml-2 align-middle text-[10px]">
                        {tx("in use", "dipakai")}
                      </Badge>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <Input
                      defaultValue={cat.name}
                      className="h-8 max-w-[12rem]"
                      onBlur={async (e) => {
                        const input = e.target
                        const next = input.value.trim() || cat.name
                        if (next === cat.name) return
                        try {
                          await upsertProductCategory({ ...cat, name: next })
                        } catch (error) {
                          input.value = cat.name
                          toast.error(failMessage(tx("Could not update category", "Gagal memperbarui kategori"), error))
                          return
                        }
                        refresh()
                        toast.success(tx("Category updated", "Kategori diperbarui"))
                      }}
                    />
                  </TableCell>
                  <TableCell>
                    <SearchableSelect
                      value={cat.groupId}
                      onValueChange={async (gid) => {
                        try {
                          await upsertProductCategory({ ...cat, groupId: gid })
                        } catch (error) {
                          toast.error(failMessage(tx("Could not update category", "Gagal memperbarui kategori"), error))
                        }
                        refresh()
                      }}
                      className="w-[10rem]"
                      options={groups.map((g) => ({ value: g.id, label: g.name }))}
                    />
                  </TableCell>
                  <TableCell>
                    <Switch
                      checked={cat.active}
                      onCheckedChange={async (checked) => {
                        if (!checked && usedCategories.has(cat.code)) {
                          toast.message(
                            tx(
                              "Category is used by SKUs — deactivated but kept for existing data.",
                              "Kategori dipakai SKU — dinonaktifkan tetapi tetap untuk data lama.",
                            ),
                          )
                        }
                        try {
                          await setProductCategoryActive(cat.id, checked)
                        } catch (error) {
                          toast.error(failMessage(tx("Could not update category", "Gagal memperbarui kategori"), error))
                        }
                        refresh()
                      }}
                      aria-label={tx("Active", "Aktif")}
                    />
                  </TableCell>
                  <TableCell>
                    {!cat.system ? (
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={tx("Delete", "Hapus")}
                        onClick={async () => {
                          if (usedCategories.has(cat.code)) {
                            toast.error(
                              tx(
                                "Category is in use — deactivate instead of deleting.",
                                "Kategori masih dipakai — nonaktifkan saja, jangan hapus.",
                              ),
                            )
                            return
                          }
                          try {
                            if (!(await removeProductCategory(cat.id))) {
                              toast.error(tx("Could not delete category", "Gagal menghapus kategori"))
                              return
                            }
                          } catch (error) {
                            toast.error(failMessage(tx("Could not delete category", "Gagal menghapus kategori"), error))
                            return
                          }
                          refresh()
                          toast.success(tx("Category removed", "Kategori dihapus"))
                        }}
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
      </section>
    </div>
  )
}
