//! Canonical shared transfer command group.

use crate::client::{capture_request_context, qb_get, qb_post};
use crate::session::{emit_resource_invalidated, SessionStateHandle};
use qb_core::{parse_speed_limits, parse_transfer_info, SpeedLimitsDto, TransferInfoDto};
use serde::{Deserialize, Serialize};
use tauri::State;

// ============================================================================
// Shared DTOs
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferInfoResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub info: TransferInfoDto,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpeedLimitsModeResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub mode: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpeedLimitsResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub limits: SpeedLimitsDto,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadLimitResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub limit: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UploadLimitResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub limit: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OperationResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub success: bool,
}

// ============================================================================
// Transfer commands
// ============================================================================

#[tauri::command]
pub async fn get_transfer_info(
    state: State<'_, SessionStateHandle>,
) -> Result<TransferInfoResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let raw = qb_get(&request, "/api/v2/transfer/info").await?;
    let info = parse_transfer_info(&raw).map_err(|e| e.to_string())?;

    Ok(TransferInfoResponse {
        session_generation: gen,
        server_id,
        info,
    })
}

#[tauri::command]
pub async fn get_speed_limits_mode(
    state: State<'_, SessionStateHandle>,
) -> Result<SpeedLimitsModeResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let response = qb_get(&request, "/api/v2/transfer/speedLimitsMode").await?;
    let mode = response.as_bool().unwrap_or(false);

    Ok(SpeedLimitsModeResponse {
        session_generation: gen,
        server_id,
        mode,
    })
}

#[tauri::command]
pub async fn toggle_speed_limits_mode(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let _ = qb_post(&request, "/api/v2/transfer/toggleSpeedLimitsMode", &[]).await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "transfer".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

/// Pause or resume the whole session. Individual torrent states are untouched.
#[tauri::command]
pub async fn set_session_paused<R: tauri::Runtime>(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle<R>,
    paused: bool,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    if !request.capabilities.supports_session_pause {
        return Err("This server does not support pausing the session".into());
    }
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = if paused {
        "/api/v2/transfer/pauseSession"
    } else {
        "/api/v2/transfer/resumeSession"
    };
    qb_post(&request, path, &[]).await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "transfer".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn get_speed_limits(
    state: State<'_, SessionStateHandle>,
) -> Result<SpeedLimitsResponse, String> {
    let request = capture_request_context(&state)?;
    if !request.capabilities.supports_speed_limits_api {
        return Err("This server does not support the speed limits API".into());
    }

    let raw = qb_get(&request, "/api/v2/transfer/getSpeedLimits").await?;
    let limits = parse_speed_limits(&raw).map_err(|e| e.to_string())?;

    Ok(SpeedLimitsResponse {
        session_generation: request.session_generation,
        server_id: request.server_id,
        limits,
    })
}

/// Write all four limits. The alternative mode and its schedule are not touched.
/// `session_generation` is the session the limits were read from.
#[tauri::command]
pub async fn set_speed_limits<R: tauri::Runtime>(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle<R>,
    limits: SpeedLimitsDto,
    session_generation: u64,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    if request.session_generation != session_generation {
        return Err("The server session changed, reload the speed limits".into());
    }
    if !request.capabilities.supports_speed_limits_api {
        return Err("This server does not support the speed limits API".into());
    }
    if !limits.is_in_range() {
        return Err("Speed limit is too large".into());
    }
    let server_id = request.server_id.clone();

    qb_post(
        &request,
        "/api/v2/transfer/setSpeedLimits",
        &[
            ("up_limit", &limits.up_limit.to_string()),
            ("dl_limit", &limits.dl_limit.to_string()),
            ("alt_up_limit", &limits.alt_up_limit.to_string()),
            ("alt_dl_limit", &limits.alt_dl_limit.to_string()),
        ],
    )
    .await?;

    emit_resource_invalidated(
        &app,
        session_generation,
        server_id.clone(),
        "transfer".to_string(),
    );

    Ok(OperationResponse {
        session_generation,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn get_download_limit(
    state: State<'_, SessionStateHandle>,
) -> Result<DownloadLimitResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let response = qb_get(&request, "/api/v2/transfer/downloadLimit").await?;
    let limit = response.as_i64().unwrap_or(0);

    Ok(DownloadLimitResponse {
        session_generation: gen,
        server_id,
        limit,
    })
}

#[tauri::command]
pub async fn set_download_limit(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    limit: i64,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let _ = qb_post(
        &request,
        "/api/v2/transfer/setDownloadLimit",
        &[("limit", &limit.to_string())],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "transfer".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn get_upload_limit(
    state: State<'_, SessionStateHandle>,
) -> Result<UploadLimitResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let response = qb_get(&request, "/api/v2/transfer/uploadLimit").await?;
    let limit = response.as_i64().unwrap_or(0);

    Ok(UploadLimitResponse {
        session_generation: gen,
        server_id,
        limit,
    })
}

/// Get global download limit (mobile bridge compatibility — maps to /api/v2/transfer/downloadLimit).
#[tauri::command]
pub async fn get_global_download_limit(
    state: State<'_, SessionStateHandle>,
) -> Result<DownloadLimitResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let response = qb_get(&request, "/api/v2/transfer/downloadLimit").await?;
    let limit = response.as_i64().unwrap_or(0);

    Ok(DownloadLimitResponse {
        session_generation: gen,
        server_id,
        limit,
    })
}

/// Get global upload limit (mobile bridge compatibility — maps to /api/v2/transfer/uploadLimit).
#[tauri::command]
pub async fn get_global_upload_limit(
    state: State<'_, SessionStateHandle>,
) -> Result<UploadLimitResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let response = qb_get(&request, "/api/v2/transfer/uploadLimit").await?;
    let limit = response.as_i64().unwrap_or(0);

    Ok(UploadLimitResponse {
        session_generation: gen,
        server_id,
        limit,
    })
}

#[tauri::command]
pub async fn set_upload_limit(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    limit: i64,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let _ = qb_post(
        &request,
        "/api/v2/transfer/setUploadLimit",
        &[("limit", &limit.to_string())],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "transfer".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn ban_peers(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    peers: Vec<String>,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let peers_param = peers.join("|");
    let _ = qb_post(
        &request,
        "/api/v2/transfer/banPeers",
        &[("peers", peers_param.as_str())],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "transfer".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn get_cookies(
    state: State<'_, SessionStateHandle>,
) -> Result<serde_json::Value, String> {
    let request = capture_request_context(&state)?;

    let path = "/api/v2/transfer/getCookies";
    qb_get(&request, path).await
}

#[tauri::command]
pub async fn set_cookies(
    state: State<'_, SessionStateHandle>,
    url: String,
    cookies: String,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/transfer/setCookies";
    let _ = qb_post(
        &request,
        path,
        &[("url", url.as_str()), ("cookies", cookies.as_str())],
    )
    .await?;

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn logout(state: State<'_, SessionStateHandle>) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let path = "/api/v2/auth/logout";
    let _ = qb_post(&request, path, &[]).await?;

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}
