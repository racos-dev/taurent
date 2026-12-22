/**
 * Desktop-specific override of TorrentDetailsFilesSection that adds:
 * - "Show in Folder" and "Open File" context menu actions for file rows
 * - Click-to-open behavior for folder rows
 * - Context menu for folder rows
 */

import React, { useCallback, useMemo, useState } from 'react';
import { emit } from '@tauri-apps/api/event';
import { Download, File, FolderOpen } from '@taurent/shared';
import { getErrorMessage } from '@taurent/shared/utils/error';
import { useQBClient } from '../../connection';
import { toast } from '@taurent/web-ui/components/shared/Toast/toast';
import { useLocalizedErrorFormatter, useTaurentTranslation } from '@taurent/shared/i18n';
import { ContextMenu, TorrentDetailsFilesSection } from '@taurent/web-ui';
import type { TorrentDetailsFilesSectionProps, FileDisplayRow } from '@taurent/web-ui/components/torrents/TorrentDetailsSections/types';
import { BridgeAdapter } from '@taurent/bridge/adapters/desktop'
import { buildServerFolderRowPath, buildServerTargetPath, dirname } from '../../utils/pathMapping';
import { openSettingsWindow } from '../../windows/settings/settingsWindow';

interface FileContextMenuState {
  index: number;
  x: number;
  y: number;
  serverFolderPath: string;
  /** Full server-side path to the file itself (only set for file rows). */
  serverFilePath?: string;
}

interface FolderContextMenuState {
  x: number;
  y: number;
  serverFolderPath: string;
}

/**
 * Compute the server-side folder path for a file row.
 * - Single-file torrent: contentPath is the file itself → open its parent dir
 * - Multi-file torrent: derive the full target path first (using buildServerTargetPath
 *   which strips any duplicate top-level segment), then take its dirname
 */
function buildServerFolderPath(contentPath: string, rowPath: string, isSingleFile: boolean): string {
  if (isSingleFile) {
    return dirname(contentPath);
  }
  const targetPath = buildServerTargetPath(contentPath, rowPath, isSingleFile);
  return dirname(targetPath);
}

/**
 * Resolve a server path to a local path using path mappings, falling back to settings.
 */
async function resolveAndOpenPath(serverPath: string): Promise<void> {
  const snapshot = await BridgeAdapter.getSessionSnapshot();
  const serverId = snapshot.server_id;
  if (!serverId) return;
  const result = await BridgeAdapter.resolveLocalPath(serverId, serverPath);
  if ('localPath' in result) {
    await BridgeAdapter.openLocalPath(result.localPath);
  } else {
    await openSettingsWindow('desktop-path-mappings');
    await emit('scroll-to-section', { section: 'desktop-path-mappings' });
  }
}

/**
 * Resolve a server path to a local path and reveal the item in its parent directory.
 */
async function resolveAndRevealItem(serverPath: string): Promise<void> {
  const snapshot = await BridgeAdapter.getSessionSnapshot();
  const serverId = snapshot.server_id;
  if (!serverId) return;
  const result = await BridgeAdapter.resolveLocalPath(serverId, serverPath);
  if ('localPath' in result) {
    await BridgeAdapter.revealLocalItem(result.localPath);
  } else {
    await openSettingsWindow('desktop-path-mappings');
    await emit('scroll-to-section', { section: 'desktop-path-mappings' });
  }
}

/**
 * Desktop wrapper around TorrentDetailsFilesSection that adds:
 * - Context menu with "Open File" and "Show in Folder" for file rows
 * - Click-to-open-inside for folder rows
 * - Context menu for folder rows with "Open Folder" and "Show in Folder"
 */
interface DesktopTorrentDetailsFilesSectionProps extends TorrentDetailsFilesSectionProps {
  hash: string;
  /** The torrent's server-side content path — the actual downloaded content root. */
  contentPath: string;
  /**
   * The total number of files in the torrent (not the filtered/visible count).
   * Used to determine single-file status for path construction.
   */
  totalFileCount: number;
}

