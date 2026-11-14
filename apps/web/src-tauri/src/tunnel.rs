//! #83: tunnel manager — Akses Online (epic #75). Menjalankan & mengawasi `frpc.exe` bawaan sehingga
//! owner cukup memasukkan kode aktivasi. Aktif hanya bila: peran = master, sudah diaktivasi, toggle aktif,
//! frpc tersedia, dan sidecar Nest sehat (saat mulai). frpc meneruskan ke listener remote Nest
//! `127.0.0.1:KIT_REMOTE_PORT` (default 8790), bukan port LAN 8787.
//!
//! Rahasia (token klien, token global frp) disimpan terenkripsi DPAPI (`tunnel_secret`), TIDAK pernah
//! ditulis ke `frpc.toml` (disuntik lewat env proses anak), tidak muncul di log/status/UI.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU16, Ordering};
use std::time::{Duration, Instant};
use tauri::Emitter;

use crate::{db_backup, lan_role, sidecar, tunnel_secret, watchdog};

pub(crate) const DEFAULT_ACTIVATE_URL: &str = "https://tunnel.lnkrs.cloud/activate";
const DEFAULT_REMOTE_PORT: u16 = 8790;
const TICK: Duration = Duration::from_secs(5);
/// Setelah login ditolak server (auth_failed) frpc dihentikan; coba lagi sekali tiap jeda ini
/// (mis. vendor menjalankan `enable`). Tidak mengetuk server tiap detik.
const AUTH_RETRY_AFTER: Duration = Duration::from_secs(10 * 60);
const CONNECTING_GRACE: Duration = Duration::from_secs(20);

