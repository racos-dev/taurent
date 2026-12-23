import { useState, useCallback, useMemo, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQBClient, useMaindataSelector } from '../connection/QBClientProvider';
import { useServerManager } from '../connection/ServerManager';
import { useSelection } from '../hooks/useSelection';
import { useSortPreference } from '../hooks/useSortPreference';
import { useTorrentActions } from '../hooks/useTorrentActions';
import { useTorrents, useSetPreferences, useToggleSpeedLimitsMode } from '../hooks';
import { speedLimitPreferences, useSetSessionPaused } from '@taurent/web-core/hooks';
import { BridgeAdapter } from '@taurent/bridge/adapters/mobile-tauri';
import { useHomeScreenController, useMobileHomeController, type SortOption } from '@taurent/web-core/screens';
import {
  buildPrimaryBatchActions,
  buildSecondaryBatchActions,
} from '@taurent/web-ui';
import { isTorrentFilterType } from '@taurent/shared';
import type { SortField } from '@taurent/shared';
import { toast } from '@taurent/web-ui/components/shared/Toast/toast';
import { Icon } from '../ui/Icon';
import { RetryButton, StateCard, Button } from '@taurent/web-ui';
import { HomeScreenBody, SpeedLimitsModal } from '@taurent/web-ui';
import { AllSpeedLimitsDialog } from '../components/AllSpeedLimitsDialog';
import { mobileCenteredStateClassName } from '../ui/mobileScreenLayout';
import { useLocalizedErrorFormatter, useTaurentTranslation } from '@taurent/shared/i18n';