export function DesktopTorrentDetailsFilesSection(
  props: DesktopTorrentDetailsFilesSectionProps
) {
  const { t } = useTaurentTranslation('torrents');
  const formatError = useLocalizedErrorFormatter();
  const { t: tCommon } = useTaurentTranslation('common');
  const { serverId, sessionGeneration, capabilities } = useQBClient();
  const { hash, contentPath, totalFileCount, ...restProps } = props;
  const [fileContextMenu, setFileContextMenu] = useState<FileContextMenuState | null>(null);
  const [folderContextMenu, setFolderContextMenu] = useState<FolderContextMenuState | null>(null);

  // Single-file status derived from the authoritative total file count, not the
  // possibly-truncated visible-files list.
  const isSingleFile = useMemo(() => {
    return totalFileCount === 1;
  }, [totalFileCount]);

  const closeFileContextMenu = useCallback(() => {
    setFileContextMenu(null);
  }, []);

  const closeFolderContextMenu = useCallback(() => {
    setFolderContextMenu(null);
  }, []);

  const handleFileContextMenu = useCallback(
    (event: React.MouseEvent<HTMLTableRowElement>, row: FileDisplayRow) => {
      if (row.isFolder || !row.file) return;
      event.preventDefault();
      event.stopPropagation();
      const serverFolderPath = buildServerFolderPath(contentPath, row.path, isSingleFile);
      const serverFilePath = buildServerTargetPath(contentPath, row.path, isSingleFile);
      setFileContextMenu({ index: row.file.index, x: event.clientX, y: event.clientY, serverFolderPath, serverFilePath });
    },
    [contentPath, isSingleFile]
  );

  const handleFolderContextMenu = useCallback(
    (event: React.MouseEvent<HTMLTableRowElement>, row: FileDisplayRow) => {
      if (!row.isFolder) return;
      event.preventDefault();
      event.stopPropagation();
      const serverFolderPath = buildServerFolderRowPath(contentPath, row.node, isSingleFile);
      setFolderContextMenu({ x: event.clientX, y: event.clientY, serverFolderPath });
    },
    [contentPath, isSingleFile]
  );

  const handleFilesContextMenu = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const serverFolderPath = isSingleFile ? dirname(contentPath) : contentPath;
      setFolderContextMenu({ x: event.clientX, y: event.clientY, serverFolderPath });
    },
    [contentPath, isSingleFile]
  );

  const handleFolderRowClick = useCallback(
    async (row: FileDisplayRow) => {
      if (!row.isFolder) return;
      const serverFolderPath = buildServerFolderRowPath(contentPath, row.node, isSingleFile);
      await resolveAndOpenPath(serverFolderPath);
    },
    [contentPath, isSingleFile]
  );

  const selectedFile = fileContextMenu && props.files?.find(file => file.index === fileContextMenu.index);

  async function saveFile() {
    if (!serverId || selectedFile?.progress !== 1) return;
    closeFileContextMenu();
    const downloadId = crypto.randomUUID();
    const name = selectedFile.name.split(/[\\/]/).pop() ?? '';
    const id = toast.loading(t('details.panel.savingFile', { name }), {
      dismissible: false,
      action: {
        label: tCommon('actions.cancel'),
        onClick: (event) => {
          event.preventDefault();
          void emit(`cancel-download-${downloadId}`).catch(() => toast.error(t('details.panel.cancelFailed')));
        },
      },
    });
    try {
      const saved = await BridgeAdapter.torrents.saveFile({
        hash, index: selectedFile.index, size: selectedFile.size, name, serverId, sessionGeneration, downloadId,
      });
      if (saved) toast.success(t('details.panel.fileSaved'));
    } catch (error) {
      const code = getErrorMessage(error);
      if (code === 'torrent_not_found') toast.error(t('details.panel.torrentMissing'));
      else if (code === 'metadata_unavailable') toast.error(t('details.panel.metadataMissing'));
      else if (code === 'file_incomplete') toast.error(t('details.panel.fileIncomplete'));
      else if (code === 'file_unavailable') toast.error(t('details.panel.fileUnavailable'));
      else if (code === 'stale_session_generation') toast.error(t('details.panel.sessionChanged'));
      else if (code === 'file_write_failed') toast.error(t('details.panel.writeFailed'));
      else toast.error(t('details.panel.downloadFailed'));
    } finally {
      toast.dismiss(id);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col relative">
      <TorrentDetailsFilesSection
        {...restProps}
        onFileContextMenu={handleFileContextMenu}
        onFolderContextMenu={handleFolderContextMenu}
        onFilesContextMenu={handleFilesContextMenu}
        onFolderRowClick={handleFolderRowClick}
      />
      {fileContextMenu ? (
        <ContextMenu
          x={fileContextMenu.x}
          y={fileContextMenu.y}
          width="w-44"
          onClose={closeFileContextMenu}
          items={[
            {
              kind: 'item',
              id: 'open-file',
              label: t('details.panel.openFile'),
              icon: File,
              disabled: !fileContextMenu.serverFilePath,
              onClick: async () => {
                if (!fileContextMenu.serverFilePath) return;
                closeFileContextMenu();
                try {
                  await resolveAndOpenPath(fileContextMenu.serverFilePath);
                } catch (err) {
                  toast.error(formatError(err, 'torrent-action'), { dedupeKey: 'details-panel:open-file' });
                }
              },
            },
            ...(capabilities.supportsFileDownload ? [{
              kind: 'item' as const,
              id: 'save-file',
              label: t('details.panel.saveAs'),
              icon: Download,
              disabled: !serverId || selectedFile?.progress !== 1,
              onClick: saveFile,
            }] : []),
            {
              kind: 'item',
              id: 'show-in-folder',
              label: t('details.panel.showInFolder'),
              icon: FolderOpen,
              onClick: async () => {
                closeFileContextMenu();
                try {
                  await resolveAndRevealItem(fileContextMenu.serverFilePath ?? fileContextMenu.serverFolderPath);
                } catch (err) {
                  toast.error(formatError(err, 'torrent-action'), { dedupeKey: 'details-panel:show-in-folder' });
                }
              },
            },
          ]}
        />
      ) : null}
      {folderContextMenu ? (
        <ContextMenu
          x={folderContextMenu.x}
          y={folderContextMenu.y}
          width="w-44"
          onClose={closeFolderContextMenu}
          items={[
            {
              kind: 'item',
              id: 'open-folder',
              label: t('details.panel.openFolder'),
              icon: FolderOpen,
              onClick: async () => {
                closeFolderContextMenu();
                try {
                  await resolveAndOpenPath(folderContextMenu.serverFolderPath);
                } catch (err) {
                  toast.error(formatError(err, 'torrent-action'), { dedupeKey: 'details-panel:open-folder' });
                }
              },
            },
            {
              kind: 'item',
              id: 'show-in-folder',
              label: t('details.panel.showInFolder'),
              icon: FolderOpen,
              onClick: async () => {
                closeFolderContextMenu();
                try {
                  await resolveAndRevealItem(folderContextMenu.serverFolderPath);
                } catch (err) {
                  toast.error(formatError(err, 'torrent-action'), { dedupeKey: 'details-panel:show-in-folder' });
                }
              },
            },
          ]}
        />
      ) : null}
    </div>
  );
}

// Re-export types for consumers
