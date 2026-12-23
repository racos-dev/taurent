//! Canonical shared torrents command group.

use crate::client::{capture_request_context, qb_get, qb_post, SessionRequestContext};
use crate::commands::transfer::{DownloadLimitResponse, UploadLimitResponse};
use crate::session::{emit_resource_invalidated, SessionStateHandle};
use qb_core::client::torrent_action_succeeded;
use qb_core::normalize::{build_add_torrent_options, split_tags};
use qb_core::share_limits::{ShareLimitAction, ShareLimitsPatch};
use qb_core::{
    parse_search_plugins, parse_search_results, parse_search_start_id, parse_search_statuses,
    parse_sync_torrent_peers, parse_torrent_files, parse_torrent_list, parse_torrent_properties,
    parse_torrent_trackers, parse_webseeds, SearchPluginDto, SearchResultsDto, SearchStatusDto,
    TorrentDto, TorrentFileDto, TorrentPropertiesDto, TrackerDto, WebSeedDto,
};
use serde::{Deserialize, Serialize};
use tauri::State;

// ============================================================================
// Shared DTOs
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TorrentListResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    /// Typed torrent list parsed from `/api/v2/torrents/info` via
    /// `qb_core::parse_torrent_list`. Malformed upstream payloads fail at the
    /// Rust boundary rather than being exposed as raw JSON. `tags` is
    /// preserved as qBittorrent's comma-separated string; UI consumers should
    /// use `parseTorrentTags` from `@taurent/shared` for membership checks.
    pub torrents: Vec<TorrentDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TorrentListQuery {
    pub filter: Option<String>,
    pub category: Option<String>,
    pub tag: Option<String>,
    pub sort: Option<String>,
    pub reverse: Option<bool>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
    pub hashes: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TorrentPropertiesResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub properties: TorrentPropertiesDto,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TorrentTrackersResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub trackers: Vec<TrackerDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TorrentFilesResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub files: Vec<TorrentFileDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OperationResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub success: bool,
}

/// Options for adding a torrent (mobile flavor).
#[derive(Clone, Serialize, Deserialize)]
pub struct AddTorrentOptions {
    pub urls: Option<String>,
    pub torrent_files: Option<Vec<String>>,
    pub delete_source_files_after_add: Option<bool>,
    pub savepath: Option<String>,
    pub category: Option<String>,
    pub tags: Option<String>,
    #[serde(rename = "skip_checking")]
    pub skip_checking: Option<bool>,
    pub paused: Option<bool>,
    #[serde(rename = "root_folder")]
    pub root_folder: Option<bool>,
    pub rename: Option<String>,
    #[serde(rename = "upLimit")]
    pub up_limit: Option<i64>,
    #[serde(rename = "dlLimit")]
    pub dl_limit: Option<i64>,
    #[serde(rename = "ratioLimit")]
    pub ratio_limit: Option<f64>,
    #[serde(rename = "seedingTimeLimit")]
    pub seeding_time_limit: Option<i64>,
    #[serde(rename = "autoTMM")]
    pub auto_tmm: Option<bool>,
    #[serde(rename = "sequentialDownload")]
    pub sequential_download: Option<bool>,
    #[serde(rename = "firstLastPiecePrio")]
    pub first_last_piece_prio: Option<bool>,
    #[serde(rename = "contentLayout")]
    pub content_layout: Option<String>,
    #[serde(rename = "stopCondition")]
    pub stop_condition: Option<String>,
    #[serde(rename = "addToTop")]
    pub add_to_top: Option<bool>,
}

/// Returns whether every entry was confirmed, so source files can be removed.
fn validate_add_response(
    response: &serde_json::Value,
    total_entries: usize,
) -> Result<bool, String> {
    if torrent_action_succeeded(response) {
        // Legacy success only guarantees that at least one entry was added.
        return Ok(total_entries == 1);
    }

    const UNCONFIRMED: &str =
        "Could not confirm the add result. Check the torrent list before retrying.";
    let success = response["success_count"].as_u64().ok_or(UNCONFIRMED)?;
    let failure = response["failure_count"].as_u64().ok_or(UNCONFIRMED)?;
    let pending = match response.get("pending_count") {
        Some(value) => value.as_u64().ok_or(UNCONFIRMED)?,
        None => 0,
    };

    if failure > 0 || success.saturating_add(pending) < total_entries as u64 {
        return Err(
            "Failed to add some or all torrents. Check the torrent list before retrying.".into(),
        );
    }
    Ok(pending == 0)
}

