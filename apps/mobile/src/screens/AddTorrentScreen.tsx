import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BridgeAdapter } from '@taurent/bridge/adapters/mobile-tauri';
import { pickTorrentFiles, storage } from '../platform';
import { useQBClient } from '../connection/QBClientProvider';
import { useCategories } from '../hooks/useCategories';
import { useTags } from '../hooks/useTags';
import { useAddTorrent } from '../hooks';
import { usePreferences } from '../hooks/useSettings';
import { AddTorrentScreenBody, ScreenHeader } from '@taurent/web-ui';
import { useAddTorrentScreenController } from '@taurent/web-core';
import { useDeleteAddedTorrentFilesPreference, useFreeSpaceAtPath } from '@taurent/web-core/hooks';
import { mobileScreenRootClassName } from '../ui/mobileScreenLayout';
import { useLocalizedErrorFormatter, useTaurentTranslation } from '@taurent/shared/i18n';

type AddTorrentMode = 'magnet' | 'file';

export function AddTorrentScreen() {
  const { t } = useTaurentTranslation('torrents');
  const formatError = useLocalizedErrorFormatter();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const mode: AddTorrentMode = searchParams.get('mode') === 'file' ? 'file' : 'magnet';

  const { categories } = useCategories();
  const { tags } = useTags();
  const { preferences } = usePreferences();
  const { addByUrl, addByFiles, isPending } = useAddTorrent();
  const {
    deleteAddedTorrentFiles,
    setDeleteAddedTorrentFiles,
  } = useDeleteAddedTorrentFilesPreference(storage);

  // Controller owns form state and submit orchestration.
  // Mobile provides string paths since pickTorrentFiles returns string paths.
  const controller = useAddTorrentScreenController({
    addByUrl,
    addByFiles,
    deleteSourceFilesAfterAdd: deleteAddedTorrentFiles,
    mode,
    onSubmitSuccess: () => navigate(-1),
    onSubmitError: () => {
      // Error surfaced via controller.error
    },
  });

  // Populate save path from preferences on mount
  // Depends on the stable setters only: `controller` changes every render and
  // would keep overwriting the path the user types.
  const { setSavePath, commitSavePath } = controller;
  useEffect(() => {
    if (preferences?.save_path) {
      setSavePath(preferences.save_path);
      commitSavePath(preferences.save_path);
    }
  }, [preferences?.save_path, setSavePath, commitSavePath]);

  const freeSpace = useFreeSpaceAtPath(BridgeAdapter.application, useQBClient(), controller.destinationPath);

  // Populate magnetUri from URL param when mode is magnet
  useEffect(() => {
    if (mode === 'magnet') {
      const urlParam = searchParams.get('url');
      if (urlParam) {
        controller.setMagnetUri(urlParam);
      }
    }
  }, [mode, searchParams, controller]);

  // Mobile file picker (app-local)
  const handlePickFiles = async () => {
    try {
      const torrentFiles = await pickTorrentFiles();
      if (torrentFiles.length === 0) {
        return;
      }
      controller.setSelectedFiles(torrentFiles);
    } catch (err) {
      controller.setError(formatError(err, 'file-picker'));
    }
  };

  const categoryList = categories ? Object.values(categories).map((c) => c.name) : [];
  const tagList = tags && Array.isArray(tags) ? tags : [];

  return (
    <div className={mobileScreenRootClassName()}>
      <ScreenHeader
        title={t('add')}
        subtitle={t(mode === 'magnet' ? 'addForm.pasteMagnet' : 'addForm.selectTorrentFiles')}
        variant="mobile"
        onBack={() => navigate('/')}
      />

      {/* Shared body */}
      <main className="mx-auto w-full max-w-lg px-2 pb-[calc(5rem+var(--sab))]">
        <AddTorrentScreenBody
          variant="mobile"
          mode={mode}
          onModeChange={(nextMode) => setSearchParams({ mode: nextMode })}
          magnetUri={controller.magnetUri}
          onMagnetUriChange={controller.setMagnetUri}
          fileItems={controller.fileItems}
          onPickFiles={handlePickFiles}
          onRemoveFile={(id) => controller.handleRemoveFile(id)}
          deleteSourceFilesAfterAdd={deleteAddedTorrentFiles}
          onDeleteSourceFilesAfterAddChange={(value) => {
            void setDeleteAddedTorrentFiles(value);
          }}
          savePath={controller.savePath}
          onSavePathChange={controller.setSavePath}
          onSavePathCommit={() => controller.commitSavePath(controller.savePath)}
          freeSpace={freeSpace}
          category={controller.category}
          onCategoryChange={controller.setCategory}
          categories={categoryList}
          selectedTags={controller.selectedTags}
          onToggleTag={controller.handleToggleTag}
          onRemoveTag={controller.handleRemoveTag}
          tags={tagList}
          sequentialDownload={controller.sequentialDownload}
          onSequentialDownloadChange={controller.setSequentialDownload}
          skipChecking={controller.skipChecking}
          onSkipCheckingChange={controller.setSkipChecking}
          paused={controller.paused}
          onPausedChange={controller.setPaused}
          rootFolder={controller.rootFolder}
          onRootFolderChange={controller.setRootFolder}
          error={controller.error}
          isSubmitting={isPending}
          onSubmit={() => {
            if (!controller.validate()) return;
            if (!controller.savePath.trim()) {
              controller.setError(t('addForm.savePathRequired'));
              return;
            }
            void controller.handleSubmit();
          }}
          onCancel={() => navigate(-1)}
        />
      </main>
    </div>
  );
}