/* ── Model ─────────────────────────────────────────────────────── */

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum TunnelStatus {
    Disabled,
    Connecting,
    Online,
    AuthFailed,
    Offline,
    Error,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TunnelState {
    pub client_id: String,
    pub subdomain: String,
    pub server_addr: String,
    pub server_port: u16,
    pub public_url: String,
    /// Blob `tunnel_secret::seal(...)`.
    pub token_enc: String,
    pub frp_auth_token_enc: String,
    pub enabled: bool,
}

impl TunnelState {
    pub(crate) fn activated(&self) -> bool {
        !self.client_id.is_empty() && !self.token_enc.is_empty()
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TunnelReport {
    pub status: TunnelStatus,
    pub last_error: Option<String>,
    pub activated: bool,
    pub enabled: bool,
    pub subdomain: Option<String>,
    pub public_url: Option<String>,
    /// Perangkat ini master + frpc bawaan ada → panel Akses Online relevan.
    pub available: bool,
    pub role: String,
}

/* ── Jalur & state di disk ─────────────────────────────────────── */

fn tunnel_dir() -> Result<PathBuf, String> {
    let dir = db_backup::data_dir()?.join("tunnel");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn logs_dir() -> Result<PathBuf, String> {
    let dir = db_backup::data_dir()?.join("logs");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

pub(crate) fn load_state_from(dir: &Path) -> Option<TunnelState> {
    let raw = fs::read_to_string(dir.join("state.json")).ok()?;
    serde_json::from_str(&raw).ok()
}

pub(crate) fn save_state_to(dir: &Path, state: &TunnelState) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = dir.join("state.json.tmp");
    let json = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    fs::write(&tmp, json).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, dir.join("state.json")).map_err(|e| e.to_string())
}

fn load_state() -> Option<TunnelState> {
    load_state_from(&tunnel_dir().ok()?)
}

fn save_state(state: &TunnelState) -> Result<(), String> {
    save_state_to(&tunnel_dir()?, state)
}

/* ── Keputusan aktif (murni, teruji) ───────────────────────────── */

pub(crate) fn should_run(role_master: bool, state: Option<&TunnelState>, frpc_available: bool) -> bool {
    role_master && frpc_available && state.is_some_and(|s| s.activated() && s.enabled)
}

/// Akses online diminta untuk sidecar Nest ini? (menentukan `KIT_REMOTE_INGRESS`.)
pub(crate) fn wants_ingress(role_master: bool, state: Option<&TunnelState>) -> bool {
    role_master && state.is_some_and(|s| s.activated() && s.enabled)
}

/* ── frpc.toml (tanpa rahasia) ─────────────────────────────────── */

pub(crate) struct FrpcParams<'a> {
    pub client_id: &'a str,
    pub subdomain: &'a str,
    pub server_addr: &'a str,
    pub server_port: u16,
    pub hwid: &'a str,
    pub local_port: u16,
    pub admin_port: u16,
    pub log_path: &'a str,
}

fn toml_str(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 2);
    out.push('"');
    for c in value.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            c if (c as u32) < 0x20 => out.push(' '),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

pub(crate) const ENV_FRP_AUTH: &str = "KIT_FRP_AUTH_TOKEN";
pub(crate) const ENV_TUNNEL_TOKEN: &str = "KIT_TUNNEL_TOKEN";
pub(crate) const ENV_ADMIN_PW: &str = "KIT_FRPC_ADMIN_PW";

/// Rahasia hanya sebagai `{{ .Envs.X }}` (dirender frpc dari env proses anak).
pub(crate) fn render_frpc_toml(p: &FrpcParams) -> String {
    format!(
        r#"# Dibuat otomatis oleh LUNAKERAS ERP — jangan diedit. Tidak memuat rahasia.
serverAddr = {server_addr}
serverPort = {server_port}
user = {user}
auth.method = "token"
auth.token = "{{{{ .Envs.{env_frp} }}}}"
metadatas.token = "{{{{ .Envs.{env_tok} }}}}"
metadatas.hwid = {hwid}
loginFailExit = false

transport.protocol = "wss"
transport.tls.serverName = {server_addr}
transport.poolCount = 2
transport.heartbeatInterval = 30
transport.heartbeatTimeout = 90

webServer.addr = "127.0.0.1"
webServer.port = {admin_port}
webServer.user = "kit"
webServer.password = "{{{{ .Envs.{env_pw} }}}}"

log.to = {log_path}
log.level = "info"
log.maxDays = 3

[[proxies]]
name = "erp"
type = "http"
localIP = "127.0.0.1"
localPort = {local_port}
subdomain = {subdomain}
transport.useCompression = true
healthCheck.type = "http"
healthCheck.path = "/health"
healthCheck.intervalSeconds = 10
healthCheck.timeoutSeconds = 3
healthCheck.maxFailed = 2
"#,
        server_addr = toml_str(p.server_addr),
        server_port = p.server_port,
        user = toml_str(p.client_id),
        env_frp = ENV_FRP_AUTH,
        env_tok = ENV_TUNNEL_TOKEN,
        env_pw = ENV_ADMIN_PW,
        hwid = toml_str(p.hwid),
        admin_port = p.admin_port,
        log_path = toml_str(p.log_path),
        local_port = p.local_port,
        subdomain = toml_str(p.subdomain),
    )
}

/// HWID tunnel: SHA-256 (hex) dari machine id + namespace; ID mentah tidak keluar dari PC.
pub(crate) fn tunnel_hwid(raw_machine_id: &str) -> String {
    let mut h = Sha256::new();
    h.update(b"lunakeras-tunnel:");
    h.update(raw_machine_id.trim().as_bytes());
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/* ── Status frpc (parser murni) ────────────────────────────────── */

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ProxyHealth {
    Running,
    CheckFailed,
    Pending,
}

/// Respons `GET /api/status` frpc: `{"http":[{"name":"erp","status":"running",...}]}`; `{}` bila belum login.
pub(crate) fn parse_frpc_status(json: &str) -> ProxyHealth {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(json) else {
        return ProxyHealth::Pending;
    };
    let mut best = ProxyHealth::Pending;
    if let Some(groups) = value.as_object() {
        for list in groups.values().filter_map(|v| v.as_array()) {
            for proxy in list {
                match proxy.get("status").and_then(|s| s.as_str()) {
                    Some("running") => return ProxyHealth::Running,
                    Some("check failed") => best = ProxyHealth::CheckFailed,
                    _ => {}
                }
            }
        }
    }
    best
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LogHint {
    /// Server menolak login (`register control error`): token dicabut/salah/HWID beda.
    AuthRejected,
    /// Tidak bisa menjangkau server (internet putus, DNS, server mati).
    Network,
    Other,
}

/// Petunjuk dari ekor log frpc. Baris TERBARU yang menentukan.
pub(crate) fn classify_log_tail(tail: &str) -> LogHint {
    for line in tail.lines().rev() {
        let l = line.to_ascii_lowercase();
        if l.contains("login to server success") || l.contains("start proxy success") {
            return LogHint::Other;
        }
        if l.contains("register control error") {
            return LogHint::AuthRejected;
        }
        if l.contains("connect to server error")
            && (l.contains("dial tcp") || l.contains("timeout") || l.contains("no such host") || l.contains("eof") || l.contains("refused") || l.contains("websocket"))
        {
            return LogHint::Network;
        }
    }
    LogHint::Other
}

pub(crate) struct Observation {
    pub process_alive: bool,
    /// `None` = admin API frpc belum menjawab.
    pub proxy: Option<ProxyHealth>,
    pub log_hint: LogHint,
    pub since_start: Duration,
}

/// Status + pesan awam (tetap/tersanitasi — tidak pernah meneruskan teks mentah frpc).
pub(crate) fn derive_status(active: bool, obs: &Observation) -> (TunnelStatus, Option<String>) {
    if !active {
        return (TunnelStatus::Disabled, None);
    }
    if !obs.process_alive {
        return if obs.since_start < CONNECTING_GRACE {
            (TunnelStatus::Connecting, None)
        } else {
            (TunnelStatus::Error, Some("Layanan akses online berhenti. Coba matikan lalu aktifkan lagi, atau hubungi teknisi.".into()))
        };
    }
    match obs.proxy {
        Some(ProxyHealth::Running) => (TunnelStatus::Online, None),
        Some(ProxyHealth::CheckFailed) => (
            TunnelStatus::Offline,
            Some("Layanan ERP di PC ini belum siap menerima akses online. Tunggu sebentar atau jalankan ulang layanan.".into()),
        ),
        Some(ProxyHealth::Pending) => match obs.log_hint {
            LogHint::AuthRejected => (
                TunnelStatus::AuthFailed,
                Some("Akses online ditolak server (dinonaktifkan atau kode diganti). Hubungi vendor untuk kode aktivasi baru.".into()),
            ),
            LogHint::Network => (
                TunnelStatus::Offline,
                Some("Tidak ada koneksi internet atau server akses online tidak terjangkau. Akan mencoba lagi otomatis.".into()),
            ),
            LogHint::Other => (TunnelStatus::Connecting, None),
        },
        None => {
            if obs.since_start < CONNECTING_GRACE {
                (TunnelStatus::Connecting, None)
            } else {
                (TunnelStatus::Error, Some("Layanan akses online tidak merespons.".into()))
            }
        }
    }
}

/* ── Aktivasi (validasi respons server) ────────────────────────── */

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ActivationResponse {
    pub client_id: String,
    pub subdomain: String,
    pub server_addr: String,
    #[serde(default)]
    pub server_port: Option<u16>,
    #[serde(default)]
    pub public_url: Option<String>,
    pub token: String,
    pub frp_auth_token: String,
}

fn is_name(v: &str) -> bool {
    (3..=32).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn is_host(v: &str) -> bool {
    !v.is_empty() && v.len() <= 253 && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
}

fn is_secret(v: &str, min: usize) -> bool {
    v.len() >= min && v.len() <= 256 && v.bytes().all(|b| b.is_ascii_graphic() && b != b'"' && b != b'\\')
}

/// Kode aktivasi yang diketik owner: huruf/angka + pemisah bebas → 16 karakter base32.
pub(crate) fn normalize_code(input: &str) -> Option<String> {
    let c: String = input.chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_uppercase()).collect();
    (c.len() == 16 && c.bytes().all(|b| b.is_ascii_uppercase() || (b'2'..=b'7').contains(&b))).then_some(c)
}

pub(crate) fn state_from_activation(resp: ActivationResponse) -> Result<TunnelState, String> {
    if !is_name(&resp.client_id) || !is_name(&resp.subdomain) {
        return Err("Respons aktivasi tidak valid (id/subdomain)".into());
    }
    if !is_host(&resp.server_addr) {
        return Err("Respons aktivasi tidak valid (alamat server)".into());
    }
    if !is_secret(&resp.token, 20) || !is_secret(&resp.frp_auth_token, 1) {
        return Err("Respons aktivasi tidak valid (token)".into());
    }
    let public_url = match resp.public_url.as_deref() {
        Some(u) if u.starts_with("https://") && is_host(&u["https://".len()..]) => u.to_string(),
        _ => return Err("Respons aktivasi tidak valid (alamat toko)".into()),
    };
    Ok(TunnelState {
        client_id: resp.client_id,
        subdomain: resp.subdomain,
        server_addr: resp.server_addr,
        server_port: resp.server_port.filter(|p| *p > 0).unwrap_or(443),
        public_url,
        token_enc: tunnel_secret::seal(&resp.token)?,
        frp_auth_token_enc: tunnel_secret::seal(&resp.frp_auth_token)?,
        enabled: true,
    })
}

fn activate_url() -> Result<String, String> {
    let url = std::env::var("KIT_TUNNEL_ACTIVATE_URL")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| DEFAULT_ACTIVATE_URL.to_string());
    if !url.starts_with("https://") && !cfg!(debug_assertions) {
        return Err("Alamat aktivasi harus HTTPS".into());
    }
    Ok(url)
}

/// Konfigurasi TLS yang memakai penyimpanan sertifikat sistem (Windows: SChannel/CryptoAPI). `None` bila gagal
/// dibangun → pemanggil jatuh ke daftar CA bawaan ureq (webpki-roots).
fn system_tls_config() -> Option<std::sync::Arc<rustls::ClientConfig>> {
    use rustls_platform_verifier::BuilderVerifierExt;
    let provider = std::sync::Arc::new(rustls::crypto::ring::default_provider());
    let built = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .and_then(|b| b.with_platform_verifier())
        .map(|b| b.with_no_client_auth());
    match built {
        Ok(cfg) => Some(std::sync::Arc::new(cfg)),
        Err(e) => {
            log::warn!("Tunnel: verifier sertifikat sistem gagal dibangun ({e}); memakai CA bawaan");
            None
        }
    }
}

/// Agent HTTP untuk panggilan tunnel: TLS memakai penyimpanan sertifikat sistem bila tersedia.
fn tunnel_agent(connect: Duration, read: Duration) -> ureq::Agent {
    let mut b = ureq::AgentBuilder::new().timeout_connect(connect).timeout_read(read).redirects(0);
    if let Some(cfg) = system_tls_config() {
        b = b.tls_config(cfg);
    }
    b.user_agent(concat!("LUNAKERAS-ERP/", env!("CARGO_PKG_VERSION"), " (tunnel)")).build()
}

fn friendly_activation_error(err: ureq::Error) -> String {
    match err {
        ureq::Error::Status(429, _) => "Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.".into(),
        ureq::Error::Status(400, _) | ureq::Error::Status(403, _) | ureq::Error::Status(404, _) => {
            "Kode aktivasi tidak valid atau sudah kedaluwarsa. Minta kode baru ke vendor.".into()
        }
        ureq::Error::Status(code, _) => format!("Server aktivasi bermasalah (HTTP {code}). Coba lagi nanti."),
        ureq::Error::Transport(t) => {
            // Satu pesan generik menyembunyikan penyebab (DNS / TLS / firewall). Catat detail teknis ke log
            // (tanpa kode aktivasi: hanya jenis galat + pesan pustaka) dan sebut penyebab paling mungkin ke pengguna.
            let kind = format!("{:?}", t.kind());
            let detail = t.to_string();
            log::warn!("Tunnel: aktivasi gagal terhubung — kind={kind} detail={detail}");
            classify_transport_error(&kind, &detail)
        }
    }
}

/// Pesan yang bisa ditindaklanjuti untuk galat transport aktivasi. `kind` = nama `ureq::ErrorKind`,
/// `detail` = teks galat pustaka (rustls/os). Murni (tanpa I/O) agar bisa diuji.
pub(crate) fn classify_transport_error(kind: &str, detail: &str) -> String {
    let d = detail.to_ascii_lowercase();
    let short: String = detail.chars().filter(|c| !c.is_control()).take(160).collect();
    let cause = if kind.contains("Dns") || d.contains("failed to lookup") || d.contains("no such host") || d.contains("name or service not known") {
        "PC ini tidak bisa menemukan alamat tunnel.lnkrs.cloud (DNS). Ganti DNS PC/router (mis. 1.1.1.1 atau 8.8.8.8) atau minta ISP/IT membuka domain ini."
    } else if d.contains("notvalidyet") || d.contains("not valid yet") || d.contains("expired") || d.contains("unknownissuer") || d.contains("invalid peer certificate") || d.contains("certificate") {
        "Sertifikat keamanan server ditolak. Periksa tanggal dan jam PC (harus akurat, zona waktu benar), lalu pastikan antivirus tidak memeriksa/menyadap HTTPS."
    } else if kind.contains("Proxy") {
        "Koneksi lewat proxy gagal. Aplikasi belum memakai proxy Windows; minta IT mengizinkan koneksi langsung ke tunnel.lnkrs.cloud:443."
    } else if kind.contains("ConnectionFailed") || d.contains("refused") || d.contains("timed out") || d.contains("reset") || d.contains("unreachable") || d.contains("blocked") {
        "Koneksi ke tunnel.lnkrs.cloud:443 tidak sampai (diblokir firewall, antivirus, atau jaringan). Izinkan LUNAKERAS ERP.exe keluar ke alamat itu."
    } else {
        "Tidak bisa terhubung ke server aktivasi (tunnel.lnkrs.cloud:443). Periksa internet, firewall, dan antivirus."
    };
    format!("{cause} [teknis: {kind}{}{short}]", if short.is_empty() { "" } else { ": " })
}

/* ── Runtime (proses frpc) ─────────────────────────────────────── */

struct Runtime {
    child: Option<Child>,
    started_at: Option<Instant>,
    admin_port: u16,
    admin_pw: String,
    wd: watchdog::State,
    auth_streak: u32,
    auth_block_until: Option<Instant>,
    last_report: Option<TunnelReport>,
}

static RUNTIME: Mutex<Runtime> = Mutex::new(Runtime {
    child: None,
    started_at: None,
    admin_port: 0,
    admin_pw: String::new(),
    wd: watchdog::State::new(),
    auth_streak: 0,
    auth_block_until: None,
    last_report: None,
});

fn runtime() -> std::sync::MutexGuard<'static, Runtime> {
    RUNTIME.lock().unwrap_or_else(|e| e.into_inner())
}

/// Port listener remote Nest yang dipakai sidecar saat ini (0 = akses online tidak diminta).
static SIDECAR_INGRESS_PORT: AtomicU16 = AtomicU16::new(0);
/// Port yang dipilih proses ini (stabil sampai app keluar agar frpc & Nest sepakat).
static CHOSEN_REMOTE_PORT: AtomicU16 = AtomicU16::new(0);

fn free_local_port() -> Option<u16> {
    std::net::TcpListener::bind(("127.0.0.1", 0)).ok().and_then(|l| l.local_addr().ok()).map(|a| a.port())
}

fn choose_remote_port() -> u16 {
    let cached = CHOSEN_REMOTE_PORT.load(Ordering::SeqCst);
    if cached != 0 {
        return cached;
    }
    let preferred = std::env::var("KIT_REMOTE_PORT")
        .ok()
        .and_then(|v| v.trim().parse::<u16>().ok())
        .filter(|p| *p > 0)
        .unwrap_or(DEFAULT_REMOTE_PORT);
    let port = if !sidecar::port_in_use(preferred) { preferred } else { free_local_port().unwrap_or(preferred) };
    CHOSEN_REMOTE_PORT.store(port, Ordering::SeqCst);
    port
}

/// Dipanggil saat men-spawn sidecar: `Some(port)` → set `KIT_REMOTE_INGRESS=1` + `KIT_REMOTE_PORT`.
pub(crate) fn sidecar_ingress_port() -> Option<u16> {
    let master = lan_role::stored_lan_role().as_deref() == Some("master");
    let state = load_state();
    let port = wants_ingress(master, state.as_ref()).then(choose_remote_port);
    SIDECAR_INGRESS_PORT.store(port.unwrap_or(0), Ordering::SeqCst);
    port
}

/// Perlu restart sidecar agar env ingress sesuai status tunnel sekarang?
pub(crate) fn ingress_needs_sidecar_restart() -> bool {
    let master = lan_role::stored_lan_role().as_deref() == Some("master");
    let want = wants_ingress(master, load_state().as_ref());
    let have = SIDECAR_INGRESS_PORT.load(Ordering::SeqCst) != 0;
    want != have
}

fn random_hex(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    if getrandom::getrandom(&mut buf).is_err() {
        // Tidak ada CSPRNG → jangan menjalankan admin API dengan sandi tebakan.
        return String::new();
    }
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

fn frpc_available(resource_dir: Option<&Path>) -> Option<PathBuf> {
    sidecar::resolve_frpc_bin(resource_dir)
}

/* ── pidfile + proses yatim ────────────────────────────────────── */

fn pidfile() -> Option<PathBuf> {
    tunnel_dir().ok().map(|d| d.join("frpc.pid"))
}

#[cfg(windows)]
fn pid_is_frpc(pid: u32) -> bool {
    let mut cmd = Command::new("tasklist");
    crate::hide_console(&mut cmd);
    cmd.args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_ascii_lowercase().contains("frpc.exe"))
        .unwrap_or(false)
}

#[cfg(not(windows))]
fn pid_is_frpc(pid: u32) -> bool {
    Command::new("ps")
        .args(["-p", &pid.to_string(), "-o", "comm="])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_ascii_lowercase().contains("frpc"))
        .unwrap_or(false)
}

#[cfg(windows)]
fn kill_pid(pid: u32) {
    let mut cmd = Command::new("taskkill");
    crate::hide_console(&mut cmd);
    let _ = cmd.args(["/PID", &pid.to_string(), "/F"]).output();
}

#[cfg(not(windows))]
fn kill_pid(pid: u32) {
    let _ = Command::new("kill").args(["-9", &pid.to_string()]).output();
}

/// Bunuh frpc milik app ini yang tertinggal (crash/force-quit). Hanya PID di pidfile yang citra prosesnya frpc.
pub(crate) fn kill_orphan_frpc() {
    let Some(path) = pidfile() else { return };
    if let Some(pid) = fs::read_to_string(&path).ok().and_then(|s| s.trim().parse::<u32>().ok()) {
        if pid_is_frpc(pid) {
            log::warn!("Tunnel: frpc yatim (PID {pid}) dari sesi sebelumnya dihentikan");
            kill_pid(pid);
        }
    }
    let _ = fs::remove_file(&path);
}

/* ── Windows Job Object: frpc ikut mati bila app mati apa pun sebabnya ── */

#[cfg(windows)]
mod job {
    use std::os::windows::io::AsRawHandle;
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JobObjectExtendedLimitInformation, SetInformationJobObject,
    };

    struct JobHandle(HANDLE);
    // SAFETY: handle Job Object boleh dipakai lintas thread; tidak pernah ditutup (hidup selama proses).
    unsafe impl Send for JobHandle {}
    unsafe impl Sync for JobHandle {}
    static JOB: OnceLock<Option<JobHandle>> = OnceLock::new();

    fn create() -> Option<JobHandle> {
        // SAFETY: panggilan Win32 standar; struct di-zero lalu diisi flag KILL_ON_JOB_CLOSE.
        unsafe {
            let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if h.is_null() {
                return None;
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                h,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            if ok == 0 { None } else { Some(JobHandle(h)) }
        }
    }

    pub(super) fn assign(child: &std::process::Child) -> bool {
        let Some(job) = JOB.get_or_init(create).as_ref() else { return false };
        // SAFETY: handle proses anak valid selama `child` hidup.
        unsafe { AssignProcessToJobObject(job.0, child.as_raw_handle() as HANDLE) != 0 }
    }
}

#[cfg(windows)]
fn guard_child(child: &Child) {
    if !job::assign(child) {
        log::warn!("Tunnel: gagal memasang Job Object — frpc bisa tertinggal bila app crash (dibersihkan saat start berikutnya)");
    }
}

#[cfg(not(windows))]
fn guard_child(_child: &Child) {}

/* ── Spawn / stop ──────────────────────────────────────────────── */

fn read_secret(enc: &str) -> Result<String, String> {
    tunnel_secret::open(enc)
}

fn spawn_frpc(rt: &mut Runtime, state: &TunnelState, bin: &Path) -> Result<(), String> {
    let dir = tunnel_dir()?;
    let token = read_secret(&state.token_enc)?;
    let frp_auth = read_secret(&state.frp_auth_token_enc)?;
    let raw_id = crate::machine_id::get_machine_id()?;
    let hwid = tunnel_hwid(&raw_id);
    let admin_port = free_local_port().ok_or("Tidak ada port lokal bebas untuk frpc")?;
    let admin_pw = random_hex(16);
    if admin_pw.is_empty() {
        return Err("Pembangkit acak OS tidak tersedia".into());
    }
    let logs = logs_dir()?;
    let log_path = logs.join("tunnel-frpc.log");
    let cfg = render_frpc_toml(&FrpcParams {
        client_id: &state.client_id,
        subdomain: &state.subdomain,
        server_addr: &state.server_addr,
        server_port: state.server_port,
        hwid: &hwid,
        local_port: choose_remote_port(),
        admin_port,
        log_path: &log_path.to_string_lossy().replace('\\', "/"),
    });
    let cfg_path = dir.join("frpc.toml");
    fs::write(&cfg_path, cfg).map_err(|e| e.to_string())?;
    let mut cmd = Command::new(bin);
    crate::hide_console(&mut cmd);
    let child = cmd
        .arg("-c")
        .arg(&cfg_path)
        .env(ENV_FRP_AUTH, frp_auth)
        .env(ENV_TUNNEL_TOKEN, token)
        .env(ENV_ADMIN_PW, &admin_pw)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Gagal menjalankan frpc: {e}"))?;
    guard_child(&child);
    if let Some(pf) = pidfile() {
        let _ = fs::write(pf, child.id().to_string());
    }
    log::info!("Tunnel: frpc dijalankan (PID {})", child.id());
    rt.child = Some(child);
    rt.started_at = Some(Instant::now());
    rt.admin_port = admin_port;
    rt.admin_pw = admin_pw;
    Ok(())
}

fn stop_frpc(rt: &mut Runtime) {
    if let Some(mut child) = rt.child.take() {
        let _ = child.kill();
        let _ = child.wait();
        log::info!("Tunnel: frpc dihentikan");
    }
    rt.started_at = None;
    rt.admin_port = 0;
    rt.admin_pw.clear();
    if let Some(pf) = pidfile() {
        let _ = fs::remove_file(pf);
    }
}

/// Hentikan frpc (dipanggil saat app keluar; Job Object menjadi jaring pengaman di Windows).
pub(crate) fn shutdown() {
    stop_frpc(&mut runtime());
}

/* ── Observasi ─────────────────────────────────────────────────── */

fn fetch_proxy_health(port: u16, pw: &str) -> Option<ProxyHealth> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_millis(800))
        .timeout_read(Duration::from_secs(2))
        .build();
    let auth = {
        use base64::Engine as _;
        format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("kit:{pw}")))
    };
    let resp = agent.get(&format!("http://127.0.0.1:{port}/api/status")).set("Authorization", &auth).call().ok()?;
    let body = resp.into_string().ok()?;
    Some(parse_frpc_status(&body))
}