fn delete_uploaded_torrent_sources(file_paths: &[String]) {
    for file_path in file_paths {
        let path = std::path::Path::new(file_path);
        let is_torrent_file = path
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| extension.eq_ignore_ascii_case("torrent"));

        if !is_torrent_file {
            log::warn!("Skipping source deletion for non-.torrent file");
            continue;
        }

        if let Err(error) = std::fs::remove_file(path) {
            log::warn!(
                "Torrent was added, but its source file could not be deleted: {}",
                error.kind()
            );
        }
    }
}

// ============================================================================
// Torrent list and properties
// ============================================================================

#[tauri::command]
pub async fn get_torrent_list(
    state: State<'_, SessionStateHandle>,
    query: Option<TorrentListQuery>,
) -> Result<TorrentListResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();
    let query = query.unwrap_or_default();

    let mut path = "/api/v2/torrents/info?_=1".to_string();
    if let Some(f) = query.filter {
        path.push_str(&format!("&filter={}", urlencoding::encode(&f)));
    }
    if let Some(c) = query.category {
        path.push_str(&format!("&category={}", urlencoding::encode(&c)));
    }
    if let Some(t) = query.tag {
        path.push_str(&format!("&tag={}", urlencoding::encode(&t)));
    }
    if let Some(s) = query.sort {
        path.push_str(&format!("&sort={}", urlencoding::encode(&s)));
    }
    if let Some(r) = query.reverse {
        path.push_str(&format!("&reverse={}", if r { "1" } else { "0" }));
    }
    if let Some(l) = query.limit {
        path.push_str(&format!("&limit={}", l));
    }
    if let Some(o) = query.offset {
        path.push_str(&format!("&offset={}", o));
    }
    if let Some(ref h) = query.hashes {
        if !h.is_empty() {
            path.push_str(&format!("&hashes={}", h.join("|")));
        }
    }

    let raw = qb_get(&request, &path).await?;
    let torrents = parse_torrent_list(&raw).map_err(|e| e.to_string())?;

    Ok(TorrentListResponse {
        session_generation: gen,
        server_id,
        torrents,
    })
}

#[tauri::command]
pub async fn get_torrent_properties(
    state: State<'_, SessionStateHandle>,
    hash: String,
) -> Result<TorrentPropertiesResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = format!(
        "/api/v2/torrents/properties?hash={}",
        urlencoding::encode(&hash)
    );
    let raw = qb_get(&request, &path).await?;
    let properties = parse_torrent_properties(&raw).map_err(|e| e.to_string())?;

    Ok(TorrentPropertiesResponse {
        session_generation: gen,
        server_id,
        properties,
    })
}

#[tauri::command]
pub async fn get_torrent_trackers(
    state: State<'_, SessionStateHandle>,
    hash: String,
) -> Result<TorrentTrackersResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = format!(
        "/api/v2/torrents/trackers?hash={}",
        urlencoding::encode(&hash)
    );
    let raw = qb_get(&request, &path).await?;
    let trackers = parse_torrent_trackers(&raw).map_err(|e| e.to_string())?;

    Ok(TorrentTrackersResponse {
        session_generation: gen,
        server_id,
        trackers,
    })
}

#[tauri::command]
pub async fn get_torrent_files(
    state: State<'_, SessionStateHandle>,
    hash: String,
) -> Result<TorrentFilesResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = format!("/api/v2/torrents/files?hash={}", urlencoding::encode(&hash));
    let raw = qb_get(&request, &path).await?;
    let mut files = parse_torrent_files(&raw).map_err(|e| e.to_string())?;
    // qBittorrent only attaches the torrent-level flag to the first file.
    if let Some(first) = files.first() {
        let is_seed = first.is_seed;
        for file in &mut files {
            file.is_seed = is_seed;
        }
    }

    Ok(TorrentFilesResponse {
        session_generation: gen,
        server_id,
        files,
    })
}

// ============================================================================
// Torrent operations
// ============================================================================

