# LUNAKERAS ERP - POS & Back Office

Deployment klien dari Tauri-Expo Kit — **offline-first LAN** (NestJS + SQLite),
print struk Epson TM-U 80mm, cloud relay GAS + dashboard owner Next.js/Vercel.

Lihat [`client.config.json`](client.config.json) dan [`DEPLOYMENT.md`](DEPLOYMENT.md).

---

## Kit basis (Tauri-Expo)

Boilerplate monorepo untuk aplikasi **offline-first** dengan:

| Layer | Stack |
| --- | --- |
| Web UI | React + TypeScript + Vite + Tailwind CSS + shadcn/ui |
| Data table | TanStack Table (via block `dashboard-01`) |
| Auth UI | shadcn block `login-03` |
| Desktop | Tauri 2 + SQLite plugin |
| Mobile | Expo + `expo-sqlite` |
| Local DB | SQLite (sql.js di browser, native di desktop/mobile) |
| Sync | ElectricSQL shapes → local SQLite |
| Shared | `@starter/shared` (schema, types, Electric helpers) |

## Arsitektur (TERKUNCI)

Dokumen keputusan arsitektur yang mengikat seluruh repo: **[`docs/architecture.md`](docs/architecture.md)**
(didukung [`docs/decisions.md`](docs/decisions.md) dan
[`docs/client-duplication-checklist.md`](docs/client-duplication-checklist.md)).

Ringkasnya: repo ini adalah **boilerplate aplikasi bisnis yang diduplikasi per klien**
(bukan SaaS) — UI Tauri/Expo/Next.js, SoT operasional **NestJS + SQLite** (mode LAN
1 master → N slave), cloud relay GAS + situs owner di Vercel. Seed default **blank**
(tanpa data demo). Panduan go-live: [`DEPLOYMENT.md`](DEPLOYMENT.md).

## Struktur

```
offline-app-starter/
├── apps/
│   ├── web/          # Vite + React + shadcn + Tauri (UI operasional ERP)
│   ├── landing/      # Next.js — website publik + CMS + dashboard owner
│   └── mobile/       # Expo (iOS / Android)
├── packages/
│   ├── ui/           # @starter/ui (komponen bersama)
│   ├── license-core/ # Verifikasi lisensi offline Ed25519
│   └── shared/       # Schema SQL, types, Electric config (→ evolusi: contracts)
├── docs/             # Dokumen arsitektur terkunci + licensing
├── infra/postgres/   # Init SQL untuk Postgres + Electric
└── docker-compose.yml
```

## Quick start

```bash
pnpm install

# Web: Vite dashboard (:5173) + Next landing (:3001)
pnpm dev:web

# Optional: Postgres + Electric untuk sync online
echo "POSTGRES_PASSWORD=$(openssl rand -hex 16)" > .env   # sekali; .env tidak di-commit
pnpm db:up

# Desktop (butuh Rust toolchain)
pnpm prepare:desktop   # build Nest sidecar sekali / setelah ubah API
pnpm dev:desktop

# Mobile
pnpm dev:mobile
```

Dashboard: http://localhost:5173 → setup wizard (akun owner) → login → app.  
Landing: http://localhost:3001

Auth: akun lokal PBKDF2 (setup wizard / Tim). Slave LAN menarik `auth_accounts` dari master sebelum login.

## Mode produksi (1 outlet, multi-kasir)

Lihat **[`DEPLOYMENT.md`](DEPLOYMENT.md)** — pairing Master→Slave, backup `kit-master.db`,
lisensi `VITE_LICENSE_REQUIRED=true`, sidecar Nest + `/health`.

Salin env:

```bash
cp apps/web/.env.example apps/web/.env
```

## Scripts

| Command | Keterangan |
| --- | --- |
| `pnpm dev` / `pnpm dev:web` | Vite dashboard (:5173) + Next landing (:3001) |
| `pnpm dev:dashboard` | Vite dashboard only |
| `pnpm dev:landing` | Next landing only |
| `pnpm prepare:desktop` | Build Nest + salin ke `resources/api` + set `KIT_API_ENTRY` |
| `pnpm dev:desktop` | `prepare:desktop` lalu Tauri + Vite (+ sidecar Nest) |
| `pnpm dev:mobile` | Expo |
| `pnpm build:web` | Build web |
| `pnpm build:desktop` | Bundle desktop |
| `pnpm assert:go-live` | Cek seed blank, license env, sidecar scripts, tanpa demo |
| GitHub Actions `Build Windows (.exe)` | NSIS/MSI artifact (tag `v*` atau manual) |
| `pnpm db:up` / `pnpm db:down` | Docker Postgres + Electric (opsional, bukan SoT toko LAN) |
