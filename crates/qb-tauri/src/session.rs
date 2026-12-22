use std::sync::Arc;
use std::sync::Mutex;

use qb_core::{
    capability::{QbResolver, ResolvedCapabilities},
    client::{normalize_server_url, qb_probe, qbittorrent_login},
    ServerIdentity, SessionManager, SessionState, SessionStatus,
};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, State};
use url::Url;

use crate::client::response_text;
use crate::server_repo::{
    get_server_credentials as repo_get_server_credentials, get_server_meta as repo_get_server_meta,
    persist_authenticated_server as repo_persist_authenticated_server, ServerRepoStateHandle,
};

const STARTUP_PROBE_PATH: &str = "/api/v2/app/version";
const WEBAPI_VERSION_PATH: &str = "/api/v2/app/webapiVersion";

/// Parse a stored server URL into a `Url` for login.
///
/// The stored URL may be scheme-less (e.g. `localhost:8080`); the login
/// function expects a `Url` and prefers to make the scheme decision itself
/// when the URL lacks one. To preserve scheme-less URL semantics, we parse
/// with `https://` only when no scheme is present. The login function will
/// fall back to HTTP for genuinely scheme-less URLs that fail TLS.
fn parse_login_url(raw: &str) -> Result<(Url, bool), String> {
    let scheme_was_missing = !raw.contains("://");
    let normalized = normalize_server_url(raw, "https://");
    Url::parse(&normalized)
        .map(|url| (url, scheme_was_missing))
        .map_err(|err| format!("Invalid server URL '{}': {}", raw, err))
}
fn summarize_cookie(cookie: &str) -> String {
    let suffix: String = cookie
        .chars()
        .rev()
        .take(4)
        .collect::<String>()
        .chars()
        .rev()
        .collect();
    format!("<redacted:{} chars..{}>", cookie.chars().count(), suffix)
}

fn probe_body_summary(data: &serde_json::Value) -> Option<String> {
    match data {
        serde_json::Value::Null => None,
        serde_json::Value::String(text) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.chars().take(120).collect())
            }
        }
        other => {
            let summary = other.to_string();
            if summary.is_empty() {
                None
            } else {
                Some(summary.chars().take(120).collect())
            }
        }
    }
}

fn startup_probe_failure_message(status_code: u16, body_summary: Option<&str>) -> String {
    let status_summary = if status_code == 403 {
        "HTTP 403 Forbidden; qBittorrent rejected the session cookie or authenticated request headers after login"
            .to_string()
    } else {
        format!("HTTP {}", status_code)
    };

    match body_summary {
        Some(body) => format!(
            "Login succeeded, but the first protected request {} failed with {} (body: {:?})",
            STARTUP_PROBE_PATH, status_summary, body
        ),
        None => format!(
            "Login succeeded, but the first protected request {} failed with {}",
            STARTUP_PROBE_PATH, status_summary
        ),
    }
}

/// Fetch the qBittorrent *app* version string from the first protected request
/// after login.
///
/// Returns the raw app version (e.g. `"v5.0.1"`) on success. This is a hard
/// post-login validation: any failure (network error, non-2xx, empty body)
/// aborts the connect with the supplied error message. The raw string is then
/// passed to `QbResolver::resolve` so app-version-keyed capabilities (including
/// `supports_pause_resume`) can be resolved from the TOML's `[app_versions]`
/// section.
async fn load_app_version(
    client: &reqwest::Client,
    base_url: &str,
    sid_cookie: &str,
    server_id: &str,
) -> Result<String, String> {
    log::info!(
        "Login succeeded for server_id={}; validating first protected request path={} with cookie={}",
        server_id,
        STARTUP_PROBE_PATH,
        summarize_cookie(sid_cookie)
    );

    let probe = qb_probe(client, base_url, sid_cookie, STARTUP_PROBE_PATH)
        .await
        .map_err(|error| {
            format!(
                "Login succeeded, but the first protected request {} failed before session connect: {}",
                STARTUP_PROBE_PATH, error
            )
        })?;

    if probe.status_code != 200 {
        let body_summary = probe_body_summary(&probe.data);
        let message = startup_probe_failure_message(probe.status_code, body_summary.as_deref());
        log::error!(
            "Startup protected request rejected: server_id={}, path={}, status={}, cookie={}, body={:?}",
            server_id,
            STARTUP_PROBE_PATH,
            probe.status_code,
            summarize_cookie(sid_cookie),
            body_summary
        );
        return Err(message);
    }

    let version = response_text(&probe.data).unwrap_or_default();
    log::info!(
        "Startup protected request succeeded: server_id={}, path={}, version={}",
        server_id,
        STARTUP_PROBE_PATH,
        version
    );
    Ok(version)
}

