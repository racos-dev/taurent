//! Switches the active session while a request is in flight and checks that
//! destination, response scope and event scope stay with the captured one.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

use qb_core::share_limits::{ShareLimitAction, ShareLimitsPatch};
use qb_core::{AddServerInput, ServerIdentity, SessionStatus};
use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::{Listener, Manager};

use crate::client::{capture_request_context, qb_sync_maindata_with_request};
use crate::commands::servers::get_active_server;
use crate::commands::torrents::{
    add_torrent_options, delete_torrents, set_sequential_download, set_share_limits,
};
use crate::server_repo::{self, ServerRepoStateHandle};
use crate::session::{
    create_session_state, get_session_snapshot, session_connect_by_id, session_disconnect,
    session_health_check, session_reconnect, session_switch_server_by_id, SessionStateHandle,
};

type Requests = Arc<Mutex<Vec<String>>>;
const DROP_RESPONSE: u16 = 0;

/// Recording transport: a local HTTP server that logs each request line and
/// runs `on_request` before answering the first request.
fn record(
    status: u16,
    body: impl Into<String>,
    on_request: impl FnOnce() + Send + 'static,
) -> (String, Requests) {
    record_responses(std::iter::repeat((status, body.into())), on_request, vec![])
}

fn record_responses(
    responses: impl Iterator<Item = (u16, String)> + Send + 'static,
    on_request: impl FnOnce() + Send + 'static,
    expected_share_forms: Vec<String>,
) -> (String, Requests) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let requests = Requests::default();
    let log = requests.clone();
    std::thread::spawn(move || {
        let mut on_request = Some(on_request);
        let mut expected = expected_share_forms.into_iter();
        for ((mut status, body), stream) in responses.zip(listener.incoming()) {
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
            let share_limits = entry.starts_with("POST /api/v2/torrents/setShareLimits ");
            if share_limits && expected.next().as_deref().map(str::as_bytes) != Some(&form) {
                status = 400;
            }
            if share_limits
                || entry.starts_with("POST /api/v2/torrents/add ")
                || entry.starts_with("POST /api/v2/torrents/setComment ")
                || entry.starts_with("POST /api/v2/rss/cloneRule ")
                || entry.starts_with("POST /api/v2/rss/importRules ")
                || entry.starts_with("POST /api/v2/transfer/setSpeedLimits ")
                || entry.starts_with("POST /api/v2/transfer/setDownloadLimit ")
                || entry.starts_with("POST /api/v2/transfer/setUploadLimit ")
            {
                entry.push(' ');
                entry.push_str(&String::from_utf8(form).unwrap());
            }
            log.lock().unwrap().push(entry);
            if let Some(action) = on_request.take() {
                action();
            }
            if status == DROP_RESPONSE {
                continue;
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
    let (a_url, a) = record_responses(
        responses,
        move || {
            connect(&switch, "b", &b_url);
        },
        vec![],
    );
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

fn share_limits_fixture(
    api: &str,
    info: serde_json::Value,
    posts: Vec<(&str, u16, &str)>,
) -> (tauri::App<MockRuntime>, Requests, Requests) {
    let forms = posts.iter().map(|(form, _, _)| form.to_string()).collect();
    let responses = std::iter::once((200, info.to_string())).chain(
        posts
            .into_iter()
            .map(|(_, status, body)| (status, body.to_owned()))
            .collect::<Vec<_>>(),
    );
    let (url, requests) = record_responses(responses, || {}, forms);
    let state = create_session_state();
    connect(&state, "a", &url);
    state.lock().unwrap().set_resolved_capabilities(
        api.into(),
        String::new(),
        qb_core::capability::QbResolver::resolve(api, ""),
    );
    let app = tauri::test::mock_app();
    app.manage(state);
    let events = listen(&app);
    (app, requests, events)
}

#[tokio::test]
async fn share_limits_posts_exact_versioned_forms_and_refreshes() {
    let old = "hashes=abc&ratioLimit=1.5&seedingTimeLimit=-2";
    let inactive = format!("{old}&inactiveSeedingTimeLimit=-1");
    let action = format!("{inactive}&shareLimitAction=EnableSuperSeeding");
    let mode = format!("{action}&shareLimitsMode=MatchAll");

    for (api, expected) in [
        ("2.9.1", old),
        ("2.9.2", &inactive),  // 4.6
        ("2.11.4", &inactive), // 5.1
        ("2.12.0", &action),
        ("2.15.1", &action), // 5.2.3
        ("2.15.3", &mode),
        ("2.16.2", &mode), // 5.3.1
    ] {
        let info = serde_json::json!([{"hash":"abc","ratio_limit":3,"seeding_time_limit":-2,
            "max_seeding_time":90,"inactive_seeding_time_limit":-1,"share_limit_action":"EnableSuperSeeding",
            "share_limits_mode":"MatchAll"}]);
        let (app, requests, events) = share_limits_fixture(api, info, vec![(expected, 204, "")]);
        let result = set_share_limits(
            app.state(),
            app.handle().clone(),
            vec!["abc".into()],
            1,
            ShareLimitsPatch {
                ratio_limit: Some(1.5),
                ..Default::default()
            },
            None,
        )
        .await
        .unwrap();
        assert_eq!(result.session_generation, 1);
        assert_eq!(requests.lock().unwrap().len(), 2);
        assert_eq!(
            *events.lock().unwrap(),
            [r#"{"session_generation":1,"server_id":"a","resource":"torrents"}"#]
        );
    }
}

#[tokio::test]
async fn share_limits_group_mixed_settings_and_surface_rejection() {
    let info = serde_json::json!([
        {"hash":"a","ratio_limit":-1,"seeding_time_limit":15},
        {"hash":"b","ratio_limit":2,"seeding_time_limit":30},
        {"hash":"c","ratio_limit":-1,"seeding_time_limit":15}
    ]);
    let first = "hashes=a%7Cc&ratioLimit=-1&seedingTimeLimit=15&inactiveSeedingTimeLimit=60&shareLimitAction=Default&shareLimitsMode=MatchAny";
    let second = "hashes=b&ratioLimit=2&seedingTimeLimit=30&inactiveSeedingTimeLimit=60&shareLimitAction=Default&shareLimitsMode=MatchAny";
    for (posts, message, refreshed) in [
        (vec![(first, 400, "")], "HTTP 400", false),
        (vec![(first, 200, "Fails.")], "rejected", false),
        (
            vec![(first, 200, "Ok."), (second, 409, "")],
            "partially applied",
            true,
        ),
    ] {
        let count = posts.len();
        let (app, requests, events) = share_limits_fixture("2.16.2", info.clone(), posts);
        let changes = serde_json::from_value(serde_json::json!({
            "inactive_seeding_time_limit":60,"share_limit_action":"Default","share_limits_mode":"MatchAny"
        })).unwrap();
        let error = set_share_limits(
            app.state(),
            app.handle().clone(),
            vec!["a".into(), "b".into(), "c".into()],
            1,
            changes,
            None,
        )
        .await
        .unwrap_err();
        assert!(error.contains(message), "{error}");
        let log = requests.lock().unwrap();
        assert_eq!(log.len(), count + 1);
        assert!(log[1].ends_with(first));
        if refreshed {
            assert!(log[2].ends_with(second));
            assert!(error.contains("409"));
        }
        assert_eq!(events.lock().unwrap().len(), usize::from(refreshed));
    }
}

#[tokio::test]
async fn share_limits_fail_before_writing_missing_or_invalid_settings() {
    for second in [
        serde_json::json!({"hash":"c"}),
        serde_json::json!({"hash":"b","seeding_time_limit":1,"inactive_seeding_time":60}),
        serde_json::json!({"hash":"b","seeding_time_limit":1,"inactive_seeding_time_limit":-3}),
    ] {
        let info = serde_json::json!([{"hash":"a","seeding_time_limit":1,"inactive_seeding_time_limit":2},second]);
        let (app, requests, events) = share_limits_fixture("2.9.2", info, vec![]);
        let result = set_share_limits(
            app.state(),
            app.handle().clone(),
            vec!["a".into(), "b".into()],
            1,
            ShareLimitsPatch {
                ratio_limit: Some(1.5),
                ..Default::default()
            },
            None,
        )
        .await;
        assert!(result.is_err());
        assert_eq!(requests.lock().unwrap().len(), 1);
        assert!(events.lock().unwrap().is_empty());
    }
}

#[tokio::test]
async fn share_limits_require_confirmation_for_the_current_removal_action() {
    let info = serde_json::json!([{"hash":"a","ratio_limit":2,"seeding_time_limit":-1,
        "inactive_seeding_time_limit":-2,"share_limit_action":"RemoveWithContent"}]);
    let expected = "hashes=a&ratioLimit=-2&seedingTimeLimit=-1&inactiveSeedingTimeLimit=-2&shareLimitAction=RemoveWithContent";
    for confirmation in [
        None,
        Some(ShareLimitAction::Remove),
        Some(ShareLimitAction::RemoveWithContent),
    ] {
        let (app, requests, _) =
            share_limits_fixture("2.15.1", info.clone(), vec![(expected, 200, "")]);
        let result = set_share_limits(
            app.state(),
            app.handle().clone(),
            vec!["a".into()],
            1,
            ShareLimitsPatch {
                ratio_limit: Some(-2.0),
                ..Default::default()
            },
            confirmation,
        )
        .await;
        if confirmation == Some(ShareLimitAction::RemoveWithContent) {
            assert!(result.unwrap().success);
        } else {
            assert_eq!(result.unwrap_err(), "share_limits_removal_unconfirmed");
            assert_eq!(requests.lock().unwrap().len(), 1);
        }
    }
}

#[tokio::test]
async fn share_limits_abort_on_session_switch() {
    let s = sessions(
        200,
        r#"[{"hash":"abc","ratio_limit":1,"seeding_time_limit":60}]"#,
    );
    // First the switch during GET, then a stale dialog retry.
    for _ in 0..2 {
        let result = set_share_limits(
            s.app.state(),
            s.app.handle().clone(),
            vec!["abc".into()],
            1,
            ShareLimitsPatch {
                ratio_limit: Some(1.5),
                ..Default::default()
            },
            None,
        )
        .await;
        assert_eq!(result.unwrap_err(), "stale_session_generation");
    }
    assert_eq!(s.a.lock().unwrap().len(), 1);
    assert!(s.b.lock().unwrap().is_empty());
    assert!(s.events.lock().unwrap().is_empty());
}

#[cfg(feature = "desktop")]
mod rss_files {
    use super::*;
    use crate::commands::app::{
        transfer_selected_rules as transfer,
        RssRuleTransfer::{Export, Import},
    };

    const RULES: &str = "{ \"Show\": {\"serverOnly\":true, \"nested\":[123]} }\n";

    fn server(status: u16, body: &'static str) -> Sessions {
        let s = sessions(status, body);
        s.state.lock().unwrap().set_resolved_capabilities(
            "2.16.2".into(),
            "v5.3.0".into(),
            qb_core::capability::QbResolver::resolve("2.16.2", "v5.3.0"),
        );
        s
    }

    #[tokio::test]
    async fn round_trip_preserves_bytes_and_scopes_the_single_upload_and_refresh() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("private.json");
        std::fs::write(&path, "old").unwrap();
        let s = server(200, RULES);
        transfer(s.app.handle(), Export, "a", 1, Some(path.clone().into()))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            *s.a.lock().unwrap(),
            ["GET /api/v2/rss/exportRules HTTP/1.1"]
        );
        assert_eq!(std::fs::read_to_string(&path).unwrap(), RULES);
        assert!(s.b.lock().unwrap().is_empty());
        assert!(s.events.lock().unwrap().is_empty());

        let s = server(200, "");
        let result = transfer(s.app.handle(), Import, "a", 1, Some(path.into()))
            .await
            .unwrap()
            .unwrap();
        let requests = s.a.lock().unwrap();
        assert_eq!(requests.len(), 1);
        let body = requests[0]
            .strip_prefix("POST /api/v2/rss/importRules HTTP/1.1 ")
            .unwrap();
        let (boundary, part) = body.split_once("\r\n").unwrap();
        assert!(boundary.starts_with("--"));
        let disposition = r#"Content-Disposition: form-data; name="file"; filename="rules.json""#;
        assert_eq!(
            part,
            format!("{disposition}\r\nContent-Type: application/json\r\n\r\n{RULES}\r\n{boundary}--\r\n")
        );
        assert!(s.b.lock().unwrap().is_empty());
        assert_eq!(
            (result.server_id.as_deref(), result.session_generation),
            (Some("a"), 1)
        );
        assert_eq!(
            *s.events.lock().unwrap(),
            [r#"{"session_generation":1,"server_id":"a","resource":"rss"}"#]
        );
    }

    #[tokio::test]
    async fn cancel_stale_dialog_and_legacy_server_never_transfer() {
        let file = tempfile::NamedTempFile::new().unwrap();
        std::fs::write(file.path(), RULES).unwrap();
        let selected = Some(file.path().to_owned().into());
        let s = server(200, "{}");
        let legacy = sessions(200, "{}");
        legacy.state.lock().unwrap().set_resolved_capabilities(
            "2.16.1".into(),
            "v5.3.0".into(),
            qb_core::capability::QbResolver::resolve("2.16.1", "v5.3.0"),
        );
        for action in [Import, Export] {
            assert!(transfer(s.app.handle(), action, "a", 1, None)
                .await
                .unwrap()
                .is_none());
            for (id, generation) in [("b", 1), ("a", 2)] {
                assert_eq!(
                    transfer(s.app.handle(), action, id, generation, selected.clone())
                        .await
                        .unwrap_err(),
                    "stale_session_generation"
                );
            }
            assert!(
                transfer(legacy.app.handle(), action, "a", 1, selected.clone())
                    .await
                    .unwrap_err()
                    .contains("not supported")
            );
        }
        assert!(s.a.lock().unwrap().is_empty());
        assert!(legacy.a.lock().unwrap().is_empty());
        assert_eq!(std::fs::read_to_string(file.path()).unwrap(), RULES);
    }

    #[tokio::test]
    async fn failures_do_not_leak_data_refresh_or_replace_a_backup() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("private.json");
        let s = server(400, "private response");
        let import = || transfer(s.app.handle(), Import, "a", 1, Some(path.clone().into()));
        assert_eq!(import().await.unwrap_err(), "rss_file_read");
        for invalid in ["{private data", "[]"] {
            std::fs::write(&path, invalid).unwrap();
            assert_eq!(import().await.unwrap_err(), "invalid_rss_json");
        }
        assert!(s.a.lock().unwrap().is_empty());
        std::fs::write(&path, RULES).unwrap();
        let err = import().await.unwrap_err();
        assert!(err.contains("400") && !err.contains("private") && !err.contains("Show"));
        assert!(s.events.lock().unwrap().is_empty());

        for (status, body) in [(200, "private response"), (403, RULES)] {
            let s = server(status, body);
            let err = transfer(s.app.handle(), Export, "a", 1, Some(path.clone().into()))
                .await
                .unwrap_err();
            assert!(!err.contains("private") && !err.contains("Show"));
            assert_eq!(std::fs::read_to_string(&path).unwrap(), RULES);
        }
        let s = server(200, RULES);
        assert_eq!(
            transfer(
                s.app.handle(),
                Export,
                "a",
                1,
                Some(dir.path().to_owned().into())
            )
            .await
            .unwrap_err(),
            "rss_file_write"
        );
    }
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
async fn empty_add_skips_the_request_and_refresh() {
    let s = sessions(200, "Ok.");
    let options = serde_json::from_value(serde_json::json!({
        "urls": " \n\t\r\n", "torrent_files": []
    }))
    .unwrap();
    assert!(
        add_torrent_options(s.app.state(), s.app.handle().clone(), options)
            .await
            .is_err()
    );
    assert!(s.a.lock().unwrap().is_empty());
    assert!(s.events.lock().unwrap().is_empty());
}

#[tokio::test]
async fn add_sends_renderer_options_in_url_and_multipart_bodies() {
    // The bridge contract tests assert the adapters and mapper produce these payloads.
    const PAYLOADS: &str =
        include_str!("../../../packages/bridge/src/testing/fixtures/add-torrent-options.json");
    const EXPECTED: [[(&str, &str); 10]; 2] = [
        [
            ("upLimit", "0"),
            ("dlLimit", "0"),
            ("ratioLimit", "0"),
            ("seedingTimeLimit", "0"),
            ("autoTMM", "false"),
            ("sequentialDownload", "false"),
            ("firstLastPiecePrio", "false"),
            ("contentLayout", "NoSubfolder"),
            ("stopCondition", "FilesChecked"),
            ("addToTopOfQueue", "false"),
        ],
        [
            ("upLimit", "10"),
            ("dlLimit", "20"),
            ("ratioLimit", "30"),
            ("seedingTimeLimit", "40"),
            ("autoTMM", "true"),
            ("sequentialDownload", "false"),
            ("firstLastPiecePrio", "true"),
            ("contentLayout", "Subfolder"),
            ("stopCondition", "MetadataReceived"),
            ("addToTopOfQueue", "true"),
        ],
    ];
    let file = std::env::temp_dir().join(format!("taurent-add-{}.torrent", uuid::Uuid::new_v4()));
    std::fs::write(&file, b"torrent").unwrap();

    let payloads: [serde_json::Value; 2] = serde_json::from_str(PAYLOADS).unwrap();

    for (case, multipart) in [(0, false), (0, true), (1, false), (1, true)] {
        let (mut payload, expected) = (payloads[case].clone(), EXPECTED[case]);
        let s = sessions(200, "Ok.");
        if multipart {
            payload["torrent_files"] = serde_json::json!([file]);
        } else {
            payload["urls"] = "magnet:?xt=a".into();
        }
        let options = serde_json::from_value(payload).unwrap();

        add_torrent_options(s.app.state(), s.app.handle().clone(), options)
            .await
            .unwrap();

        let request = s.a.lock().unwrap()[0].clone();
        for (key, value) in expected {
            let field = if multipart {
                format!("name=\"{key}\"\r\n\r\n{value}\r\n")
            } else {
                format!("{key}={value}")
            };
            assert!(request.contains(&field), "{field} missing from {request}");
        }
    }
    std::fs::remove_file(file).unwrap();
}

#[tokio::test]
async fn failed_add_refreshes_the_captured_session() {
    for (status, body) in [(200, r#"{"success_count":1,"failure_count":0}"#), (415, "")] {
        let s = sessions(status, body);
        let options = serde_json::from_value(serde_json::json!({
            "urls": "magnet:?xt=a\nmagnet:?xt=b"
        }))
        .unwrap();
        assert!(
            add_torrent_options(s.app.state(), s.app.handle().clone(), options)
                .await
                .is_err()
        );
        assert_eq!(s.a.lock().unwrap().len(), 1);
        assert!(s.a.lock().unwrap()[0].starts_with("POST /api/v2/torrents/add HTTP/1.1 "));
        assert_eq!(
            *s.events.lock().unwrap(),
            [r#"{"session_generation":1,"server_id":"a","resource":"torrents"}"#]
        );
    }
}

#[tokio::test]
async fn add_deletes_source_files_only_when_every_file_is_confirmed() {
    // (status, body, files, command succeeds, files deleted)
    for (status, body, count, ok, deleted) in [
        (200, "Ok.", 1, true, true),
        (200, "Ok.", 2, true, false),
        (200, "Fails.", 1, false, false),
        (
            200,
            r#"{"success_count":1,"failure_count":1}"#,
            2,
            false,
            false,
        ),
        (415, "", 2, false, false),
    ] {
        let s = sessions(status, body);
        let files: Vec<_> = (0..count)
            .map(|_| {
                std::env::temp_dir().join(format!("taurent-add-{}.torrent", uuid::Uuid::new_v4()))
            })
            .collect();
        for file in &files {
            std::fs::write(file, b"torrent").unwrap();
        }
        let options = serde_json::from_value(serde_json::json!({
            "torrent_files": files, "delete_source_files_after_add": true
        }))
        .unwrap();

        let result = add_torrent_options(s.app.state(), s.app.handle().clone(), options).await;

        assert_eq!(result.is_ok(), ok, "{status} {body}");
        for file in &files {
            assert_eq!(!file.exists(), deleted, "{status} {body}");
            let _ = std::fs::remove_file(file);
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
        1,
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
async fn delete_rejects_a_stale_confirmation_even_for_a_matching_hash() {
    let state = create_session_state();
    let torrents = r#"[{"hash":"abc"}]"#;
    let (a_url, a) = record(200, torrents, || {});
    let (b_url, b) = record(200, torrents, || {});
    connect(&state, "a", &a_url);
    let generation = capture_request_context(&state).unwrap().session_generation;
    connect(&state, "b", &b_url);
    let app = tauri::test::mock_app();
    app.manage(state);
    let events = listen(&app);

    let result = delete_torrents(
        app.state(),
        app.handle().clone(),
        vec!["abc".into()],
        true,
        generation,
    )
    .await;

    assert_eq!(result.unwrap_err(), "stale_session_generation");
    assert!(a.lock().unwrap().is_empty());
    assert!(b.lock().unwrap().is_empty());
    assert!(events.lock().unwrap().is_empty());
}

#[tokio::test]
async fn failed_delete_is_not_replayed_and_emits_nothing() {
    for status in [500, 403, DROP_RESPONSE] {
        let s = sessions(status, "");

        let result = delete_torrents(
            s.app.state(),
            s.app.handle().clone(),
            vec!["abc".into()],
            false,
            1,
        )
        .await;

        assert!(result.is_err());
        assert_eq!(
            *s.a.lock().unwrap(),
            ["POST /api/v2/torrents/delete HTTP/1.1"]
        );
        assert!(s.b.lock().unwrap().is_empty());
        assert!(s.events.lock().unwrap().is_empty());
    }
}

#[tokio::test]
async fn raw_maindata_delta_omits_invalid_server_state_fields() {
    let (url, _) = record(
        200,
        r#"{"rid":2,"server_state":{"queued_tracker_announces":false,"request_latency":1.5,"session_state":"paused","dl_info_speed":42}}"#,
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

fn resolve(state: &SessionStateHandle, webapi: &str) {
    state.lock().unwrap().set_resolved_capabilities(
        webapi.into(),
        "v5.3.0".into(),
        qb_core::capability::QbResolver::resolve(webapi, "v5.3.0"),
    );
}

#[tokio::test]
async fn torrent_comment_posts_verbatim_and_invalidates_only_the_captured_properties() {
    for (comment, encoded, status, body) in [
        ("  雪&=+%#\n  ", "++%E9%9B%AA%26%3D%2B%25%23%0A++", 200, ""),
        ("", "", 200, "Ok."),
        ("private", "private", 409, "private"),
        ("private", "private", 200, "Fails."),
    ] {
        let s = sessions(status, body);
        resolve(&s.state, "2.15.1");
        let result = crate::commands::torrents::set_torrent_comment(
            s.app.state(),
            s.app.handle().clone(),
            "abc".into(),
            comment.into(),
            1,
        )
        .await;
        assert_eq!(
            *s.a.lock().unwrap(),
            [format!(
                "POST /api/v2/torrents/setComment HTTP/1.1 hashes=abc&comment={encoded}"
            )]
        );
        assert!(s.b.lock().unwrap().is_empty());
        if status != 200 || body == "Fails." {
            assert!(!result.unwrap_err().contains(comment));
            assert!(s.events.lock().unwrap().is_empty());
        } else {
            let response = result.unwrap();
            assert_eq!(
                (response.server_id.as_deref(), response.session_generation),
                (Some("a"), 1)
            );
            assert_eq!(
                *s.events.lock().unwrap(),
                [r#"{"session_generation":1,"server_id":"a","resource":"torrent-properties:abc"}"#]
            );
        }
    }
}

#[tokio::test]
async fn torrent_comment_skips_unsupported_stale_and_bulk_requests() {
    let s = sessions(200, "");
    for (api, hash, generation) in [
        ("2.15.0", "abc", 1),
        ("2.15.1", "abc", 0),
        ("2.15.1", "all", 1),
        ("2.15.1", "abc|def", 1),
        ("2.15.1", "", 1),
    ] {
        resolve(&s.state, api);
        crate::commands::torrents::set_torrent_comment(
            s.app.state(),
            s.app.handle().clone(),
            hash.into(),
            "draft".into(),
            generation,
        )
        .await
        .unwrap_err();
    }
    assert!(s.a.lock().unwrap().is_empty());
    assert!(s.events.lock().unwrap().is_empty());
}

#[tokio::test]
async fn free_space_skips_unsupported_servers() {
    let s = sessions(200, "1");
    resolve(&s.state, "2.15.1");
    let result =
        crate::commands::preferences::get_free_space_at_path(s.app.state(), "/d".into()).await;
    assert!(result.unwrap_err().contains("does not report"));
    assert!(s.a.lock().unwrap().is_empty());
}

#[tokio::test]
async fn free_space_parses_the_wire_response_on_the_captured_session() {
    for (status, body, expected) in [
        (200, "1099511627776", Ok(Some(1_099_511_627_776))),
        (200, "0", Ok(Some(0))),
        (200, "-1", Ok(None)),
        (200, "-2", Err("Invalid free space")),
        (200, "1.5", Err("Invalid free space")),
        (200, "", Err("Invalid free space")),
        (200, "<html>", Err("Invalid free space")),
        (500, "1", Err("HTTP 500")),
    ] {
        let s = sessions(status, body);
        resolve(&s.state, "2.15.2");
        let result = crate::commands::preferences::get_free_space_at_path(
            s.app.state(),
            "/data/A & B+C".into(),
        )
        .await;
        match expected {
            Ok(free_space) => {
                let response = result.unwrap();
                assert_eq!(response.free_space, free_space, "{body}");
                assert_eq!(response.server_id.as_deref(), Some("a"));
                assert_eq!(response.session_generation, 1);
            }
            Err(error) => {
                let message = result.err().unwrap();
                assert!(message.contains(error), "{body}: {message}");
                assert!(!message.contains("/data"), "{message}");
            }
        }
        assert_eq!(
            *s.a.lock().unwrap(),
            ["GET /api/v2/app/getFreeSpaceAtPath?path=%2Fdata%2FA+%26+B%2BC HTTP/1.1"]
        );
        assert!(s.b.lock().unwrap().is_empty());
    }
}

#[tokio::test]
async fn session_pause_skips_unsupported_servers() {
    let s = sessions(200, "");
    resolve(&s.state, "2.16.1");
    let result =
        crate::commands::transfer::set_session_paused(s.app.state(), s.app.handle().clone(), true)
            .await;
    assert!(result.unwrap_err().contains("does not support"));
    assert!(s.a.lock().unwrap().is_empty());
}

#[tokio::test]
async fn session_pause_posts_once_and_reports_failures() {
    for (paused, endpoint) in [(true, "pauseSession"), (false, "resumeSession")] {
        for status in [200, 500] {
            let s = sessions(status, "");
            resolve(&s.state, "2.16.2");
            let result = crate::commands::transfer::set_session_paused(
                s.app.state(),
                s.app.handle().clone(),
                paused,
            )
            .await;
            match result {
                Ok(response) => {
                    assert_eq!(status, 200);
                    assert_eq!(response.server_id.as_deref(), Some("a"));
                    assert_eq!(response.session_generation, 1);
                }
                Err(message) => assert!(status == 500 && message.contains("HTTP 500"), "{message}"),
            }
            assert_eq!(
                *s.a.lock().unwrap(),
                [format!("POST /api/v2/transfer/{endpoint} HTTP/1.1")]
            );
            assert!(s.b.lock().unwrap().is_empty());
        }
    }
}

#[tokio::test]
async fn global_limits_post_only_the_requested_transfer_limit() {
    let s = sessions(200, "");
    crate::commands::transfer::set_download_limit(s.app.state(), s.app.handle().clone(), 1024)
        .await
        .unwrap();
    assert_eq!(
        *s.a.lock().unwrap(),
        ["POST /api/v2/transfer/setDownloadLimit HTTP/1.1 limit=1024"]
    );
    assert!(s.b.lock().unwrap().is_empty());

    let s = sessions(200, "");
    crate::commands::transfer::set_upload_limit(s.app.state(), s.app.handle().clone(), 2048)
        .await
        .unwrap();
    assert_eq!(
        *s.a.lock().unwrap(),
        ["POST /api/v2/transfer/setUploadLimit HTTP/1.1 limit=2048"]
    );
    assert!(s.b.lock().unwrap().is_empty());
}

const SPEED_LIMITS: qb_core::SpeedLimitsDto = qb_core::SpeedLimitsDto {
    up_limit: 0,
    dl_limit: 1500,
    alt_up_limit: 1024,
    alt_dl_limit: 2_147_483_647,
};

#[tokio::test]
async fn speed_limits_skip_unsupported_stale_and_out_of_range_requests() {
    let s = sessions(200, "");
    let set = |limits, generation| {
        crate::commands::transfer::set_speed_limits(
            s.app.state(),
            s.app.handle().clone(),
            limits,
            generation,
        )
    };
    resolve(&s.state, "2.15.4");
    let read = crate::commands::transfer::get_speed_limits(s.app.state()).await;
    assert!(read.unwrap_err().contains("does not support"));
    let write = set(SPEED_LIMITS, 1).await;
    assert!(write.unwrap_err().contains("does not support"));

    resolve(&s.state, "2.16.0");
    let stale = set(SPEED_LIMITS, 0).await;
    assert!(stale.unwrap_err().contains("session changed"));
    let too_large = qb_core::SpeedLimitsDto {
        alt_dl_limit: 2_147_483_648,
        ..SPEED_LIMITS
    };
    let overflow = set(too_large, 1).await;
    assert!(overflow.unwrap_err().contains("too large"));
    assert!(s.a.lock().unwrap().is_empty());
}

#[tokio::test]
async fn speed_limits_read_requires_all_four_fields() {
    let complete =
        r#"{"up_limit":0,"dl_limit":1500,"alt_up_limit":1024,"alt_dl_limit":2147483647}"#;
    for (status, body, error) in [
        (200, complete, None),
        (
            200,
            r#"{"up_limit":0,"dl_limit":1,"alt_up_limit":2}"#,
            Some("speed limits"),
        ),
        (
            200,
            r#"{"up_limit":-1,"dl_limit":1,"alt_up_limit":2,"alt_dl_limit":3}"#,
            Some("speed limits"),
        ),
        (200, "[0,1,2,3]", Some("speed limits")),
        (500, complete, Some("HTTP 500")),
    ] {
        let s = sessions(status, body);
        resolve(&s.state, "2.16.0");
        let result = crate::commands::transfer::get_speed_limits(s.app.state()).await;
        match error {
            None => assert_eq!(result.unwrap().limits, SPEED_LIMITS),
            Some(error) => {
                let message = result.unwrap_err();
                assert!(message.contains(error), "{body}: {message}");
            }
        }
        assert_eq!(
            *s.a.lock().unwrap(),
            ["GET /api/v2/transfer/getSpeedLimits HTTP/1.1"]
        );
    }
}

#[tokio::test]
async fn speed_limits_write_posts_once_and_reports_failures() {
    for status in [200, 500] {
        let s = sessions(status, "");
        resolve(&s.state, "2.16.0");
        let result = crate::commands::transfer::set_speed_limits(
            s.app.state(),
            s.app.handle().clone(),
            SPEED_LIMITS,
            1,
        )
        .await;
        match result {
            Ok(response) => assert_eq!((status, response.session_generation), (200, 1)),
            Err(message) => assert!(status == 500 && message.contains("HTTP 500"), "{message}"),
        }
        assert_eq!(
            *s.a.lock().unwrap(),
            ["POST /api/v2/transfer/setSpeedLimits HTTP/1.1 up_limit=0&dl_limit=1500&alt_up_limit=1024&alt_dl_limit=2147483647"]
        );
        let events = s.events.lock().unwrap();
        if status == 200 {
            assert_eq!(events.len(), 1, "{events:?}");
            assert!(events[0].contains(r#""transfer""#), "{events:?}");
        } else {
            assert!(events.is_empty(), "{events:?}");
        }
        assert!(s.b.lock().unwrap().is_empty());
    }
}

#[cfg(feature = "desktop")]
mod file_download {
    use super::*;
    use crate::commands::download::{save_selected_file, FileDownload};
    use std::fs;
    use std::time::Duration;
    use tokio::sync::oneshot;
    use tokio::time::{sleep, timeout};

    const BYTES: &[u8] = b"\0\xff\x80\r\n\x01";

    fn download() -> FileDownload {
        FileDownload {
            hash: "abc".into(),
            index: 7,
            name: "file.bin".into(),
            size: BYTES.len() as u64,
            server_id: "a".into(),
            session_generation: 1,
            download_id: uuid::Uuid::new_v4().to_string(),
        }
    }

    fn session(url: &str, version: &str) -> SessionStateHandle {
        let state = create_session_state();
        connect(&state, "a", url);
        state.lock().unwrap().set_resolved_capabilities(
            version.into(),
            String::new(),
            qb_core::capability::QbResolver::resolve(version, ""),
        );
        state
    }

    #[tokio::test]
    async fn only_supported_current_sessions_can_save_a_new_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("new");
        let (url, requests) = record(200, "abcdef", || {});
        let state = session(&url, "2.16.0");
        let save = async |state: &SessionStateHandle, file| {
            let (_cancel, rx) = oneshot::channel();
            save_selected_file(state, file, path.clone(), rx).await
        };
        let mut stale = download();
        stale.session_generation = 0;
        assert_eq!(save(&state, stale).await, Err("stale_session_generation"));
        let legacy = session(&url, "2.15.0");
        assert_eq!(save(&legacy, download()).await, Err("download_unsupported"));
        assert!(requests.lock().unwrap().is_empty());
        assert!(!path.exists());
        assert_eq!(save(&state, download()).await, Ok(true));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let reference = dir.path().join("reference");
            fs::write(&reference, "").unwrap();
            assert_eq!(
                path.metadata().unwrap().permissions().mode(),
                reference.metadata().unwrap().permissions().mode()
            );
        }
        assert_eq!(fs::read(path).unwrap(), b"abcdef");
    }

    #[tokio::test]
    async fn preserves_a_file_created_during_download() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("new");
        let other_writer = path.clone();
        let (url, _) = record(200, "abcdef", move || {
            fs::write(other_writer, "other").unwrap()
        });
        let state = session(&url, "2.16.0");
        let (_cancel, rx) = oneshot::channel();
        let result = save_selected_file(&state, download(), path.clone(), rx).await;
        assert_eq!(result, Err("file_write_failed"));
        assert_eq!(fs::read(path).unwrap(), b"other");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[tokio::test]
    async fn upstream_errors_preserve_the_destination_and_hide_response_bodies() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("existing");
        fs::write(&path, "old").unwrap();
        for (status, body, expected) in [
            (404, "Torrent not found", "torrent_not_found"),
            (
                409,
                "Torrent metadata not available",
                "metadata_unavailable",
            ),
            (409, "File not fully downloaded", "file_incomplete"),
            (
                409,
                "Datei nicht vollständig heruntergeladen",
                "file_unavailable",
            ),
            (409, "Invalid file index", "file_unavailable"),
            (500, "private response", "download_failed"),
            (200, "short", "download_failed"),
        ] {
            let (url, _) = record(status, body, || {});
            let state = session(&url, "2.16.0");
            let (_cancel, rx) = oneshot::channel();
            let result = save_selected_file(&state, download(), path.clone(), rx).await;
            assert_eq!(result, Err(expected));
            assert_eq!(fs::read(&path).unwrap(), b"old");
            assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        }
    }

    #[tokio::test]
    async fn streams_exact_bytes_and_discards_interrupted_or_stalled_writes() {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        for outcome in ["success", "truncated", "cancel", "switch", "disconnect"] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("existing");
            fs::write(&path, "old").unwrap();
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let state = session(
                &format!("http://{}", listener.local_addr().unwrap()),
                "2.16.0",
            );
            // A shorter total timeout than the successful transfer exercises the override.
            state.lock().unwrap().refresh_session(
                reqwest::Client::builder()
                    .no_proxy()
                    .timeout(Duration::from_millis(50))
                    .build()
                    .unwrap(),
                "SID=a".into(),
            );
            let (cancel, rx) = oneshot::channel();
            let handle = state.clone();
            let dest = path.clone();
            let transfer =
                tokio::spawn(
                    async move { save_selected_file(&handle, download(), dest, rx).await },
                );
            let result = timeout(Duration::from_secs(3), async {
                let mut stream = listener.accept().await.unwrap().0;
                let mut lines = tokio::io::BufReader::new(&mut stream).lines();
                assert_eq!(
                    lines.next_line().await.unwrap().unwrap(),
                    "GET /api/v2/torrents/downloadFile?hash=abc&file=7 HTTP/1.1"
                );
                let mut authenticated = false;
                while let Some(line) = lines.next_line().await.unwrap() {
                    if line.is_empty() {
                        break;
                    }
                    authenticated |= line.eq_ignore_ascii_case("cookie: SID=a");
                }
                assert!(authenticated);
                let header = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n", BYTES.len());
                stream.write_all(header.as_bytes()).await.unwrap();
                stream.write_all(&BYTES[..2]).await.unwrap();
                // Wait for a real partial write before interrupting the idle stream.
                while !fs::read_dir(dir.path())
                    .unwrap()
                    .any(|entry| entry.unwrap().metadata().unwrap().len() == 2)
                {
                    sleep(Duration::from_millis(5)).await;
                }
                assert_eq!(fs::read(&path).unwrap(), b"old");
                let expected = match outcome {
                    "success" => {
                        sleep(Duration::from_millis(100)).await;
                        stream.write_all(&BYTES[2..]).await.unwrap();
                        Ok(true)
                    }
                    "truncated" => {
                        drop(stream);
                        Err("download_failed")
                    }
                    "cancel" => {
                        cancel.send(()).unwrap();
                        Ok(false)
                    }
                    "switch" => {
                        connect(&state, "b", &record(200, "", || {}).0);
                        Err("stale_session_generation")
                    }
                    "disconnect" => {
                        state.lock().unwrap().disconnect();
                        Err("stale_session_generation")
                    }
                    _ => unreachable!(),
                };
                assert_eq!(transfer.await.unwrap(), expected, "{outcome}");
            })
            .await;
            result.unwrap();
            assert_eq!(
                fs::read(&path).unwrap(),
                if outcome == "success" { BYTES } else { b"old" }
            );
            assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        }
    }
}