fn read_log_tail() -> String {
    let Some(path) = logs_dir().ok().map(|d| d.join("tunnel-frpc.log")) else { return String::new() };
    let Ok(mut f) = fs::File::open(path) else { return String::new() };
    use std::io::{Read, Seek, SeekFrom};
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let start = len.saturating_sub(8 * 1024);
    if f.seek(SeekFrom::Start(start)).is_err() {
        return String::new();
    }
    let mut buf = Vec::new();
    let _ = f.read_to_end(&mut buf);
    String::from_utf8_lossy(&buf).into_owned()
}

fn build_report(rt: &mut Runtime, resource_dir: Option<&Path>) -> TunnelReport {
    let state = load_state();
    let role = lan_role::read_lan_role();
    let master = role == "master";
    let available = master && frpc_available(resource_dir).is_some();
    let active = should_run(master, state.as_ref(), available);
    let process_alive = match rt.child.as_mut() {
        Some(c) => matches!(c.try_wait(), Ok(None)),
        None => false,
    };
    let since_start = rt.started_at.map(|t| t.elapsed()).unwrap_or(Duration::from_secs(3600));
    let blocked = rt.auth_block_until.is_some_and(|t| Instant::now() < t);
    let (status, last_error) = if active && blocked && !process_alive {
        derive_status(true, &Observation { process_alive: true, proxy: Some(ProxyHealth::Pending), log_hint: LogHint::AuthRejected, since_start })
    } else if active && !process_alive && rt.started_at.is_none() {
        // Belum pernah dijalankan sesi ini (menunggu sidecar sehat / watchdog).
        (TunnelStatus::Connecting, None)
    } else {
        let proxy = if process_alive { fetch_proxy_health(rt.admin_port, &rt.admin_pw) } else { None };
        let hint = if process_alive { classify_log_tail(&read_log_tail()) } else { LogHint::Other };
        derive_status(active, &Observation { process_alive, proxy, log_hint: hint, since_start })
    };
    TunnelReport {
        status,
        last_error,
        activated: state.as_ref().is_some_and(|s| s.activated()),
        enabled: state.as_ref().is_some_and(|s| s.enabled),
        subdomain: state.as_ref().filter(|s| s.activated()).map(|s| s.subdomain.clone()),
        public_url: state.as_ref().filter(|s| s.activated()).map(|s| s.public_url.clone()),
        available,
        role,
    }
}