/// Resolve the server's `webapiVersion` and the corresponding
/// `ResolvedCapabilities` from the embedded TOML profile.
///
/// `app_version` is the raw qBittorrent application version string (e.g.
/// `"v5.0.1"`) returned by the startup probe. It is forwarded to
/// `QbResolver::resolve` so app-version-keyed capabilities (including
/// `supports_pause_resume`, declared in the TOML's `[app_versions]` section)
/// can be resolved alongside webapi-version-keyed ones.
///
/// On any webapi-version fetch failure (network error, non-2xx, empty body)
/// the connect/reconnect flow fails rather than storing a fabricated low
/// capability profile for the session.
async fn load_resolved_capabilities(
    client: &reqwest::Client,
    base_url: &str,
    sid_cookie: &str,
    server_id: &str,
    app_version: &str,
) -> Result<(String, ResolvedCapabilities), String> {
    log::info!(
        "Resolving webapiVersion for server_id={} from path={}",
        server_id,
        WEBAPI_VERSION_PATH
    );

    match qb_probe(client, base_url, sid_cookie, WEBAPI_VERSION_PATH).await {
        Ok(probe) if probe.status_code == 200 => {
            let version = response_text(&probe.data).unwrap_or_default();
            if version.is_empty() {
                let message = format!(
                    "Login succeeded, but capability hydration failed: {} returned an empty webapiVersion",
                    WEBAPI_VERSION_PATH
                );
                log::warn!("{message}: server_id={server_id}");
                Err(message)
            } else {
                log::info!(
                    "Resolved capabilities for server_id={} from webapiVersion={}",
                    server_id,
                    version
                );
                let caps = QbResolver::resolve(&version, app_version);
                Ok((version, caps))
            }
        }
        Ok(probe) => {
            let body_summary = probe_body_summary(&probe.data);
            let message = match body_summary.as_deref() {
                Some(body) => format!(
                    "Login succeeded, but capability hydration failed: {} returned HTTP {} (body: {:?})",
                    WEBAPI_VERSION_PATH, probe.status_code, body
                ),
                None => format!(
                    "Login succeeded, but capability hydration failed: {} returned HTTP {}",
                    WEBAPI_VERSION_PATH, probe.status_code
                ),
            };
            log::warn!(
                "webapiVersion for server_id={} returned HTTP {}; failing capability hydration",
                server_id,
                probe.status_code
            );
            Err(message)
        }
        Err(error) => {
            let message = format!(
                "Login succeeded, but capability hydration failed: {} request failed: {}",
                WEBAPI_VERSION_PATH, error
            );
            log::warn!(
                "webapiVersion request for server_id={} failed ({}); failing capability hydration",
                server_id,
                error
            );
            Err(message)
        }
    }
}

pub type SessionStateHandle = Arc<Mutex<SessionManager>>;

pub fn create_session_state() -> SessionStateHandle {
    Arc::new(Mutex::new(SessionManager::new()))
}

#[tauri::command]
pub fn get_session_status(state: State<'_, SessionStateHandle>) -> SessionStatus {
    let session = state.lock().unwrap();
    session.get_state().status
}

#[tauri::command]
pub fn get_session_generation(state: State<'_, SessionStateHandle>) -> u64 {
    let session = state.lock().unwrap();
    session.get_state().session_generation
}

fn saved_identity<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    repo: &ServerRepoStateHandle,
    server_id: &str,
) -> Result<ServerIdentity, String> {
    let repo = repo.lock().unwrap();
    let meta = repo_get_server_meta(&repo, server_id)
        .ok_or_else(|| format!("Server '{}' not found in repository", server_id))?;
    let creds = repo_get_server_credentials(app, &repo, server_id).ok_or_else(|| {
        format!(
            "Credentials are required for server '{}' but are not available. Please update server credentials.",
            server_id
        )
    })?;
    Ok(ServerIdentity {
        id: meta.id,
        name: meta.name,
        url: meta.url,
        // Legacy bare-password entries have no username.
        username: if creds.username.is_empty() {
            meta.username
        } else {
            creds.username
        },
        password: creds.password,
        api_key: creds.api_key,
        allow_invalid_certs: meta.allow_invalid_certs,
    })
}

