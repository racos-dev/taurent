use qb_core::{
    client as qb_client, client::normalize_server_url, parse_rss_items, BackendError, RssItemDto,
    RssRuleDto, SessionStatus,
};

use crate::session::SessionStateHandle;

#[derive(Clone)]
pub struct SessionRequestContext {
    pub client: reqwest::Client,
    pub base_url: String,
    pub session_cookie: String,
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub supports_pause_resume: bool,
    pub capabilities: qb_core::capability::ResolvedCapabilities,
}

fn log_request_failure(
    request: &SessionRequestContext,
    method: &str,
    route: &str,
    error: &BackendError,
) {
    log::error!(
        "QB {method} {route} failed: server_id={}, generation={}, error={error}",
        request.server_id.as_deref().unwrap_or("<none>"),
        request.session_generation,
    );
}

// RSS commands return BackendError's quoted HTTP reason for renderer conflict handling.
pub(crate) fn rss_failure(
    request: &SessionRequestContext,
    method: &str,
    route: &'static str,
    error: BackendError,
) -> String {
    log_request_failure(request, method, route, &error);
    error.to_string()
}

fn request_failure(
    request: &SessionRequestContext,
    method: &'static str,
    path: &str,
    error: BackendError,
) -> String {
    // Commands use fixed API routes. Only the query contains request data.
    let route = path
        .split(['?', '#'])
        .next()
        .filter(|route| route.starts_with("/api/v2/"))
        .unwrap_or("qBittorrent request");
    log_request_failure(request, method, route, &error);
    match error {
        BackendError::Http { status: 403 } => format!(
            "Protected request {route} was rejected with HTTP 403 Forbidden after login; qBittorrent refused the session cookie or auth headers"
        ),
        BackendError::Http { status } => format!("Request {route} failed with HTTP {status}"),
        _ => format!("Request {route} failed: {error}"),
    }
}

