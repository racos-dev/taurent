import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { BridgeAdapter } from '@taurent/bridge/adapters/desktop'
import { DialogActions, NumberInput, SpeedLimitFields } from '@taurent/web-ui';
import { useQBClient } from '../connection/QBClientProvider';
import { dismissDialogWindow } from '../windows/dialogs/dialogHostWindow';
import { setSpeedLimitsViaTransfer, useSpeedLimits } from '@taurent/web-core/hooks';
import type { QueryScope } from '@taurent/web-core/query';
import { useLocalizedErrorFormatter, useTaurentTranslation } from '@taurent/shared/i18n';

export function TransferLimitDialogScreen() {
  const { t } = useTaurentTranslation('desktop');
  const { t: tDialogs } = useTaurentTranslation('dialogs');
  const { t: tCommon } = useTaurentTranslation('common');
  const formatError = useLocalizedErrorFormatter();
  const [searchParams] = useSearchParams();
  const { serverId, sessionGeneration, isConnected, capabilities } = useQBClient();

  const mode = searchParams.get('mode') === 'combined' ? 'combined' : 'single';
  const direction = searchParams.get('direction') === 'upload' ? 'upload' : 'download';
  // Value comes in as bytes per second from the single-direction opener.
  const initialValue = Number(searchParams.get('value') ?? '0');
  const isAltSpeed = searchParams.get('isAltSpeed') === '1';
  const editsAllLimits = mode === 'combined' && capabilities.supportsSpeedLimitsApi;

  const [singleValue, setSingleValue] = useState(initialValue);
  const [read, setRead] = useState<{
    serverId: string | null;
    sessionGeneration: number;
    limits: { download: number; upload: number } | null;
  }>();
  const combinedLimits = isConnected && read?.serverId === serverId && read.sessionGeneration === sessionGeneration
    ? read.limits : undefined;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<unknown | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mode !== 'combined' || editsAllLimits || !isConnected) return;
    let cancelled = false;
    async function loadLimits() {
      try {
        const [dl, up] = await Promise.all([
          BridgeAdapter.transfer.getDownloadLimit(),
          BridgeAdapter.transfer.getUploadLimit(),
        ]);
        if (cancelled) return;
        setRead({ serverId, sessionGeneration, limits: { download: dl.limit, upload: up.limit } });
      } catch {
        if (!cancelled) setRead({ serverId, sessionGeneration, limits: null });
      }
    }
    void loadLimits();
    return () => {
      cancelled = true;
    };
  }, [mode, editsAllLimits, isConnected, serverId, sessionGeneration]);

  const title = mode === 'combined'
    ? t('windows.globalSpeedLimits')
    : isAltSpeed
      ? direction === 'download' ? t('windows.altDownloadLimit') : t('windows.altUploadLimit')
      : direction === 'download' ? t('windows.downloadLimit') : t('windows.uploadLimit');

  useEffect(() => {
    void getCurrentWindow().setTitle(title);
  }, [title]);

  useEffect(() => {
    if (mode === 'single') {
      setSingleValue(initialValue);
      setError(null);
      setTimeout(() => {
        inputRef.current?.focus();
        setTimeout(() => inputRef.current?.select(), 0);
      }, 0);
    }
  }, [initialValue, direction, isAltSpeed, mode]);

  async function handleSubmit() {
    const limits = mode === 'combined' ? combinedLimits : { [direction]: singleValue };
    if (!limits || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      await setSpeedLimitsViaTransfer(limits, mode !== 'combined' && isAltSpeed, {
        setDownloadLimit: (limit) => BridgeAdapter.transfer.setDownloadLimit(limit),
        setUploadLimit: (limit) => BridgeAdapter.transfer.setUploadLimit(limit),
        setPreferences: (prefs) => BridgeAdapter.application.setPreferences(prefs),
      });

      await dismissDialogWindow();
    } catch (err) {
      setError(err);
      setIsSubmitting(false);
    }
  }

  function handleCancel() {
    void dismissDialogWindow();
  }

  if (editsAllLimits) {
    return (
      <AllSpeedLimitsForm
        key={sessionGeneration}
        scope={{ serverId, sessionGeneration, isConnected }}
        onSaved={dismissDialogWindow}
        onCancel={handleCancel}
      />
    );
  }

  if (mode === 'combined') {
    return (
      <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-5 pb-4">
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <p className="text-xs text-text-secondary">{tDialogs('desktop.zeroUnlimited')}</p>

          {combinedLimits === undefined && <p className="text-xs text-text-secondary">{tCommon('actions.working')}</p>}
          {combinedLimits === null && <p className="text-xs text-error">{tDialogs('speedLimits.loadFailed')}</p>}
          {combinedLimits && (['download', 'upload'] as const).map((key) => (
            <div key={key} className="flex flex-col gap-1">
              <label htmlFor={key} className="text-xs font-medium text-text-secondary">
                {tDialogs(key === 'download' ? 'desktop.downloadLimit' : 'desktop.uploadLimit')}
              </label>
              <NumberInput
                id={key}
                min={0}
                value={combinedLimits[key]}
                unitMode="bytes-per-second"
                unitDefault="kb"
                onValueChange={(value) => {
                  setRead({ serverId, sessionGeneration, limits: { ...combinedLimits, [key]: value } });
                  setError(null);
                }}
                className="w-full"
                autoFocus={key === 'download'}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSubmit();
                  if (e.key === 'Escape') handleCancel();
                }}
              />
            </div>
          ))}

          {error !== null && (
            <p className="max-h-16 overflow-y-auto break-words whitespace-pre-wrap text-xs text-error">
              {formatError(error, 'speed-limits')}
            </p>
          )}
        </div>

        <DialogActions
          actions={[
            { label: tCommon('actions.cancel'), onClick: handleCancel, disabled: isSubmitting },
            {
              label: isSubmitting ? tCommon('actions.saving') : tCommon('actions.set'),
              onClick: () => void handleSubmit(),
              variant: 'primary',
              disabled: !combinedLimits || isSubmitting,
            },
          ]}
          stretch={false}
          className="mt-auto shrink-0 justify-end gap-3 pt-4"
        />
      </div>
    );
  }

  // Single-direction mode (existing status bar behavior)
  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-5 pb-4">
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-text-secondary">{title}</label>
          <p className="text-xs text-text-secondary">{tDialogs('desktop.zeroUnlimited')}</p>
        </div>
        <NumberInput
          ref={inputRef}
          min={0}
          value={singleValue}
          unitMode="bytes-per-second"
          unitDefault="kb"
          onValueChange={(value) => {
            setSingleValue(value);
            setError(null);
          }}
          className="w-full"
          autoFocus
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleSubmit();
            if (e.key === 'Escape') handleCancel();
          }}
        />
        {error !== null && (
          <p className="max-h-16 overflow-y-auto break-words whitespace-pre-wrap text-xs text-error">
            {formatError(error, 'speed-limits')}
          </p>
        )}
      </div>

      <DialogActions
        actions={[
          { label: tCommon('actions.cancel'), onClick: handleCancel, disabled: isSubmitting },
          {
            label: isSubmitting ? tCommon('actions.saving') : tCommon('actions.set'),
            onClick: () => void handleSubmit(),
            variant: 'primary',
            disabled: isSubmitting,
          },
        ]}
        stretch={false}
        className="mt-auto shrink-0 justify-end gap-3 pt-4"
      />
    </div>
  );
}

