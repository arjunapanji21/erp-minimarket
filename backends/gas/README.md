# @starter/gas — Cloud relay Google Apps Script

Template backend untuk klien tanpa server (ADR-005): GAS berperan hanya sebagai
**backup (Drive) + serving proyeksi publik (Sheets) + kotak surat antrean**
(lead website & perintah owner) **+ dashboard owner HTML**. Bukan database
operasional; master tetap satu-satunya penulis data operasional.

## Deploy (Apps Script dulu — bukan Spreadsheet dulu)

1. (Disarankan) Di [Google Drive](https://drive.google.com) buat folder
   **`LUNAKERAS ERP Cloud`**.
2. Di dalam folder itu: **New → More → Google Apps Script**  
   *atau* buka [script.google.com](https://script.google.com) → **New project**
   (lalu pindahkan project ke folder Drive tersebut).
3. Tempel seluruh `Code.gs` dari repo ini; rename project **LUNAKERAS ERP Relay**.
4. Di editor: pilih fungsi **`setupInitial`** → **Run** (izinkan OAuth sekali).  
   Fungsi ini otomatis:
   - membuat Spreadsheet **LUNAKERAS ERP — Cloud Data** di folder yang sama
     dengan project script
   - membuat subfolder **`LUNAKERAS Backups`** di lokasi yang sama
   - menyiapkan tab `public_site` / `leads` / `commands` / `publish_log`
   - mengisi `PUBLISH_SECRET` bila belum ada  
   Lihat hasil di **View → Logs** (URL Spreadsheet, folder backup, secret).
5. **Deploy → New deployment → Web app**: *Execute as: Me*, *Who has access: Anyone*.  
   Salin URL Web App.
6. Di PC master: **Pengaturan → Relay Cloud** → tempel URL + `PUBLISH_SECRET`
   (dari Logs / Script Properties) → **Publikasi & Backup** (ikut mengirim
   hash akun owner/admin untuk login website — tidak perlu menulis username/
   password di Script Properties).
7. Vercel landing: cukup `PUBLIC_GAS_URL` + `PUBLIC_PUBLISH_SECRET`
   (action `site` / `owner-summary` / `owner-auth` diturunkan di logic).

### Disaster recovery

File backup dari aplikasi master masuk ke Drive folder **`LUNAKERAS Backups`**
(satu lokasi dengan Apps Script). Jika PC master rusak, unduh backup dari folder
itu (bukan dari hard disk toko).

> Jangan alur lama “buat Spreadsheet → Extensions → Apps Script”. Script ini
> **standalone**; Spreadsheet dibuat oleh `setupInitial`.

## URL

| Endpoint | Keterangan |
|----------|------------|
| `GET <url>?action=site` | Proyeksi publik (katalog) |
| `GET <url>?action=owner-summary&secret=…` | JSON ringkasan owner (wajib secret publish; tanpa secret = `unauthorized`) |
| `GET <url>?action=owner-auth&secret=…` | Snapshot akun login (butuh `PUBLISH_SECRET`) |
| `GET <url>?action=dashboard` | Dashboard HTML legacy (opsional; produksi pakai Vercel `/owner`) |
| `POST <url>?signature=<hmac>` | `publish` / `backup` / `lead` / `command` |

Master menerbitkan dengan `POST` bertanda tangan HMAC-SHA256 atas body JSON
(`PUBLISH_SECRET`) dari **Pengaturan → Relay Cloud → Publikasi & Backup**.

Catatan platform: Apps Script tidak membaca header HTTP pada Web App, sehingga
tanda tangan dikirim sebagai query `signature`. Endpoint baca katalog/summary
bersifat publik secara sengaja; `owner-auth` dikunci `PUBLISH_SECRET`. Kredensial
login owner ada di sheet `owner_auth` (hasil publish ERP), bukan Script Properties.

**Redirect 302:** Google menjawab POST `/exec` dengan 302 ke
`script.googleusercontent.com`. Hop kedua harus **GET** (bukan POST ulang) —
kalau klien mempertahankan POST, Google membalas **HTTP 405**. Aplikasi desktop
LUNAKERAS sudah mengikuti pola GET setelah 302.

## Dashboard Owner

UI mengikuti pola aplikasi desktop: chrome gelap (sidebar), konten putih, kartu
KPI penjualan & stok, tabel katalog terbit. Data = snapshot terakhir yang
dipublish dari PC master — **bukan** live SQLite.

Buka: `https://script.google.com/macros/s/…/exec?action=dashboard`

## Batasan yang diakui kit

Kuota Apps Script, latensi detik, Sheets bukan basis data transaksional. Relay ini
cocok untuk katalog & backup skala UMKM; klien yang outgrow cukup mengganti relay
ke Nest cloud tanpa mengubah master (kontraknya sama).
