//! Canonical shared app command group.
//!
//! Contains app-level commands that are truly app-scoped and don't fit into
//! other categories: global download/upload limits and RSS items/rules.

use crate::client::{qb_get_rss_items, qb_get_rss_rules};
use crate::session::{emit_resource_invalidated, SessionStateHandle};
use qb_core::{RssItemDto, RssRuleDto};
use serde::{Deserialize, Serialize};
use tauri::State;

// Re-export OperationResponse from torrents for convenience
pub use crate::commands::torrents::OperationResponse;

// ============================================================================
// RSS response envelopes (T142.2)
// ============================================================================
//
// `get_rss_items` / `get_rss_rules` return typed envelopes containing the
// parsed `items` / `rules` arrays plus real session context
// (`session_generation`, `server_id`). This mirrors the envelope pattern
// used by other parsed-DTO Tauri commands (e.g. `TorrentPropertiesResponse`,
// `TorrentTrackersResponse`) and removes the legacy `unknown` + synthetic
// envelope workaround in `@taurent/bridge`.

/// Response envelope for `get_rss_items`. `items` is the flat list of
/// `RssItemDto` rows produced by `qb-core::parse_rss_items`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RssItemsResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub items: Vec<RssItemDto>,
}

/// Response envelope for `get_rss_rules`. `rules` is the flat list of
/// `RssRuleDto` rows produced by `qb-core::parse_rss_rules`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RssRulesResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub rules: Vec<RssRuleDto>,
}

// ============================================================================
// Global limit commands (mobile-only - set per-torrent limits are in torrents)
// ============================================================================

