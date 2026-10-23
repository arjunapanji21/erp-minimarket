mod machine_id;
mod print;

use std::process::{Child, Command};
use std::sync::Mutex;
use tauri::Manager;

struct SidecarProcess(Mutex<Option<Child>>);

/// Mode LAN (Fase D): jalankan backend kanonis (@starter/api) sebagai
/// sidecar Node bila perangkat ini master.
/// Satu build master+slave — peran di UI: IP master kosong = master.
/// Override eksplisit: KIT_MODE=slave menonaktifkan sidecar; KIT_MODE=master
/// memaksa sidecar. Default (KIT_MODE kosong) = master (sidecar aktif).
/// Pengemasan runtime Node untuk installer produksi adalah pekerjaan lanjutan.
fn spawn_api_sidecar() -> Option<Child> {
    let kit_mode = std::env::var("KIT_MODE").ok();
    if kit_mode.as_deref() == Some("slave") {
        return None;
    }
    // master eksplisit atau default (kosong) → jalankan sidecar
    if kit_mode.is_some() && kit_mode.as_deref() != Some("master") {
        return None;
    }
    let entry = std::env::var("KIT_API_ENTRY").ok()?;
    let child = Command::new("node")
        .arg(&entry)
        .env("PORT", std::env::var("KIT_API_PORT").unwrap_or_else(|_| "8787".into()))
        .env(
            "DATABASE_FILE",
            std::env::var("KIT_API_DB").unwrap_or_else(|_| "kit-master.db".into()),
        )
        .env("REQUIRE_DEVICE_TOKEN", "true")
        .env("PAIRING_CODE", std::env::var("KIT_PAIRING_CODE").unwrap_or_default())
        .spawn();
    match child {
        Ok(child) => {
            log::info!("API sidecar (master) started from {entry}");
            Some(child)
        }
        Err(error) => {
            log::error!("Failed to start API sidecar: {error}");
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
            app.handle().manage(SidecarProcess(Mutex::new(spawn_api_sidecar())));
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
