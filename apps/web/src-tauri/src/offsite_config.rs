//! #113: konfigurasi backup offsite S3 di PC master.
//! Berkas `<data>/offsite-backup.json`: nilai non-rahasia polos; access key, secret key, dan passphrase
//! disegel (`tunnel_secret`: DPAPI di Windows). Rahasia tidak pernah dikembalikan ke UI maupun dicetak ke log;
//! UI hanya menerima penanda "tersimpan". Saat sidecar di-spawn, konfigurasi dijadikan env `OFFSITE_*`.
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

const FILE: &str = "offsite-backup.json";

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct StoredConfig {
    pub enabled: bool,
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub force_path_style: bool,
    pub outlet_slug: String,
    pub prefix: String,
    pub retention_days: u32,
    pub access_key_id: String,
    pub secret_access_key: String,
    pub passphrase: String,
}

/// Bentuk yang aman dikirim ke UI (tanpa rahasia).
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PublicConfig {
    pub enabled: bool,
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub force_path_style: bool,
    pub outlet_slug: String,
    pub prefix: String,
    pub retention_days: u32,
    pub has_access_key: bool,
    pub has_secret_key: bool,
    pub has_passphrase: bool,
}

/// Masukan dari UI. Rahasia kosong/None = pertahankan nilai tersimpan.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConfigInput {
    pub enabled: bool,
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    #[serde(default)]
    pub force_path_style: bool,
    #[serde(default)]
    pub outlet_slug: String,
    #[serde(default)]
    pub prefix: String,
    #[serde(default)]
    pub retention_days: u32,
    pub access_key_id: Option<String>,
    pub secret_access_key: Option<String>,
    pub passphrase: Option<String>,
}

pub(crate) fn to_public(c: &StoredConfig) -> PublicConfig {
    PublicConfig {
        enabled: c.enabled,
        endpoint: c.endpoint.clone(),
        region: c.region.clone(),
        bucket: c.bucket.clone(),
        force_path_style: c.force_path_style,
        outlet_slug: c.outlet_slug.clone(),
        prefix: c.prefix.clone(),
        retention_days: c.retention_days,
        has_access_key: !c.access_key_id.is_empty(),
        has_secret_key: !c.secret_access_key.is_empty(),
        has_passphrase: !c.passphrase.is_empty(),
    }
}

/// Gabungkan masukan UI dengan konfigurasi tersimpan (rahasia disegel di sini).
pub(crate) fn merge(old: &StoredConfig, input: ConfigInput) -> Result<StoredConfig, String> {
    let seal_or_keep = |new: Option<String>, old: &str| -> Result<String, String> {
        match new.map(|v| v.trim().to_string()).filter(|v| !v.is_empty()) {
            Some(v) => crate::tunnel_secret::seal(&v),
            None => Ok(old.to_string()),
        }
    };
    let merged = StoredConfig {
        enabled: input.enabled,
        endpoint: input.endpoint.trim().to_string(),
        region: input.region.trim().to_string(),
        bucket: input.bucket.trim().to_string(),
        force_path_style: input.force_path_style,
        outlet_slug: input.outlet_slug.trim().to_string(),
        prefix: input.prefix.trim().to_string(),
        retention_days: input.retention_days,
        access_key_id: seal_or_keep(input.access_key_id, &old.access_key_id)?,
        secret_access_key: seal_or_keep(input.secret_access_key, &old.secret_access_key)?,
        passphrase: seal_or_keep(input.passphrase, &old.passphrase)?,
    };
    if merged.enabled {
        let mut missing = Vec::new();
        if merged.endpoint.is_empty() { missing.push("endpoint"); }
        if merged.region.is_empty() { missing.push("region"); }
        if merged.bucket.is_empty() { missing.push("bucket"); }
        if merged.access_key_id.is_empty() { missing.push("access key"); }
        if merged.secret_access_key.is_empty() { missing.push("secret key"); }
        if merged.passphrase.is_empty() { missing.push("passphrase"); }
        if !missing.is_empty() {
            return Err(format!("Lengkapi dulu: {}", missing.join(", ")));
        }
    }
    Ok(merged)
}

