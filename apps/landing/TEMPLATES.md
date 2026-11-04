# Landing template

> **ADR-007:** satu klien = satu template publik terkunci vendor. Template
> switcher demo sudah dihapus.

## Template 1 — grocery storefront

Pola layout mengikuti struktur e-commerce ritel (referensi: alfagift.id):

1. Utility bar (lokasi / bantuan / owner)
2. Header: logo · kategori · search · Masuk
3. Hero carousel
4. Rail kategori horizontal
5. Promo strip
6. Grid produk (rekomendasi / terbaru / per kategori)
7. Benefits band
8. Blok tentang toko (SEO)
9. Footer multi-kolom

Konten dari proyeksi publik (`getPublicSite`), bukan klon merek pihak ketiga.

## Preview

```bash
pnpm --filter @starter/landing dev
```

- Beranda: http://localhost:3001/
- Katalog: http://localhost:3001/produk
- Login owner: http://localhost:3001/login
