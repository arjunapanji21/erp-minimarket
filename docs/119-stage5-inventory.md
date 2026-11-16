# #119 tahap 5 — inventaris migrasi store slave (draft)

Fakta kode saat ini (diverifikasi): 47 berkas `apps/web/src/lib/*-store.ts`; 34 koleksi sudah terikat ke Nest lewat `business-collections.ts` (hydrate + `scheduleCollectionSync`); layar POS di slave hanya menarik 15 koleksi (`CASHIER_LIVE_COLLECTIONS`); koleksi back-office hanya dibuka master untuk sesi manager (`MANAGER_READ_COLLECTIONS`). Jadi "migrasi" = mengganti cache localStorage sinkron di slave dengan read-through/write-through (lapisan tahap 2), bukan membuat sinkronisasi dari nol.

## Klasifikasi risiko
| Tingkat | Store (kunci) | Catatan |
|---|---|---|
| **L — lokal murni** (tidak dimigrasi) | lan-role, cloud-relay, setup-completed, mode terang/gelap, printer | per perangkat; tes klasifikasi kunci memastikan |
| **A — pengaturan** | company_profile, tax, currency, erp_modules, theme, branding, roles, unit_master, product_groups/categories, loyalty_config, pos_payment_accounts, outlets | objek kecil, ETag; sudah ada `/settings/bundle` |
| **B — data induk** | vendors, customers, members, promos, voucher_programs, employees | daftar sedang; pelanggan/member dibaca kasir |
| **C — dokumen back-office** (manager saja) | PR, PO, RFQ, GR, quotations, sales orders, DO, leads, BOM, work orders, QC, material issuance, attendance, payroll, performance, timesheet, AP, AR, GL, cash_bank, fixed assets, budgeting, valuation, files, messaging, reminders, audit | tidak dimuat di layar kasir; risiko = UI sinkron membaca array besar |
| **D — kritis POS/stok** | inventory (20k+ SKU), pos_sales, cash_movements, pos_security_policy/shift, stock_movements, stock_taking | ledger kasir + outbox tidak boleh disentuh sembarangan; terakhir |

## Urutan kerja (satu cabang integrasi, PR kecil `[skip release]`)
0. Lapisan data tahap 2 (`readThrough`/`writeThrough`, TTL, ETag, delta cursor, banner usang) + tes unit. Tanpa ini tahap lain tidak bisa mulai.
1. Tingkat A → 2. Tingkat B → 3. Tingkat C → 4. Tingkat D.
Tiap tingkat: tes self-check baru, e2e Playwright (`pos-flow`, `store-sim`, `inventory-master-remote`, `perf-throttle`) hijau, lalu uji di toko pilot. **Tidak ada rilis sampai seluruh tingkat selesai dan e2e 100%** (syarat pengguna).

## Perlu diputuskan
- Cabang integrasi tunggal (merge sekali, rilis sekali) vs PR berurutan ke `main` dengan `[skip release]`. Rekomendasi: PR berurutan `[skip release]` agar review kecil; rilis hanya setelah tingkat D.
- Verifikasi di `tokozidan` (20k+ SKU) wajib sebelum tingkat D.
