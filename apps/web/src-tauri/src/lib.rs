mod cloud_replica;
mod db_backup;
mod desktop_prefs;
mod html_print;
mod http_client;
mod lan_firewall;
mod lan_role;
mod local_store;
mod machine_id;
mod offsite_config;
mod pairing;
mod print;
mod replica;
mod sidecar;
mod tunnel;
mod tunnel_secret;
mod vfd_serial;
mod watchdog;

use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, WindowEvent};
#[cfg(target_os = "macos")]
use tauri_plugin_autostart::MacosLauncher;

/// Proses sidecar Nest milik aplikasi ini + resource dir untuk spawn ulang
/// (dipakai restore DB: hentikan → salin → jalankan lagi, B32).
pub(crate) struct SidecarProcess {
    pub(crate) child: Mutex<Option<Child>>,
    pub(crate) resource_dir: Option<PathBuf>,
}

/// Satu pintu untuk spawn/stop. Watchdog, restart, dan restore tidak boleh
/// men-spawn dua node pada port yang sama.
static SIDECAR_GATE: Mutex<()> = Mutex::new(());

fn sidecar_gate() -> std::sync::MutexGuard<'static, ()> {
    SIDECAR_GATE.lock().unwrap_or_else(|err| err.into_inner())
}

/// Windows: jangan munculkan jendela konsol hitam untuk node.exe (B09).
#[cfg(windows)]
pub(crate) fn hide_console(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
pub(crate) fn hide_console(_cmd: &mut Command) {}

/// stdout/stderr sidecar → `<data>/logs/api-sidecar.log` (log produksi, B33).
fn sidecar_log_stdio() -> (Stdio, Stdio) {
    let opened = db_backup::data_dir().ok().and_then(|dir| {
        let logs = dir.join("logs");
        std::fs::create_dir_all(&logs).ok()?;
        let path = logs.join("api-sidecar.log");
        // Rotasi: >5 MB → .1 → .2 → .3 (R10: simpan 3 generasi untuk paket support).
        if std::fs::metadata(&path).map(|m| m.len() > 5 * 1024 * 1024).unwrap_or(false) {
            let _ = std::fs::remove_file(logs.join("api-sidecar.log.3"));
            let _ = std::fs::rename(logs.join("api-sidecar.log.2"), logs.join("api-sidecar.log.3"));
            let _ = std::fs::rename(logs.join("api-sidecar.log.1"), logs.join("api-sidecar.log.2"));
            let _ = std::fs::rename(&path, logs.join("api-sidecar.log.1"));
        }
        let file = std::fs::OpenOptions::new().create(true).append(true).open(&path).ok()?;
        let err = file.try_clone().ok()?;
        Some((Stdio::from(file), Stdio::from(err)))
    });
    opened.unwrap_or_else(|| (Stdio::null(), Stdio::null()))
}

/// Mode LAN (Fase D): jalankan backend kanonis (@starter/api) sebagai
/// sidecar Node bila perangkat ini master.
/// Satu build master+slave. Peran dari file `lan-role.txt` (ditulis wizard / saat
/// boot oleh UI): master → sidecar jalan; slave → tidak; belum dipilih → TIDAK
/// jalan (kecuali instalasi lama yang sudah punya DB master; UI lalu menyamakan
/// perannya saat boot, slave lama otomatis berhenti). Override: KIT_MODE=master|slave.
///
/// Produksi: set `KIT_API_ENTRY` ke `backends/api/dist/main.js`, atau bundel
/// file itu ke resource Tauri sebagai `api/main.js` (lihat DEPLOYMENT.md).
pub(crate) fn spawn_api_sidecar(resource_dir: Option<PathBuf>) -> Option<Child> {
    let _gate = sidecar_gate();
    spawn_api_sidecar_locked(resource_dir)
}

fn spawn_api_sidecar_locked(resource_dir: Option<PathBuf>) -> Option<Child> {
    // B09: slave tidak menjalankan Nest; PC baru menunggu wizard memilih peran
    // (tidak listen di LAN sebelum itu). Instalasi lama dengan DB master tetap jalan.
    let existing_db = db_backup::db_path().map(|p| p.is_file()).unwrap_or(false);
    if !lan_role::should_start_sidecar(existing_db) {
        log::info!(
            "Sidecar Nest tidak dijalankan (peran: {})",
            lan_role::read_lan_role()
        );
        return None;
    }
    let entry = match sidecar::resolve_api_entry(resource_dir.clone()) {
        Some(e) => e,
        None => {
            log::error!(
                "API sidecar: entry Nest tidak ditemukan. Set KIT_API_ENTRY atau bundel api/main.js"
            );
            return None;
        }
    };
    let node_bin = sidecar::resolve_node_bin(resource_dir.as_ref());
    // SQLite file: KIT_API_DB, else <data>/kit-master.db — %APPDATA%/LUNAKERAS ERP
    // (Windows) atau ~/.local/share/LUNAKERAS ERP.
    // Backup: folder instalasi app (`{exe}/backups`) agar Drive D ikut tersimpan.
    // Tidak pernah relatif ke cwd (dulu membuat kit-master.db di repo).
    let db_file = match db_backup::db_path() {
        Ok(path) => path.to_string_lossy().into_owned(),
        Err(error) => {
            log::error!("API sidecar: folder data tidak tersedia: {error}");
            return None;
        }
    };
    let backups_dir = match db_backup::backups_dir() {
        Ok(path) => path.to_string_lossy().into_owned(),
        Err(error) => {
            log::error!("API sidecar: folder backup tidak tersedia: {error}");
            return None;
        }
    };
    log::info!("Folder backup: {backups_dir}");
    // Pairing code wajib non-kosong saat REQUIRE_DEVICE_TOKEN (produksi LAN).
    let pairing_code = pairing::ensure_pairing_code();
    log::info!("LAN pairing code siap ({} digit)", pairing_code.len());
    log::info!("API sidecar node binary: {node_bin}");
    // E02: sidecar yatim dari sesi sebelumnya (crash/force-quit) masih memegang port.
    let port = sidecar::health_port();
    let admin_keys = pairing::admin_key_candidates();
    if !sidecar::reclaim_port(port, &admin_keys[0], &admin_keys[1..], std::time::Duration::from_secs(6)) {
        log::error!(
            "API sidecar: port {port} dipakai proses lain (bukan sidecar ERP ini) — tutup aplikasi itu atau set KIT_API_PORT"
        );
        return None;
    }
    let (stdout, stderr) = sidecar_log_stdio();
    let mut cmd = Command::new(&node_bin);
    hide_console(&mut cmd);
    let pg_from_env = std::env::var("KIT_PG_RESTORE")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty() && std::path::Path::new(value).is_file());
    if let Some(path) = pg_from_env {
        log::info!("pg_restore dari KIT_PG_RESTORE");
        cmd.env("KIT_PG_RESTORE", path);
    } else if let Some(path) = resource_dir.as_deref().and_then(sidecar::bundled_pg_restore_path) {
        log::info!("pg_restore bawaan tersedia");
        cmd.env("KIT_PG_RESTORE", path);
    } else {
        // iPOS5 (.i5bu): tanpa binary ini impor gagal ENOENT di PC toko.
        log::warn!(
            "API sidecar: pg_restore bawaan tidak ditemukan — impor .i5bu akan gagal di PC tanpa PostgreSQL (jalankan pnpm package:pg-restore sebelum build)"
        );
    }
    // #67: UI Vite di LAN — bundle `web/` di samping `api/`, atau monorepo apps/web/dist.
    if let Some(web_dist) = sidecar::resolve_web_dist(resource_dir.as_ref()) {
        log::info!("API sidecar UI dist: {web_dist}");
        cmd.env("KIT_WEB_DIST", &web_dist);
    } else {
        log::warn!(
            "API sidecar: dist UI tidak ditemukan — browser LAN tidak akan mendapat SPA (set KIT_WEB_DIST atau package resources/web)"
        );
    }
    // #83: akses online (reverse tunnel) → listener remote terpisah di Nest (KIT_REMOTE_INGRESS).
    if let Some(remote_port) = tunnel::sidecar_ingress_port() {
        log::info!("Akses online aktif — listener remote Nest di 127.0.0.1:{remote_port}");
        cmd.env("KIT_REMOTE_INGRESS", "1").env("KIT_REMOTE_PORT", remote_port.to_string());
    }
    // #113: backup offsite S3 (rahasia dibuka dari DPAPI, hanya ke env sidecar, tidak dicetak).
    for (key, value) in offsite_config::sidecar_env() {
        cmd.env(key, value);
    }
    // Cloud replica sender (pilot, off by default): flag + URL + token unsealed from DPAPI, env only, never logged;
    // when off every inherited KIT_REPLICA_* var is removed.
    cloud_replica::apply_env(&mut cmd, cloud_replica::sidecar_env_changes());
    // #116: promosi replika → sidecar memasang snapshot sebelum membuka DB (penanda gugur setelah sidecar mengonfirmasi).
    for (key, value) in replica::sidecar_env() {
        cmd.env(key, value);
    }
    let child = cmd
        .arg(&entry)
        .env("PORT", port.to_string())
        .env("DATABASE_KIND", "sqlite")
        .env("DATABASE_FILE", db_file)
        .env("KIT_BACKUPS_DIR", &backups_dir)
        .env("REQUIRE_DEVICE_TOKEN", "true")
        .env("PAIRING_CODE", pairing_code)
        .env("KIT_ADMIN_KEY", pairing::ensure_admin_key())
        // E02: stdin = pipe milik app; tertutup saat app mati apa pun sebabnya → API berhenti.
        .env("KIT_PARENT_STDIN", "1")
        .env("KIT_PARENT_PID", std::process::id().to_string())
        // R10: versi aplikasi → backup otomatis sebelum migrasi versi baru + paket support.
        .env("KIT_APP_VERSION", env!("CARGO_PKG_VERSION"))
        // P1 #13: penegakan lisensi di sidecar (public key aman di-bundle; mirror .env.production).
        .env(
            "KIT_LICENSE_PUBLIC_KEY_B64URL",
            std::env::var("KIT_LICENSE_PUBLIC_KEY_B64URL")
                .ok()
                .filter(|v| !v.trim().is_empty())
                .or_else(|| option_env!("KIT_LICENSE_PUBLIC_KEY_B64URL").map(|s| s.to_string()))
                .unwrap_or_else(|| "qfHW60als1yKvaMWs4a25PI5QvF_EoR10x8DCVyEbG0".to_string()),
        )
        .stdin(Stdio::piped())
        .stdout(stdout)
        .stderr(stderr)
        .spawn();
    match child {
        Ok(child) => {
            log::info!("API sidecar (master) started: {node_bin} {entry}");
            Some(child)
        }
        Err(error) => {
            log::error!("Failed to start API sidecar ({node_bin}): {error}");
            None
        }
    }
}

