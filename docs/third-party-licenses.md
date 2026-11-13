# Lisensi perangkat lunak pihak ketiga yang dibundel

Installer EXE membawa beberapa biner pihak ketiga. Berkas lisensi upstream ikut dibundel di folder
`resources/<komponen>/` masing-masing.

| Komponen | Versi | Lisensi | Lokasi di installer | Sumber |
|---|---|---|---|---|
| frp (`frpc.exe`) — Akses Online / reverse tunnel | 0.72.0 (SHA256 arsip terpin di `scripts/fetch-portable-frpc.sh`) | Apache-2.0 | `frp/frpc.exe`, `frp/LICENSE` | <https://github.com/fatedier/frp> |
| PostgreSQL (`pg_restore.exe`) — impor backup iPOS5 | lihat `scripts/fetch-portable-pg-restore.sh` | PostgreSQL License | `pg/` | <https://www.postgresql.org> |
| Node.js (runtime sidecar API) | lihat `scripts/fetch-portable-node.sh` | MIT | `node/` | <https://nodejs.org> |

frp dipakai tanpa modifikasi (biner rilis resmi). Hanya `frpc.exe` yang dibundel; `frps.exe` tidak.
