import Link from "next/link"

export default function ProductNotFound() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center px-4 text-center">
      <p className="text-sm font-semibold text-[var(--store-accent,#e11d2e)]">404</p>
      <h1 className="mt-2 text-2xl font-bold text-neutral-900">Produk tidak ditemukan</h1>
      <p className="mt-2 text-sm text-neutral-600">
        Produk mungkin belum dipublikasikan atau tautan sudah tidak berlaku.
      </p>
      <Link
        href="/produk"
        className="mt-6 inline-flex h-10 items-center rounded-md bg-[var(--store-accent,#e11d2e)] px-4 text-sm font-semibold text-white hover:opacity-90"
      >
        Kembali ke katalog
      </Link>
    </main>
  )
}
