//! Peran LAN master/slave untuk keputusan spawn sidecar saat boot.
//! UI menulis file ini saat menyimpan IP master; Rust membacanya sebelum spawn.

use std::fs;
use std::path::PathBuf;

fn lan_role_file_path() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var_os("APPDATA")?;
        Some(PathBuf::from(appdata).join("LUNAKERAS ERP").join("lan-role.txt"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let home = std::env::var_os("HOME")?;
        Some(
            PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("LUNAKERAS ERP")
                .join("lan-role.txt"),
        )
    }
}

/// Baca peran tersimpan: "master" | "slave". Default master.
pub fn read_lan_role() -> String {
    if let Some(path) = lan_role_file_path() {
        if let Ok(raw) = fs::read_to_string(&path) {
            let trimmed = raw.trim().to_lowercase();
            if trimmed == "slave" || trimmed == "master" {
                return trimmed;
            }
            // File lama: host non-kosong = slave
            if !trimmed.is_empty() {
                return "slave".into();
            }
        }
    }
    "master".into()
}

/// True bila perangkat ini slave — jangan spawn Nest sidecar.
pub fn is_slave_device() -> bool {
    if std::env::var("KIT_MODE").ok().as_deref() == Some("slave") {
        return true;
    }
    if std::env::var("KIT_MODE").ok().as_deref() == Some("master") {
        return false;
    }
    read_lan_role() == "slave"
}

#[tauri::command]
pub fn get_lan_device_role() -> Result<String, String> {
    Ok(read_lan_role())
}

#[tauri::command]
pub fn set_lan_device_role(role: String) -> Result<(), String> {
    let normalized = role.trim().to_lowercase();
    if normalized != "master" && normalized != "slave" {
        return Err("role harus master atau slave".into());
    }
    let path = lan_role_file_path().ok_or_else(|| "path data aplikasi tidak tersedia".to_string())?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, &normalized).map_err(|e| e.to_string())?;
    Ok(())
}
