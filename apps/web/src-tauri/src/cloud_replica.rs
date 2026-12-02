//! Cloud replica sender settings (master PC). Off by default.
//! File `<data>/cloud-replica.json`: flag + push URL in plain text; the per-store token is sealed
//! (`tunnel_secret`: DPAPI on Windows) and never returned to the UI or written to logs — the UI only
//! gets a "saved" marker. At sidecar spawn the settings become `KIT_REPLICA_LOG` / `KIT_REPLICA_PUSH_URL` /
//! `KIT_REPLICA_PUSH_TOKEN`; when the flag is off the token is not even unsealed and every inherited
//! `KIT_REPLICA_*` var is removed from the sidecar env.
//! Saving does NOT restart the sidecar (a cashier may be mid-sale): new values apply on the next start.
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::sync::Mutex;

const FILE: &str = "cloud-replica.json";
/// Written by the sidecar sender (`backends/api/src/sync/replica-push.ts`) in the backups folder.
const PUSH_STATE_FILE: &str = "replica-push-state.json";
/// Mirrors `REPLICA_STALL_AFTER_REJECTIONS` / `REPLICA_STALL_AFTER_FAILURES` in replica-push.ts.
const STALL_AFTER_REJECTIONS: u64 = 3;
const STALL_AFTER_FAILURES: u64 = 8;

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct StoredConfig {
    pub enabled: bool,
    pub push_url: String,
    /// Sealed (`dpapi1:` / `dev1:`), never plain text.
    pub token: String,
}

/// Safe for the UI (no token).
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PublicConfig {
    pub enabled: bool,
    pub push_url: String,
    pub has_token: bool,
    /// Saved settings differ from what the running service started with.
    pub pending_restart: bool,
    pub status: Option<PushStatus>,
}

/// UI input. Empty/None token = keep the stored one.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConfigInput {
    pub enabled: bool,
    #[serde(default)]
    pub push_url: String,
    pub token: Option<String>,
}

/// Short sender status from the sidecar's state file (no network, no session needed).
#[derive(Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PushStatus {
    pub last_success_at: Option<String>,
    pub last_error: Option<String>,
    pub failures: u64,
    pub failing_since: Option<String>,
    /// Set = sending is stuck and needs attention (reason code).
    pub stalled: Option<String>,
}

/// Same rule as the sender: https, or http only for localhost tests; no credentials in the URL.
pub(crate) fn normalize_push_url(raw: &str) -> Result<String, String> {
    let parsed = url::Url::parse(raw.trim()).map_err(|_| "Alamat endpoint tidak valid".to_string())?;
    let host = parsed.host_str().unwrap_or("");
    let local = matches!(host, "localhost" | "127.0.0.1" | "[::1]");
    if !(parsed.scheme() == "https" || (parsed.scheme() == "http" && local)) {
        return Err("Alamat endpoint harus https".into());
    }
    if host.is_empty() || !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Alamat endpoint tidak valid".into());
    }
    Ok(parsed.as_str().trim_end_matches('/').to_string())
}

/// Merge UI input with the stored config (token sealed here).
pub(crate) fn merge(old: &StoredConfig, input: ConfigInput) -> Result<StoredConfig, String> {
    let token = match input.token.map(|v| v.trim().to_string()).filter(|v| !v.is_empty()) {
        Some(v) => crate::tunnel_secret::seal(&v)?,
        None => old.token.clone(),
    };
    let raw_url = input.push_url.trim();
    let push_url = if raw_url.is_empty() { String::new() } else { normalize_push_url(raw_url)? };
    let merged = StoredConfig { enabled: input.enabled, push_url, token };
    if merged.enabled {
        let mut missing = Vec::new();
        if merged.push_url.is_empty() {
            missing.push("alamat endpoint");
        }
        if merged.token.is_empty() {
            missing.push("token");
        }
        if !missing.is_empty() {
            return Err(format!("Lengkapi dulu: {}", missing.join(", ")));
        }
    }
    Ok(merged)
}

/// Sidecar env. Empty when off (token not unsealed), incomplete, or the token cannot be unsealed —
/// in every such case the sender stays off, exactly like a store that never enabled it.
pub(crate) fn to_env(c: &StoredConfig) -> Vec<(&'static str, String)> {
    if !c.enabled || c.push_url.is_empty() || c.token.is_empty() {
        return Vec::new();
    }
    let Ok(token) = crate::tunnel_secret::open(&c.token) else {
        return Vec::new();
    };
    vec![
        ("KIT_REPLICA_LOG", "true".to_string()),
        ("KIT_REPLICA_PUSH_URL", c.push_url.clone()),
        ("KIT_REPLICA_PUSH_TOKEN", token),
    ]
}