export function HomeScreen() {
  const { t: torrentT } = useTaurentTranslation('torrents');
  const { t: authT } = useTaurentTranslation('auth');
  const formatError = useLocalizedErrorFormatter();
  const sortOptions = useMemo<SortOption[]>(() => [
    { value: 'added_on', label: torrentT('fields.dateAdded'), defaultOrder: 'desc' },
    { value: 'name', label: torrentT('fields.name'), defaultOrder: 'asc' },
    { value: 'size', label: torrentT('fields.size'), defaultOrder: 'desc' },
    { value: 'progress', label: torrentT('fields.progress'), defaultOrder: 'desc' },
    { value: 'dlspeed', label: torrentT('fields.downloadSpeed'), defaultOrder: 'desc' },
    { value: 'upspeed', label: torrentT('fields.uploadSpeed'), defaultOrder: 'desc' },
    { value: 'ratio', label: torrentT('fields.ratio'), defaultOrder: 'desc' },
    { value: 'eta', label: torrentT('fields.eta'), defaultOrder: 'asc' },
  ], [torrentT]);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { isConnected, isConnecting, isHydrated, serverName, error, disconnect, retry, capabilities, serverId, sessionGeneration } = useQBClient();
  const { servers } = useServerManager();

  // ── URL filter params ────────────────────────────────────────────────────────
  const rawFilter = searchParams.get('selectedFilter');
  const urlFilter = rawFilter && isTorrentFilterType(rawFilter) ? rawFilter : null;
  const urlCategory = searchParams.get('selectedCategory');
  const urlTag = searchParams.get('selectedTag');
  const urlTracker = searchParams.get('selectedTracker');

  // ── Search / sort state ──────────────────────────────────────────────────────
  const [searchInput, setSearchInput] = useState('');
  const { sortBy, sortOrder, setSortConfig } = useSortPreference();

  // ── Torrent data ─────────────────────────────────────────────────────────────
  const { torrents, isLoading } = useTorrents({
    filter: urlFilter || undefined,
    category: urlCategory !== '' ? urlCategory || undefined : '',
    tag: urlTag || undefined,
    tracker: urlTracker || undefined,
    search: searchInput || undefined,
    sort: sortBy,
    reverse: sortOrder === 'desc',
  });

  const torrentActions = useTorrentActions();

  // ── Selection ────────────────────────────────────────────────────────────────
  const {
    selectedItems: selectedHashes,
    selectionMode,
    toggleSelection,
    startSelection,
    clearSelection,
    toggleAllSelection,
    isAllSelected,
  } = useSelection();
  useEffect(clearSelection, [clearSelection, sessionGeneration]);

  // ── Home controller ──────────────────────────────────────────────────────────
  const homeController = useHomeScreenController({
    selectedHashes,
    sessionGeneration,
    clearSelection,
    actions: torrentActions,
  });

  // ── Batch actions ────────────────────────────────────────────────────────────
  const primaryBatchActions = buildPrimaryBatchActions(
    torrentActions,
    homeController.selectedHashList,
    homeController.isBatchActionPending,
    homeController.openDeleteDialog,
    torrentT,
  );

  const secondaryBatchActions = buildSecondaryBatchActions(
    torrentActions,
    homeController.selectedHashList,
    homeController.isBatchActionPending,
    () => homeController.openSpeedLimitModal('download'),
    () => homeController.openSpeedLimitModal('upload'),
    homeController.openCategoryDialog,
    homeController.openTagsDialog,
    torrentT,
  );

  // ── Alt speed limits toggle ────────────────────────────────────────────────────
  const { toggleSpeedLimitsMode, isPending: isTogglingAltSpeed } = useToggleSpeedLimitsMode();
  const setPreferencesMutation = useSetPreferences();
  const useAltSpeeds = useMaindataSelector((s) => s.server_state?.use_alt_speed_limits ?? false);

  const handleToggleAltSpeed = useCallback(() => {
    const willBeEnabled = !useAltSpeeds;
    toggleSpeedLimitsMode()
      .then(() => {
        const message = torrentT(willBeEnabled
          ? 'workspace.alternativeLimitsEnabled'
          : 'workspace.alternativeLimitsDisabled');
        toast.success(message, { description: torrentT('workspace.longPressToEditLimits') });
      })
      .catch((err) => {
        toast.error(formatError(err, 'speed-limits'));
      });
  }, [formatError, toggleSpeedLimitsMode, torrentT, useAltSpeeds]);

  // ── Session pause ──────────────────────────────────────────────────────────────
  const session = useSetSessionPaused(BridgeAdapter.transfer, useQBClient());
  const sessionState = useMaindataSelector((s) => s.server_state?.session_state);
  const sessionPaused = capabilities.supportsSessionPause ? sessionState : undefined;

  const handleToggleSessionPaused = () => {
    session.setSessionPaused(!sessionPaused).catch((err) => {
      toast.error(torrentT(sessionPaused ? 'workspace.resumeSessionFailed' : 'workspace.pauseSessionFailed'), {
        description: formatError(err),
      });
    });
  };

  // ── Categories / tags from sync state ─────────────────────────────────────────
  const categories = useMaindataSelector((s) => s.categories ?? null);
  const tags = useMaindataSelector((s) => s.tags ?? null);

  // ── Speed limits from server state ─────────────────────────────────────────
  const currentDlLimitBytes = useMaindataSelector((s) => s.server_state?.dl_rate_limit ?? 0);
  const currentUlLimitBytes = useMaindataSelector((s) => s.server_state?.up_rate_limit ?? 0);

  // ── UI state ─────────────────────────────────────────────────────────────────
  const [showSearchBar, setShowSearchBar] = useState(false);
  const [showSortMenu, setShowSortMenu] = useState(false);
  const [showFabMenu, setShowFabMenu] = useState(false);
  const [showSpeedLimitsModal, setShowSpeedLimitsModal] = useState(false);

  const { resultCount, summaryItems } = useMobileHomeController({
    torrents,
    statusFilter: urlFilter,
    category: urlCategory,
    tag: urlTag,
    tracker: urlTracker,
    search: searchInput,
  });

  const filtersQuery = searchParams.toString();

  // ── Handlers ─────────────────────────────────────────────────────────────────
  const handleLogout = useCallback(async () => {
    try {
      await disconnect();
      navigate('/servers', { replace: true });
    } catch (err) {
      console.error('Logout failed:', err);
    }
  }, [disconnect, navigate]);

  const handleSwitchServer = useCallback(() => {
    navigate('/servers');
  }, [navigate]);

  const handleResetAll = useCallback(() => {
    setSearchInput('');
    setShowSearchBar(false);
    navigate('/', { replace: true });
  }, [navigate]);

  const handleToggleSearchBar = useCallback(() => {
    setShowSearchBar((v) => !v);
    setShowSortMenu(false);
  }, []);

  const handleToggleFabMenu = useCallback(() => {
    setShowFabMenu((value) => !value);
  }, []);

  const handleToggleSortMenu = useCallback(() => {
    setShowSortMenu((v) => !v);
  }, []);

  const handleSortChange = useCallback((field: SortField, order: 'asc' | 'desc') => {
    setSortConfig(field, order);
  }, [setSortConfig]);

  const handleOpenTorrentDetails = useCallback((hash: string) => {
    navigate(`/torrent/${hash}`);
  }, [navigate]);

  const handleOpenFilters = useCallback(() => {
    navigate(filtersQuery ? `/filters?${filtersQuery}` : '/filters');
  }, [filtersQuery, navigate]);

  const handleOpenSettings = useCallback(() => {
    navigate('/settings');
  }, [navigate]);

  const handleAddTorrent = useCallback((mode: 'file' | 'magnet') => {
    setShowFabMenu(false);
    navigate(`/add-torrent?mode=${mode}`);
  }, [navigate]);

  // ── Mobile long-press semantics — triggers selection start ───────────────────
  const handleTorrentLongPress = useCallback((hash: string) => {
    if (selectionMode) {
      toggleSelection(hash);
      return;
    }

    startSelection(hash);
  }, [selectionMode, startSelection, toggleSelection]);

  // ── Speed limits modal ───────────────────────────────────────────────────────
  const handleLongPressAltSpeed = useCallback(() => {
    setShowSpeedLimitsModal(true);
  }, []);

  const handleSetSpeedLimits = useCallback((dlBytes: number, ulBytes: number) => {
    setPreferencesMutation.setPreferences(
      speedLimitPreferences({ download: dlBytes, upload: ulBytes }, useAltSpeeds),
    )
      .then(() => {
        toast.success(torrentT('workspace.speedLimitsUpdated'));
        setShowSpeedLimitsModal(false);
      })
      .catch((err) => {
        toast.error(formatError(err, 'speed-limits'));
      });
  }, [formatError, setPreferencesMutation, torrentT, useAltSpeeds]);

  // ── Error / loading early returns ───────────────────────────────────────────
  if (!isHydrated) {
    return (
      <div className={mobileCenteredStateClassName({ height: 'full' })}>
        <StateCard
          title={authT('loading.initializing')}
          message={authT('loading.appState')}
          icon={<Icon name="layers" iconSize="xl" />}
        />
      </div>
    );
  }

  if (isConnecting) {
    return (
      <div className={mobileCenteredStateClassName({ height: 'full' })}>
        <StateCard
          title={authT('loading.connecting')}
          message={authT('loading.reachingServer')}
          icon={<Icon name="layers" iconSize="xl" />}
        />
      </div>
    );
  }

  if (error) {
    return (
      <div className={mobileCenteredStateClassName({ height: 'full' })}>
        <StateCard
          title={authT('connectionProblem')}
          message={formatError(error, 'connection')}
          action={
            <>
              <RetryButton onClick={retry} />
              <Button variant="secondary" onClick={handleSwitchServer}>
                {authT('server.switch')}
              </Button>
            </>
          }
          icon={<Icon name="layers" iconSize="xl" />}
        />
      </div>
    );
  }

  if (!isConnected) {
    return (
      <div className={mobileCenteredStateClassName({ height: 'full' })}>
        <StateCard
          title={authT('notConnected')}
          message={authT('chooseServer')}
          action={
            <Button variant="primary" onClick={() => navigate('/servers')}>
              {authT('goToLogin')}
            </Button>
          }
          icon={<Icon name="layers" iconSize="xl" />}
        />
      </div>
    );
  }

  // ── Pass all data + handlers to platform-agnostic body ───────────────────────
  return (
    <><HomeScreenBody
      serverName={serverName}
      filter={urlFilter}
      category={urlCategory}
      tag={urlTag}
      tracker={urlTracker}
      selectedHashes={selectedHashes}
      selectionMode={selectionMode}
      isAllSelected={isAllSelected(torrents.length)}
      onToggleSelection={toggleSelection}
      onClearSelection={clearSelection}
      onToggleAllSelection={toggleAllSelection}
      allHashes={torrents.map((t) => t.hash)}
      searchInput={searchInput}
      onSearchInputChange={setSearchInput}
      showSearchBar={showSearchBar}
      onToggleSearchBar={handleToggleSearchBar}
      sortBy={sortBy}
      sortOrder={sortOrder}
      onSortChange={handleSortChange}
      onResetAll={handleResetAll}
      sortOptions={sortOptions}
      showSortMenu={showSortMenu}
      onToggleSortMenu={handleToggleSortMenu}
      showFabMenu={showFabMenu}
      onToggleFabMenu={handleToggleFabMenu}
      onOpenTorrentDetails={handleOpenTorrentDetails}
      onOpenFilters={handleOpenFilters}
      onOpenSettings={handleOpenSettings}
      onAddTorrent={handleAddTorrent}
      hasMultipleServers={servers.length > 1}
      onSwitchServer={handleSwitchServer}
      onLogout={handleLogout}
      isMobile={true}
      summaryItems={summaryItems}
      resultCount={resultCount}
      isLoading={isLoading}
      torrents={torrents}
      primaryBatchActions={primaryBatchActions}
      secondaryBatchActions={secondaryBatchActions}
      isBatchActionPending={homeController.isBatchActionPending}
      speedLimitModal={homeController.speedLimitModal}
      showDeleteDialog={homeController.showDeleteDialog}
      showCategoryDialog={homeController.showCategoryDialog}
      showTagsDialog={homeController.showTagsDialog}
      categories={categories}
      tags={tags}
      deleteIsPending={torrentActions.delete.isPending}
      setCategoryIsPending={torrentActions.setCategory?.isPending ?? false}
      addTagsIsPending={torrentActions.addTags?.isPending ?? false}
      removeTagsIsPending={torrentActions.removeTags?.isPending ?? false}
      onApplySpeedLimit={homeController.handleApplySpeedLimit}
      onCloseSpeedLimitModal={homeController.closeSpeedLimitModal}
      onDeleteSelection={homeController.handleDeleteSelection}
      onCloseDeleteDialog={homeController.closeDeleteDialog}
      onSetCategory={homeController.handleSetCategory}
      onCloseCategoryDialog={homeController.closeCategoryDialog}
      onAddTags={homeController.handleAddTags}
      onRemoveTags={homeController.handleRemoveTags}
      onCloseTagsDialog={homeController.closeTagsDialog}
      onTorrentLongPress={handleTorrentLongPress}
      onToggleAltSpeedLimits={handleToggleAltSpeed}
      onLongPressAltSpeedButton={handleLongPressAltSpeed}
      altSpeedActive={useAltSpeeds}
      isTogglingAltSpeed={isTogglingAltSpeed}
      sessionPaused={sessionPaused}
      onToggleSessionPaused={handleToggleSessionPaused}
      isTogglingSessionPaused={session.isPending}
    />
      {showSpeedLimitsModal && capabilities.supportsSpeedLimitsApi && (
        <AllSpeedLimitsDialog
          key={sessionGeneration}
          scope={{ serverId, sessionGeneration, isConnected }}
          onClose={() => setShowSpeedLimitsModal(false)}
        />
      )}
      {showSpeedLimitsModal && !capabilities.supportsSpeedLimitsApi && (
        <SpeedLimitsModal
          downloadLimit={currentDlLimitBytes}
          uploadLimit={currentUlLimitBytes}
          onSubmit={handleSetSpeedLimits}
          onCancel={() => setShowSpeedLimitsModal(false)}
        />
      )}
    </>
  );
}
