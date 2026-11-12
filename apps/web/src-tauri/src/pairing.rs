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

/// Batas penolakan agar `% 100_000_000` seragam (42 × 10^8 ≤ u32::MAX).
const UNIFORM_LIMIT: u32 = 4_200_000_000;

fn random_u32() -> Option<u32> {
    let mut buf = [0u8; 4];
    getrandom::getrandom(&mut buf).ok()?;
    Some(u32::from_le_bytes(buf))
}

/// 8 digit numerik dari CSPRNG OS (B5, #77) — mudah diketik di slave.
/// Kode ini juga menjadi kunci `x-kit-admin`, jadi tidak boleh bisa ditebak dari jam.
fn generate_code() -> String {
    for _ in 0..64 {
        match random_u32() {
            Some(v) if v < UNIFORM_LIMIT => return format!("{:08}", v % 100_000_000),
            Some(_) => continue,
            None => break,
        }
    }
    // Sangat tidak mungkin: CSPRNG OS gagal. Jangan crash app toko; pakai kunci acak
    // RandomState std (juga di-seed OS) + jam, dan catat peringatan.
    log::warn!("CSPRNG OS gagal — kode pairing memakai cadangan RandomState");
    use std::hash::{BuildHasher, Hasher};
    let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
    hasher.write_u128(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0),
    );
    format!("{:08}", hasher.finish() % 100_000_000)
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

#[cfg(test)]
mod tests {
    use super::generate_code;

    #[test]
    fn pairing_code_is_eight_ascii_digits() {
        for _ in 0..200 {
            let code = generate_code();
            assert_eq!(code.len(), 8);
            assert!(code.bytes().all(|b| b.is_ascii_digit()), "{code}");
        }
    }

    #[test]
    fn pairing_codes_are_not_repeated() {
        let codes: std::collections::HashSet<String> = (0..50).map(|_| generate_code()).collect();
        assert!(codes.len() >= 49);
    }
}
