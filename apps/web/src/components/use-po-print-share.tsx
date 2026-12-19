"use client"

import { useState } from "react"
import { toast } from "sonner"
import { PoPrintDocument } from "@/components/po-print"
import { recordAudit } from "@/lib/audit-store"
import { loadCompanyInfo } from "@/lib/company-info"
import { sharePurchaseOrder } from "@/lib/po-share"
import type { PurchaseOrder } from "@/lib/po-store"
import { findVendorByIdOrName } from "@/lib/vendor-store"

/** State + handler cetak dan kirim PO; render `printDocument` di halaman. */
export function usePoPrintShare(onBeforePrint?: () => void) {
  const [printingOrder, setPrintingOrder] = useState<PurchaseOrder | null>(null)
  const [sharing, setSharing] = useState(false)

  async function onPrint(order: PurchaseOrder) {
    onBeforePrint?.()
    const { flushSync } = await import("react-dom")
    const { printPrintRootAfterPaint } = await import("@/lib/browser-print")
    flushSync(() => setPrintingOrder(order))
    toast.message("Membuka dialog cetak…", { description: `${order.number} — Pesanan Pembelian.` })
    const result = await printPrintRootAfterPaint({
      title: `PO ${order.number}`,
      getRoot: () => document.querySelector("[data-print-root]"),
    })
    if (!result.ok) {
      toast.error(result.error)
      setPrintingOrder(null)
    } else if (result.mode !== "same-window") {
      window.setTimeout(() => setPrintingOrder(null), 800)
    }
  }

  async function onShare(order: PurchaseOrder) {
    if (sharing) return
    setSharing(true)
    try {
      const result = await sharePurchaseOrder(order, {
        company: loadCompanyInfo(),
        vendor: findVendorByIdOrName(order.vendor) ?? null,
      })
      if (!result.ok) {
        if (!result.cancelled) toast.error(result.error)
        return
      }
      try {
        recordAudit({
          action: "export",
          module: "Procurement",
          entity: `Purchase Order ${order.number}`,
          details: `PO ${order.number} dikirim ke owner sebagai PDF (${result.method === "web-share" ? "lembar bagikan" : "unduh + WhatsApp"}).`,
        })
      } catch {
        /* audit gagal tidak boleh menggagalkan pengiriman */
      }
      if (result.method === "web-share") {
        toast.success("PO dibagikan", { description: "Pilih WhatsApp lalu kontak owner." })
        return
      }
      const openWa = () => window.open(result.waUrl, "_blank")
      toast.success(`PDF tersimpan: ${result.savedAs}`, {
        description: result.waOpened
          ? "WhatsApp dibuka di tab baru. Lampirkan file PDF tadi ke chat."
          : "Buka WhatsApp lalu lampirkan file PDF tadi ke chat.",
        duration: 15000,
        action: result.waOpened ? undefined : { label: "Buka WhatsApp", onClick: openWa },
      })
      if (result.numberError) {
        toast.warning(`${result.numberError} Pilih kontak owner secara manual, atau isi nomornya di Pengaturan > Profil.`)
      }
    } finally {
      setSharing(false)
    }
  }

  const printDocument = printingOrder ? <PoPrintDocument order={printingOrder} /> : null
  return { printingOrder, sharing, onPrint, onShare, printDocument }
}
