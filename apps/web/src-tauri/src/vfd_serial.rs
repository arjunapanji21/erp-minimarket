//! Layar VFD pelanggan lewat port serial (COM) langsung — transport alternatif
//! selain `print_raw`.
//!
//! Tanpa crate tambahan: mode port diatur dengan perintah sistem (argumen
//! terpisah, tanpa shell), lalu byte ditulis ke path perangkat lewat `std::fs`.
//! - Windows: `mode COMn BAUD=.. PARITY=n DATA=8 STOP=1`, tulis ke `\\.\COMn`.
//! - macOS: `stty -f <dev> <baud> cs8 -parenb -cstopb ...`.
//! - Linux: `stty -F <dev> <baud> cs8 -parenb -cstopb ...`.
//! Format tetap 8 data bit, parity none, 1 stop bit (8N1).

use std::io::Write;
use std::process::{Command, Stdio};

/// Batas ukuran data sekali kirim (layar 2x20 hanya butuh puluhan byte).
const MAX_DATA_BYTES: usize = 4096;

const ALLOWED_BAUDS: [u32; 8] = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Os {
    Windows,
    MacOs,
    Linux,
}

fn current_os() -> Os {
    if cfg!(windows) {
        Os::Windows
    } else if cfg!(target_os = "macos") {
        Os::MacOs
    } else {
        Os::Linux
    }
}

fn all_digits(s: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit())
}

/// Validasi ketat nama port per OS. Mengembalikan nama port ternormalisasi
/// (Windows: `COM` huruf besar).
fn validate_port_for(os: Os, port: &str) -> Result<String, String> {
    let bad = || {
        Err(format!(
            "Nama port tidak valid: \"{}\" (contoh: COM3, /dev/cu.usbserial-XXXX, /dev/ttyUSB0)",
            port.chars().take(64).collect::<String>()
        ))
    };
    match os {
        Os::Windows => {
            let upper = port.to_ascii_uppercase();
            match upper.strip_prefix("COM") {
                Some(num) if all_digits(num, 1, 3) && num.parse::<u16>().is_ok_and(|n| n >= 1) => {
                    Ok(upper)
                }
                _ => bad(),
            }
        }
        Os::MacOs => {
            let suffix = port
                .strip_prefix("/dev/cu.")
                .or_else(|| port.strip_prefix("/dev/tty."));
            match suffix {
                Some(s)
                    if !s.is_empty()
                        && s.len() <= 64
                        && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_' || b == b'-') =>
                {
                    Ok(port.to_string())
                }
                _ => bad(),
            }
        }
        Os::Linux => {
            let suffix = port
                .strip_prefix("/dev/ttyUSB")
                .or_else(|| port.strip_prefix("/dev/ttyACM"));
            match suffix {
                Some(num) if all_digits(num, 1, 3) => Ok(port.to_string()),
                _ => bad(),
            }
        }
    }
}

fn validate_baud(baud: u32) -> Result<u32, String> {
    if ALLOWED_BAUDS.contains(&baud) {
        Ok(baud)
    } else {
        Err(format!(
            "Baud rate {baud} tidak didukung (pilih: 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200)"
        ))
    }
}

/// Argumen `mode` Windows (8N1), sebagai argumen terpisah.
fn windows_mode_args(port: &str, baud: u32) -> Vec<String> {
    vec![
        port.to_string(),
        format!("BAUD={baud}"),
        "PARITY=n".to_string(),
        "DATA=8".to_string(),
        "STOP=1".to_string(),
    ]
}