#[tauri::command]
pub async fn set_global_download_limit(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    limit: i64,
) -> Result<OperationResponse, String> {
    let request = crate::client::capture_request_context(&state)?;

    let path = "/api/v2/torrents/setDownloadLimit";
    let limit_str = limit.to_string();
    let _ =
        crate::client::qb_post(&request, path, &[("hashes", "all"), ("limit", &limit_str)]).await?;

    emit_resource_invalidated(
        &app,
        request.session_generation,
        request.server_id.clone(),
        "preferences".to_string(),
    );

    Ok(OperationResponse {
        session_generation: request.session_generation,
        server_id: request.server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn set_global_upload_limit(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    limit: i64,
) -> Result<OperationResponse, String> {
    let request = crate::client::capture_request_context(&state)?;

    let path = "/api/v2/torrents/setUploadLimit";
    let limit_str = limit.to_string();
    let _ =
        crate::client::qb_post(&request, path, &[("hashes", "all"), ("limit", &limit_str)]).await?;

    emit_resource_invalidated(
        &app,
        request.session_generation,
        request.server_id.clone(),
        "preferences".to_string(),
    );

    Ok(OperationResponse {
        session_generation: request.session_generation,
        server_id: request.server_id,
        success: true,
    })
}

// ============================================================================
// RSS commands
// ============================================================================

#[tauri::command]
pub async fn get_rss_items(
    state: State<'_, SessionStateHandle>,
) -> Result<RssItemsResponse, String> {
    let request = crate::client::capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let items = qb_get_rss_items(&request).await?;

    Ok(RssItemsResponse {
        session_generation: gen,
        server_id,
        items,
    })
}

#[tauri::command]
pub async fn get_rss_rules(
    state: State<'_, SessionStateHandle>,
) -> Result<RssRulesResponse, String> {
    let request = crate::client::capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let rules = qb_get_rss_rules(&request).await?;

    Ok(RssRulesResponse {
        session_generation: gen,
        server_id,
        rules,
    })
}

#[tauri::command]
pub async fn add_rss_feed(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    path: String,
    url: String,
) -> Result<OperationResponse, String> {
    let request = crate::client::capture_request_context(&state)?;

    let _ = crate::client::qb_add_rss_feed(&request, &url, &path).await?;

    emit_resource_invalidated(
        &app,
        request.session_generation,
        request.server_id.clone(),
        "rss".to_string(),
    );

    Ok(OperationResponse {
        session_generation: request.session_generation,
        server_id: request.server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn set_rss_feed_url(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    path: String,
    url: String,
) -> Result<OperationResponse, String> {
    let request = crate::client::capture_request_context(&state)?;

    let _ = crate::client::qb_set_rss_feed_url(&request, &path, &url).await?;

    emit_resource_invalidated(
        &app,
        request.session_generation,
        request.server_id.clone(),
        "rss".to_string(),
    );

    Ok(OperationResponse {
        session_generation: request.session_generation,
        server_id: request.server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn remove_rss_item(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    path: String,
) -> Result<OperationResponse, String> {
    let request = crate::client::capture_request_context(&state)?;

    let _ = crate::client::qb_remove_rss_item(&request, &path).await?;

    emit_resource_invalidated(
        &app,
        request.session_generation,
        request.server_id.clone(),
        "rss".to_string(),
    );

    Ok(OperationResponse {
        session_generation: request.session_generation,
        server_id: request.server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn set_rss_rule(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    rule_name: String,
    rule_def: String,
) -> Result<OperationResponse, String> {
    let request = crate::client::capture_request_context(&state)?;

    let _ = crate::client::qb_set_rss_rule(&request, &rule_name, &rule_def).await?;

    emit_resource_invalidated(
        &app,
        request.session_generation,
        request.server_id.clone(),
        "rss".to_string(),
    );

    Ok(OperationResponse {
        session_generation: request.session_generation,
        server_id: request.server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn rename_rss_rule(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    rule_name: String,
    new_rule_name: String,
) -> Result<OperationResponse, String> {
    let request = crate::client::capture_request_context(&state)?;

    let _ = crate::client::qb_rename_rss_rule(&request, &rule_name, &new_rule_name).await?;

    emit_resource_invalidated(
        &app,
        request.session_generation,
        request.server_id.clone(),
        "rss".to_string(),
    );

    Ok(OperationResponse {
        session_generation: request.session_generation,
        server_id: request.server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn clone_rss_rule<R: tauri::Runtime>(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle<R>,
    source_name: String,
    clone_name: String,
) -> Result<OperationResponse, String> {
    let request = crate::client::capture_request_context(&state)?;

    crate::client::qb_clone_rss_rule(&request, &source_name, &clone_name).await?;

    emit_resource_invalidated(
        &app,
        request.session_generation,
        request.server_id.clone(),
        "rss".to_string(),
    );

    Ok(OperationResponse {
        session_generation: request.session_generation,
        server_id: request.server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn remove_rss_rule(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    rule_name: String,
) -> Result<OperationResponse, String> {
    let request = crate::client::capture_request_context(&state)?;

    let _ = crate::client::qb_remove_rss_rule(&request, &rule_name).await?;

    emit_resource_invalidated(
        &app,
        request.session_generation,
        request.server_id.clone(),
        "rss".to_string(),
    );

    Ok(OperationResponse {
        session_generation: request.session_generation,
        server_id: request.server_id,
        success: true,
    })
}

#[cfg(feature = "desktop")]
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RssRuleTransfer {
    Import,
    Export,
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn transfer_rss_rules(
    window: tauri::Window,
    action: RssRuleTransfer,
    server_id: String,
    session_generation: u64,
) -> Result<Option<OperationResponse>, String> {
    use tauri::Manager;
    use tauri_plugin_dialog::DialogExt;

    // Keep file access confined to the native picker. The save dialog also
    // confirms overwrites. No renderer-supplied path or rule data crosses IPC.
    let app = window.app_handle().clone();
    let selection = tokio::task::spawn_blocking(move || {
        let picker = window
            .dialog()
            .file()
            .set_parent(&window)
            .add_filter("JSON", &["json"]);
        match action {
            RssRuleTransfer::Import => picker.blocking_pick_file(),
            RssRuleTransfer::Export => picker.set_file_name("rss-rules.json").blocking_save_file(),
        }
    })
    .await
    .map_err(|_| "rss_file_dialog")?;

    transfer_selected_rules(&app, action, &server_id, session_generation, selection).await
}

#[cfg(feature = "desktop")]
pub(crate) async fn transfer_selected_rules<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    action: RssRuleTransfer,
    server_id: &str,
    session_generation: u64,
    selection: Option<tauri_plugin_dialog::FilePath>,
) -> Result<Option<OperationResponse>, String> {
    use crate::client::{capture_request_context, rss_failure};
    use qb_core::client::{qb_export_rss_rules, qb_import_rss_rules};
    use std::io::Write;
    use tauri::Manager;

    let Some(selection) = selection else {
        return Ok(None);
    };
    let path = selection.into_path().map_err(|_| "rss_file_dialog")?;
    let request = capture_request_context(&app.state())?;
    if request.session_generation != session_generation
        || request.server_id.as_deref() != Some(server_id)
    {
        return Err("stale_session_generation".into());
    }
    if !request.capabilities.supports_rss_rule_import_export {
        return Err("RSS rule import and export are not supported".into());
    }
    let client = &request.client;
    let url = &request.base_url;
    let cookie = &request.session_cookie;
    match action {
        RssRuleTransfer::Import => {
            let bytes = tokio::fs::read(path).await.map_err(|_| "rss_file_read")?;
            qb_import_rss_rules(client, url, cookie, bytes)
                .await
                .map_err(|err| {
                    if err.is_invalid_response() {
                        "invalid_rss_json".to_string()
                    } else {
                        rss_failure(&request, "POST", "/api/v2/rss/importRules", err)
                    }
                })?;
            emit_resource_invalidated(
                app,
                session_generation,
                request.server_id.clone(),
                "rss".into(),
            );
        }
        RssRuleTransfer::Export => {
            let bytes = qb_export_rss_rules(client, url, cookie)
                .await
                .map_err(|err| rss_failure(&request, "GET", "/api/v2/rss/exportRules", err))?;
            // Replace an existing backup only once the entire new file is written.
            tokio::task::spawn_blocking(move || -> std::io::Result<()> {
                let mut file = tempfile::NamedTempFile::new_in(
                    path.parent().ok_or(std::io::ErrorKind::InvalidInput)?,
                )?;
                file.write_all(&bytes)?;
                file.as_file().sync_all()?;
                file.persist(path)?;
                Ok(())
            })
            .await
            .map_err(|_| "rss_file_write")?
            .map_err(|_| "rss_file_write")?;
        }
    }
    Ok(Some(OperationResponse {
        session_generation,
        server_id: request.server_id,
        success: true,
    }))
}
