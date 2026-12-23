import React, { useCallback, useEffect, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { Trash2, FolderOpen, Check, Icon, ICON_SIZES } from '@taurent/shared';
import { Button, Input, Spinner } from '@taurent/web-ui';
import type { PathMapping } from '@taurent/bridge';
import { BridgeAdapter } from '@taurent/bridge/adapters/desktop';
import { useLocalizedErrorFormatter, useTaurentTranslation } from '@taurent/shared/i18n';

interface MappingRow extends PathMapping {
  id: string;
}

// Kept by the settings window so a switch or close can join an outstanding write.
export type PathMappingSaves = Map<string, () => Promise<{ error: unknown } | void>>;

function generateId(): string {
  return Math.random().toString(36).slice(2, 9);
}

function emptyRow(): MappingRow {
  return { id: generateId(), serverPath: '', localPath: '' };
}

/**
 * Desktop editor for per-server path mappings, keyed by serverId.
 * Edits autosave after a debounce. Switching servers or closing Settings
 * flushes pending edits to the server they belong to.
 */
export const PathMappingsSettings = React.memo(function PathMappingsSettings({
  serverId,
  saves,
}: { serverId: string; saves: PathMappingSaves }) {
  const { t } = useTaurentTranslation('settings');
  const formatError = useLocalizedErrorFormatter();
  const [mappings, setMappings] = useState<MappingRow[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | { error: unknown }>('idle');
  const latestRows = useRef<MappingRow[] | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined);
  const inFlight = useRef<Promise<unknown>>(undefined);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const failed = await saves.get(serverId)?.();
        if (cancelled) return;
        if (failed) throw failed.error;
        const saved = await BridgeAdapter.getPathMappings(serverId);
        if (cancelled) return;
        latestRows.current = saved.map((row) => ({ ...row, id: generateId() }));
        setMappings(latestRows.current);
      } catch (error) {
        if (!cancelled) setLoadError(error);
      }
    })();

    return () => {
      cancelled = true;
      latestRows.current = null;
      if (debounce.current !== undefined) void saves.get(serverId)?.();
    };
  }, [serverId, saves]);

  useEffect(() => {
    if (status !== 'saved') return;
    const timer = setTimeout(() => setStatus('idle'), 2000);
    return () => clearTimeout(timer);
  }, [status]);

  const edit = useCallback((update: (rows: MappingRow[]) => MappingRow[]) => {
    if (!latestRows.current) return;
    const rows = update(latestRows.current);
    latestRows.current = rows;
    setMappings(rows);
    setStatus('saving');
    clearTimeout(debounce.current);

    // One retryable flush per edit. Only the newest edit can finish the save.
    let request: ReturnType<typeof save> | undefined;
    async function save(): Promise<{ error: unknown } | void> {
      if (inFlight.current) await inFlight.current;
      try {
        await BridgeAdapter.setPathMappings(serverId, rows
          .map(({ serverPath, localPath }) => ({
            serverPath: serverPath.trim(),
            localPath: localPath.trim(),
          }))
          .filter((row) => row.serverPath && row.localPath));
        if (saves.get(serverId) === flush) {
          saves.delete(serverId);
          setStatus('saved');
        }
      } catch (error) {
        request = undefined;
        if (saves.get(serverId) !== flush) return;
        setStatus({ error });
        return { error };
      }
    }

    function flush() {
      clearTimeout(debounce.current);
      debounce.current = undefined;
      request ??= save();
      inFlight.current = request;
      return request;
    }

    saves.set(serverId, flush);
    debounce.current = setTimeout(flush, 600);
  }, [saves, serverId]);

  const handleServerPathChange = useCallback((id: string, value: string) => {
    edit((rows) => rows.map((row) => row.id === id ? { ...row, serverPath: value } : row));
  }, [edit]);

  const handleLocalPathChange = useCallback((id: string, value: string) => {
    edit((rows) => rows.map((row) => row.id === id ? { ...row, localPath: value } : row));
  }, [edit]);

  const handlePickLocalPath = useCallback(async (id: string) => {
    const selected = await open({ directory: true });
    if (selected && typeof selected === 'string') handleLocalPathChange(id, selected);
  }, [handleLocalPathChange]);

  const handleRemoveRow = useCallback((id: string) => {
    edit((rows) => rows.filter((row) => row.id !== id));
  }, [edit]);

  return (
    <div className="flex flex-col gap-3">
      {/* Header row */}
      <div className="flex flex-col gap-2">
        <p className="max-w-2xl text-sm leading-6 text-text-secondary">
          {t('pathMappingSettings.description')}
        </p>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" disabled={!mappings} onClick={() => edit((rows) => [...rows, emptyRow()])}>
            <Icon name="plus" iconSize="sm" /><span>{t('pathMappingSettings.add')}</span>
          </Button>
          {status === 'saving' && (
            <span className="flex items-center gap-1 text-xs text-text-muted">
              <Spinner variant="ring" size="sm" />
              {t('pathMappingSettings.saving')}
            </span>
          )}
          {status === 'saved' && (
            <span className="flex items-center gap-1 text-xs text-success">
              <Check size={ICON_SIZES.sm} />
              {t('pathMappingSettings.saved')}
            </span>
          )}
          {typeof status === 'object' && (
            <span className="text-xs text-error">{formatError(status.error, 'path-mappings')}</span>
          )}
        </div>
      </div>

      {loadError !== null ? (
        <p className="text-sm text-error">{formatError(loadError, 'path-mappings')}</p>
      ) : !mappings ? (
        <div className="flex items-center justify-center gap-2 py-4">
          <Spinner variant="ring" size="md" />
          <span className="text-sm text-text-secondary">{t('pathMappingSettings.loading')}</span>
        </div>
      ) : mappings.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-sm border border-border bg-surface p-4">
          <p className="text-sm text-text-secondary">{t('pathMappingSettings.empty')}</p>
          <p className="text-xs text-text-muted">{t('pathMappingSettings.emptyHint')}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {/* Column headers */}
          <div className="grid grid-cols-[1fr_1fr_auto] gap-2 px-1">
            <p className="text-xs font-medium text-text-muted">{t('pathMappingSettings.serverPath')}</p>
            <p className="text-xs font-medium text-text-muted">{t('pathMappingSettings.localPath')}</p>
            <div className="w-8" />
          </div>

          {/* Mapping rows */}
          {mappings.map((row) => (
            <MappingRowUI
              key={row.id}
              row={row}
              onServerPathChange={handleServerPathChange}
              onLocalPathChange={handleLocalPathChange}
              onPickLocalPath={handlePickLocalPath}
              onRemove={handleRemoveRow}
            />
          ))}
        </div>
      )}
    </div>
  );
});

