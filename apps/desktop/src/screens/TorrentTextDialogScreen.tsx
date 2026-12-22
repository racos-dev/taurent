import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { DialogActions, Input, TorrentCommentEditor } from '@taurent/web-ui';
import { BridgeAdapter } from '@taurent/bridge/adapters/desktop';
import { useSetTorrentComment, useTorrentProperties } from '@taurent/web-core/hooks';
import { useQBClient } from '../connection';
import { useLocalizedErrorFormatter, useTaurentTranslation } from '@taurent/shared/i18n';
import { useTorrentActions } from '../hooks/torrents/useTorrentActions';
import { dismissDialogWindow } from '../windows/dialogs/dialogHostWindow';

export function TorrentTextDialogScreen() {
  const [params] = useSearchParams();
  return params.get('type') === 'comment'
    ? <CommentDialog hash={params.get('hash') ?? ''} sessionGeneration={Number(params.get('sessionGeneration'))} />
    : <RenameOrMoveDialog />;
}

function CommentDialog({ hash, sessionGeneration }: { hash: string; sessionGeneration: number }) {
  const { t } = useTaurentTranslation('torrents');
  const scope = useQBClient();
  const enabled = scope.isConnected && scope.isHydrated && scope.capabilities.supportsTorrentComments
    && scope.sessionGeneration === sessionGeneration && !!hash;
  // Read the current value in this window so the comment never enters the route.
  const { properties, isFetching, error } = useTorrentProperties({
    scope, hash, enabled, queryFn: BridgeAdapter.torrents.getProperties,
    staleTime: 0, refetchInterval: false, retry: 1,
  });
  const save = useSetTorrentComment(BridgeAdapter.torrents);
  // Latched from the first fresh read, so a later refetch or disconnect cannot unmount the draft.
  const [initialComment, setInitialComment] = useState<string | null>(null);
  if (initialComment === null && enabled && properties && !isFetching && !error) {
    setInitialComment(properties.comment);
  }

  useEffect(() => {
    void getCurrentWindow().setTitle(t('details.overview.editComment'));
  }, [t]);

  if (initialComment === null) {
    return <p className="p-4 text-sm">{error || (scope.isHydrated && !enabled)
      ? t('details.overview.propertiesError') : t('details.screen.loading')}</p>;
  }

  return (
    <TorrentCommentEditor
      initialComment={initialComment}
      isPending={save.isPending}
      error={save.error}
      onSave={(comment) => save.mutate({ hash, comment, sessionGeneration }, { onSuccess: dismissDialogWindow })}
      onCancel={dismissDialogWindow}
    />
  );
}

function RenameOrMoveDialog() {
  const { t } = useTaurentTranslation('torrents');
  const { t: tCommon } = useTaurentTranslation('common');
  const formatError = useLocalizedErrorFormatter();
  const [searchParams] = useSearchParams();
  const { setName, setLocation } = useTorrentActions();

  const type = (searchParams.get('type') ?? 'rename') as 'rename' | 'setLocation';
  const initialValue = searchParams.get('value') ?? '';
  const hashesParam = searchParams.get('hashes') ?? '';
  const hashes = hashesParam ? hashesParam.split(',') : [];

  const [inputValue, setInputValue] = useState(initialValue);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const title = t(type === 'rename' ? 'details.screen.renameTitle' : 'dialogs.text.setLocation');
    void getCurrentWindow().setTitle(title);
  }, [t, type]);

  useEffect(() => {
    setInputValue(initialValue);
    setError(null);
  }, [initialValue, type]);

  useEffect(() => {
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [initialValue, type]);

  const isSingle = hashes.length === 1;
  const canSubmit = inputValue.trim().length > 0;

  async function handleSubmit() {
    if (isSubmitting || !canSubmit) return;
    setIsSubmitting(true);
    setError(null);
    try {
      if (type === 'rename') {
        await setName.mutateAsync({ hash: hashes[0], name: inputValue.trim() });
      } else {
        await setLocation.mutateAsync({ hashes, newLocation: inputValue.trim() });
      }
      await dismissDialogWindow();
    } catch (err) {
      setError(formatError(err, 'torrent-action'));
      setIsSubmitting(false);
    }
  }

  function handleCancel() {
    void dismissDialogWindow();
  }

  const title = t(type === 'rename' ? 'details.screen.renameTitle' : 'dialogs.text.setLocation');
  const description = type === 'rename'
    ? (isSingle ? undefined : t('dialogs.text.renamed', { count: hashes.length }))
    : (isSingle ? undefined : t('dialogs.text.moved', { count: hashes.length }));
  const submitLabel = t(type === 'rename' ? 'details.screen.rename' : 'details.screen.move');
  const placeholder = type === 'rename'
    ? t('dialogs.text.newName')
    // i18n-audit-ignore: filesystem path example is intentionally verbatim
    : '/path/to/new/location';

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-5 pb-4">
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-text-secondary">{title}</label>
          {description && <p className="text-xs text-text-secondary">{description}</p>}
        </div>
        <Input
          ref={inputRef}
          type="text"
          value={inputValue}
          onChange={(value) => {
            setInputValue(value);
            setError(null);
          }}
          placeholder={placeholder}
          autoFocus
          onKeyDown={(e) => {
            if (e.key === 'Enter' && canSubmit) void handleSubmit();
            if (e.key === 'Escape') handleCancel();
          }}
        />
        {error && (
          <p className="max-h-16 overflow-y-auto break-words whitespace-pre-wrap text-xs text-error">
            {error}
          </p>
        )}
      </div>

      <DialogActions
        actions={[
          { label: tCommon('actions.cancel'), onClick: handleCancel, disabled: isSubmitting },
          {
            label: isSubmitting ? t('dialogs.saving') : submitLabel,
            onClick: () => void handleSubmit(),
            variant: 'primary',
            disabled: isSubmitting || !canSubmit,
          },
        ]}
        stretch={false}
        className="mt-auto shrink-0 justify-end gap-3 pt-4"
      />
    </div>
  );
}
