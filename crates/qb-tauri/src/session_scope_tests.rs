//! Switches the active session while a request is in flight and checks that
//! destination, response scope and event scope stay with the captured one.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

use qb_core::{AddServerInput, ServerIdentity, SessionStatus};
use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::{Listener, Manager};

use crate::client::{capture_request_context, qb_sync_maindata_with_request};
use crate::commands::servers::get_active_server;
use crate::commands::torrents::{delete_torrents, set_sequential_download};
use crate::server_repo::{self, ServerRepoStateHandle};
use crate::session::{
    create_session_state, get_session_snapshot, session_connect_by_id, session_disconnect,
    session_health_check, session_reconnect, session_switch_server_by_id, SessionStateHandle,
};

type Requests = Arc<Mutex<Vec<String>>>;

/// Recording transport: a local HTTP server that logs each request line and
/// runs `on_request` before answering the first request.
fn record(
    status: u16,
    body: impl Into<String>,
    on_request: impl FnOnce() + Send + 'static,
) -> (String, Requests) {
    record_responses(std::iter::repeat((status, body.into())), on_request)
}

fn record_responses(
    responses: impl Iterator<Item = (u16, String)> + Send + 'static,
    on_request: impl FnOnce() + Send + 'static,
) -> (String, Requests) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let requests = Requests::default();
    let log = requests.clone();
    std::thread::spawn(move || {
        let mut on_request = Some(on_request);
        for ((status, body), stream) in responses.zip(listener.incoming()) {
            let mut reader = BufReader::new(stream.unwrap());
            let mut request_line = String::new();
            reader.read_line(&mut request_line).unwrap();
            let mut length = 0;
            loop {
                let mut header = String::new();
                reader.read_line(&mut header).unwrap();
                if header.trim().is_empty() {
                    break;
                }
                if let Some(value) = header.to_ascii_lowercase().strip_prefix("content-length:") {
                    length = value.trim().parse().unwrap();
                }
            }
            let mut form = vec![0; length];
            reader.read_exact(&mut form).unwrap();
            let mut entry = request_line.trim().to_string();
            if entry.starts_with("POST /api/v2/rss/cloneRule ") {
                entry.push(' ');
                entry.push_str(&String::from_utf8(form).unwrap());
            }
            log.lock().unwrap().push(entry);
            if let Some(action) = on_request.take() {
                action();
            }
            let body = if request_line.starts_with("POST /api/v2/auth/login ") {
                "Ok."
            } else {
                body.as_str()
            };
            write!(
                reader.get_mut(),
                "HTTP/1.1 {status} Test\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        }
    });
    (url, requests)
}

fn connect(state: &SessionStateHandle, id: &str, url: &str) {
    state.lock().unwrap().connect(
        ServerIdentity {
            id: id.into(),
            name: id.into(),
            url: url.into(),
            username: "user".into(),
            password: "password".into(),
            api_key: None,
            allow_invalid_certs: false,
        },
        reqwest::Client::builder().no_proxy().build().unwrap(),
        format!("SID={id}"),
        false,
    );
}

struct Sessions {
    app: tauri::App<MockRuntime>,
    state: SessionStateHandle,
    a: Requests,
    b: Requests,
    events: Requests,
}

/// Connected to server A; A's first response arrives after a switch to B.
fn sessions(status: u16, body: &'static str) -> Sessions {
    sessions_with_responses(std::iter::repeat((status, body.to_owned())))
}

fn sessions_with_responses(
    responses: impl Iterator<Item = (u16, String)> + Send + 'static,
) -> Sessions {
    let state = create_session_state();
    let (b_url, b) = record(200, "[]", || {});
    let switch = state.clone();
    let (a_url, a) = record_responses(responses, move || {
        connect(&switch, "b", &b_url);
    });
    connect(&state, "a", &a_url);

    let app = tauri::test::mock_app();
    app.manage(state.clone());
    let events = listen(&app);
    Sessions {
        app,
        state,
        a,
        b,
        events,
    }
}

fn listen(app: &tauri::App<MockRuntime>) -> Requests {
    let events = Requests::default();
    for name in ["resource-invalidated", "session-changed"] {
        let log = events.clone();
        app.listen_any(name, move |event| {
            log.lock().unwrap().push(event.payload().to_string());
        });
    }
    events
}

#[tokio::test]
async fn multi_request_command_stays_on_the_captured_session() {
    let s = sessions(200, r#"[{"hash":"abc","seq_dl":false}]"#);

    let response = set_sequential_download(
        s.app.state(),
        s.app.handle().clone(),
        vec!["abc".into()],
        true,
    )
    .await
    .unwrap();

    let a = s.a.lock().unwrap();
    assert_eq!(a.len(), 2);
    assert!(a[1].contains("toggleSequentialDownload"));
    assert!(s.b.lock().unwrap().is_empty());
    assert_eq!(
        (response.session_generation, response.server_id.as_deref()),
        (1, Some("a"))
    );
    assert_eq!(
        *s.events.lock().unwrap(),
        [r#"{"session_generation":1,"server_id":"a","resource":"torrents"}"#]
    );
}

#[tokio::test]
async fn clone_rss_rule_skips_unsupported_servers() {
    let s = sessions(200, "{}");
    s.state.lock().unwrap().set_resolved_capabilities(
        "2.15.1".into(),
        "v5.2.0".into(),
        qb_core::capability::QbResolver::resolve("2.15.1", "v5.2.0"),
    );
    let request = capture_request_context(&s.state).unwrap();
    let result = crate::client::qb_clone_rss_rule(&request, "Source", "Copy").await;
    assert!(result.unwrap_err().contains("does not support"));
    assert!(s.a.lock().unwrap().is_empty());
}

#[tokio::test]
async fn clone_rss_rule_checks_the_wire_result_on_the_captured_session() {
    let before = r#"{"A & B":{"enabled":true,"extra":1},"Taken":{}}"#;
    let after = r#"{"A & B":{"enabled":true,"extra":1},"C+D":{"enabled":false,"extra":1}}"#;
    let requests = [
        "GET /api/v2/rss/rules HTTP/1.1",
        "POST /api/v2/rss/cloneRule HTTP/1.1 sourceName=A+%26+B&cloneName=C%2BD",
        "GET /api/v2/rss/rules HTTP/1.1",
    ];

    for (source, name, status, rules, count, error) in [
        (" ", "C+D", 200, before, 0, "blank"),
        ("A & B", " ", 200, before, 0, "blank"),
        ("A & B", " Taken ", 200, before, 1, "already exists"),
        ("Missing", "C+D", 200, before, 1, "no longer exists"),
        ("A & B", "C+D", 409, before, 2, "409"),
        ("A & B", "C+D", 200, before, 3, "not found"),
        ("A & B", " C+D ", 200, after, 3, ""),
    ] {
        let s = sessions_with_responses(
            [
                (200, before.into()),
                (status, String::new()),
                (200, rules.into()),
            ]
            .into_iter(),
        );
        s.state.lock().unwrap().set_resolved_capabilities(
            "2.15.4".into(),
            "v5.3.0".into(),
            qb_core::capability::QbResolver::resolve("2.15.4", "v5.3.0"),
        );
        let result = crate::commands::app::clone_rss_rule(
            s.app.state(),
            s.app.handle().clone(),
            source.into(),
            name.into(),
        )
        .await;

        assert_eq!(*s.a.lock().unwrap(), requests[..count]);
        assert!(s.b.lock().unwrap().is_empty());
        if error.is_empty() {
            let response = result.unwrap();
            assert_eq!(
                (response.session_generation, response.server_id.as_deref()),
                (1, Some("a"))
            );
            assert_eq!(
                *s.events.lock().unwrap(),
                [r#"{"session_generation":1,"server_id":"a","resource":"rss"}"#]
            );
        } else {
            assert!(result.unwrap_err().contains(error));
            assert!(s.events.lock().unwrap().is_empty());
        }
    }
}

#[tokio::test]
async fn delete_scopes_response_and_event_to_the_request_destination() {
    let s = sessions(200, "");

    let response = delete_torrents(
        s.app.state(),
        s.app.handle().clone(),
        vec!["abc".into()],
        false,
    )
    .await
    .unwrap();

    assert_eq!(s.a.lock().unwrap().len(), 1);
    assert!(s.b.lock().unwrap().is_empty());
    assert_eq!(
        (response.session_generation, response.server_id.as_deref()),
        (1, Some("a"))
    );
    assert_eq!(
        *s.events.lock().unwrap(),
        [r#"{"session_generation":1,"server_id":"a","resource":"torrents"}"#]
    );
}

#[tokio::test]
async fn failed_delete_emits_nothing() {
    let s = sessions(500, "");

    let result = delete_torrents(
        s.app.state(),
        s.app.handle().clone(),
        vec!["abc".into()],
        false,
    )
    .await;

    assert!(result.is_err());
    assert_eq!(s.a.lock().unwrap().len(), 1);
    assert!(s.events.lock().unwrap().is_empty());
}

#[tokio::test]
async fn raw_maindata_delta_omits_invalid_latency_statistics() {
    let (url, _) = record(
        200,
        r#"{"rid":2,"server_state":{"queued_tracker_announces":false,"request_latency":1.5,"dl_info_speed":42}}"#,
        || {},
    );
    let state = create_session_state();
    connect(&state, "a", &url);
    let request = capture_request_context(&state).unwrap();
    let (_, delta) = qb_sync_maindata_with_request(&request, &state, Some(1))
        .await
        .unwrap();
    assert_eq!(
        delta["server_state"],
        serde_json::json!({"dl_info_speed":42})
    );
}

#[tokio::test]
async fn stale_403_neither_logs_in_nor_fails_the_new_session() {
    let s = sessions(403, "");
    let request = capture_request_context(&s.state).unwrap();

    let result = qb_sync_maindata_with_request(&request, &s.state, Some(1)).await;

    assert_eq!(result.unwrap_err(), "stale_session_generation");
    assert_eq!(s.a.lock().unwrap().len(), 1);
    assert!(s.b.lock().unwrap().is_empty());

    let s = sessions(403, "");
    let result = session_health_check(s.app.state(), s.app.handle().clone()).await;

    assert_eq!(result, Ok(false));
    assert!(s.events.lock().unwrap().is_empty());
    assert_eq!(
        s.state.lock().unwrap().get_state().status,
        SessionStatus::Connected
    );
}

#[tokio::test]
async fn failed_health_check_ignores_a_replaced_cookie() {
    let app = tauri::test::mock_app();
    let state = create_session_state();
    let refresh = state.clone();
    let (url, _) = record(403, "", move || {
        refresh
            .lock()
            .unwrap()
            .refresh_session(reqwest::Client::new(), "refreshed".into());
    });
    connect(&state, "a", &url);
    app.manage(state.clone());
    let events = listen(&app);
    assert_eq!(
        session_health_check(app.state(), app.handle().clone()).await,
        Ok(false)
    );
    assert_eq!(state.lock().unwrap().get_state().session_generation, 1);
    assert!(events.lock().unwrap().is_empty());

    // A current 403 still fails the session without cancelling a pending switch.
    let attempt = state.lock().unwrap().begin_attempt();
    let result = session_health_check(app.state(), app.handle().clone()).await;
    assert_eq!(result, Ok(false));
    let session = state.lock().unwrap();
    assert_eq!(session.get_state().status, SessionStatus::Error);
    assert!(session.is_current_attempt(attempt));
    assert_eq!(events.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn disconnect_supersedes_reconnect() {
    for status in [200, 403] {
        let state = create_session_state();
        let app = tauri::test::mock_app();
        app.manage(state.clone());
        let events = listen(&app);
        let handle = app.handle().clone();
        let (url, _) = record(status, "2.11.0", move || {
            session_disconnect(handle.state(), handle.clone()).unwrap();
        });
        connect(&state, "a", &url);
        let result = session_reconnect(app.state(), app.handle().clone()).await;
        assert_eq!(result, Ok(3));
        assert_eq!(
            get_session_snapshot(app.state()).status,
            SessionStatus::Disconnected
        );
        assert_eq!(events.lock().unwrap().len(), 2);
    }

    let app = tauri::test::mock_app();
    let state = create_session_state();
    connect(&state, "invalid", "http://[");
    app.manage(state);
    assert!(session_reconnect(app.state(), app.handle().clone())
        .await
        .is_err());
    assert_eq!(
        get_session_snapshot(app.state()).status,
        SessionStatus::Error
    );
}

fn save_server(app: &tauri::App<MockRuntime>, url: String) -> String {
    let repo = app.state::<ServerRepoStateHandle>();
    let mut repo = repo.lock().unwrap();
    server_repo::add_server(
        app.handle(),
        &mut repo,
        AddServerInput {
            name: "test".into(),
            url,
            username: "user".into(),
            password: String::new(),
            api_key: None,
            remember_password: false,
            allow_invalid_certs: false,
        },
    )
    .unwrap()
    .id
}

#[tokio::test]
async fn failed_switch_supersedes_older_attempts_even_in_the_same_generation() {
    let mut context = mock_context(noop_assets());
    context.config_mut().product_name = Some("session-scope-test".into());
    let app = mock_builder()
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_secure_storage::init())
        .build(context)
        .unwrap();
    let path = std::env::temp_dir().join(format!("{}.json", uuid::Uuid::new_v4()));
    let repo = server_repo::init_repository(app.handle(), path.to_str().unwrap()).unwrap();
    app.manage(Mutex::new(repo));
    let state = create_session_state();
    app.manage(state.clone());
    let events = listen(&app);
    let handle = app.handle();
    let current = save_server(&app, record(200, "2.11.0", || {}).0);
    let invalid = save_server(&app, record(200, "", || {}).0);
    let result =
        session_switch_server_by_id(app.state(), app.state(), handle.clone(), current.clone())
            .await;
    assert_eq!(result, Ok(1));

    let interrupted = || {
        let handle = handle.clone();
        let invalid = invalid.clone();
        let (send, result) = std::sync::mpsc::channel();
        let (url, _) = record(200, "2.8.0", move || {
            let switch = session_switch_server_by_id(
                handle.state(),
                handle.state(),
                handle.clone(),
                invalid,
            );
            send.send(tauri::async_runtime::block_on(switch)).unwrap();
        });
        (url, result)
    };
    let (url, newer) = interrupted();
    let older = save_server(&app, url);
    let result = session_switch_server_by_id(app.state(), app.state(), handle.clone(), older).await;
    assert_eq!(result, Err("stale_session_generation".into()));
    let error = newer.try_recv().unwrap().unwrap_err();
    assert!(error.contains("empty webapiVersion"));
    assert_eq!(
        state.lock().unwrap().get_server_identity().unwrap().id,
        current
    );
    let snapshot = get_session_snapshot(app.state());
    assert_eq!(snapshot.status, SessionStatus::Connected);
    assert_eq!(snapshot.api_version.as_deref(), Some("2.11.0"));
    assert_eq!(events.lock().unwrap().len(), 1);
    assert_eq!(get_active_server(app.state()).unwrap().id, current);

    // A failed switch must also settle a superseded Connecting state.
    // Login canonicalizes 127.1 to 127.0.0.1. A stale completion must not save that change.
    let (url, newer) = interrupted();
    let url = url.replace("127.0.0.1", "127.1");
    let older = save_server(&app, url.clone());
    let result =
        session_connect_by_id(app.state(), app.state(), handle.clone(), older.clone()).await;
    assert_eq!(result, Ok(3));
    let error = newer.try_recv().unwrap().unwrap_err();
    let snapshot = get_session_snapshot(app.state());
    assert_eq!(snapshot.last_error, Some(error));
    assert_eq!(snapshot.status, SessionStatus::Error);
    assert_eq!(events.lock().unwrap().len(), 3);
    let repo = app.state::<ServerRepoStateHandle>();
    assert_eq!(
        server_repo::get_server_meta(&repo.lock().unwrap(), &older)
            .unwrap()
            .url,
        url
    );
    std::fs::remove_file(path).unwrap();
}

#[tokio::test]
async fn request_diagnostics_exclude_private_data() {
    use qb_core::{client, BackendError};

    struct Capture(Mutex<Vec<String>>);
    impl log::Log for Capture {
        fn enabled(&self, metadata: &log::Metadata) -> bool {
            crate::app_builder::allow_log_record(metadata)
        }
        fn log(&self, record: &log::Record) {
            if self.enabled(record.metadata()) {
                self.0.lock().unwrap().push(record.args().to_string());
            }
        }
        fn flush(&self) {}
    }
    static LOG: Capture = Capture(Mutex::new(Vec::new()));
    log::set_logger(&LOG).unwrap();
    log::set_max_level(log::LevelFilter::Trace);

    let token = uuid::Uuid::new_v4().simple().to_string();
    let suffix = format!("Z{}Z", &token[..2]);
    let sentinel = format!("{token}{suffix}");
    let cookie = format!("SID={sentinel}");
    let body = format!("magnet:?xt={sentinel}&tr=https://{sentinel}.invalid/announce");
    let (url, _) = record(409, body.clone(), || {});
    let state = create_session_state();
    connect(&state, "test", &format!("{url}/{sentinel}"));
    let mut request = capture_request_context(&state).unwrap();
    request.session_cookie = cookie.clone();
    let path = format!("/api/v2/torrents/files?hash={sentinel}");
    let http = client::qb_get(&request.client, &request.base_url, &cookie, &path)
        .await
        .unwrap_err();
    assert!(matches!(http, BackendError::Http { status: 409 }));
    assert_eq!(http.to_string(), r#"HTTP error 409 "Request failed""#);
    let ipc = crate::client::qb_get(&request, &path).await.unwrap_err();
    assert_eq!(ipc, "Request /api/v2/torrents/files failed with HTTP 409");

    let rss = crate::client::qb_add_rss_feed(&request, &body, &sentinel)
        .await
        .unwrap_err();
    assert_eq!(rss, http.to_string());

    request.base_url = record(403, body.clone(), || {}).0;
    let forbidden = crate::client::qb_post(&request, &path, &[])
        .await
        .unwrap_err();
    assert_eq!(
        forbidden,
        "Protected request /api/v2/torrents/files was rejected with HTTP 403 Forbidden after login; qBittorrent refused the session cookie or auth headers"
    );

    let (login_url, _) = record(200, body.clone(), || {});
    let mut login = url::Url::parse(&format!("{login_url}/{sentinel}/")).unwrap();
    login.set_username(&sentinel).unwrap();
    login.set_password(Some(&sentinel)).unwrap();
    let auth = client::qbittorrent_login(&login, false, None, &sentinel, &sentinel, false)
        .await
        .unwrap_err();
    assert!(auth.is_auth() && auth.message().contains("login") && auth.message().contains("200"));
    let parse = client::qb_sync_maindata(&request.client, &login_url, &cookie, None)
        .await
        .unwrap_err();
    assert!(parse.is_parse() && parse.message().contains("JSON"));
    request.base_url = login_url.clone();
    let parse_ipc = qb_sync_maindata_with_request(&request, &state, Some(1))
        .await
        .unwrap_err();
    assert_eq!(
        parse_ipc,
        format!("Request /api/v2/sync/maindata failed: {parse}")
    );

    let app = tauri::test::mock_app();
    connect(&state, "test", login.as_str());
    app.manage(state.clone());
    let events = listen(&app);
    let auth_ipc = session_reconnect(app.state(), app.handle().clone())
        .await
        .unwrap_err();
    assert!(auth_ipc.contains("auth error") && auth_ipc.contains("login"));
    assert_eq!(
        get_session_snapshot(app.state()).last_error.as_deref(),
        Some(auth_ipc.as_str())
    );

    let invalid =
        qb_core::parse_categories(&serde_json::json!({ (sentinel.clone()): { "name": 1 } }))
            .unwrap_err();
    let quoted =
        BackendError::from(serde_json::from_value::<u64>(serde_json::json!(body)).unwrap_err());

    // Reject the URL locally, without DNS or a race for a free port.
    request.client = reqwest::Client::builder().https_only(true).build().unwrap();
    let transport = client::qb_get(&request.client, &request.base_url, &cookie, &path)
        .await
        .unwrap_err();
    assert!(transport.is_network_error());
    let failure = crate::client::qb_get(&request, &path).await.unwrap_err();
    assert_eq!(
        failure,
        format!("Request /api/v2/torrents/files failed: {transport}")
    );

    for target in ["webview", "webview:app.ts", "webview:app::module"] {
        assert!(crate::app_builder::allow_log_record(
            &log::Metadata::builder().target(target).build()
        ));
    }
    log::debug!(target: "reqwest::connect", "destination {sentinel}");
    log::set_max_level(log::LevelFilter::Off);
    let logs = LOG.0.lock().unwrap().join("\n");
    for operation in ["GET /api/v2/torrents/files", "POST /api/v2/rss/addFeed"] {
        let expected = format!("QB {operation} failed: server_id=test, generation=1, error={http}");
        assert_eq!(logs.matches(&expected).count(), 1);
    }
    assert!(logs.contains("Login response status"));
    let check = |text: &str| {
        for marker in [&token, &suffix, &url, &login_url] {
            assert!(
                !text.contains(marker),
                "private request data in diagnostics"
            );
        }
        assert!(!text.contains("magnet:") && !text.contains("?hash="));
    };
    check(&logs);
    check(&serde_json::to_string(&[ipc, failure, rss, parse_ipc, auth_ipc]).unwrap());
    check(&events.lock().unwrap().join("\n"));
    for error in [http, auth, parse, invalid, quoted, transport] {
        check(&format!("{error} {error:?} {}", error.message()));
        check(&serde_json::to_string(&error).unwrap());
    }
}
