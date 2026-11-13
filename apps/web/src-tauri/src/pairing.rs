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
        // Izin ketat (#20): hanya pemilik. Windows: folder %APPDATA% sudah per-pengguna.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
        }
        return code;
    }

    generate_code()
}

/// Kunci admin lama/turunan (kompatibilitas sidecar yatim versi sebelumnya): SHA-256("kit-admin:" + kode).
pub fn derived_admin_key(pairing_code: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(format!("kit-admin:{pairing_code}").as_bytes());
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

fn admin_file_path() -> Option<PathBuf> {
    pairing_file_path().map(|p| p.with_file_name("admin-key.txt"))
}

/// Kunci admin loopback (#17/#20): 256 bit acak per instalasi, TERPISAH dari kode pairing,
/// disimpan 0600 di folder data, dikirim ke sidecar lewat env `KIT_ADMIN_KEY`, dan TIDAK
/// pernah diekspos ke WebView lewat perintah Tauri. Override env `KIT_ADMIN_KEY` menang.
pub fn ensure_admin_key() -> String {
    if let Ok(from_env) = std::env::var("KIT_ADMIN_KEY") {
        let t = from_env.trim().to_string();
        if !t.is_empty() {
            return t;
        }
    }
    let generated = || -> String {
        let mut buf = [0u8; 32];
        if getrandom::getrandom(&mut buf).is_err() {
            log::warn!("CSPRNG OS gagal — kunci admin memakai turunan kode pairing");
            return derived_admin_key(&ensure_pairing_code());
        }
        buf.iter().map(|b| format!("{b:02x}")).collect()
    };
    let Some(path) = admin_file_path() else {
        return generated();
    };
    if let Ok(existing) = fs::read_to_string(&path) {
        let t = existing.trim().to_string();
        if t.len() >= 32 {
            return t;
        }
    }
    let key = generated();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Err(err) = fs::write(&path, &key) {
        log::warn!("Gagal menulis admin-key.txt: {err}");
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }
    key
}

/// Kandidat kunci untuk menghentikan sidecar yatim: kunci sekarang, lalu turunan & kode mentah (versi lama).
pub fn admin_key_candidates() -> Vec<String> {
    let code = ensure_pairing_code();
    vec![ensure_admin_key(), derived_admin_key(&code), code]
}

#[tauri::command]
pub fn get_pairing_code() -> Result<String, String> {
    Ok(ensure_pairing_code())
}

#[cfg(test)]
mod tests {
    use super::{derived_admin_key, generate_code};

    #[test]
    fn derived_admin_key_stable() {
        // sha256("kit-admin:12345678") — dihitung dengan `printf 'kit-admin:12345678' | shasum -a 256`
        assert!(derived_admin_key("12345678").starts_with("ecd602b3bb74d076"));
        assert_eq!(derived_admin_key("12345678").len(), 64);
    }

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