/// Env `OFFSITE_*` untuk sidecar. Kosong bila nonaktif / rahasia tidak bisa dibuka.
pub(crate) fn to_env(c: &StoredConfig) -> Vec<(&'static str, String)> {
    if !c.enabled {
        return Vec::new();
    }
    let open = |sealed: &str| crate::tunnel_secret::open(sealed).ok();
    let (Some(ak), Some(sk), Some(pw)) =
        (open(&c.access_key_id), open(&c.secret_access_key), open(&c.passphrase))
    else {
        return Vec::new();
    };
    let mut env = vec![
        ("OFFSITE_BACKUP_ENABLED", "1".to_string()),
        ("OFFSITE_S3_ENDPOINT", c.endpoint.clone()),
        ("OFFSITE_S3_REGION", c.region.clone()),
        ("OFFSITE_S3_BUCKET", c.bucket.clone()),
        ("OFFSITE_S3_ACCESS_KEY_ID", ak),
        ("OFFSITE_S3_SECRET_ACCESS_KEY", sk),
        ("OFFSITE_BACKUP_PASSPHRASE", pw),
    ];
    if c.force_path_style {
        env.push(("OFFSITE_S3_FORCE_PATH_STYLE", "1".to_string()));
    }
    if !c.outlet_slug.is_empty() {
        env.push(("OFFSITE_OUTLET_SLUG", c.outlet_slug.clone()));
    }
    if !c.prefix.is_empty() {
        env.push(("OFFSITE_BACKUP_PREFIX", c.prefix.clone()));
    }
    if c.retention_days > 0 {
        env.push(("OFFSITE_RETENTION_DAYS", c.retention_days.to_string()));
    }
    env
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

/// Konfigurasi tersimpan di folder data aplikasi (untuk spawn sidecar).
pub(crate) fn sidecar_env() -> Vec<(&'static str, String)> {
    crate::db_backup::data_dir().map(|d| to_env(&load_from(&d))).unwrap_or_default()
}

#[tauri::command]
pub(crate) fn get_offsite_config() -> Result<PublicConfig, String> {
    Ok(to_public(&load_from(&crate::db_backup::data_dir()?)))
}

/// Simpan konfigurasi lalu jalankan ulang sidecar agar env baru terbaca.
#[tauri::command(async)]
pub(crate) fn set_offsite_config(app: tauri::AppHandle, input: ConfigInput) -> Result<PublicConfig, String> {
    let dir = crate::db_backup::data_dir()?;
    let merged = merge(&load_from(&dir), input)?;
    save_to(&dir, &merged)?;
    crate::restart_sidecar_controlled(&app);
    Ok(to_public(&merged))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(enabled: bool) -> ConfigInput {
        ConfigInput {
            enabled,
            endpoint: " https://s3.example ".into(),
            region: "id".into(),
            bucket: "bk".into(),
            force_path_style: true,
            outlet_slug: "toko".into(),
            prefix: String::new(),
            retention_days: 0,
            access_key_id: Some("AKIA123".into()),
            secret_access_key: Some("sekrit-key".into()),
            passphrase: Some("frasa-rahasia".into()),
        }
    }

    #[test]
    fn secrets_are_sealed_and_never_public() {
        let cfg = merge(&StoredConfig::default(), input(true)).unwrap();
        let json = serde_json::to_string(&cfg).unwrap();
        assert!(!json.contains("sekrit-key") && !json.contains("frasa-rahasia") && !json.contains("AKIA123"));
        let public = serde_json::to_string(&to_public(&cfg)).unwrap();
        assert!(!public.contains("sekrit") && public.contains("\"hasSecretKey\":true"));
        assert_eq!(cfg.endpoint, "https://s3.example");
    }

    #[test]
    fn empty_secret_keeps_stored_value() {
        let first = merge(&StoredConfig::default(), input(true)).unwrap();
        let mut again = input(true);
        again.secret_access_key = Some("  ".into());
        again.passphrase = None;
        let second = merge(&first, again).unwrap();
        assert_eq!(second.secret_access_key, first.secret_access_key);
        assert_eq!(second.passphrase, first.passphrase);
    }

    #[test]
    fn enabling_without_secrets_is_rejected() {
        let mut i = input(true);
        i.passphrase = None;
        assert!(merge(&StoredConfig::default(), i).unwrap_err().contains("passphrase"));
    }

    #[test]
    fn env_roundtrip_and_disabled_is_empty() {
        let cfg = merge(&StoredConfig::default(), input(true)).unwrap();
        let env = to_env(&cfg);
        assert!(env.contains(&("OFFSITE_S3_SECRET_ACCESS_KEY", "sekrit-key".to_string())));
        assert!(env.contains(&("OFFSITE_S3_FORCE_PATH_STYLE", "1".to_string())));
        let off = merge(&cfg, input(false)).unwrap();
        assert!(to_env(&off).is_empty());
    }

    #[test]
    fn save_and_load_roundtrip() {
        let dir = std::env::temp_dir().join(format!("offsite-cfg-test-{}", std::process::id()));
        let cfg = merge(&StoredConfig::default(), input(true)).unwrap();
        save_to(&dir, &cfg).unwrap();
        assert_eq!(load_from(&dir), cfg);
        let _ = fs::remove_dir_all(&dir);
    }
}
