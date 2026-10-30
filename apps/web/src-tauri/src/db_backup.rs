//! Backup / restore file SQLite SoT (`kit-master.db`).
//!
//! Folder backup preferensi = **folder instalasi aplikasi** (`{exe}/backups`),
//! agar bila app dipasang di Drive D backup ikut di D (selamat bila C: rusak).
//! Fallback ke `%APPDATA%` / XDG bila folder instalasi tidak bisa ditulis
//! (mis. Program Files tanpa hak admin).
//! Nama file dibentuk di UI: `backup_{outlet}_{yyyymmdd}_{hhiiss}.db`

use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::sync::Once;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::Manager;

pub(crate) fn data_dir() -> Result<PathBuf, String> {
    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var_os("APPDATA").ok_or("APPDATA tidak tersedia")?;
        let dir = PathBuf::from(appdata).join("LUNAKERAS ERP");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(dir)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let home = std::env::var_os("HOME").ok_or("HOME tidak tersedia")?;
        let dir = PathBuf::from(home)
            .join(".local")
            .join("share")
            .join("LUNAKERAS ERP");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(dir)
    }
}

/// Folder yang berisi executable aplikasi (lokasi instalasi / portable).
pub(crate) fn app_install_dir() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| format!("Gagal baca path aplikasi: {e}"))?;
    exe.parent()
        .map(|p| p.to_path_buf())
        .ok_or_else(|| "Folder aplikasi tidak ditemukan".into())
}

fn dir_is_writable(dir: &Path) -> bool {
    if fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(".lunakeras-write-test");
    match fs::write(&probe, b"ok") {
        Ok(()) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

/// Salin sekali backup lama dari AppData → folder instalasi (tanpa menimpa).
fn migrate_legacy_backups_once(new_dir: &Path) {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let Ok(legacy) = data_dir().map(|d| d.join("backups")) else {
            return;
        };
        if legacy == *new_dir || !legacy.is_dir() {
            return;
        }
        let Ok(entries) = fs::read_dir(&legacy) else {
            return;
        };
        let mut copied = 0u32;
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|x| x.to_str()) != Some("db") {
                continue;
            }
            let Some(name) = path.file_name() else { continue };
            let dest = new_dir.join(name);
            if dest.exists() {
                continue;
            }
            if fs::copy(&path, &dest).is_ok() {
                copied += 1;
            }
        }
        if copied > 0 {
            log::info!(
                "Migrasi {copied} file backup dari {} → {}",
                legacy.display(),
                new_dir.display()
            );
        }
    });
}

pub(crate) fn db_path() -> Result<PathBuf, String> {
    if let Ok(custom) = std::env::var("KIT_API_DB") {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed));
        }
    }
    Ok(data_dir()?.join("kit-master.db"))
}

/// Folder backup: instalasi app (Drive D, dll.) → fallback data_dir.
pub(crate) fn backups_dir() -> Result<PathBuf, String> {
    if let Ok(custom) = std::env::var("KIT_BACKUPS_DIR") {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            let dir = PathBuf::from(trimmed);
            fs::create_dir_all(&dir).map_err(|e| format!("Gagal buat folder backup: {e}"))?;
            if dir_is_writable(&dir) {
                migrate_legacy_backups_once(&dir);
                return Ok(dir);
            }
            return Err(format!(
                "KIT_BACKUPS_DIR tidak bisa ditulis: {}",
                dir.display()
            ));
        }
    }

    if let Ok(install) = app_install_dir() {
        let dir = install.join("backups");
        if dir_is_writable(&dir) {
            migrate_legacy_backups_once(&dir);
            return Ok(dir);
        }
        log::warn!(
            "Folder backup di instalasi tidak bisa ditulis ({}) — pakai folder data",
            dir.display()
        );
    }

    let dir = data_dir()?.join("backups");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn epoch_stamp() -> String {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_else(|_| "0".into())
}

