"use client"

import { useState } from "react"
import { DownloadIcon } from "lucide-react"
import { toast } from "sonner"
import { ShellMainContent } from "@/components/shell-main-content"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@starter/ui/card"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@starter/ui/table"
import { formatMoney } from "@/lib/currency-settings"
import { useTx } from "@/lib/i18n"
import { ensureLanDeviceToken } from "@/lib/lan-role-store"
import { SystemApi } from "@/lib/system-check"

type Summary = {
  sales: { docs: number; total: number; discount: number; tax: number }
  purchases: { docs: number; total: number }
  margin: number
}

type ItemRow = { sku: string; name: string; qty: number; total: number }
type PartyRow = { name: string; code: string; docs: number; total: number }
type DocRow = { doc_no: string; doc_date: string; party_name: string; cashier_name: string; total: number }

export function LegacyArchivePage() {
  const tx = useTx()
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [kind, setKind] = useState<"sale" | "purchase">("sale")
  const [q, setQ] = useState("")
  const [summary, setSummary] = useState<Summary | null>(null)
  const [items, setItems] = useState<ItemRow[]>([])
  const [parties, setParties] = useState<PartyRow[]>([])
  const [docs, setDocs] = useState<DocRow[]>([])
  const [busy, setBusy] = useState(false)

  async function load() {
    const api = SystemApi.forThisDevice()
    if (!api) {
      toast.error(tx("Master API is not reachable", "API master tidak terjangkau"))
      return
    }
    setBusy(true)
    try {
      const query = new URLSearchParams({ kind, from, to, q })
      const [sum, itemRows, partyRows, docPage] = await Promise.all([
        api.migration<Summary>("GET", `/archive/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
        api.migration<ItemRow[]>("GET", `/archive/items?${query}`),
        api.migration<PartyRow[]>("GET", `/archive/parties?${query}`),
        api.migration<{ rows: DocRow[] }>("GET", `/archive/docs?${query}&limit=50`),
      ])
      setSummary(sum)
      setItems(itemRows)
      setParties(partyRows)
      setDocs(docPage.rows)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tx("Could not load the archive", "Arsip gagal dimuat"))
    } finally {
      setBusy(false)
    }
  }

  async function exportCsv(view: "docs" | "items" | "parties") {
    const api = SystemApi.forThisDevice()
    if (!api) return
    const token = await ensureLanDeviceToken().catch(() => null)
    const url = `${api.base}/system/migration/archive/export.csv?kind=${kind}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&view=${view}`
    const res = await fetch(url, { headers: token ? { "x-device-token": token } : {} })
    if (!res.ok) {
      toast.error(tx("Export failed", "Ekspor gagal"))
      return
    }
    const blob = await res.blob()
    const href = URL.createObjectURL(blob)
    const anchor = document.createElement("a")
    anchor.href = href
    anchor.download = `arsip-${kind}-${view}.csv`
    anchor.click()
    URL.revokeObjectURL(href)
  }

  return (
    <ShellMainContent className="flex flex-1 flex-col gap-4 py-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{tx("Legacy app archive", "Laporan arsip aplikasi lama")}</h1>
        <p className="text-muted-foreground text-sm">
          {tx(
            "Read-only sales, purchases, and a simple margin from the imported backup. Live register stock is unchanged.",
            "Penjualan, pembelian, dan laba kasar sederhana dari backup yang diimpor. Stok kasir hidup tidak berubah.",
          )}
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{tx("Filters", "Filter")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="grid gap-1">
            <Label htmlFor="arch-from">{tx("From", "Dari")}</Label>
            <Input id="arch-from" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="arch-to">{tx("To", "Sampai")}</Label>
            <Input id="arch-to" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </div>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant={kind === "sale" ? "default" : "outline"} onClick={() => setKind("sale")}>
              {tx("Sales", "Penjualan")}
            </Button>
            <Button type="button" size="sm" variant={kind === "purchase" ? "default" : "outline"} onClick={() => setKind("purchase")}>
              {tx("Purchases", "Pembelian")}
            </Button>
          </div>
          <div className="grid min-w-[180px] flex-1 gap-1">
            <Label htmlFor="arch-q">{tx("Item or party", "Barang atau pihak")}</Label>
            <Input id="arch-q" value={q} onChange={(event) => setQ(event.target.value)} />
          </div>
          <Button type="button" disabled={busy} onClick={() => void load()}>
            {tx("Show", "Tampilkan")}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void exportCsv("docs")}>
            <DownloadIcon className="size-4" />
            CSV
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void exportCsv("items")}>
            CSV {tx("items", "barang")}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void exportCsv("parties")}>
            CSV {tx("parties", "pihak")}
          </Button>
        </CardContent>
      </Card>
      {summary ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{tx("Sales", "Penjualan")}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xl font-semibold tabular-nums">{formatMoney(summary.sales.total)}</p>
              <p className="text-muted-foreground text-sm">{summary.sales.docs.toLocaleString("id-ID")} {tx("documents", "dokumen")}</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{tx("Purchases", "Pembelian")}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xl font-semibold tabular-nums">{formatMoney(summary.purchases.total)}</p>
              <p className="text-muted-foreground text-sm">{summary.purchases.docs.toLocaleString("id-ID")} {tx("documents", "dokumen")}</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{tx("Gross margin (archive)", "Laba kotor (arsip)")}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xl font-semibold tabular-nums">{formatMoney(summary.margin)}</p>
              <p className="text-muted-foreground text-sm">{tx("Sales lines that still have a cost", "Baris jual yang punya HPP")}</p>
            </CardContent>
          </Card>
        </div>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>{tx("By item", "Per barang")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>SKU</TableHead>
                <TableHead>{tx("Name", "Nama")}</TableHead>
                <TableHead>{tx("Qty", "Qty")}</TableHead>
                <TableHead>{tx("Total", "Total")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4}>{tx("No rows yet", "Belum ada baris")}</TableCell>
                </TableRow>
              ) : (
                items.map((row) => (
                  <TableRow key={row.sku}>
                    <TableCell className="font-mono">{row.sku}</TableCell>
                    <TableCell>{row.name}</TableCell>
                    <TableCell>{row.qty}</TableCell>
                    <TableCell>{formatMoney(Number(row.total))}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{kind === "sale" ? tx("By customer", "Per pelanggan") : tx("By supplier", "Per pemasok")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tx("Name", "Nama")}</TableHead>
                <TableHead>{tx("Code", "Kode")}</TableHead>
                <TableHead>{tx("Documents", "Dokumen")}</TableHead>
                <TableHead>{tx("Total", "Total")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {parties.map((row) => (
                <TableRow key={`${row.code}-${row.name}`}>
                  <TableCell>{row.name || "—"}</TableCell>
                  <TableCell>{row.code}</TableCell>
                  <TableCell>{row.docs}</TableCell>
                  <TableCell>{formatMoney(Number(row.total))}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{tx("Documents", "Dokumen")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tx("Date", "Tanggal")}</TableHead>
                <TableHead>{tx("Number", "Nomor")}</TableHead>
                <TableHead>{tx("Party", "Pihak")}</TableHead>
                <TableHead>{tx("Cashier", "Kasir")}</TableHead>
                <TableHead>{tx("Total", "Total")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {docs.map((row) => (
                <TableRow key={row.doc_no}>
                  <TableCell>{row.doc_date}</TableCell>
                  <TableCell className="font-mono">{row.doc_no}</TableCell>
                  <TableCell>{row.party_name || "—"}</TableCell>
                  <TableCell>{row.cashier_name || "—"}</TableCell>
                  <TableCell>{formatMoney(Number(row.total))}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </ShellMainContent>
  )
}
