import Link from "next/link"
import {
  ClockIcon,
  GlobeIcon,
  MailIcon,
  MapPinIcon,
  MessageCircleIcon,
  PhoneIcon,
  ShoppingBasketIcon,
} from "lucide-react"
import type { PublicSiteData } from "@/lib/public-site"
import {
  googleMapsSearchUrl,
  toWhatsAppDigits,
} from "@/lib/cart-store"

type Props = {
  site: PublicSiteData
  whatsappFallback?: string
}

export function CustomerServicePage({ site, whatsappFallback }: Props) {
  const name = site.config.storeName || "Toko"
  const phone = site.config.phone?.trim() || whatsappFallback?.trim() || ""
  const email = site.config.email?.trim() || ""
  const address = site.config.address?.trim() || ""
  const website = site.config.website?.trim() || ""
  const waDigits = phone ? toWhatsAppDigits(phone) : null
  const waUrl = waDigits
    ? `https://wa.me/${waDigits}?text=${encodeURIComponent(
        `Halo ${name},\nSaya ingin bertanya seputar produk / layanan toko.\nTerima kasih.`,
      )}`
    : null
  const mapsUrl = address ? googleMapsSearchUrl(address) : null
  const hasContact = Boolean(phone || email || address || website)

  return (
    <main className="mx-auto max-w-3xl px-4 py-5 md:px-6 md:py-8">
      <nav className="mb-4 flex flex-wrap items-center gap-2 text-sm text-neutral-500">
        <Link href="/" className="hover:text-[var(--store-accent)]">
          Beranda
        </Link>
        <span aria-hidden>/</span>
        <span className="text-neutral-800">Layanan Pelanggan</span>
      </nav>

      <header className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-neutral-900 sm:text-3xl">
          Layanan Pelanggan
        </h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-neutral-600">
          Tim {name} siap membantu Anda seputar produk, ketersediaan stok, dan
          daftar belanja. Silakan hubungi kami melalui kontak di bawah.
        </p>
      </header>

      {waUrl ? (
        <a
          href={waUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mb-5 flex items-center gap-3 rounded-xl bg-[#25D366] px-4 py-3.5 text-white shadow-sm transition hover:bg-[#128C7E]"
        >
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white/20">
            <MessageCircleIcon className="size-5" />
          </span>
          <span className="min-w-0 flex-1 text-left">
            <span className="block text-sm font-semibold">Chat WhatsApp</span>
            <span className="block text-xs text-white/90">
              Tanya stok, kirim daftar belanja, atau follow-up pesanan
            </span>
          </span>
          <span className="shrink-0 text-sm font-semibold">Buka →</span>
        </a>
      ) : null}

      <section className="overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-sm">
        <div className="border-b border-neutral-100 px-5 py-4">
          <h2 className="text-sm font-bold text-neutral-900">Kontak bisnis</h2>
          <p className="mt-0.5 text-xs text-neutral-500">{name}</p>
        </div>

        {hasContact ? (
          <ul className="divide-y divide-neutral-100">
            {phone ? (
              <li>
                <a
                  href={`tel:${phone}`}
                  className="flex items-start gap-3 px-5 py-4 transition hover:bg-neutral-50"
                >
                  <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--store-accent)]/10 text-[var(--store-accent)]">
                    <PhoneIcon className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-neutral-500">
                      Telepon
                    </span>
                    <span className="mt-0.5 block text-sm font-semibold text-neutral-900">
                      {phone}
                    </span>
                  </span>
                </a>
              </li>
            ) : null}

            {waUrl ? (
              <li>
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-start gap-3 px-5 py-4 transition hover:bg-neutral-50"
                >
                  <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-[#25D366]/15 text-[#128C7E]">
                    <MessageCircleIcon className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-neutral-500">
                      WhatsApp
                    </span>
                    <span className="mt-0.5 block text-sm font-semibold text-neutral-900">
                      {phone}
                    </span>
                    <span className="mt-0.5 block text-xs text-neutral-500">
                      Respon lebih cepat untuk pertanyaan produk &amp; daftar
                      belanja
                    </span>
                  </span>
                </a>
              </li>
            ) : null}

            {email ? (
              <li>
                <a
                  href={`mailto:${email}`}
                  className="flex items-start gap-3 px-5 py-4 transition hover:bg-neutral-50"
                >
                  <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--store-accent)]/10 text-[var(--store-accent)]">
                    <MailIcon className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-neutral-500">
                      Email
                    </span>
                    <span className="mt-0.5 block break-all text-sm font-semibold text-neutral-900">
                      {email}
                    </span>
                  </span>
                </a>
              </li>
            ) : null}

            {address ? (
              <li>
                {mapsUrl ? (
                  <a
                    href={mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-start gap-3 px-5 py-4 transition hover:bg-neutral-50"
                  >
                    <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--store-accent)]/10 text-[var(--store-accent)]">
                      <MapPinIcon className="size-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-medium text-neutral-500">
                        Alamat toko
                      </span>
                      <span className="mt-0.5 block text-sm font-semibold text-neutral-900">
                        {address}
                      </span>
                      <span className="mt-1 inline-block text-xs font-semibold text-[var(--store-accent)]">
                        Buka di Google Maps →
                      </span>
                    </span>
                  </a>
                ) : (
                  <div className="flex items-start gap-3 px-5 py-4">
                    <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--store-accent)]/10 text-[var(--store-accent)]">
                      <MapPinIcon className="size-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-medium text-neutral-500">
                        Alamat toko
                      </span>
                      <span className="mt-0.5 block text-sm font-semibold text-neutral-900">
                        {address}
                      </span>
                    </span>
                  </div>
                )}
              </li>
            ) : null}

            {website ? (
              <li>
                <a
                  href={website.startsWith("http") ? website : `https://${website}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-start gap-3 px-5 py-4 transition hover:bg-neutral-50"
                >
                  <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--store-accent)]/10 text-[var(--store-accent)]">
                    <GlobeIcon className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-neutral-500">
                      Website
                    </span>
                    <span className="mt-0.5 block break-all text-sm font-semibold text-neutral-900">
                      {website}
                    </span>
                  </span>
                </a>
              </li>
            ) : null}
          </ul>
        ) : (
          <div className="px-5 py-8 text-center text-sm text-neutral-500">
            Kontak bisnis belum dipublikasikan. Silakan coba lagi setelah toko
            memperbarui informasi perusahaan.
          </div>
        )}
      </section>

      <section className="mt-5 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-600">
            <ClockIcon className="size-4" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-neutral-900">Jam layanan</h2>
            <p className="mt-1 text-sm leading-relaxed text-neutral-600">
              Respon WhatsApp mengikuti jam operasional outlet. Untuk pertanyaan
              di luar jam buka, Anda tetap bisa mengirim pesan — kami akan
              membalas pada kesempatan berikutnya.
            </p>
          </div>
        </div>
      </section>

      <section className="mt-5 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-bold text-neutral-900">Cara kami membantu</h2>
        <ul className="mt-3 space-y-2.5 text-sm text-neutral-600">
          <li className="flex gap-2">
            <span className="font-semibold text-[var(--store-accent)]">1.</span>
            <span>
              Susun daftar belanja di katalog, lalu kirim via WhatsApp untuk
              konfirmasi ketersediaan.
            </span>
          </li>
          <li className="flex gap-2">
            <span className="font-semibold text-[var(--store-accent)]">2.</span>
            <span>
              Tanya produk tertentu atau follow-up pesanan yang sudah dikirim.
            </span>
          </li>
          <li className="flex gap-2">
            <span className="font-semibold text-[var(--store-accent)]">3.</span>
            <span>
              Kunjungi outlet untuk berbelanja langsung — alamat tersedia di
              atas.
            </span>
          </li>
        </ul>

        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <Link
            href="/keranjang"
            className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-md bg-[var(--store-accent)] text-sm font-semibold text-white hover:bg-[var(--store-accent-dark)]"
          >
            <ShoppingBasketIcon className="size-4" />
            Lihat keranjang
          </Link>
          <Link
            href="/produk"
            className="inline-flex h-11 flex-1 items-center justify-center rounded-md border border-neutral-200 bg-white text-sm font-medium text-neutral-800 hover:bg-neutral-50"
          >
            Jelajahi produk
          </Link>
        </div>
      </section>
    </main>
  )
}
