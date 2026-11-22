# E2E UI (Playwright)

Menjalankan klien browser sungguhan terhadap API lokal (SQLite sementara) yang menyajikan `apps/web/dist`.
Semua data uji dibuat otomatis (3000 SKU, 1 item stok tipis, akun owner); tidak menyentuh database asli.

## Prasyarat
```
pnpm --filter ./backends/api build
pnpm --filter @starter/web exec vite build      # dist web harus sesuai kode terbaru
pnpm --filter @starter/web exec playwright install chromium   # sekali saja
```

## Menjalankan
```
pnpm --filter @starter/web test:e2e                          # semua
pnpm --filter @starter/web test:e2e e2e/pos-flow.spec.ts     # satu file
E2E_SKU=25000 pnpm --filter @starter/web test:e2e e2e/perf-throttle.spec.ts   # katalog besar
```

## Spec
- `pos-flow.spec.ts` — logika: stok turun tepat, nota sekali, klik ganda, oversell, dua kasir bersamaan.
- `perf-throttle.spec.ts` — long task (>50 ms), request saat login/idle, ketikan, banner. CPU diperlambat 4× (`E2E_CPU_THROTTLE`, 1 = mati).
- `routing.spec.ts` — refresh/bookmark halaman SPA yang disajikan master.
- `stock-taking.spec.ts` — stok opname desktop + HP: hitung, simpan, lanjut, posting (stok master berubah tepat), validasi qty, sidebar, klik ganda tanpa reload.

Ambang perf dapat disetel: `E2E_BUDGET_LOGIN_REQUESTS`, `E2E_BUDGET_MAX_LONGTASK_MS`, `E2E_BUDGET_TBT_MS`, `E2E_BUDGET_IDLE_REQ_PER_MIN`, `E2E_BUDGET_TYPING_LONGTASK_MS`.

## Bug yang diketahui
Tes yang ditandai `test.fail(true, "bug #N …")` adalah bug nyata yang sudah punya issue; hapus anotasinya setelah diperbaiki:
#144 (`/pos` refresh), #145 (klik ganda Selesaikan), #146 (banner belum lengkap).

## Catatan
Mode browser di loopback butuh `sessionStorage["starter.runtime.force-browser-server-only"]="1"` (di-set helper `pairAndLogin`).
Uji perangkat keras (printer, scanner) dan shell Tauri tetap manual di PC kasir.
