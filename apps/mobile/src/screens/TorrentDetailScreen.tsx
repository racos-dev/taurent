// Mobile TorrentDetailScreen route — thin shell / container glue.
//
// Owns: route param parsing, navigation glue, mutation/hook wiring.
// Moved to shared: tab state, file sorting, dialog state, action handlers,
// tracker-add flow, and all presentational body.
import { useNavigate, useParams } from 'react-router-dom';
import { useCallback, useState } from 'react';
import { BridgeAdapter } from '@taurent/bridge/adapters/mobile-tauri';
import { useSetTorrentComment, useTorrentDetailMutations } from '@taurent/web-core/hooks';
import { useTorrentActions } from '../hooks/useTorrentActions';
import {
  useTorrentFiles,
  useTorrentProperties,
  useTorrentTrackers,
  useTorrentPeers,
  useTorrentWebSeeds,
} from '../hooks/useTorrentDetails';
import { useTorrents } from '../hooks';
import { useMaindataState, useQBClient } from '../connection';
import { useTorrentDetailController } from '@taurent/web-core/screens';
import { TorrentCommentEditor, TorrentDetailScreenBody } from '@taurent/web-ui';
import { getCapabilityStatus } from '@taurent/web-core/capabilities';
import { StateCard, ScreenHeader, Button } from '@taurent/web-ui';
import { toast } from '@taurent/web-ui/components/shared/Toast/toast';
import { useLocalizedErrorFormatter, useTaurentTranslation } from '@taurent/shared/i18n';
import type { WebSeed } from '@taurent/shared/types/qbittorrent';
import { getTorrentDisplayStatus, getStatusColorClass } from '@taurent/shared/utils/torrentStatus';
import {
  mobileCenteredStateClassName,
  mobileScreenContentClassName,
  mobileScreenRootClassName,
} from '../ui/mobileScreenLayout';

