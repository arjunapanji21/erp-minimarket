//! Cetak dokumen HTML dengan **dialog print native** (bukan pratinjau browser).
//!
//! - macOS: `WebviewWindow::print()` → NSPrintPanel (AppKit)
//! - Windows: WebView2 `ShowPrintUI(SYSTEM)` → dialog cetak OS
//! - Linux: `window.print()` di WebKitGTK (dialog sistem GTK)
//!
//! **Windows freeze notes:**
//! - `WebviewWindowBuilder::build` dari *sync* command → deadlock (dok Tauri/WebView2).
//!   Command ini **async**.
//! - `ShowPrintUI` pada jendela `.visible(false)` sering tidak menampilkan dialog /
//!   mengunci UI — jendela cetak harus **visible + focused** sebelum print.
//!
//! UI membangun HTML mandiri (CSS di-inline) lalu memanggil command `print_html`.
//! Struk thermal/dot-matrix tetap lewat `print_raw` (senyap).

use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HtmlPrintResult {
    pub mode: String,
}

fn print_temp_dir() -> PathBuf {
    std::env::temp_dir().join("lunakeras-erp-html-print")
}

fn next_print_id() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// Label jendela cetak aktif — ditutup saat cetak berikutnya / setelah timeout.
fn active_print_label() -> &'static Mutex<Option<String>> {
    static LABEL: OnceLock<Mutex<Option<String>>> = OnceLock::new();
    LABEL.get_or_init(|| Mutex::new(None))
}

fn close_previous_print_window(app: &AppHandle) {
    let prev = active_print_label()
        .lock()
        .ok()
        .and_then(|mut g| g.take());
    if let Some(label) = prev {
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.close();
        }
    }
}

fn schedule_cleanup(app: AppHandle, label: String, html_path: PathBuf) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(120));
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.close();
        }
        let _ = std::fs::remove_file(&html_path);
        if let Ok(mut g) = active_print_label().lock() {
            if g.as_deref() == Some(label.as_str()) {
                *g = None;
            }
        }
    });
}

fn prepare_print_window(window: &WebviewWindow) {
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
}

fn trigger_native_print(window: &WebviewWindow) -> Result<(), String> {
    prepare_print_window(window);

    #[cfg(target_os = "macos")]
    {
        window
            .print()
            .map_err(|e| format!("Gagal membuka dialog cetak macOS: {e}"))
    }

    #[cfg(target_os = "windows")]
    {
        use std::sync::mpsc;
        use std::sync::mpsc::RecvTimeoutError;

        // ShowPrintUI sering modal di UI thread. Jangan blok spawn thread tanpa batas
        // menunggu dialog ditutup — timeout berarti dialog sudah tampil / sedang dibuka.
        let (tx, rx) = mpsc::channel::<Result<(), String>>();
        window
            .with_webview(move |platform| {
                let result = (|| -> Result<(), String> {
                    unsafe {
                        use webview2_com::Microsoft::Web::WebView2::Win32::{
                            ICoreWebView2_16, COREWEBVIEW2_PRINT_DIALOG_KIND_SYSTEM,
                        };
                        use windows::core::Interface;

                        let core = platform
                            .controller()
                            .CoreWebView2()
                            .map_err(|e| format!("WebView2 tidak siap: {e}"))?;
                        let core16 = core
                            .cast::<ICoreWebView2_16>()
                            .map_err(|e| format!("API cetak WebView2 tidak tersedia: {e}"))?;
                        core16
                            .ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_SYSTEM)
                            .map_err(|e| format!("Gagal membuka dialog cetak Windows: {e}"))?;
                    }
                    Ok(())
                })();
                let _ = tx.send(result);
            })
            .map_err(|e| format!("Gagal akses WebView2: {e}"))?;

        match rx.recv_timeout(Duration::from_secs(3)) {
            Ok(Ok(())) => Ok(()),
            Ok(Err(e)) => {
                // Fallback: window.print() di WebView2 juga membuka dialog cetak.
                log::warn!("html_print ShowPrintUI gagal, fallback window.print(): {e}");
                window
                    .eval("try { window.focus(); window.print(); } catch (e) {}")
                    .map_err(|err| format!("{e}; fallback print juga gagal: {err}"))
            }
            Err(RecvTimeoutError::Timeout) => {
                // Dialog kemungkinan masih terbuka (ShowPrintUI blocking) — anggap OK.
                Ok(())
            }
            Err(RecvTimeoutError::Disconnected) => {
                log::warn!("html_print channel putus, fallback window.print()");
                window
                    .eval("try { window.focus(); window.print(); } catch (e) {}")
                    .map_err(|e| format!("Gagal fallback cetak Windows: {e}"))
            }
        }
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        // WebKitGTK: window.print() → dialog sistem (GTK).
        window
            .eval("try { window.focus(); window.print(); } catch (e) {}")
            .map_err(|e| format!("Gagal membuka dialog cetak Linux: {e}"))
    }

    #[cfg(not(any(
        target_os = "macos",
        target_os = "windows",
        all(unix, not(target_os = "macos"))
    )))]
    {
        let _ = window;
        Err("Cetak HTML native tidak didukung di platform ini".into())
    }
}

