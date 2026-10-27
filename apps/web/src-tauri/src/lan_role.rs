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

/// Peran yang tersimpan di disk, `None` bila wizard belum pernah memilih.
pub fn stored_lan_role() -> Option<String> {
    let path = lan_role_file_path()?;
    let raw = fs::read_to_string(&path).ok()?;
    let trimmed = raw.trim().to_lowercase();
    if trimmed == "slave" || trimmed == "master" {
        return Some(trimmed);
    }
    // File lama: host non-kosong = slave
    if !trimmed.is_empty() {
        return Some("slave".into());
    }
    None
}

/// Baca peran tersimpan: "master" | "slave" | "unset" (belum dipilih di wizard).
pub fn read_lan_role() -> String {
    stored_lan_role().unwrap_or_else(|| "unset".into())
}

/// Keputusan spawn sidecar saat boot (B09):
/// - KIT_MODE=master/slave menang;
/// - peran tersimpan master → jalan; slave → tidak;
/// - belum dipilih → TIDAK jalan (tidak listen di LAN sebelum wizard), kecuali
///   instalasi lama yang sudah punya database master (upgrade tanpa file peran).
pub fn should_start_sidecar(existing_master_db: bool) -> bool {
    match std::env::var("KIT_MODE").ok().as_deref() {
        Some("slave") => return false,
        Some("master") => return true,
        _ => {}
    }
    match stored_lan_role().as_deref() {
        Some("master") => true,
        Some(_) => false,
        None => existing_master_db,
    }
}

#[tauri::command]
pub fn get_lan_device_role() -> Result<String, String> {
    Ok(read_lan_role())
}

/// Simpan peran lalu sesuaikan sidecar: master → jalankan (bila belum), slave → hentikan.
#[tauri::command]
pub fn set_lan_device_role(app: tauri::AppHandle, role: String) -> Result<(), String> {
    let normalized = role.trim().to_lowercase();
    if normalized != "master" && normalized != "slave" {
        return Err("role harus master atau slave".into());
    }
    let path = lan_role_file_path().ok_or_else(|| "path data aplikasi tidak tersedia".to_string())?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, &normalized).map_err(|e| e.to_string())?;
    if normalized == "master" {
        crate::ensure_sidecar_running(&app);
    } else {
        crate::stop_sidecar(&app);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unset_role_without_db_does_not_start_sidecar() {
        // SAFETY: tes tunggal mengatur env proses sendiri.
        unsafe {
            std::env::remove_var("KIT_MODE");
            std::env::set_var("HOME", std::env::temp_dir().join("kit-lan-role-test-none"));
            std::env::set_var("APPDATA", std::env::temp_dir().join("kit-lan-role-test-none"));
        }
        assert_eq!(stored_lan_role(), None);
        assert!(!should_start_sidecar(false));
        assert!(should_start_sidecar(true));
        unsafe { std::env::set_var("KIT_MODE", "slave") };
        assert!(!should_start_sidecar(true));
        unsafe { std::env::set_var("KIT_MODE", "master") };
        assert!(should_start_sidecar(false));
        unsafe { std::env::remove_var("KIT_MODE") };
    }
}
