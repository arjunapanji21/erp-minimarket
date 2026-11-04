import {
  ClockIcon,
  PackageIcon,
  SparklesIcon,
  TruckIcon,
} from "lucide-react"

const BENEFITS = [
  {
    icon: TruckIcon,
    title: "Ambil di toko",
    body: "Lihat katalog online, belanja langsung di outlet terdekat.",
  },
  {
    icon: ClockIcon,
    title: "Stok terkini",
    body: "Status tersedia / menipis / habis dari snapshot publikasi toko.",
  },
  {
    icon: SparklesIcon,
    title: "Harga transparan",
    body: "Harga jual mengikuti data yang dipublikasikan master POS.",
  },
  {
    icon: PackageIcon,
    title: "Lebih lengkap",
    body: "Kebutuhan harian, minuman, kebersihan, dan lainnya.",
  },
] as const

/** Band manfaat pola coral Alfagift. */
export function BenefitsBand({ storeName }: { storeName: string }) {
  return (
    <section className="mt-6 bg-[linear-gradient(180deg,var(--store-accent)_0%,var(--store-accent-dark)_100%)] text-white">
      <div className="mx-auto max-w-6xl px-4 py-10 md:px-6 md:py-14">
        <h2 className="text-center text-xl font-bold tracking-tight sm:text-2xl">
          Yuk, belanja di {storeName} dan dapatkan keuntungannya!
        </h2>
        <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {BENEFITS.map((b) => (
            <div key={b.title} className="flex flex-col items-center text-center">
              <span className="flex size-14 items-center justify-center rounded-full bg-white/95 text-[var(--store-accent-dark)] shadow">
                <b.icon className="size-7" />
              </span>
              <h3 className="mt-3 text-sm font-bold">{b.title}</h3>
              <p className="mt-1 max-w-[16rem] text-xs leading-relaxed text-white/90">
                {b.body}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