/// Add torrent using options struct.
#[tauri::command]
pub async fn add_torrent_options<R: tauri::Runtime>(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle<R>,
    options: AddTorrentOptions,
) -> Result<OperationResponse, String> {
    let file_paths = options.torrent_files.as_deref().unwrap_or_default();
    let urls_list = split_tags(options.urls.as_deref().unwrap_or_default());
    // qBittorrent treats every non-blank line of the `urls` field as one entry.
    let url_entries = urls_list
        .iter()
        .flat_map(|urls| urls.lines())
        .filter(|url| !url.trim().is_empty())
        .count();
    let total_entries = file_paths.len() + url_entries;
    if total_entries == 0 {
        return Err("Please provide a torrent file or URL.".into());
    }

    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();
    let tags_list = split_tags(options.tags.as_deref().unwrap_or_default());
    let fields = build_add_torrent_options(
        &urls_list,
        options.savepath.as_deref(),
        None,
        options.category.as_deref(),
        Some(&tags_list),
        options.skip_checking,
        options.paused,
        options.root_folder,
        options.rename.as_deref(),
        options.up_limit,
        options.dl_limit,
        options.ratio_limit,
        options.seeding_time_limit,
        options.auto_tmm,
        options.first_last_piece_prio,
        options.sequential_download,
        options.content_layout.as_deref(),
        options.stop_condition.as_deref(),
        options.add_to_top,
    );

    let path = "/api/v2/torrents/add";
    let response = if file_paths.is_empty() {
        let params: Vec<_> = fields
            .iter()
            .map(|(k, v)| (k.as_str(), v.as_str()))
            .collect();
        qb_post(&request, path, &params).await
    } else {
        let mut form = reqwest::multipart::Form::new();
        for (key, value) in fields {
            form = form.text(key, value);
        }

        for file_path in file_paths {
            let file_bytes = std::fs::read(file_path)
                .map_err(|e| format!("Failed to read torrent file: {}", e.kind()))?;
            let file_name = std::path::Path::new(file_path)
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("torrent.torrent")
                .to_string();
            let part = reqwest::multipart::Part::bytes(file_bytes).file_name(file_name);
            form = form.part("torrents", part);
        }

        crate::client::qb_post_multipart(&request, path, form).await
    };

    // A later entry can fail after earlier torrents were added, even on HTTP errors.
    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());
    let confirmed = validate_add_response(&response?, total_entries)?;
    if confirmed && options.delete_source_files_after_add.unwrap_or(false) {
        delete_uploaded_torrent_sources(file_paths);
    }

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn pause_torrents(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = if request.supports_pause_resume {
        "/api/v2/torrents/pause"
    } else {
        "/api/v2/torrents/stop"
    };
    let hashes_param = hashes.join("|");
    let _ = qb_post(&request, path, &[("hashes", hashes_param.as_str())]).await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn resume_torrents(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = if request.supports_pause_resume {
        "/api/v2/torrents/resume"
    } else {
        "/api/v2/torrents/start"
    };
    let hashes_param = hashes.join("|");
    let _ = qb_post(&request, path, &[("hashes", hashes_param.as_str())]).await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn delete_torrents<R: tauri::Runtime>(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle<R>,
    hashes: Vec<String>,
    delete_files: bool,
    session_generation: u64,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    if request.session_generation != session_generation {
        return Err("stale_session_generation".into());
    }
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/delete";
    let hashes_param = hashes.join("|");
    let _ = qb_post(
        &request,
        path,
        &[
            ("hashes", hashes_param.as_str()),
            ("deleteFiles", if delete_files { "true" } else { "false" }),
        ],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn recheck_torrents(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/recheck";
    let hashes_param = hashes.join("|");
    let _ = qb_post(&request, path, &[("hashes", hashes_param.as_str())]).await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn reannounce_torrents(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/reannounce";
    let hashes_param = hashes.join("|");
    let _ = qb_post(&request, path, &[("hashes", hashes_param.as_str())]).await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn set_force_start(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
    value: bool,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/setForceStart";
    let hashes_param = hashes.join("|");
    let _ = qb_post(
        &request,
        path,
        &[
            ("hashes", hashes_param.as_str()),
            ("value", if value { "true" } else { "false" }),
        ],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn set_torrent_category(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
    category: String,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/setCategory";
    let hashes_param = hashes.join("|");
    let _ = qb_post(
        &request,
        path,
        &[
            ("hashes", hashes_param.as_str()),
            ("category", category.as_str()),
        ],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn get_torrent_download_limit(
    state: State<'_, SessionStateHandle>,
    hashes: Vec<String>,
) -> Result<DownloadLimitResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let hashes_param = hashes.join("|");
    let path = format!(
        "/api/v2/torrents/downloadLimit?hashes={}",
        urlencoding::encode(&hashes_param)
    );
    let response = qb_get(&request, &path).await?;
    let limit = response.as_i64().unwrap_or(0);

    Ok(DownloadLimitResponse {
        session_generation: gen,
        server_id,
        limit,
    })
}

#[tauri::command]
pub async fn get_torrent_upload_limit(
    state: State<'_, SessionStateHandle>,
    hashes: Vec<String>,
) -> Result<UploadLimitResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let hashes_param = hashes.join("|");
    let path = format!(
        "/api/v2/torrents/uploadLimit?hashes={}",
        urlencoding::encode(&hashes_param)
    );
    let response = qb_get(&request, &path).await?;
    let limit = response.as_i64().unwrap_or(0);

    Ok(UploadLimitResponse {
        session_generation: gen,
        server_id,
        limit,
    })
}

#[tauri::command]
pub async fn set_torrent_download_limit(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
    limit: i64,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/setDownloadLimit";
    let hashes_param = hashes.join("|");
    let limit_param = limit.to_string();
    let _ = qb_post(
        &request,
        path,
        &[
            ("hashes", hashes_param.as_str()),
            ("limit", limit_param.as_str()),
        ],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn set_torrent_upload_limit(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
    limit: i64,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/setUploadLimit";
    let hashes_param = hashes.join("|");
    let limit_param = limit.to_string();
    let _ = qb_post(
        &request,
        path,
        &[
            ("hashes", hashes_param.as_str()),
            ("limit", limit_param.as_str()),
        ],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn set_file_priority(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hash: String,
    ids: Vec<i64>,
    priority: i64,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/filePrio";
    let ids_param = ids
        .iter()
        .map(|id| id.to_string())
        .collect::<Vec<_>>()
        .join("|");
    let priority_param = priority.to_string();
    let _ = qb_post(
        &request,
        path,
        &[
            ("hash", hash.as_str()),
            ("id", ids_param.as_str()),
            ("priority", priority_param.as_str()),
        ],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn set_torrent_name(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hash: String,
    name: String,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/rename";
    let _ = qb_post(
        &request,
        path,
        &[("hash", hash.as_str()), ("name", name.as_str())],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn set_torrent_comment<R: tauri::Runtime>(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle<R>,
    hash: String,
    comment: String,
    session_generation: u64,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    if request.session_generation != session_generation {
        return Err("stale_session_generation".into());
    }
    if !request.capabilities.supports_torrent_comments {
        return Err("This server does not support editing torrent comments".into());
    }
    // The endpoint also accepts "all" and pipe-separated selections.
    if hash.is_empty() || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid torrent hash".into());
    }

    let response = qb_post(
        &request,
        "/api/v2/torrents/setComment",
        &[("hashes", &hash), ("comment", &comment)],
    )
    .await?;
    if !torrent_action_succeeded(&response) {
        return Err("qBittorrent rejected the torrent comment".into());
    }

    emit_resource_invalidated(
        &app,
        session_generation,
        request.server_id.clone(),
        format!("torrent-properties:{hash}"),
    );
    Ok(OperationResponse {
        session_generation,
        server_id: request.server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn set_torrent_location(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
    location: String,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/setLocation";
    let hashes_param = hashes.join("|");
    let _ = qb_post(
        &request,
        path,
        &[
            ("hashes", hashes_param.as_str()),
            ("location", location.as_str()),
        ],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn increase_priority(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/increasePrio";
    let hashes_param = hashes.join("|");
    let _ = qb_post(&request, path, &[("hashes", hashes_param.as_str())]).await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn decrease_priority(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/decreasePrio";
    let hashes_param = hashes.join("|");
    let _ = qb_post(&request, path, &[("hashes", hashes_param.as_str())]).await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn top_priority(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/topPrio";
    let hashes_param = hashes.join("|");
    let _ = qb_post(&request, path, &[("hashes", hashes_param.as_str())]).await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn bottom_priority(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/bottomPrio";
    let hashes_param = hashes.join("|");
    let _ = qb_post(&request, path, &[("hashes", hashes_param.as_str())]).await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

// ============================================================================
// Tracker commands
// ============================================================================

#[tauri::command]
pub async fn add_trackers(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hash: String,
    urls: String,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/addTrackers";
    let _ = qb_post(
        &request,
        path,
        &[("hash", hash.as_str()), ("urls", urls.as_str())],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

/// Add one or more peers to the given torrents.
///
/// Maps to `/api/v2/torrents/addPeers`. Both `hashes` and `peers` are sent as
/// pipe-separated (`|`) lists; each peer is a `host:port` pair.
#[tauri::command]
pub async fn add_peers(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
    peers: Vec<String>,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let hashes_param = hashes.join("|");
    let peers_param = peers.join("|");

    let path = "/api/v2/torrents/addPeers";
    let _ = qb_post(
        &request,
        path,
        &[
            ("hashes", hashes_param.as_str()),
            ("peers", peers_param.as_str()),
        ],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn edit_tracker(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hash: String,
    orig_url: String,
    new_url: String,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/editTracker";
    let _ = qb_post(
        &request,
        path,
        &[
            ("hash", hash.as_str()),
            ("origUrl", orig_url.as_str()),
            ("newUrl", new_url.as_str()),
        ],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn remove_trackers(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hash: String,
    urls: String,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/removeTrackers";
    let _ = qb_post(
        &request,
        path,
        &[("hash", hash.as_str()), ("urls", urls.as_str())],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

// ============================================================================
// Rename commands
// ============================================================================

#[tauri::command]
pub async fn rename_file(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hash: String,
    old_path: String,
    new_path: String,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/renameFile";
    let _ = qb_post(
        &request,
        path,
        &[
            ("hash", hash.as_str()),
            ("oldPath", old_path.as_str()),
            ("newPath", new_path.as_str()),
        ],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn rename_folder(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hash: String,
    new_path: String,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/renameFolder";
    let _ = qb_post(
        &request,
        path,
        &[("hash", hash.as_str()), ("newPath", new_path.as_str())],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

// ============================================================================
// Peer sync
// ============================================================================

/// Sync torrent peers from qBittorrent.
///
/// Fetches the peer delta from `/api/v2/sync/torrentPeers`, validates it
/// through `qb_core::parse_sync_torrent_peers` (Rust DTO), and returns the
/// typed delta. Invalid responses (e.g. missing `rid`, wrong `rid` type,
/// malformed peer objects) surface as command errors rather than passing raw
/// unvalidated JSON to the bridge adapter.
///
/// The returned JSON shape is `{ rid, full_update, peers?, peers_removed? }`.
/// All peer fields are optional to support incremental partial deltas.
#[tauri::command]
pub async fn sync_torrent_peers(
    state: State<'_, SessionStateHandle>,
    hash: String,
    rid: Option<u64>,
) -> Result<serde_json::Value, String> {
    let request = capture_request_context(&state)?;

    let rid_val = rid.unwrap_or(0);
    let path = format!(
        "/api/v2/sync/torrentPeers?hash={}&rid={}",
        urlencoding::encode(&hash),
        rid_val
    );

    let raw = qb_get(&request, &path).await?;
    let parsed = parse_sync_torrent_peers(&raw).map_err(|e| e.to_string())?;

    serde_json::to_value(parsed).map_err(|_| "Failed to serialize torrent peers".into())
}

// ============================================================================
// Webseeds
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TorrentWebseedsResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub webseeds: Vec<WebSeedDto>,
}

#[tauri::command]
pub async fn get_torrent_webseeds(
    state: State<'_, SessionStateHandle>,
    hash: String,
) -> Result<TorrentWebseedsResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = format!(
        "/api/v2/torrents/webseeds?hash={}",
        urlencoding::encode(&hash)
    );
    let raw = qb_get(&request, &path).await?;
    let webseeds = parse_webseeds(&raw).map_err(|e| e.to_string())?;

    Ok(TorrentWebseedsResponse {
        session_generation: gen,
        server_id,
        webseeds,
    })
}

#[tauri::command]
pub async fn add_webseeds(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hash: String,
    urls: String,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/addWebSeeds";
    let _ = qb_post(
        &request,
        path,
        &[("hash", hash.as_str()), ("urls", urls.as_str())],
    )
    .await?;

    emit_resource_invalidated(
        &app,
        gen,
        server_id.clone(),
        format!("torrent-webseeds:{}", hash),
    );

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn edit_webseed(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hash: String,
    orig_url: String,
    new_url: String,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/editWebSeed";
    let _ = qb_post(
        &request,
        path,
        &[
            ("hash", hash.as_str()),
            ("origUrl", orig_url.as_str()),
            ("newUrl", new_url.as_str()),
        ],
    )
    .await?;

    emit_resource_invalidated(
        &app,
        gen,
        server_id.clone(),
        format!("torrent-webseeds:{}", hash),
    );

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn remove_webseeds(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hash: String,
    urls: String,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/removeWebSeeds";
    let _ = qb_post(
        &request,
        path,
        &[("hash", hash.as_str()), ("urls", urls.as_str())],
    )
    .await?;

    emit_resource_invalidated(
        &app,
        gen,
        server_id.clone(),
        format!("torrent-webseeds:{}", hash),
    );

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

// ============================================================================
// Sync commands
// ============================================================================

// ============================================================================
// Search commands
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchStartResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub id: i32,
}

#[tauri::command]
pub async fn start_search(
    state: State<'_, SessionStateHandle>,
    query: String,
    plugins: String,
    category: String,
) -> Result<SearchStartResponse, String> {
    let request = capture_request_context(&state)?;

    let path = "/api/v2/search/start";
    let raw: serde_json::Value = qb_post(
        &request,
        path,
        &[
            ("query", query.as_str()),
            ("plugins", plugins.as_str()),
            ("category", category.as_str()),
        ],
    )
    .await?;

    // Parse the search ID from the qB response via the shared Rust DTO parser
    // (`qb_core::dto::parse_search_start_id`). The parser accepts the three
    // qBittorrent response shapes (string, number, or `{ id: ... }`) and
    // enforces i32 range strictly — values that fit in i64 but overflow i32
    // surface as backend errors rather than being silently truncated.
    let id = parse_search_start_id(&raw).map_err(|e| e.to_string())?;

    Ok(SearchStartResponse {
        session_generation: request.session_generation,
        server_id: request.server_id,
        id,
    })
}

#[tauri::command]
pub async fn stop_search(
    state: State<'_, SessionStateHandle>,
    id: i32,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;

    let path = "/api/v2/search/stop";
    let _ = qb_post(&request, path, &[("id", &id.to_string())]).await?;

    Ok(OperationResponse {
        session_generation: request.session_generation,
        server_id: request.server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn get_search_status(
    state: State<'_, SessionStateHandle>,
    id: Option<i32>,
) -> Result<Vec<SearchStatusDto>, String> {
    let request = capture_request_context(&state)?;

    let path = if let Some(search_id) = id {
        format!("/api/v2/search/status?id={}", search_id)
    } else {
        "/api/v2/search/status".to_string()
    };
    let raw = qb_get(&request, &path).await?;
    parse_search_statuses(&raw).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_search_results(
    state: State<'_, SessionStateHandle>,
    id: i32,
    limit: Option<i32>,
    offset: Option<i32>,
) -> Result<SearchResultsDto, String> {
    let request = capture_request_context(&state)?;

    let limit_str = limit.unwrap_or(0).to_string();
    let offset_str = offset.unwrap_or(0).to_string();
    let path = format!(
        "/api/v2/search/results?id={}&limit={}&offset={}",
        id, limit_str, offset_str
    );
    let raw = qb_get(&request, &path).await?;
    parse_search_results(&raw).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_search(
    state: State<'_, SessionStateHandle>,
    id: i32,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;

    let path = "/api/v2/search/delete";
    let _ = qb_post(&request, path, &[("id", &id.to_string())]).await?;

    Ok(OperationResponse {
        session_generation: request.session_generation,
        server_id: request.server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn get_search_plugins(
    state: State<'_, SessionStateHandle>,
) -> Result<Vec<SearchPluginDto>, String> {
    let request = capture_request_context(&state)?;

    let path = "/api/v2/search/plugins";
    let raw = qb_get(&request, path).await?;
    parse_search_plugins(&raw).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn install_search_plugin(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    sources: String,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/search/install";
    let _ = qb_post(&request, path, &[("sources", sources.as_str())]).await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "search-plugins".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn uninstall_search_plugin(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    names: String,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/search/uninstall";
    let _ = qb_post(&request, path, &[("names", names.as_str())]).await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "search-plugins".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn enable_search_plugin(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    names: String,
    enable: bool,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/search/enable";
    let _ = qb_post(
        &request,
        path,
        &[
            ("names", names.as_str()),
            ("enable", if enable { "true" } else { "false" }),
        ],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "search-plugins".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn update_search_plugins(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/search/update";
    let _ = qb_post(&request, path, &[]).await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "search-plugins".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

// ============================================================================
// Torrent management toggles
// ============================================================================

#[tauri::command]
pub async fn set_auto_management(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
    enable: bool,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/setAutoManagement";
    let hashes_param = hashes.join("|");
    let _ = qb_post(
        &request,
        path,
        &[
            ("hashes", hashes_param.as_str()),
            ("enable", if enable { "true" } else { "false" }),
        ],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn set_share_limits<R: tauri::Runtime>(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle<R>,
    hashes: Vec<String>,
    session_generation: u64,
    changes: ShareLimitsPatch,
    confirmed_removal: Option<ShareLimitAction>,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();
    if session_generation != gen {
        return Err("stale_session_generation".into());
    }
    if hashes.is_empty()
        || hashes
            .iter()
            .any(|h| h.is_empty() || !h.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return Err("Invalid share limit selection".into());
    }

    // POST keeps large selections out of the URL, which proxies cap.
    let selection = hashes.join("|");
    let info = qb_post(&request, "/api/v2/torrents/info", &[("hashes", &selection)]).await?;
    let groups = changes.grouped_forms(&hashes, info, &request.capabilities, confirmed_removal)?;
    for (index, (fields, group)) in groups.into_iter().enumerate() {
        let joined = group.join("|");
        let mut form = vec![("hashes", joined.as_str())];
        form.extend(fields.iter().map(|(key, value)| (*key, value.as_str())));
        let result = async {
            if state
                .lock()
                .map_err(|e| e.to_string())?
                .get_state()
                .session_generation
                != gen
            {
                return Err("stale_session_generation".to_string());
            }
            let response = qb_post(&request, "/api/v2/torrents/setShareLimits", &form).await?;
            if !torrent_action_succeeded(&response) {
                return Err("qBittorrent rejected the share limits".into());
            }
            Ok(())
        }
        .await;
        if let Err(error) = result {
            if index == 0 {
                return Err(error);
            }
            emit_resource_invalidated(&app, gen, server_id, "torrents".to_string());
            return Err(format!("share_limits_partial: Share limits partially applied. Review the refreshed selection before retrying. {error}"));
        }
    }

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

/// Set sequential download (seq_dl). The `value` parameter is the desired
/// target state. qBittorrent uses a toggle endpoint, so we fetch current
/// state first and only call toggle for torrents whose state differs from target.
#[tauri::command]
pub async fn set_sequential_download<R: tauri::Runtime>(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle<R>,
    hashes: Vec<String>,
    value: bool,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    // Fetch current torrent info to determine which ones need toggling
    let path = format!(
        "/api/v2/torrents/info?_=1&hashes={}",
        hashes
            .iter()
            .map(|h| urlencoding::encode(h))
            .collect::<Vec<_>>()
            .join("|")
    );
    let torrents: serde_json::Value = qb_get(&request, &path).await?;

    // Collect hashes where seq_dl differs from target
    // /api/v2/torrents/info returns an array of torrent objects, not a keyed object
    let to_toggle: Vec<&str> = hashes
        .iter()
        .filter(|hash| {
            torrents
                .as_array()
                .and_then(|arr| {
                    arr.iter().find(|t| {
                        t.get("hash")
                            .and_then(|h| h.as_str())
                            .map(|h| h.eq_ignore_ascii_case(hash))
                            .unwrap_or(false)
                    })
                })
                .and_then(|t| t.get("seq_dl"))
                .and_then(|v| v.as_bool())
                .map(|current| current != value)
                .unwrap_or(false)
        })
        .map(|s| s.as_str())
        .collect();

    // Only call toggle endpoint if some torrents need changing
    if !to_toggle.is_empty() {
        let toggle_path = "/api/v2/torrents/toggleSequentialDownload";
        let toggle_param = to_toggle.join("|");
        let _ = qb_post(&request, toggle_path, &[("hashes", toggle_param.as_str())]).await?;
        emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());
    }

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

/// Set first/last piece priority (f_l_piece_prio). The `value` parameter is
/// the desired target state. qBittorrent uses a toggle endpoint, so we fetch
/// current state first and only call toggle for torrents whose state differs.
#[tauri::command]
pub async fn set_first_last_piece_priority(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
    value: bool,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    // Fetch current torrent info to determine which ones need toggling
    let path = format!(
        "/api/v2/torrents/info?_=1&hashes={}",
        hashes
            .iter()
            .map(|h| urlencoding::encode(h))
            .collect::<Vec<_>>()
            .join("|")
    );
    let torrents: serde_json::Value = qb_get(&request, &path).await?;

    // Collect hashes where f_l_piece_prio differs from target
    // /api/v2/torrents/info returns an array of torrent objects, not a keyed object
    let to_toggle: Vec<&str> = hashes
        .iter()
        .filter(|hash| {
            torrents
                .as_array()
                .and_then(|arr| {
                    arr.iter().find(|t| {
                        t.get("hash")
                            .and_then(|h| h.as_str())
                            .map(|h| h.eq_ignore_ascii_case(hash))
                            .unwrap_or(false)
                    })
                })
                .and_then(|t| t.get("f_l_piece_prio"))
                .and_then(|v| v.as_bool())
                .map(|current| current != value)
                .unwrap_or(false)
        })
        .map(|s| s.as_str())
        .collect();

    // Only call toggle endpoint if some torrents need changing
    if !to_toggle.is_empty() {
        let toggle_path = "/api/v2/torrents/toggleFirstLastPiecePrio";
        let toggle_param = to_toggle.join("|");
        let _ = qb_post(&request, toggle_path, &[("hashes", toggle_param.as_str())]).await?;
        emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());
    }

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn set_super_seeding(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hashes: Vec<String>,
    value: bool,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/torrents/setSuperSeeding";
    let hashes_param = hashes.join("|");
    let _ = qb_post(
        &request,
        path,
        &[
            ("hashes", hashes_param.as_str()),
            ("value", if value { "true" } else { "false" }),
        ],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

// ============================================================================
// Export .torrent
// ============================================================================

async fn fetch_export_bytes(ctx: &SessionRequestContext, hash: &str) -> Result<Vec<u8>, String> {
    let url = format!(
        "{}/api/v2/torrents/export?hash={}",
        ctx.base_url.trim_end_matches('/'),
        urlencoding::encode(hash)
    );
    let response = ctx
        .client
        .get(&url)
        .header("Cookie", ctx.session_cookie.as_str())
        .send()
        .await
        .map_err(|e| format!("export request failed: {}", qb_core::BackendError::from(e)))?;

    if !response.status().is_success() {
        return Err(format!(
            "export endpoint returned HTTP {}",
            response.status().as_u16()
        ));
    }

    response
        .bytes()
        .await
        .map_err(|e| {
            format!(
                "failed to read export bytes: {}",
                qb_core::BackendError::from(e)
            )
        })
        .map(|b| b.to_vec())
}

#[tauri::command]
pub async fn export_torrent(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    hash: String,
    save_path: String,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let bytes = fetch_export_bytes(&request, &hash).await?;

    // Write directly to the requested path (user picked it via save dialog)
    std::fs::write(&save_path, &bytes)
        .map_err(|e| format!("Failed to write .torrent file: {}", e.kind()))?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "torrents".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[cfg(test)]
mod tests {
    use super::{delete_uploaded_torrent_sources, validate_add_response};
    use serde_json::json;

    #[test]
    fn legacy_add_success_only_confirms_a_single_entry() {
        for response in [json!(null), json!(""), json!("Ok.")] {
            assert_eq!(validate_add_response(&response, 1), Ok(true));
            assert_eq!(validate_add_response(&response, 2), Ok(false));
        }
    }

    #[test]
    fn add_rejects_failures_and_unknown_responses() {
        for response in [
            json!("Fails."),
            json!("unexpected"),
            json!(true),
            json!(1),
            json!([]),
        ] {
            assert!(validate_add_response(&response, 1).is_err(), "{response}");
        }
    }

    #[test]
    fn add_rejects_missing_or_malformed_counters() {
        for response in [
            json!({"failure_count": 0}),
            json!({"success_count": 1}),
            json!({"success_count": "1", "failure_count": 0}),
            json!({"success_count": 1, "failure_count": -1}),
            json!({"success_count": 1, "failure_count": 0, "pending_count": null}),
        ] {
            assert!(validate_add_response(&response, 1).is_err(), "{response}");
        }
    }

    #[test]
    fn add_requires_every_entry_to_succeed_or_be_pending() {
        let complete = json!({"success_count": 2, "failure_count": 0});
        assert_eq!(validate_add_response(&complete, 2), Ok(true));
        assert!(validate_add_response(&complete, 3).is_err());

        let partial = json!({"success_count": 1, "failure_count": 1});
        assert!(validate_add_response(&partial, 1).is_err());
        assert!(validate_add_response(&partial, 2).is_err());
        let empty = json!({"success_count": 0, "failure_count": 0});
        assert!(validate_add_response(&empty, 1).is_err());

        let pending = json!({"success_count": 1, "failure_count": 0, "pending_count": 1});
        assert_eq!(validate_add_response(&pending, 2), Ok(false));
        assert!(validate_add_response(&pending, 3).is_err());
        let large = json!({"success_count": u64::MAX, "failure_count": 0, "pending_count": 1});
        assert_eq!(validate_add_response(&large, 1), Ok(false));
    }

    #[test]
    fn source_deletion_only_removes_torrent_files() {
        let test_dir = std::env::temp_dir().join(format!(
            "taurent-delete-source-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&test_dir).expect("create test directory");
        let torrent_path = test_dir.join("accepted.TORRENT");
        let unrelated_path = test_dir.join("keep.txt");
        std::fs::write(&torrent_path, b"torrent").expect("write torrent fixture");
        std::fs::write(&unrelated_path, b"keep").expect("write unrelated fixture");

        delete_uploaded_torrent_sources(&[
            torrent_path.to_string_lossy().into_owned(),
            unrelated_path.to_string_lossy().into_owned(),
        ]);

        assert!(!torrent_path.exists());
        assert!(unrelated_path.exists());
        std::fs::remove_dir_all(test_dir).expect("remove test directory");
    }
}