fn open_print_window(app: &AppHandle, html: String, title: String) -> Result<HtmlPrintResult, String> {
    close_previous_print_window(app);

    let dir = print_temp_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("Gagal membuat folder cetak: {e}"))?;

    let id = next_print_id();
    let html_path = dir.join(format!("print-{id}.html"));
    std::fs::write(&html_path, html.as_bytes())
        .map_err(|e| format!("Gagal menulis dokumen cetak: {e}"))?;

    let file_url = url::Url::from_file_path(&html_path)
        .map_err(|_| "Path file cetak tidak valid".to_string())?;

    let label = format!("html-print-{id}");
    let printed_flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let printed_flag_handler = printed_flag.clone();

    // WAJIB visible di Windows: ShowPrintUI pada jendela tersembunyi sering
    // tidak menampilkan dialog dan membuat app tampak freeze.
    WebviewWindowBuilder::new(app, &label, WebviewUrl::External(file_url))
        .title(title)
        .inner_size(960.0, 720.0)
        .resizable(true)
        .visible(true)
        .focused(true)
        .skip_taskbar(false)
        .on_page_load(move |window, payload| {
            if payload.event() != tauri::webview::PageLoadEvent::Finished {
                return;
            }
            if printed_flag_handler.swap(true, std::sync::atomic::Ordering::SeqCst) {
                return;
            }
            let win = window.clone();
            std::thread::spawn(move || {
                // Tunggu stylesheet/gambar (barcode SVG, logo) settle.
                std::thread::sleep(Duration::from_millis(500));
                prepare_print_window(&win);
                if let Err(err) = trigger_native_print(&win) {
                    log::error!("html_print: {err}");
                }
            });
        })
        .build()
        .map_err(|e| format!("Gagal membuka jendela cetak: {e}"))?;

    if let Ok(mut g) = active_print_label().lock() {
        *g = Some(label.clone());
    }
    schedule_cleanup(app.clone(), label, html_path);

    #[cfg(target_os = "macos")]
    let mode = "macos-native";
    #[cfg(target_os = "windows")]
    let mode = "windows-system";
    #[cfg(all(unix, not(target_os = "macos")))]
    let mode = "linux-system";
    #[cfg(not(any(
        target_os = "macos",
        target_os = "windows",
        all(unix, not(target_os = "macos"))
    )))]
    let mode = "unsupported";

    Ok(HtmlPrintResult {
        mode: mode.to_string(),
    })
}

/// Tampilkan dialog print native untuk dokumen HTML lengkap (DOCTYPE + head + body).
///
/// **Async** — di Windows, membuat WebviewWindow dari sync command deadlocks
/// (lihat dok `WebviewWindowBuilder::new`).
#[tauri::command]
pub async fn print_html(
    app: AppHandle,
    html: String,
    title: Option<String>,
) -> Result<HtmlPrintResult, String> {
    if html.trim().is_empty() {
        return Err("Dokumen cetak kosong".into());
    }
    let title = title
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| "Cetak".into());

    // Build jendela di task async (bukan sync IPC handler).
    open_print_window(&app, html, title)
}