fn set_session_error<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    session: &mut SessionManager,
    error: String,
) -> u64 {
    let generation = session.set_error(error.clone());
    emit_session_changed(
        app,
        generation,
        session.get_state().server.as_ref().map(|s| s.id.clone()),
        SessionStatus::Error,
        Some(error),
    );
    generation
}

enum Connection<'a> {
    Connect(&'a ServerRepoStateHandle, &'a str),
    Switch(&'a ServerRepoStateHandle, &'a str),
    Reconnect,
}

async fn run_connection<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    state: &SessionStateHandle,
    operation: Connection<'_>,
) -> Result<u64, String> {
    let switching = matches!(operation, Connection::Switch(..));
    // Connect callers wait for events. Only a switch treats Ok as activation.
    let stale = |session: &SessionManager| {
        if switching {
            Err("stale_session_generation".into())
        } else {
            Ok(session.get_state().session_generation)
        }
    };
    let fail = |session: &mut SessionManager, error: String| {
        // Preserve the active session, but settle any connect we superseded.
        if session.get_state().status == SessionStatus::Connecting {
            set_session_error(app, session, error.clone());
        }
        Err(error)
    };

    let (attempt, mut identity) = match operation {
        Connection::Connect(repo, id) | Connection::Switch(repo, id) => {
            // Reserve our place before accessing the keychain, without holding
            // the session lock while waiting for credentials.
            let lookup = state.lock().unwrap().begin_attempt();
            let identity = saved_identity(app, repo, id);
            let mut session = state.lock().unwrap();
            if !session.is_current_attempt(lookup) {
                return stale(&session);
            }
            let identity = match identity {
                Ok(identity) => identity,
                Err(error) => return fail(&mut session, error),
            };
            if !switching {
                let generation = session.set_connecting(identity.clone());
                emit_session_changed(
                    app,
                    generation,
                    Some(id.into()),
                    SessionStatus::Connecting,
                    None,
                );
            }
            (session.current_attempt(), identity)
        }
        Connection::Reconnect => {
            let mut session = state.lock().unwrap();
            let generation = session.reconnect().map_err(str::to_string)?;
            let identity = session
                .get_server_identity()
                .expect("reconnect requires an identity")
                .clone();
            emit_session_changed(
                app,
                generation,
                Some(identity.id.clone()),
                SessionStatus::Connecting,
                None,
            );
            (session.current_attempt(), identity)
        }
    };

    let mut logged_in = false;
    let result = async {
        let (url, fallback) = parse_login_url(&identity.url)?;
        let (client, cookie, base_url) = qbittorrent_login(
            &url,
            fallback,
            identity.api_key.as_deref(),
            &identity.username,
            &identity.password,
            identity.allow_invalid_certs,
        )
        .await
        .map_err(|error| error.to_string())?;
        logged_in = true;
        let app_version = load_app_version(&client, &base_url, &cookie, &identity.id).await?;
        let resolved =
            load_resolved_capabilities(&client, &base_url, &cookie, &identity.id, &app_version)
                .await?;
        Ok((client, cookie, base_url, app_version, resolved))
    }
    .await;

    // Keep the check, persistence, state transition and event under one lock.
    let mut session = state.lock().unwrap();
    if !session.is_current_attempt(attempt) {
        return stale(&session);
    }
    let (client, cookie, base_url, app_version, (api_version, capabilities)) = match result {
        Ok(result) => result,
        // Connect reports post-login probe failures through session-changed.
        Err(error) if logged_in && matches!(operation, Connection::Connect(..)) => {
            return Ok(set_session_error(app, &mut session, error));
        }
        Err(error) => return fail(&mut session, error),
    };
    if let Connection::Connect(repo, _) | Connection::Switch(repo, _) = operation {
        identity.url = base_url;
        let persisted = repo_persist_authenticated_server(
            app,
            &mut repo.lock().unwrap(),
            &identity.id,
            &identity.url,
            switching,
        );
        if let Err(error) = persisted {
            return fail(&mut session, error);
        }
    }
    let server_id = identity.id.clone();
    let generation = session.connect(identity, client, cookie, capabilities.supports_pause_resume);
    session.set_resolved_capabilities(api_version, app_version, capabilities);
    emit_session_changed(
        app,
        generation,
        Some(server_id),
        SessionStatus::Connected,
        None,
    );
    Ok(generation)
}