/* ── Tick supervisor ───────────────────────────────────────────── */

fn publish(app: &tauri::AppHandle, rt: &mut Runtime, report: TunnelReport) {
    if rt.last_report.as_ref() != Some(&report) {
        let _ = app.emit("tunnel-status", &report);
        rt.last_report = Some(report);
    }
}

pub(crate) fn tick(app: &tauri::AppHandle, resource_dir: Option<&Path>) {
    let state = load_state();
    let master = lan_role::stored_lan_role().as_deref() == Some("master");
    let bin = frpc_available(resource_dir);
    let want = should_run(master, state.as_ref(), bin.is_some());
    // #130: cek sidecar (TCP, hingga beberapa detik) dilakukan SEBELUM mengambil mutex runtime.
    let sidecar_ok = want && sidecar::get_sidecar_health().is_ok();
    let mut rt = runtime();
    let alive = match rt.child.as_mut() {
        Some(c) => Some(matches!(c.try_wait(), Ok(None))),
        None => None,
    };
    if !want {
        if alive.is_some() {
            stop_frpc(&mut rt);
        }
        rt.auth_streak = 0;
        rt.auth_block_until = None;
        let report = build_report(&mut rt, resource_dir);
        publish(app, &mut rt, report);
        return;
    }
    let now = Instant::now();
    if rt.auth_block_until.is_some_and(|t| now < t) {
        let report = build_report(&mut rt, resource_dir);
        publish(app, &mut rt, report);
        return;
    }
    // Mulai hanya bila sidecar Nest sehat (listener remote hidup bersamanya; dicek di atas).
    let api_ok = alive == Some(true) && fetch_proxy_health(rt.admin_port, &rt.admin_pw).is_some();
    // Belum ada frpc hidup & sidecar belum sehat → tunggu (jangan menghabiskan budget restart watchdog).
    let action = if alive == Some(true) || sidecar_ok { rt.wd.decide(want, alive, api_ok, now) } else { watchdog::Action::Nothing };
    match action {
        watchdog::Action::Nothing => {}
        watchdog::Action::Respawn | watchdog::Action::RestartHung => {
            stop_frpc(&mut rt);
            if let (Some(st), Some(bin)) = (state.as_ref(), bin.as_ref()) {
                if let Err(err) = spawn_frpc(&mut rt, st, bin) {
                    log::error!("Tunnel: {err}");
                }
            }
        }
        watchdog::Action::GiveUp => log::error!("Tunnel: frpc gagal hidup berulang kali — berhenti mencoba (matikan lalu aktifkan lagi)"),
    }
    let report = build_report(&mut rt, resource_dir);
    if report.status == TunnelStatus::AuthFailed {
        rt.auth_streak += 1;
        if rt.auth_streak >= 2 {
            log::warn!("Tunnel: login ditolak server — frpc dihentikan, coba lagi {} menit", AUTH_RETRY_AFTER.as_secs() / 60);
            stop_frpc(&mut rt);
            rt.auth_block_until = Some(Instant::now() + AUTH_RETRY_AFTER);
            rt.auth_streak = 0;
        }
    } else {
        rt.auth_streak = 0;
    }
    publish(app, &mut rt, report);
}

