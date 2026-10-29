# Rilis installer Windows

Workflow `.github/workflows/build-windows.yml` membangun installer NSIS dan, bila dipicu
oleh **tag `v*`**, membuat GitHub Release otomatis.

1. Set versi di semua file sekaligus lalu commit (lewat PR ke `main`):
   `node scripts/check-release-version.mjs --set 1.0.0-rc.2`
2. Setelah merge ke `main`, buat tag beranotasi di commit tersebut dan push:
   `git tag -a v1.0.0-rc.2 -m "LUNAKERAS ERP 1.0.0-rc.2" && git push origin v1.0.0-rc.2`
3. Workflow: cek versi = tag → tes/lint/build → installer Windows + uji sidecar →
   Release berisi `LUNAKERAS-ERP-Setup-<versi>-x64.exe`, `SHA256SUMS.txt`, dan panduan operator.
   Tag yang mengandung `-` (mis. `-rc.1`) menjadi **prerelease**.
4. Versi tidak cocok dengan tag → workflow gagal di awal (tidak ada Release).

Catatan: installer **belum ditandatangani** (tanpa code signing), sehingga Windows
SmartScreen menampilkan *Windows protected your PC* → klik **More info → Run anyway**.
MSI tidak dibuat (WiX gagal karena `&` pada nama produk); installer resmi = NSIS.
