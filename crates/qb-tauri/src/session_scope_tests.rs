//! Switches the active session while a request is in flight and checks that
//! destination, response scope and event scope stay with the captured one.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

use qb_core::session::ServerIdentity;
use tauri::{Listener, Manager};

use crate::client::{capture_request_context, qb_sync_maindata_with_request};
use crate::commands::torrents::{delete_torrents, set_sequential_download};
use crate::session::{create_session_state, session_health_check, SessionStateHandle};

type Requests = Arc<Mutex<Vec<String>>>;

/// Recording transport: a local HTTP server that logs each request line and
/// runs `on_request` before answering.
fn record(
    status: u16,
    body: &'static str,
    on_request: impl Fn() + Send + 'static,
) -> (String, Requests) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let requests = Requests::default();
    let log = requests.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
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
            reader.read_exact(&mut vec![0; length]).unwrap();
            log.lock().unwrap().push(request_line.trim().to_string());
            on_request();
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
    app: tauri::App<tauri::test::MockRuntime>,
    state: SessionStateHandle,
    a: Requests,
    b: Requests,
    events: Requests,
}

/// Connected to server A; A's first response arrives after a switch to B.
fn sessions(status: u16, body: &'static str) -> Sessions {
    let state = create_session_state();
    let (b_url, b) = record(200, "[]", || {});
    let switch = state.clone();
    let (a_url, a) = record(status, body, move || {
        if switch.lock().unwrap().get_state().session_generation == 1 {
            connect(&switch, "b", &b_url);
        }
    });
    connect(&state, "a", &a_url);

    let app = tauri::test::mock_app();
    app.manage(state.clone());
    let events = Requests::default();
    for name in ["resource-invalidated", "session-changed"] {
        let log = events.clone();
        app.listen_any(name, move |event| {
            log.lock().unwrap().push(event.payload().to_string());
        });
    }
    Sessions {
        app,
        state,
        a,
        b,
        events,
    }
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
async fn stale_403_neither_logs_in_nor_fails_the_new_session() {
    let s = sessions(403, "");
    let request = capture_request_context(&s.state).unwrap();

    let result = qb_sync_maindata_with_request(&request, &s.state, Some(1)).await;

    assert_eq!(result.unwrap_err(), "stale_session_generation");
    assert_eq!(s.a.lock().unwrap().len(), 1);
    assert!(s.b.lock().unwrap().is_empty());

    let s = sessions(403, "");
    let result = session_health_check(s.app.state(), s.app.handle().clone()).await;

    assert_eq!(result.unwrap_err(), "stale_session_generation");
    assert!(s.events.lock().unwrap().is_empty());
    assert_eq!(
        s.state.lock().unwrap().get_state().status,
        qb_core::SessionStatus::Connected
    );
}