/// Jalankan sidecar bila belum berjalan (dipanggil saat wizard memilih Master).
pub(crate) fn ensure_sidecar_running(app: &tauri::AppHandle) {
    let _gate = sidecar_gate();
    ensure_sidecar_running_locked(app);
}

fn ensure_sidecar_running_locked(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<SidecarProcess>() {
        if let Ok(mut guard) = state.child.lock() {
            let alive = match guard.as_mut() {
                Some(child) => matches!(child.try_wait(), Ok(None)),
                None => false,
            };
            if alive {
                return;
            }
            // Port sudah dilayani (proses yang kita lacak sudah keluar, pemenang lomba masih hidup).
            if sidecar::get_sidecar_health().is_ok() {
                log::info!("Sidecar sudah menjawab /health — tidak men-spawn proses kedua");
                return;
            }
            *guard = spawn_api_sidecar_locked(state.resource_dir.clone());
        }
    }
}

/// Hentikan sidecar milik aplikasi ini (dipakai saat peran menjadi slave / restore DB).
pub(crate) fn stop_sidecar(app: &tauri::AppHandle) -> bool {
    let _gate = sidecar_gate();
    stop_sidecar_locked(app)
}

fn stop_sidecar_locked(app: &tauri::AppHandle) -> bool {
    let Some(state) = app.try_state::<SidecarProcess>() else {
        return false;
    };
    let Ok(mut guard) = state.child.lock() else {
        return false;
    };
    match guard.take() {
        Some(mut child) => {
            let _ = child.kill();
            let _ = child.wait();
            // Handle yang tersimpan bisa proses yang kalah lomba; pemenang masih memegang port.
            let port = sidecar::health_port();
            if sidecar::port_in_use(port) {
                let keys = pairing::admin_key_candidates();
                let _ = sidecar::reclaim_port(port, &keys[0], &keys[1..], std::time::Duration::from_secs(6));
            }
            true
        }
        // E02: tidak ada child milik sesi ini, tetapi sidecar yatim bisa masih
        // memegang port & file DB (restore / jadi slave) → minta berhenti.
        None => {
            let port = sidecar::health_port();
            sidecar::port_in_use(port)
                && {
                    let keys = pairing::admin_key_candidates();
                    sidecar::reclaim_port(port, &keys[0], &keys[1..], std::time::Duration::from_secs(6))
                }
        }
    }
}

