//! #116 fase 2: replika DB master di PC slave (failover tanpa internet).
//! UI slave memanggil `replica_sync(masterUrl, token)` berkala; di sini kita mengunduh snapshot gzip dari
//! master (LAN), memverifikasi panjang + SHA-256, menulis atomik, dan menyimpan 2 generasi terakhir di
//! `<data>/replica/`. Kegagalan hanya dikembalikan sebagai hasil — tidak pernah memblokir aplikasi dan
//! tidak pernah menyentuh database aktif. Token perangkat tidak ditulis ke log maupun pesan galat.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const META: &str = "meta.json";
const KEEP_GENERATIONS: usize = 2;
/// Snapshot lebih muda dari ini tidak diunduh ulang (master juga memakai ulang 5 menit).
pub(crate) const MIN_REFRESH_SECS: u64 = 15 * 60;
/// Batas keras agar respons salah/jahat tidak memenuhi disk.
const MAX_BYTES: u64 = 4 * 1024 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Generation {
    pub file: String,
    pub sha256: String,
    pub bytes: u64,
    pub epoch: u64,
    pub cursor: String,
    /// Waktu snapshot dibuat master (ISO, dari header).
    pub taken_at: String,
    /// Waktu unduhan selesai (detik epoch lokal).
    pub fetched_at: u64,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct ReplicaMeta {
    /// Terbaru dulu.
    pub generations: Vec<Generation>,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SyncOutcome {
    /// "downloaded" | "fresh" (tidak perlu unduh) | "skipped"
    pub status: String,
    pub latest: Option<Generation>,
}

pub(crate) fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

pub(crate) fn replica_dir(data: &Path) -> PathBuf {
    data.join("replica")
}

pub(crate) fn load_meta(dir: &Path) -> ReplicaMeta {
    fs::read_to_string(dir.join(META))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_meta(dir: &Path, meta: &ReplicaMeta) -> Result<(), String> {
    let tmp = dir.join(format!("{META}.tmp"));
    let json = serde_json::to_string_pretty(meta).map_err(|e| e.to_string())?;
    fs::write(&tmp, json).map_err(|e| e.to_string())?;
    fs::rename(&tmp, dir.join(META)).map_err(|e| e.to_string())
}

/// Hanya http(s) tanpa kredensial di URL; mengembalikan basis tanpa garis miring akhir.
pub(crate) fn normalize_master_url(raw: &str) -> Result<String, String> {
    let parsed = url::Url::parse(raw.trim()).map_err(|_| "Alamat master tidak valid".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Alamat master harus http/https".into());
    }
    if parsed.host_str().is_none() || !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Alamat master tidak valid".into());
    }
    Ok(parsed.as_str().trim_end_matches('/').to_string())
}

/// Perlu unduh bila belum ada salinan, epoch master berbeda, atau salinan terbaru sudah lewat `min_age`.
pub(crate) fn needs_refresh(local: Option<&Generation>, master_epoch: u64, now: u64, min_age: u64) -> bool {
    match local {
        None => true,
        Some(g) => g.epoch != master_epoch || now.saturating_sub(g.fetched_at) >= min_age,
    }
}

/// Simpan generasi baru di depan, buang yang melebihi `KEEP_GENERATIONS` (berkas ikut dihapus).
pub(crate) fn push_generation(dir: &Path, meta: &mut ReplicaMeta, generation: Generation) {
    meta.generations.insert(0, generation);
    while meta.generations.len() > KEEP_GENERATIONS {
        if let Some(old) = meta.generations.pop() {
            let _ = fs::remove_file(dir.join(&old.file));
        }
    }
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(5))
        .timeout_read(Duration::from_secs(60))
        .redirects(0)
        .build()
}

fn friendly(err: ureq::Error) -> String {
    match err {
        ureq::Error::Status(401, _) => "Token perangkat ditolak master".into(),
        ureq::Error::Status(403, _) => "Perangkat ini belum ditandai sebagai replika di master".into(),
        ureq::Error::Status(code, _) => format!("Master menjawab HTTP {code}"),
        ureq::Error::Transport(_) => "Master tidak terjangkau".into(),
    }
}

fn header_u64(resp: &ureq::Response, name: &str) -> Option<u64> {
    resp.header(name).and_then(|v| v.trim().parse().ok())
}

/// Unduh snapshot ke `.part`, verifikasi, lalu jadikan generasi terbaru. Pure terhadap folder `dir`.
pub(crate) fn sync_into(dir: &Path, base: &str, token: &str, now: u64, min_age: u64) -> Result<SyncOutcome, String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut meta = load_meta(dir);
    let agent = agent();

    let manifest_raw = agent
        .get(&format!("{base}/system/replica/manifest"))
        .set("x-device-token", token)
        .call()
        .map_err(friendly)?
        .into_string()
        .map_err(|_| "Jawaban manifest tidak terbaca".to_string())?;
    let manifest: serde_json::Value =
        serde_json::from_str(&manifest_raw).map_err(|_| "Jawaban manifest tidak terbaca".to_string())?;
    let master_epoch = manifest.get("epoch").and_then(|v| v.as_u64()).unwrap_or(0);
    if !needs_refresh(meta.generations.first(), master_epoch, now, min_age) {
        return Ok(SyncOutcome { status: "fresh".into(), latest: meta.generations.first().cloned() });
    }

    let resp = agent
        .get(&format!("{base}/system/replica/snapshot"))
        .set("x-device-token", token)
        .call()
        .map_err(friendly)?;
    let want_sha = resp.header("x-snapshot-sha256").map(|v| v.trim().to_ascii_lowercase()).unwrap_or_default();
    let want_len = header_u64(&resp, "content-length");
    let epoch = header_u64(&resp, "x-db-epoch").unwrap_or(master_epoch);
    let cursor = resp.header("x-sync-cursor").unwrap_or("0").to_string();
    let taken_at = resp.header("x-snapshot-at").unwrap_or("").to_string();
    if want_sha.len() != 64 {
        return Err("Master tidak mengirim SHA-256 snapshot".into());
    }
    if want_len.is_some_and(|n| n > MAX_BYTES) {
        return Err("Snapshot terlalu besar".into());
    }

    let file = format!("snapshot-e{epoch}-{now}.db.gz");
    let part = dir.join(format!("{file}.part"));
    let result = (|| -> Result<(u64, String), String> {
        let mut out = File::create(&part).map_err(|e| e.to_string())?;
        let mut reader = resp.into_reader().take(MAX_BYTES + 1);
        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; 64 * 1024];
        let mut total: u64 = 0;
        loop {
            let n = reader.read(&mut buf).map_err(|_| "Unduhan terputus".to_string())?;
            if n == 0 {
                break;
            }
            total += n as u64;
            if total > MAX_BYTES {
                return Err("Snapshot terlalu besar".into());
            }
            hasher.update(&buf[..n]);
            out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        }
        out.sync_all().map_err(|e| e.to_string())?;
        Ok((total, hex(&hasher.finalize())))
    })();
    let (total, got_sha) = match result {
        Ok(v) => v,
        Err(e) => {
            let _ = fs::remove_file(&part);
            return Err(e);
        }
    };
    if want_len.is_some_and(|n| n != total) || got_sha != want_sha {
        let _ = fs::remove_file(&part);
        return Err("Snapshot rusak (panjang/SHA-256 tidak cocok); salinan lama dipertahankan".into());
    }
    fs::rename(&part, dir.join(&file)).map_err(|e| e.to_string())?;

    let generation = Generation { file, sha256: got_sha, bytes: total, epoch, cursor, taken_at, fetched_at: now };
    push_generation(dir, &mut meta, generation.clone());
    save_meta(dir, &meta)?;
    Ok(SyncOutcome { status: "downloaded".into(), latest: Some(generation) })
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Unduh/segarkan replika dari master. Aman dipanggil berkala; gagal = hasil `Err` (UI cukup menampilkan status).
#[tauri::command(async)]
pub(crate) fn replica_sync(master_url: String, token: String) -> Result<SyncOutcome, String> {
    let base = normalize_master_url(&master_url)?;
    let token = token.trim();
    if token.is_empty() {
        return Err("Token perangkat kosong".into());
    }
    let dir = replica_dir(&crate::db_backup::data_dir()?);
    sync_into(&dir, &base, token, now_secs(), MIN_REFRESH_SECS)
}

