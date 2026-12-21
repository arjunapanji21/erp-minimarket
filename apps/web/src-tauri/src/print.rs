//! Silent raw printing (kapabilitas platform — ADR-009).
//!
//! Satu jalur untuk semua OS: kirim byte mentah (ESC/POS thermal / ESC/P dot
//! matrix) ke antrean printer sistem TANPA dialog.
//! - Windows: Win32 spooler datatype RAW (terjemahan mekanisme donor
//!   erp-master `windows_raw_printer.dart`: OpenPrinterW → StartDocPrinterW
//!   (RAW) → WritePrinter → EndDoc/Close).
//! - macOS/Linux: CUPS `lp -d <nama> -o raw` dengan byte via stdin;
//!   daftar printer dari `lpstat`.
//!
//! UI tidak memanggil ini langsung — lewat PrintService TypeScript yang
//! membangun byte dari @starter/core.

use serde::Serialize;
use std::io::Write;
use std::process::{Command, Stdio};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterInfo {
    pub name: String,
    pub kind: String,
    pub is_default: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintResult {
    pub printer_name: String,
    pub bytes_written: usize,
}

/// Heuristik jenis printer dari nama antrean (pola donor printer discovery).
fn guess_kind(name: &str) -> &'static str {
    let n = name.to_lowercase();
    // ESC/P form-feed (LX/FX/LQ). Jangan masukkan tm-u di sini — TM-U220/U330
    // adalah impact receipt ESC/POS (jalur thermal), bukan ESC/P.
    const DOT: &[&str] = &["dot", "matrix", "epson lx", "epson fx", "epson lq", "lx-", "lx ", "fx-", "lq-"];
    const THERMAL: &[&str] = &[
        "thermal", "receipt", "xprinter", "pos-58", "pos-80", "pos58", "pos80", "cla", "rpp",
        "tm-t", "tm-m", "tm-u", "tm-u220", "tm-u330", "epson tm",
    ];
    if DOT.iter().any(|k| n.contains(k)) {
        "dot-matrix"
    } else if THERMAL.iter().any(|k| n.contains(k)) {
        "thermal"
    } else {
        "unknown"
    }
}

pub(crate) fn base64_decode(input: &str) -> Result<Vec<u8>, String> {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut rev = [255u8; 256];
    for (i, &c) in TABLE.iter().enumerate() {
        rev[c as usize] = i as u8;
    }
    let clean: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    let mut out = Vec::with_capacity(clean.len() * 3 / 4);
    for chunk in clean.chunks(4) {
        let mut vals = [0u8; 4];
        let mut pad = 0;
        for (i, &b) in chunk.iter().enumerate() {
            if b == b'=' {
                pad += 1;
            } else {
                vals[i] = rev[b as usize];
                if vals[i] == 255 {
                    return Err("Data cetak bukan base64 valid".into());
                }
            }
        }
        let n = ((vals[0] as u32) << 18) | ((vals[1] as u32) << 12) | ((vals[2] as u32) << 6) | vals[3] as u32;
        out.push((n >> 16) as u8);
        if pad < 2 {
            out.push((n >> 8) as u8);
        }
        if pad < 1 {
            out.push(n as u8);
        }
    }
    Ok(out)
}

#[tauri::command(async)]
pub fn list_printers() -> Result<Vec<PrinterInfo>, String> {
    #[cfg(windows)]
    {
        windows_list()
    }
    #[cfg(not(windows))]
    {
        cups_list()
    }
}

#[tauri::command(async)]
pub fn print_raw(printer_name: String, data_base64: String) -> Result<PrintResult, String> {
    let data = base64_decode(&data_base64)?;
    if data.is_empty() {
        return Err("Data cetak kosong".into());
    }
    #[cfg(windows)]
    {
        windows_print(&printer_name, &data).map(|_| PrintResult {
            printer_name,
            bytes_written: data.len(),
        })
    }
    #[cfg(not(windows))]
    {
        cups_print(&printer_name, &data).map(|_| PrintResult {
            printer_name,
            bytes_written: data.len(),
        })
    }
}

// ---------------------------------------------------------------------------
// macOS / Linux — CUPS
// ---------------------------------------------------------------------------

#[cfg(not(windows))]
fn cups_list() -> Result<Vec<PrinterInfo>, String> {
    let output = Command::new("lpstat")
        .arg("-p")
        .output()
        .map_err(|e| format!("CUPS (lpstat) tidak tersedia: {e}"))?;
    let text = String::from_utf8_lossy(&output.stdout);
    let default_name = Command::new("lpstat")
        .arg("-d")
        .output()
        .ok()
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .rsplit(':')
                .next()
                .unwrap_or("")
                .trim()
                .to_string()
        })
        .unwrap_or_default();

    let mut printers = Vec::new();
    for line in text.lines() {
        // Format: "printer NAME is idle.  enabled since ..."
        let mut parts = line.split_whitespace();
        if parts.next() == Some("printer") {
            if let Some(name) = parts.next() {
                printers.push(PrinterInfo {
                    kind: guess_kind(name).to_string(),
                    is_default: name == default_name,
                    name: name.to_string(),
                });
            }
        }
    }
    Ok(printers)
}