fn sanitize_backup_name(raw: &str) -> Result<String, String> {
    let base = raw.trim();
    if base.is_empty() || base.contains('/') || base.contains('\\') || base.contains("..") {
        return Err("Nama file backup tidak valid".into());
    }
    let name = if base.ends_with(".db") {
        base.to_string()
    } else {
        format!("{base}.db")
    };
    if !name.starts_with("backup_") || !name.ends_with(".db") {
        return Err("Nama harus backup_*.db".into());
    }
    if !name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-')
    {
        return Err("Nama file mengandung karakter tidak aman".into());
    }
    Ok(name)
}

/// Minta sidecar Nest membuat snapshot konsisten (`VACUUM INTO`) — aman walau
/// server sedang menulis (B32). `Ok(false)` = sidecar tidak berjalan.
fn snapshot_via_sidecar(dest: &Path) -> Result<bool, String> {
    let port = crate::sidecar::health_port();
    let mut stream = match TcpStream::connect(format!("127.0.0.1:{port}")) {
        Ok(stream) => stream,
        Err(_) => return Ok(false),
    };
    stream.set_read_timeout(Some(Duration::from_secs(120))).ok();
    stream.set_write_timeout(Some(Duration::from_secs(5))).ok();
    let body = serde_json::json!({ "path": dest.to_string_lossy() }).to_string();
    let admin_key = crate::pairing::ensure_pairing_code();
    let req = format!(
        "POST /admin/backup HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nx-kit-admin: {admin_key}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("Gagal meminta snapshot: {e}"))?;
    let mut response = String::new();
    stream
        .read_to_string(&mut response)
        .map_err(|e| format!("Gagal membaca respons snapshot: {e}"))?;
    let status_line = response.lines().next().unwrap_or_default();
    if status_line.contains(" 200 ") || status_line.contains(" 201 ") {
        return Ok(true);
    }
    let detail = response.split("\r\n\r\n").nth(1).unwrap_or(status_line);
    Err(format!("Sidecar menolak snapshot: {detail}"))
}

fn start_sidecar(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<crate::SidecarProcess>() {
        let child = crate::spawn_api_sidecar(state.resource_dir.clone());
        if let Ok(mut guard) = state.child.lock() {
            *guard = child;
        }
    }
}

/// Snapshot `kit-master.db` → `backups/{fileName}` (disarankan dari UI).
/// Sidecar berjalan → `VACUUM INTO` lewat API lokal; sidecar mati → salin file
/// (aman karena tidak ada penulis).
#[tauri::command]
pub fn backup_master_db(file_name: String) -> Result<String, String> {
    let src = db_path()?;
    if !src.is_file() {
        return Err(format!(
            "File DB belum ada: {} — jalankan sidecar Nest dulu",
            src.display()
        ));
    }
    let name = sanitize_backup_name(&file_name)?;
    let dest = backups_dir()?.join(&name);
    if dest.exists() {
        return Err(format!("Backup {name} sudah ada"));
    }
    if !snapshot_via_sidecar(&dest)? {
        fs::copy(&src, &dest).map_err(|e| format!("Gagal salin backup: {e}"))?;
    }
    Ok(dest.to_string_lossy().into_owned())
}

/// Pulihkan dari nama file di folder backups/ (hanya basename).
/// Sidecar dihentikan dulu (tidak ada penulis/handle terbuka di Windows), file
/// WAL/SHM lama dibuang, lalu sidecar dijalankan lagi (B32).
#[tauri::command]
pub fn restore_master_db(app: tauri::AppHandle, filename: String) -> Result<String, String> {
    let name = sanitize_backup_name(&filename)?;
    let src = backups_dir()?.join(&name);
    if !src.is_file() {
        return Err(format!("Backup tidak ditemukan: {name}"));
    }
    let dest = db_path()?;
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    if dest.is_file() {
        let safety = backups_dir()?.join(format!("pre_restore_{}.db", epoch_stamp()));
        // Snapshot konsisten sebelum menimpa; gagal → batalkan restore.
        if !snapshot_via_sidecar(&safety)? {
            fs::copy(&dest, &safety).map_err(|e| format!("Gagal membuat cadangan pra-restore: {e}"))?;
        }
    }
    // R10: watchdog dijeda agar tidak menjalankan sidecar di tengah penyalinan.
    crate::watchdog::set_paused(true);
    let was_running = crate::stop_sidecar(&app);
    let copy_result = fs::copy(&src, &dest).map_err(|e| format!("Gagal restore: {e}"));
    if copy_result.is_ok() {
        for suffix in ["-wal", "-shm", "-journal"] {
            let side = PathBuf::from(format!("{}{suffix}", dest.to_string_lossy()));
            let _ = fs::remove_file(side);
        }
    }
    if was_running {
        start_sidecar(&app);
    }
    crate::watchdog::set_paused(false);
    copy_result?;
    Ok(dest.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn list_master_backups() -> Result<Vec<String>, String> {
    let dir = backups_dir()?;
    let mut names: Vec<String> = fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().and_then(|x| x.to_str()) == Some("db"))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| n.starts_with("backup_"))
        .collect();
    names.sort();
    names.reverse();
    Ok(names)
}

/// Path absolut folder backup (untuk ditampilkan di UI).
#[tauri::command]
pub fn get_backups_dir() -> Result<String, String> {
    Ok(backups_dir()?.to_string_lossy().into_owned())
}

fn import_backup_name(suggested_name: Option<&str>) -> String {
    let stamp = epoch_stamp();
    let base = suggested_name
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("import");
    let safe: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .take(40)
        .collect();
    let stem = safe.trim_end_matches(".db");
    format!("backup_import_{stamp}_{stem}.db")
}

fn assert_sqlite_file(path: &Path) -> Result<(), String> {
    let mut file = fs::File::open(path).map_err(|e| format!("Gagal membuka file: {e}"))?;
    let mut header = [0u8; 16];
    file.read_exact(&mut header)
        .map_err(|_| "File database terlalu kecil / kosong".to_string())?;
    if &header[0..15] != b"SQLite format 3" {
        return Err("Bukan file SQLite (kit-master / backup_*.db)".into());
    }
    Ok(())
}

/// Salin file `.db` dari path absolut di PC (USB / unduhan) ke folder backups.
/// Aman untuk file besar — tidak lewat memori UI.
#[tauri::command]
pub fn stage_imported_backup_from_path(path: String, suggested_name: Option<String>) -> Result<String, String> {
    let src = PathBuf::from(path.trim());
    if !src.is_file() {
        return Err(format!("File tidak ditemukan: {}", src.display()));
    }
    assert_sqlite_file(&src)?;
    let name = import_backup_name(
        suggested_name
            .as_deref()
            .or_else(|| src.file_name().and_then(|n| n.to_str())),
    );
    let dest = backups_dir()?.join(&name);
    if dest.exists() {
        return Err(format!("Backup {name} sudah ada"));
    }
    fs::copy(&src, &dest).map_err(|e| format!("Gagal menyalin file impor: {e}"))?;
    Ok(name)
}

/// Salin byte `.db` (file kecil) ke folder backups. Prefer
/// `stage_imported_backup_from_path` untuk file besar.
#[tauri::command]
pub fn stage_imported_backup(data: Vec<u8>, suggested_name: Option<String>) -> Result<String, String> {
    if data.len() < 100 {
        return Err("File database terlalu kecil / kosong".into());
    }
    if data.len() < 16 || &data[0..15] != b"SQLite format 3" {
        return Err("Bukan file SQLite (kit-master / backup_*.db)".into());
    }
    let name = import_backup_name(suggested_name.as_deref());
    let dest = backups_dir()?.join(&name);
    if dest.exists() {
        return Err(format!("Backup {name} sudah ada"));
    }
    fs::write(&dest, &data).map_err(|e| format!("Gagal menyimpan file impor: {e}"))?;
    Ok(name)
}
