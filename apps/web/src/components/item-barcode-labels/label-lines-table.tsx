"use client"

import { Input } from "@starter/ui/input"
import { useTx } from "@/lib/i18n"
import { formatLabelPrice, type ItemBarcodeLabelLine } from "@/lib/item-barcode-label"

type LabelLinesTableProps = {
  lines: ItemBarcodeLabelLine[]
  onLinesChange: (lines: ItemBarcodeLabelLine[]) => void
}

/** Selected items with a per-line sticker qty (0 = skip). */
export function LabelLinesTable({ lines, onLinesChange }: LabelLinesTableProps) {
  const tx = useTx()

  function setCopies(index: number, value: string) {
    const n = Math.max(0, Math.min(9999, Math.floor(Number(value) || 0)))
    onLinesChange(lines.map((line, i) => (i === index ? { ...line, copies: n } : line)))
  }

  if (lines.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {tx(
          "No printable lines (need received qty and a linked item).",
          "Tidak ada baris yang bisa dicetak (butuh qty diterima + item terhubung).",
        )}
      </p>
    )
  }

  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-muted-foreground text-left text-xs">
          <tr>
            <th className="px-3 py-2 font-medium">{tx("Item", "Barang")}</th>
            <th className="px-3 py-2 font-medium">{tx("Price", "Harga")}</th>
            <th className="w-24 px-3 py-2 font-medium">{tx("Qty", "Qty")}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => (
            <tr key={`${line.itemId}-${line.unit}-${index}`} className="border-t">
              <td className="px-3 py-2">
                <div className="leading-snug font-medium">{line.name}</div>
                <div className="text-muted-foreground text-xs tabular-nums">
                  {line.barcode}
                  {line.unit ? ` · ${line.unit}` : ""}
                </div>
              </td>
              <td className="px-3 py-2 tabular-nums">{formatLabelPrice(line.sellPrice)}</td>
              <td className="px-3 py-2">
                <Input
                  type="number"
                  min={0}
                  max={9999}
                  className="h-8"
                  aria-label={`Qty label ${line.name}`}
                  value={line.copies}
                  onChange={(e) => setCopies(index, e.target.value)}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