const PROMOTE_MARKER: &str = "promote.json";

#[derive(Debug, Serialize, Deserialize, PartialEq)]
struct PromoteMarker {
    file: String,
    sha256: String,
}

/// Tulis penanda promosi untuk generasi terbaru. Sidecar membacanya lewat env saat spawn berikutnya.
pub(crate) fn write_promote_marker(dir: &Path) -> Result<Generation, String> {
    let meta = load_meta(dir);
    let g = meta.generations.first().cloned().ok_or("Belum ada salinan replika di PC ini")?;
    if !dir.join(&g.file).is_file() {
        return Err("Berkas replika hilang; unduh ulang dari master".into());
    }
    let marker = PromoteMarker { file: g.file.clone(), sha256: g.sha256.clone() };
    let json = serde_json::to_string(&marker).map_err(|e| e.to_string())?;
    fs::write(dir.join(PROMOTE_MARKER), json).map_err(|e| e.to_string())?;
    Ok(g)
}

/// Env promosi untuk sidecar selama penanda belum dikonfirmasi sukses. Sidecar menulis `<snapshot>.promoted`
/// setelah DB terpasang; sebelum itu setiap boot mengulang promosi (dan keluar bila gagal), sehingga
/// tidak pernah ada database kosong yang dibuat diam-diam. Sesudahnya penanda tidak berlaku lagi.
pub(crate) fn promote_env(dir: &Path) -> Vec<(&'static str, String)> {
    let Ok(raw) = fs::read_to_string(dir.join(PROMOTE_MARKER)) else { return Vec::new() };
    let Ok(m) = serde_json::from_str::<PromoteMarker>(&raw) else { return Vec::new() };
    let path = dir.join(&m.file);
    let done = dir.join(format!("{}.promoted", m.file));
    if !path.is_file() || done.exists() {
        return Vec::new();
    }
    vec![("KIT_PROMOTE_SNAPSHOT", path.to_string_lossy().into_owned()), ("KIT_PROMOTE_SHA256", m.sha256)]
}