/// R10: satu putaran watchdog — dipanggil berkala dari thread latar.
fn watchdog_tick(app: &tauri::AppHandle, wd: &mut watchdog::State) {
    let _gate = sidecar_gate();
    if watchdog::take_reset_request() {
        wd.reset();
    }
    let existing_db = db_backup::db_path().map(|p| p.is_file()).unwrap_or(false);
    let should_run = lan_role::should_start_sidecar(existing_db) && !watchdog::is_paused();
    let Some(state) = app.try_state::<SidecarProcess>() else {
        return;
    };
    let child_alive = match state.child.lock() {
        Ok(mut guard) => guard.as_mut().map(|c| matches!(c.try_wait(), Ok(None))),
        Err(_) => return,
    };
    let healthy = should_run && sidecar::get_sidecar_health().is_ok();
    match wd.decide(should_run, child_alive, healthy, std::time::Instant::now()) {
        watchdog::Action::Nothing => {}
        watchdog::Action::Respawn => {
            log::warn!("Watchdog: sidecar API tidak berjalan — dijalankan ulang otomatis");
            ensure_sidecar_running_locked(app);
        }
        watchdog::Action::RestartHung => {
            log::warn!("Watchdog: sidecar API tidak menjawab /health — dimatikan & dijalankan ulang");
            stop_sidecar_locked(app);
            ensure_sidecar_running_locked(app);
        }
        watchdog::Action::GiveUp => {
            log::error!(
                "Watchdog: sidecar API gagal hidup {} kali dalam 10 menit — berhenti mencoba. Buka Pengaturan → Cek & Perbaiki Sistem",
                watchdog::MAX_RESTARTS
            );
        }
    }
}