pub(crate) fn to_public(c: &StoredConfig, pending_restart: bool, status: Option<PushStatus>) -> PublicConfig {
    PublicConfig {
        enabled: c.enabled,
        push_url: c.push_url.clone(),
        has_token: !c.token.is_empty(),
        pending_restart,
        status,
    }
}

pub(crate) fn load_from(dir: &Path) -> StoredConfig {
    fs::read_to_string(dir.join(FILE))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub(crate) fn save_to(dir: &Path, cfg: &StoredConfig) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{FILE}.tmp"));
    let json = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(&tmp, json).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, dir.join(FILE)).map_err(|e| e.to_string())
}

/// Read the sender state file. None = sender never ran on this PC (or the file is unreadable).
pub(crate) fn read_push_status(backups: &Path) -> Option<PushStatus> {
    let raw = fs::read_to_string(backups.join(PUSH_STATE_FILE)).ok()?;
    let v: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let text = |key: &str| v.get(key).and_then(|x| x.as_str()).map(str::to_string);
    let num = |key: &str| v.get(key).and_then(|x| x.as_u64()).unwrap_or(0);
    let last_error = text("lastError");
    let failures = num("failures");
    let resync = v.get("resyncRequired").and_then(|r| r.get("reason")).and_then(|r| r.as_str());
    let stalled = match (resync, last_error.as_deref()) {
        (Some(reason), _) if reason != "log_over_limit" => Some(format!("resync_required:{reason}")),
        (_, Some(code @ ("token_invalid" | "deployment_inactive"))) => Some(code.to_string()),
        _ if num("rejections") >= STALL_AFTER_REJECTIONS => Some(last_error.clone().unwrap_or_else(|| "rejected".into())),
        _ if failures >= STALL_AFTER_FAILURES => Some(last_error.clone().unwrap_or_else(|| "failing".into())),
        _ => None,
    };
    Some(PushStatus { last_success_at: text("lastSuccessAt"), last_error, failures, failing_since: text("failingSince"), stalled })
}

/// Config the running sidecar was spawned with (None = not spawned by this app session).
static APPLIED: Mutex<Option<StoredConfig>> = Mutex::new(None);

/// Prefix of every env var the replica change log / sender reads.
const ENV_PREFIX: &str = "KIT_REPLICA_";

/// Env changes for the sidecar spawn: `Some` = set, `None` = remove. When the settings do not turn the
/// sender on (off, incomplete, token unreadable), every inherited `KIT_REPLICA_*` var is removed too,
/// so a stray parent env can never switch the change log/sender on behind the settings.
pub(crate) fn env_changes<I>(c: &StoredConfig, parent_keys: I) -> Vec<(String, Option<String>)>
where
    I: IntoIterator<Item = String>,
{
    let on = to_env(c);
    if !on.is_empty() {
        return on.into_iter().map(|(k, v)| (k.to_string(), Some(v))).collect();
    }
    parent_keys.into_iter().filter(|k| k.starts_with(ENV_PREFIX)).map(|k| (k, None)).collect()
}

/// Apply `env_changes` to the sidecar command.
pub(crate) fn apply_env(cmd: &mut std::process::Command, changes: Vec<(String, Option<String>)>) {
    for (key, value) in changes {
        match value {
            Some(v) => cmd.env(key, v),
            None => cmd.env_remove(key),
        };
    }
}

/// Env changes for the sidecar spawn; remembers what was applied so the UI can say "applies after restart".
pub(crate) fn sidecar_env_changes() -> Vec<(String, Option<String>)> {
    let cfg = crate::db_backup::data_dir().map(|d| load_from(&d)).unwrap_or_default();
    let changes = env_changes(&cfg, std::env::vars_os().filter_map(|(k, _)| k.into_string().ok()));
    if let Ok(mut applied) = APPLIED.lock() {
        *applied = Some(cfg);
    }
    changes
}

fn pending_restart(current: &StoredConfig) -> bool {
    APPLIED.lock().ok().and_then(|a| a.as_ref().map(|a| a != current)).unwrap_or(false)
}

