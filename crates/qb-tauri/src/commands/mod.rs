pub mod app;
pub mod categories;
#[cfg(feature = "desktop")]
pub mod download;
pub mod preferences;
pub mod servers;
pub mod session;
pub mod sync;
pub mod tags;
pub mod torrents;
pub mod transfer;

/// Session-scoped result of a mutating command.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct OperationResponse {
    pub session_generation: u64,
    pub server_id: Option<String>,
    pub success: bool,
}

#[cfg(test)]
mod tests {
    use super::OperationResponse;

    #[test]
    fn operation_response_wire_shape() {
        for server_id in [Some("server".to_string()), None] {
            let response = OperationResponse {
                session_generation: 7,
                server_id: server_id.clone(),
                success: true,
            };
            assert_eq!(
                serde_json::to_value(response).unwrap(),
                serde_json::json!({
                    "session_generation": 7,
                    "server_id": server_id,
                    "success": true
                })
            );
        }
    }
}