#[cfg(not(windows))]
fn cups_print(printer_name: &str, data: &[u8]) -> Result<(), String> {
    let mut child = Command::new("lp")
        .args(["-d", printer_name, "-o", "raw"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Gagal menjalankan lp: {e}"))?;
    {
        let stdin = child.stdin.as_mut().ok_or("Stdin lp tidak tersedia")?;
        stdin
            .write_all(data)
            .map_err(|e| format!("Gagal menulis data cetak: {e}"))?;
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!(
            "lp gagal: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ))
    }
}

// ---------------------------------------------------------------------------
// Windows — Win32 spooler RAW
// ---------------------------------------------------------------------------

#[cfg(windows)]
fn windows_list() -> Result<Vec<PrinterInfo>, String> {
    use windows_sys::Win32::Graphics::Printing::{
        EnumPrintersW, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_INFO_1W,
    };

    unsafe {
        let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        let mut needed: u32 = 0;
        let mut returned: u32 = 0;
        // Panggilan pertama: tanya ukuran buffer.
        EnumPrintersW(flags, std::ptr::null_mut(), 1, std::ptr::null_mut(), 0, &mut needed, &mut returned);
        if needed == 0 {
            return Ok(Vec::new());
        }
        let mut buffer = vec![0u8; needed as usize];
        let ok = EnumPrintersW(
            flags,
            std::ptr::null_mut(),
            1,
            buffer.as_mut_ptr(),
            needed,
            &mut needed,
            &mut returned,
        );
        if ok == 0 {
            return Err("EnumPrintersW gagal membaca daftar printer".into());
        }
        let infos = std::slice::from_raw_parts(
            buffer.as_ptr() as *const PRINTER_INFO_1W,
            returned as usize,
        );
        let mut printers = Vec::new();
        for info in infos {
            if info.pName.is_null() {
                continue;
            }
            let mut len = 0usize;
            while *info.pName.add(len) != 0 {
                len += 1;
            }
            let name = String::from_utf16_lossy(std::slice::from_raw_parts(info.pName, len));
            printers.push(PrinterInfo {
                kind: guess_kind(&name).to_string(),
                is_default: false,
                name,
            });
        }
        Ok(printers)
    }
}

#[cfg(windows)]
fn windows_print(printer_name: &str, data: &[u8]) -> Result<(), String> {
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::Graphics::Printing::{
        ClosePrinter, EndDocPrinter, EndPagePrinter, OpenPrinterW, StartDocPrinterW,
        StartPagePrinter, WritePrinter, DOC_INFO_1W,
    };

    unsafe {
        let name_w: Vec<u16> = printer_name.encode_utf16().chain(std::iter::once(0)).collect();
        let mut handle: HANDLE = std::ptr::null_mut();
        if OpenPrinterW(name_w.as_ptr(), &mut handle, std::ptr::null()) == 0 || handle.is_null() {
            return Err(format!("Printer tidak dapat dibuka: {printer_name}"));
        }

        let result = (|| -> Result<(), String> {
            let mut doc_name: Vec<u16> = "Kit Print Job".encode_utf16().chain(std::iter::once(0)).collect();
            let mut raw: Vec<u16> = "RAW".encode_utf16().chain(std::iter::once(0)).collect();
            let doc_info = DOC_INFO_1W {
                pDocName: doc_name.as_mut_ptr(),
                pOutputFile: std::ptr::null_mut(),
                pDatatype: raw.as_mut_ptr(),
            };
            let job = StartDocPrinterW(handle, 1, &doc_info as *const DOC_INFO_1W as *const _);
            if job == 0 {
                return Err("StartDocPrinterW gagal".into());
            }
            let mut written_total: u32 = 0;
            let page_ok = StartPagePrinter(handle);
            if page_ok != 0 {
                let mut written: u32 = 0;
                let write_ok = WritePrinter(
                    handle,
                    data.as_ptr() as *const _,
                    data.len() as u32,
                    &mut written,
                );
                written_total = written;
                EndPagePrinter(handle);
                if write_ok == 0 {
                    EndDocPrinter(handle);
                    return Err("WritePrinter gagal".into());
                }
            }
            EndDocPrinter(handle);
            if written_total as usize != data.len() {
                return Err(format!(
                    "Byte terkirim tidak lengkap: {written_total}/{}",
                    data.len()
                ));
            }
            Ok(())
        })();

        ClosePrinter(handle);
        result
    }
}
