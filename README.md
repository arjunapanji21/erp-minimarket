# Tauri-Expo Kit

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
(bukan SaaS) — UI berjalan di Tauri/Expo/Next.js, backend per klien dapat berupa GAS atau
NestJS (SQLite/PostgreSQL), mode offline-first LAN master–slave atau full-online.
**Status saat ini masih frontend/UI dengan data dummy `localStorage`**; backend dan sync
dibangun mengikuti dokumen terkunci tersebut.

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
pnpm db:up

# Desktop (butuh Rust toolchain)
pnpm dev:desktop

# Mobile
pnpm dev:mobile
```

Dashboard: http://localhost:5173 → login (`login-03`) → dashboard (`dashboard-01`).  
Landing: http://localhost:3001

Demo login: email/password apa saja (default `demo@starter.local` / `demo`). Session disimpan di `localStorage`.

## Offline + Electric

1. App selalu baca/tulis **SQLite lokal** (seed data tersedia offline).
2. Saat online dan `pnpm db:up` berjalan, web mencoba sync shape `documents` dari Electric (`VITE_ELECTRIC_URL`, default `http://localhost:3000`).
3. Mobile memakai schema yang sama dari `@starter/shared` lewat `expo-sqlite`.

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
| `pnpm dev:desktop` | Tauri + Vite |
| `pnpm dev:mobile` | Expo |
| `pnpm build:web` | Build web |
| `pnpm build:desktop` | Bundle desktop |
| `pnpm db:up` / `pnpm db:down` | Docker Postgres + Electric |

## Catatan starter kit

- Auth masih **demo local** — ganti dengan auth production (Clerk, Auth0, dsb.).
- Electric sync di web adalah **read-path starter**; tulis ke server lewat API/outbox sendiri.
- Desktop memakai `@tauri-apps/plugin-sql`; web memakai `sql.js` + persist `localStorage`.
- UI dashboard/login dari registry shadcn: `dashboard-01` dan `login-03`.
