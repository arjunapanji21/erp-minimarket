# Pipeline rilis di repo publik (draft)

GitHub Actions di repo **privat** diblokir (billing). Repo publik `erp-minimarket-releases` menit Actions-nya gratis,
jadi build + rilis dipindah ke sana; source tetap privat (di-checkout lewat PAT). Status: **draft, belum terpasang**.

## Isi
| File | Dipasang di repo publik sebagai |
|---|---|
| `release.yml` | `.github/workflows/release.yml` |
| `purge-logs.yml` | `.github/workflows/purge-logs.yml` |
| `scripts/quiet`, `scripts/quiet-upload` | `.github/scripts/quiet`, `.github/scripts/quiet-upload` |

## Prinsip log (repo publik = log terbaca siapa saja)
- Semua perintah yang bisa mencetak source (test, lint, tsc/vite, cargo, tauri) dibungkus `quiet`: log publik hanya `OK`/`GAGAL <label>`.
- Saat gagal, log lengkap diunggah ke **draft release** di repo privat (`ci-logs-<run>-<job>`); hanya kolaborator yang melihat. Hapus setelah dibaca.
- `purge-logs.yml` menghapus log semua run selesai (tiap jam dan setelah tiap rilis). Retensi log: 1 hari.
- Jangan pernah menambah trigger `pull_request` / `pull_request_target`, `set -x`, `cat`/`git diff` di workflow repo publik.

## Pemicu
- Otomatis tiap 30 menit: ada commit di `main` privat sejak tag `v*` terakhir tanpa `[skip release]` → bump + tag + build + rilis (jeda maksimum ±30 menit setelah merge).
- Manual: Actions → *Release (build di repo publik)* → Run workflow (pilih bump, atau isi `rebuild_tag` untuk membangun ulang tag yang gagal).

## Langkah pasang (hanya pemilik akun)
1. **PAT #1 `SRC_READ_PAT`** — GitHub → Settings → Developer settings → Fine-grained tokens → resource owner `arjunapanji21`, *Only select repositories* = `erp-minimarket`, izin **Contents: Read-only**, masa berlaku 90 hari.
2. **PAT #2 `SRC_WRITE_PAT`** — sama, izin **Contents: Read and write** (push commit bump + tag, buat draft release log). Jika `main` dilindungi, PAT ini harus boleh bypass.
3. Di repo `erp-minimarket-releases` → Settings → Secrets and variables → Actions, buat: `SRC_READ_PAT`, `SRC_WRITE_PAT`, `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, `VITE_LICENSE_PUBLIC_KEY_B64URL`.
   - Nilai tiga secret terakhir sama dengan yang ada di repo privat. GitHub tidak pernah menampilkan nilai secret; ambil dari penyimpanan Anda. **Kunci updater hilang = klien lama tidak bisa update**, jangan diganti tanpa rencana.
4. Settings → Actions → General: *Artifact and log retention* = **1 hari**; Workflow permissions = *Read repository contents* (job yang butuh tulis sudah meminta sendiri); *Fork pull request workflows* = require approval.
5. Pasang file di tabel di atas ke branch `main` repo publik (satu commit).
6. Uji: Actions → *Release* → Run workflow dengan `rebuild_tag` = tag yang ada (mis. `v1.0.61`), tanpa merilis tag baru. Cek: log publik hanya OK/GAGAL, rilis `v1.0.61` terunggah ulang, `purge-logs` menghapus log.
7. Matikan pemicu otomatis di repo privat (ubah `release-on-main.yml` menjadi hanya `workflow_dispatch`) setelah uji lulus.

## Rollback
Hapus/disable workflow `release.yml` di repo publik; pemicu privat tidak terpengaruh. Cabut kedua PAT di Developer settings.

## Risiko yang diketahui
- Log terbaca saat run berjalan (±10–20 menit); itu sebabnya output dialihkan ke file, bukan dicetak.
- PAT tulis ada di repo publik sebagai secret terenkripsi: jaga tanpa trigger PR, masa berlaku pendek, rotasi tiap 90 hari.
- EXE publik berisi bundel web yang bisa diekstrak: jangan ada rahasia di frontend (lihat #32).
