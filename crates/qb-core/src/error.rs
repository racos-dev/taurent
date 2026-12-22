use std::fmt::{Display, Formatter};

use serde::{Deserialize, Serialize};

/// Structured error categories for qBittorrent backend operations.
/// Only store safe diagnostics here. Display, Debug and IPC all expose these fields.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum BackendError {
    /// Network-level failure: connection refused, DNS lookup failed, timeout, etc.
    Network { message: String },

    /// HTTP response received but status was non-success.
    Http { status: u16 },

    /// Authentication failed (qBittorrent returned non-Ok login response).
    Auth { message: String },

    /// Response body failed to parse as expected JSON / UTF-8.
    Parse { message: String },

    /// Response was structurally valid JSON but missing an expected field
    /// or contained invalid data (e.g. missing 'rid' in sync maindata).
    InvalidResponse { message: String },

    /// Catch-all for other errors (no specific category identified).
    Other { message: String },
}

impl BackendError {
    pub fn new(message: impl Into<String>) -> Self {
        Self::Other {
            message: message.into(),
        }
    }

    pub fn network(message: impl Into<String>) -> Self {
        Self::Network {
            message: message.into(),
        }
    }

    pub fn http(status: u16) -> Self {
        Self::Http { status }
    }

    pub fn auth(message: impl Into<String>) -> Self {
        Self::Auth {
            message: message.into(),
        }
    }

    pub fn parse(message: impl Into<String>) -> Self {
        Self::Parse {
            message: message.into(),
        }
    }

    pub fn invalid_response(message: impl Into<String>) -> Self {
        Self::InvalidResponse {
            message: message.into(),
        }
    }

    /// Returns the error message for display/logging.
    pub fn message(&self) -> String {
        match self {
            Self::Http { status } => format!("HTTP {status}"),
            Self::Network { message }
            | Self::Auth { message }
            | Self::Parse { message }
            | Self::InvalidResponse { message }
            | Self::Other { message } => message.clone(),
        }
    }

    /// Returns true for network-level errors (timeout, connection refused, etc.).
    pub fn is_network(&self) -> bool {
        matches!(self, Self::Network { .. })
    }

    /// Returns true when TLS rejected the server's certificate.
    pub fn is_certificate_error(&self) -> bool {
        matches!(self, Self::Network { message }
            if message.to_lowercase().contains("invalid peer certificate"))
    }

    /// Returns true for HTTP non-success errors.
    pub fn is_http(&self) -> bool {
        matches!(self, Self::Http { .. })
    }

    /// Returns true for authentication failures.
    pub fn is_auth(&self) -> bool {
        matches!(self, Self::Auth { .. })
    }

    /// Returns true for parse/validation errors.
    pub fn is_parse(&self) -> bool {
        matches!(self, Self::Parse { .. })
    }

    /// Returns true for invalid-response-structure errors.
    pub fn is_invalid_response(&self) -> bool {
        matches!(self, Self::InvalidResponse { .. })
    }

    /// Returns true for HTTP 403 Forbidden responses.
    pub fn is_http_403(&self) -> bool {
        matches!(self, Self::Http { status: 403 })
    }

    /// Returns true if this error represents a network-level failure.
    /// Checks the `Network` variant, `Http` with status 0, and searches
    /// other variant messages for network-error keywords.
    pub fn is_network_error(&self) -> bool {
        match self {
            Self::Network { .. } => true,
            Self::Http { status } => *status == 0,
            Self::Other { message }
            | Self::Auth { message }
            | Self::Parse { message }
            | Self::InvalidResponse { message } => is_network_error_message(message),
        }
    }
}

/// Check if a string message indicates a network-level failure.
/// Matches case-insensitively against common network error keywords.
pub fn is_network_error_message(message: &str) -> bool {
    let lower = message.to_lowercase();
    lower.contains("connection refused")
        || lower.contains("connection failed")
        || lower.contains("timeout")
        || lower.contains("timed out")
        || lower.contains("econnrefused")
        || lower.contains("enotfound")
        || lower.contains("error sending request")
}

impl Display for BackendError {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Network { message } => write!(f, "network error: {}", message),
            Self::Http { status } => {
                // The renderer parses a quoted reason for conflict handling.
                let reason = reqwest::StatusCode::from_u16(*status)
                    .ok()
                    .and_then(|code| code.canonical_reason())
                    .unwrap_or("Request failed");
                write!(f, "HTTP error {status} \"{reason}\"")
            }
            Self::Auth { message } => write!(f, "auth error: {message}"),
            Self::Parse { message } => write!(f, "parse error: {message}"),
            Self::InvalidResponse { message } => write!(f, "invalid response: {}", message),
            Self::Other { message } => write!(f, "{}", message),
        }
    }
}

impl std::error::Error for BackendError {}

// Only inspect causes for the TLS marker needed to prevent plaintext fallback.
// Even a URL-free reqwest error can have sensitive data in its sources.
fn certificate_rejected(error: &dyn std::error::Error) -> bool {
    std::iter::successors(Some(error), |e| e.source()).any(|e| {
        e.to_string()
            .to_lowercase()
            .contains("invalid peer certificate")
    })
}

impl From<reqwest::Error> for BackendError {
    fn from(value: reqwest::Error) -> Self {
        let value = value.without_url();
        Self::network(if certificate_rejected(&value) {
            "connection failed: invalid peer certificate"
        } else if value.is_timeout() {
            "request timed out"
        } else if value.is_connect() {
            "connection failed"
        } else {
            "error sending request"
        })
    }
}

impl From<serde_json::Error> for BackendError {
    fn from(value: serde_json::Error) -> Self {
        Self::parse(format!(
            "JSON error at line {}, column {}",
            value.line(),
            value.column()
        ))
    }
}

impl From<std::io::Error> for BackendError {
    fn from(value: std::io::Error) -> Self {
        Self::network(format!("I/O error: {}", value.kind()))
    }
}

pub type BackendResult<T> = Result<T, BackendError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn certificate_rejection_is_recognised_in_nested_causes() {
        let cause = std::io::Error::other("invalid peer certificate: UnknownIssuer");
        assert!(certificate_rejected(&Wrapper(cause)));
    }

    #[test]
    fn certificate_errors_are_recognised() {
        assert!(BackendError::network(
            "connection failed: client error (Connect): Invalid peer certificate: UnknownIssuer"
        )
        .is_certificate_error());
        assert!(
            !BackendError::network("connection failed: connection refused").is_certificate_error()
        );
    }

    #[derive(Debug)]
    struct Wrapper(std::io::Error);

    impl Display for Wrapper {
        fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
            f.write_str("wrapper")
        }
    }

    impl std::error::Error for Wrapper {
        fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
            Some(&self.0)
        }
    }
}
