//! #83: penyimpanan rahasia tunnel (token klien + token global frp) di disk.
//! Windows: DPAPI (CurrentUser) — blob hanya bisa dibuka oleh akun Windows yang sama di PC yang sama.
//! Non-Windows (dev/CI macOS/Linux saja, bukan target rilis): TANPA enkripsi, diberi awalan `dev1:`
//! dan ditolak dibuka di Windows; berkas state tetap 0600.
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;

/// Entropi tambahan khusus aplikasi (bukan rahasia): mencegah aplikasi lain di akun yang sama
/// membuka blob begitu saja lewat CryptUnprotectData tanpa entropi.
#[cfg(windows)]
const ENTROPY: &[u8] = b"LUNAKERAS-ERP/tunnel/v1";

#[cfg(windows)]
pub(crate) fn seal(plain: &str) -> Result<String, String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData};
    let data = plain.as_bytes();
    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let entropy = CRYPT_INTEGER_BLOB { cbData: ENTROPY.len() as u32, pbData: ENTROPY.as_ptr() as *mut u8 };
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    // SAFETY: pointer ke buffer lokal yang hidup selama pemanggilan; `out` dibebaskan dengan LocalFree.
    let ok = unsafe { CryptProtectData(&input, null(), &entropy, null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) };
    if ok == 0 || out.pbData.is_null() {
        return Err("Gagal mengenkripsi rahasia (DPAPI)".into());
    }
    // SAFETY: DPAPI mengalokasikan `cbData` byte di `pbData`.
    let blob = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec() };
    unsafe { LocalFree(out.pbData as _) };
    Ok(format!("dpapi1:{}", B64.encode(blob)))
}

#[cfg(windows)]
pub(crate) fn open(sealed: &str) -> Result<String, String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptUnprotectData};
    let b64 = sealed.strip_prefix("dpapi1:").ok_or("Format rahasia tidak dikenal")?;
    let blob = B64.decode(b64).map_err(|_| "Rahasia rusak".to_string())?;
    let input = CRYPT_INTEGER_BLOB { cbData: blob.len() as u32, pbData: blob.as_ptr() as *mut u8 };
    let entropy = CRYPT_INTEGER_BLOB { cbData: ENTROPY.len() as u32, pbData: ENTROPY.as_ptr() as *mut u8 };
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    // SAFETY: lihat `seal`.
    let ok = unsafe { CryptUnprotectData(&input, null_mut(), &entropy, null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) };
    if ok == 0 || out.pbData.is_null() {
        return Err("Rahasia tidak bisa dibuka (akun Windows/PC berbeda?) — aktivasi ulang".into());
    }
    let bytes = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec() };
    unsafe { LocalFree(out.pbData as _) };
    String::from_utf8(bytes).map_err(|_| "Rahasia rusak".to_string())
}

#[cfg(not(windows))]
pub(crate) fn seal(plain: &str) -> Result<String, String> {
    Ok(format!("dev1:{}", B64.encode(plain.as_bytes())))
}

#[cfg(not(windows))]
pub(crate) fn open(sealed: &str) -> Result<String, String> {
    let b64 = sealed.strip_prefix("dev1:").ok_or("Format rahasia tidak dikenal")?;
    let bytes = B64.decode(b64).map_err(|_| "Rahasia rusak".to_string())?;
    String::from_utf8(bytes).map_err(|_| "Rahasia rusak".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seal_roundtrip_hides_plaintext() {
        let sealed = seal("token-rahasia-123").unwrap();
        assert!(!sealed.contains("token-rahasia-123"));
        assert_eq!(open(&sealed).unwrap(), "token-rahasia-123");
        let again = seal("token-rahasia-123").unwrap();
        // DPAPI menambah salt acak → blob berbeda; dev1 deterministik. Keduanya valid.
        assert_eq!(open(&again).unwrap(), "token-rahasia-123");
    }

    #[test]
    fn open_rejects_foreign_formats_and_garbage() {
        assert!(open("plain:abc").is_err());
        assert!(open("dev1:!!!").is_err() || cfg!(windows));
        assert!(open("dpapi1:AAAA").is_err());
    }
}
