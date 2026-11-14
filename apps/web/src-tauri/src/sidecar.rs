//! Sidecar NestJS (master LAN): resolve entry, health check loopback.

use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Sub-folder resource yang dicari, berurutan (E01):
/// - `""`: `<resource_dir>/api`, `node`, dan `pg` — tauri.conf `bundle.resources`
///   memetakan `resources/api/` → `api/`, `resources/node/` → `node/`, `resources/pg/` → `pg/`.
/// - `"resources"`: tata letak lama `<resource_dir>/resources/api` (glob `resources/api/**/*`
///   mempertahankan path relatif, sehingga sidecar dulu tidak pernah menemukannya).
const RESOURCE_LAYOUTS: [&str; 2] = ["", "resources"];

fn layout_dir(dir: &Path, layout: &str) -> PathBuf {
    if layout.is_empty() { dir.to_path_buf() } else { dir.join(layout) }
}

/// Hilangkan prefiks verbatim Windows `\\?\C:\…` (Node/argv lebih aman tanpa prefiks).
fn plain_path(path: &Path) -> String {
    let text = path.to_string_lossy().into_owned();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC\\") => rest.to_string(),
        _ => text,
    }
}

fn non_empty(value: Option<String>) -> Option<String> {
    value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

/// Node bawaan di resource bundle (tanpa melihat env / PATH).
pub(crate) fn bundled_node_bin(resource_dir: &Path) -> Option<PathBuf> {
    for layout in RESOURCE_LAYOUTS {
        let node_dir = layout_dir(resource_dir, layout).join("node");
        for path in [
            node_dir.join("node.exe"),
            node_dir.join("bin").join("node"),
            node_dir.join("node"),
        ] {
            if path.is_file() {
                return Some(path);
            }
        }
    }
    None
}

/// pg_restore bawaan (Windows installer). Dev memakai `pg_restore` di PATH bila ini tidak ada.
pub(crate) fn bundled_pg_restore_path(resource_dir: &Path) -> Option<String> {
    for layout in RESOURCE_LAYOUTS {
        let dir = layout_dir(resource_dir, layout).join("pg");
        for name in ["pg_restore.exe", "pg_restore"] {
            let path = dir.join(name);
            if path.is_file() {
                return Some(plain_path(&path));
            }
        }
    }
    None
}

/// frpc bawaan (Akses Online, #75/#82). Hanya Windows installer yang membundelnya.
pub(crate) fn bundled_frpc_path(resource_dir: &Path) -> Option<PathBuf> {
    for layout in RESOURCE_LAYOUTS {
        let dir = layout_dir(resource_dir, layout).join("frp");
        for name in ["frpc.exe", "frpc"] {
            let path = dir.join(name);
            if path.is_file() {
                return Some(path);
            }
        }
    }
    None
}

/// frpc: `KIT_FRPC_BIN` (dev/uji) → resource bundle. `None` = tidak tersedia (UI menampilkan error jelas).
pub fn resolve_frpc_bin(resource_dir: Option<&Path>) -> Option<PathBuf> {
    resolve_frpc_bin_with(non_empty(std::env::var("KIT_FRPC_BIN").ok()), resource_dir)
}

pub(crate) fn resolve_frpc_bin_with(env_override: Option<String>, resource_dir: Option<&Path>) -> Option<PathBuf> {
    if let Some(from_env) = env_override {
        let path = PathBuf::from(from_env);
        return path.is_file().then_some(path);
    }
    resource_dir.and_then(bundled_frpc_path)
}

/// Entry Nest bawaan di resource bundle.
pub(crate) fn bundled_api_entry(resource_dir: &Path) -> Option<PathBuf> {
    RESOURCE_LAYOUTS
        .iter()
        .map(|layout| layout_dir(resource_dir, layout).join("api").join("main.js"))
        .find(|path| path.is_file())
}

/// Binary Node: `KIT_NODE_BIN` → Node bawaan bundle (`node/node.exe` | `node/bin/node`)
/// → `"node"` di PATH (cadangan dev saja; PC toko tidak punya Node sistem).
pub fn resolve_node_bin(resource_dir: Option<&PathBuf>) -> String {
    resolve_node_bin_with(
        non_empty(std::env::var("KIT_NODE_BIN").ok()),
        resource_dir.map(|p| p.as_path()),
    )
}

pub(crate) fn resolve_node_bin_with(env_override: Option<String>, resource_dir: Option<&Path>) -> String {
    if let Some(from_env) = env_override {
        return from_env;
    }
    if let Some(path) = resource_dir.and_then(bundled_node_bin) {
        return plain_path(&path);
    }
    log::warn!("Node bawaan tidak ditemukan di resource ({resource_dir:?}) — memakai `node` dari PATH");
    "node".into()
}

/// Entry Nest: `KIT_API_ENTRY` → resource bundle `api/main.js` → (build debug saja)
/// monorepo `backends/api/dist/main.js`.
pub fn resolve_api_entry(resource_dir: Option<PathBuf>) -> Option<String> {
    resolve_api_entry_with(
        non_empty(std::env::var("KIT_API_ENTRY").ok()),
        resource_dir.as_deref(),
        cfg!(debug_assertions),
    )
}

pub(crate) fn resolve_api_entry_with(
    env_override: Option<String>,
    resource_dir: Option<&Path>,
    dev_fallback: bool,
) -> Option<String> {
    if let Some(entry) = env_override {
        let path = PathBuf::from(&entry);
        if path.is_file() {
            return Some(plain_path(&path));
        }
        log::warn!("KIT_API_ENTRY di-set tetapi file tidak ada: {entry}");
    }
    if let Some(path) = resource_dir.and_then(bundled_api_entry) {
        return Some(plain_path(&path));
    }
    if !dev_fallback {
        // Rilis: jangan pernah diam-diam memakai salinan repo / cwd acak.
        return None;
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
    candidates.push(manifest_dir.join("../../../backends/api/dist/main.js"));
    candidates.push(manifest_dir.join("resources/api/main.js"));

    for path in candidates {
        if let Ok(canon) = path.canonicalize() {
            if canon.is_file() {
                return Some(plain_path(&canon));
            }
        } else if path.is_file() {
            return Some(plain_path(&path));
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

/// Folder build Vite (`index.html`) untuk server-only browser (#67).
/// `KIT_WEB_DIST` → `resource_dir/web` (atau legacy `resources/web`) → monorepo dist (debug).
pub fn resolve_web_dist(resource_dir: Option<&PathBuf>) -> Option<String> {
    if let Ok(env) = std::env::var("KIT_WEB_DIST") {
        let trimmed = env.trim();
        if !trimmed.is_empty() {
            let path = PathBuf::from(trimmed);
            if path.join("index.html").is_file() {
                return Some(plain_path(&path));
            }
            log::warn!("KIT_WEB_DIST di-set tetapi index.html tidak ada: {trimmed}");
        }
    }
    if let Some(dir) = resource_dir {
        for layout in RESOURCE_LAYOUTS {
            let bundled = layout_dir(dir, layout).join("web");
            if bundled.join("index.html").is_file() {
                return Some(plain_path(&bundled));
            }
        }
    }
    if !cfg!(debug_assertions) {
        return None;
    }
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let candidates = [
        PathBuf::from("apps/web/dist"),
        PathBuf::from("../dist"),
        PathBuf::from("../../dist"),
        manifest_dir.join("../dist"),
        manifest_dir.join("resources/web"),
    ];
    for path in candidates {
        if path.join("index.html").is_file() {
            return Some(plain_path(&path));
        }
        if let Ok(canon) = path.canonicalize() {
            if canon.join("index.html").is_file() {
                return Some(plain_path(&canon));
            }
        }
    }
    None
}

/// Ada proses yang mendengarkan di 127.0.0.1:`port`?
pub(crate) fn port_in_use(port: u16) -> bool {
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(500)).is_ok()
}

/// `POST /admin/shutdown` ke sidecar loopback (E02). Mengembalikan kode status HTTP.
pub(crate) fn request_admin_shutdown(port: u16, admin_code: &str) -> Result<u16, String> {
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(1))
        .map_err(|e| format!("tidak bisa terhubung ke 127.0.0.1:{port}: {e}"))?;
    stream.set_read_timeout(Some(Duration::from_secs(3))).ok();
    stream.set_write_timeout(Some(Duration::from_secs(2))).ok();
    let req = format!(
        "POST /admin/shutdown HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nx-kit-admin: {admin_code}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    );
    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("gagal mengirim shutdown: {e}"))?;
    let mut buf = String::new();
    let _ = stream.read_to_string(&mut buf);
    buf.split_whitespace()
        .nth(1)
        .and_then(|code| code.parse::<u16>().ok())
        .ok_or_else(|| "respons shutdown tidak dikenali".to_string())
}

/// E02: sidecar lama yang yatim (app sebelumnya crash / dihentikan paksa) masih
/// memegang port → minta berhenti lewat endpoint admin loopback, tunggu port bebas.
/// `true` bila port bebas (atau sudah bebas sejak awal).
pub(crate) fn reclaim_port(port: u16, admin_code: &str, extra_keys: &[String], wait: Duration) -> bool {
    if !port_in_use(port) {
        return true;
    }
    log::warn!("Port {port} masih dipakai (kemungkinan sidecar yatim) — meminta berhenti");
    // Kunci admin sekarang terpisah dari kode pairing (#17/#20). Sidecar yatim dari versi lama
    // masih mengharapkan kunci turunan/kode mentah → coba semua kandidat sampai ada yang diterima.
    let mut result: Result<u16, String> = Err("tidak ada kandidat kunci".to_string());
    for key in std::iter::once(admin_code.to_string()).chain(extra_keys.iter().cloned()) {
        result = request_admin_shutdown(port, &key);
        if matches!(result, Ok(200..=299)) {
            break;
        }
    }
    match result {
        Ok(status) => log::info!("Shutdown sidecar lama: HTTP {status}"),
        Err(error) => log::warn!("Shutdown sidecar lama gagal: {error}"),
    }
    let deadline = std::time::Instant::now() + wait;
    while std::time::Instant::now() < deadline {
        if !port_in_use(port) {
            log::info!("Port {port} bebas — sidecar lama berhenti");
            return true;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    !port_in_use(port)
}

/// GET /health pada sidecar loopback (hanya master lokal).
#[tauri::command(async)]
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("kit-sidecar-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn touch(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, b"x").unwrap();
    }

    #[test]
    fn bundled_layout_api_and_windows_node_are_used() {
        let dir = temp_dir("mapped");
        touch(&dir.join("api").join("main.js"));
        touch(&dir.join("node").join("node.exe"));
        assert_eq!(
            resolve_api_entry_with(None, Some(&dir), false).as_deref(),
            Some(dir.join("api").join("main.js").to_string_lossy().as_ref())
        );
        assert_eq!(
            resolve_node_bin_with(None, Some(&dir)),
            dir.join("node").join("node.exe").to_string_lossy()
        );
        touch(&dir.join("pg").join("pg_restore.exe"));
        assert!(bundled_pg_restore_path(&dir).unwrap().ends_with("pg_restore.exe"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn frpc_is_resolved_from_bundle_and_env_override() {
        let dir = temp_dir("frpc");
        assert_eq!(resolve_frpc_bin_with(None, Some(&dir)), None);
        touch(&dir.join("frp").join("frpc.exe"));
        assert_eq!(resolve_frpc_bin_with(None, Some(&dir)), Some(dir.join("frp").join("frpc.exe")));
        let custom = dir.join("custom").join("frpc");
        touch(&custom);
        assert_eq!(resolve_frpc_bin_with(Some(custom.to_string_lossy().into_owned()), Some(&dir)), Some(custom));
        // Override yang menunjuk file tidak ada tidak diam-diam jatuh ke bundle.
        assert_eq!(resolve_frpc_bin_with(Some("/tidak/ada/frpc".into()), Some(&dir)), None);
        let legacy = temp_dir("frpc-legacy");
        touch(&legacy.join("resources").join("frp").join("frpc.exe"));
        assert!(bundled_frpc_path(&legacy).is_some());
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&legacy);
    }

    #[test]
    fn legacy_resources_subfolder_is_found() {
        let dir = temp_dir("legacy");
        touch(&dir.join("resources").join("api").join("main.js"));
        touch(&dir.join("resources").join("node").join("bin").join("node"));
        assert!(resolve_api_entry_with(None, Some(&dir), false).unwrap().ends_with("main.js"));
        assert!(resolve_node_bin_with(None, Some(&dir)).ends_with("node"));
        assert_ne!(resolve_node_bin_with(None, Some(&dir)), "node");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn release_never_falls_back_to_repo_copy() {
        let dir = temp_dir("empty");
        assert_eq!(resolve_api_entry_with(None, Some(&dir), false), None);
        assert_eq!(resolve_node_bin_with(None, Some(&dir)), "node");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn admin_shutdown_sends_code_and_reads_status() {
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            // Koneksi pertama = probe port_in_use (tanpa data).
            let _probe = listener.accept().unwrap();
            let (mut sock, _) = listener.accept().unwrap();
            let mut buf = [0u8; 1024];
            let n = sock.read(&mut buf).unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            sock.write_all(b"HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\n\r\n").unwrap();
            req
        });
        assert!(port_in_use(port));
        assert_eq!(request_admin_shutdown(port, "12345678"), Ok(202));
        let req = server.join().unwrap();
        assert!(req.starts_with("POST /admin/shutdown "));
        assert!(req.contains("x-kit-admin: 12345678"));
    }

    #[test]
    fn free_port_is_reclaimed_immediately() {
        use std::net::TcpListener;
        let port = {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };
        assert!(!port_in_use(port));
        assert!(reclaim_port(port, "x", &[], Duration::from_millis(10)));
    }

    #[test]
    fn env_override_wins_and_verbatim_prefix_is_stripped() {
        assert_eq!(resolve_node_bin_with(Some("/opt/node".into()), None), "/opt/node");
        assert_eq!(plain_path(Path::new(r"\\?\C:\App\api\main.js")), r"C:\App\api\main.js");
        assert_eq!(plain_path(Path::new(r"\\?\UNC\srv\share\a")), r"\\?\UNC\srv\share\a");
    }

    #[test]
    fn web_dist_found_in_mapped_and_legacy_layouts() {
        let dir = temp_dir("web-mapped");
        touch(&dir.join("web").join("index.html"));
        let mapped = PathBuf::from(resolve_web_dist(Some(&dir)).unwrap());
        assert!(mapped.ends_with("web"));
        let _ = fs::remove_dir_all(&dir);

        let legacy = temp_dir("web-legacy");
        touch(&legacy.join("resources").join("web").join("index.html"));
        let found = PathBuf::from(resolve_web_dist(Some(&legacy)).unwrap());
        assert!(found.ends_with("web"));
        let _ = fs::remove_dir_all(&legacy);
    }
}
