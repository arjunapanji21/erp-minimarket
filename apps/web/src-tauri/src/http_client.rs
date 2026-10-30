//! HTTP POST dari proses native (bukan WebView) — bypass CORS.
//! Diperlukan untuk Google Apps Script Web App: browser `fetch` ke
//! `script.google.com` sering gagal ("Failed to fetch") karena preflight/
//! redirect ke `script.googleusercontent.com` tanpa CORS.
//!
//! Redirect 301/302/303/307/308 diikuti dengan **POST ulang** (body sama),
//! karena client HTTP default sering mengubah POST→GET dan merusak HMAC.

use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpPostResult {
    pub status: u16,
    pub body: String,
    pub final_url: String,
}

fn is_allowed_url(raw: &str) -> Result<url::Url, String> {
    let parsed = url::Url::parse(raw).map_err(|e| format!("URL tidak valid: {e}"))?;
    match parsed.scheme() {
        "https" | "http" => Ok(parsed),
        other => Err(format!("Skema tidak diizinkan: {other}")),
    }
}

fn resolve_redirect(base: &url::Url, location: &str) -> Result<url::Url, String> {
    base.join(location)
        .or_else(|_| url::Url::parse(location))
        .map_err(|e| format!("Location redirect tidak valid: {e}"))
}

/// POST teks (JSON sebagai text/plain) dengan follow-redirect yang mempertahankan method.
#[tauri::command]
pub fn http_post_text(
    url: String,
    body: String,
    content_type: Option<String>,
) -> Result<HttpPostResult, String> {
    let ct = content_type
        .unwrap_or_else(|| "text/plain;charset=utf-8".to_string());
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(std::time::Duration::from_secs(15))
        .timeout_read(std::time::Duration::from_secs(120))
        .redirects(0)
        .build();

    let mut current = is_allowed_url(url.trim())?;
    for _ in 0..10 {
        let response = match agent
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
                    body: text,
                    final_url: current.to_string(),
                });
            }
            Err(e) => {
                return Err(format!(
                    "Gagal menghubungi relay cloud ({current}): {e}"
                ));
            }
        };

        let status = response.status();
        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            let loc = response
                .header("Location")
                .ok_or_else(|| format!("HTTP {status} tanpa header Location"))?
                .to_string();
            current = resolve_redirect(&current, &loc)?;
            continue;
        }

        let text = response
            .into_string()
            .map_err(|e| format!("Respons relay tidak terbaca: {e}"))?;
        return Ok(HttpPostResult {
            status,
            body: text,
            final_url: current.to_string(),
        });
    }

    Err("Terlalu banyak redirect dari relay cloud".into())
}
