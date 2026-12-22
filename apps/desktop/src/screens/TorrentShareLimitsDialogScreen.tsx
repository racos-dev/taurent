import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { SetShareLimitsInput } from '@taurent/bridge/types';
import { DialogActions, NumberInput, Select } from '@taurent/web-ui';
import { getErrorMessage } from '@taurent/shared/utils/error';
import { useLocalizedErrorFormatter, useTaurentTranslation } from '@taurent/shared/i18n';
import { useQBClient } from '../connection';
import { useTorrentActions } from '../hooks/torrents/useTorrentActions';
import { dismissDialogWindow } from '../windows/dialogs/dialogHostWindow';

type Changes = SetShareLimitsInput['changes'];

function useLimit(initial: string | null, minutes = false) {
  const numeric = initial !== null && Number(initial) >= 0;
  const [mode, setMode] = useState(numeric ? 'custom' : initial ?? '');
  const [custom, setCustom] = useState(numeric ? initial : '');
  const value = mode === 'custom' ? Number(custom) : Number(mode);
  const invalid = mode === 'custom' && (
    !custom || !Number.isFinite(value) || value < 0 ||
    (minutes && (!Number.isInteger(value) || value > 2147483647))
  );
  const change = mode && (initial === null || value !== Number(initial)) ? value : undefined;
  return { mode, setMode, custom, setCustom, change, invalid, minutes };
}

