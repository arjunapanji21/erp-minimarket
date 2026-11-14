//! HTTP POST dari proses native (bukan WebView) — bypass CORS.
//! Diperlukan untuk Google Apps Script Web App: browser `fetch` ke
//! `script.google.com` sering gagal ("Failed to fetch") karena preflight/
//! redirect ke `script.googleusercontent.com` tanpa CORS.
//!
//! Perilaku redirect GAS (penting):
//! 1) POST `/exec` → Google menjawab **302** ke `script.googleusercontent.com/macros/echo?…`
//! 2) Hop kedua harus **GET** (body sudah diterima di hop 1).
//!    Mengulang POST ke URL redirect → **HTTP 405 Method Not Allowed**.
//! Browser/Postman mengubah POST→GET pada 302; klien yang "preserve POST"
//! (ureq default bila kita paksa) justru gagal.

use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpPostResult {
    pub status: u16,
    pub body: String,
    pub final_url: String,
}

/// Host yang boleh dihubungi `http_post_text` (#17): hanya Google Apps Script (+ redirect
/// `*.googleusercontent.com`), plus daftar tambahan dari env `KIT_HTTP_ALLOW_HOSTS`
/// (dipisah koma) untuk relay cloud sendiri. Selain itu → SSRF ke LAN/intranet ditolak.
fn host_allowed(host: &str, extra: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    if host == "script.google.com" || host == "script.googleusercontent.com" || host.ends_with(".googleusercontent.com") {
        return true;
    }
    extra
        .split(',')
        .map(|h| h.trim().trim_end_matches('.').to_ascii_lowercase())
        .any(|h| !h.is_empty() && h == host)
}

fn is_allowed_url(raw: &str) -> Result<url::Url, String> {
    is_allowed_url_with(raw, &std::env::var("KIT_HTTP_ALLOW_HOSTS").unwrap_or_default())
}

fn is_allowed_url_with(raw: &str, extra: &str) -> Result<url::Url, String> {
    let parsed = url::Url::parse(raw).map_err(|e| format!("URL tidak valid: {e}"))?;
    match parsed.scheme() {
        "https" | "http" => {}
        other => return Err(format!("Skema tidak diizinkan: {other}")),
    }
    let host = parsed.host_str().ok_or_else(|| "URL tanpa host".to_string())?;
    if !host_allowed(host, extra) {
        return Err(format!("Host tidak diizinkan: {host}"));
    }
    // Host bawaan Google wajib HTTPS; http hanya untuk host tambahan eksplisit.
    if parsed.scheme() == "http" && (host.ends_with("google.com") || host.ends_with("googleusercontent.com")) {
        return Err("Google Apps Script wajib HTTPS".to_string());
    }
    Ok(parsed)
}

fn resolve_redirect(base: &url::Url, location: &str) -> Result<url::Url, String> {
    base.join(location)
        .or_else(|_| url::Url::parse(location))
        .map_err(|e| format!("Location redirect tidak valid: {e}"))
}

fn looks_like_google_login(body: &str) -> bool {
    let lower = body.to_ascii_lowercase();
    lower.contains("accounts.google.com")
        || lower.contains("signin")
        || (lower.contains("<!doctype html") && lower.contains("google"))
}

