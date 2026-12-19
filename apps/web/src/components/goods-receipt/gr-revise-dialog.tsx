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

/** Ask for the (required) reason before saving a revision of a posted goods receipt. */
export function GrReviseDialog({
  number,
  nextRevision,
  open,
  onOpenChange,
  onConfirm,
}: {
  number: string
  nextRevision: number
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
  const trimmed = reason.trim()

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent className="sm:max-w-md" data-testid="gr-revise-dialog">
        <DialogHeader>
          <DialogTitle>
            {tx("Save revision", "Simpan revisi")} {nextRevision} · {number}
          </DialogTitle>
          <DialogDescription>
            {tx(
              "The current version is reversed with counter-entries (stock, journals, bill) and the new content is posted as the next revision. It stays one document with its history.",
              "Versi sekarang dibalik dengan catatan pembalik (stok, jurnal, tagihan) lalu isi baru diposting sebagai revisi berikutnya. Tetap satu dokumen dengan riwayatnya.",
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="gr-revise-reason">{tx("Reason for the change", "Alasan perubahan")}</Label>
          <Textarea
            id="gr-revise-reason"
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={tx("e.g. delivery note said 12, not 10", "mis. surat jalan tertulis 12, bukan 10")}
          />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => changeOpen(false)}>
            {tx("Cancel", "Batal")}
          </Button>
          <Button
            type="button"
            data-testid="gr-revise-confirm"
            disabled={!trimmed}
            onClick={() => onConfirm(trimmed)}
          >
            {tx("Save revision", "Simpan revisi")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
