import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { emit } from '@tauri-apps/api/event';
import { Window, getCurrentWindow } from '@tauri-apps/api/window';
import { AlertCircle, ICON_SIZES } from '@taurent/shared';
import { DialogActions } from '@taurent/web-ui';
import { useQBClient, useServerManager } from '../connection';
import { dismissDialogWindow } from '../windows/dialogs/dialogHostWindow';
import { useLocalizedErrorFormatter, useTaurentTranslation } from '@taurent/shared/i18n';

export function ServerDeleteDialogScreen() {
  const { t: tDesktop } = useTaurentTranslation('desktop');
  const { t: tAuth } = useTaurentTranslation('auth');
  const { t: tCommon } = useTaurentTranslation('common');
  const formatError = useLocalizedErrorFormatter();
  const [searchParams] = useSearchParams();
  const serverId = searchParams.get('serverId') ?? '';
  const serverName = searchParams.get('serverName') ?? '';
  const { servers, removeServer } = useServerManager();
  const { serverId: activeServerId, disconnect } = useQBClient();
  // A failed disconnect leaves the dialog open; retrying must not remove the server twice.
  const removedServerId = useRef<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getCurrentWindow().setTitle(tDesktop('windows.deleteServer'));
  }, [tDesktop]);

  useEffect(() => {
    setError(null);
  }, [serverId]);

  async function handleDelete() {
    if (!serverId) return;

    setIsSubmitting(true);
    setError(null);

    try {
      if (removedServerId.current !== serverId) {
        await removeServer(serverId);
        removedServerId.current = serverId;
      }
      await emit('server-list-changed', {});
      if (serverId === activeServerId) {
        await disconnect();
      }

      if (!servers.some((server) => server.id !== serverId)) {
        const settingsWindow = await Window.getByLabel('settings');
        await settingsWindow?.hide();
      }

      await dismissDialogWindow();
    } catch (err) {
      setError(formatError(err, removedServerId.current === serverId ? 'connection' : 'settings-save'));
      setIsSubmitting(false);
    }
  }

  function handleCancel() {
    void dismissDialogWindow();
  }

  return (
    <div className="flex h-full flex-col gap-4 p-5 pb-4">
      <div className="flex items-start gap-3">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-sm bg-error/10 text-error">
          <AlertCircle size={ICON_SIZES.md} />
        </div>
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium text-text-primary">
            {serverName
              ? tAuth('deleteServerQuestion', { name: serverName })
              : tAuth('deleteUnnamedServerQuestion')}
          </p>
          <p className="text-xs text-text-secondary">
            {tAuth('deleteServerDescription')}
          </p>
        </div>
      </div>

      {error && (
        <p className="max-h-16 overflow-y-auto whitespace-pre-wrap break-words text-xs text-error">
          {error}
        </p>
      )}

      <DialogActions
        actions={[
          { label: tCommon('actions.cancel'), onClick: handleCancel, disabled: isSubmitting },
          {
            label: isSubmitting ? tAuth('deletingServer') : tCommon('actions.delete'),
            onClick: () => void handleDelete(),
            variant: 'danger',
            disabled: isSubmitting || !serverId,
          },
        ]}
        stretch={false}
        className="mt-auto justify-end gap-3 pt-4"
      />
    </div>
  );
}
