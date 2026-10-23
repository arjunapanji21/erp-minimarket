//! Machine Unique ID stabil per-OS — TANPA crate eksternal (std-only),
//! agar build offline tidak bergantung pada registry crates.io.
//!
//! Sumber per platform:
//! - Windows: `MachineGuid` dari registry (HKLM\SOFTWARE\Microsoft\Cryptography)
//! - macOS:   `IOPlatformUUID` via `ioreg`
//! - Linux:   `/etc/machine-id` (fallback `/var/lib/dbus/machine-id`)
//!
//! Nilai RAW ini tidak keluar dari proses selain ke frontend lokal; frontend
//! langsung meng-hash-nya (SHA-256, normalizeHwid) sebelum HWID ditampilkan/
//! dikirim ke vendor. Alternatif bila ingin crate: `machine-uid = "0.5"`
//! membungkus sumber yang sama — API command di bawah tidak perlu berubah.

#[cfg(target_os = "windows")]
fn raw_machine_id() -> Result<String, String> {
    use std::process::Command;
    let output = Command::new("reg")
        .args([
            "query",
            r"HKLM\SOFTWARE\Microsoft\Cryptography",
            "/v",
            "MachineGuid",
        ])
        .output()
        .map_err(|e| format!("gagal menjalankan reg query: {e}"))?;
    if !output.status.success() {
        return Err("reg query MachineGuid gagal".to_string());
    }
    let text = String::from_utf8_lossy(&output.stdout);
    // Baris: "    MachineGuid    REG_SZ    xxxxxxxx-xxxx-..."
    for line in text.lines() {
        if line.contains("MachineGuid") {
            if let Some(guid) = line.split_whitespace().last() {
                if !guid.is_empty() && guid != "MachineGuid" {
                    return Ok(guid.to_string());
                }
            }
        }
    }
    Err("MachineGuid tidak ditemukan di output registry".to_string())
}

#[cfg(target_os = "macos")]
fn raw_machine_id() -> Result<String, String> {
    use std::process::Command;
    let output = Command::new("ioreg")
        .args(["-rd1", "-c", "IOPlatformExpertDevice"])
        .output()
        .map_err(|e| format!("gagal menjalankan ioreg: {e}"))?;
    if !output.status.success() {
        return Err("ioreg gagal".to_string());
    }
    let text = String::from_utf8_lossy(&output.stdout);
    // Baris: "IOPlatformUUID" = "XXXXXXXX-...."
    for line in text.lines() {
        if line.contains("IOPlatformUUID") {
            if let Some(uuid) = line.split('=').nth(1) {
                let cleaned = uuid.trim().trim_matches('"').trim();
                if !cleaned.is_empty() {
                    return Ok(cleaned.to_string());
                }
            }
        }
    }
    Err("IOPlatformUUID tidak ditemukan di output ioreg".to_string())
}

#[cfg(target_os = "linux")]
fn raw_machine_id() -> Result<String, String> {
    for path in ["/etc/machine-id", "/var/lib/dbus/machine-id"] {
        if let Ok(contents) = std::fs::read_to_string(path) {
            let cleaned = contents.trim();
            if !cleaned.is_empty() {
                return Ok(cleaned.to_string());
            }
        }
    }
    Err("machine-id tidak ditemukan (/etc/machine-id kosong/hilang)".to_string())
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
fn raw_machine_id() -> Result<String, String> {
    Err("platform tidak didukung untuk get_machine_id".to_string())
}

/// Tauri command: kembalikan Machine Unique ID mentah (frontend meng-hash-nya).
/// Dipanggil dari TS via `invoke('get_machine_id')` — lihat
/// apps/web/src/lib/licensing/device.ts.
#[tauri::command]
pub fn get_machine_id() -> Result<String, String> {
    raw_machine_id().map(|id| id.trim().to_string())
}

/// Alias agar frontend lama/baru sama-sama bisa memanggil.
#[tauri::command]
pub fn get_hwid() -> Result<String, String> {
    get_machine_id()
}