#[tauri::command]
pub async fn session_connect_by_id<R: tauri::Runtime>(
    session_state: State<'_, SessionStateHandle>,
    server_repo_state: State<'_, ServerRepoStateHandle>,
    app: tauri::AppHandle<R>,
    server_id: String,
) -> Result<u64, String> {
    run_connection(
        &app,
        &session_state,
        Connection::Connect(&server_repo_state, &server_id),
    )
    .await
}

/// Authenticate without disturbing the current session until persistence succeeds.
#[tauri::command]
pub async fn session_switch_server_by_id<R: tauri::Runtime>(
    session_state: State<'_, SessionStateHandle>,
    server_repo_state: State<'_, ServerRepoStateHandle>,
    app: tauri::AppHandle<R>,
    server_id: String,
) -> Result<u64, String> {
    run_connection(
        &app,
        &session_state,
        Connection::Switch(&server_repo_state, &server_id),
    )
    .await
}

#[tauri::command]
pub fn session_disconnect<R: tauri::Runtime>(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle<R>,
) -> Result<u64, String> {
    let mut session = state.lock().unwrap();
    // Capture server_id before disconnect() clears state.server.
    // This ensures the emitted session-changed event carries the correct server_id
    // so the sync lifecycle listener can reliably stop the sync manager on teardown.
    let server_id = session
        .get_state()
        .server
        .as_ref()
        .map(|server| server.id.clone());
    let generation = session.disconnect();
    emit_session_changed(
        &app,
        generation,
        server_id,
        session.get_state().status,
        session.get_state().last_error.clone(),
    );
    Ok(generation)
}

#[tauri::command]
pub async fn session_reconnect<R: tauri::Runtime>(
    session_state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle<R>,
) -> Result<u64, String> {
    run_connection(&app, &session_state, Connection::Reconnect).await
}

/// Probe the active session to verify auth is still valid.
/// If the probe returns 403 or a network error, transitions the session to Error
/// and emits session-changed. Returns true if healthy, false if degraded.
/// No-ops and returns false if session is not currently Connected, or if the
/// session changes before a failed probe can be applied.
#[tauri::command]
pub async fn session_health_check<R: tauri::Runtime>(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle<R>,
) -> Result<bool, String> {
    // Extract what we need while holding the lock, then release before the async probe.
    // CRITICAL: never hold a Mutex across an .await.
    let probe_params = {
        let session = state.lock().unwrap();
        let st = session.get_state();
        if st.status != SessionStatus::Connected {
            return Ok(false);
        }
        let client = session.get_http_client().ok_or("No HTTP client")?.clone();
        let url = st
            .server
            .as_ref()
            .map(|s| normalize_server_url(&s.url, "https://"))
            .ok_or("No server URL")?;
        let cookie = session
            .get_session_cookie()
            .ok_or("No session cookie")?
            .clone();
        (client, url, cookie, st.session_generation)
    };
    // Mutex is released here — safe to .await

    let (client, url, cookie, generation) = probe_params;
    let error = match qb_probe(&client, &url, &cookie, STARTUP_PROBE_PATH).await {
        Ok(probe) if probe.status_code == 200 => return Ok(true),
        Ok(probe) if probe.status_code == 403 => format!(
            "Session health check failed: protected request {} returned HTTP 403 Forbidden; the session cookie or authenticated request headers were rejected",
            STARTUP_PROBE_PATH
        ),
        Ok(probe) => {
            log::warn!("Health probe returned unexpected status: {}", probe.status_code);
            return Ok(true);
        }
        Err(e) => format!("Health probe failed: {}", e),
    };
    let mut session = state.lock().unwrap();
    // Silent refresh replaces the cookie without advancing the generation.
    if session.get_state().session_generation == generation
        && session.get_session_cookie() == Some(&cookie)
    {
        set_session_error(&app, &mut session, error);
    }
    Ok(false)
}

