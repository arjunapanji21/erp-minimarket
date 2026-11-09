# Large-catalog mitigation (28k+ SKU)

Checklist mitigasi performa untuk katalog besar dan koleksi yang tumbuh. Status Wave 0 + Phase 2 struktural: **sudah diimplementasi** di branch fitur terkait.

## Diagnosis

| Lapisan | Masalah @ 28k SKU |
|---------|-------------------|
| Nest SQLite | Sudah per-row — OK |
| Sync plan | Dulu O(n) hash seluruh katalog per edit |
| Local storage | Dulu satu blob JSON ~8MB per rewrite |
| UI Select/datalist | Mount 28k node → freeze |
| Master Item table | Dulu full array ke TanStack (Phase 1: index + slice) |

## Sudah dikirim (Phase 1 + Phase 2 + Wave 0)

- Master Item: indeks pencarian, `manualPagination`, laporan lazy
- Dirty sync: `planSyncDirtyFromBase` + hint `dirtyIds`/`deletedIds`
- Storage: `starter.inventory.meta` + `starter.inventory.row.<id>`
- Hydrate inventori: tulis per page rows (bukan array tumbuh)
- `InventoryProductPicker` menggantikan Select penuh di SO/QT/BOM/QC/MI/stock movements/promotions exclusions
- Stock views balance + valuations table: `manualPagination`

## Wave 1 — hot path (1–2 minggu)

- [x] Satukan `InventoryCatalogIndex` (haystack + scan map) + `useInventoryCatalogIndex`
- [x] Wire GR lines + stock-opname ke indeks; `findInventoryByScanCode` O(1) via cache map
- [x] Price-labels: search index di atas katalog snapshot
- [x] Dashboard cards: counter low/out dari `stockStats` di `starter.inventory.meta` (tanpa full catalog parse di Ringkasan)
- [x] `CustomerCombobox` / `VendorCombobox`: wajib ketik; max 40 hasil

## Wave 2 — tabel TanStack masih penuh

- [x] `manualPagination` pada customer/vendor, stock-movements, GR, GL, AP/AR, stock-views card/batch
- [x] Customer management: slice + manualPagination
- [x] Stock views card/batch tabs: paginate

## Wave 3 — wajib server/query

- [x] GL journals: list/page/q + filter `kind`/`from`/`to` di Nest + LoadMore di UI
- [x] Stock movements historis: query server `kind=movement` (+ paging master)
- [x] POS sales di luar retention lokal: history API (`from`/`to`/`memberId`/`status`/`q`)
- [x] Analytics / period reports: agregat server (`/pos/sales/report-digest`)

## Non-goals (sementara)

- Client SQLite query API penuh (setelah Wave 1–2 terbukti)
- Ubah schema Nest entities (sudah per-SKU)

## Verifikasi cepat

1. Edit 1 SKU di Master Item → sync UI ringan; tidak “Menghitung 28.000 baris…”
2. Setelah migrasi storage: ada `starter.inventory.meta` + banyak `starter.inventory.row.*`
3. Buka form SO/QT/BOM → tidak freeze; ketik untuk cari SKU
4. Import CSV massal tanpa dirty hint → full plan masih jalan