/// POST teks (JSON sebagai text/plain). Redirect 302/303 diikuti dengan GET
/// (kontrak Web App GAS); 307/308 mempertahankan POST + body.
#[tauri::command(async)]
pub fn http_post_text(
    url: String,
    body: String,
    content_type: Option<String>,
) -> Result<HttpPostResult, String> {
    // Default tanpa charset: Web App GAS kadang mengosongkan postData bila
    // Content-Type = "…;charset=utf-8" → gejala secret benar tapi bad-signature.
    let ct = content_type.unwrap_or_else(|| "application/json".to_string());
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(std::time::Duration::from_secs(15))
        .timeout_read(std::time::Duration::from_secs(120))
        .redirects(0)
        .user_agent("LUNAKERAS-ERP/1.0 (cloud-publish; desktop)")
        .build();

    let mut current = is_allowed_url(url.trim())?;
    let mut method_post = true;

    for _ in 0..10 {
        let response = if method_post {
            match agent
                .post(current.as_str())
                .set("Content-Type", &ct)
                .set("Accept", "application/json, text/plain, */*")
                .send_string(&body)
            {
                Ok(r) => r,
                Err(ureq::Error::Status(code, r)) => {
                    let text = r.into_string().unwrap_or_default();
                    return Ok(HttpPostResult {
                        status: code,
                        body: annotate_non_json(code, &current, &text),
                        final_url: current.to_string(),
                    });
                }
                Err(e) => {
                    return Err(format!("Gagal menghubungi relay cloud ({current}): {e}"));
                }
            }
        } else {
            match agent
                .get(current.as_str())
                .set("Accept", "application/json, text/plain, */*")
                .call()
            {
                Ok(r) => r,
                Err(ureq::Error::Status(code, r)) => {
                    let text = r.into_string().unwrap_or_default();
                    return Ok(HttpPostResult {
                        status: code,
                        body: annotate_non_json(code, &current, &text),
                        final_url: current.to_string(),
                    });
                }
                Err(e) => {
                    return Err(format!("Gagal menghubungi relay cloud ({current}): {e}"));
                }
            }
        };

        let status = response.status();
        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            let loc = response
                .header("Location")
                .ok_or_else(|| format!("HTTP {status} tanpa header Location"))?
                .to_string();
            // Tujuan redirect juga wajib lolos daftar host (#17).
            current = is_allowed_url(resolve_redirect(&current, &loc)?.as_str())?;
            // GAS memakai 302: hop berikutnya GET. 307/308: tetap POST.
            method_post = matches!(status, 307 | 308);
            continue;
        }

        let text = response
            .into_string()
            .map_err(|e| format!("Respons relay tidak terbaca: {e}"))?;
        return Ok(HttpPostResult {
            status,
            body: annotate_non_json(status, &current, &text),
            final_url: current.to_string(),
        });
    }

    Err("Terlalu banyak redirect dari relay cloud".into())
}

/// Sisipkan petunjuk bila body HTML (login / 404 deployment) agar toast UI lebih jelas.
fn annotate_non_json(status: u16, url: &url::Url, body: &str) -> String {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return body.to_string();
    }
    if trimmed.starts_with('{') || trimmed.starts_with('[') {
        return body.to_string();
    }
    let host = url.host_str().unwrap_or("");
    let hint = if looks_like_google_login(body) {
        "halaman login Google — deploy Web App: Who has access = Anyone (anonymous), Execute as = Me, lalu salin URL /exec versi baru"
    } else if status == 404 || body.to_ascii_lowercase().contains("does not exist") {
        "deployment tidak ditemukan — URL /exec usang atau typo; buat New deployment dan tempel URL baru"
    } else if status == 405 {
        "method tidak diizinkan pada redirect GAS (perlu GET setelah 302)"
    } else if host.contains("google") {
        "respons HTML dari Google (bukan JSON Apps Script)"
    } else {
        "respons bukan JSON"
    };
    format!("/* {hint} */\n{body}")
}

#[cfg(test)]
mod tests {
    use super::is_allowed_url_with;

    #[test]
    fn allowlist_hosts() {
        assert!(is_allowed_url_with("https://script.google.com/macros/s/abc/exec", "").is_ok());
        assert!(is_allowed_url_with("https://script.googleusercontent.com/macros/echo?x=1", "").is_ok());
        assert!(is_allowed_url_with("https://doc-0g-abc.googleusercontent.com/x", "").is_ok());
        assert!(is_allowed_url_with("http://script.google.com/exec", "").is_err());
        assert!(is_allowed_url_with("http://192.168.1.1/admin", "").is_err());
        assert!(is_allowed_url_with("http://127.0.0.1:8787/admin/shutdown", "").is_err());
        assert!(is_allowed_url_with("https://evil.example/", "").is_err());
        assert!(is_allowed_url_with("https://script.google.com.evil.example/", "").is_err());
        assert!(is_allowed_url_with("file:///etc/passwd", "").is_err());
        assert!(is_allowed_url_with("https://relay.toko.id/x", "relay.toko.id").is_ok());
    }
}