/// Restart terkontrol sidecar (watchdog dijeda): dipakai "Jalankan ulang layanan" dan perubahan akses online (#83).
pub(crate) fn restart_sidecar_controlled(app: &tauri::AppHandle) -> bool {
    let _gate = sidecar_gate();
    watchdog::set_paused(true);
    watchdog::request_reset();
    let stopped = stop_sidecar_locked(app);
    let port = sidecar::health_port();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(6);
    while sidecar::port_in_use(port) && std::time::Instant::now() < deadline {
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    ensure_sidecar_running_locked(app);
    watchdog::set_paused(false);
    stopped
}

/// Resource dir yang dipakai sidecar (tempat `frp/frpc.exe` juga berada).
pub(crate) fn sidecar_resource_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.try_state::<SidecarProcess>().and_then(|s| s.resource_dir.clone())
}

/// R10: "Jalankan ulang layanan" dari Cek & Perbaiki Sistem (hanya proses milik aplikasi ini).
#[tauri::command(async)]
fn restart_sidecar(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let stopped = restart_sidecar_controlled(&app);
    let until = std::time::Instant::now() + std::time::Duration::from_secs(20);
    while std::time::Instant::now() < until {
        if sidecar::get_sidecar_health().is_ok() {
            return Ok(serde_json::json!({ "restarted": true, "stopped": stopped, "healthy": true }));
        }
        std::thread::sleep(std::time::Duration::from_millis(300));
    }
    let port = sidecar::health_port();
    Err(if sidecar::port_in_use(port) {
        format!("Layanan belum menjawab; port {port} dipakai proses lain. Tutup aplikasi lain yang memakai port itu lalu coba lagi.")
    } else {
        "Layanan tidak mau hidup. Ekspor paket support dan kirim ke teknisi.".to_string()
    })
}

