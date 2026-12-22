use base64::Engine;
use reqwest::{
    header::{HeaderMap, HeaderValue, AUTHORIZATION, COOKIE, ORIGIN, REFERER, SET_COOKIE},
    multipart::Form,
    Client, Method, RequestBuilder, StatusCode, Url,
};

use crate::error::{BackendError, BackendResult};

pub fn normalize_server_url(server_url: &str, default_scheme: &str) -> String {
    let mut result = if server_url.starts_with("http://") || server_url.starts_with("https://") {
        server_url.trim_end_matches('/').to_string()
    } else {
        format!("{}{}", default_scheme, server_url.trim_end_matches('/'))
    };
    // Strip /api/v2 suffix (only trailing occurrence)
    if result.ends_with("/api/v2") {
        result.truncate(result.len() - 7);
    }
    result
}

/// Validate that a server URL has a proper http or https scheme.
/// If the URL already has a scheme (contains `://`), it is parsed directly and
/// validated to be `http` or `https`. If no scheme is present, `http://` is
/// prepended before parsing.
pub fn validate_server_url_format(url: &str) -> bool {
    if url.contains("://") {
        match Url::parse(url) {
            Ok(parsed) => parsed.scheme() == "http" || parsed.scheme() == "https",
            Err(_) => false,
        }
    } else {
        let with_scheme = format!("http://{}", url);
        Url::parse(&with_scheme).is_ok()
    }
}

/// Build a qBittorrent login URL from a base server URL.
/// Normalizes the URL first (defaulting to https), then appends `/api/v2/auth/login`.
#[cfg(test)]
pub fn build_login_url(base_url: &str) -> String {
    let normalized = normalize_server_url(base_url, "https://");
    format!("{}/api/v2/auth/login", normalized)
}

/// Compare two server URLs for equality after normalizing both.
#[cfg(test)]
pub fn urls_are_equal(url1: &str, url2: &str) -> bool {
    normalize_server_url(url1, "https://") == normalize_server_url(url2, "https://")
}

/// Check if an error message string indicates a network-level failure.
/// Matches case-insensitively against common network error keywords.
pub fn is_network_error(error: &str) -> bool {
    crate::error::is_network_error_message(error)
}

fn qb_server_origin(base_url: &str) -> BackendResult<String> {
    let normalized = normalize_server_url(base_url, "https://");
    let parsed =
        Url::parse(&normalized).map_err(|_| BackendError::new("Invalid qBittorrent server URL"))?;
    let host = parsed
        .host_str()
        .ok_or_else(|| BackendError::new("qBittorrent server URL is missing a host"))?;

    let mut origin = format!("{}://{}", parsed.scheme(), host);
    if let Some(port) = parsed.port() {
        origin.push_str(&format!(":{}", port));
    }

    Ok(origin)
}

pub(crate) fn qb_auth_headers(base_url: &str, cookie: &str) -> BackendResult<HeaderMap> {
    let origin = qb_server_origin(base_url)?;
    let referer = format!("{}/", origin);
    let mut headers = HeaderMap::new();

    let mut cookie_value = HeaderValue::from_str(cookie)
        .map_err(|_| BackendError::new("Invalid qBittorrent cookie header"))?;
    let mut origin_value = HeaderValue::from_str(&origin)
        .map_err(|_| BackendError::new("Invalid qBittorrent origin header"))?;
    let mut referer_value = HeaderValue::from_str(&referer)
        .map_err(|_| BackendError::new("Invalid qBittorrent referer header"))?;

    cookie_value.set_sensitive(true);
    origin_value.set_sensitive(true);
    referer_value.set_sensitive(true);
    headers.insert(COOKIE, cookie_value);
    headers.insert(ORIGIN, origin_value);
    headers.insert(REFERER, referer_value);

    Ok(headers)
}

fn qb_authenticated_request(
    client: &Client,
    method: Method,
    url: String,
    base_url: &str,
    cookie: &str,
) -> BackendResult<RequestBuilder> {
    Ok(client
        .request(method, url)
        .headers(qb_auth_headers(base_url, cookie)?))
}

/// Every client that talks to qBittorrent must start here so login and later
/// requests agree on TLS verification.
fn client_builder(allow_invalid_certs: bool) -> reqwest::ClientBuilder {
    Client::builder().danger_accept_invalid_certs(allow_invalid_certs)
}

