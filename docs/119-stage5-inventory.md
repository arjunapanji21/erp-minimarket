
## Temuan setelah menelusuri kode (revisi rencana)
Diverifikasi di `collection-write-policy.ts`, `settings-bundle-sync.ts`, `settings-page.tsx`, `store-theme.ts`:

- **Tingkat A sudah master-authoritative.** Koleksi pengaturan (`company_profile`, `tax_settings`, `currency_settings`, `erp_modules`, `loyalty_config`, `roles`, `theme/branding`, `pos_payment_accounts`, `outlets`, `pos_security_policy`) ada di `CLIENT_MASTER_WRITE_ONLY` (cermin server E14, jadi 403 bila dipaksa). Slave tidak bisa mengubahnya (`storeConfigReadOnly`, `followsMaster`) dan membaca lewat `/sync/settings-bundle` dengan ETag/304. **Tidak perlu migrasi kode**; sisa hanya tanda "data dari cache" (kosmetik, dipasang lewat lapisan `read-through.ts` pada tahap berikutnya).
- **Semua store menulis lewat satu pintu**: `syncStorageKeyToNest` → `scheduleCollectionSync` (tulis lokal dulu, dorong ke master dengan antrean ulang). Jadi tahap 5 bukan 47 penulisan ulang store, melainkan perubahan pada pintu itu plus store yang menulis ke master (write-behind → write-through).
- **Celah nyata yang tersisa** (dikerjakan berikutnya, urut risiko):
  1. Koleksi yang boleh ditulis kasir (`members`, `customers`, `sales_orders`, `delivery_orders`, `quotations`, `leads`, `reminders`, `attendance`, `timesheets`, `audit_logs`): ditulis lokal lalu didorong; saat master tidak terjangkau tidak ada penguncian, jadi dua perangkat bisa berbeda sampai sinkron. Perlu antrean yang terlihat + penanganan 409.
  2. Koleksi manager (tingkat C): pembacaan masih memuat seluruh array ke localStorage (tahap 4: halaman dari master).
  3. Tingkat D: inventory 20k+ SKU dan ledger POS (sudah punya outbox; hanya perlu verifikasi di `tokozidan`).
- Rencana revisi: A selesai (hanya banner) → B/kasir-writable (celah 1) → C (celah 2, bersama tahap 4) → D (celah 3).
