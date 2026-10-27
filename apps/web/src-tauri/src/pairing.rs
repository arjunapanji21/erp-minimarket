//! Kode pairing LAN master — disimpan di folder data aplikasi agar Nest sidecar
//! dan UI memakai nilai yang sama. Tidak pernah kosong saat REQUIRE_DEVICE_TOKEN.

use std::fs;
use std::path::PathBuf;

fn pairing_file_path() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var_os("APPDATA")?;
        Some(PathBuf::from(appdata).join("LUNAKERAS ERP").join("pairing-code.txt"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        // macOS/Linux: folder data aplikasi di samping db default bila APPDATA tidak ada
        let home = std::env::var_os("HOME")?;
        Some(
            PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("LUNAKERAS ERP")
                .join("pairing-code.txt"),
        )
    }
}

fn generate_code() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    // 8 digit numerik — mudah diketik di slave
    format!("{:08}", (nanos % 100_000_000) as u64)
}

/// Baca atau buat kode pairing; tulis ke disk. Override env `KIT_PAIRING_CODE` menang.
pub fn ensure_pairing_code() -> String {
    if let Ok(from_env) = std::env::var("KIT_PAIRING_CODE") {
        let trimmed = from_env.trim().to_string();
        if !trimmed.is_empty() {
            return trimmed;
        }
    }

    if let Some(path) = pairing_file_path() {
        if let Ok(existing) = fs::read_to_string(&path) {
            let trimmed = existing.trim().to_string();
            if !trimmed.is_empty() {
                return trimmed;
            }
        }
        let code = generate_code();
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Err(err) = fs::write(&path, &code) {
            log::warn!("Gagal menulis pairing-code.txt: {err}");
        }
        return code;
    }

    generate_code()
}

#[tauri::command]
pub fn get_pairing_code() -> Result<String, String> {
    Ok(ensure_pairing_code())
}