/// Thread latar: panggil dari `setup` (sekali).
pub(crate) fn start_supervisor(app: tauri::AppHandle, resource_dir: Option<PathBuf>) {
    kill_orphan_frpc();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(8));
        loop {
            tick(&app, resource_dir.as_deref());
            std::thread::sleep(TICK);
        }
    });
}

/* ── Perintah Tauri ────────────────────────────────────────────── */

fn current_report(app: &tauri::AppHandle) -> TunnelReport {
    let resource_dir = crate::sidecar_resource_dir(app);
    let mut rt = runtime();
    build_report(&mut rt, resource_dir.as_deref())
}

#[tauri::command(async)]
pub fn get_tunnel_status(app: tauri::AppHandle) -> TunnelReport {
    // #130: pakai laporan terakhir dari supervisor (tanpa I/O di bawah mutex); hitung hanya bila belum ada.
    if let Some(report) = runtime().last_report.clone() {
        return report;
    }
    current_report(&app)
}

fn require_master() -> Result<(), String> {
    if lan_role::stored_lan_role().as_deref() != Some("master") {
        return Err("Akses online hanya untuk PC master.".into());
    }
    Ok(())
}

fn finish_change(app: &tauri::AppHandle) -> TunnelReport {
    // Sidecar perlu restart terkontrol bila status ingress berubah (env diset saat spawn).
    if ingress_needs_sidecar_restart() {
        crate::restart_sidecar_controlled(app);
    }
    {
        let mut rt = runtime();
        rt.wd.reset();
        rt.auth_streak = 0;
        rt.auth_block_until = None;
    }
    let resource_dir = crate::sidecar_resource_dir(app);
    tick(app, resource_dir.as_deref());
    current_report(app)
}

