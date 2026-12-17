//! Cek & Perbaiki "Akses LAN" (PC master Windows): kasir hanya bisa terhubung bila jaringan
//! Windows bertipe Private/Domain dan aturan firewall TCP 8787 (dibuat installer) masih ada.
//! Ping tetap dijawab walau port diblokir — itu sebabnya kasus Des 2026 sulit dikenali.

use base64::Engine as _;
use serde::Serialize;
use std::process::{Command, Stdio};

/// Same name as `KIT_FW_RULE` in `windows/installer-hooks.nsh`.
pub(crate) const RULE_NAME: &str = "LUNAKERAS ERP API (LAN 8787)";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LanFirewallStatus {
    /// false = not Windows or PowerShell unavailable (UI skips the step).
    pub supported: bool,
    pub rule_exists: bool,
    /// Connected networks whose Windows category is Public (port 8787 is closed there).
    pub public_networks: Vec<String>,
    pub detail: String,
}

fn status_script() -> String {
    format!(
        "$r = [bool](Get-NetFirewallRule -DisplayName '{RULE_NAME}' -ErrorAction SilentlyContinue | Where-Object {{ $_.Enabled -eq 'True' -and $_.Direction -eq 'Inbound' -and $_.Action -eq 'Allow' }}); \
         $p = @(Get-NetConnectionProfile -ErrorAction SilentlyContinue | Where-Object {{ $_.NetworkCategory -eq 'Public' }} | ForEach-Object {{ [string]$_.Name }}); \
         @{{ ruleExists = $r; publicNetworks = $p }} | ConvertTo-Json -Compress"
    )
}

/// Elevated script: add the rule when missing and switch Public networks to Private.
fn fix_script() -> String {
    format!(
        "if (-not (Get-NetFirewallRule -DisplayName '{RULE_NAME}' -ErrorAction SilentlyContinue)) {{ \
           New-NetFirewallRule -DisplayName '{RULE_NAME}' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8787 -Profile Private,Domain | Out-Null }} \
         else {{ Enable-NetFirewallRule -DisplayName '{RULE_NAME}' }}; \
         Get-NetConnectionProfile | Where-Object {{ $_.NetworkCategory -eq 'Public' }} | Set-NetConnectionProfile -NetworkCategory Private"
    )
}

/// PowerShell `-EncodedCommand` = base64 of UTF-16LE (no quoting problems with nested commands).
pub(crate) fn encode_ps(script: &str) -> String {
    let bytes: Vec<u8> = script.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

pub(crate) fn parse_status(stdout: &str) -> Result<LanFirewallStatus, String> {
    let value: serde_json::Value = serde_json::from_str(stdout.trim()).map_err(|e| format!("output tidak terbaca: {e}"))?;
    let rule_exists = value.get("ruleExists").and_then(|v| v.as_bool()).unwrap_or(false);
    // ConvertTo-Json turns a one-item array into a plain string.
    let public_networks = match value.get("publicNetworks") {
        Some(serde_json::Value::Array(items)) => items.iter().filter_map(|v| v.as_str().map(str::to_string)).collect(),
        Some(serde_json::Value::String(name)) => vec![name.clone()],
        _ => Vec::new(),
    };
    Ok(LanFirewallStatus { supported: true, rule_exists, public_networks, detail: String::new() })
}

fn unsupported(detail: &str) -> LanFirewallStatus {
    LanFirewallStatus { supported: false, rule_exists: false, public_networks: Vec::new(), detail: detail.to_string() }
}

#[tauri::command]
pub fn lan_firewall_status() -> LanFirewallStatus {
    if !cfg!(windows) {
        return unsupported("hanya Windows");
    }
    let mut cmd = Command::new("powershell");
    crate::hide_console(&mut cmd);
    let output = cmd
        .args(["-NoProfile", "-NonInteractive", "-EncodedCommand", &encode_ps(&status_script())])
        .stdin(Stdio::null())
        .output();
    match output {
        Ok(out) if out.status.success() => {
            parse_status(&String::from_utf8_lossy(&out.stdout)).unwrap_or_else(|e| unsupported(&e))
        }
        Ok(out) => unsupported(String::from_utf8_lossy(&out.stderr).trim()),
        Err(error) => unsupported(&error.to_string()),
    }
}

/// Opens the Windows UAC prompt; the owner must approve. Returns the status afterwards.
#[tauri::command]
pub fn lan_firewall_fix() -> Result<LanFirewallStatus, String> {
    if !cfg!(windows) {
        return Err("Perbaikan firewall hanya tersedia di Windows".into());
    }
    let inner = encode_ps(&fix_script());
    let launcher = format!(
        "Start-Process powershell -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','{inner}'"
    );
    let mut cmd = Command::new("powershell");
    crate::hide_console(&mut cmd);
    let out = cmd
        .args(["-NoProfile", "-NonInteractive", "-EncodedCommand", &encode_ps(&launcher)])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        // Most often: the UAC prompt was declined.
        return Err("Izin administrator ditolak atau gagal — perbaikan firewall dibatalkan".into());
    }
    log::info!("Akses LAN: aturan firewall/profil jaringan diperbaiki lewat UAC");
    Ok(lan_firewall_status())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_powershell_json_variants() {
        let many = parse_status(r#"{"ruleExists":true,"publicNetworks":["Toko","Wi-Fi"]}"#).unwrap();
        assert!(many.rule_exists);
        assert_eq!(many.public_networks, vec!["Toko".to_string(), "Wi-Fi".to_string()]);
        let one = parse_status(r#"{"ruleExists":false,"publicNetworks":"Network 2"}"#).unwrap();
        assert!(!one.rule_exists);
        assert_eq!(one.public_networks, vec!["Network 2".to_string()]);
        let none = parse_status(r#"{"ruleExists":true,"publicNetworks":[]}"#).unwrap();
        assert!(none.public_networks.is_empty());
        assert!(parse_status("bukan json").is_err());
    }

    #[test]
    fn encoded_command_is_utf16le_base64() {
        // "a" → 0x61 0x00 → "YQA="
        assert_eq!(encode_ps("a"), "YQA=");
        assert!(status_script().contains(RULE_NAME));
        assert!(fix_script().contains("-LocalPort 8787 -Profile Private,Domain"));
    }
}