/// Nama file aman untuk disimpan (tanpa folder / karakter terlarang Windows).
/// Ekstensi diizinkan mencakup unduhan bisnis (CSV master item, paket support, dll).
pub(crate) fn safe_download_name(name: &str) -> Option<String> {
    let cleaned: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        .collect();
    let trimmed = cleaned.trim_start_matches('.').to_string();
    if trimmed.is_empty() || trimmed.len() > 120 {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    const ALLOWED: &[&str] = &[".zip", ".json", ".txt", ".csv", ".pdf", ".xlsx", ".tsv"];
    if ALLOWED.iter().any(|ext| lower.ends_with(ext)) {
        Some(trimmed)
    } else {
        None
    }
}

/// R10: simpan paket support ke folder Downloads pengguna (WebView tidak selalu bisa mengunduh blob).
#[tauri::command]
fn save_download(file_name: String, bytes: Vec<u8>) -> Result<String, String> {
    let name = safe_download_name(&file_name).ok_or_else(|| "Nama file tidak valid".to_string())?;
    let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).ok();
    let downloads = home.map(|h| PathBuf::from(h).join("Downloads")).filter(|p| p.is_dir());
    let dir = match downloads {
        Some(d) => d,
        None => db_backup::data_dir()?.join("support"),
    };
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(name);
    std::fs::write(&path, bytes).map_err(|e| format!("Gagal menyimpan file: {e}"))?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
fn autostart_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    let builder = tauri_plugin_autostart::Builder::new()
        // Autorun OS → buka ke tray agar API master hidup tanpa jendela di depan.
        .args(["--background"]);
    #[cfg(target_os = "macos")]
    let builder = builder.macos_launcher(MacosLauncher::LaunchAgent);
    builder.build()
}

