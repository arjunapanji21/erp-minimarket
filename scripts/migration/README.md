# Alfarizqi migration scripts

Readonly ETL from erp-master production → erp-minimarket import files.

See [docs/migration-alfarizqi.md](../../docs/migration-alfarizqi.md).

```bash
pnpm migrate:alfarizqi:etl   # needs psql + ALFARIZQI_API_ENV
pnpm migrate:alfarizqi:qa

# Offline fixture check
node scripts/migration/alfarizqi-qa.mjs \
  --catalog=scripts/migration/fixtures/catalog-alfarizqi-sample.csv \
  --vendors=scripts/migration/fixtures/vendors-alfarizqi-sample.json \
  --report=scripts/migration/out/qa-fixture-report.json

node apps/web/scripts/migration-pack-self-check.mjs
```

Outputs include `migration-pack-alfarizqi.json` for **Pengaturan → Backup & pemulihan → Impor migration pack**.

History: PO/GR masuk pack sebagai arsip (tanpa side-effect stok); batch sisa → `opening_balance`.
Penjualan historis biasanya tetap di app lama; **penjualan offline belum sync** bisa masuk field `offlineSales` (dipotong stok saat impor).
