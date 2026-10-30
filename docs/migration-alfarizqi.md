# Alfarizqi Mart — migration (Stage 2)

## History lane (decided)

**Do not** replay ~37k sales invoices into live Nest `/pos` — that double-counts and overwhelms the kit.

| Lane | What | How |
|------|------|-----|
| **Live cutover** | Products + UOM/barcode/sell + opening qty + HPP (`average_cost`) + suppliers→vendors | ETL → **migration pack** (1-klik) atau Item Master / vendor import |
| **Batch layers** | Remaining `stock_batches` | Pack → `opening_balance` movements (informatif; **tidak** menambah qty) |
| **Purchase archive** | PO + GRN (default 730 hari) | Pack → dokumen `received` / `posted` **tanpa** apply stok |
| **Out of pack** | Sales/POS, retur, shifts, journals | Tetap di app lama / DO backup |

### 1-klik di PC master (fresh install)

1. Di PC pengembang (akses readonly DO): `pnpm migrate:alfarizqi:etl` → `scripts/migration/out/migration-pack-alfarizqi.json`
2. Salin file pack ke USB / PC master baru.
3. Pengaturan → **Backup & pemulihan** → **Impor migration pack…**
4. Pack menulis item+HPP, pemasok, batch sisa, arsip PO/GR. Muat ulang app setelah sukses.

Restore `.db` kit (bukan dump Postgres): pilih backup di daftar, atau tempel path file `.db` lalu **Siapkan file** → **Pulihkan** (PIN pemilik).

## Readonly ETL

```bash
# Requires psql + Laravel API .env (DB_*). SELECT-only — never writes to DO.
export ALFARIZQI_API_ENV=/Users/arjuna/Project/2025/putragroup/erp-master/apps/api/.env
pnpm migrate:alfarizqi:etl
# → scripts/migration/out/catalog-alfarizqi.csv
# → scripts/migration/out/vendors-alfarizqi.json
# → scripts/migration/out/migration-pack-alfarizqi.json   ← 1-klik di app
# → scripts/migration/out/etl-summary.json

pnpm migrate:alfarizqi:qa
# → scripts/migration/out/qa-report.json
```

Optional: `--outlet-id=N`, `--out=dir`, `--env=path`, `--history-days=730` (0 = semua riwayat PO/GR).

**HPP source:** `inventory_stocks.average_cost` (base unit) → CSV column `hpp` → Item Master import → `valuation-store.costs[itemId]`.

## Master PC dry-run

1. Run ETL + QA; confirm `overallPass` and review `barcodeCollisions`.
2. Item Master → Import `catalog-alfarizqi.csv` (native format; HPP auto-wires). Prefer empty/seed-blank profile or mode **skip** on collision.
3. POS: scan barcodes from `qa-report.json` → `posScanSamples`.
4. Stock Valuation: spot-check `valuationSamples` (qty × HPP).
5. Vendors: Pemasok → **Impor JSON** → `vendors-alfarizqi.json` (skip duplicates by code/name).
6. Cutover day: freeze writes on old app; re-run ETL once; import; physical opname if needed. **Do not** import sales/GRN history into live ledger.

### Latest readonly production run (Oct 2026)

| Metric | Value |
|--------|-------|
| SKUs | 5651 |
| Rows (incl. multi-UOM) | 5687 |
| Multi-UOM SKUs | ~303 |
| HPP coverage on qty&gt;0 | **100%** |
| Barcode collisions | 9 (review before cutover) |
| Vendors | 71 |
| History lane | **archive-only** |

## App adapter

- Native ETL CSV uses standard headers including `hpp`.
- Aliases accepted: `average_cost` / `avg_cost` → HPP; Alfarizqi joined dumps detected when `average_cost` + UOM columns present.
- Legacy thin product export (no HPP) still works for names/UOM but leaves valuation empty — prefer DB ETL.
