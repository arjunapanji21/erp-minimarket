# @starter/gas — Cloud relay Google Apps Script

Template backend untuk klien tanpa server (ADR-005): GAS berperan hanya sebagai
**backup (Drive) + serving proyeksi publik (Sheets) + kotak surat antrean**
(lead website & perintah owner). Bukan database operasional; master tetap
satu-satunya penulis data operasional.

## Deploy

1. Buat Google Spreadsheet baru → **Extensions → Apps Script**.
2. Salin `Code.gs` ke editor; salin `appsscript.json` (Project Settings → tampilkan manifest).
3. **Project Settings → Script Properties**: tambahkan `PUBLISH_SECRET` (rahasia acak panjang;
   nilai yang sama dipasang di master sebagai rahasia publish).
4. **Deploy → New deployment → Web app**: *Execute as: Me*, *Who has access: Anyone*.
   Salin URL Web App — itu alamat relay klien ini.
5. Website (Next.js) membaca:
   - `GET <url>?action=site` — proyeksi publik
   - `GET <url>?action=owner-summary` — ringkasan owner (stok + omzet hari ini dari snapshot)
6. Master menerbitkan dengan `POST <url>?signature=<hex HMAC-SHA256(body, PUBLISH_SECRET)>`
   (`action: publish` / `backup`) dari Settings → Cloud Publish.

Catatan platform: Apps Script tidak dapat membaca header HTTP pada Web App, sehingga
tanda tangan HMAC dikirim sebagai query parameter `signature` (body tetap yang ditandatangani).
Endpoint baca bersifat publik secara sengaja — isinya memang proyeksi publik hasil whitelist
(`@starter/contracts` `PublicSiteData`): tanpa COGS/margin/angka stok persis.

## Batasan yang diakui kit

Kuota Apps Script, latensi detik, Sheets bukan basis data transaksional. Relay ini cocok
untuk katalog & backup skala UMKM; klien yang outgrow cukup mengganti relay ke
`@starter/api` cloud tanpa mengubah master maupun website (kontraknya sama).
