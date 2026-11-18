import { useMemo, useState } from "react"
import { toast } from "sonner"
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
import { formatMoney, loadCurrencySettings } from "@/lib/currency-settings"
import { postPurchaseReturnToAp, resolveGrInvoiceAmount } from "@/lib/gr-ap-bridge"
import {
  createPurchaseReturn,
  grReturnValue,
  loadGrStore,
  returnableQty,
  type GoodsReceipt,
  type GrStore,
} from "@/lib/gr-store"
import { businessDate } from "@/lib/business-day"

/**
 * #224: retur pembelian (nota debet) untuk penerimaan yang sudah diposting — stok keluar,
 * tagihan pemasok dipotong (atau pemasok mengembalikan uang bila sudah dibayar), jurnal GL.
 */
export function PurchaseReturnDialog({
  receipt,
  open,
  onOpenChange,
  onCommitted,
}: {
  receipt: GoodsReceipt
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called with the updated GR store after the return was saved. */
  onCommitted: (store: GrStore) => void
}) {
  const [qty, setQty] = useState<Record<string, string>>({})
  const [reason, setReason] = useState("")
  const [date, setDate] = useState(() => businessDate(new Date()))
  const billAmount = useMemo(() => resolveGrInvoiceAmount(receipt), [receipt])
  const lines = useMemo(
    () =>
      receipt.lines
        .filter((l) => l.receivedQty > 0)
        .map((l) => ({ line: l, max: returnableQty(receipt, l.id) })),
    [receipt],
  )
  const picked = lines
    .map(({ line }) => ({ lineId: line.id, qty: Math.max(0, Number(qty[line.id]) || 0) }))
    .filter((l) => l.qty > 0)
  const value = grReturnValue(receipt, picked, billAmount)

  function reset() {
    setQty({})
    setReason("")
  }

  function submit() {
    const result = createPurchaseReturn(loadGrStore(), receipt.id, {
      date,
      reason,
      lines: picked,
      billAmount,
    })
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    onCommitted(result.store)
    const money = postPurchaseReturnToAp(result.receipt, result.ret)
    const currency = loadCurrencySettings()
    if (!money.ok) {
      toast.error(money.error)
    } else {
      const parts = [
        money.apReduced > 0 ? `tagihan dipotong ${formatMoney(money.apReduced, currency)}` : "",
        money.cashRefund > 0 ? `uang kembali dari pemasok ${formatMoney(money.cashRefund, currency)}` : "",
      ].filter(Boolean)
      toast.success(`Retur ${result.ret.number} tersimpan`, {
        description: `Stok berkurang pada ${result.stockLines} item${parts.length ? `; ${parts.join(", ")}` : ""}.`,
      })
    }
    reset()
    onOpenChange(false)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset()
        onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-2xl" data-testid="purchase-return-dialog">
        <DialogHeader>
          <DialogTitle>Retur pembelian · {receipt.number}</DialogTitle>
          <DialogDescription>
            Barang keluar dari stok. Nilainya memotong sisa tagihan pemasok; bagian yang sudah dibayar
            dicatat sebagai uang kembali dari pemasok (Kas).
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="max-h-72 overflow-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Barang</th>
                  <th className="px-3 py-2 text-right">Diterima</th>
                  <th className="px-3 py-2 text-right">Bisa diretur</th>
                  <th className="px-3 py-2 text-right">Qty retur</th>
                </tr>
              </thead>
              <tbody>
                {lines.map(({ line, max }) => (
                  <tr key={line.id} className="border-t">
                    <td className="px-3 py-2">
                      <div className="font-medium">{line.description}</div>
                      <div className="text-xs text-muted-foreground">{line.unit}</div>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{line.receivedQty}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{max}</td>
                    <td className="px-3 py-2 text-right">
                      <Input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={max}
                        step="any"
                        className="ms-auto h-8 w-24 text-right"
                        disabled={max <= 0}
                        aria-label={`Qty retur ${line.description}`}
                        value={qty[line.id] ?? ""}
                        onChange={(e) => setQty((p) => ({ ...p, [line.id]: e.target.value }))}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="pr-reason">Alasan retur</Label>
              <Input
                id="pr-reason"
                value={reason}
                placeholder="Rusak, kedaluwarsa, salah kirim…"
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="pr-date">Tanggal retur</Label>
              <Input id="pr-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <p className="text-sm">
            Nilai retur: <span className="font-semibold tabular-nums">{formatMoney(value, loadCurrencySettings())}</span>
            <span className="text-muted-foreground"> (harga tagihan, termasuk PPN bila ada)</span>
          </p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="button" onClick={submit} disabled={picked.length === 0 || !reason.trim()}>
            Simpan retur
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
