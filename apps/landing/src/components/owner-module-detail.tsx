"use client"

import { useEffect, useState } from "react"
import { Card } from "@starter/ui/card"
import { OwnerCloudTable } from "./owner-cloud-table"
import { formatIdr, type PublicOwnerDashboard } from "@/lib/public-site"

type Props = {
  slug: string
  dash: PublicOwnerDashboard
  month: string
}

type StatementLine = { label: string; amount: number; role: string }

function StatementTable({ currency }: { currency: string }) {
  const [lines, setLines] = useState<StatementLine[] | null>(null)
  const [label, setLabel] = useState("Laporan laba rugi")

  useEffect(() => {
    const params = new URLSearchParams({
      collection: "finance",
      kind: "statement",
      limit: "1",
    })
    void fetch(`/api/owner/rows?${params.toString()}`)
      .then(async (res) => {
        const data = (await res.json()) as {
          rows?: { periodLabel?: string; lines?: StatementLine[] }[]
        }
        const row = data.rows?.[0]
        if (!row) return
        setLabel(row.periodLabel || "Laporan laba rugi")
        setLines(Array.isArray(row.lines) ? row.lines : [])
      })
      .catch(() => setLines(null))
  }, [])

  if (!lines || lines.length === 0) return null
  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold">{label}</h2>
      <Card>
        <table className="w-full text-sm">
          <tbody>
            {lines.map((line, index) => (
              <tr key={`${line.label}-${index}`} className="border-b last:border-0">
                <td
                  className={`px-4 py-2 ${line.role === "section" ? "pt-4 text-xs font-semibold uppercase text-muted-foreground" : line.role === "total" || line.role === "subtotal" ? "font-semibold" : ""}`}
                >
                  {line.label}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {line.role === "section" ? "" : formatIdr(line.amount, currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </section>
  )
}

/** Tabel berhalaman dari file cloud. Bulan mengikuti filter periode. */
export function OwnerModuleDetail({ slug, dash, month }: Props) {
  const currency = dash.currency
  const monthNote = `Seluruh baris bulan ${month} (bulan di akhir periode yang dipilih).`

  if (slug === "finance/cash-bank") {
    return (
      <OwnerCloudTable
        title="Rekening"
        note="Seluruh rekening pada unggahan bertahap."
        collection="finance"
        kind="account"
        currency={currency}
        columns={[
          { key: "name", label: "Nama" },
          { key: "accountType", label: "Jenis" },
          { key: "status", label: "Status" },
          { key: "balance", label: "Saldo", money: true },
        ]}
      />
    )
  }

  if (slug === "finance/ar" || slug === "finance/ap") {
    return (
      <OwnerCloudTable
        title={slug === "finance/ar" ? "Piutang terbuka" : "Utang terbuka"}
        collection="finance"
        kind={slug === "finance/ar" ? "ar" : "ap"}
        currency={currency}
        columns={[
          { key: "number", label: "Nomor" },
          { key: "party", label: "Pihak" },
          { key: "issueDate", label: "Terbit" },
          { key: "dueDate", label: "Jatuh tempo" },
          { key: "status", label: "Status" },
          { key: "outstanding", label: "Sisa", money: true },
        ]}
      />
    )
  }

  if (slug === "finance/statements") {
    return <StatementTable currency={currency} />
  }

  if (slug === "procurement/purchase-orders" || slug === "procurement/reports") {
    return (
      <OwnerCloudTable
        title="Pesanan pembelian"
        collection="procurement"
        kind="po"
        currency={currency}
        columns={[
          { key: "number", label: "Nomor" },
          { key: "vendor", label: "Vendor" },
          { key: "date", label: "Tanggal" },
          { key: "status", label: "Status" },
          { key: "total", label: "Total", money: true },
        ]}
      />
    )
  }

  if (slug === "procurement/goods-receipt") {
    return (
      <OwnerCloudTable
        title="Penerimaan barang"
        collection="procurement"
        kind="gr"
        columns={[
          { key: "number", label: "Nomor" },
          { key: "poNumber", label: "PO" },
          { key: "vendor", label: "Vendor" },
          { key: "date", label: "Tanggal" },
          { key: "status", label: "Status" },
        ]}
      />
    )
  }

  if (slug === "procurement/vendors" || slug === "sales/customers" || slug === "sales/members") {
    const kind =
      slug === "procurement/vendors" ? "vendor" : slug === "sales/customers" ? "customer" : "member"
    const title =
      slug === "procurement/vendors" ? "Vendor" : slug === "sales/customers" ? "Pelanggan" : "Member"
    return (
      <OwnerCloudTable
        title={title}
        collection="parties"
        kind={kind}
        columns={[
          { key: "code", label: "Kode" },
          { key: "name", label: "Nama" },
          { key: "city", label: "Kota" },
          { key: "phone", label: "Telepon" },
          { key: "status", label: "Status" },
        ]}
      />
    )
  }

  if (slug === "inventory") {
    return (
      <OwnerCloudTable
        title="Master item"
        note="Seluruh SKU. Kuantitas tidak ikut ke katalog publik."
        collection="items"
        currency={currency}
        columns={[
          { key: "name", label: "Produk" },
          { key: "sku", label: "SKU" },
          { key: "category", label: "Kategori" },
          { key: "quantity", label: "Qty" },
          { key: "stockStatus", label: "Status" },
          { key: "price", label: "Harga", money: true },
        ]}
      />
    )
  }

  if (slug === "inventory/stock") {
    return (
      <OwnerCloudTable
        title="Kartu stok"
        note={monthNote}
        collection="movements"
        month={month}
        columns={[
          { key: "date", label: "Tanggal" },
          { key: "type", label: "Jenis" },
          { key: "name", label: "Item" },
          { key: "sku", label: "SKU" },
          { key: "quantity", label: "Qty" },
          { key: "ref", label: "Referensi" },
        ]}
      />
    )
  }

  if (slug === "analytics" || slug === "sales/reports") {
    return (
      <OwnerCloudTable
        title="Penjualan"
        note={monthNote}
        collection="sales"
        month={month}
        currency={currency}
        columns={[
          { key: "number", label: "Nota" },
          { key: "completedAt", label: "Waktu" },
          { key: "paymentMethod", label: "Bayar" },
          { key: "status", label: "Status" },
          { key: "lines", label: "Baris" },
          { key: "total", label: "Total", money: true },
        ]}
      />
    )
  }

  if (slug === "sales/shifts") {
    return (
      <OwnerCloudTable
        title="Shift tertutup"
        note={monthNote}
        collection="shifts"
        month={month}
        currency={currency}
        columns={[
          { key: "closedOn", label: "Tanggal" },
          { key: "cashierName", label: "Kasir" },
          { key: "transactionCount", label: "Nota" },
          { key: "cashSalesTotal", label: "Omzet tunai", money: true },
          { key: "variance", label: "Selisih", money: true },
        ]}
      />
    )
  }

  return null
}
