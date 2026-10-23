# Deployment — Alfarizqi Mart

Dihasilkan oleh `scripts/duplicate-client.ts` dari Tauri-Expo Kit. Konfigurasi
klien yang mengikat ada di `client.config.json` (satu-satunya sumber identitas).

| Aspek | Nilai |
|---|---|
| Slug / identifier | `erp-minimarket` / `id.lunakeras.erpminimarket` |
| Profil solusi | erp |
| Mode deployment | lan |
| Backend | nest-postgres (adapter: http, dialek: postgres) |
| Template publik | template-1 — terkunci vendor (ADR-007) |
| Seed | blank |
| Modul aktif | dashboard, settings, files, help, inventory, pos, sales-crm, procurement |

## Mode LAN (bila `deploymentMode` = lan)

Satu build untuk master dan slave. Peran diatur **di aplikasi** (Settings → Peran LAN):

- **IP master kosong** → perangkat ini master (menjalankan data final / sidecar API).
- **IP master diisi** (mis. `192.168.1.10`) → perangkat ini slave (sync ke alamat itu).

Tidak ada installer/build terpisah khusus slave.

## Langkah berikutnya (docs/client-duplication-checklist.md)

1. `pnpm install` lalu verifikasi build tiap shell yang dipakai.
2. Perangkat & jaringan (mode LAN): PC master (IP kosong), kasir slave (isi IP master), petakan printer + test print.
3. Cloud/website (bila aktif): deploy relay + Next.js, arahkan domain, uji publish & lead.
4. Lisensi: kirim HWID master ke Lunakeras, impor `license.key`.
5. Serah terima: backup awal + uji restore, ganti kata sandi demo, catat di registry vendor.
