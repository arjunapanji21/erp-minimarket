//! Backup / restore file SQLite SoT (`kit-master.db`) di folder data aplikasi.
//! Nama file dibentuk di UI: `backup_{outlet}_{yyyymmdd}_{hhiiss}.db`

use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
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

pub(crate) fn db_path() -> Result<PathBuf, String> {
    if let Ok(custom) = std::env::var("KIT_API_DB") {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed));
        }
    }
    Ok(data_dir()?.join("kit-master.db"))
}

fn backups_dir() -> Result<PathBuf, String> {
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

fn stop_sidecar(app: &tauri::AppHandle) -> bool {
    let Some(state) = app.try_state::<crate::SidecarProcess>() else {
        return false;
    };
    let Ok(mut guard) = state.child.lock() else {
        return false;
    };
    match guard.take() {
        Some(mut child) => {
            let _ = child.kill();
            let _ = child.wait();
            true
        }
        None => false,
    }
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
    let was_running = stop_sidecar(&app);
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
