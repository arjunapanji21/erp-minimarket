//! Sidecar NestJS (master LAN): resolve entry, health check loopback.

use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::time::Duration;

/// Binary Node: `KIT_NODE_BIN` → resource `node/node.exe` | `node/bin/node` → `"node"` PATH.
pub fn resolve_node_bin(resource_dir: Option<&PathBuf>) -> String {
    if let Ok(from_env) = std::env::var("KIT_NODE_BIN") {
        let trimmed = from_env.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    if let Some(dir) = resource_dir {
        let candidates = [
            dir.join("node").join("node.exe"),
            dir.join("node").join("bin").join("node"),
            dir.join("node").join("node"),
        ];
        for path in candidates {
            if path.is_file() {
                return path.to_string_lossy().into_owned();
            }
        }
    }
    "node".into()
}

/// Cari entry Nest: `KIT_API_ENTRY` → resource `api/main.js` (bundle) →
/// monorepo `backends/api/dist/main.js` (dari cwd atau dari `src-tauri` via env.CARGO_MANIFEST_DIR).
pub fn resolve_api_entry(resource_dir: Option<PathBuf>) -> Option<String> {
    if let Ok(entry) = std::env::var("KIT_API_ENTRY") {
        let trimmed = entry.trim();
        if !trimmed.is_empty() {
            let path = PathBuf::from(trimmed);
            if path.is_file() {
                return Some(path.to_string_lossy().into_owned());
            }
            log::warn!("KIT_API_ENTRY di-set tetapi file tidak ada: {trimmed}");
        }
    }
    if let Some(dir) = resource_dir {
        let bundled = dir.join("api").join("main.js");
        if bundled.is_file() {
            return Some(bundled.to_string_lossy().into_owned());
        }
    }
    // Dev / monorepo: cari relatif cwd dan relatif crate src-tauri → repo root.
    let mut candidates: Vec<PathBuf> = [
        "backends/api/dist/main.js",
        "../backends/api/dist/main.js",
        "../../backends/api/dist/main.js",
        "../../../backends/api/dist/main.js",
    ]
    .into_iter()
    .map(PathBuf::from)
    .collect();

    // apps/web/src-tauri → ../../../backends/api/dist/main.js
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    // src-tauri → apps/web → apps → repo root
    candidates.push(manifest_dir.join("../../../backends/api/dist/main.js"));
    candidates.push(manifest_dir.join("resources/api/main.js"));

    for path in candidates {
        if let Ok(canon) = path.canonicalize() {
            if canon.is_file() {
                return Some(canon.to_string_lossy().into_owned());
            }
        } else if path.is_file() {
            return Some(path.to_string_lossy().into_owned());
        }
    }
    None
}

pub(crate) fn health_port() -> u16 {
    std::env::var("KIT_API_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(8787)
}

/// GET /health pada sidecar loopback (hanya master lokal).
#[tauri::command]
pub fn get_sidecar_health() -> Result<serde_json::Value, String> {
    let port = health_port();
    let mut stream = TcpStream::connect(format!("127.0.0.1:{port}"))
        .map_err(|e| format!("Sidecar tidak merespons (127.0.0.1:{port}): {e}"))?;
    stream
        .set_read_timeout(Some(Duration::from_secs(2)))
        .ok();
    stream
        .set_write_timeout(Some(Duration::from_secs(2)))
        .ok();
    let req = format!(
        "GET /health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    );
    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("Gagal menulis health request: {e}"))?;
    let mut buf = String::new();
    stream
        .read_to_string(&mut buf)
        .map_err(|e| format!("Gagal membaca health response: {e}"))?;
    if !buf.contains("200") && !buf.to_lowercase().contains("\"status\"") {
        return Err(format!("Sidecar merespons tidak sehat (port {port})"));
    }
    // Ambil body JSON bila ada
    if let Some(idx) = buf.find('{') {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&buf[idx..]) {
            return Ok(v);
        }
    }
    Ok(serde_json::json!({ "status": "ok", "port": port }))
}
