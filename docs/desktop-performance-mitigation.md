# Desktop ERP — audit performa & plan mitigasi bertahap

Ruang lingkup: aplikasi desktop Tauri (`apps/web` + sidecar Nest/`backends/api`), seluruh modul — bukan hanya katalog SKU.

Inventori 28k+ sudah punya mitigasi Phase 1/2 + Wave 0 (lihat [large-catalog-mitigation.md](./large-catalog-mitigation.md)). Dokumen ini mencakup **sisa permukaan risiko** dan urutan perbaikan.

---

## Ringkasan eksekutif

| Prioritas | Tema | Gejala di lapangan |
|-----------|------|-------------------|
| **P0** | Ledger keuangan (GL/cash) blob penuh + full hydrate | Freeze setelah banyak transaksi kasir; save sale lambat |
| **P0** | POS sales array penuh di React + retensi 10k | Checkout/re-render berat; WebView OOM |
| **P0** | GR / koleksi tumbuh: hydrate tanpa limit + rewrite blob | Catch-up / impor drop WebView |
| **P0** | Nest `GET /entities` tanpa default limit | LAN + API spike saat hydrate |
| **P1** | 50+ tabel tanpa `manualPagination`; combobox pelanggan/pemasok | Buka halaman ops lambat |
| **P1** | Boot `initBigStorage` load-all + live refresh luas | Cold start lama |
| **P2** | Board/HR/print detail | Biasanya N kecil; tetap jaga pola |

```mermaid
flowchart TB
  subgraph hot [Hot path kasir]
    POS[POS checkout]
    Outbox[Outbox sync]
    SalesBlob[pos.sales blob]
    FinBlob[GL + cash blob]
  end
  subgraph boot [Boot / catch-up]
    BigStore[initBigStorage loadAll]
    Live[LIVE_COLLECTIONS hydrate]
    Nest[GET entities unbounded]
  end
  subgraph ui [UI ops]
    Tables[ResourceDataTable full data]
    Combo[Customer/Vendor combobox]
  end
  POS --> SalesBlob
  POS --> FinBlob
  SalesBlob --> BigStore
  FinBlob --> BigStore
  Live --> Nest
  Nest --> BigStore
  BigStore --> Tables
  BigStore --> Combo
```

---

## Temuan detail (di luar inventori)

### P0 — harus diatasi dulu

1. **GL + cash-bank per sale**  
   Setiap nota/refund menulis jurnal + mutasi kas lalu `JSON.stringify` seluruh store (`pos-finance-bridge`, `gl-store`, `cash-bank-store`). Tidak ada retensi lokal.  
   → Ribuan jurnal → stringify + flush SQLite tiap transaksi.

2. **Full hydrate keuangan di live refresh**  
   `gl`, `cash_bank`, `ap`, `ar` masuk `LIVE_COLLECTIONS` → catch-up bisa full-pull blob besar ke WebView.

3. **POS sales di state React**  
   Retensi lokal 10 000; `pos-page` memegang array penuh. Cap hydrate master 5 000 → mismatch. Checkout memicu re-render + clone besar.

4. **Goods receipts**  
   Tidak ada `hydrateLimit`; progressive hydrate menulis wrap blob yang **tumbuh** + `flushBigStorage` tiap page (O(n²) I/O). Komentar kode sudah waspadai drop WebView.

5. **Nest entity list**  
   `GET /collections/:name` tanpa `limit` wajib → client bisa mengunduh koleksi utuh. Postgres `find` sempat filter in-memory setelah `all()`.

6. **Reconcile finance setelah hydrate POS**  
   Idempotency scan linear seluruh jurnal per sale → O(sales × journals).

### P1 — ops & laporan

7. **~58 `ResourceDataTable` tanpa `manualPagination`** — TanStack tetap memegang full `data` (stock movements, GR list, customer/vendor, GL/AP/AR, SO/PO/QT, dll.). Hanya inventory / valuations utama / stock balance yang sudah dipaginasi manual.

8. **CustomerCombobox / VendorCombobox** — query kosong = mount semua party sebagai CommandItem.

9. **GL journal form** — tiap baris Select akun memetakan seluruh CoA.

10. **Storage listeners tanpa coalesce** — puluhan halaman `loadX()` penuh pada setiap event; hanya inventory/POS sales pakai `store-snapshots` coalesce.

11. **Sync base `starter.bridge.base.*`** — hash seluruh baris koleksi besar setiap hydrate.

