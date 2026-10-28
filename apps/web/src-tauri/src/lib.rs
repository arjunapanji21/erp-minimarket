mod db_backup;
mod lan_role;
mod local_store;
mod machine_id;
mod pairing;
mod print;
mod sidecar;

use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::Manager;

/// Proses sidecar Nest milik aplikasi ini + resource dir untuk spawn ulang
/// (dipakai restore DB: hentikan → salin → jalankan lagi, B32).
pub(crate) struct SidecarProcess {
    pub(crate) child: Mutex<Option<Child>>,
    pub(crate) resource_dir: Option<PathBuf>,
}

/// Windows: jangan munculkan jendela konsol hitam untuk node.exe (B09).
#[cfg(windows)]
fn hide_console(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
fn hide_console(_cmd: &mut Command) {}

/// stdout/stderr sidecar → `<data>/logs/api-sidecar.log` (log produksi, B33).
fn sidecar_log_stdio() -> (Stdio, Stdio) {
    let opened = db_backup::data_dir().ok().and_then(|dir| {
        let logs = dir.join("logs");
        std::fs::create_dir_all(&logs).ok()?;
        let path = logs.join("api-sidecar.log");
        // Rotasi sederhana: >5 MB → .1
        if std::fs::metadata(&path).map(|m| m.len() > 5 * 1024 * 1024).unwrap_or(false) {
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
    // (Windows) atau ~/.local/share/LUNAKERAS ERP; sama dengan backup/restore.
    // Tidak pernah relatif ke cwd (dulu membuat kit-master.db di repo).
    let db_file = match db_backup::db_path() {
        Ok(path) => path.to_string_lossy().into_owned(),
        Err(error) => {
            log::error!("API sidecar: folder data tidak tersedia: {error}");
            return None;
        }
    };
    // Pairing code wajib non-kosong saat REQUIRE_DEVICE_TOKEN (produksi LAN).
    let pairing_code = pairing::ensure_pairing_code();
    log::info!("LAN pairing code siap ({} digit)", pairing_code.len());
    log::info!("API sidecar node binary: {node_bin}");
    // E02: sidecar yatim dari sesi sebelumnya (crash/force-quit) masih memegang port.
    let port = sidecar::health_port();
    if !sidecar::reclaim_port(port, &pairing_code, std::time::Duration::from_secs(6)) {
        log::error!(
            "API sidecar: port {port} dipakai proses lain (bukan sidecar ERP ini) — tutup aplikasi itu atau set KIT_API_PORT"
        );
        return None;
    }
    let (stdout, stderr) = sidecar_log_stdio();
    let mut cmd = Command::new(&node_bin);
    hide_console(&mut cmd);
    let child = cmd
        .arg(&entry)
        .env("PORT", port.to_string())
        .env("DATABASE_KIND", "sqlite")
        .env("DATABASE_FILE", db_file)
        .env("REQUIRE_DEVICE_TOKEN", "true")
        .env("PAIRING_CODE", pairing_code)
        // E02: stdin = pipe milik app; tertutup saat app mati apa pun sebabnya → API berhenti.
        .env("KIT_PARENT_STDIN", "1")
        .env("KIT_PARENT_PID", std::process::id().to_string())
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
    if let Some(state) = app.try_state::<SidecarProcess>() {
        if let Ok(mut guard) = state.child.lock() {
            let alive = match guard.as_mut() {
                Some(child) => matches!(child.try_wait(), Ok(None)),
                None => false,
            };
            if !alive {
                *guard = spawn_api_sidecar(state.resource_dir.clone());
            }
        }
    }
}

/// Hentikan sidecar milik aplikasi ini (dipakai saat peran menjadi slave / restore DB).
pub(crate) fn stop_sidecar(app: &tauri::AppHandle) -> bool {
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
            true
        }
        // E02: tidak ada child milik sesi ini, tetapi sidecar yatim bisa masih
        // memegang port & file DB (restore / jadi slave) → minta berhenti.
        None => {
            let port = sidecar::health_port();
            sidecar::port_in_use(port)
                && sidecar::reclaim_port(
                    port,
                    &pairing::ensure_pairing_code(),
                    std::time::Duration::from_secs(6),
                )
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(local_store::LocalStore::new())
        .invoke_handler(tauri::generate_handler![
            machine_id::get_machine_id,
            machine_id::get_hwid,
            pairing::get_pairing_code,
            lan_role::get_lan_device_role,
            lan_role::set_lan_device_role,
            sidecar::get_sidecar_health,
            db_backup::backup_master_db,
            db_backup::restore_master_db,
            db_backup::list_master_backups,
            print::list_printers,
            print::print_raw,
            local_store::local_store_load_all,
            local_store::local_store_write_batch,
            local_store::local_store_status,
            local_store::local_store_mark_migrated
        ])
        .setup(|app| {
            // Log juga di build rilis (file di folder log aplikasi) — B33.
            app.handle().plugin(
                tauri_plugin_log::Builder::default()
                    .level(log::LevelFilter::Info)
                    .max_file_size(2_000_000)
                    .build(),
            )?;
            let resource_dir = app.path().resource_dir().ok();
            let child = spawn_api_sidecar(resource_dir.clone());
            app.handle().manage(SidecarProcess {
                child: Mutex::new(child),
                resource_dir,
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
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
