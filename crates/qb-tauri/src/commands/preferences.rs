//! Canonical shared preferences command group.

use crate::client::{capture_request_context, qb_get, qb_post};
use crate::session::{emit_resource_invalidated, SessionStateHandle};
use qb_core::{parse_preferences, PreferencesDto, PreferencesUpdateDto};
use serde::{Deserialize, Serialize};
use tauri::State;

// ============================================================================
// Shared DTOs
// ============================================================================

#[derive(Clone, Serialize, Deserialize)]
pub struct PreferencesResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub preferences: PreferencesDto,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FreeSpaceResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub free_space: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DefaultSavePathResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OperationResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub success: bool,
}

// ============================================================================
// Preferences commands
// ============================================================================

#[tauri::command]
pub async fn get_preferences(
    state: State<'_, SessionStateHandle>,
) -> Result<PreferencesResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let raw = qb_get(&request, "/api/v2/app/preferences").await?;
    let preferences = parse_preferences(&raw).map_err(|e| e.to_string())?;

    Ok(PreferencesResponse {
        session_generation: gen,
        server_id,
        preferences,
    })
}

#[tauri::command]
pub async fn set_preferences(
    state: State<'_, SessionStateHandle>,
    app: tauri::AppHandle,
    prefs: serde_json::Value,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    // Validate the update payload through the typed DTO.
    let update: PreferencesUpdateDto = serde_json::value::from_value::<PreferencesUpdateDto>(prefs)
        .map_err(|_| "Invalid preferences payload")?;

    // Serialize back to JSON (None fields are skipped)
    let prefs_str =
        serde_json::to_string(&update).map_err(|_| "Failed to serialize preferences update")?;

    let _ = qb_post(
        &request,
        "/api/v2/app/setPreferences",
        &[("json", prefs_str.as_str())],
    )
    .await?;

    emit_resource_invalidated(&app, gen, server_id.clone(), "preferences".to_string());

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}

#[tauri::command]
pub async fn get_default_save_path(
    state: State<'_, SessionStateHandle>,
) -> Result<DefaultSavePathResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let response = qb_get(&request, "/api/v2/app/defaultSavePath").await?;
    let path = response.as_str().unwrap_or("").to_string();

    Ok(DefaultSavePathResponse {
        session_generation: gen,
        server_id,
        path,
    })
}

#[tauri::command]
pub async fn get_free_space_at_path(
    state: State<'_, SessionStateHandle>,
    path: String,
) -> Result<FreeSpaceResponse, String> {
    let request = capture_request_context(&state)?;
    let free_space = crate::client::qb_get_free_space_at_path(&request, &path).await?;

    Ok(FreeSpaceResponse {
        session_generation: request.session_generation,
        server_id: request.server_id,
        free_space,
    })
}

#[tauri::command]
pub async fn shutdown_server(
    state: State<'_, SessionStateHandle>,
) -> Result<OperationResponse, String> {
    let request = capture_request_context(&state)?;
    let gen = request.session_generation;
    let server_id = request.server_id.clone();

    let _ = qb_post(&request, "/api/v2/app/shutdown", &[]).await?;

    Ok(OperationResponse {
        session_generation: gen,
        server_id,
        success: true,
    })
}
