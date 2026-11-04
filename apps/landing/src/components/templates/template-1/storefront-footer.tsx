import Link from "next/link"
import { MailIcon, PhoneIcon } from "lucide-react"
import type { PublicSiteData } from "@/lib/public-site"

export function StorefrontFooter({ site }: { site: PublicSiteData }) {
  const name = site.config.storeName || "Toko"
  const year = new Date().getFullYear()

  return (
    <footer id="bantuan" className="border-t border-neutral-200 bg-white">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-2 md:grid-cols-4 md:px-6">
        <div>
          <h3 className="text-sm font-bold text-neutral-900">Layanan Pelanggan</h3>
          <ul className="mt-3 space-y-2 text-sm text-neutral-600">
            <li>
              <Link href="/layanan-pelanggan" className="hover:text-[var(--store-accent)]">
                Kontak bisnis
              </Link>
            </li>
            <li>
              <Link href="/layanan-pelanggan" className="hover:text-[var(--store-accent)]">
                WhatsApp &amp; telepon
              </Link>
            </li>
            <li>
              <Link href="/keranjang" className="hover:text-[var(--store-accent)]">
                Kirim daftar belanja
              </Link>
            </li>
          </ul>
        </div>

        <div>
          <h3 className="text-sm font-bold text-neutral-900">Jelajahi Toko</h3>
          <ul className="mt-3 space-y-2 text-sm text-neutral-600">
            <li>
              <a href="#tentang" className="hover:text-[var(--store-accent)]">
                Tentang Kami
              </a>
            </li>
            <li>
              <Link href="/produk" className="hover:text-[var(--store-accent)]">
                Katalog Produk
              </Link>
            </li>
          </ul>
        </div>

        <div>
          <h3 className="text-sm font-bold text-neutral-900">Hubungi Kami</h3>
          <ul className="mt-3 space-y-2 text-sm text-neutral-600">
            {site.config.email ? (
              <li className="flex items-center gap-2">
                <MailIcon className="size-3.5 text-[var(--store-accent)]" />
                <a href={`mailto:${site.config.email}`} className="hover:text-[var(--store-accent)]">
                  {site.config.email}
                </a>
              </li>
            ) : null}
            {site.config.phone ? (
              <li className="flex items-center gap-2">
                <PhoneIcon className="size-3.5 text-[var(--store-accent)]" />
                <a href={`tel:${site.config.phone}`} className="hover:text-[var(--store-accent)]">
                  {site.config.phone}
                </a>
              </li>
            ) : null}
            {site.config.address ? (
              <li className="text-neutral-500">{site.config.address}</li>
            ) : null}
          </ul>
        </div>

        <div id="tentang">
          <h3 className="text-sm font-bold text-neutral-900">Tentang {name}</h3>
          <p className="mt-3 text-sm leading-relaxed text-neutral-600">
            {site.config.tagline ||
              `${name} menyediakan kebutuhan harian. Katalog di website ini
              merupakan proyeksi publik dari sistem toko — stok operasional
              tetap dikelola di aplikasi kasir.`}
          </p>
        </div>
      </div>

      <div className="border-t border-neutral-100">
        <p className="mx-auto max-w-6xl px-4 py-4 text-center text-xs text-neutral-500 md:px-6">
          © {year} {name}. Katalog publik powered by LUNAKERAS ERP.
        </p>
      </div>
    </footer>
  )
}