/// Authenticate against a qBittorrent server and return an HTTP client
/// suitable for steady-state requests plus a session cookie string.
///
/// # Authentication modes
///
/// - **API key** (`api_key = Some(_)`): builds a `reqwest::Client` whose
///   `default_headers` carry `Authorization: Bearer <key>`. No login
///   POST is performed and the returned cookie is the empty string.
///
/// - **Username + password** (`api_key = None`): POSTs the credentials to
///   `/api/v2/auth/login`. On 2xx, all session/proxy cookie name-value pairs
///   from `Set-Cookie` are extracted and returned alongside a fresh
///   `reqwest::Client`. On
///   non-2xx, retries with HTTP Basic auth against `/api/v2/app/version`
///   (used by some reverse-proxy setups). When the proxy issues a cookie the
///   client is plain and the cookie is returned; otherwise the
///   client carries an `Authorization: Basic …` default header.
///
/// # Scheme fallback
///
/// When `url.scheme()` is empty (i.e. no explicit `http://` or `https://`),
/// the function attempts HTTPS first and only falls back to HTTP if the
/// HTTPS attempt fails with a network-level error other than a rejected
/// certificate, which is returned as is so credentials never reach a host that
/// failed its identity check. The fallback logs a warning when credentials are
/// sent over plaintext HTTP.
///
/// `allow_invalid_certs` disables TLS certificate verification.
pub async fn qbittorrent_login(
    url: &Url,
    allow_http_fallback: bool,
    api_key: Option<&str>,
    username: &str,
    password: &str,
    allow_invalid_certs: bool,
) -> BackendResult<(Client, String, String)> {
    const LOGIN_TIMEOUT_SECS: u64 = 10;
    const REQUEST_TIMEOUT_SECS: u64 = 30;
    const REQUEST_TIMEOUT: std::time::Duration =
        std::time::Duration::from_secs(REQUEST_TIMEOUT_SECS);
    const LOGIN_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(LOGIN_TIMEOUT_SECS);

    // API key path: no login POST, just build a bearer-auth client.
    if let Some(key) = api_key.map(str::trim).filter(|key| !key.is_empty()) {
        log::info!("Using API key authentication");
        let (client, base_url, used_http_fallback) = if allow_http_fallback {
            match build_api_key_client_for_scheme(
                url,
                "https",
                key,
                REQUEST_TIMEOUT,
                allow_invalid_certs,
            )
            .await
            {
                Ok((client, base_url)) => (client, base_url, false),
                Err(err) if err.is_network_error() && !err.is_certificate_error() => {
                    log::warn!("HTTPS API-key probe failed, falling back to HTTP");
                    let (client, base_url) = build_api_key_client_for_scheme(
                        url,
                        "http",
                        key,
                        REQUEST_TIMEOUT,
                        allow_invalid_certs,
                    )
                    .await?;
                    (client, base_url, true)
                }
                Err(err) => return Err(err),
            }
        } else {
            let scheme = url.scheme();
            let (client, base_url) = build_api_key_client_for_scheme(
                url,
                scheme,
                key,
                REQUEST_TIMEOUT,
                allow_invalid_certs,
            )
            .await?;
            (client, base_url, scheme.eq_ignore_ascii_case("http"))
        };
        if used_http_fallback {
            log::warn!("API-key authenticated session established over plaintext HTTP");
        }
        return Ok((client, String::new(), base_url));
    }

    // Username/password path: try login with scheme fallback if needed.
    let (login_outcome, used_http_fallback) = if allow_http_fallback {
        // Try https first
        let https_attempt = attempt_login(
            url,
            "https",
            username,
            password,
            LOGIN_TIMEOUT,
            allow_invalid_certs,
        )
        .await;
        match https_attempt {
            Ok(result) => (result, false),
            Err(err) if err.is_network_error() && !err.is_certificate_error() => {
                // Fall back to http
                log::warn!(
                    "HTTPS login failed, falling back to HTTP (credentials will be sent in plaintext)"
                );
                let http_attempt = attempt_login(
                    url,
                    "http",
                    username,
                    password,
                    LOGIN_TIMEOUT,
                    allow_invalid_certs,
                )
                .await?;
                (http_attempt, true)
            }
            Err(err) => return Err(err),
        }
    } else {
        let scheme = url.scheme();
        let result = attempt_login(
            url,
            scheme,
            username,
            password,
            LOGIN_TIMEOUT,
            allow_invalid_certs,
        )
        .await?;
        (result, scheme.eq_ignore_ascii_case("http"))
    };

    if used_http_fallback {
        log::warn!("Authenticated session established over plaintext HTTP");
    }

    // Build the steady-state authenticated client. If the login outcome
    // requires Authorization headers baked in (API key or Basic auth without
    // SID), propagate them via default_headers.
    let mut builder = client_builder(allow_invalid_certs).timeout(REQUEST_TIMEOUT);
    if let Some(extra) = login_outcome.default_headers {
        builder = builder.default_headers(extra);
    }
    let client = builder
        .build()
        .map_err(|_| BackendError::new("Failed to create authenticated HTTP client"))?;

    Ok((client, login_outcome.cookie, login_outcome.base_url))
}

