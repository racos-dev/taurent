use crate::client::{capture_request_context, SessionRequestContext};
use crate::session::SessionStateHandle;
use qb_core::client::qb_download_file;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Listener, Manager};
use tauri_plugin_dialog::DialogExt;
use tempfile::TempPath;
use tokio::io::AsyncWriteExt;
use tokio::sync::oneshot;
use tokio::time::timeout;
use uuid::Uuid;

const IDLE: Duration = Duration::from_secs(30);
const STALE: &str = "stale_session_generation";
const WRITE: &str = "file_write_failed";
const FAILED: &str = "download_failed";

pub static DOWNLOADS: Downloads = Downloads::new();

// Tauri exits without dropping outstanding tasks. Keep ownership of their paths
// here so exit can remove them and exclude both creation and atomic rename.
pub struct Downloads(Mutex<Option<BTreeMap<Uuid, TempPath>>>);

struct PartialFile<'a> {
    downloads: &'a Downloads,
    id: Uuid,
}

impl Downloads {
    const fn new() -> Self {
        Self(Mutex::new(Some(BTreeMap::new())))
    }

    fn create(&self, directory: &Path) -> Result<(std::fs::File, PartialFile<'_>), &'static str> {
        let builder = &mut tempfile::Builder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            builder.permissions(std::fs::Permissions::from_mode(0o666));
        }
        let id = Uuid::new_v4();
        let mut active = self.0.lock().map_err(|_| WRITE)?;
        let paths = active.as_mut().ok_or(WRITE)?;
        let (file, temp) = builder
            .tempfile_in(directory)
            .map_err(|_| WRITE)?
            .into_parts();
        paths.insert(id, temp);
        let partial = PartialFile {
            downloads: self,
            id,
        };
        Ok((file, partial))
    }

    /// Crashes and forced kills bypass the exit event and can leave partial files.
    pub fn cleanup_on_exit(&self) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
}

impl PartialFile<'_> {
    fn persist(self, path: PathBuf) -> Result<(), &'static str> {
        let mut active = self.downloads.0.lock().map_err(|_| WRITE)?;
        let paths = active.as_mut().ok_or(WRITE)?;
        let temp = paths.remove(&self.id).ok_or(WRITE)?;
        temp.persist(path).map_err(|_| WRITE)
    }
}

impl Drop for PartialFile<'_> {
    fn drop(&mut self) {
        let mut active = self.downloads.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(paths) = active.as_mut() {
            paths.remove(&self.id);
        }
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDownload {
    pub hash: String,
    pub index: u32,
    pub size: u64,
    pub name: String,
    pub server_id: String,
    pub session_generation: u64,
    pub download_id: String,
}

#[tauri::command]
pub async fn save_torrent_file(
    window: tauri::Window,
    download: FileDownload,
) -> Result<bool, &'static str> {
    let app = window.app_handle().clone();
    let id = Uuid::parse_str(&download.download_id).map_err(|_| FAILED)?;
    let (cancel, cancelled) = oneshot::channel();
    let listener = app.once(format!("cancel-download-{id}"), move |_| {
        let _ = cancel.send(());
    });
    // Only suggest a basename. The native picker owns the path and overwrite confirmation.
    let name = download.name.clone();
    let selection = tokio::task::spawn_blocking(move || {
        let mut picker = window.dialog().file().set_parent(&window);
        if !matches!(name.as_str(), "" | "." | "..") && !name.contains(['/', '\\', ':', '\0']) {
            picker = picker.set_file_name(name);
        }
        picker
            .blocking_save_file()
            .map(|file| file.into_path())
            .transpose()
    })
    .await;
    let result = match selection {
        Ok(Ok(Some(path))) => save_selected_file(&app.state(), download, path, cancelled).await,
        Ok(Ok(None)) => Ok(false),
        _ => Err(WRITE),
    };
    app.unlisten(listener);
    result
}

