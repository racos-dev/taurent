import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { BridgeAdapter } from '@taurent/bridge/adapters/desktop';
import { getErrorMessage } from '@taurent/shared/utils/error';
import { DialogActions } from '@taurent/web-ui';
import { AlertCircle, ICON_SIZES } from '@taurent/shared';
import { useRemoveCategories } from '../hooks/platform/useCategories';
import { useDeleteTags } from '../hooks/platform/useTags';
import { dismissDialogWindow } from '../windows/dialogs/dialogHostWindow';
import { useLocalizedErrorFormatter, useTaurentTranslation } from '@taurent/shared/i18n';

export function ConfirmDialogScreen() {
  const { t } = useTaurentTranslation('dialogs');
  const { t: tCommon } = useTaurentTranslation('common');
  const { t: tDesktop } = useTaurentTranslation('desktop');
  const { t: tRss } = useTaurentTranslation('rss');
  const formatError = useLocalizedErrorFormatter();
  const [searchParams] = useSearchParams();
  const removeCategories = useRemoveCategories();
  const deleteTags = useDeleteTags();

  const name = searchParams.get('name') ?? '';
  const type = searchParams.get('type') ?? 'category';
  const isImport = type === 'rss-import';
  const title = isImport ? tRss('importRules')
    : type === 'category' ? tDesktop('windows.deleteCategory') : tDesktop('windows.deleteTag');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<unknown | null>(null);

  useEffect(() => {
    void getCurrentWindow().setTitle(title);
  }, [title]);

  // Reset error when item changes (singleton reuse)
  useEffect(() => {
    setError(null);
  }, [name]);

  async function handleConfirm() {
    setIsSubmitting(true);
    setError(null);
    try {
      if (isImport) {
        await BridgeAdapter.qBClient.transferRssRules(
          'import', searchParams.get('serverId') ?? '', Number(searchParams.get('sessionGeneration')),
        );
      } else if (type === 'category') {
        await removeCategories.mutateAsync([name]);
      } else {
        await deleteTags.mutateAsync([name]);
      }
      await dismissDialogWindow();
    } catch (err) {
      setError(err);
      setIsSubmitting(false);
    }
  }

  function errorMessage(err: unknown) {
    if (!isImport) return formatError(err, 'torrent-action');
    const code = getErrorMessage(err);
    if (code === 'invalid_rss_json') return tRss('invalidJson');
    if (code === 'rss_file_read') return tRss('readFailed');
    if (code === 'stale_session_generation') return tRss('sessionChanged');
    if (code.startsWith('HTTP error')) return tRss('importRejected');
    return tRss('importFailed');
  }

  function handleCancel() {
    void dismissDialogWindow();
  }

  const message = isImport ? tRss('importMessage')
    : type === 'category'
      ? t('desktop.categoryDeleteMessage', { name })
      : t('desktop.tagDeleteMessage', { name });

  return (
    <div className="flex flex-col gap-4 p-5 pb-4 h-full overflow-y-auto">
      <div className="flex items-start gap-3">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-sm bg-error/10 text-error">
          <AlertCircle size={ICON_SIZES.md} />
        </div>
        <div className="flex min-w-0 flex-col gap-1 break-words">
          <p className="text-sm font-medium text-text-primary">
            {isImport ? tRss('importTarget', { name }) : t('desktop.deleteNamed', { name })}
          </p>
          <p className="text-xs text-text-secondary">{message}</p>
        </div>
      </div>

      {error !== null && <p role="alert" className="text-xs text-error">{errorMessage(error)}</p>}

      <DialogActions
        actions={[
          { label: tCommon('actions.cancel'), onClick: handleCancel, disabled: isSubmitting },
          {
            label: isImport ? tRss('chooseFile') : isSubmitting ? t('desktop.deleting') : tCommon('actions.delete'),
            onClick: () => void handleConfirm(),
            variant: 'danger',
            disabled: isSubmitting,
          },
        ]}
        stretch={false}
        className="mt-auto justify-end gap-3 pt-4"
      />
    </div>
  );
}