/// Outcome of a login attempt that may need Authorization headers
/// propagated to the steady-state client.
struct LoginOutcome {
    /// Session cookie string to attach to subsequent requests (may be empty).
    cookie: String,
    /// Optional default headers (e.g. `Authorization: Bearer …` or `Basic …`)
    /// to bake into the long-lived HTTP client.
    default_headers: Option<HeaderMap>,
    /// Effective base URL used for the successful authentication attempt.
    base_url: String,
}

pub(crate) fn is_successful_cookie_less_login(status: StatusCode, body: &str) -> bool {
    body.trim() == "Ok." || (status == StatusCode::NO_CONTENT && body.trim().is_empty())
}

/// Convert all response `Set-Cookie` headers into the value for a subsequent
/// `Cookie` request header. qBittorrent 5.2+ appends the WebUI port to its
/// session cookie name (for example `QBT_SID_8080`) and also supports custom
/// cookie names, so authentication must not require the legacy `SID` name.
pub(crate) fn extract_response_cookies(headers: &HeaderMap) -> Option<String> {
    let cookies = headers
        .get_all(SET_COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .filter_map(|value| value.split(';').next())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .collect::<Vec<_>>();

    (!cookies.is_empty()).then(|| cookies.join("; "))
}

fn canonical_base_url(url: &Url) -> String {
    url.as_str().trim_end_matches('/').to_string()
}

async fn build_api_key_client_for_scheme(
    base: &Url,
    scheme: &str,
    key: &str,
    request_timeout: std::time::Duration,
    allow_invalid_certs: bool,
) -> BackendResult<(Client, String)> {
    let mut resolved = base.clone();
    resolved
        .set_scheme(scheme)
        .map_err(|_| BackendError::new("Invalid URL scheme"))?;
    if resolved.path().is_empty() {
        resolved.set_path("/");
    }
    let base_url = canonical_base_url(&resolved);

    let mut headers = HeaderMap::new();
    let auth_value = format!("Bearer {}", key);
    let mut header_value = HeaderValue::from_str(&auth_value)
        .map_err(|_| BackendError::new("Invalid API key header value"))?;
    header_value.set_sensitive(true);
    headers.insert(AUTHORIZATION, header_value);
    let client = client_builder(allow_invalid_certs)
        .timeout(request_timeout)
        .default_headers(headers)
        .build()
        .map_err(|_| BackendError::new("Failed to create API-key HTTP client"))?;

    let probe_url = format!("{}api/v2/app/version", resolved);
    client.get(probe_url).send().await?;

    Ok((client, base_url))
}

/// Attempt a single username/password login against the given scheme.
///
/// On a non-2xx auth login, falls back to a Basic-auth probe of
/// `/api/v2/app/version` to support reverse-proxy deployments that
/// authenticate the connection itself.
async fn attempt_login(
    base: &Url,
    scheme: &str,
    username: &str,
    password: &str,
    login_timeout: std::time::Duration,
    allow_invalid_certs: bool,
) -> BackendResult<LoginOutcome> {
    let mut resolved = base.clone();
    resolved
        .set_scheme(scheme)
        .map_err(|_| BackendError::new("Invalid URL scheme"))?;
    // Ensure path is at least root
    if resolved.path().is_empty() {
        resolved.set_path("/");
    }
    let base_url = canonical_base_url(&resolved);

    let login_url = format!("{}api/v2/auth/login", resolved);
    log::info!("Attempting qBittorrent login");

    let login_client = client_builder(allow_invalid_certs)
        .timeout(login_timeout)
        .build()
        .map_err(|_| BackendError::new("Failed to create login HTTP client"))?;

    let response = login_client
        .post(&login_url)
        .form(&[("username", username), ("password", password)])
        .send()
        .await?;

    let status = response.status();

    if status.is_success() {
        // Extract cookies before consuming the body. The session cookie name is
        // server-defined and must be replayed exactly as returned.
        let session_cookie = extract_response_cookies(response.headers());

        let bytes = response
            .bytes()
            .await
            .map_err(|_| BackendError::new("Failed to read login response"))?;

        let body_text = String::from_utf8_lossy(&bytes);
        log::info!("Login response status: {status}");

        match session_cookie {
            Some(cookie) => {
                log::info!("Login successful, session cookie acquired");
                Ok(LoginOutcome {
                    cookie,
                    default_headers: None,
                    base_url,
                })
            }
            _ => {
                if !is_successful_cookie_less_login(status, &body_text) {
                    return Err(BackendError::auth(format!(
                        "Unauthorized login (HTTP {}). Check your credentials.",
                        status.as_u16()
                    )));
                }
                // qBittorrent may omit a cookie when WebUI authentication is bypassed for the
                // caller's address. Older versions return 200 + "Ok." while newer versions
                // can return 204 with an empty body. Subsequent requests are authorized by
                // the same bypass rule, so an empty cookie is expected in both cases.
                log::warn!("Login succeeded without a session cookie");
                Ok(LoginOutcome {
                    cookie: String::new(),
                    default_headers: None,
                    base_url,
                })
            }
        }
    } else {
        // Non-2xx: try Basic-auth probe against app/version in case a reverse proxy
        // is in front of qBittorrent.
        log::warn!("Login POST returned {status}; probing Basic auth");
        try_basic_auth_probe(
            &resolved,
            username,
            password,
            login_timeout,
            allow_invalid_certs,
        )
        .await
    }
}

/// Attempt a Basic-auth GET against `/api/v2/app/version` to recover from a
/// failed login POST — supports reverse-proxy auth setups.
async fn try_basic_auth_probe(
    resolved: &Url,
    username: &str,
    password: &str,
    login_timeout: std::time::Duration,
    allow_invalid_certs: bool,
) -> BackendResult<LoginOutcome> {
    let version_url = format!("{}api/v2/app/version", resolved);
    let base_url = canonical_base_url(resolved);
    let basic = format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD
            .encode(format!("{}:{}", username, password).as_bytes())
    );
    let mut header_value = HeaderValue::from_str(&basic)
        .map_err(|_| BackendError::new("Invalid Basic auth header"))?;
    let mut headers = HeaderMap::new();
    header_value.set_sensitive(true);
    headers.insert(AUTHORIZATION, header_value);

    let client = client_builder(allow_invalid_certs)
        .timeout(login_timeout)
        .default_headers(headers.clone())
        .build()
        .map_err(|_| BackendError::new("Failed to build Basic-auth probe client"))?;

    let response = client.get(&version_url).send().await?;
    let status = response.status();

    if !status.is_success() {
        return Err(BackendError::http(status.as_u16()));
    }

    // 2xx: did the proxy or qBittorrent also issue cookies?
    let session_cookie = extract_response_cookies(response.headers());

    match session_cookie {
        Some(cookie) => Ok(LoginOutcome {
            cookie,
            default_headers: None,
            base_url,
        }),
        None => Ok(LoginOutcome {
            // No cookie — downstream clients should attach Authorization header
            // to every request.
            cookie: String::new(),
            default_headers: Some(headers),
            base_url,
        }),
    }
}

