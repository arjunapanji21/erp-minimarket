"use client"

import { code128Svg } from "@/lib/code128-svg"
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
  logoUrl?: string
  printedAt?: Date
}

function displayUoms(product: PriceLabelProduct, layout: PriceLabelLayout) {
  return product.uoms.filter((u) => u.price > 0).slice(0, maxUomsForLayout(layout))
}

export function PriceLabelPrintRoot({
  layout,
  products,
  outletName,
  logoUrl,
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
      ) : layout === "label_wide" ? (
        <div className="pl-container pl-wide-container">
          {products.map((p) => {
            const uoms = displayUoms(p, layout)
            if (uoms.length === 0) return null
            const col1 = uoms[0]!
            const col2 = uoms[1]
            return (
              <div key={p.id} className="pl-label pl-wide">
                {logoUrl ? (
                  <img src={logoUrl} alt="" className="pl-watermark" />
                ) : null}
                <div className="pl-wide-header">
                  <div className="pl-name">{p.name}</div>
                  <div className="pl-sku">{p.sku}</div>
                </div>
                <div className="pl-wide-cols">
                  <WideCol uom={col1} />
                  {col2 ? (
                    <WideCol uom={col2} />
                  ) : (
                    <div className="pl-wide-col pl-wide-empty">
                      <span>—</span>
                    </div>
                  )}
                </div>
                <div className="pl-footer">
                  <span className="pl-outlet">{outletName}</span>
                  <span>{when}</span>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="pl-container pl-small-container">
          {products.map((p) => {
            const uoms = displayUoms(p, layout)
            if (uoms.length === 0) return null
            return (
              <div key={p.id} className="pl-label pl-small">
                {logoUrl ? <img src={logoUrl} alt="" className="pl-logo" /> : null}
                <div className="pl-name">{p.name}</div>
                <div className="pl-prices">
                  {uoms.map((u, idx) => (
                    <div
                      key={u.uom}
                      className={idx === 0 ? "pl-price-primary" : "pl-price-secondary"}
                    >
                      <span className="pl-currency">Rp</span>
                      <span className="pl-amount">{formatPriceId(u.price)}</span>
                      <span className="pl-uom">/{u.uom.toUpperCase()}</span>
                    </div>
                  ))}
                </div>
                <div className="pl-footer">
                  <span className="pl-outlet">{outletName}</span>
                  <span>{when}</span>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function WideCol({ uom }: { uom: { barcode: string; uom: string; price: number } }) {
  const svg = code128Svg(uom.barcode, { height: 16, moduleWidth: 1.1 })
  return (
    <div className="pl-wide-col">
      <div className="pl-uom-label">{uom.uom}</div>
      <div className="pl-price-primary">
        <span className="pl-currency">Rp</span>
        <span className="pl-amount">{formatPriceId(uom.price)}</span>
      </div>
      {svg ? (
        <div
          className="pl-barcode"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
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
  const pageSize =
    layout === "label_display_a4" ? "A4 landscape" : "A4 portrait"
  const margin =
    layout === "label_wide"
      ? "5mm"
      : layout === "label_small"
        ? "8mm"
        : layout === "label_display_a4"
          ? "12mm"
          : "12mm"

  return `
@media print {
  @page { size: ${pageSize}; margin: ${margin}; }
}
.pl-container { display: flex; flex-wrap: wrap; width: 100%; font-family: Arial, Helvetica, sans-serif; color: #000; }
.pl-small-container { gap: 0; justify-content: flex-start; }
.pl-wide-container { gap: 1.5mm; }
.pl-label { box-sizing: border-box; page-break-inside: avoid; break-inside: avoid; overflow: hidden; position: relative; }
.pl-small {
  width: 40mm; height: 30mm; padding: 1mm 1.5mm;
  border: 0.5px dashed #aaa;
  display: inline-flex; flex-direction: column; align-items: center; text-align: center;
}
.pl-wide {
  width: 90mm; height: 30mm; padding: 2mm 3mm;
  border: 0.5px solid #ccc;
  display: inline-flex; flex-direction: column;
}
.pl-logo { height: 5mm; width: auto; object-fit: contain; margin-bottom: 0.5mm; }
.pl-watermark {
  position: absolute; top: -8mm; left: -4mm; width: 100mm; height: 46mm;
  object-fit: contain; opacity: 0.2; z-index: 0; pointer-events: none;
}
.pl-name {
  font-size: 7pt; font-weight: 700; text-transform: uppercase; line-height: 1.2;
  max-height: 9mm; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  position: relative; z-index: 1;
}
.pl-wide .pl-name { font-size: 7.5pt; max-height: 10mm; text-align: left; flex: 1; }
.pl-sku { font-size: 5.5pt; color: #444; margin-left: 2mm; white-space: nowrap; position: relative; z-index: 1; }
.pl-prices { flex: 1; display: flex; flex-direction: column; justify-content: center; align-items: center; width: 100%; }
.pl-price-primary { line-height: 1.1; }
.pl-price-secondary {
  line-height: 1.1; margin-top: 0.5mm; padding-top: 0.5mm;
  border-top: 0.4px solid #ddd; font-size: 90%;
}
.pl-currency { font-size: 9pt; }
.pl-small .pl-amount { font-size: 18pt; font-weight: 700; }
.pl-wide .pl-amount { font-size: 14pt; font-weight: 700; }
.pl-uom { font-size: 6pt; }
.pl-footer {
  width: 100%; display: flex; justify-content: space-between; align-items: center;
  font-size: 5pt; color: #666; margin-top: auto; position: relative; z-index: 1;
}
.pl-outlet { font-weight: 700; color: #444; }
.pl-wide-header {
  display: flex; align-items: flex-start; justify-content: space-between;
  border-bottom: 0.5px solid #eee; padding-bottom: 1mm; margin-bottom: 1mm;
  position: relative; z-index: 1;
}
.pl-wide-cols { display: flex; flex: 1; gap: 2mm; position: relative; z-index: 1; }
.pl-wide-col {
  flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
}
.pl-wide-col:first-child { border-right: 0.5px dashed #ddd; }
.pl-wide-empty { color: #bbb; font-size: 8pt; }
.pl-uom-label { font-size: 6.5pt; font-weight: 700; text-transform: uppercase; }
.pl-barcode { margin-top: 1mm; max-width: 36mm; overflow: hidden; }
.pl-barcode svg { max-width: 100%; height: auto; display: block; margin: 0 auto; }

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