export function TorrentDetailScreen() {
  const { t } = useTaurentTranslation('torrents');
  const formatError = useLocalizedErrorFormatter();
  const { hash = '' } = useParams<{ hash: string }>();
  const navigate = useNavigate();
  const { torrents, isLoading: torrentsLoading } = useTorrents();
  const { maindataState } = useMaindataState();
  const { capabilities, serverId, sessionGeneration, isConnected } = useQBClient();
  const getTorrentState = useCallback(
    (h: string) => maindataState?.torrents?.[h]?.state,
    [maindataState],
  );
  const {
    pause,
    resume,
    delete: deleteTorrents,
    recheck,
    reannounce,
    setForceStart,
    setDownloadLimit,
    setUploadLimit,
    setFilePriority,
    rename,
    relocate,
    increasePriority,
    decreasePriority,
  } = useTorrentActions();
  const { properties, isLoading: propertiesLoading, error: propertiesError, refetch: refetchProperties } = useTorrentProperties(hash, { getTorrentState });
  const saveComment = useSetTorrentComment(BridgeAdapter.torrents);
  const [commentTarget, setCommentTarget] = useState<{ hash: string; sessionGeneration: number } | null>(null);
  const { trackers, isLoading: trackersLoading, error: trackersError, refetch: refetchTrackers } = useTorrentTrackers(hash, { getTorrentState });
  const { files, isLoading: filesLoading, error: filesError, refetch: refetchFiles } = useTorrentFiles(hash, { getTorrentState });
  const { webSeeds, isLoading: webSeedsLoading, error: webSeedsError, refetch: refetchWebSeeds } = useTorrentWebSeeds(hash, {
    enabled: Boolean(hash),
  });

  const {
    addTrackerMutation,
    banPeersMutation,
    addHttpSourcesMutation,
    editHttpSourceMutation,
    removeHttpSourceMutation,
  } = useTorrentDetailMutations({ serverId, sessionGeneration, isConnected }, hash, BridgeAdapter, (err) => {
    toast.error(formatError(err, 'torrent-action'));
  });

  const torrent = torrents.find((item) => item.hash === hash) ?? null;
  const displayStatus = torrent ? getTorrentDisplayStatus(torrent) : null;
  const statusBarClass = displayStatus ? getStatusColorClass(displayStatus, 'bar') : null;
  const supportsWebseedManagement = capabilities.supportsWebseedManagement;
  const fileRenamingStatus = getCapabilityStatus(capabilities, 'supportsFileRenaming');

  const handleAddHttpSources = useCallback(async (urls: string) => {
    try {
      await addHttpSourcesMutation.mutateAsync({ hash, urls });
    } catch (err) {
      toast.error(formatError(err, 'torrent-action'), {
        dedupeKey: 'mobile-detail:add-http-sources',
      });
      throw err;
    }
  }, [addHttpSourcesMutation, formatError, hash]);

  const handleEditHttpSource = useCallback(async (seed: WebSeed, newUrl: string) => {
    try {
      await editHttpSourceMutation.mutateAsync({ hash, origUrl: seed.url, newUrl });
    } catch (err) {
      toast.error(formatError(err, 'torrent-action'), {
        dedupeKey: 'mobile-detail:edit-http-source',
      });
      throw err;
    }
  }, [editHttpSourceMutation, formatError, hash]);

  const handleRemoveHttpSource = useCallback(async (seed: WebSeed) => {
    try {
      await removeHttpSourceMutation.mutateAsync({ hash, urls: seed.url });
    } catch (err) {
      toast.error(formatError(err, 'torrent-action'), {
        dedupeKey: 'mobile-detail:remove-http-source',
      });
      throw err;
    }
  }, [formatError, hash, removeHttpSourceMutation]);

  const controller = useTorrentDetailController({
    hash,
    sessionGeneration,
    torrent,
    files: files ?? null,
    displayStatus,
    actions: {
      pause,
      resume,
      delete: deleteTorrents,
      recheck,
      reannounce,
      setForceStart,
      setDownloadLimit,
      setUploadLimit,
      setFilePriority,
      rename,
      relocate,
      increasePriority,
      decreasePriority,
    },
    addTrackerMutation,
    banPeersMutation,
    onNavigateBack: () => navigate('/', { replace: true }),
  });

  const { peers, isLoading: peersLoading, error: peersError, refetch: refetchPeers } = useTorrentPeers(hash, { enabled: controller.activeTab === 'peers' });

  if (!hash) {
    return (
      <div className={mobileScreenRootClassName()}>
        <div className={mobileCenteredStateClassName()}>
          <StateCard
            title={t('details.screen.invalid')}
            message={t('details.screen.invalidMessage')}
            action={<Button variant="primary" onClick={() => navigate('/')}>{t('details.screen.backToTorrents')}</Button>}
          />
        </div>
      </div>
    );
  }

  if (torrentsLoading && !torrent) {
    return (
      <div className={mobileScreenRootClassName()}>
        <div className={mobileCenteredStateClassName()}>
          <StateCard title={t('details.screen.loading')} message={t('details.screen.loadingMessage')} />
        </div>
      </div>
    );
  }

  if (!torrent || !displayStatus || !statusBarClass) {
    return (
      <div className={mobileScreenRootClassName()}>
        <ScreenHeader
          title={t('details.screen.title')}
          variant="mobile"
          onBack={() => navigate('/')}
        />
        <main className={mobileScreenContentClassName({ bottomSpacing: 'content', className: 'py-6' })}>
          <StateCard
            title={t('details.screen.notFound')}
            message={t('details.screen.notFoundMessage', { hash })}
            action={<Button variant="secondary" onClick={() => navigate('/')}>{t('details.screen.backToTorrents')}</Button>}
          />
        </main>
      </div>
    );
  }

  return (
    <div className={mobileScreenRootClassName({ bottomSpacing: 'content' })}>
      <ScreenHeader
        title={t('details.screen.title')}
        variant="mobile"
        onBack={() => navigate('/')}
      />

      <TorrentDetailScreenBody
        isMobile={true}
        torrent={torrent}
        properties={properties ?? null}
        onEditComment={capabilities.supportsTorrentComments ? () => {
          saveComment.reset();
          setCommentTarget({ hash, sessionGeneration });
        } : undefined}
        files={files ?? null}
        trackers={trackers}
        peers={peers}
        supportsPeerContribution={capabilities.supportsPeerContribution}
        webSeeds={webSeeds}
        statusBarClass={statusBarClass}
        propertiesLoading={propertiesLoading}
        propertiesError={propertiesError}
        trackersLoading={trackersLoading}
        trackersError={trackersError}
        filesLoading={filesLoading}
        filesError={filesError}
        peersLoading={peersLoading}
        peersError={peersError}
        webSeedsLoading={webSeedsLoading}
        webSeedsError={webSeedsError}
        refetchProperties={refetchProperties as () => void | Promise<void>}
        refetchTrackers={refetchTrackers as () => void | Promise<void>}
        refetchFiles={refetchFiles as () => void | Promise<void>}
        refetchPeers={refetchPeers as unknown as () => void | Promise<void>}
        refetchWebSeeds={refetchWebSeeds as unknown as () => void | Promise<void>}
        activeTab={controller.activeTab}
        setActiveTab={controller.setActiveTab}
        visibleFiles={controller.visibleFiles}
        showAllFiles={controller.showAllFiles}
        setShowAllFiles={controller.setShowAllFiles}
        showDeleteDialog={controller.deleteTarget !== null}
        speedLimitModal={controller.speedLimitModal}
        filePriorityDialog={controller.filePriorityDialog}
        showRenameDialog={controller.showRenameDialog}
        renameValue={controller.renameValue}
        showRelocateDialog={controller.showRelocateDialog}
        relocateValue={controller.relocateValue}
        showAddTracker={controller.showAddTracker}
        newTrackerUrl={controller.newTrackerUrl}
        setNewTrackerUrl={controller.setNewTrackerUrl}
        toggleAddTracker={controller.toggleAddTracker}
        handleAddTrackerSubmit={controller.handleAddTrackerSubmit}
        openDeleteDialog={controller.openDeleteDialog}
        closeDeleteDialog={controller.closeDeleteDialog}
        openRenameDialog={controller.openRenameDialog}
        closeRenameDialog={controller.closeRenameDialog}
        setRenameValue={controller.setRenameValue}
        openRelocateDialog={controller.openRelocateDialog}
        closeRelocateDialog={controller.closeRelocateDialog}
        setRelocateValue={controller.setRelocateValue}
        openSpeedLimitModal={controller.openSpeedLimitModal}
        closeSpeedLimitModal={controller.closeSpeedLimitModal}
        openFilePriorityDialog={controller.openFilePriorityDialog}
        openFilePriorityTarget={controller.openFilePriorityTarget}
        closeFilePriorityDialog={controller.closeFilePriorityDialog}
        isPaused={controller.isPaused}
        currentDownloadLimit={controller.currentDownloadLimit}
        currentUploadLimit={controller.currentUploadLimit}
        isActionPending={controller.isActionPending}
        deleteIsPending={deleteTorrents.isPending}
        pauseResumeIsPending={controller.pauseResumeIsPending}
        recheckIsPending={controller.recheckIsPending}
        reannounceIsPending={controller.reannounceIsPending}
        increasePriorityIsPending={controller.increasePriorityIsPending}
        decreasePriorityIsPending={controller.decreasePriorityIsPending}
        addTrackerIsPending={controller.addTrackerIsPending}
        banPeersIsPending={controller.banPeersIsPending}
        addHttpSourcesIsPending={addHttpSourcesMutation.isPending}
        editHttpSourceIsPending={editHttpSourceMutation.isPending}
        removeHttpSourceIsPending={removeHttpSourceMutation.isPending}
        supportsWebseedManagement={supportsWebseedManagement}
        supportsFileRenaming={fileRenamingStatus.enabled}
        handlePauseResume={controller.handlePauseResume}
        handleRecheck={controller.handleRecheck}
        handleReannounce={controller.handleReannounce}
        handleForceStart={controller.handleForceStart}
        handleSpeedLimit={controller.handleSpeedLimit}
        handleFilePriority={controller.handleFilePriority}
        handleRename={controller.handleRename}
        handleRelocate={controller.handleRelocate}
        handleDelete={controller.handleDelete}
        handleIncreasePriority={controller.handleIncreasePriority}
        handleDecreasePriority={controller.handleDecreasePriority}
        handleBanPeer={controller.handleBanPeer}
        handleAddHttpSources={supportsWebseedManagement ? handleAddHttpSources : undefined}
        handleEditHttpSource={supportsWebseedManagement ? handleEditHttpSource : undefined}
        handleRemoveHttpSource={supportsWebseedManagement ? handleRemoveHttpSource : undefined}
      />
      {capabilities.supportsTorrentComments && properties && commentTarget?.hash === hash
        && commentTarget.sessionGeneration === sessionGeneration && (
          <TorrentCommentEditor
            mobile
            initialComment={properties.comment}
            isPending={saveComment.isPending}
            error={saveComment.error}
            onSave={(comment) => saveComment.mutate({ ...commentTarget, comment }, { onSuccess: () => setCommentTarget(null) })}
            onCancel={() => setCommentTarget(null)}
          />
        )}
    </div>
  );
}