pub async fn qb_get(
    client: &Client,
    base_url: &str,
    cookie: &str,
    path: &str,
) -> BackendResult<serde_json::Value> {
    let url = format!("{}{}", normalize_server_url(base_url, "https://"), path);
    let response = qb_authenticated_request(client, Method::GET, url, base_url, cookie)?
        .send()
        .await?;

    parse_response(response).await
}

/// The caller bounds the wait for headers and each chunk independently.
/// Never return arbitrary server error bodies to the renderer.
pub async fn qb_download_file(
    client: &Client,
    base_url: &str,
    cookie: &str,
    hash: &str,
    index: u32,
) -> Result<reqwest::Response, &'static str> {
    let url = format!(
        "{}/api/v2/torrents/downloadFile",
        normalize_server_url(base_url, "https://")
    );
    let mut response = qb_authenticated_request(client, Method::GET, url, base_url, cookie)
        .map_err(|_| "download_failed")?
        .query(&[("hash", hash), ("file", &index.to_string())])
        // Override the session client's total timeout for large files.
        .timeout(std::time::Duration::MAX)
        .send()
        .await
        .map_err(|_| "download_failed")?;
    match response.status() {
        StatusCode::OK => Ok(response),
        StatusCode::NOT_FOUND => Err("torrent_not_found"),
        StatusCode::CONFLICT => {
            let mut reason = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(|_| "download_failed")? {
                if reason.len() + chunk.len() > 256 {
                    return Err("download_failed");
                }
                reason.extend_from_slice(&chunk);
            }
            Err(match reason.trim_ascii() {
                b"Torrent metadata not available" => "metadata_unavailable",
                b"File not fully downloaded" => "file_incomplete",
                _ => "file_unavailable",
            })
        }
        _ => Err("download_failed"),
    }
}

