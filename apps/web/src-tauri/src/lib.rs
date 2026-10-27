mod db_backup;
mod lan_role;
mod machine_id;
mod pairing;
mod print;
mod sidecar;

use std::process::{Child, Command};
use std::sync::Mutex;
use tauri::Manager;

struct SidecarProcess(Mutex<Option<Child>>);

/// Mode LAN (Fase D): jalankan backend kanonis (@starter/api) sebagai
/// sidecar Node bila perangkat ini master.
/// Satu build master+slave — peran di UI: IP master kosong = master.
/// Override eksplisit: KIT_MODE=slave menonaktifkan sidecar; KIT_MODE=master
/// memaksa sidecar. Default (KIT_MODE kosong) = master (sidecar aktif).
///
/// Produksi: set `KIT_API_ENTRY` ke `backends/api/dist/main.js`, atau bundel
/// file itu ke resource Tauri sebagai `api/main.js` (lihat DEPLOYMENT.md).
fn spawn_api_sidecar(resource_dir: Option<std::path::PathBuf>) -> Option<Child> {
    // Slave (KIT_MODE atau lan-role.txt dari UI) tidak menjalankan Nest lokal.
    if lan_role::is_slave_device() {
        log::info!("LAN role=slave — sidecar Nest tidak dijalankan");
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
    // SQLite file: KIT_API_DB, else %APPDATA%/LUNAKERAS ERP/kit-master.db (Windows)
    // atau ./kit-master.db di platform lain.
    let default_db = std::env::var("APPDATA")
        .ok()
        .map(|appdata| {
            let dir = std::path::PathBuf::from(appdata).join("LUNAKERAS ERP");
            let _ = std::fs::create_dir_all(&dir);
            dir.join("kit-master.db").to_string_lossy().into_owned()
        })
        .unwrap_or_else(|| "kit-master.db".into());
    // Pairing code wajib non-kosong saat REQUIRE_DEVICE_TOKEN (produksi LAN).
    let pairing_code = pairing::ensure_pairing_code();
    log::info!("LAN pairing code siap ({} digit)", pairing_code.len());
    log::info!("API sidecar node binary: {node_bin}");
    let child = Command::new(&node_bin)
        .arg(&entry)
        .env("PORT", std::env::var("KIT_API_PORT").unwrap_or_else(|_| "8787".into()))
        .env("DATABASE_KIND", "sqlite")
        .env(
            "DATABASE_FILE",
            std::env::var("KIT_API_DB").unwrap_or(default_db),
        )
        .env("REQUIRE_DEVICE_TOKEN", "true")
        .env("PAIRING_CODE", pairing_code)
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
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
            print::print_raw
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            let resource_dir = app.path().resource_dir().ok();
            app.handle()
                .manage(SidecarProcess(Mutex::new(spawn_api_sidecar(resource_dir))));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<SidecarProcess>() {
                if let Ok(mut guard) = state.0.lock() {
                    if let Some(mut child) = guard.take() {
                        let _ = child.kill();
                    }
                }
            }
        }
    });
}
