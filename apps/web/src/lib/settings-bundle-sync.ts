/**
 * #119: sinkron pengaturan toko lewat `GET /sync/settings-bundle` (satu request + ETag/304).
 * Master = sumber kebenaran: klien hanya mengunduh ulang koleksi yang etag-nya berubah,
 * memakai jalur hydrate yang sudah ada. Murni (dependensi di-inject) agar bisa diuji.
 */

export const SETTINGS_BUNDLE_ETAGS_KEY = "starter.sync.settings-bundle-etags"

type StoredEtags = { overall: string; collections: Record<string, string> }

type BundleBody = {
  etag?: string
  etags?: Record<string, string>
}

export type SettingsBundleDeps = {
  /** Fetch ke `${api}/sync/settings-bundle` dengan header autentikasi perangkat. */
  fetchBundle: (ifNoneMatch: string | null) => Promise<{ status: number; body: BundleBody | null }>
  /** Hydrate penuh satu koleksi; true = tertulis. */
  hydrate: (collection: string) => Promise<boolean>
  load: () => string | null
  save: (value: string) => void
}

function parseStored(raw: string | null): StoredEtags {
  if (!raw) return { overall: "", collections: {} }
  try {
    const parsed = JSON.parse(raw) as Partial<StoredEtags>
    return {
      overall: typeof parsed.overall === "string" ? parsed.overall : "",
      collections: parsed.collections && typeof parsed.collections === "object" ? parsed.collections : {},
    }
  } catch {
    return { overall: "", collections: {} }
  }
}

/** Mengembalikan daftar koleksi yang berhasil diperbarui ([] = tidak ada perubahan / gagal diam-diam). */
export async function refreshSettingsBundle(deps: SettingsBundleDeps): Promise<string[]> {
  const stored = parseStored(deps.load())
  let res: Awaited<ReturnType<SettingsBundleDeps["fetchBundle"]>>
  try {
    res = await deps.fetchBundle(stored.overall || null)
  } catch {
    return [] // master tidak terjangkau → pakai cache lokal
  }
  if (res.status === 304 || res.status !== 200 || !res.body?.etags) return []

  const remote = res.body.etags
  const next: StoredEtags = { overall: stored.overall, collections: { ...stored.collections } }
  const updated: string[] = []
  let allOk = true
  for (const [name, etag] of Object.entries(remote)) {
    if (stored.collections[name] === etag) continue
    let ok = false
    try {
      ok = await deps.hydrate(name)
    } catch {
      ok = false
    }
    if (ok) {
      next.collections[name] = etag
      updated.push(name)
    } else {
      allOk = false
    }
  }
  // ETag keseluruhan baru disimpan bila semua koleksi berubah berhasil — selain itu dicoba ulang.
  if (allOk && res.body.etag) next.overall = res.body.etag
  deps.save(JSON.stringify(next))
  return updated
}
