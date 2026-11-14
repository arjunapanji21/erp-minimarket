# Runbook — Akses Online (reverse tunnel frp)

Epic #75. Dokumen operator untuk VPS (project Dokploy `erp-tunnel`) dan provisioning toko.
**Toko pilot: `tokozidan`** (`https://tokozidan.lnkrs.cloud`). Contoh perintah memakai id ini.
Sumber: `infra/tunnel/` (`docker-compose.yml` hasil generate, `tunnel-auth.mjs`, `frps.toml`, `offline.html`).

> **Aturan emas:** deploy produksi hanya **setelah persetujuan** dan di jendela **23:00–05:00 WIB**.
> Project Dokploy lain tidak boleh berubah. Tidak ada rahasia di repo, chat grup, atau log.

## 1. Arsitektur singkat

```
HP owner ──https──▶ Traefik (Dokploy) ──▶ frps :8080 (vhost <toko>.lnkrs.cloud)
PC master ─wss 443─▶ Traefik ──▶ frps :7000 (kontrol)         ◀── frpc (diawasi app)
                       └─/activate─▶ tunnel-auth :9001
frps ──(jaringan internal)──▶ tunnel-auth :9000 (plugin Login/NewProxy/Ping/NewWorkConn)
```

- Tidak ada `ports:` di compose → tidak ada port host baru, tidak ada UDP.
- frpc produksi meneruskan ke listener remote Nest **127.0.0.1:8790** (bukan 8787/LAN).
- Keamanan utama = plugin `tunnel-auth` (token per toko + HWID + subdomain terkunci + hanya proxy `http`).
  `FRP_AUTH_TOKEN` global hanyalah lapisan 1 (ada di semua klien, anggap bisa bocor).
- **Pemutusan akses (revoke):** `NewUserConn` TIDAK dipanggil frps untuk proxy `http`. Pemutusan memakai
  `Ping` (heartbeat frpc, default 30 dtk → sesi ditutup, proxy dilepas, halaman offline) + `NewWorkConn`
  + penolakan `Login` ulang. Terbukti di `infra/tunnel/test/integration.mjs`. Perkiraan terburuk ≈ 30–40 dtk.

## 2. Prasyarat

- Docker Compose **≥ 2.23** di VPS (`configs.content`). Cek: `docker compose version`.
- DNS `lnkrs.cloud`: A record `tunnel` dan satu per toko → IP VPS (atau wildcard bila sudah ada dan disetujui).
- Environment Dokploy untuk project `erp-tunnel` (isi **di Dokploy**, jangan di repo):
  - `FRP_AUTH_TOKEN` — acak ≥ 32 karakter (`openssl rand -base64 36`)
  - `TUNNEL_PLUGIN_SECRET` — acak ≥ 32 karakter (path rahasia plugin)
  - `TUNNEL_RESERVED_SUBDOMAINS` — opsional, daftar tambahan dipisah koma (nama domain/app lain di zona yang sama)
- Image dipin digest (amd64): `snowdreamtech/frps:0.72.0-alpine@sha256:141bf864…` dan `node:22-alpine@sha256:12f54caf…`.
  Verifikasi ulang sebelum deploy: `docker buildx imagetools inspect <image>` lalu bandingkan digest amd64.

## 3. Cek bentrok nama (WAJIB sebelum A record / domain baru)

`lnkrs.cloud` dipakai app klien lain. Sebelum menerbitkan `tunnel` atau `<toko>`:

1. Dokploy → semua project → tab **Domains**: catat seluruh host (`*.lnkrs.cloud`). Contoh yang sudah ada: `simokas-api`, `s3`, domain klien lain.
2. DNS `lnkrs.cloud` (panel DNS): cek A/CNAME/wildcard untuk nama yang sama.
3. Nama harus tidak ada di kedua daftar. Tambahkan nama app lain ke `TUNNEL_RESERVED_SUBDOMAINS`.
4. CLI `add` menolak daftar cadangan bawaan (`www api tunnel admin s3 simokas-api mail …`) dan format tidak valid
   (`a-z 0-9 -`, 3–32 karakter, tidak diawali/diakhiri `-`). CLI **tidak** bisa melihat Dokploy/DNS — langkah 1–3 tetap manual.
