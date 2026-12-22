// Mobile SettingsScreen route. Business logic and state orchestration stay in
// web-core hooks; mobile owns a focused settings presentation that avoids the
// desktop-style accordion body.

import { useQBClient } from '../connection/QBClientProvider';
import { useServerManager } from '../connection/ServerManager';
import { usePreferences, useSetPreferences } from '../hooks/useSettings';
import type { RemoteSettingsSectionKey } from '@taurent/shared/settings';
import { useLocalizedErrorFormatter, useTaurentTranslation } from '@taurent/shared/i18n';
import { useTheme } from '@taurent/web-ui/theme';
import { useDeleteAddedTorrentFilesPreference } from '@taurent/web-core/hooks';
import {
  useRemoteSettingsDraft,
  useSettingsScreenController,
} from '@taurent/web-core/screens';
import { StateCard } from '@taurent/web-ui';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../ui/Icon';
import { mobileCenteredStateClassName } from '../ui/mobileScreenLayout';
import { MobileSettingsScreenBody } from './MobileSettingsScreenBody';
import { storage } from '../platform';

const MOBILE_REMOTE_SECTION_KEYS: RemoteSettingsSectionKey[] = [
  'downloads',
  'connection',
  'speed',
  'bittorrent',
  'webui',
  'advanced',
];

export function SettingsScreen() {
  const { t } = useTaurentTranslation('settings');
  const formatError = useLocalizedErrorFormatter();
  const navigate = useNavigate();
  const { isConnected, isHydrated, serverId, serverName, serverUrl, sessionGeneration } = useQBClient();
  const { servers } = useServerManager();
  const { preferences, isLoading, error, refetch } = usePreferences();
  const setPreferencesMutation = useSetPreferences();
  const { config, setMode, setSystemPalette, setManualPalette, setManualVariant, setAccent } = useTheme();
  const localTorrentFilePreference = useDeleteAddedTorrentFilesPreference(storage);

  const remoteDraft = useRemoteSettingsDraft({
    preferences: preferences ?? null,
    serverId,
    sessionGeneration,
    sectionKeys: MOBILE_REMOTE_SECTION_KEYS,
    setPreferences: setPreferencesMutation.mutateAsync,
  });
  const { themeSummary, sectionSummaries } = useSettingsScreenController(config);

  if (!isHydrated) {
    return (
      <div className={mobileCenteredStateClassName({ height: 'full' })}>
        <StateCard
          title={t('screen.loadingSettings')}
          message={t('screen.preparingSettings')}
          icon={<Icon name="settings" iconSize="lg" />}
        />
      </div>
    );
  }

  return (
    <MobileSettingsScreenBody
        connection={{ isConnected, serverName, serverUrl }}
        servers={servers}
        preferences={preferences ?? null}
        effectivePreferences={remoteDraft.effectivePreferences as Record<string, unknown> | null}
        isLoading={isLoading}
        error={error ? formatError(error, 'settings-load') : null}
        onRetry={refetch}
        themeSummary={themeSummary}
        sectionSummaries={sectionSummaries}
        themeConfig={config}
        onThemeModeChange={setMode}
        onSystemPaletteChange={setSystemPalette}
        onManualPaletteChange={setManualPalette}
        onManualVariantChange={setManualVariant}
        onAccentChange={setAccent}
        localDownloadsSetting={{
          deleteAddedTorrentFiles: localTorrentFilePreference.deleteAddedTorrentFiles,
          isLoading: localTorrentFilePreference.isLoading,
          error: localTorrentFilePreference.error
            ? formatError(localTorrentFilePreference.error, 'app-settings')
            : null,
          onChange: (value) => void localTorrentFilePreference.setDeleteAddedTorrentFiles(value),
          onRetry: () => void localTorrentFilePreference.reload(),
        }}
        baselineValues={remoteDraft.baselineValues}
        dirtyKeys={remoteDraft.dirtyKeys}
        isRemoteDirty={remoteDraft.isDirty}
        isSavingRemote={remoteDraft.isSaving}
        remoteSaveError={remoteDraft.saveError === null ? null : t('remoteStatus.saveFailed')}
        onRemoteFieldChange={remoteDraft.setFieldValue}
        onSaveRemote={() => void remoteDraft.save()}
        onDiscardRemote={remoteDraft.discard}
        onOpenServerSwitcher={() => navigate('/manage-servers')}
        onOpenStatistics={() => navigate('/statistics')}
      />
  );
}