pub(crate) async fn save_selected_file(
    state: &SessionStateHandle,
    download: FileDownload,
    path: PathBuf,
    mut cancelled: oneshot::Receiver<()>,
) -> Result<bool, &'static str> {
    let request = capture_request_context(state).map_err(|_| STALE)?;
    if request.session_generation != download.session_generation
        || request.server_id.as_deref() != Some(&download.server_id)
    {
        return Err(STALE);
    }
    if !request.capabilities.supports_file_download {
        return Err("download_unsupported");
    }

    // Check independently of network reads so even a stalled response is cancelled.
    let (temp, path, replace) = tokio::select! {
        biased;
        _ = &mut cancelled => return Ok(false),
        _ = async {
            while download.current_session(state).is_ok() {
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        } => return Err(STALE),
        result = stream_file(&request, &download, path) => result?,
    };
    let state = state.clone();
    tokio::task::spawn_blocking(move || {
        // Keep the session stable through the atomic rename.
        let _session = download.current_session(&state)?;
        if cancelled.try_recv().is_ok() {
            return Ok(false);
        }
        if !replace && path.try_exists().map_err(|_| WRITE)? {
            return Err(WRITE);
        }
        temp.persist(path)?;
        Ok(true)
    })
    .await
    .map_err(|_| WRITE)?
}

impl FileDownload {
    fn current_session<'a>(
        &self,
        state: &'a SessionStateHandle,
    ) -> Result<std::sync::MutexGuard<'a, qb_core::SessionManager>, &'static str> {
        let session = state.lock().map_err(|_| STALE)?;
        let current = session.get_state();
        if current.status != qb_core::SessionStatus::Connected
            || current.session_generation != self.session_generation
            || current.server.as_ref().map(|s| &s.id) != Some(&self.server_id)
        {
            return Err(STALE);
        }
        Ok(session)
    }
}

async fn stream_file(
    request: &SessionRequestContext,
    download: &FileDownload,
    path: PathBuf,
) -> Result<(PartialFile<'static>, PathBuf, bool), &'static str> {
    let (file, temp, path, replace) = tokio::task::spawn_blocking(move || {
        let replace = path.try_exists().map_err(|_| WRITE)?;
        let (file, temp) = DOWNLOADS.create(path.parent().ok_or(WRITE)?)?;
        Ok::<_, &'static str>((file, temp, path, replace))
    })
    .await
    .map_err(|_| WRITE)??;
    let mut file = tokio::fs::File::from_std(file);
    let mut response = timeout(
        IDLE,
        qb_download_file(
            &request.client,
            &request.base_url,
            &request.session_cookie,
            &download.hash,
            download.index,
        ),
    )
    .await
    .map_err(|_| FAILED)??;
    if response
        .content_length()
        .is_some_and(|len| len != download.size)
    {
        return Err(FAILED);
    }
    let mut remaining = download.size;
    while let Some(chunk) = timeout(IDLE, response.chunk())
        .await
        .map_err(|_| FAILED)?
        .map_err(|_| FAILED)?
    {
        remaining = remaining.checked_sub(chunk.len() as u64).ok_or(FAILED)?;
        file.write_all(&chunk).await.map_err(|_| WRITE)?;
    }
    if remaining != 0 {
        return Err(FAILED);
    }
    file.flush().await.map_err(|_| WRITE)?;
    file.sync_all().await.map_err(|_| WRITE)?;
    Ok((temp, path, replace))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exit_removes_active_files_and_blocks_late_saves() {
        let downloads = Downloads::new();
        let dir = tempfile::tempdir().unwrap();
        let (file, partial) = downloads.create(dir.path()).unwrap();
        assert_eq!(dir.path().read_dir().unwrap().count(), 1);

        downloads.cleanup_on_exit();
        drop(file);
        assert_eq!(dir.path().read_dir().unwrap().count(), 0);
        assert_eq!(partial.persist(dir.path().join("late")), Err(WRITE));
        assert!(downloads.create(dir.path()).is_err());
    }
}
