//! Shared Tauri adapter crate.

pub mod app_builder;
pub mod client;
pub mod commands;
pub mod magnet_links;
pub mod server_repo;
pub mod session;
#[cfg(test)]
mod session_scope_tests;
pub mod sync;
pub mod workspace;
