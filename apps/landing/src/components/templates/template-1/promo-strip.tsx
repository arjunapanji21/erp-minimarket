import Link from "next/link"
import { SmartphoneIcon } from "lucide-react"

/** Banner strip pola Alfagift (download/CTA). */
export function PromoStrip({ storeName }: { storeName: string }) {
  return (
    <section className="mx-auto max-w-6xl px-4 py-2 md:px-6">
      <div className="flex flex-col items-start justify-between gap-4 overflow-hidden rounded-xl bg-[linear-gradient(90deg,var(--store-accent)_0%,var(--store-accent-dark)_55%,color-mix(in_srgb,var(--store-accent)_40%,white)_100%)] px-5 py-4 text-white sm:flex-row sm:items-center md:px-8">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-full bg-white/20">
            <SmartphoneIcon className="size-5" />
          </span>
          <div>
            <p className="text-base font-bold sm:text-lg">
              Belanja di {storeName} lebih praktis
            </p>
            <p className="mt-0.5 text-sm text-white/90">
              Cek promo terkini, susun daftar belanja, lalu konfirmasi ke toko
              lewat WhatsApp.
            </p>
          </div>
        </div>
        <Link
          href="/promo"
          className="inline-flex shrink-0 items-center rounded-full bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-white/90"
        >
          Lihat promo
        </Link>
      </div>
    </section>
  )
}
