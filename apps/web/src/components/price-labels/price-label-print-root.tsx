"use client"

import {
  formatPriceId,
  formatPrintDateTime,
  maxUomsForLayout,
  type PriceLabelLayout,
  type PriceLabelProduct,
} from "@/lib/price-label-print"

type PriceLabelPrintRootProps = {
  layout: PriceLabelLayout
  products: PriceLabelProduct[]
  outletName: string
  printedAt?: Date
}

function displayUoms(product: PriceLabelProduct, layout: PriceLabelLayout) {
  return product.uoms.filter((u) => u.price > 0).slice(0, maxUomsForLayout(layout))
}

export function PriceLabelPrintRoot({
  layout,
  products,
  outletName,
  printedAt = new Date(),
}: PriceLabelPrintRootProps) {
  const when = formatPrintDateTime(printedAt)

  return (
    <div data-print-root className="hidden print:block">
      <style>{printCss(layout)}</style>
      {layout === "price_list" ? (
        <PriceListDocument products={products} outletName={outletName} when={when} />
      ) : layout === "label_display_a4" ? (
        <div className="pl-display-stack">
          {products.map((p) => {
            const uoms = displayUoms(p, layout)
            if (uoms.length === 0) return null
            return (
              <div key={p.id} className="pl-display-page">
                <div className="pl-display-name">{p.name}</div>
                <div className="pl-display-divider" />
                <div className="pl-display-prices">
                  {uoms.map((u) => (
                    <div key={u.uom} className="pl-display-row">
                      <span className="pl-currency">Rp</span>
                      <span className="pl-amount">{formatPriceId(u.price)}</span>
                      <span className="pl-uom">/{u.uom.toUpperCase()}</span>
                    </div>
                  ))}
                </div>
                <div className="pl-footer">
                  <span>{outletName}</span>
                  <span>{when} WIB</span>
                </div>
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

function PriceListDocument({
  products,
  outletName,
  when,
}: {
  products: PriceLabelProduct[]
  outletName: string
  when: string
}) {
  return (
    <div className="pl-list">
      <h1 className="pl-list-title">Daftar Harga Produk</h1>
      <p className="pl-list-meta">
        {outletName} · Dicetak: {when}
      </p>
      <table className="pl-list-table">
        <thead>
          <tr>
            <th>No</th>
            <th>SKU</th>
            <th>Nama Produk</th>
            <th>UOM</th>
            <th>Harga</th>
          </tr>
        </thead>
        <tbody>
          {products.map((p, productIndex) => {
            const uoms = displayUoms(p, "price_list")
            return uoms.map((u, idx) => (
              <tr key={`${p.id}-${u.uom}`}>
                <td>{idx === 0 ? productIndex + 1 : ""}</td>
                <td>{idx === 0 ? p.sku : ""}</td>
                <td>{idx === 0 ? p.name : ""}</td>
                <td>{u.uom.toUpperCase()}</td>
                <td>Rp {formatPriceId(u.price)}</td>
              </tr>
            ))
          })}
        </tbody>
      </table>
      <p className="pl-list-total">Total: {products.length} item</p>
    </div>
  )
}

function printCss(layout: PriceLabelLayout): string {
  const pageSize = layout === "label_display_a4" ? "A4 landscape" : "A4 portrait"

  return `
@media print {
  @page { size: ${pageSize}; margin: 12mm; }
}
.pl-currency { font-size: 9pt; }
.pl-uom { font-size: 6pt; }
.pl-footer {
  width: 100%; display: flex; justify-content: space-between; align-items: center;
  font-size: 5pt; color: #666; margin-top: auto;
}

.pl-display-stack { font-family: Arial, Helvetica, sans-serif; color: #000; }
.pl-display-page {
  width: 100%; min-height: 180mm; display: flex; flex-direction: column;
  justify-content: center; align-items: center; text-align: center;
  page-break-after: always; break-after: page; padding: 10mm;
}
.pl-display-page:last-child { page-break-after: auto; break-after: auto; }
.pl-display-name {
  font-size: 36pt; font-weight: 800; text-transform: uppercase; line-height: 1.15;
  max-width: 90%;
}
.pl-display-divider { width: 40%; height: 2px; background: #000; margin: 8mm 0; }
.pl-display-prices { display: flex; flex-direction: column; gap: 4mm; }
.pl-display-row .pl-amount { font-size: 42pt; font-weight: 800; }
.pl-display-row .pl-currency { font-size: 20pt; }
.pl-display-row .pl-uom { font-size: 16pt; }
.pl-display-page .pl-footer { margin-top: 12mm; font-size: 10pt; width: 80%; }

.pl-list { font-family: Arial, Helvetica, sans-serif; color: #000; }
.pl-list-title { font-size: 16pt; margin: 0 0 4mm; }
.pl-list-meta { font-size: 9pt; color: #444; margin: 0 0 6mm; }
.pl-list-table { width: 100%; border-collapse: collapse; font-size: 9pt; }
.pl-list-table th, .pl-list-table td {
  border: 0.5px solid #333; padding: 2mm 2.5mm; text-align: left;
}
.pl-list-table th { background: #f0f0f0; }
.pl-list-total { margin-top: 4mm; font-size: 9pt; font-weight: 700; }
`
}