export function TorrentShareLimitsDialogScreen() {
  const { t } = useTaurentTranslation('desktop');
  const { t: tTorrent } = useTaurentTranslation('torrents');
  const { t: tCommon } = useTaurentTranslation('common');
  const formatError = useLocalizedErrorFormatter();
  const [params] = useSearchParams();
  const { capabilities } = useQBClient();
  const { setShareLimits } = useTorrentActions();
  const hashes = params.get('hashes')?.split(',') ?? [];
  const sessionGeneration = Number(params.get('sessionGeneration'));
  const ratio = useLimit(params.get('ratio_limit'));
  const seeding = useLimit(params.get('seeding_time_limit'), true);
  const inactive = useLimit(params.get('inactive_seeding_time_limit'), true);
  const [action, setAction] = useState<Changes['share_limit_action'] | ''>(
    (params.get('share_limit_action') ?? '') as Changes['share_limit_action'] | '',
  );
  const [mode, setMode] = useState<Changes['share_limits_mode'] | ''>(
    (params.get('share_limits_mode') ?? '') as Changes['share_limits_mode'] | '',
  );
  const [confirmedRemoval, setConfirmedRemoval] = useState<SetShareLimitsInput['confirmedRemoval']>();
  const [error, setError] = useState<string | null>(null);
  const isSubmitting = setShareLimits.isPending;

  useEffect(() => {
    void getCurrentWindow().setTitle(t('windows.limitShareRatio'));
  }, [t]);

  const changes: Changes = {};
  if (ratio.change !== undefined) changes.ratio_limit = ratio.change;
  if (seeding.change !== undefined) changes.seeding_time_limit = seeding.change;
  if (capabilities.supportsInactiveSeedingTimeLimit && inactive.change !== undefined) {
    changes.inactive_seeding_time_limit = inactive.change;
  }
  if (capabilities.supportsShareLimitAction && action && action !== params.get('share_limit_action')) {
    changes.share_limit_action = action;
  }
  if (capabilities.supportsShareLimitsMode && mode && mode !== params.get('share_limits_mode')) {
    changes.share_limits_mode = mode;
  }
  const invalid = ratio.invalid || seeding.invalid || inactive.invalid || !Object.keys(changes).length;
  const effectiveAction = changes.share_limit_action ?? params.get('removal') ?? params.get('share_limit_action');

  async function handleSubmit() {
    setError(null);
    if (!confirmedRemoval && (effectiveAction === 'Remove' || effectiveAction === 'RemoveWithContent')) {
      setConfirmedRemoval(effectiveAction);
      return;
    }
    try {
      await setShareLimits.mutateAsync({ hashes, sessionGeneration, changes, confirmedRemoval });
      await dismissDialogWindow();
    } catch (err) {
      setConfirmedRemoval(undefined);
      const message = getErrorMessage(err);
      if (message.startsWith('share_limits_partial:')) {
        setError(tTorrent('dialogs.shareLimits.partial'));
      } else if (message === 'share_limits_removal_unconfirmed' || message === 'stale_session_generation') {
        setError(tTorrent('dialogs.shareLimits.stale'));
      } else {
        setError(formatError(err, 'torrent-action'));
      }
    }
  }

  const unchanged = { value: '', label: tTorrent('dialogs.shareLimits.unchanged') } as const;
  const global = tTorrent('dialogs.shareLimits.globalSetting');

  function limitField(limit: ReturnType<typeof useLimit>, label: string, id: string) {
    const isRatio = !limit.minutes;
    return (
      <div className="flex flex-col gap-2">
        <Select
          dataTestid={id}
          label={label}
          value={limit.mode}
          onChange={limit.setMode}
          options={[
            unchanged,
            { value: '-2', label: global },
            { value: '-1', label: tCommon('values.unlimited') },
            { value: 'custom', label: isRatio ? tTorrent('dialogs.shareLimits.customRatio') : tTorrent('dialogs.shareLimits.customMinutes') },
          ]}
        />
        {limit.mode === 'custom' && (
          <NumberInput
            aria-label={label}
            min={0}
            step={isRatio ? 0.1 : 1}
            value={limit.custom}
            onChange={(e) => limit.setCustom(e.target.value)}
            className="w-full"
            placeholder={isRatio ? tTorrent('dialogs.shareLimits.ratioExample') : tTorrent('dialogs.shareLimits.minutesExample')}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {confirmedRemoval ? (
        <div className="flex flex-1 flex-col gap-2 p-5">
          <p className="text-sm font-medium text-text-primary">{tTorrent('dialogs.shareLimits.confirm')}</p>
          <p className="text-xs text-error">
            {confirmedRemoval === 'RemoveWithContent' ? tTorrent('dialogs.delete.filesDeleted') : tTorrent('dialogs.delete.filesKept')}
          </p>
        </div>
      ) : (
        <fieldset disabled={isSubmitting} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
          <div className="flex flex-col gap-1">
            <p className="text-xs font-medium text-text-secondary">{tTorrent('dialogs.shareLimits.title')}</p>
            <p className="text-xs text-text-secondary">{tTorrent('dialogs.shareLimits.description')}</p>
          </div>
          {limitField(ratio, tTorrent('dialogs.shareLimits.ratioLimit'), 'ratio-limit-select')}
          {limitField(seeding, tTorrent('dialogs.shareLimits.seedingTimeLimit'), 'seeding-time-limit-select')}
          {capabilities.supportsInactiveSeedingTimeLimit &&
            limitField(inactive, tTorrent('dialogs.shareLimits.inactive'), 'inactive-limit-select')}
          {capabilities.supportsShareLimitsMode && (
            <Select
              dataTestid="share-mode-select"
              label={tTorrent('dialogs.shareLimits.mode')}
              value={mode}
              onChange={setMode}
              options={[
                unchanged,
                { value: 'Default', label: global },
                { value: 'MatchAny', label: tTorrent('dialogs.shareLimits.any') },
                { value: 'MatchAll', label: tTorrent('dialogs.shareLimits.all') },
              ]}
            />
          )}
          {capabilities.supportsShareLimitAction && (
            <Select
              dataTestid="share-action-select"
              label={tTorrent('dialogs.shareLimits.action')}
              value={action}
              onChange={setAction}
              options={[
                unchanged,
                { value: 'Default', label: global },
                { value: 'Stop', label: tTorrent('dialogs.shareLimits.stop') },
                { value: 'Remove', label: tTorrent('dialogs.shareLimits.remove') },
                { value: 'RemoveWithContent', label: tTorrent('dialogs.shareLimits.removeFiles') },
                { value: 'EnableSuperSeeding', label: tTorrent('dialogs.shareLimits.superSeeding') },
              ]}
            />
          )}
        </fieldset>
      )}
      <div className="shrink-0 space-y-3 px-5 pb-4 pt-4">
        {error && <p role="alert" className="text-xs text-error">{error}</p>}
        <DialogActions
          actions={[
            {
              label: confirmedRemoval ? tCommon('actions.back') : tCommon('actions.cancel'),
              onClick: () => confirmedRemoval ? setConfirmedRemoval(undefined) : void dismissDialogWindow(),
              disabled: isSubmitting,
            },
            {
              label: isSubmitting ? tTorrent('dialogs.saving') : confirmedRemoval ? tCommon('actions.confirm') : tCommon('actions.set'),
              onClick: () => void handleSubmit(),
              variant: confirmedRemoval ? 'danger' : 'primary',
              disabled: isSubmitting || invalid,
            },
          ]}
          stretch={false}
          className="justify-end gap-3"
        />
      </div>
    </div>
  );
}
