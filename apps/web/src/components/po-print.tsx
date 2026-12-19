"use client"

import { CompanyPrintHeader } from "@/components/company-print-header"
import { formatTanggal } from "@/lib/format-date"
import {
  formatPoMoney,
  poLineTotal,
  poStatusLabel,
  poTotal,
  type PurchaseOrder,
} from "@/lib/po-store"
import { findVendorByIdOrName } from "@/lib/vendor-store"

/** PO A4 — hanya root ini yang tampil saat mencetak. */
export function PoPrintDocument({ order }: { order: PurchaseOrder }) {
  const vendor = findVendorByIdOrName(order.vendor)
  return (
    <div data-print-root className="hidden print:block">
      <CompanyPrintHeader title="Pesanan Pembelian (PO)" subtitle={`${order.number} · ${poStatusLabel(order.status)}`} />
      <div className="flex flex-col gap-5 text-sm">
        <div className="flex items-start justify-between gap-6">
          <div>
            <p className="text-xs tracking-wide text-muted-foreground uppercase">Nomor PO</p>
            <p className="text-xl font-semibold">{order.number}</p>
            <p className="text-xs text-muted-foreground">Tanggal: {formatTanggal(order.date)}</p>
          </div>
          <div className="max-w-72 text-right">
            <p className="text-xs tracking-wide text-muted-foreground uppercase">Pemasok</p>
            <p className="font-semibold">{vendor?.name || order.vendor || "—"}</p>
            {vendor?.contactPerson ? <p>Kontak: {vendor.contactPerson}</p> : null}
            {vendor?.phone ? <p>Telp: {vendor.phone}</p> : null}
            {vendor?.address ? <p className="whitespace-pre-line">{vendor.address}</p> : null}
          </div>
        </div>
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b-2 text-left text-xs tracking-wide uppercase">
              <th className="py-2 pr-2">#</th>
              <th className="py-2 pr-2">Nama barang</th>
              <th className="py-2 pr-2 text-right">Qty</th>
              <th className="py-2 pr-2">Satuan</th>
              <th className="py-2 pr-2 text-right">Harga satuan</th>
              <th className="py-2 text-right">Jumlah</th>
            </tr>
          </thead>
          <tbody>
            {order.lines.map((line, i) => (
              <tr key={line.id} className="border-b align-top">
                <td className="py-2 pr-2 tabular-nums">{i + 1}</td>
                <td className="py-2 pr-2">
                  <span className="font-medium">{line.description}</span>
                  {line.sku ? <span className="block text-xs text-muted-foreground">SKU: {line.sku}</span> : null}
                </td>
                <td className="py-2 pr-2 text-right tabular-nums">{line.quantity}</td>
                <td className="py-2 pr-2">{line.unit}</td>
                <td className="py-2 pr-2 text-right tabular-nums">{formatPoMoney(line.unitPrice, order.currency)}</td>
                <td className="py-2 text-right tabular-nums">{formatPoMoney(poLineTotal(line), order.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex justify-end">
          <p className="text-base font-semibold">Total: {formatPoMoney(poTotal(order), order.currency)}</p>
        </div>
        {order.notes ? (
          <div><p className="font-semibold">Catatan</p><p className="whitespace-pre-line">{order.notes}</p></div>
        ) : null}
        <div className="mt-6 grid grid-cols-2 gap-6 text-center text-xs text-muted-foreground">
          <div><div className="mb-10 border-b" /><p>Dibuat oleh</p></div>
          <div><div className="mb-10 border-b" /><p>Disetujui oleh</p></div>
        </div>
      </div>
    </div>
  )
}