/// Free bytes on the server volume holding `path`. `None` means qBittorrent
/// could not determine it (it answers -1), which is not the same as a full disk.
pub async fn qb_get_free_space_at_path(
    client: &Client,
    base_url: &str,
    cookie: &str,
    path: &str,
) -> BackendResult<Option<u64>> {
    let url = format!(
        "{}/api/v2/app/getFreeSpaceAtPath",
        normalize_server_url(base_url, "https://")
    );
    let response = qb_authenticated_request(client, Method::GET, url, base_url, cookie)?
        .query(&[("path", path)])
        .send()
        .await?;
    let status = response.status();
    if !status.is_success() {
        return Err(BackendError::http(status.as_u16()));
    }
    match response.text().await?.trim().parse::<i64>() {
        Ok(-1) => Ok(None),
        Ok(bytes) if bytes >= 0 => Ok(Some(bytes as u64)),
        _ => Err(BackendError::invalid_response(
            "Invalid free space response",
        )),
    }
}

/// Torrent setters return an empty body or "Ok.". A 200 alone can also carry a rejection.
pub fn torrent_action_succeeded(response: &serde_json::Value) -> bool {
    match response {
        serde_json::Value::Null => true,
        serde_json::Value::String(s) => matches!(s.trim(), "" | "Ok."),
        _ => false,
    }
}

pub async fn qb_post_form(
    client: &Client,
    base_url: &str,
    cookie: &str,
    path: &str,
    params: &[(&str, &str)],
) -> BackendResult<serde_json::Value> {
    let url = format!("{}{}", normalize_server_url(base_url, "https://"), path);
    let response = qb_authenticated_request(client, Method::POST, url, base_url, cookie)?
        .form(params)
        .send()
        .await?;

    parse_response(response).await
}

pub async fn qb_post_multipart(
    client: &Client,
    base_url: &str,
    cookie: &str,
    path: &str,
    form: Form,
) -> BackendResult<serde_json::Value> {
    let url = format!("{}{}", normalize_server_url(base_url, "https://"), path);
    let response = qb_authenticated_request(client, Method::POST, url, base_url, cookie)?
        .multipart(form)
        .send()
        .await?;

    parse_response(response).await
}

async fn parse_response(response: reqwest::Response) -> BackendResult<serde_json::Value> {
    let status = response.status();
    if !status.is_success() {
        return Err(BackendError::http(status.as_u16()));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|_| BackendError::new("Failed to read response"))?;
    if bytes.is_empty() {
        return Ok(serde_json::Value::Null);
    }

    match serde_json::from_slice(&bytes) {
        Ok(value) => Ok(value),
        Err(_) => Ok(serde_json::Value::String(
            String::from_utf8_lossy(&bytes).trim().to_string(),
        )),
    }
}

/// Probe result containing HTTP status code and response data.
/// Used for capability detection to distinguish 404/405 from other errors.
pub struct ProbeResponse {
    pub status_code: u16,
    pub data: serde_json::Value,
}

