import Link from "next/link"
import {
  CalendarIcon,
  InfoIcon,
  PercentIcon,
  TagIcon,
  TicketIcon,
  UsersIcon,
} from "lucide-react"
import type { PublicPromo, PublicSiteData } from "@/lib/public-site"

const DAY_LABELS = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"]

function formatDateId(isoDate?: string): string | null {
  if (!isoDate) return null
  const d = new Date(`${isoDate}T12:00:00`)
  if (!Number.isFinite(d.getTime())) return isoDate
  return d.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  })
}

function scopeLabel(promo: PublicPromo): string {
  if (promo.scope === "all") return "Semua produk"
  if (promo.scope === "category") {
    return promo.scopeValue ? `Kategori: ${promo.scopeValue}` : "Kategori tertentu"
  }
  return promo.scopeValue ? `Produk pilihan` : "Produk tertentu"
}

function scheduleLabel(promo: PublicPromo): string | null {
  const days =
    promo.scheduleDays && promo.scheduleDays.length > 0
      ? [...promo.scheduleDays]
          .sort((a, b) => a - b)
          .map((d) => DAY_LABELS[d] ?? String(d))
          .join(", ")
      : null
  const time =
    promo.scheduleStartTime || promo.scheduleEndTime
      ? `${promo.scheduleStartTime || "00:00"}–${promo.scheduleEndTime || "23:59"}`
      : null
  if (!days && !time) return null
  return [days || "Setiap hari", time].filter(Boolean).join(" · ")
}

function periodLabel(promo: PublicPromo): string {
  const start = formatDateId(promo.startsAt)
  const end = formatDateId(promo.endsAt)
  if (start && end) return `${start} – ${end}`
  if (end) return `Hingga ${end}`
  if (start) return `Mulai ${start}`
  return "Berlaku di toko"
}

function productHref(promo: PublicPromo): string {
  if (promo.scope === "category" && promo.scopeValue) {
    return `/produk?q=${encodeURIComponent(promo.scopeValue)}`
  }
  if (promo.scope === "item" && promo.scopeValue) {
    return `/produk/${encodeURIComponent(promo.scopeValue)}`
  }
  return "/produk"
}

function PromoCard({ promo }: { promo: PublicPromo }) {
  const upcoming = promo.status === "scheduled"
  const schedule = scheduleLabel(promo)

  return (
    <article
      className={`flex flex-col overflow-hidden rounded-2xl border bg-white shadow-sm ${
        upcoming ? "border-amber-200" : "border-neutral-200"
      }`}
    >
      <div
        className={`flex items-start justify-between gap-3 px-5 py-4 ${
          upcoming
            ? "bg-amber-50"
            : "bg-[linear-gradient(135deg,var(--store-accent)_0%,var(--store-accent-dark)_100%)] text-white"
        }`}
      >
        <div className="min-w-0">
          <p
            className={`text-[11px] font-semibold tracking-wide uppercase ${
              upcoming ? "text-amber-800" : "text-white/80"
            }`}
          >
            {upcoming ? "Segera hadir" : "Promo aktif"}
          </p>
          <p
            className={`mt-1 text-2xl font-bold tracking-tight ${
              upcoming ? "text-amber-950" : "text-white"
            }`}
          >
            {promo.headline}
          </p>
        </div>
        <span
          className={`flex size-10 shrink-0 items-center justify-center rounded-full ${
            upcoming ? "bg-amber-100 text-amber-800" : "bg-white/20 text-white"
          }`}
        >
          {promo.code ? (
            <TicketIcon className="size-5" />
          ) : (
            <PercentIcon className="size-5" />
          )}
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-3 px-5 py-4">
        <div>
          <h2 className="text-base font-bold text-neutral-900">{promo.name}</h2>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-neutral-500">
            <TagIcon className="size-3.5 shrink-0" />
            {scopeLabel(promo)}
          </p>
        </div>

        <dl className="space-y-1.5 text-sm text-neutral-600">
          <div className="flex items-start gap-2">
            <CalendarIcon className="mt-0.5 size-3.5 shrink-0 text-neutral-400" />
            <div>
              <dt className="sr-only">Periode</dt>
              <dd>{periodLabel(promo)}</dd>
              {schedule ? (
                <dd className="text-xs text-neutral-500">{schedule}</dd>
              ) : null}
            </div>
          </div>
          {promo.memberOnly ? (
            <div className="flex items-center gap-2 text-xs text-neutral-500">
              <UsersIcon className="size-3.5 shrink-0" />
              Khusus member toko
            </div>
          ) : null}
          {promo.minSubtotal && promo.minSubtotal > 0 ? (
            <p className="text-xs text-neutral-500">
              Min. belanja Rp {Math.round(promo.minSubtotal).toLocaleString("id-ID")}
            </p>
          ) : null}
          {promo.minQty && promo.minQty > 0 ? (
            <p className="text-xs text-neutral-500">Min. {promo.minQty} pcs</p>
          ) : null}
        </dl>

        {promo.code ? (
          <div className="rounded-lg border border-dashed border-neutral-200 bg-neutral-50 px-3 py-2">
            <p className="text-[11px] font-medium tracking-wide text-neutral-500 uppercase">
              Kode di kasir
            </p>
            <p className="mt-0.5 font-mono text-sm font-bold tracking-wider text-neutral-900">
              {promo.code}
            </p>
          </div>
        ) : null}

        <div className="mt-auto pt-1">
          <Link
            href={productHref(promo)}
            className="inline-flex h-10 w-full items-center justify-center rounded-md bg-[var(--store-accent)] text-sm font-semibold text-white hover:bg-[var(--store-accent-dark)]"
          >
            Lihat produk terkait
          </Link>
        </div>
      </div>
    </article>
  )
}

