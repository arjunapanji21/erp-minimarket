import { useState } from "react"
import { Button } from "@starter/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import { Label } from "@starter/ui/label"
import { Textarea } from "@starter/ui/textarea"
import { useTx } from "@/lib/i18n"
import type { GoodsReceipt } from "@/lib/gr-store"

/**
 * Confirmation before reversing a posted goods receipt. A reversal posts counter-entries (stock,
 * journals, payment, bill) and keeps the document — it is not a delete.
 */
export function GrReverseDialog({
  receipt,
  open,
  onOpenChange,
  onConfirm,
}: {
  receipt: GoodsReceipt | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (reason: string) => void
}) {
  const tx = useTx()
  const [reason, setReason] = useState("")
  function changeOpen(next: boolean) {
    if (!next) setReason("")
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent className="sm:max-w-md" data-testid="gr-reverse-dialog">
        <DialogHeader>
          <DialogTitle>
            {tx("Reverse receipt", "Batalkan & balik penerimaan")} {receipt?.number}
          </DialogTitle>
          <DialogDescription>
            {tx(
              "Stock, journals, any down payment and the supplier bill are reversed with counter-entries. The document stays in the list as 'Reversed'.",
              "Stok, jurnal, DP/pembayaran saat terima, dan tagihan pemasok dibalik dengan catatan pembalik. Dokumen tetap ada di daftar dengan status 'Dibalik'.",
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="gr-reverse-reason">{tx("Reason (optional)", "Alasan (opsional)")}</Label>
          <Textarea
            id="gr-reverse-reason"
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={tx("e.g. wrong quantity entered", "mis. salah input qty")}
          />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => changeOpen(false)}>
            {tx("Cancel", "Batal")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            data-testid="gr-reverse-confirm"
            onClick={() => {
              const text = reason.trim()
              setReason("")
              onConfirm(text)
            }}
          >
            {tx("Reverse receipt", "Balik penerimaan")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