#[tauri::command]
pub(crate) fn get_cloud_replica_config() -> Result<PublicConfig, String> {
    let cfg = load_from(&crate::db_backup::data_dir()?);
    let status = crate::db_backup::backups_dir().ok().and_then(|d| read_push_status(&d));
    Ok(to_public(&cfg, pending_restart(&cfg), status))
}

/// Save only; no sidecar restart (applies on the next service/app start).
#[tauri::command]
pub(crate) fn set_cloud_replica_config(input: ConfigInput) -> Result<PublicConfig, String> {
    let dir = crate::db_backup::data_dir()?;
    let merged = merge(&load_from(&dir), input)?;
    save_to(&dir, &merged)?;
    let status = crate::db_backup::backups_dir().ok().and_then(|d| read_push_status(&d));
    Ok(to_public(&merged, pending_restart(&merged), status))
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOKEN: &str = "lkrp_test-token-9f3a";

    fn input(enabled: bool, token: Option<&str>) -> ConfigInput {
        ConfigInput { enabled, push_url: " https://cloud.example/api/v1/store-replica/ ".into(), token: token.map(str::to_string) }
    }

    fn temp(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("cloud-replica-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn default_is_off_and_sets_no_env() {
        let cfg = StoredConfig::default();
        assert!(!cfg.enabled);
        assert!(to_env(&cfg).is_empty());
        assert!(to_env(&load_from(&temp("missing"))).is_empty(), "no file = off");
    }

    #[test]
    fn flag_off_forwards_no_token_even_when_one_is_stored() {
        let cfg = merge(&StoredConfig::default(), input(false, Some(TOKEN))).unwrap();
        assert!(!cfg.token.is_empty(), "token kept for later");
        let env = to_env(&cfg);
        assert!(env.is_empty());
        assert!(!env.iter().any(|(k, v)| *k == "KIT_REPLICA_PUSH_TOKEN" || v.contains(TOKEN)));
    }

    #[test]
    fn flag_on_forwards_flag_url_and_token() {
        let cfg = merge(&StoredConfig::default(), input(true, Some(TOKEN))).unwrap();
        let env = to_env(&cfg);
        assert_eq!(
            env,
            vec![
                ("KIT_REPLICA_LOG", "true".to_string()),
                ("KIT_REPLICA_PUSH_URL", "https://cloud.example/api/v1/store-replica".to_string()),
                ("KIT_REPLICA_PUSH_TOKEN", TOKEN.to_string()),
            ]
        );
    }

    fn parent_keys() -> Vec<String> {
        ["KIT_REPLICA_LOG", "KIT_REPLICA_PUSH_URL", "KIT_REPLICA_PUSH_TOKEN", "PATH"].map(String::from).to_vec()
    }

    /// Effective sidecar env as `Command` would build it: parent env + recorded changes.
    fn effective(cmd: &std::process::Command, parent: &[(&str, &str)]) -> std::collections::BTreeMap<String, String> {
        let mut env: std::collections::BTreeMap<String, String> =
            parent.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        for (k, v) in cmd.get_envs() {
            let k = k.to_string_lossy().into_owned();
            match v {
                Some(v) => env.insert(k, v.to_string_lossy().into_owned()),
                None => env.remove(&k),
            };
        }
        env
    }

    const PARENT: [(&str, &str); 4] = [
        ("KIT_REPLICA_LOG", "true"),
        ("KIT_REPLICA_PUSH_URL", "https://inherited.example"),
        ("KIT_REPLICA_PUSH_TOKEN", "lkrp_inherited"),
        ("PATH", "/bin"),
    ];

    #[test]
    fn flag_off_strips_inherited_replica_env() {
        let off = merge(&StoredConfig::default(), input(false, Some(TOKEN))).unwrap();
        for cfg in [StoredConfig::default(), off] {
            let mut cmd = std::process::Command::new("node");
            apply_env(&mut cmd, env_changes(&cfg, parent_keys()));
            let env = effective(&cmd, &PARENT);
            assert!(!env.keys().any(|k| k.starts_with("KIT_REPLICA_")), "{env:?}");
            assert_eq!(env.get("PATH").map(String::as_str), Some("/bin"), "other env untouched");
        }
    }

    #[test]
    fn flag_on_overrides_inherited_replica_env() {
        let cfg = merge(&StoredConfig::default(), input(true, Some(TOKEN))).unwrap();
        let mut cmd = std::process::Command::new("node");
        apply_env(&mut cmd, env_changes(&cfg, parent_keys()));
        let env = effective(&cmd, &PARENT);
        assert_eq!(env["KIT_REPLICA_LOG"], "true");
        assert_eq!(env["KIT_REPLICA_PUSH_URL"], "https://cloud.example/api/v1/store-replica");
        assert_eq!(env["KIT_REPLICA_PUSH_TOKEN"], TOKEN);
    }

    #[test]
    fn unreadable_token_keeps_sender_off() {
        let cfg = StoredConfig { enabled: true, push_url: "https://x.example".into(), token: "dpapi1:AAAA".into() };
        assert!(to_env(&cfg).is_empty());
        assert!(env_changes(&cfg, parent_keys()).iter().all(|(k, v)| k.starts_with("KIT_REPLICA_") && v.is_none()));
    }

    #[test]
    fn token_is_sealed_on_disk_and_never_public() {
        let dir = temp("roundtrip");
        let cfg = merge(&StoredConfig::default(), input(true, Some(TOKEN))).unwrap();
        save_to(&dir, &cfg).unwrap();
        let raw = fs::read_to_string(dir.join(FILE)).unwrap();
        assert!(!raw.contains(TOKEN), "plain token must not be in the config file");
        let loaded = load_from(&dir);
        assert_eq!(loaded, cfg);
        assert_eq!(crate::tunnel_secret::open(&loaded.token).unwrap(), TOKEN, "round-trip");
        let public = serde_json::to_string(&to_public(&loaded, false, None)).unwrap();
        assert!(!public.contains(TOKEN) && !public.contains(&loaded.token) && public.contains("\"hasToken\":true"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn empty_token_keeps_stored_one_and_enabling_needs_both_fields() {
        let first = merge(&StoredConfig::default(), input(true, Some(TOKEN))).unwrap();
        let second = merge(&first, input(true, Some("   "))).unwrap();
        assert_eq!(second.token, first.token);
        assert!(merge(&StoredConfig::default(), input(true, None)).unwrap_err().contains("token"));
        let no_url = ConfigInput { enabled: true, push_url: String::new(), token: Some(TOKEN.into()) };
        assert!(merge(&StoredConfig::default(), no_url).unwrap_err().contains("endpoint"));
        let off = ConfigInput { enabled: false, push_url: String::new(), token: None };
        assert_eq!(merge(&StoredConfig::default(), off).unwrap(), StoredConfig::default());
    }

    #[test]
    fn url_rules_match_the_sender() {
        assert!(normalize_push_url("http://cloud.example").is_err());
        assert!(normalize_push_url("https://u:p@cloud.example").is_err());
        assert!(normalize_push_url("bukan url").is_err());
        assert_eq!(normalize_push_url("http://127.0.0.1:4000/r/").unwrap(), "http://127.0.0.1:4000/r");
    }

    #[test]
    fn push_status_reads_state_file_and_flags_stalls() {
        let dir = temp("status");
        assert_eq!(read_push_status(&dir), None);
        let write = |json: &str| fs::write(dir.join(PUSH_STATE_FILE), json).unwrap();
        write(r#"{"lastSuccessAt":"2026-12-01T10:00:00.000Z","lastAckSeq":9,"lastError":null,"failures":0,"resyncRequired":null}"#);
        let ok = read_push_status(&dir).unwrap();
        assert_eq!(ok.last_success_at.as_deref(), Some("2026-12-01T10:00:00.000Z"));
        assert_eq!(ok.stalled, None);
        write(r#"{"lastError":"offline","failures":2,"failingSince":"2026-12-01T11:00:00.000Z"}"#);
        assert_eq!(read_push_status(&dir).unwrap().stalled, None, "short offline streak is not stuck");
        write(r#"{"lastError":"offline","failures":8}"#);
        assert_eq!(read_push_status(&dir).unwrap().stalled.as_deref(), Some("offline"));
        write(r#"{"lastError":"token_invalid","failures":1}"#);
        assert_eq!(read_push_status(&dir).unwrap().stalled.as_deref(), Some("token_invalid"));
        write(r#"{"failures":0,"resyncRequired":{"reason":"epoch_changed","at":"x"}}"#);
        assert_eq!(read_push_status(&dir).unwrap().stalled.as_deref(), Some("resync_required:epoch_changed"));
        write(r#"{"failures":0,"resyncRequired":{"reason":"log_over_limit","at":"x"}}"#);
        assert_eq!(read_push_status(&dir).unwrap().stalled, None);
        let _ = fs::remove_dir_all(&dir);
    }
}