export function PromoPage({ site }: { site: PublicSiteData }) {
  const promos = site.promos ?? []
  const active = promos.filter((p) => p.status === "active")
  const upcoming = promos.filter((p) => p.status === "scheduled")
  const storeName = site.config.storeName || "Toko"

  return (
    <main className="mx-auto max-w-6xl px-4 py-5 md:px-6 md:py-8">
      <nav className="mb-4 flex flex-wrap items-center gap-2 text-sm text-neutral-500">
        <Link href="/" className="hover:text-[var(--store-accent)]">
          Beranda
        </Link>
        <span aria-hidden>/</span>
        <span className="text-neutral-800">Promo</span>
      </nav>

      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-neutral-900 sm:text-3xl">
            Promo &amp; penawaran
          </h1>
          <p className="mt-1 text-sm text-neutral-500">
            {promos.length > 0
              ? `${active.length} aktif${upcoming.length ? ` · ${upcoming.length} segera hadir` : ""}`
              : "Belum ada promo dipublikasikan"}
            {site.publishedAt
              ? ` · diperbarui ${new Date(site.publishedAt).toLocaleString("id-ID")}`
              : ""}
          </p>
        </div>
        <Link
          href="/produk"
          className="text-sm font-medium text-[var(--store-accent)] hover:underline"
        >
          ← Katalog produk
        </Link>
      </div>

      <div className="mb-6 flex gap-2.5 rounded-xl border border-neutral-200 bg-neutral-50 px-3.5 py-3 text-sm text-neutral-700">
        <InfoIcon className="mt-0.5 size-4 shrink-0 text-[var(--store-accent)]" />
        <p className="leading-relaxed">
          Promo di halaman ini mengikuti data terbaru dari {storeName}. Sebutkan
          nama atau kode promo saat belanja di toko, atau tanyakan lewat{" "}
          <Link
            href="/layanan-pelanggan"
            className="font-medium text-[var(--store-accent)] hover:underline"
          >
            layanan pelanggan
          </Link>
          .
        </p>
      </div>

      {promos.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-neutral-200 bg-white px-6 py-16 text-center">
          <PercentIcon className="mx-auto size-10 text-neutral-300" />
          <p className="mt-3 font-medium text-neutral-800">Belum ada promo aktif</p>
          <p className="mt-1 text-sm text-neutral-500">
            Pantau halaman ini lagi nanti, atau jelajahi katalog produk kami.
          </p>
          <Link
            href="/produk"
            className="mt-5 inline-flex h-10 items-center justify-center rounded-md bg-[var(--store-accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--store-accent-dark)]"
          >
            Jelajahi produk
          </Link>
        </div>
      ) : (
        <div className="space-y-8">
          {active.length > 0 ? (
            <section>
              <h2 className="mb-3 text-sm font-bold tracking-wide text-neutral-500 uppercase">
                Sedang berlangsung
              </h2>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {active.map((promo) => (
                  <PromoCard key={promo.id} promo={promo} />
                ))}
              </div>
            </section>
          ) : null}

          {upcoming.length > 0 ? (
            <section>
              <h2 className="mb-3 text-sm font-bold tracking-wide text-neutral-500 uppercase">
                Segera hadir
              </h2>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {upcoming.map((promo) => (
                  <PromoCard key={promo.id} promo={promo} />
                ))}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </main>
  )
}
