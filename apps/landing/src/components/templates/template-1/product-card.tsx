import Link from "next/link"
import type { PublicProduct } from "@/lib/public-site"
import { formatPrice, STOCK_LABEL } from "./format"

/** Kartu produk pola Alfagift: gambar, nama, harga, badge, CTA. */
export function ProductCard({ product }: { product: PublicProduct }) {
  const price = formatPrice(product.price)
  const out = product.stockStatus === "out"

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm transition hover:shadow-md">
      <Link href={`/produk/${encodeURIComponent(product.id)}`} className="relative block bg-neutral-50">
        <div className="relative aspect-square w-full">
          {product.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={product.imageUrl}
              alt={product.name}
              className="absolute inset-0 size-full object-contain p-3"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center text-xs text-neutral-400">
              Tidak ada gambar
            </div>
          )}
        </div>
        {product.stockStatus === "low" ? (
          <span className="absolute top-2 left-2 rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
            Menipis
          </span>
        ) : null}
        {out ? (
          <span className="absolute top-2 left-2 rounded bg-neutral-700 px-1.5 py-0.5 text-[10px] font-bold text-white">
            Habis
          </span>
        ) : null}
      </Link>

      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <Link
          href={`/produk/${encodeURIComponent(product.id)}`}
          className="line-clamp-2 min-h-[2.5rem] text-sm font-medium leading-snug text-neutral-900 hover:text-[var(--store-accent)]"
        >
          {product.name}
        </Link>
        {price ? (
          <p className="text-base font-bold text-[var(--store-accent)]">{price}</p>
        ) : (
          <p className="text-sm text-neutral-400">Harga di kasir</p>
        )}
        <p className="flex items-center gap-1 text-[11px] text-neutral-500">
          <span
            className={
              out
                ? "text-rose-600"
                : product.stockStatus === "low"
                  ? "text-amber-600"
                  : "text-emerald-600"
            }
          >
            {STOCK_LABEL[product.stockStatus]}
          </span>
          <span aria-hidden>·</span>
          <span>Siap di toko</span>
        </p>
        <Link
          href={`/produk/${encodeURIComponent(product.id)}`}
          className={`mt-auto inline-flex h-9 items-center justify-center rounded-md text-sm font-semibold ${
            out
              ? "bg-neutral-200 text-neutral-600 hover:bg-neutral-300"
              : "bg-[var(--store-accent)] text-white hover:bg-[var(--store-accent-dark)]"
          }`}
        >
          {out ? "Detail" : "Lihat"}
        </Link>
      </div>
    </article>
  )
}