/** Combined dialog for servers with the speed limits API: normal and alternative limits. */
function AllSpeedLimitsForm({
  scope,
  onSaved,
  onCancel,
}: {
  scope: QueryScope;
  onSaved: () => Promise<void>;
  onCancel: () => void;
}) {
  const { t: tDialogs } = useTaurentTranslation('dialogs');
  const { t: tCommon } = useTaurentTranslation('common');
  const formatError = useLocalizedErrorFormatter();
  const { limits, loadError, setLimit, isSaving, save } = useSpeedLimits(BridgeAdapter.transfer, scope);
  const [saveError, setSaveError] = useState<unknown>(null);

  async function handleSubmit() {
    if (!limits || isSaving) return;
    setSaveError(null);
    try {
      await save();
      await onSaved();
    } catch (err) {
      setSaveError(err);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-5 pb-4">
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <p className="text-xs text-text-secondary">{tDialogs('desktop.zeroUnlimited')}</p>
        {limits && (
          <SpeedLimitFields
            limits={limits}
            onChange={(key, value) => {
              setLimit(key, value);
              setSaveError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleSubmit();
              if (e.key === 'Escape') onCancel();
            }}
          />
        )}
        {!limits && !loadError && <p className="text-xs text-text-secondary">{tCommon('actions.working')}</p>}
        {loadError && <p className="text-xs text-error">{tDialogs('speedLimits.loadFailed')}</p>}
        {saveError !== null && (
          <p className="max-h-16 overflow-y-auto break-words whitespace-pre-wrap text-xs text-error">
            {formatError(saveError, 'speed-limits')}
          </p>
        )}
      </div>

      <DialogActions
        actions={[
          { label: tCommon('actions.cancel'), onClick: onCancel, disabled: isSaving },
          {
            label: isSaving ? tCommon('actions.saving') : tCommon('actions.set'),
            onClick: () => void handleSubmit(),
            variant: 'primary',
            disabled: !limits || isSaving,
          },
        ]}
        stretch={false}
        className="mt-auto shrink-0 justify-end gap-3 pt-4"
      />
    </div>
  );
}