pub(crate) fn response_text(value: &serde_json::Value) -> Option<String> {
    match value {
        serde_json::Value::Null => None,
        serde_json::Value::String(text) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
        serde_json::Value::Number(number) => Some(number.to_string()),
        serde_json::Value::Bool(flag) => Some(flag.to_string()),
        other => {
            let rendered = other.to_string();
            let trimmed = rendered.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::response_text;

    #[test]
    fn response_text_preserves_plain_text_numbers() {
        assert_eq!(
            response_text(&serde_json::json!(2.8)),
            Some("2.8".to_string())
        );
    }

    #[test]
    fn response_text_trims_strings() {
        assert_eq!(
            response_text(&serde_json::json!("  v4.6.1.0  ")),
            Some("v4.6.1.0".to_string())
        );
    }
}

/// Capture request context for a command or background task. Commands pass `&State`,
/// which derefs to the shared handle.
pub fn capture_request_context(
    state: &SessionStateHandle,
) -> Result<SessionRequestContext, String> {
    let session = state.lock().map_err(|err| err.to_string())?;

    if session.get_state().status != SessionStatus::Connected {
        return Err("Not connected to server".to_string());
    }

    let server = session
        .get_state()
        .server
        .as_ref()
        .ok_or_else(|| "No server configured".to_string())?;

    let server_id: Option<String> = Some(server.id.clone());
    let normalized_base_url = normalize_server_url(&server.url, "https://");

    let session_cookie = session
        .get_session_cookie()
        .cloned()
        .ok_or_else(|| "No session cookie - login may have failed".to_string())?;

    let client = session
        .get_http_client()
        .cloned()
        .ok_or_else(|| "HTTP client not available".to_string())?;

    Ok(SessionRequestContext {
        client,
        base_url: normalized_base_url,
        session_cookie,
        session_generation: session.get_state().session_generation,
        server_id,
        supports_pause_resume: session.get_state().supports_pause_resume,
        capabilities: session.get_state().capabilities.clone(),
    })
}

pub async fn qb_get(
    request: &SessionRequestContext,
    path: &str,
) -> Result<serde_json::Value, String> {
    qb_client::qb_get(
        &request.client,
        &request.base_url,
        &request.session_cookie,
        path,
    )
    .await
    .map_err(|err| request_failure(request, "GET", path, err))
}

pub async fn qb_get_free_space_at_path(
    request: &SessionRequestContext,
    path: &str,
) -> Result<Option<u64>, String> {
    if !request.capabilities.supports_free_space_at_path {
        return Err("This server does not report free space for a path".into());
    }
    qb_client::qb_get_free_space_at_path(
        &request.client,
        &request.base_url,
        &request.session_cookie,
        path,
    )
    .await
    .map_err(|err| request_failure(request, "GET", "/api/v2/app/getFreeSpaceAtPath", err))
}

pub async fn qb_post(
    request: &SessionRequestContext,
    path: &str,
    params: &[(&str, &str)],
) -> Result<serde_json::Value, String> {
    qb_client::qb_post_form(
        &request.client,
        &request.base_url,
        &request.session_cookie,
        path,
        params,
    )
    .await
    .map_err(|err| request_failure(request, "POST", path, err))
}

pub async fn qb_post_multipart(
    request: &SessionRequestContext,
    path: &str,
    form: reqwest::multipart::Form,
) -> Result<serde_json::Value, String> {
    qb_client::qb_post_multipart(
        &request.client,
        &request.base_url,
        &request.session_cookie,
        path,
        form,
    )
    .await
    .map_err(|err| request_failure(request, "POST multipart", path, err))
}

/// Core sync maindata HTTP logic, accepting an already-captured request context.
///
/// Handles the HTTP call and the HTTP-403 stale-cookie recovery path.
/// The caller is responsible for providing a valid, connected session context.
///
/// **Boundary ownership (T144):** this function returns the raw `serde_json::Value`
/// payload. The hardened validator (`SyncDelta::parse` in
/// `qb-core::sync::accumulator`) validates it downstream in
/// `MaindataAccumulator::apply`, which is the strict backend boundary.
///
pub async fn qb_sync_maindata_with_request(
    request: &SessionRequestContext,
    state: &SessionStateHandle,
    rid: Option<u64>,
) -> Result<(u64, serde_json::Value), String> {
    let path = "/api/v2/sync/maindata";

    match qb_client::qb_sync_maindata(
        &request.client,
        &request.base_url,
        &request.session_cookie,
        rid,
    )
    .await
    {
        Ok(result) => Ok(result),
        Err(err) if err.is_http_403() => {
            // HTTP 403 on maindata poll indicates the server restarted and the
            // session cookie is stale. Silently re-authenticate using the stored
            // server identity (password available in Rust backend) to get a fresh
            // SID, then retry once with rid=None to establish a clean poll stream.
            log::warn!(
                "sync maindata received HTTP 403 — triggering silent session refresh for server_id={}, generation={}",
                request.server_id.as_deref().unwrap_or("<none>"),
                request.session_generation
            );

            // Extract identity while holding the lock, then release before async login.
            let identity = {
                let session = state.lock().map_err(|e| e.to_string())?;
                // Never log into a different server on behalf of a stale request.
                if session.get_state().session_generation != request.session_generation {
                    return Err("stale_session_generation".to_string());
                }
                session
                    .get_server_identity()
                    .ok_or_else(|| "No server identity available for refresh".to_string())?
                    .clone()
            };
            // Mutex is released — safe to async
            let allow_http_fallback = !identity.url.contains("://");
            let refresh_url = url::Url::parse(&normalize_server_url(&identity.url, "https://"))
                .map_err(|e| format!("Invalid refresh URL: {}", e))?;
            let (new_client, new_cookie, _) = qb_client::qbittorrent_login(
                &refresh_url,
                allow_http_fallback,
                identity.api_key.as_deref(),
                &identity.username,
                &identity.password,
                identity.allow_invalid_certs,
            )
            .await
            .map_err(|e| format!("refresh login failed: {}", e))?;

            // Re-check the active session before applying the refreshed credentials.
            // If the server changed or the generation advanced while we were doing
            // async re-login, discard the refresh result and return a stale signal
            // rather than overwriting a newer session.
            let (applied, current_generation) = {
                let mut session = state.lock().map_err(|e| e.to_string())?;
                let (dominated, current_generation) = {
                    let current = session.get_state();
                    (
                        current.status == SessionStatus::Connected
                            && current.server.as_ref().is_some_and(|s| s.id == identity.id)
                            && current.session_generation == request.session_generation,
                        current.session_generation,
                    )
                };

                if dominated {
                    session.refresh_session(new_client.clone(), new_cookie.clone());
                }

                (dominated, current_generation)
            };

            if !applied {
                log::warn!(
                    "Silent session refresh abandoned — active session changed during re-login (server_id={}, captured_generation={}, current_generation={})",
                    identity.id,
                    request.session_generation,
                    current_generation
                );
                return Err("stale_session_generation".to_string());
            }

            log::info!(
                "Silent session refresh succeeded for server_id={}",
                identity.id
            );

            // Request a full snapshot on the refreshed session.
            qb_client::qb_sync_maindata(&new_client, &request.base_url, &new_cookie, None)
                .await
                .map_err(|err| request_failure(request, "GET (retry after refresh)", path, err))
        }
        Err(err) => Err(request_failure(request, "GET", path, err)),
    }
}

/// Fetch RSS items from the qBittorrent RSS endpoint.
///
/// Returns the raw qBittorrent response parsed through `qb-core::parse_rss_items`
/// into a flat `Vec<RssItemDto>`. Supports the keyed tree, array, and legacy
/// `{ feeds, folders }` shapes — see `qb_core::dto::parse_rss_items` for the
/// full compatibility matrix. Parser failures are surfaced as `Err(String)`
/// so the calling Tauri command can return them to the renderer instead of
/// shipping raw, malformed JSON.
pub async fn qb_get_rss_items(request: &SessionRequestContext) -> Result<Vec<RssItemDto>, String> {
    qb_client::qb_get_rss_items(&request.client, &request.base_url, &request.session_cookie)
        .await
        .and_then(|raw| parse_rss_items(&raw))
        .map_err(|err| rss_failure(request, "GET", "/api/v2/rss/items", err))
}

/// Fetch RSS rules from the qBittorrent RSS rules endpoint.
///
/// Returns the raw qBittorrent response parsed through `qb-core::parse_rss_rules`
/// into a flat `Vec<RssRuleDto>`. Supports keyed-by-rule-name and wrapped
/// `{ "rules": [...] }` shapes — see `qb_core::dto::parse_rss_rules` for the
/// full compatibility matrix. Parser failures are surfaced as `Err(String)`
/// so the calling Tauri command can return them to the renderer instead of
/// shipping raw, malformed JSON.
pub async fn qb_get_rss_rules(request: &SessionRequestContext) -> Result<Vec<RssRuleDto>, String> {
    qb_client::qb_get_rss_rules(&request.client, &request.base_url, &request.session_cookie)
        .await
        .map_err(|err| rss_failure(request, "GET", "/api/v2/rss/rules", err))
}

/// Add an RSS feed.
pub async fn qb_add_rss_feed(
    request: &SessionRequestContext,
    url: &str,
    path: &str,
) -> Result<serde_json::Value, String> {
    qb_client::qb_add_rss_feed(
        &request.client,
        &request.base_url,
        &request.session_cookie,
        url,
        path,
    )
    .await
    .map_err(|err| rss_failure(request, "POST", "/api/v2/rss/addFeed", err))
}

/// Change the URL of an existing RSS feed.
pub async fn qb_set_rss_feed_url(
    request: &SessionRequestContext,
    path: &str,
    url: &str,
) -> Result<serde_json::Value, String> {
    qb_client::qb_set_rss_feed_url(
        &request.client,
        &request.base_url,
        &request.session_cookie,
        path,
        url,
    )
    .await
    .map_err(|err| rss_failure(request, "POST", "/api/v2/rss/setFeedURL", err))
}

/// Remove an RSS item (feed or folder) identified by path.
pub async fn qb_remove_rss_item(
    request: &SessionRequestContext,
    path: &str,
) -> Result<serde_json::Value, String> {
    qb_client::qb_remove_rss_item(
        &request.client,
        &request.base_url,
        &request.session_cookie,
        path,
    )
    .await
    .map_err(|err| rss_failure(request, "POST", "/api/v2/rss/removeItem", err))
}

/// Create or update an RSS auto-download rule. `rule_def` must be a JSON string.
pub async fn qb_set_rss_rule(
    request: &SessionRequestContext,
    rule_name: &str,
    rule_def: &str,
) -> Result<serde_json::Value, String> {
    qb_client::qb_set_rss_rule(
        &request.client,
        &request.base_url,
        &request.session_cookie,
        rule_name,
        rule_def,
    )
    .await
    .map_err(|err| rss_failure(request, "POST", "/api/v2/rss/setRule", err))
}

/// Rename an RSS auto-download rule.
pub async fn qb_rename_rss_rule(
    request: &SessionRequestContext,
    rule_name: &str,
    new_rule_name: &str,
) -> Result<serde_json::Value, String> {
    qb_client::qb_rename_rss_rule(
        &request.client,
        &request.base_url,
        &request.session_cookie,
        rule_name,
        new_rule_name,
    )
    .await
    .map_err(|err| rss_failure(request, "POST", "/api/v2/rss/renameRule", err))
}

pub async fn qb_clone_rss_rule(
    request: &SessionRequestContext,
    source_name: &str,
    clone_name: &str,
) -> Result<(), String> {
    if !request.capabilities.supports_rss_clone {
        return Err("This server does not support cloning RSS rules".into());
    }
    qb_client::qb_clone_rss_rule(
        &request.client,
        &request.base_url,
        &request.session_cookie,
        source_name,
        clone_name,
    )
    .await
    .map_err(|err| rss_failure(request, "POST", "/api/v2/rss/cloneRule", err))
}

/// Remove an RSS auto-download rule.
pub async fn qb_remove_rss_rule(
    request: &SessionRequestContext,
    rule_name: &str,
) -> Result<serde_json::Value, String> {
    qb_client::qb_remove_rss_rule(
        &request.client,
        &request.base_url,
        &request.session_cookie,
        rule_name,
    )
    .await
    .map_err(|err| rss_failure(request, "POST", "/api/v2/rss/removeRule", err))
}