#[tauri::command]
pub fn session_switch_server(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    server_id: String,
    server_name: String,
    server_url: String,
    server_username: String,
    server_password: String,
    api_key: Option<String>,
) -> Result<u64, String> {
    let mut session = state.lock().unwrap();
    let identity = ServerIdentity {
        id: server_id,
        name: server_name,
        url: server_url,
        username: server_username,
        password: server_password,
        api_key,
        allow_invalid_certs: false,
    };
    let generation = session.switch_server(identity);
    emit_session_changed(
        &app,
        generation,
        session
            .get_state()
            .server
            .as_ref()
            .map(|server| server.id.clone()),
        session.get_state().status,
        session.get_state().last_error.clone(),
    );
    Ok(generation)
}

#[tauri::command]
pub fn session_set_error(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    error: String,
) -> Result<u64, String> {
    let mut session = state.lock().unwrap();
    session.begin_attempt();
    Ok(set_session_error(&app, &mut session, error))
}

#[tauri::command]
pub fn session_clear_error(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
) -> Result<u64, String> {
    let mut session = state.lock().unwrap();
    let generation = session.clear_error();
    emit_session_changed(
        &app,
        generation,
        session
            .get_state()
            .server
            .as_ref()
            .map(|server| server.id.clone()),
        session.get_state().status,
        session.get_state().last_error.clone(),
    );
    Ok(generation)
}

#[tauri::command]
pub fn session_set_connecting(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    server_id: String,
    server_name: String,
    server_url: String,
    server_username: String,
    server_password: String,
    api_key: Option<String>,
) -> Result<u64, String> {
    let mut session = state.lock().unwrap();
    let generation = session.set_connecting(ServerIdentity {
        id: server_id,
        name: server_name,
        url: server_url,
        username: server_username,
        password: server_password,
        api_key,
        allow_invalid_certs: false,
    });

    emit_session_changed(
        &app,
        generation,
        session
            .get_state()
            .server
            .as_ref()
            .map(|server| server.id.clone()),
        session.get_state().status,
        session.get_state().last_error.clone(),
    );

    Ok(generation)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionSnapshot {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub server_name: Option<String>,
    pub server_url: Option<String>,
    pub status: SessionStatus,
    pub last_error: Option<String>,
    /// Server's `webapiVersion` string. `None` until a successful connect
    /// (or the "2.0" base profile after a webapiVersion fetch failure).
    pub api_version: Option<String>,
    /// Server's application version string (e.g. "v5.0.0"). `None` until
    /// a successful connect.
    pub app_version: Option<String>,
    /// Resolved boolean capabilities of the connected server. Always
    /// populated once a connection has been attempted; the default
    /// all-false value is what the renderer sees on a fresh process
    /// before any connect.
    pub capabilities: ResolvedCapabilities,
}

impl From<&SessionState> for SessionSnapshot {
    fn from(state: &SessionState) -> Self {
        Self {
            session_generation: state.session_generation,
            server_id: state.server.as_ref().map(|server| server.id.clone()),
            server_name: state.server.as_ref().map(|server| server.name.clone()),
            server_url: state.server.as_ref().map(|server| server.url.clone()),
            status: state.status,
            last_error: state.last_error.clone(),
            api_version: state.api_version.clone(),
            app_version: state.app_version.clone(),
            capabilities: state.capabilities.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)]
pub struct SessionChangedEvent {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub status: SessionStatus,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)]
pub struct ResourceInvalidatedEvent {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub resource: String,
}

#[allow(dead_code)]
pub fn emit_session_changed<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    generation: u64,
    server_id: Option<String>,
    status: SessionStatus,
    last_error: Option<String>,
) {
    let payload = SessionChangedEvent {
        session_generation: generation,
        server_id,
        status,
        last_error,
    };
    let _ = app.emit("session-changed", payload);
}

#[allow(dead_code)]
pub fn emit_resource_invalidated<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    generation: u64,
    server_id: Option<String>,
    resource: String,
) {
    let payload = ResourceInvalidatedEvent {
        session_generation: generation,
        server_id,
        resource,
    };
    let _ = app.emit("resource-invalidated", payload);
}

#[tauri::command]
pub fn get_session_snapshot(state: State<'_, SessionStateHandle>) -> SessionSnapshot {
    let session = state.lock().unwrap();
    SessionSnapshot::from(session.get_state())
}