interface MappingRowUIProps {
  row: MappingRow;
  onServerPathChange: (id: string, value: string) => void;
  onLocalPathChange: (id: string, value: string) => void;
  onPickLocalPath: (id: string) => void;
  onRemove: (id: string) => void;
}

const MappingRowUI = React.memo(function MappingRowUI({
  row,
  onServerPathChange,
  onLocalPathChange,
  onPickLocalPath,
  onRemove,
}: MappingRowUIProps) {
  const { t } = useTaurentTranslation('settings');
  const handleServerChange = (value: string) => {
    onServerPathChange(row.id, value);
  };

  const handleLocalChange = (value: string) => {
    onLocalPathChange(row.id, value);
  };

  const handlePickClick = () => {
    void onPickLocalPath(row.id);
  };

  const handleRemoveClick = () => {
    onRemove(row.id);
  };

  return (
    <div className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center">
      {/* Server path input */}
      <Input
          type="text"
          value={row.serverPath}
          onChange={handleServerChange}
          // i18n-audit-ignore: filesystem path example is intentionally verbatim
          placeholder="/data/torrents"
          size="sm"
        />

      {/* Local path input + folder picker */}
      <div className="flex items-center gap-2">
        <Input
          type="text"
          value={row.localPath}
          onChange={handleLocalChange}
          // i18n-audit-ignore: filesystem path example is intentionally verbatim
          placeholder="/mnt/torrents"
          className="flex-1"
          size="sm"
        />
        <button
          type="button"
          onClick={handlePickClick}
          title={t('pathMappingSettings.pickFolder')}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-sm border border-border bg-surface hover:bg-surface-interactive transition-colors"
        >
          <FolderOpen className="size-4 text-text-secondary" />
        </button>
      </div>

      {/* Remove button */}
      <button
        type="button"
        onClick={handleRemoveClick}
        title={t('pathMappingSettings.remove')}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-sm border border-border bg-surface hover:bg-surface-interactive hover:border-error hover:text-error transition-colors"
      >
        <Trash2 className="size-4" />
      </button>
    </div>
  );
});