/// Tukar kode aktivasi → token (disimpan terenkripsi) lalu aktifkan akses online.
#[tauri::command]
pub async fn tunnel_activate(app: tauri::AppHandle, code: String) -> Result<TunnelReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        require_master()?;
        let code = normalize_code(&code).ok_or("Format kode aktivasi tidak valid (16 huruf/angka, contoh ABCD-EFGH-2345-6723).")?;
        let raw_id = crate::machine_id::get_machine_id()?;
        let body = serde_json::json!({
            "code": code,
            "hwid": tunnel_hwid(&raw_id),
            "appVersion": env!("CARGO_PKG_VERSION"),
        });
        let agent = tunnel_agent(Duration::from_secs(10), Duration::from_secs(15));
        let resp = agent
            .post(&activate_url()?)
            .set("Content-Type", "application/json")
            .send_string(&body.to_string())
            .map_err(friendly_activation_error)?;
        let text = resp.into_string().map_err(|_| "Respons server aktivasi tidak terbaca.".to_string())?;
        let parsed: ActivationResponse = serde_json::from_str(&text).map_err(|_| "Respons server aktivasi tidak valid.".to_string())?;
        let state = state_from_activation(parsed)?;
        save_state(&state)?;
        log::info!("Tunnel: aktivasi berhasil untuk {}", state.subdomain);
        Ok(finish_change(&app))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tunnel_set_enabled(app: tauri::AppHandle, enabled: bool) -> Result<TunnelReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        require_master()?;
        let mut state = load_state().filter(|s| s.activated()).ok_or("Akses online belum diaktivasi.")?;
        state.enabled = enabled;
        save_state(&state)?;
        if !enabled {
            stop_frpc(&mut runtime());
        }
        Ok(finish_change(&app))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Hapus aktivasi (token terhapus dari PC ini). Vendor tetap perlu `remove`/`disable` di server bila perlu.
#[tauri::command]
pub async fn tunnel_deactivate(app: tauri::AppHandle) -> Result<TunnelReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        stop_frpc(&mut runtime());
        if let Ok(dir) = tunnel_dir() {
            let _ = fs::remove_file(dir.join("state.json"));
            let _ = fs::remove_file(dir.join("frpc.toml"));
        }
        Ok(finish_change(&app))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelTestResult {
    pub ok: bool,
    pub http_status: Option<u16>,
    pub latency_ms: Option<u64>,
    pub message: String,
}

