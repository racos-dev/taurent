import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { emit } from '@tauri-apps/api/event';
import { BridgeAdapter } from '@taurent/bridge/adapters/desktop'
import { DialogActions, Input } from '@taurent/web-ui';
import { isConflictError } from '@taurent/shared/utils/error';
import { useQBClient } from '../connection/QBClientProvider';
import { useCreateCategory } from '../hooks/platform/useCategories';
import { useCreateTags } from '../hooks/platform/useTags';
import { useTorrentActions } from '../hooks/torrents/useTorrentActions';
import { dismissDialogWindow } from '../windows/dialogs/dialogHostWindow';
import { useLocalizedErrorFormatter, useTaurentTranslation } from '@taurent/shared/i18n';

type CreateDialogError = { kind: 'duplicate' } | { kind: 'operation'; error: unknown };

export function CreateDialogScreen() {
  const { t } = useTaurentTranslation('dialogs');
  const { t: tCommon } = useTaurentTranslation('common');
  const { t: tDesktop } = useTaurentTranslation('desktop');
  const formatError = useLocalizedErrorFormatter();
  const [searchParams] = useSearchParams();
  const type = (searchParams.get('type') ?? 'category') as 'category' | 'tag';
  const hashesParam = searchParams.get('hashes') ?? '';
  const hashes = hashesParam ? hashesParam.split(',').filter(Boolean) : [];
  const { serverId, sessionGeneration } = useQBClient();
  const createCategory = useCreateCategory();
  const createTags = useCreateTags();
  const { setCategory, addTags } = useTorrentActions();

  const [name, setName] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<CreateDialogError | null>(null);
  const [existingNames, setExistingNames] = useState<string[]>([]);
  const [isLoadingExisting, setIsLoadingExisting] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);

  // Fetch existing names once on mount and when type changes
  useEffect(() => {
    setIsLoadingExisting(true);
    setExistingNames([]);
    setError(null);

    void (async () => {
      try {
        if (type === 'category') {
          const categoriesResponse = await BridgeAdapter.categories.getCategories();
          const categories = categoriesResponse.categories as Record<string, { name: string }>;
          setExistingNames(Object.values(categories).map((c) => c.name));
        } else {
          const tagsResponse = await BridgeAdapter.tags.getTags();
          setExistingNames(tagsResponse.tags.map((t) => t));
        }
      } catch {
        // Non-critical: backend 409 will catch races
        setExistingNames([]);
      } finally {
        setIsLoadingExisting(false);
      }
    })();
  }, [type]);

  // Sync and reset when type changes (mirrors rename dialog pattern)
  useEffect(() => {
    setName('');
    setError(null);
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [type]);

  // Check for duplicate whenever name or known existing names change
  useEffect(() => {
    const trimmedName = name.trim();
    if (
      trimmedName.length > 0 &&
      !isLoadingExisting &&
      existingNames.some((n) => n === trimmedName)
    ) {
      if (error?.kind === 'duplicate') return;
      setError({ kind: 'duplicate' });
    } else if (error?.kind === 'duplicate' && !existingNames.some((n) => n === name.trim())) {
      setError(null);
    }
  }, [name, existingNames, isLoadingExisting, type, error]);

  useEffect(() => {
    const title = type === 'category' ? tDesktop('windows.createCategory') : tDesktop('windows.createTag');
    void getCurrentWindow().setTitle(title);
  }, [tDesktop, type]);

  const canSubmit =
    name.trim().length > 0 &&
    !isLoadingExisting &&
    !existingNames.some((n) => n === name.trim());

  async function handleSubmit() {
    if (isSubmitting || !canSubmit) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const trimmedName = name.trim();

      // If assignment failed, retry it without creating the same name again.
      if (type === 'category') {
        if (!createCategory.isSuccess || createCategory.variables.categoryName !== trimmedName) {
          await createCategory.mutateAsync({ categoryName: trimmedName });
        }
        if (hashes.length > 0) {
          await setCategory.mutateAsync({ hashes, category: trimmedName });
        }
      } else {
        if (!createTags.isSuccess || createTags.variables[0] !== trimmedName) {
          await createTags.mutateAsync([trimmedName]);
        }
        if (hashes.length > 0) {
          await addTags.mutateAsync({ hashes, tags: [trimmedName] });
          // Rust only invalidates tags, so refresh torrents in the other windows too.
          await emit('resource-invalidated', {
            session_generation: sessionGeneration,
            server_id: serverId,
            resource: 'torrents',
          });
        }
      }
      await dismissDialogWindow();
    } catch (err) {
      if (isConflictError(err)) {
        setError({ kind: 'duplicate' });
      } else {
        setError({ kind: 'operation', error: err });
      }
      setIsSubmitting(false);
    }
  }

  function handleCancel() {
    void dismissDialogWindow();
  }

  const label = type === 'category' ? t('desktop.categoryName') : t('desktop.tagName');
  const submitLabel = isSubmitting
    ? t('desktop.creating')
    : hashes.length > 0
      ? type === 'category'
        ? t('desktop.createAssign')
        : t('desktop.createAdd')
      : t('desktop.create');
  const errorMessage = error?.kind === 'duplicate'
    ? t(type === 'category' ? 'desktop.duplicateCategory' : 'desktop.duplicateTag')
    : error?.kind === 'operation'
      ? formatError(error.error, 'torrent-action')
      : null;

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-5 pb-4">
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <label className="text-xs font-medium text-text-secondary">{label}</label>
        <Input
          ref={inputRef}
          type="text"
          value={name}
          onChange={(value) => {
            setName(value);
            setError(null);
          }}
          autoFocus
          onKeyDown={(e) => {
            if (e.key === 'Enter' && canSubmit) void handleSubmit();
            if (e.key === 'Escape') handleCancel();
          }}
        />
        {errorMessage && (
          <p className="max-h-16 overflow-y-auto break-words whitespace-pre-wrap text-xs text-error">
            {errorMessage}
          </p>
        )}
      </div>

      <DialogActions
        actions={[
          { label: tCommon('actions.cancel'), onClick: handleCancel, disabled: isSubmitting },
          {
            label: submitLabel,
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