/// Return the status code and, for successful probes only, the response data.
/// Does NOT error on non-2xx responses - callers inspect status_code to determine outcome.
pub async fn qb_probe(
    client: &Client,
    base_url: &str,
    cookie: &str,
    path: &str,
) -> BackendResult<ProbeResponse> {
    let url = format!("{}{}", normalize_server_url(base_url, "https://"), path);
    let response = qb_authenticated_request(client, Method::GET, url, base_url, cookie)?
        .send()
        .await?;

    let status_code = response.status().as_u16();
    let data = if response.status().is_success() {
        parse_response(response).await?
    } else {
        serde_json::Value::Null
    };

    Ok(ProbeResponse { status_code, data })
}

/// Fetch sync maindata from the qBittorrent sync endpoint.
/// Returns `BackendError::Http` on non-2xx responses (including 304 Not Modified).
/// Returns `BackendError::InvalidResponse` when the response JSON is missing the 'rid' field.
pub async fn qb_sync_maindata(
    client: &Client,
    base_url: &str,
    cookie: &str,
    rid: Option<u64>,
) -> BackendResult<(u64, serde_json::Value)> {
    let mut url = format!(
        "{}/api/v2/sync/maindata",
        normalize_server_url(base_url, "https://")
    );
    if let Some(r) = rid {
        url.push_str(&format!("?rid={}", r));
    }

    let response = qb_authenticated_request(client, Method::GET, url, base_url, cookie)?
        .send()
        .await?;

    let status = response.status();
    if !status.is_success() {
        return Err(BackendError::http(status.as_u16()));
    }

    let bytes = response
        .bytes()
        .await
        .map_err(|_| BackendError::new("Failed to read response"))?;

    if bytes.is_empty() {
        return Err(BackendError::invalid_response(
            "empty response from sync maindata",
        ));
    }

    let mut data = serde_json::from_slice::<serde_json::Value>(&bytes)?;
    if let Some(state) = data.get_mut("server_state") {
        crate::dto::normalize_server_state(state);
    }

    let new_rid = data.get("rid").and_then(|v| v.as_u64()).ok_or_else(|| {
        BackendError::invalid_response("missing 'rid' field in sync maindata response")
    })?;

    Ok((new_rid, data))
}

/// Fetch RSS items from the qBittorrent RSS endpoint.
pub async fn qb_get_rss_items(
    client: &Client,
    base_url: &str,
    cookie: &str,
) -> BackendResult<serde_json::Value> {
    qb_get(client, base_url, cookie, "/api/v2/rss/items").await
}

/// Fetch RSS rules from the qBittorrent RSS rules endpoint.
pub async fn qb_get_rss_rules(
    client: &Client,
    base_url: &str,
    cookie: &str,
) -> BackendResult<Vec<crate::RssRuleDto>> {
    let raw = qb_get(client, base_url, cookie, "/api/v2/rss/rules").await?;
    crate::parse_rss_rules(&raw)
}

/// Add an RSS feed. `path` is the destination folder path (use empty string for root).
pub async fn qb_add_rss_feed(
    client: &Client,
    base_url: &str,
    cookie: &str,
    url: &str,
    path: &str,
) -> BackendResult<serde_json::Value> {
    qb_post_form(
        client,
        base_url,
        cookie,
        "/api/v2/rss/addFeed",
        &[("url", url), ("path", path)],
    )
    .await
}

/// Change the URL of an existing RSS feed identified by `path`.
pub async fn qb_set_rss_feed_url(
    client: &Client,
    base_url: &str,
    cookie: &str,
    path: &str,
    url: &str,
) -> BackendResult<serde_json::Value> {
    qb_post_form(
        client,
        base_url,
        cookie,
        "/api/v2/rss/setFeedURL",
        &[("path", path), ("url", url)],
    )
    .await
}

/// Remove an RSS item (feed or folder) identified by `path`.
pub async fn qb_remove_rss_item(
    client: &Client,
    base_url: &str,
    cookie: &str,
    path: &str,
) -> BackendResult<serde_json::Value> {
    qb_post_form(
        client,
        base_url,
        cookie,
        "/api/v2/rss/removeItem",
        &[("path", path)],
    )
    .await
}

