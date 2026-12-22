import { useState } from 'react';
import { useLocalizedErrorFormatter, useTaurentTranslation } from '@taurent/shared/i18n';
import { Dialog } from '../dialogs/Dialog';
import { DialogActions } from '../dialogs/DialogActions';

interface TorrentCommentEditorProps {
  mobile?: boolean;
  initialComment: string;
  isPending: boolean;
  error: unknown;
  onSave: (comment: string) => void;
  onCancel: () => void;
}

export function TorrentCommentEditor({
  mobile, initialComment, isPending, error, onSave, onCancel,
}: TorrentCommentEditorProps) {
  const { t } = useTaurentTranslation('torrents');
  const { t: tCommon } = useTaurentTranslation('common');
  const formatError = useLocalizedErrorFormatter();
  const [comment, setComment] = useState(initialComment);
  const title = t('details.overview.editComment');
  const actions = (
    <DialogActions
      stretch={mobile}
      className="w-full justify-end"
      actions={[
        { label: tCommon('actions.cancel'), onClick: onCancel, disabled: isPending },
        {
          label: isPending ? tCommon('actions.saving') : tCommon('actions.save'),
          onClick: () => onSave(comment),
          variant: 'primary',
          disabled: isPending,
        },
      ]}
    />
  );
  const field = (
    <>
      <textarea
        aria-label={t('details.overview.comment')}
        autoFocus
        rows={5}
        disabled={isPending}
        value={comment}
        onChange={(event) => setComment(event.target.value)}
        onKeyDown={(event) => {
          if (!mobile && event.key === 'Escape') onCancel();
        }}
        className="w-full resize-none rounded-sm border border-border bg-background px-3 py-2 text-sm text-text-primary focus-visible:ring-1 focus-visible:ring-border-focus focus-visible:outline-none"
      />
      {error != null && <p role="alert" className="text-sm text-error">{formatError(error, 'torrent-action')}</p>}
    </>
  );

  return mobile ? (
    <Dialog isOpen title={title} onClose={() => { if (!isPending) onCancel(); }} footer={actions}>
      {field}
    </Dialog>
  ) : (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-4">
      <h2 className="text-sm font-medium">{title}</h2>
      {field}
      {actions}
    </div>
  );
}