pub(crate) fn sidecar_env() -> Vec<(&'static str, String)> {
    crate::db_backup::data_dir().map(|d| promote_env(&replica_dir(&d))).unwrap_or_default()
}

/// Jadikan PC slave ini master memakai salinan replika terbaru (failover manual, atas perintah operator).
/// Urutan: penanda → peran master → sidecar start (promosi terjadi di sidecar sebelum DB dibuka).
#[tauri::command(async)]
pub(crate) fn replica_promote(app: tauri::AppHandle) -> Result<Generation, String> {
    if crate::lan_role::stored_lan_role().as_deref() == Some("master") {
        return Err("PC ini sudah berperan master".into());
    }
    let dir = replica_dir(&crate::db_backup::data_dir()?);
    let g = write_promote_marker(&dir)?;
    if let Err(e) = crate::lan_role::set_lan_device_role(app, "master".into()) {
        let _ = fs::remove_file(dir.join(PROMOTE_MARKER));
        return Err(e);
    }
    Ok(g)
}

/// Status replika lokal (tanpa jaringan).
#[tauri::command]
pub(crate) fn get_replica_status() -> Result<ReplicaMeta, String> {
    Ok(load_meta(&replica_dir(&crate::db_backup::data_dir()?)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;

    fn mk_gen(file: &str, epoch: u64, fetched_at: u64) -> Generation {
        Generation { file: file.into(), sha256: "x".into(), bytes: 1, epoch, cursor: "1".into(), taken_at: String::new(), fetched_at }
    }

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("replica-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    /// Server HTTP minimal: jawab manifest + snapshot sesuai `body` / `sha_header`; hitung permintaan.
    fn serve(body: Vec<u8>, sha_header: String, epoch: u64, token: &'static str) -> (String, std::thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let handle = std::thread::spawn(move || {
            for _ in 0..2 {
                let Ok((mut stream, _)) = listener.accept() else { return };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut first = String::new();
                reader.read_line(&mut first).unwrap();
                let mut authed = false;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if line.trim().is_empty() {
                        break;
                    }
                    if line.to_ascii_lowercase().starts_with("x-device-token:") && line.contains(token) {
                        authed = true;
                    }
                }
                if !authed {
                    stream.write_all(b"HTTP/1.1 401 Unauthorized\r\ncontent-length: 0\r\nconnection: close\r\n\r\n").unwrap();
                } else if first.contains("/manifest") {
                    let json = format!("{{\"epoch\":{epoch},\"cursor\":\"7\"}}");
                    write!(stream, "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{json}", json.len()).unwrap();
                } else {
                    write!(stream, "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nx-snapshot-sha256: {sha_header}\r\nx-db-epoch: {epoch}\r\nx-sync-cursor: 7\r\nx-snapshot-at: 2026-01-01T00:00:00Z\r\nconnection: close\r\n\r\n", body.len()).unwrap();
                    stream.write_all(&body).unwrap();
                }
            }
        });
        (base, handle)
    }

    fn sha_of(b: &[u8]) -> String {
        hex(&Sha256::digest(b))
    }

    #[test]
    fn downloads_verifies_and_keeps_two_generations() {
        let dir = temp("ok");
        let body = b"gzip-bytes-pretend".to_vec();
        let (base, h) = serve(body.clone(), sha_of(&body), 3, "tok");
        let out = sync_into(&dir, &base, "tok", 1000, 900).unwrap();
        h.join().unwrap();
        assert_eq!(out.status, "downloaded");
        let g = out.latest.unwrap();
        assert_eq!((g.epoch, g.bytes), (3, body.len() as u64));
        assert_eq!(fs::read(dir.join(&g.file)).unwrap(), body);
        assert!(fs::read_dir(&dir).unwrap().all(|e| !e.unwrap().file_name().to_string_lossy().ends_with(".part")));

        // Tiga generasi berturut → hanya dua terakhir yang tersisa.
        let mut meta = load_meta(&dir);
        push_generation(&dir, &mut meta, mk_gen("b.gz", 3, 2000));
        fs::write(dir.join("b.gz"), b"b").unwrap();
        push_generation(&dir, &mut meta, mk_gen("c.gz", 3, 3000));
        assert_eq!(meta.generations.len(), 2);
        assert!(!dir.join(&g.file).exists(), "generasi tertua dihapus");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn checksum_mismatch_is_rejected_and_old_copy_kept() {
        let dir = temp("bad");
        let body = b"payload".to_vec();
        let (base, h) = serve(body, "0".repeat(64), 1, "tok");
        let err = sync_into(&dir, &base, "tok", 5, 900).unwrap_err();
        h.join().unwrap();
        assert!(err.contains("rusak"), "{err}");
        assert!(load_meta(&dir).generations.is_empty());
        assert!(fs::read_dir(&dir).unwrap().all(|e| !e.unwrap().file_name().to_string_lossy().contains("snapshot")));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn wrong_token_reports_friendly_error_without_leaking_it() {
        let dir = temp("auth");
        let (base, h) = serve(b"x".to_vec(), "0".repeat(64), 1, "benar");
        let err = sync_into(&dir, &base, "rahasia-salah", 5, 900).unwrap_err();
        drop(h);
        assert!(err.contains("ditolak") && !err.contains("rahasia-salah"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn promote_marker_retries_until_confirmed_and_needs_a_copy() {
        let dir = temp("promote");
        assert!(write_promote_marker(&dir).is_err(), "tanpa salinan tidak bisa promosi");
        let g = Generation { sha256: "ab".repeat(32), ..mk_gen("s.db.gz", 2, 10) };
        fs::write(dir.join("s.db.gz"), b"x").unwrap();
        save_meta(&dir, &ReplicaMeta { generations: vec![g.clone()] }).unwrap();
        write_promote_marker(&dir).unwrap();
        let env = promote_env(&dir);
        assert_eq!(env.len(), 2);
        assert!(env.iter().any(|(k, v)| *k == "KIT_PROMOTE_SHA256" && *v == g.sha256));
        assert_eq!(promote_env(&dir).len(), 2, "sebelum dikonfirmasi, boot berikutnya mengulang promosi");
        fs::write(dir.join("s.db.gz.promoted"), b"").unwrap();
        assert!(promote_env(&dir).is_empty(), "setelah sukses penanda tidak berlaku lagi");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn refresh_policy_and_url_validation() {
        assert!(needs_refresh(None, 1, 0, 900));
        let g = mk_gen("a", 2, 1000);
        assert!(!needs_refresh(Some(&g), 2, 1500, 900), "masih segar");
        assert!(needs_refresh(Some(&g), 2, 1900, 900), "sudah lama");
        assert!(needs_refresh(Some(&g), 3, 1001, 900), "epoch berubah (restore di master)");
        assert_eq!(normalize_master_url(" http://192.168.1.5:3000/ ").unwrap(), "http://192.168.1.5:3000");
        assert!(normalize_master_url("ftp://x").is_err());
        assert!(normalize_master_url("http://u:p@host").is_err());
    }
}
