//! Preferensi desktop: autorun saat login OS + tutup ke tray (API master tetap hidup).

use std::fs;
use std::path::PathBuf;
use serde::{Deserialize, Serialize};
use tauri::Manager;
use tauri_plugin_autostart::ManagerExt;

const PREFS_FILE: &str = "desktop-prefs.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopPrefs {
    /// Jalankan aplikasi saat pengguna login ke Windows/macOS.
    pub autorun: bool,
    /// Tutup jendela → sembunyikan ke tray (sidecar Nest tetap jalan).
    pub close_to_tray: bool,
}

impl Default for DesktopPrefs {
    fn default() -> Self {
        Self {
            autorun: true,
            close_to_tray: true,
        }
    }
}

fn prefs_path() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var_os("APPDATA")?;
        Some(
            PathBuf::from(appdata)
                .join("LUNAKERAS ERP")
                .join(PREFS_FILE),
        )
    }
    #[cfg(not(target_os = "windows"))]
    {
        let home = std::env::var_os("HOME")?;
        Some(
            PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("LUNAKERAS ERP")
                .join(PREFS_FILE),
        )
    }
}

pub fn load_prefs() -> DesktopPrefs {
    let Some(path) = prefs_path() else {
        return DesktopPrefs::default();
    };
    match fs::read_to_string(&path) {
        Ok(raw) => serde_json::from_str(&raw).unwrap_or_default(),
        Err(_) => DesktopPrefs::default(),
    }
}

pub fn save_prefs(prefs: &DesktopPrefs) -> Result<(), String> {
    let path = prefs_path().ok_or_else(|| "path data aplikasi tidak tersedia".to_string())?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(prefs).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
}

/// True bila proses diluncurkan dengan `--background` (biasanya dari autorun OS).
pub fn launched_in_background() -> bool {
    std::env::args().any(|a| a == "--background" || a == "-background")
}

pub fn apply_autostart(app: &tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let launcher = app.autolaunch();
    if enabled {
        launcher.enable().map_err(|e| e.to_string())?;
    } else {
        launcher.disable().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn get_desktop_prefs() -> Result<DesktopPrefs, String> {
    Ok(load_prefs())
}

#[tauri::command]
pub fn set_desktop_prefs(
    app: tauri::AppHandle,
    autorun: Option<bool>,
    close_to_tray: Option<bool>,
) -> Result<DesktopPrefs, String> {
    let mut prefs = load_prefs();
    if let Some(v) = autorun {
        prefs.autorun = v;
        apply_autostart(&app, v)?;
    }
    if let Some(v) = close_to_tray {
        prefs.close_to_tray = v;
    }
    save_prefs(&prefs)?;
    Ok(prefs)
}

/// Dipanggil wizard / first-run: set autorun (default true) + pastikan OS registry cocok.
#[tauri::command]
pub fn configure_autorun(app: tauri::AppHandle, enabled: bool) -> Result<DesktopPrefs, String> {
    let mut prefs = load_prefs();
    prefs.autorun = enabled;
    // Master & slave: close-to-tray default on agar layanan/background tetap hidup.
    if !prefs_path().map(|p| p.is_file()).unwrap_or(false) {
        prefs.close_to_tray = true;
    }
    apply_autostart(&app, enabled)?;
    save_prefs(&prefs)?;
    Ok(prefs)
}

/// Sinkronkan status autorun OS dengan preferensi tersimpan (dipanggil saat boot).
/// Jika file preferensi belum ada (belum wizard), jangan ubah registry OS.
pub fn sync_autostart_on_boot(app: &tauri::AppHandle) {
    let configured = prefs_path().map(|p| p.is_file()).unwrap_or(false);
    if !configured {
        return;
    }
    let prefs = load_prefs();
    if let Err(err) = apply_autostart(app, prefs.autorun) {
        log::warn!("Gagal menyelaraskan autorun OS: {err}");
    }
}

/// Tampilkan jendela utama dari tray.
pub fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}