// Validate the document without round-tripping it through the rule DTOs,
// which omit server-specific fields.
fn validate_rss_rules_json(bytes: &[u8]) -> BackendResult<()> {
    match serde_json::from_slice::<serde_json::Value>(bytes) {
        Ok(serde_json::Value::Object(_)) => Ok(()),
        _ => Err(BackendError::invalid_response("Invalid RSS rules JSON")),
    }
}

pub async fn qb_export_rss_rules(
    client: &Client,
    base_url: &str,
    cookie: &str,
) -> BackendResult<Vec<u8>> {
    let url = format!(
        "{}/api/v2/rss/exportRules",
        normalize_server_url(base_url, "https://")
    );
    let response = qb_authenticated_request(client, Method::GET, url, base_url, cookie)?
        .send()
        .await?;
    if !response.status().is_success() {
        return Err(BackendError::http(response.status().as_u16()));
    }
    let bytes = response.bytes().await?;
    validate_rss_rules_json(&bytes)?;
    Ok(bytes.to_vec())
}

pub async fn qb_import_rss_rules(
    client: &Client,
    base_url: &str,
    cookie: &str,
    bytes: Vec<u8>,
) -> BackendResult<()> {
    validate_rss_rules_json(&bytes)?;
    let file = reqwest::multipart::Part::bytes(bytes)
        .file_name("rules.json")
        .mime_str("application/json")?;
    qb_post_multipart(
        client,
        base_url,
        cookie,
        "/api/v2/rss/importRules",
        Form::new().part("file", file),
    )
    .await?;
    Ok(())
}

/// Create or update an RSS auto-download rule. `rule_def` must be a JSON string.
pub async fn qb_set_rss_rule(
    client: &Client,
    base_url: &str,
    cookie: &str,
    rule_name: &str,
    rule_def: &str,
) -> BackendResult<serde_json::Value> {
    qb_post_form(
        client,
        base_url,
        cookie,
        "/api/v2/rss/setRule",
        &[("ruleName", rule_name), ("ruleDef", rule_def)],
    )
    .await
}

/// Rename an RSS auto-download rule.
pub async fn qb_rename_rss_rule(
    client: &Client,
    base_url: &str,
    cookie: &str,
    rule_name: &str,
    new_rule_name: &str,
) -> BackendResult<serde_json::Value> {
    qb_post_form(
        client,
        base_url,
        cookie,
        "/api/v2/rss/renameRule",
        &[("ruleName", rule_name), ("newRuleName", new_rule_name)],
    )
    .await
}

/// qBittorrent also returns 200 for a no-op, so check both sides of the write.
pub async fn qb_clone_rss_rule(
    client: &Client,
    base_url: &str,
    cookie: &str,
    source_name: &str,
    clone_name: &str,
) -> BackendResult<()> {
    let clone_name = clone_name.trim();
    if source_name.trim().is_empty() || clone_name.is_empty() {
        return Err(BackendError::new("RSS rule names cannot be blank"));
    }

    let rules = qb_get_rss_rules(client, base_url, cookie).await?;
    if !rules.iter().any(|rule| rule.name == source_name) {
        return Err(BackendError::new(
            "Source RSS rule no longer exists. Refresh the rules.",
        ));
    }
    if rules.iter().any(|rule| rule.name == clone_name) {
        return Err(BackendError::new(
            "RSS rule already exists. Choose a different name.",
        ));
    }

    qb_post_form(
        client,
        base_url,
        cookie,
        "/api/v2/rss/cloneRule",
        &[("sourceName", source_name), ("cloneName", clone_name)],
    )
    .await?;

    let rules = qb_get_rss_rules(client, base_url, cookie).await?;
    if !rules.iter().any(|rule| rule.name == clone_name) {
        return Err(BackendError::invalid_response(
            "Cloned RSS rule was not found. Refresh the rules and try again.",
        ));
    }
    Ok(())
}

/// Remove an RSS auto-download rule.
pub async fn qb_remove_rss_rule(
    client: &Client,
    base_url: &str,
    cookie: &str,
    rule_name: &str,
) -> BackendResult<serde_json::Value> {
    qb_post_form(
        client,
        base_url,
        cookie,
        "/api/v2/rss/removeRule",
        &[("ruleName", rule_name)],
    )
    .await
}
