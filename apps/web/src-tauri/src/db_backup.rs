//! Backup / restore file SQLite SoT (`kit-master.db`) di folder data aplikasi.
//! Nama file dibentuk di UI: `backup_{outlet}_{yyyymmdd}_{hhiiss}.db`

use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

fn data_dir() -> Result<PathBuf, String> {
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

fn db_path() -> Result<PathBuf, String> {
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

/// Salin `kit-master.db` → `backups/{fileName}` (disarankan dari UI).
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
    fs::copy(&src, &dest).map_err(|e| format!("Gagal salin backup: {e}"))?;
    Ok(dest.to_string_lossy().into_owned())
}

/// Pulihkan dari nama file di folder backups/ (hanya basename).
#[tauri::command]
pub fn restore_master_db(filename: String) -> Result<String, String> {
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
        let _ = fs::copy(&dest, &safety);
    }
    fs::copy(&src, &dest).map_err(|e| format!("Gagal restore: {e}"))?;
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