pub fn run() {
    let app = tauri::Builder::default()
        .manage(local_store::LocalStore::new())
        .invoke_handler(tauri::generate_handler![
            machine_id::get_machine_id,
            machine_id::get_hwid,
            pairing::get_pairing_code,
            lan_role::get_lan_device_role,
            lan_role::set_lan_device_role,
            desktop_prefs::get_desktop_prefs,
            desktop_prefs::set_desktop_prefs,
            desktop_prefs::configure_autorun,
            sidecar::get_sidecar_health,
            lan_firewall::lan_firewall_status,
            lan_firewall::lan_firewall_fix,
            restart_sidecar,
            offsite_config::get_offsite_config,
            offsite_config::set_offsite_config,
            replica::replica_sync,
            replica::get_replica_status,
            replica::replica_promote,
            cloud_replica::get_cloud_replica_config,
            cloud_replica::set_cloud_replica_config,
            tunnel::get_tunnel_status,
            tunnel::tunnel_activate,
            tunnel::tunnel_set_enabled,
            tunnel::tunnel_deactivate,
            tunnel::tunnel_test,
            save_download,
            http_client::http_post_text,
            db_backup::backup_master_db,
            db_backup::list_master_backups,
            db_backup::get_backups_dir,
            db_backup::stage_imported_backup_via_dialog,
            print::list_printers,
            print::print_raw,
            vfd_serial::vfd_write_serial,
            html_print::print_html,
            local_store::local_store_load_all,
            local_store::local_store_load_boot,
            local_store::local_store_load_prefix,
            local_store::local_store_write_batch,
            local_store::local_store_status,
            local_store::local_store_mark_migrated
        ])
        .plugin(tauri_plugin_dialog::init())
        .plugin(autostart_plugin())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Satu proses saja: shortcut kedua menampilkan jendela yang sudah di tray,
        // bukan membuat tray/sidecar baru.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            desktop_prefs::show_main_window(app);
        }))
        .setup(|app| {
            // Log juga di build rilis (file di folder log aplikasi) — B33.
            app.handle().plugin(
                tauri_plugin_log::Builder::default()
                    .level(log::LevelFilter::Info)
                    .max_file_size(2_000_000)
                    .build(),
            )?;
            // Title bar: nama produk + versi terpasang (dari tauri.conf / Cargo).
            let version = app.package_info().version.to_string();
            let title = format!("LUNAKERAS ERP - POS & Back Office · v{version}");
            if let Some(win) = app.get_webview_window("main") {
                if let Err(err) = win.set_title(&title) {
                    log::warn!("Gagal set judul jendela: {err}");
                }
            }

            // Autorun + tray: sinkron registry/LaunchAgent dengan preferensi.
            desktop_prefs::sync_autostart_on_boot(app.handle());

            // System tray — tutup jendela ≠ keluar proses (sidecar Nest tetap melayani slave).
            let show_i = MenuItem::with_id(app, "show", "Tampilkan jendela", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "Keluar (hentikan layanan)", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &quit_i])?;
            let tray_icon = app
                .default_window_icon()
                .cloned()
                .ok_or_else(|| "ikon aplikasi tidak tersedia untuk tray".to_string())?;
            let _tray = TrayIconBuilder::new()
                .icon(tray_icon)
                .menu(&menu)
                .tooltip("LUNAKERAS ERP — layanan berjalan")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => desktop_prefs::show_main_window(app),
                    "quit" => {
                        // Keluar penuh: sidecar ikut berhenti di RunEvent::Exit.
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        desktop_prefs::show_main_window(tray.app_handle());
                    }
                })
                .build(app)?;

            // Tutup (X) → hide ke tray bila preferensi aktif (default true).
            if let Some(win) = app.get_webview_window("main") {
                let handle = app.handle().clone();
                win.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        if desktop_prefs::load_prefs().close_to_tray {
                            api.prevent_close();
                            if let Some(w) = handle.get_webview_window("main") {
                                let _ = w.hide();
                            }
                            log::info!(
                                "Jendela ditutup ke tray — sidecar API tetap berjalan untuk sinkron slave"
                            );
                        }
                    }
                });
            }

            // Autorun / `--background`: mulai tersembunyi (user buka dari tray).
            if desktop_prefs::launched_in_background() {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.hide();
                    log::info!("Diluncurkan --background (autorun) — jendela disembunyikan ke tray");
                }
            }

            let resource_dir = app.path().resource_dir().ok();
            let resource_dir_for_tunnel = resource_dir.clone();
            let child = spawn_api_sidecar(resource_dir.clone());
            app.handle().manage(SidecarProcess {
                child: Mutex::new(child),
                resource_dir,
            });
            // R10: watchdog — sidecar mati/macet dijalankan ulang tanpa teknisi.
            // Sidecar master tidak membutuhkan login UI; cukup proses app + peran master.
            // #83: supervisor frpc (akses online) — aktif hanya master + sudah aktivasi + toggle on.
            tunnel::start_supervisor(app.handle().clone(), resource_dir_for_tunnel);
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let mut wd = watchdog::State::default();
                std::thread::sleep(std::time::Duration::from_secs(20));
                loop {
                    watchdog_tick(&handle, &mut wd);
                    std::thread::sleep(watchdog::TICK);
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            tunnel::shutdown();
            if let Some(state) = app_handle.try_state::<SidecarProcess>() {
                if let Ok(mut guard) = state.child.lock() {
                    if let Some(mut child) = guard.take() {
                        let _ = child.kill();
                    }
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::safe_download_name;

    #[test]
    fn download_names_cannot_escape_folder() {
        assert_eq!(safe_download_name("paket-support_20261029-1500.zip").as_deref(), Some("paket-support_20261029-1500.zip"));
        assert_eq!(safe_download_name("../../Windows/evil.zip").as_deref(), Some("Windowsevil.zip"));
        assert_eq!(safe_download_name("C:\\x\\a.exe"), None);
        assert_eq!(safe_download_name(""), None);
    }
}
