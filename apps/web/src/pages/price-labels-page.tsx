"use client"

import { useEffect, useMemo, useState } from "react"
import { flushSync } from "react-dom"
import {
  CheckSquareIcon,
  PrinterIcon,
  SearchIcon,
  TagIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"
import { PriceLabelPrintRoot } from "@/components/price-labels/price-label-print-root"
import { ShellMainContent } from "@/components/shell-main-content"
import { WindowedList } from "@/components/windowed-list"
import { printPrintRootAfterPaint } from "@/lib/browser-print"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import { Checkbox } from "@starter/ui/checkbox"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@starter/ui/select"
import { loadCompanyInfo } from "@/lib/company-info"
import { formatMoney } from "@/lib/currency-settings"
import { useTx } from "@/lib/i18n"
import {
  categoryLabel,
  type InventoryItem,
} from "@/lib/inventory-store"
import {
  buildInventorySearchIndex,
  filterInventoryByQuery,
} from "@/lib/inventory-search-index"
import { useDeferredInventorySnapshot } from "@/lib/store-snapshots"
import { pageSlice } from "@/lib/table-page"
import { getActiveOutletId, loadOutlets } from "@/lib/outlets-store"
import {
  PRICE_LABEL_LAYOUTS,
  buildPriceLabelProduct,
  type PriceLabelLayout,
  type PriceLabelProduct,
} from "@/lib/price-label-print"
import { cn } from "@/lib/utils"

function resolveOutletName(): string {
  const company = loadCompanyInfo()
  const activeId = getActiveOutletId()
  const outlets = loadOutlets()
  const active = activeId ? outlets.find((o) => o.id === activeId) : null
  if (active?.name?.trim()) return active.name.trim()
  return company.name
}

/** Cap “select all” so empty/broad filters don’t mark tens of thousands of ids. */
const SELECT_ALL_PAGE_SIZE = 100

export function PriceLabelsPage() {
  const tx = useTx()
  const { items } = useDeferredInventorySnapshot()
  const [searchInput, setSearchInput] = useState("")
  const [searchQuery, setSearchQuery] = useState("")
  const [categoryFilter, setCategoryFilter] = useState("all")
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [cache, setCache] = useState<Map<string, PriceLabelProduct>>(new Map())
  const [layout, setLayout] = useState<PriceLabelLayout>("label_small")
  const [outletName, setOutletName] = useState(() => resolveOutletName())
  const [logoUrl, setLogoUrl] = useState(() => loadCompanyInfo().logoUrl)
  const [printReady, setPrintReady] = useState(false)

  useEffect(() => {
    setOutletName(resolveOutletName())
    setLogoUrl(loadCompanyInfo().logoUrl)
  }, [])

  const searchIndex = useMemo(() => buildInventorySearchIndex(items), [items])

  const printableCatalog = useMemo(() => {
    const out: { item: InventoryItem; label: PriceLabelProduct }[] = []
    for (const item of items) {
      if (item.status === "archived") continue
      const label = buildPriceLabelProduct(item)
      if (!label) continue
      out.push({ item, label })
    }
    return out
  }, [items])

  const categories = useMemo(() => {
    const set = new Set<string>()
    for (const row of printableCatalog) set.add(String(row.item.category ?? ""))
    return [...set].filter(Boolean).sort()
  }, [printableCatalog])

  const filtered = useMemo(() => {
    const matched = new Set(
      filterInventoryByQuery(searchIndex, searchQuery).map((item) => item.id),
    )
    return printableCatalog.filter(({ item }) => {
      if (categoryFilter !== "all" && String(item.category) !== categoryFilter) return false
      if (!searchQuery.trim()) return true
      return matched.has(item.id)
    })
  }, [printableCatalog, searchIndex, searchQuery, categoryFilter])

  /** Visible select-all window — never the full 25k catalog at once. */
  const selectWindow = useMemo(
    () => pageSlice(filtered, { pageIndex: 0, pageSize: SELECT_ALL_PAGE_SIZE }),
    [filtered],
  )

  const selectedProducts = useMemo(() => {
    return [...selectedIds]
      .map((id) => cache.get(id))
      .filter((p): p is PriceLabelProduct => Boolean(p))
  }, [selectedIds, cache])

  const allWindowSelected =
    selectWindow.length > 0 && selectWindow.every(({ item }) => selectedIds.has(item.id))

  function toggleOne(item: InventoryItem, label: PriceLabelProduct) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(item.id)) next.delete(item.id)
      else next.add(item.id)
      return next
    })
    setCache((prev) => {
      const next = new Map(prev)
      if (next.has(item.id)) next.delete(item.id)
      else next.set(item.id, label)
      return next
    })
  }

  function toggleFiltered() {
    if (allWindowSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev)
        for (const { item } of selectWindow) next.delete(item.id)
        return next
      })
      setCache((prev) => {
        const next = new Map(prev)
        for (const { item } of selectWindow) next.delete(item.id)
        return next
      })
      return
    }
    setSelectedIds((prev) => {
      const next = new Set(prev)
      for (const { item } of selectWindow) next.add(item.id)
      return next
    })
    setCache((prev) => {
      const next = new Map(prev)
      for (const { item, label } of selectWindow) next.set(item.id, label)
      return next
    })
    if (filtered.length > selectWindow.length) {
      toast.message(
        tx(
          `Selected first ${selectWindow.length} of ${filtered.length} — refine search to narrow`,
          `Memilih ${selectWindow.length} pertama dari ${filtered.length} — persempit pencarian`,
        ),
      )
    }
  }

  function clearSelection() {
    setSelectedIds(new Set())
    setCache(new Map())
  }

  async function handlePrint() {
    if (selectedProducts.length === 0) {
      toast.error(tx("Select at least one product", "Pilih minimal 1 produk"))
      return
    }
    setOutletName(resolveOutletName())
    setLogoUrl(loadCompanyInfo().logoUrl)
    flushSync(() => setPrintReady(true))
    toast.info(tx("Opening print dialog…", "Membuka dialog cetak…"))
    const result = await printPrintRootAfterPaint({
      title: tx("Price Labels", "Label Harga"),
      getRoot: () => document.querySelector("[data-print-root]"),
    })
    if (!result.ok) {
      toast.error(result.error)
      setPrintReady(false)
      return
    }
    // Popup/iframe clone is independent — safe to unmount the on-page root.
    // same-window waits for afterprint.
    if (result.mode === "same-window") {
      const onAfter = () => {
        setPrintReady(false)
        window.removeEventListener("afterprint", onAfter)
      }
      window.addEventListener("afterprint", onAfter)
      window.setTimeout(() => setPrintReady(false), 60_000)
    } else {
      window.setTimeout(() => setPrintReady(false), 800)
    }
  }

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2 print:hidden">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
                <TagIcon className="size-5 text-muted-foreground" />
                {tx("Price Labels", "Cetak Label Harga")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "Select products, choose a shelf-label layout, then print for gondola / rack tags.",
                  "Pilih produk, pilih layout label rak, lalu cetak untuk gondola / rak.",
                )}
              </p>
            </div>
            <Button size="sm" onClick={handlePrint} disabled={selectedProducts.length === 0}>
              <PrinterIcon />
              {tx("Print", "Cetak")}
              {selectedProducts.length > 0 ? (
                <Badge variant="secondary" className="ml-1">
                  {selectedProducts.length}
                </Badge>
              ) : null}
            </Button>
          </div>

          <div className="grid gap-4 lg:grid-cols-5">
            <Card className="lg:col-span-3">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{tx("Products", "Produk")}</CardTitle>
                <CardDescription>
                  {tx(
                    "Only items with sell price > 0. Search by name, SKU, or barcode.",
                    "Hanya item dengan harga jual > 0. Cari nama, SKU, atau barcode.",
                  )}
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3">
                <div className="flex flex-wrap gap-2">
                  <div className="relative min-w-[12rem] flex-1">
                    <SearchIcon className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault()
                          setSearchQuery(searchInput)
                        }
                      }}
                      placeholder={tx("Name, SKU, barcode…", "Nama, SKU, barcode…")}
                      className="pl-8"
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setSearchQuery(searchInput)}
                  >
                    {tx("Search", "Cari")}
                  </Button>
                  <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                    <SelectTrigger className="w-[11rem]">
                      <SelectValue placeholder={tx("Category", "Kategori")} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{tx("All categories", "Semua kategori")}</SelectItem>
                      {categories.map((c) => (
                        <SelectItem key={c} value={c}>
                          {categoryLabel(c)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center justify-between gap-2 text-sm">
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 text-muted-foreground hover:text-foreground"
                    onClick={toggleFiltered}
                  >
                    <CheckSquareIcon className="size-4" />
                    {allWindowSelected
                      ? tx("Clear page selection", "Batal pilih daftar")
                      : tx("Select all listed", "Pilih semua di daftar")}
                  </button>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {filtered.length} / {printableCatalog.length}{" "}
                    {tx("items", "item")}
                    {filtered.length > SELECT_ALL_PAGE_SIZE
                      ? ` · ${tx(`select ≤${SELECT_ALL_PAGE_SIZE}`, `pilih ≤${SELECT_ALL_PAGE_SIZE}`)}`
                      : ""}
                  </span>
                </div>

                <WindowedList
                  items={filtered}
                  estimateRowHeight={72}
                  className="rounded-lg border"
                  getKey={({ item }) => item.id}
                  empty={
                    <p className="p-6 text-center text-sm text-muted-foreground">
                      {tx("No products match.", "Tidak ada produk yang cocok.")}
                    </p>
                  }
                  renderRow={({ item, label }) => {
                    const checked = selectedIds.has(item.id)
                    return (
                      <label
                        className={cn(
                          "flex cursor-pointer items-start gap-3 border-b px-3 py-2.5 hover:bg-muted/50",
                          checked && "bg-primary/5",
                        )}
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={() => toggleOne(item, label)}
                          className="mt-1"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{item.name}</p>
                          <p className="text-xs text-muted-foreground tabular-nums">
                            {item.sku}
                            {item.barcode ? ` · ${item.barcode}` : ""}
                            {" · "}
                            {categoryLabel(item.category)}
                          </p>
                          <div className="mt-1 flex flex-wrap gap-1.5">
                            {label.uoms.slice(0, 3).map((u) => (
                              <Badge key={u.uom} variant="secondary" className="tabular-nums">
                                {formatMoney(u.price)}/{u.uom}
                              </Badge>
                            ))}
                          </div>
                        </div>
                      </label>
                    )
                  }}
                />
              </CardContent>
            </Card>

            <Card className="lg:col-span-2 lg:sticky lg:top-4 lg:self-start">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base">
                    {tx("Selected", "Produk Dipilih")} ({selectedProducts.length})
                  </CardTitle>
                  {selectedProducts.length > 0 ? (
                    <Button type="button" variant="ghost" size="sm" onClick={clearSelection}>
                      <XIcon className="size-3.5" />
                      {tx("Clear", "Kosongkan")}
                    </Button>
                  ) : null}
                </div>
                <CardDescription>
                  {tx(
                    "Layout matches the ERP Price Tag feature (shelf / promo / list).",
                    "Layout mengikuti fitur Cetak Price Tag ERP (rak / promo / daftar).",
                  )}
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4">
                <div className="grid gap-2">
                  <Label>{tx("Label layout", "Layout label")}</Label>
                  <Select
                    value={layout}
                    onValueChange={(v) => setLayout(v as PriceLabelLayout)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PRICE_LABEL_LAYOUTS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {tx(opt.labelEn, opt.labelId)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {PRICE_LABEL_LAYOUTS.find((o) => o.value === layout)?.hintId}
                  </p>
                </div>

                <div className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                  <p>
                    <span className="font-medium text-foreground">{tx("Outlet", "Outlet")}:</span>{" "}
                    {outletName}
                  </p>
                  <p className="mt-1">
                    {tx(
                      "Print uses the browser dialog (A4). Cut labels after printing.",
                      "Cetak A4 lewat dialog print sistem (desktop) / browser (web). Potong label setelah dicetak.",
                    )}
                  </p>
                </div>

                <div className="max-h-64 overflow-auto rounded-lg border">
                  {selectedProducts.length === 0 ? (
                    <p className="p-4 text-center text-sm text-muted-foreground">
                      {tx("No products selected yet.", "Belum ada produk dipilih.")}
                    </p>
                  ) : (
                    <ul className="divide-y text-sm">
                      {selectedProducts.map((p) => (
                        <li key={p.id} className="flex items-start justify-between gap-2 px-3 py-2">
                          <div className="min-w-0">
                            <p className="truncate font-medium">{p.name}</p>
                            <p className="text-xs text-muted-foreground">{p.sku}</p>
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            className="shrink-0 text-muted-foreground"
                            onClick={() => {
                              const item = items.find((i) => i.id === p.id)
                              if (item) toggleOne(item, p)
                              else {
                                setSelectedIds((prev) => {
                                  const next = new Set(prev)
                                  next.delete(p.id)
                                  return next
                                })
                                setCache((prev) => {
                                  const next = new Map(prev)
                                  next.delete(p.id)
                                  return next
                                })
                              }
                            }}
                          >
                            <XIcon className="size-3.5" />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <Button
                  className="w-full"
                  onClick={handlePrint}
                  disabled={selectedProducts.length === 0}
                >
                  <PrinterIcon />
                  {tx("Print labels", "Cetak label")}
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      </ShellMainContent>

      {printReady && selectedProducts.length > 0 ? (
        <PriceLabelPrintRoot
          layout={layout}
          products={selectedProducts}
          outletName={outletName}
          logoUrl={logoUrl}
        />
      ) : null}
    </div>
  )
}