/// Tes ujung-ke-ujung: buka `<alamat toko>/health` lewat internet (membuktikan tunnel + Traefik + Nest remote).
#[tauri::command]
pub async fn tunnel_test() -> Result<TunnelTestResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = load_state().filter(|s| s.activated()).ok_or("Akses online belum diaktivasi.")?;
        let agent = tunnel_agent(Duration::from_secs(8), Duration::from_secs(10));
        let started = Instant::now();
        let result = agent.get(&format!("{}/health", state.public_url.trim_end_matches('/'))).call();
        let ms = started.elapsed().as_millis() as u64;
        Ok(match result {
            Ok(r) => TunnelTestResult { ok: r.status() == 200, http_status: Some(r.status()), latency_ms: Some(ms), message: "Terhubung ke alamat toko lewat internet.".into() },
            Err(ureq::Error::Status(code, _)) => TunnelTestResult {
                ok: false,
                http_status: Some(code),
                latency_ms: Some(ms),
                message: if code == 404 { "Alamat toko menampilkan halaman offline — PC ini belum terhubung.".into() } else { format!("Server menjawab HTTP {code}.") },
            },
            Err(_) => TunnelTestResult { ok: false, http_status: None, latency_ms: None, message: "Alamat toko tidak terjangkau dari internet.".into() },
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/* ── Tes ───────────────────────────────────────────────────────── */

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn system_tls_config_builds() {
        // Tanpa jaringan: hanya memastikan verifier sistem + provider ring bisa dirakit (jalur utama aktivasi).
        assert!(system_tls_config().is_some());
        let _ = tunnel_agent(Duration::from_secs(1), Duration::from_secs(1));
    }

    #[test]
    fn classify_transport_error_names_the_probable_cause() {
        let dns = classify_transport_error("Dns", "Dns Failed: failed to lookup address information");
        assert!(dns.contains("DNS") && dns.contains("[teknis: Dns"));
        let clock = classify_transport_error("Io", "invalid peer certificate: NotValidYet");
        assert!(clock.contains("tanggal dan jam"));
        let issuer = classify_transport_error("Io", "invalid peer certificate: UnknownIssuer");
        assert!(issuer.contains("tanggal dan jam"));
        let blocked = classify_transport_error("ConnectionFailed", "Connection Failed: connection timed out");
        assert!(blocked.contains("firewall"));
        let proxy = classify_transport_error("ProxyConnect", "proxy");
        assert!(proxy.contains("proxy"));
        let other = classify_transport_error("Io", "boom");
        assert!(other.contains("Periksa internet"));
        // detail panjang/berkontrol dipangkas, tidak ada baris baru
        let long = classify_transport_error("Io", &format!("x\n{}", "a".repeat(500)));
        assert!(!long.contains('\n') && long.len() < 600);
    }

    fn params() -> FrpcParams<'static> {
        FrpcParams {
            client_id: "toko1",
            subdomain: "toko1",
            server_addr: "tunnel.lnkrs.cloud",
            server_port: 443,
            hwid: "abc123",
            local_port: 8790,
            admin_port: 7400,
            log_path: "C:/Users/x/AppData/Roaming/LUNAKERAS ERP/logs/tunnel-frpc.log",
        }
    }

    fn active_state() -> TunnelState {
        TunnelState {
            client_id: "toko1".into(),
            subdomain: "toko1".into(),
            server_addr: "tunnel.lnkrs.cloud".into(),
            server_port: 443,
            public_url: "https://toko1.lnkrs.cloud".into(),
            token_enc: "x".into(),
            frp_auth_token_enc: "y".into(),
            enabled: true,
        }
    }

    #[test]
    fn config_has_no_secrets_and_uses_env_templates() {
        let toml = render_frpc_toml(&params());
        for needle in ["{{ .Envs.KIT_FRP_AUTH_TOKEN }}", "{{ .Envs.KIT_TUNNEL_TOKEN }}", "{{ .Envs.KIT_FRPC_ADMIN_PW }}"] {
            assert!(toml.contains(needle), "{needle}");
        }
        assert!(toml.contains("transport.protocol = \"wss\""));
        assert!(toml.contains("localPort = 8790") && !toml.contains("8787"), "harus ke listener remote, bukan LAN");
        assert!(toml.contains("healthCheck.path = \"/health\""));
        assert!(toml.contains("subdomain = \"toko1\"") && toml.contains("user = \"toko1\""));
        assert!(toml.contains("log.maxDays = 3"));
        // Nilai rahasia apa pun yang dipakai caller tidak boleh bisa masuk lewat parameter.
        let rendered_with_weird = render_frpc_toml(&FrpcParams { client_id: "a\"b\\c", ..params() });
        assert!(rendered_with_weird.contains(r#"user = "a\"b\\c""#));
    }

    #[test]
    fn generated_config_passes_frpc_verify_when_binary_available() {
        // Opsional: KIT_FRPC_BIN=/path/frpc cargo test — memverifikasi sintaks terhadap frpc asli.
        let Ok(bin) = std::env::var("KIT_FRPC_BIN") else { return };
        let dir = std::env::temp_dir().join(format!("kit-frpc-verify-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("frpc.toml");
        fs::write(&file, render_frpc_toml(&params())).unwrap();
        let out = Command::new(bin)
            .args(["verify", "-c"])
            .arg(&file)
            .env(ENV_FRP_AUTH, "g")
            .env(ENV_TUNNEL_TOKEN, "t")
            .env(ENV_ADMIN_PW, "p")
            .output()
            .unwrap();
        let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        assert!(out.status.success() && text.contains("syntax is ok"), "{text}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn hwid_is_hashed_and_namespaced() {
        let a = tunnel_hwid("RAW-GUID-1");
        assert_eq!(a.len(), 64);
        assert!(!a.contains("RAW"));
        assert_eq!(a, tunnel_hwid("  RAW-GUID-1\n"));
        assert_ne!(a, tunnel_hwid("RAW-GUID-2"));
    }

    #[test]
    fn frpc_status_parser_matches_real_api_shapes() {
        let running = r#"{"http":[{"name":"erp","type":"http","status":"running","err":"","local_addr":"127.0.0.1:8790","plugin":"","remote_addr":"toko1.lnkrs.cloud:0"}]}"#;
        assert_eq!(parse_frpc_status(running), ProxyHealth::Running);
        let failed = r#"{"http":[{"name":"erp","type":"http","status":"check failed","err":""}]}"#;
        assert_eq!(parse_frpc_status(failed), ProxyHealth::CheckFailed);
        assert_eq!(parse_frpc_status("{}"), ProxyHealth::Pending);
        assert_eq!(parse_frpc_status("bukan json"), ProxyHealth::Pending);
        let waiting = r#"{"http":[{"name":"erp","status":"wait start"}]}"#;
        assert_eq!(parse_frpc_status(waiting), ProxyHealth::Pending);
    }

    #[test]
    fn log_hint_latest_line_wins() {
        let rejected = "x login to server success\nconnect to server error: register control error\n";
        assert_eq!(classify_log_tail(rejected), LogHint::AuthRejected);
        let recovered = "connect to server error: register control error\n[erp] start proxy success\n";
        assert_eq!(classify_log_tail(recovered), LogHint::Other);
        let net = "connect to server error: dial tcp 1.2.3.4:443: connect: connection refused\n";
        assert_eq!(classify_log_tail(net), LogHint::Network);
        assert_eq!(classify_log_tail("connect to server error: i/o timeout"), LogHint::Network);
        assert_eq!(classify_log_tail(""), LogHint::Other);
    }

    fn obs(alive: bool, proxy: Option<ProxyHealth>, hint: LogHint, secs: u64) -> Observation {
        Observation { process_alive: alive, proxy, log_hint: hint, since_start: Duration::from_secs(secs) }
    }

    #[test]
    fn status_table() {
        use TunnelStatus::*;
        assert_eq!(derive_status(false, &obs(false, None, LogHint::Other, 0)).0, Disabled);
        assert_eq!(derive_status(true, &obs(true, Some(ProxyHealth::Running), LogHint::Other, 99)).0, Online);
        assert_eq!(derive_status(true, &obs(true, Some(ProxyHealth::CheckFailed), LogHint::Other, 99)).0, Offline);
        assert_eq!(derive_status(true, &obs(true, Some(ProxyHealth::Pending), LogHint::AuthRejected, 99)).0, AuthFailed);
        assert_eq!(derive_status(true, &obs(true, Some(ProxyHealth::Pending), LogHint::Network, 99)).0, Offline);
        assert_eq!(derive_status(true, &obs(true, Some(ProxyHealth::Pending), LogHint::Other, 99)).0, Connecting);
        assert_eq!(derive_status(true, &obs(true, None, LogHint::Other, 5)).0, Connecting);
        assert_eq!(derive_status(true, &obs(true, None, LogHint::Other, 60)).0, Error);
        assert_eq!(derive_status(true, &obs(false, None, LogHint::Other, 5)).0, Connecting);
        assert_eq!(derive_status(true, &obs(false, None, LogHint::Other, 60)).0, Error);
        // Pesan tetap, tidak membawa teks mentah.
        let (_, msg) = derive_status(true, &obs(true, Some(ProxyHealth::Pending), LogHint::AuthRejected, 99));
        assert!(msg.unwrap().contains("vendor"));
    }

    #[test]
    fn active_only_for_master_activated_enabled_and_frpc_present() {
        let st = active_state();
        assert!(should_run(true, Some(&st), true));
        assert!(!should_run(false, Some(&st), true), "slave");
        assert!(!should_run(true, Some(&st), false), "frpc tidak ada");
        assert!(!should_run(true, None, true), "belum aktivasi");
        let off = TunnelState { enabled: false, ..active_state() };
        assert!(!should_run(true, Some(&off), true), "toggle off");
        let blank = TunnelState::default();
        assert!(!should_run(true, Some(&blank), true));
        assert!(wants_ingress(true, Some(&st)) && !wants_ingress(false, Some(&st)) && !wants_ingress(true, Some(&off)));
    }

    #[test]
    fn activation_code_is_normalized() {
        assert_eq!(normalize_code("abcd-efgh-2345-6723").as_deref(), Some("ABCDEFGH23456723"));
        assert_eq!(normalize_code(" ABCD EFGH 2345 6723 ").as_deref(), Some("ABCDEFGH23456723"));
        assert_eq!(normalize_code("ABCD-EFGH-2345"), None);
        assert_eq!(normalize_code("ABCD-EFGH-2345-6781"), None, "1 dan 8 bukan base32");
    }

    fn resp() -> ActivationResponse {
        ActivationResponse {
            client_id: "toko1".into(),
            subdomain: "toko1".into(),
            server_addr: "tunnel.lnkrs.cloud".into(),
            server_port: Some(443),
            public_url: Some("https://toko1.lnkrs.cloud".into()),
            token: "t".repeat(43),
            frp_auth_token: "global-token".into(),
        }
    }

    #[test]
    fn activation_response_is_validated_and_secrets_are_sealed() {
        let st = state_from_activation(resp()).unwrap();
        assert!(st.enabled && st.activated());
        assert!(!st.token_enc.contains(&"t".repeat(43)));
        assert_eq!(tunnel_secret::open(&st.token_enc).unwrap(), "t".repeat(43));
        assert_eq!(tunnel_secret::open(&st.frp_auth_token_enc).unwrap(), "global-token");
        for bad in [
            ActivationResponse { client_id: "A B".into(), ..resp() },
            ActivationResponse { subdomain: "x".into(), ..resp() },
            ActivationResponse { server_addr: "evil.com/x".into(), ..resp() },
            ActivationResponse { token: "pendek".into(), ..resp() },
            ActivationResponse { token: "a\"b".repeat(20), ..resp() },
            ActivationResponse { frp_auth_token: String::new(), ..resp() },
            ActivationResponse { public_url: Some("http://toko1.lnkrs.cloud".into()), ..resp() },
            ActivationResponse { public_url: None, ..resp() },
        ] {
            assert!(state_from_activation(bad).is_err());
        }
        assert_eq!(state_from_activation(ActivationResponse { server_port: None, ..resp() }).unwrap().server_port, 443);
    }

    #[test]
    fn state_roundtrips_atomically_without_plaintext_secrets() {
        let dir = std::env::temp_dir().join(format!("kit-tunnel-state-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        assert!(load_state_from(&dir).is_none());
        let st = state_from_activation(resp()).unwrap();
        save_state_to(&dir, &st).unwrap();
        assert_eq!(load_state_from(&dir).unwrap(), st);
        let raw = fs::read_to_string(dir.join("state.json")).unwrap();
        assert!(!raw.contains(&"t".repeat(43)) && !raw.contains("global-token"));
        assert!(!dir.join("state.json.tmp").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn toml_strings_are_escaped() {
        assert_eq!(toml_str("a\"b"), "\"a\\\"b\"");
        assert_eq!(toml_str("C:\\x"), "\"C:\\\\x\"");
        assert_eq!(toml_str("a\nb"), "\"a\\nb\"");
    }
}
