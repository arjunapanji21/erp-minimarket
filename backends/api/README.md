# @starter/api — Backend kanonis kit (NestJS)

Satu implementasi server untuk semua mode berbasis NestJS (ADR-005): sidecar LAN
di PC master Tauri (Fase D) maupun cloud. Tanpa logika domain solusi — hanya
kerangka sistem + REST generik per koleksi sesuai kontrak `@starter/contracts`.

## Menjalankan

```bash
pnpm --filter @starter/api build
PORT=8787 DATABASE_FILE=./data/kit.db pnpm --filter @starter/api start
```

| Env | Default | Arti |
|---|---|---|
| `PORT` | `8787` | Port dengar |
| `DATABASE_KIND` | `sqlite` | Dialek penyimpanan: `sqlite` atau `postgres` |
| `DATABASE_FILE` | `:memory:` | Berkas SQLite (mode persisten: arahkan ke berkas, mis. `./data/kit.db`) |
| `DATABASE_URL` | `postgresql://postgres:password@127.0.0.1:5432/starter` | Koneksi PostgreSQL (dipakai bila `DATABASE_KIND=postgres`) |

Penyimpanan diabstraksi di balik interface `DataStore` (`src/database.ts`) dengan
dua implementasi berskema identik: `SqliteStore` (`node:sqlite` bawaan Node ≥22.5,
tanpa dependensi native) dan `PostgresStore` (`pg`, untuk mode cloud/Vendor Ops).
Modelnya generik: tabel `entities(collection, id, data JSON, version, deleted_at, updated_at)`,
`devices`, dan `sync_log` (cursor `seq`).

## Endpoint

| Method & path | Arti |
|---|---|
| `GET /health` | Status layanan |
| `GET /capabilities` | Deklarasi kapabilitas backend |
| `POST /pos/users` | Daftarkan user POS (PIN disimpan hash scrypt) |
| `POST /pos/pins/verify` | Verifikasi PIN user di master |
| `POST /pos/approvals/verify` | Approval supervisor: sekali pakai, terikat aksi+target, 60 detik |
| `POST /pos/shifts/open` · `POST /pos/shifts/:id/close` · `GET /pos/shifts` | Shift kasir — satu shift terbuka per `registerCode` |
| `POST /pos/sales` · `GET /pos/sales` | Ledger penjualan — unik pada `(registerCode, saleNo)` |
| `POST /collections/:name` | Create (field standar diisi server) |
| `GET /collections/:name?search&includeDeleted&limit&offset` | List |
| `GET /collections/:name/:id` | GetById (termasuk tombstone) |
| `PUT /collections/:name/:id` | Update (versi naik, `createdAt` tetap) |
| `DELETE /collections/:name/:id` | Soft delete (tombstone) |

## Uji kesesuaian kontrak

Server ini dinyatakan patuh kontrak repository bila contract suite generik hijau melawannya:

```bash
PORT=8799 DATABASE_FILE=:memory: node backends/api/dist/main.js &
API_BASE_URL=http://127.0.0.1:8799 pnpm --filter @starter/client-sdk exec node scripts/http-contract-self-check.ts
```

Untuk dialek PostgreSQL, jalankan server dengan `DATABASE_KIND=postgres DATABASE_URL=postgresql://…`
lalu ulangi perintah yang sama — suite yang sama harus hijau di kedua dialek
(terverifikasi terhadap PostgreSQL 17, 21 Okt 2026; termasuk `sync-self-check`).