12. **Boot** — `initBigStorage` load-all ke Map memori; lalu race hydrate live.

13. ~~**Reports / analytics / dashboard** — scan full POS sales (+ inventory untuk kartu) di client.~~ — Ringkasan/Analitik/Laporan: digest + idle; inventori ops memakai `loadInventoryAsync` / `useDeferredInventorySnapshot` (#43–#57).

14. **Stock taking** — sesi bisa menyematkan banyak baris setara katalog; store full-pull.

15. **Valuation costs** — satu map `itemId → cost` sebesar katalog; rewrite penuh.

16. **Members page** — load semua member + semua sales.

17. **Customer/vendor pages** — load related SO/QT/DO/PO/GR wholesale.

### P2 — polish

18. ~~Leads board DOM penuh; print shift detail panjang; BIG_EXACT web; HR retention; telemetry~~ — **Phase 5 done**.

### Sudah lebih baik (jangan regresi)

- Inventory row KV + dirty sync + product picker Wave 0  
- POS catalog index + search limit  
- Cashier sync scope di layar POS  
- `hydrateLimit` stock_movements / audit_logs  
- POS Nest sales API berpaginasi  
- Outbox flush `maxItems`

---

## Plan mitigasi — phases

### Phase 0 — Baseline & guardrail (0.5–1 hari)

**Tujuan:** ukur sebelum ubah; cegah regresi.

- [x] Catat cold-start ms / buka rute: `perf-telemetry` + `markPageOpen` di AppShell (`KIT_PERF_GUARD=1` atau `?perf=1`)
- [x] Feature flag: `KIT_PERF_GUARD=1` log warning payload besar + durasi hydrate
- [x] Align dokumentasi dengan [large-catalog-mitigation.md](./large-catalog-mitigation.md) Wave 1 inventory (indeks bersama, customer combobox) — overlap dengan Phase 2 di bawah

**Done when:** angka baseline tertulis; CI/self-check tidak pecah.

---

### Phase 1 — Stop the bleed kasir & keuangan (P0) — 1–2 minggu

**Tujuan:** transaksi kasir dan catch-up tidak lagi rewrite ledger penuh.

| Step | Kerja | File kunci |
|------|-------|------------|
| 1.1 ✅ | Samakan retensi POS sales (`10k` → `SALES_LOCAL_CAP` 5k) | `pos-sales-store.ts`, `store-sync-policy.ts` |
| 1.2 ✅ | POS: React state = window 500; patch ledger penuh via `patchPosSale`; Z-report dari ledger | `pos-page.tsx`, `pos-sales-store.ts` |
| 1.3 ✅ | Index posted memo tag / cash needle (O(1) idempotency) | `ops-gl-bridge.ts`, `pos-finance-bridge.ts` |
| 1.4 ✅ | Retensi lokal GL journals (8k, keep drafts) + cash movements (8k) | `gl-store.ts`, `cash-bank-store.ts` |
| 1.5 ✅ | Keluarkan `gl`/`cash_bank`/`ap`/`ar` dari `LIVE_COLLECTIONS`; hydrate via ModuleDataGate finance | `live-refresh.ts`, `module-data-gate.tsx` |
| 1.6 ✅ | `goods_receipts`: `hydrateLimit` 500 (progressive full-blob skip karena ada limit) | `business-collections.ts` |
| 1.7 ✅ | Nest: default limit 500 + max 5000; selalu set `X-Total-Count` | `entities.controller.ts`, `entities.service.ts` |

**Done when:** 1 sale tidak stringify seluruh GL; buka POS setelah 5k nota tidak freeze; catch-up GR terbatas.

**Verify:** self-check retensi; manual 100 sale stress di desktop; hydrate master dengan GR besar tidak drop WebView.

---

### Phase 2 — UI ops freeze (P1 UI) — 1–2 minggu

**Tujuan:** halaman ops tidak mount koleksi penuh.

| Step | Kerja |
|------|-------|
| 2.1 ✅ | Cap `CustomerCombobox` / `VendorCombobox` (wajib ketik; max 40 hasil) |
| 2.2 ✅ | Shared `useCoalescedStore` + wire stock-movements / GR / party combobox |
| 2.3 ✅ | `manualPagination` + slice: stock-movements, stock-views card/batch, GR, customer/vendor, GL, AP/AR |
| 2.4 ✅ | `GlAccountPicker` pada baris jurnal GL |
| 2.5 ✅ | Wave 1: catalog/scan index → GR + stock-opname + price-labels; dashboard low/out counters |

**Done when:** buka Customer / GL / Stock movements dengan data besar < target baseline (mis. interaction < 200 ms ke first paint tabel).

---

### Phase 3 — Sync & boot (P1 infra) — 1–2 minggu

| Step | Kerja |
|------|-------|
| 3.1 ✅ | Progressive CRM: flush SQLite tiap 5 page (bukan tiap page) |
| 3.2 ✅ | `rememberServerBaseAsync` + merge bila hydrateLimit; yield hash chunk |
| 3.3 ✅ | Sempitkan LIVE (tanpa SO/QT/DO/PR/RFQ/valuations/stock_taking); catch-up tanpa valuations |
| 3.4 ✅ | Boot SQLite: load_boot + load_prefix rows berchunk; stagger catch-up idle |
| 3.5 ✅ | Ack outbox cache in-memory; reconcile finance window 800 nota terbaru |

**Done when:** cold start turun vs Phase 0; catch-up tidak memblok UI kasir.

---

### Phase 4 — Laporan & agregat server (P1→P3) — 2–3 minggu

| Step | Kerja |
|------|-------|
| 4.1 | Nest digest / aggregate sales by day/SKU/category untuk dashboard & sales reports | ✅ digest + `useDashboardOverview`; Sales reports digest-first (#47) |
| 4.2 | Analytics & members history: query by period / memberId, bukan full `loadPosSales` | ✅ Analitik digest-first + idle local fallback (#48); members lazy detail |
| 4.3 | Stock taking: jangan embed full catalog di satu entity; chunk lines | ✅ catalog index, UI line step, soft max 2k, no image embed |
| 4.4 | Valuation costs: dirty patch per itemId | ✅ `vc_<id>` rows + `persistValuationCostPatch` |
| 4.5 | System reconcile: SQL aggregate, bukan load all inventory + ledger ke memori | ✅ `reconcilePlan` GROUP BY SQL |

**Done when:** buka Dashboard/Reports pada toko sibuk tidak scan 5–10k nota di main thread.

---

### Phase 5 — Polish (P2) — berkelanjutan

- [x] Virtualisasi leads board / dense lists (`WindowedList` + manualPagination tabel)
- [x] Perluas BIG_EXACT untuk fallback web (valuation, stock-taking, CRM, HR, PO/SO, …)
- [x] Cap detail print / UI shift (Z-report soft-cap scan; detail history 50 + catatan)
- [x] Retensi modul HR (attendance/leaves/timesheet/payroll/performance)
- [x] Telemetry ringan: `perf-telemetry` (page / hydrate / warn)

---

## Matriks kepemilikan (ringkas)

| Modul | Phase utama | Owner hint |
|-------|-------------|------------|
| POS + outbox + sales retention | 1, 3 | Kasir / sync |
| GL / cash / AP / AR | 1, 2, 4 | Finance |
| GR / PO / stock movements | 1, 2, 3 | Gudang |
| Customer / vendor / member | 2, 4 | CRM |
| Dashboard / reports / analytics | 4 | Reporting |
| Boot / big-storage / live-refresh | 0, 3 | Platform |
| Nest entities / POS API | 1, 4 | API |

---

## Urutan eksekusi yang disarankan

1. **Phase 0** baseline  
2. **Phase 1** (P0 kasir/keuangan/Nest limit) — dampak terbesar, risiko regresi perlu QA kasir ketat  
3. **Phase 2** paralel UI (combobox + pagination) — cepat, risiko rendah  
4. **Phase 3** sync/boot  
5. **Phase 4** server aggregates  
6. **Phase 5** polish  

Inventory Wave 1–3 di `large-catalog-mitigation.md` digabung ke Phase 2 (UI/index) dan Phase 4 (bila perlu query server katalog).

---

## Non-goals sementara

- Rewrite penuh ke server-only SPA  
- Client SQLite query API generik (pertimbangkan setelah Phase 1–3 terbukti)  
- Mengubah SoT Nest per-entity (sudah benar)

---

## Definition of done (produk)

Toko dengan **~5k nota/bulan**, **~28k SKU**, **GR/PO aktif**:

- Cold start desktop terasa siap pakai tanpa hang > beberapa detik yang tidak bisa dibatalkan  
- POS scan/checkout tetap responsif di peak jam  
- Buka Master Item / SO / Stock / GL tidak membuat window “Not Responding”  
- Catch-up setelah offline tidak menjatuhkan WebView