/// Argumen `stty` untuk macOS (`-f`) / Linux (`-F`): 8N1, tanpa flow control & echo.
fn stty_args(os: Os, port: &str, baud: u32) -> Vec<String> {
    let flag = if os == Os::MacOs { "-f" } else { "-F" };
    [
        flag,
        port,
        &baud.to_string(),
        "cs8",
        "-parenb",
        "-cstopb",
        "-crtscts",
        "raw",
        "-echo",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

/// Path perangkat untuk dibuka. Windows memakai prefiks `\\.\` agar COM10+ juga bisa.
fn device_path(os: Os, port: &str) -> String {
    if os == Os::Windows {
        format!(r"\\.\{port}")
    } else {
        port.to_string()
    }
}

fn run_config(program: &str, args: &[String]) -> Result<(), String> {
    let mut cmd = Command::new(program);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = cmd
        .output()
        .map_err(|e| format!("Gagal menjalankan {program}: {e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        let detail = String::from_utf8_lossy(&out.stderr);
        let detail = detail.trim();
        Err(if detail.is_empty() {
            format!("Port serial tidak bisa diatur (perintah {program} gagal)")
        } else {
            format!("Port serial tidak bisa diatur: {detail}")
        })
    }
}

fn write_device(path: &str, port: &str, data: &[u8]) -> Result<(), String> {
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .open(path)
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => {
                format!("Port {port} tidak ditemukan. Cek kabel USB dan nama port.")
            }
            std::io::ErrorKind::PermissionDenied => {
                format!("Akses ke port {port} ditolak (dipakai aplikasi lain atau tanpa izin).")
            }
            _ => format!("Gagal membuka port {port}: {e}"),
        })?;
    file.write_all(data)
        .and_then(|_| file.flush())
        .map_err(|e| format!("Gagal menulis ke port {port}: {e}"))
}

/// Kirim byte ke VFD lewat port serial. Mengembalikan jumlah byte terkirim.
#[tauri::command(async)]
pub fn vfd_write_serial(port: String, baud: u32, data_base64: String) -> Result<usize, String> {
    let os = current_os();
    let port = validate_port_for(os, &port)?;
    let baud = validate_baud(baud)?;
    let data = crate::print::base64_decode(&data_base64)?;
    if data.is_empty() {
        return Err("Data layar kosong".into());
    }
    if data.len() > MAX_DATA_BYTES {
        return Err(format!("Data layar terlalu besar (maks {MAX_DATA_BYTES} byte)"));
    }
    match os {
        Os::Windows => run_config("mode", &windows_mode_args(&port, baud))?,
        Os::MacOs | Os::Linux => run_config("stty", &stty_args(os, &port, baud))?,
    }
    write_device(&device_path(os, &port), &port, &data)?;
    Ok(data.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_valid_ports() {
        assert_eq!(validate_port_for(Os::Windows, "COM3").unwrap(), "COM3");
        assert_eq!(validate_port_for(Os::Windows, "com12").unwrap(), "COM12");
        assert!(validate_port_for(Os::MacOs, "/dev/cu.usbserial-1420").is_ok());
        assert!(validate_port_for(Os::MacOs, "/dev/tty.usbmodem123").is_ok());
        assert!(validate_port_for(Os::Linux, "/dev/ttyUSB0").is_ok());
        assert!(validate_port_for(Os::Linux, "/dev/ttyACM12").is_ok());
    }

    #[test]
    fn rejects_invalid_ports() {
        for p in ["", "COM", "COM0", "COM1234", "COM3 /c", "COM3;calc", r"\\.\COM3", "LPT1", "NUL", "/dev/ttyUSB0"] {
            assert!(validate_port_for(Os::Windows, p).is_err(), "windows: {p}");
        }
        for p in ["", "/dev/cu.", "/dev/cu.a/../b", "/dev/cu.x y", "/dev/disk0", "/dev/ttyUSB0", "COM3", "/etc/passwd", "-f"] {
            assert!(validate_port_for(Os::MacOs, p).is_err(), "macos: {p}");
        }
        for p in ["", "/dev/ttyUSB", "/dev/ttyUSB0x", "/dev/ttyUSB0/../sda", "/dev/sda", "/dev/ttyS0", "/dev/cu.usbserial", "--help"] {
            assert!(validate_port_for(Os::Linux, p).is_err(), "linux: {p}");
        }
    }

    #[test]
    fn validates_baud_list() {
        for b in ALLOWED_BAUDS {
            assert_eq!(validate_baud(b).unwrap(), b);
        }
        for b in [0, 300, 9601, 230400, u32::MAX] {
            assert!(validate_baud(b).is_err(), "baud {b}");
        }
    }

    #[test]
    fn builds_windows_mode_args_as_separate_arguments() {
        assert_eq!(
            windows_mode_args("COM3", 9600),
            vec!["COM3", "BAUD=9600", "PARITY=n", "DATA=8", "STOP=1"]
        );
        assert_eq!(device_path(Os::Windows, "COM12"), r"\\.\COM12");
    }

    #[test]
    fn builds_stty_args_per_os() {
        let mac = stty_args(Os::MacOs, "/dev/cu.usbserial-1", 19200);
        assert_eq!(&mac[..3], ["-f", "/dev/cu.usbserial-1", "19200"]);
        let linux = stty_args(Os::Linux, "/dev/ttyUSB0", 9600);
        assert_eq!(&linux[..3], ["-F", "/dev/ttyUSB0", "9600"]);
        for args in [&mac, &linux] {
            assert!(args.contains(&"cs8".to_string()));
            assert!(args.contains(&"-parenb".to_string()));
            assert!(args.contains(&"-cstopb".to_string()));
        }
        assert_eq!(device_path(Os::Linux, "/dev/ttyUSB0"), "/dev/ttyUSB0");
    }

    #[test]
    fn command_rejects_bad_input_before_touching_port() {
        let ok_b64 = "SGk="; // "Hi"
        assert!(vfd_write_serial("/etc/passwd".into(), 9600, ok_b64.into()).is_err());
        assert!(vfd_write_serial("COM3".into(), 1234, ok_b64.into()).is_err());
        let big = "A".repeat(8192);
        let p = if cfg!(windows) { "COM3" } else if cfg!(target_os = "macos") { "/dev/cu.x" } else { "/dev/ttyUSB0" };
        let err = vfd_write_serial(p.into(), 9600, big).unwrap_err();
        assert!(err.contains("terlalu besar"), "{err}");
        assert!(vfd_write_serial(p.into(), 9600, String::new()).is_err());
    }
}
