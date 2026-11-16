
## Temuan setelah menelusuri kode (revisi rencana)
Diverifikasi di `collection-write-policy.ts`, `settings-bundle-sync.ts`, `settings-page.tsx`, `store-theme.ts`:

- **Tingkat A sudah master-authoritative.** Koleksi pengaturan (`company_profile`, `tax_settings`, `currency_settings`, `erp_modules`, `loyalty_config`, `roles`, `theme/branding`, `pos_payment_accounts`, `outlets`, `pos_security_policy`) ada di `CLIENT_MASTER_WRITE_ONLY` (cermin server E14, jadi 403 bila dipaksa). Slave tidak bisa mengubahnya (`storeConfigReadOnly`, `followsMaster`) dan membaca lewat `/sync/settings-bundle` dengan ETag/304. **Tidak perlu migrasi kode**; sisa hanya tanda "data dari cache" (kosmetik, dipasang lewat lapisan `read-through.ts` pada tahap berikutnya).
- **Semua store menulis lewat satu pintu**: `syncStorageKeyToNest` → `scheduleCollectionSync` (tulis lokal dulu, dorong ke master dengan antrean ulang). Jadi tahap 5 bukan 47 penulisan ulang store, melainkan perubahan pada pintu itu plus store yang menulis ke master (write-behind → write-through).
- **Celah nyata yang tersisa** (dikerjakan berikutnya, urut risiko):
  1. Koleksi yang boleh ditulis kasir (`members`, `customers`, `sales_orders`, `delivery_orders`, `quotations`, `leads`, `reminders`, `attendance`, `timesheets`, `audit_logs`): ditulis lokal lalu didorong; saat master tidak terjangkau tidak ada penguncian, jadi dua perangkat bisa berbeda sampai sinkron. Perlu antrean yang terlihat + penanganan 409.
  2. Koleksi manager (tingkat C): pembacaan masih memuat seluruh array ke localStorage (tahap 4: halaman dari master).
  3. Tingkat D: inventory 20k+ SKU dan ledger POS (sudah punya outbox; hanya perlu verifikasi di `tokozidan`).
- Rencana revisi: A selesai (hanya banner) → B/kasir-writable (celah 1) → C (celah 2, bersama tahap 4) → D (celah 3).

## Kesimpulan tingkat B dan C (diverifikasi)

**Tingkat B (data induk): tidak perlu menulis ulang store.** `members`, `customers`, `promos`, `voucher_programs`, `vendors`, `employees` sudah terikat ke Nest (`business-collections.ts`), dihidrasi dari master, dan ditulis lewat `scheduleCollectionSync` dengan antrean ulang serta banner (#159). Izin tulis/baca ditegakkan server (`access/collection-policy.ts`) dan dicerminkan klien (`collection-write-policy.ts`, `MANAGER_READ_COLLECTIONS`). Mengganti array localStorage sinkron dengan read-through async akan menyentuh puluhan layar tanpa menambah jaminan.

**Tingkat C (back-office): tidak perlu paginasi baru.** Diukur pada DB hasil impor dua backup klien (iPOS5 `.i5bu` + SQL software-minimarket; ±29 ribu SKU, ±190 ribu nota arsip):

| Koleksi | Baris | Ukuran | Catatan |
|---|---|---|---|
| `inventory` | 28.820 | 11 MB | dibaca per halaman dari master (Master Item, Stok) |
| `stock_movements` | 13.106 | 6,6 MB | hidrasi sudah dibatasi 5.000 baris terbaru |
| `valuations` | 1 dok. | 1 MB | satu dokumen biaya per SKU |
| lainnya | kecil | < 0,1 MB | GR dan audit sudah dibatasi 500 baris |

Riwayat penjualan/pembelian lama masuk tabel arsip (`legacy_archive_*`), bukan `entities`, sehingga tidak ikut hidrasi UI. Skrip pengukur: `backends/api/scripts/collection-sizes.mts` (baca-saja, jalankan pada salinan DB).

**Sisa hambatan performa:** laporan valuasi (`/inventory/valuation`) menghitung atas seluruh katalog di klien (±15 dtk pada 29 ribu SKU di klien browser); perlu agregasi di server bila dianggap penting.
