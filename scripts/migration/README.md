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
```

History lane: **archive-only** (do not replay sales/GRN into live stock).
