import { BridgeAdapter } from '@taurent/bridge/adapters/mobile-tauri';
import { useTaurentTranslation, useLocalizedErrorFormatter } from '@taurent/shared/i18n';
import { useSpeedLimits } from '@taurent/web-core/hooks';
import { invalidatePreferences, type QueryScope } from '@taurent/web-core/query';
import { Dialog, DialogActions, SpeedLimitFields } from '@taurent/web-ui';
import { toast } from '@taurent/web-ui/components/shared/Toast/toast';
import { useQueryClient } from '@tanstack/react-query';

/** Normal and alternative limits, for servers with the speed limits API. */
export function AllSpeedLimitsDialog({ scope, onClose }: { scope: QueryScope; onClose: () => void }) {
  const { t } = useTaurentTranslation('dialogs');
  const { t: tCommon } = useTaurentTranslation('common');
  const { t: torrentT } = useTaurentTranslation('torrents');
  const formatError = useLocalizedErrorFormatter();
  const queryClient = useQueryClient();
  const { limits, loadError, setLimit, isSaving, save } = useSpeedLimits(BridgeAdapter.transfer, scope);

  const handleSave = () => {
    save()
      .then(() => {
        invalidatePreferences(queryClient, scope);
        toast.success(torrentT('workspace.speedLimitsUpdated'));
        onClose();
      })
      .catch((err) => {
        toast.error(formatError(err, 'speed-limits'));
      });
  };

  return (
    <Dialog isOpen={true} title={t('speedLimits.title')} onClose={onClose} maxWidth="sm">
      <div className="space-y-4 py-2">
        {limits && (
          <>
            <SpeedLimitFields limits={limits} onChange={setLimit} />
            <p className="text-xs text-text-muted">{t('speedLimits.unlimitedHint')}</p>
          </>
        )}
        {!limits && !loadError && <p className="text-sm text-text-secondary">{tCommon('actions.working')}</p>}
        {loadError && <p className="text-sm text-error">{t('speedLimits.loadFailed')}</p>}
      </div>
      <DialogActions
        actions={[
          { label: tCommon('actions.cancel'), onClick: onClose },
          { label: tCommon('actions.set'), onClick: handleSave, variant: 'primary', disabled: !limits || isSaving },
        ]}
      />
    </Dialog>
  );
}