5. Jangan pernah memakai router `HostRegexp` di `lnkrs.cloud` (bisa menyerobot domain app lain).

## 4. Project uji `erp-tunnel-test`

Project uji spike #76 saat ini memakai `tunnel.lnkrs.cloud` dan `tokozidan.lnkrs.cloud`. **Sebelum** membuat `erp-tunnel`
produksi: hapus/ganti project uji (atau pindahkan domainnya) agar dua project tidak mengklaim host yang sama.
Jangan biarkan keduanya hidup bersamaan. Tindakan ini menunggu persetujuan + jendela deploy.

## 5. Deploy di Dokploy (manusia, jendela 23:00–05:00 WIB)

**Sebelum:** simpan baseline untuk perbandingan —
```bash
docker ps --format '{{.Names}}\t{{.Image}}' | sort > /tmp/before-containers.txt
# Catat juga daftar domain/router semua project (Dokploy → tiap project → Domains). Simpan hasilnya.
```
1. Dokploy → Create Project `erp-tunnel` → Compose (Raw) → tempel isi `infra/tunnel/docker-compose.yml`.
   (Setelah mengubah sumber: `node infra/tunnel/build-compose.mjs` lalu tempel ulang.)
2. Environment: isi `FRP_AUTH_TOKEN`, `TUNNEL_PLUGIN_SECRET` (+ opsional `TUNNEL_RESERVED_SUBDOMAINS`).
3. Tab **Domains** (HTTPS, Let's Encrypt, certificate type `letsencrypt`):
   - `tunnel.lnkrs.cloud` → service `frps`, port **7000**
   - `tunnel.lnkrs.cloud`, path `/activate` → service `tunnel-auth`, port **9001**
   - `<toko>.lnkrs.cloud` → service `frps`, port **8080** (satu entri per toko)
   - **Jangan** beri domain ke port 9000.
4. **Deploy**, lalu **Redeploy**. Setelah mengubah domain, Redeploy **wajib** — kalau tidak Traefik 404 dan frpc mencatat "bad status" (temuan spike #76).
5. Cek `docker ps`: dua container baru (`…-frps-1`, `…-tunnel-auth-1`), `tunnel-auth` healthy.
6. `curl -i https://<toko>.lnkrs.cloud/` → halaman "Toko sedang offline" (404) sebelum ada klien.

**Sesudah:** bandingkan `docker ps` dan daftar router dengan baseline — hanya `erp-tunnel-*` yang baru. Jika ada yang
berubah di project lain: **rollback** (bagian 9).

## 5b. Deploy otomatis dari repo (Dokploy Git, On Push + Watch Paths)

Tanpa API key dan tanpa tag. Dokploy membaca compose dari repo dan men-deploy saat push ke `main` mengubah file di Watch Paths.

Setup satu kali di Dokploy (manusia, di jendela 23:00–05:00 WIB karena mengubah project produksi):
1. Project `erp-tunnel` → Compose → Provider **GitHub**, repo `arjunapanji21/erp-minimarket`, branch `main`,
   Compose Path `./infra/tunnel/docker-compose.yml`, Trigger Type **On Push**, Autodeploy aktif.
2. **Watch Paths:** `infra/tunnel/**` (satu pola cukup; semua sumber compose ada di folder itu).
3. Environment (`FRP_AUTH_TOKEN`, `TUNNEL_PLUGIN_SECRET`) dan Domains yang sudah ada tetap; **Redeploy** setelah mengganti sumber.

Perilaku dan batasan:
- Hanya perubahan di `infra/tunnel/**` yang men-deploy. Bump versi/rilis EXE, kode aplikasi, dan docs tidak memicu.
- Dokploy men-deploy begitu merge terjadi — **tanpa gerbang persetujuan/jendela waktu**. Merge perubahan `infra/tunnel/**`
  hanya di jendela 23:00–05:00 WIB dan setelah persetujuan. Workflow `tunnel-infra` (tes + cek compose + digest) jalan paralel,
  bukan penghalang: pastikan hijau sebelum merge (PR tidak menjalankan CI, jadi jalankan `node infra/tunnel/build-compose.mjs --check`
  dan `pnpm test:tunnel` lokal).
- Ubah sumber (`frps.toml`, `tunnel-auth.mjs`, `offline.html`, template) → jalankan `node infra/tunnel/build-compose.mjs` dan commit
  `docker-compose.yml` hasilnya; Dokploy memakai file hasil generate itu.
- Rollback: `git revert` commit infra lalu merge (juga di jendela waktu).

### Jika deploy gagal (Dokploy → Compose → Deployments → lihat log)

| Pesan di log | Penyebab | Perbaikan |
|---|---|---|
| `required variable FRP_AUTH_TOKEN is missing` (log lama) / `FRP_AUTH_TOKEN/TUNNEL_PLUGIN_SECRET kosong` | Compose membaca `.env` dari folder compose, sedangkan Dokploy menulisnya di tempat lain ([Dokploy#2777](https://github.com/Dokploy/dokploy/issues/2777)). Sekarang compose memakai `env_file` ke beberapa lokasi (butuh Compose >= 2.24) dan container berhenti dengan pesan jelas bila env kosong. | Isi Environment di Dokploy lalu **Redeploy**. Bila tetap kosong: cek `ls -la /etc/dokploy/compose/<app>/ /etc/dokploy/compose/<app>/code/` di VPS untuk lokasi `.env`. |
| `configs.content` / `unknown field` | Docker Compose < 2.23 di VPS. | Update Docker/Compose di VPS (jendela 23:00–05:00). |
| `no matching manifest for linux/arm64` | Digest image khusus amd64 tetapi VPS arm64. | Ganti digest dengan yang multi-arch. |
| `network dokploy-network declared as external, but could not be found` | Network belum ada (Dokploy belum diinisialisasi di server ini). | Cek `docker network ls`. |
| `tunnel-auth` restart terus | Lihat log container: secret < 24 karakter, atau `/data` tidak bisa ditulis. | Perbaiki Environment; volume `tunnel-data` harus bisa ditulis root. |

frps hanya menunggu `tunnel-auth` *started* (bukan healthy): bila plugin mati, frps tetap naik dan menolak semua login (fail-closed), jadi
log kedua container tetap terbaca. Cek `https://tunnel.lnkrs.cloud/activate` (POST kosong → 400/429, bukan 502).

## 6. Provisioning toko (#81)

Semua lewat container `tunnel-auth` (nama container lihat `docker ps`):

```bash
C=$(docker ps -qf name=tunnel-auth)
docker exec $C node /app/tunnel-auth.mjs add tokozidan            # subdomain = id; atau --subdomain tokosatu
docker exec $C node /app/tunnel-auth.mjs list                 # tanpa rahasia
docker exec $C node /app/tunnel-auth.mjs disable tokozidan        # putus ≤ ~40 dtk
docker exec $C node /app/tunnel-auth.mjs enable tokozidan
docker exec $C node /app/tunnel-auth.mjs rotate tokozidan         # token lama mati + kode baru (PC yang sama)
docker exec $C node /app/tunnel-auth.mjs reset-hwid tokozidan     # ganti PC master + kode baru
docker exec $C node /app/tunnel-auth.mjs remove tokozidan
```

Alur: `add` → cetak **kode aktivasi** (`XXXX-XXXX-XXXX-XXXX`, sekali pakai, TTL 24 jam) → kirim ke owner lewat jalur
pribadi → owner memasukkannya di ERP (Pengaturan → Akses Online) → app memanggil `POST /activate` dan menyimpan token
(DPAPI). Registry `clients.json` hanya berisi **hash**. Token hanya tampil ke app saat aktivasi.

`/activate` dibatasi laju: 10 percobaan / 10 menit per IP + 60/menit global; semua kegagalan memberi pesan generik.
IP klien = entri **terkanan** `X-Forwarded-For` (ditambahkan Traefik). Jika suatu saat ada proxy lain di depan Traefik
(mis. Cloudflare), sesuaikan dulu aturan ini.

Template pesan ke owner (tanpa rahasia di grup):
> Akses online toko Anda siap diaktifkan. Kode aktivasi dikirim terpisah lewat pesan pribadi (berlaku 24 jam, sekali pakai).
> Di PC kasir utama: buka ERP → Pengaturan → Akses Online → masukkan kode → aktifkan. Alamat toko: `https://<toko>.lnkrs.cloud`.
> Jangan bagikan kode ini. Gunakan password owner yang kuat.

Cek `list` setelah aktivasi: status `active`, `login=` terisi. Kode kedaluwarsa tanpa dipakai → `rotate` atau `reset-hwid`.

## 6b. Admin API (panel erp-lunakeras)

Alternatif CLI: `tunnel-auth` menyediakan API admin di **port 9002** (internal). Dipanggil API `erp-lunakeras`
(satu VPS, satu `dokploy-network`) lewat `http://erp-tunnel-auth:9002`. **Jangan beri domain Dokploy ke port 9002.**

- Aktif hanya bila env `TUNNEL_ADMIN_TOKEN` (≥ 32 karakter, `openssl rand -base64 36`) terisi di Environment Dokploy project
  LUNAKERAS HUB → compose `frps`, lalu **Redeploy**. Token yang sama diisi di env API erp-lunakeras (`TUNNEL_ADMIN_TOKEN`,
  `TUNNEL_ADMIN_URL=http://erp-tunnel-auth:9002`). Kosong = API admin mati (CLI tetap jalan).
- Endpoint (semua butuh `Authorization: Bearer <token>`): `GET /admin/clients`, `POST /admin/clients {id,subdomain?}`,
  `POST /admin/clients/:id/{enable|disable|rotate|reset-hwid}`, `DELETE /admin/clients/:id`, `GET /admin/health`.
- Pengaman: request yang membawa header proxy (`X-Forwarded-*`, `X-Real-IP`, `Forwarded`) ditolak 403 (tanda port keliru
  di-expose lewat Traefik); token salah berulang → 429; kode aktivasi tidak pernah di-log dan tidak ada di `list`.
- Rotasi token admin: ubah di kedua sisi (Dokploy `frps` + env API erp-lunakeras) → Redeploy keduanya.

## 7. Backup registry & rotasi

- Backup volume `tunnel-data` (berisi `clients.json`, berisi hash + HWID):
  `docker run --rm -v <project>_tunnel-data:/d -v $PWD:/b alpine tar czf /b/tunnel-data-$(date +%F).tgz -C /d .`
  Simpan di tempat aman (bukan repo).
- Rotasi `FRP_AUTH_TOKEN`: ubah di Environment Dokploy → Redeploy → klien menerima token baru lewat aktivasi ulang
  (`rotate` per toko) atau update app. Selama transisi klien lama gagal login (halaman offline).
- Rotasi `TUNNEL_PLUGIN_SECRET`: ubah di Environment → Redeploy (frps dan plugin dimuat ulang bersama).

## 8. Pemantauan

- `docker logs <frps>` / `<tunnel-auth>`: login sukses/gagal per toko (tanpa rahasia), `activate: ok|gagal|rate limit`.
- Probe `https://<toko>.lnkrs.cloud/health` (status saja). Menambahkannya ke routine monitoring menunggu persetujuan.

## 9. Rollback

1. Di app: toggle akses online off (atau `disable <id>` dari VPS → ≤ ~40 dtk).
2. Stop/hapus project `erp-tunnel` di Dokploy — project lain tidak terdampak. Router `erp-tunnel-*` ikut hilang.
3. Hapus A record `tunnel` dan `<toko>` bila tidak dipakai lagi (butuh persetujuan).
4. App versi baru aman tanpa tunnel (listener remote hanya aktif saat tunnel aktif).

## 10. Uji lokal (tanpa VPS)

```bash
node --test infra/tunnel/test/tunnel-auth.test.mjs                       # unit
FRPS_BIN=/path/frps FRPC_BIN=/path/frpc node infra/tunnel/test/integration.mjs   # frps/frpc asli
node infra/tunnel/build-compose.mjs --check                              # compose sesuai sumber
```
CI (`.github/workflows/tunnel-infra.yml`) menjalankan ketiganya di push ke `main` yang menyentuh `infra/tunnel/**`.
