import React, { useEffect, useState } from 'react';
import { Magnet, File, Folder, Upload, Settings, ChevronDown, X, Check, AlertCircle, ICON_SIZES } from '@taurent/shared';
import { BUTTON_CONTROL_SIZE_CLASSES, HEADER_ICON_BUTTON_SIZE_CLASSES, useControlDensity } from '../../../controlSizing';
import { DialogActions } from '../../dialogs/DialogActions';
import { Checkbox } from '../../primitives/Checkbox';
import { NumberInput } from '../../primitives/NumberInput';
import { Input } from '../../primitives/Input';
import { Select } from '../../primitives/Select';
import { ToggleSwitch } from '../../primitives/ToggleSwitch';
import type { AddTorrentScreenBodyProps } from './types';
import { useLocalizedFormatters, useTaurentTranslation } from '@taurent/shared/i18n';

export const AddTorrentScreenBody = React.memo<AddTorrentScreenBodyProps>(
  (
    {
      variant = 'mobile',
      mode,
      onModeChange,
      lastUsedSource: _lastUsedSource,
      onLastUsedSourceChange: _onLastUsedSourceChange,
      desktopUnifiedMode: _desktopUnifiedMode = false,
      magnetUri,
      onMagnetUriChange,
      fileItems,
      onPickFiles,
      onRemoveFile,
      deleteSourceFilesAfterAdd,
      onDeleteSourceFilesAfterAddChange,
      savePath,
      onSavePathChange,
      onSavePathCommit,
      freeSpace,
      category,
      onCategoryChange,
      categories,
      selectedTags,
      onToggleTag,
      onRemoveTag,
      tags,
      sequentialDownload,
      onSequentialDownloadChange,
      skipChecking,
      onSkipCheckingChange,
      paused,
      onPausedChange,
      rootFolder,
      onRootFolderChange,
      rename = '',
      onRenameChange = () => {},
      upLimit = null,
      onUpLimitChange = () => {},
      dlLimit = null,
      onDlLimitChange = () => {},
      autoTMM = false,
      onAutoTMMChange = () => {},
      firstLastPiecePrio = false,
      onFirstLastPiecePrioChange = () => {},
      contentLayout = 'Original',
      onContentLayoutChange = () => {},
      stopCondition = 'none',
      onStopConditionChange = () => {},
      supportsMetadataApi = true,
      addToTop = false,
      onAddToTopChange = () => {},
      error,
      isSubmitting,
      onSubmit,
      onCancel,
    },
  ) => {
    const { t } = useTaurentTranslation('torrents');
    const { t: tCommon } = useTaurentTranslation('common');
    const format = useLocalizedFormatters();
    const isMobile = variant === 'mobile';
    const [showTagsDropdown, setShowTagsDropdown] = useState(false);
    // Read the active control density so the shared button/icon size maps
    // resolve to the correct entry based on the surrounding app shell.
    const density = useControlDensity();
    const smButtonClasses = BUTTON_CONTROL_SIZE_CLASSES[density].sm;
    const headerIconButtonClasses = HEADER_ICON_BUTTON_SIZE_CLASSES[density];

    useEffect(() => {
      if (!supportsMetadataApi && stopCondition === 'metadata') {
        onStopConditionChange('none');
      }
    }, [onStopConditionChange, stopCondition, supportsMetadataApi]);

    const commitOnEnter = (event: React.KeyboardEvent) => {
      if (event.key === 'Enter') onSavePathCommit();
    };
    // Always rendered: inserting it on the blur's answer would move the control being clicked.
    const freeSpaceStatus = (
      <p role="status" className="mt-1 min-h-4 text-xs text-text-secondary">
        {freeSpace === null && t('addForm.freeSpaceUnavailable')}
        {typeof freeSpace === 'number' &&
          t('statusBar.freeSpace', { value: format.formatBytes(freeSpace) })}
      </p>
    );

    if (isMobile) {
      return (
        <div className="flex flex-col gap-4">
          {error && (
            <div className="rounded-sm border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">
              {error}
            </div>
          )}

          {/* Mode switcher */}
          <section className="rounded-sm border border-border bg-surface p-1">
            <div className="grid grid-cols-2 gap-1">
              <button
                onClick={() => onModeChange('magnet')}
                className={`flex items-center justify-center gap-2 rounded-sm px-3 font-medium transition-colors ${smButtonClasses} ${
                  mode === 'magnet'
                    ? 'bg-primary text-text-on-primary'
                    : 'text-text-secondary hover:bg-surface-interactive'
                }`}
              >
                <Magnet />
                {t('addForm.magnetLink')}
              </button>
              <button
                onClick={() => onModeChange('file')}
                className={`flex items-center justify-center gap-2 rounded-sm px-3 font-medium transition-colors ${smButtonClasses} ${
                  mode === 'file'
                    ? 'bg-primary text-text-on-primary'
                    : 'text-text-secondary hover:bg-surface-interactive'
                }`}
              >
                <File />
                {t('addForm.torrentFile')}
              </button>
            </div>
          </section>

          {/* Torrent Source */}
          <section className="rounded-sm border border-border bg-surface p-3">
            <div className="mb-3 flex items-center gap-2 text-text-primary">
              <div className="flex h-6 w-6 items-center justify-center rounded-sm text-primary">
                {mode === 'file' ? <File /> : <Magnet />}
              </div>
              <h2 className="text-xs font-medium">{t('addForm.source')}</h2>
            </div>

            {mode === 'magnet' ? (
              <div>
                <textarea
                  value={magnetUri}
                  onChange={(e) => onMagnetUriChange(e.target.value)}
                  placeholder={
                    // i18n-audit-ignore: magnet URI syntax example is intentionally verbatim
                    'magnet:?xt=urn:btih:...'
                  }
                  className="w-full rounded-sm border border-border bg-surface-interactive px-2 py-2 text-xs text-text-primary placeholder:text-text-muted resize-none outline-none focus-visible:border-primary focus-visible:outline-none transition-colors"
                  rows={4}
                />
              </div>
            ) : (
              <div className="space-y-3">
                {!fileItems.length ? (
                  <button
                    onClick={onPickFiles}
                    className="w-full rounded-sm border-2 border-dashed border-border bg-surface-interactive/50 p-4 text-center transition-colors hover:border-primary/50 hover:bg-surface-interactive"
                  >
                    <div className="mx-auto mb-2 flex h-8 w-8 items-center justify-center rounded-sm bg-primary/10 text-primary">
                      <Upload className="h-6 w-6" />
                    </div>
                    <div className="text-xs font-medium text-text-primary">{t('addForm.selectFiles')}</div>
                    <div className="mt-1 text-xs text-text-secondary">
                      {t('addForm.browseDevice')}
                    </div>
                  </button>
                ) : (
                  <div className="space-y-3">
                    {fileItems.map((file) => (
                      <div
                        key={file.id}
                        className="flex items-center gap-2 rounded-sm border border-border bg-surface-interactive px-3 py-2"
                      >
                        <div className="flex h-6 w-6 items-center justify-center rounded-sm text-primary">
                          <File className="h-5 w-5" />
                        </div>
                        <span className="min-w-0 flex-1 truncate text-xs font-medium text-text-primary" title={file.name}>
                          {file.name}
                        </span>
                        <button
                          onClick={() => onRemoveFile(file.id)}
                          className={`${headerIconButtonClasses} flex items-center justify-center rounded-sm text-text-muted transition-colors hover:bg-error/10 hover:text-error`}
                        >
                          <X />
                        </button>
                      </div>
                    ))}
                    <button
                      onClick={onPickFiles}
                      className={`flex w-full items-center justify-center gap-2 rounded-sm border border-dashed border-border px-3 font-medium text-primary transition-colors hover:border-primary/50 hover:bg-surface-interactive ${smButtonClasses}`}
                    >
                      <Upload />
                      {t('addForm.addMoreFiles')}
                    </button>
                  </div>
                )}
                <ToggleRow
                  label={t('addForm.deleteSourceFilesAfterAdd')}
                  description={t('addForm.deleteSourceFilesAfterAddDescription')}
                  checked={deleteSourceFilesAfterAdd}
                  onChange={onDeleteSourceFilesAfterAddChange}
                />
              </div>
            )}
          </section>

          {/* Destination */}
          <section className="rounded-sm border border-border bg-surface p-3">
            <div className="mb-3 flex items-center gap-2 text-text-primary">
              <div className="flex h-6 w-6 items-center justify-center rounded-sm text-primary">
                <Folder />
              </div>
              <h2 className="text-xs font-medium">{t('addForm.destination')}</h2>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-text-secondary">{t('addForm.savePath')}</label>
                <Input
                  type="text"
                  value={savePath}
                  onChange={onSavePathChange}
                  onBlur={onSavePathCommit}
                  onKeyDown={commitOnEnter}
                  placeholder={
                    // i18n-audit-ignore: filesystem path example is intentionally verbatim
                    '/downloads'
                  }
                />
              {freeSpaceStatus}
              </div>

              <Select
                dataTestid="category-select"
                label={t('addForm.category')}
                value={category}
                onChange={(value) => onCategoryChange(value as string)}
                options={[
                  { value: '', label: tCommon('values.none') },
                  ...categories.map(c => ({ value: c, label: c })),
                ]}
              />
              {tags.length > 0 && (
                <div className="relative">
                  <label className="mb-1 block text-xs font-medium text-text-secondary">{t('addForm.tags')}</label>
                  <button
                    type="button"
                    onClick={() => setShowTagsDropdown((current) => !current)}
                    className={`flex w-full items-center justify-between rounded-sm border border-border bg-surface-interactive px-3 text-text-primary transition-colors hover:border-primary/50 ${smButtonClasses}`}
                  >
                    <span>
                      {selectedTags.length > 0
                        ? t('addForm.tagsSelected', { count: selectedTags.length })
                        : tCommon('values.none')}
                    </span>
                    <ChevronDown className="h-4 w-4 text-text-muted" />
                  </button>
                  {showTagsDropdown && (
                    <div className="absolute inset-x-0 top-full z-10 mt-2 max-h-48 overflow-auto overscroll-none rounded-sm border border-border bg-surface shadow-lg">
                      {tags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => onToggleTag(tag)}
                          className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm text-text-primary hover:bg-surface-interactive"
                        >
                          <span
                            className={`flex h-5 w-5 items-center justify-center rounded-md border transition-colors ${
                              selectedTags.includes(tag)
                                ? 'border-primary bg-primary text-text-on-primary'
                                : 'border-border bg-surface'
                            }`}
                          >
                            {selectedTags.includes(tag) && <Check />}
                          </span>
                          <span>{tag}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {selectedTags.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {selectedTags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 rounded-sm bg-primary/10 px-2 py-1 text-xs font-medium text-primary"
                    >
                      {tag}
                      <button
                        type="button"
                        onClick={() => onRemoveTag(tag)}
                        className="hover:text-primary/70"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Advanced Options */}
          <section className="rounded-sm border border-border bg-surface p-3">
            <div className="mb-3 flex items-center gap-2 text-text-primary">
              <div className="flex h-6 w-6 items-center justify-center rounded-sm text-primary">
                <Settings />
              </div>
              <h2 className="text-xs font-medium">{t('addForm.advancedOptions')}</h2>
            </div>

            <div className="space-y-2">
              <ToggleRow
                label={t('addForm.sequentialDownload')}
                checked={sequentialDownload}
                onChange={onSequentialDownloadChange}
              />
              <ToggleRow
                label={t('addForm.skipHashChecking')}
                checked={skipChecking}
                onChange={onSkipCheckingChange}
              />
              <ToggleRow
                label={t('addForm.startPaused')}
                checked={paused}
                onChange={onPausedChange}
              />
              <ToggleRow
                label={t('addForm.createRootFolder')}
                checked={rootFolder}
                onChange={onRootFolderChange}
              />
            </div>
          </section>

          {/* Submit area for mobile - sticky footer handled by shell */}
          <DialogActions
            actions={[
              ...(onCancel
                ? [{ label: tCommon('actions.cancel'), onClick: onCancel, disabled: isSubmitting }]
                : []),
              {
                label: isSubmitting ? t('addForm.adding') : t('add'),
                onClick: onSubmit,
                variant: 'primary',
                disabled: isSubmitting,
              },
            ]}
            className="gap-2"
          />
        </div>
      );
    }

    // Desktop variant — dense unified form, both sources visible, all options
    return (
      <div className="flex flex-col h-full">
        {/* Header */}
        <div className="shrink-0 border-b border-border px-4 py-4">
          <h1 className="text-sm font-semibold text-text-primary">{t('add')}</h1>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-auto px-4 py-4">
          <div className="space-y-4">
            {error && (
              <div className="bg-error/10 border border-error/30 text-error px-4 py-3 rounded-sm flex items-center gap-2 text-sm">
                <AlertCircle size={ICON_SIZES.md} className="shrink-0" />
                {error}
              </div>
            )}

            {/* Torrent Source — both magnet and files visible */}
            <section>
              <div className="mb-3 flex items-center gap-2">
                <Magnet size={ICON_SIZES.md} className="text-text-secondary" />
                <span className="text-sm font-semibold text-text-secondary">{t('addForm.source')}</span>
              </div>

              <div className="space-y-4 rounded-sm border border-border bg-surface p-2">
                {/* Magnet link — always visible */}
                <div>
                  <label className="mb-1 block text-xs font-medium text-text-secondary">
                    {t('addForm.magnetLink')}
                  </label>
                  <textarea
                    value={magnetUri}
                    onChange={(e) => {
                      onMagnetUriChange(e.target.value);
                      if (_onLastUsedSourceChange) _onLastUsedSourceChange('magnet');
                    }}
                    onFocus={() => {
                      if (_onLastUsedSourceChange) _onLastUsedSourceChange('magnet');
                    }}
                    placeholder={
                      // i18n-audit-ignore: magnet URI syntax example is intentionally verbatim
                      'magnet:?xt=urn:btih:...'
                    }
                    rows={1}
                    className="w-full rounded-sm border border-border bg-background px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus-visible:border-primary focus-visible:outline-none disabled:text-text-disabled"
                   />
                </div>

                {/* Divider */}
                <div className="flex items-center gap-2">
                  <div className="flex-1 border-t border-border" />
                  <span className="text-xs text-text-muted">{t('addForm.or')}</span>
                  <div className="flex-1 border-t border-border" />
                </div>

                {/* File picker */}
                <button
                  type="button"
                  onClick={() => {
                    onPickFiles();
                    if (_onLastUsedSourceChange) _onLastUsedSourceChange('file');
                  }}
                  className="w-full rounded-sm border border-dashed border-border bg-surface px-4 py-4 flex flex-col items-center justify-center gap-2 text-text-muted cursor-pointer transition-colors hover:border-primary hover:text-primary"
                >
                  <Upload size={ICON_SIZES.md} />
                  {fileItems.length === 0 ? (
                    <span className="text-sm font-medium">{t('addForm.browseTorrentFiles')}</span>
                  ) : (
                    <span className="text-sm font-medium text-text-primary">
                      {t('addForm.filesSelected', { count: fileItems.length })}
                    </span>
                  )}
                </button>

                {/* Selected file list */}
                {fileItems.length > 0 && (
                  <div className="mt-2 max-h-32 overflow-auto overscroll-none rounded-sm border border-border bg-background">
                    {fileItems.map((file) => (
                      <div
                        key={file.id}
                        className="flex items-center gap-2 px-3 py-2 border-b border-border last:border-b-0"
                      >
                        <File size={ICON_SIZES.md} className="text-primary shrink-0" />
                        <span className="min-w-0 flex-1 truncate text-sm text-text-primary" title={file.name}>
                          {file.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => onRemoveFile(file.id)}
                          className="flex items-center justify-center h-5 w-5 rounded-sm text-text-muted transition-colors hover:bg-error/10 hover:text-error"
                        >
                          <X size={ICON_SIZES.sm} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <label className="flex cursor-pointer items-start gap-2 rounded-sm bg-background px-3 py-2">
                  <Checkbox
                    checked={deleteSourceFilesAfterAdd}
                    onChange={onDeleteSourceFilesAfterAddChange}
                  />
                  <span className="min-w-0">
                    <span className="block text-sm text-text-primary">{t('addForm.deleteSourceFilesAfterAdd')}</span>
                    <span className="mt-1 block text-xs text-text-muted">
                      {t('addForm.deleteSourceFilesAfterAddDescription')}
                    </span>
                  </span>
                </label>
                </div>
              </section>

            {/* Options — dense 2-column + full-width form */}
            <section>
              <div className="mb-3 flex items-center gap-2">
                <Folder size={ICON_SIZES.md} className="text-text-secondary" />
                <span className="text-sm font-semibold text-text-secondary">{t('addForm.options')}</span>
              </div>

              <div className="rounded-sm border border-border bg-surface p-2 space-y-4">
                {/* Torrent Management Mode */}
                <div>
                  <label className="mb-1 block text-xs font-medium text-text-secondary">
                    {t('addForm.managementMode')}
                  </label>
                  <Select
                    value={autoTMM ? 'auto' : 'manual'}
                    onChange={(value) => onAutoTMMChange(value === 'auto')}
                    options={[
                      { value: 'auto', label: t('addForm.automatic') },
                      { value: 'manual', label: t('addForm.manual') },
                    ]}
                  />
                </div>

                {/* Main options grid */}
                <div className="grid grid-cols-2 gap-x-6 gap-y-4">
                  {/* Save Path */}
                  <div className="col-span-2">
                    <label className="mb-1 block text-xs font-medium text-text-secondary">
                      {t('addForm.saveLocation')}
                    </label>
                    <Input
                      type="text"
                      value={savePath}
                      onChange={onSavePathChange}
                      onBlur={onSavePathCommit}
                      onKeyDown={commitOnEnter}
                      placeholder={t('addForm.defaultDownloadPath')}
                    />
                  {freeSpaceStatus}
                  </div>

                  {/* Rename */}
                  <div className="col-span-2">
                    <label className="mb-1 block text-xs font-medium text-text-secondary">
                      {t('addForm.rename')}
                    </label>
                    <Input
                      type="text"
                      value={rename}
                      onChange={onRenameChange}
                      placeholder={t('addForm.optional')}
                    />
                  </div>

                  {/* Category */}
                  <div>
                    <label className="mb-1 block text-xs font-medium text-text-secondary">
                      {t('addForm.category')}
                    </label>
                    <Select
                      dataTestid="category-select"
                      value={category}
                      onChange={(value) => onCategoryChange(value as string)}
                      options={[
                        { value: '', label: tCommon('values.none') },
                        ...categories.map(c => ({ value: c, label: c })),
                      ]}
                    />
                  </div>

                  {/* Stop Condition */}
                  <div>
                    <label className="mb-1 block text-xs font-medium text-text-secondary">
                      {t('addForm.stopCondition')}
                    </label>
                    <Select
                      value={stopCondition}
                      onChange={(value) => onStopConditionChange(value as 'none' | 'metadata' | 'files')}
                      options={[
                        { value: 'none', label: tCommon('values.none') },
                        ...(supportsMetadataApi ? [{ value: 'metadata', label: t('addForm.metadataReceived') }] : []),
                        { value: 'files', label: t('addForm.allFilesDownloaded') },
                      ]}
                    />
                  </div>

                  {/* Content Layout */}
                  <div>
                    <label className="mb-1 block text-xs font-medium text-text-secondary">
                      {t('addForm.contentLayout')}
                    </label>
                    <Select
                      value={contentLayout}
                      onChange={(value) => onContentLayoutChange(value as 'Original' | 'Subfolder' | 'NoSubfolder')}
                      options={[
                        { value: 'Original', label: t('addForm.original') },
                        { value: 'Subfolder', label: t('addForm.subfolder') },
                        { value: 'NoSubfolder', label: t('addForm.noSubfolder') },
                      ]}
                    />
                  </div>

                  {/* Tags */}
                  <div className="col-span-2">
                    <label className="mb-1 block text-xs font-medium text-text-secondary">
                      {t('addForm.tags')}
                    </label>
                    <div className="rounded-sm border border-border bg-background px-2 py-1 flex flex-wrap items-center gap-1">
                      {selectedTags.map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center gap-1 bg-primary/10 text-primary text-xs px-2 py-1 rounded-sm"
                        >
                          {tag}
                          <button type="button" onClick={() => onRemoveTag(tag)} className="hover:text-primary/70">
                            <X size={ICON_SIZES.sm} />
                          </button>
                        </span>
                      ))}
                      <input
                        type="text"
                        placeholder={selectedTags.length === 0 ? t('addForm.tagsPlaceholder') : ''}
                        className="flex-1 min-w-[120px] bg-transparent outline-none text-sm text-text-primary placeholder:text-text-muted"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ',') {
                            e.preventDefault();
                            const value = (e.target as HTMLInputElement).value.trim();
                            if (value && !selectedTags.includes(value)) {
                              onToggleTag(value);
                              (e.target as HTMLInputElement).value = '';
                            }
                          }
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* Checkboxes row */}
                <div className="flex flex-wrap gap-x-6 gap-y-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <Checkbox
                      checked={!paused}
                      onChange={(checked) => onPausedChange(!checked)}
                    />
                    <span className="text-sm text-text-primary">{t('addForm.startTorrent')}</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <Checkbox
                      checked={addToTop}
                      onChange={onAddToTopChange}
                    />
                    <span className="text-sm text-text-primary">{t('addForm.addToTop')}</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <Checkbox
                      checked={skipChecking}
                      onChange={onSkipCheckingChange}
                    />
                    <span className="text-sm text-text-primary">{t('addForm.skipHashCheck')}</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <Checkbox
                      checked={sequentialDownload}
                      onChange={onSequentialDownloadChange}
                    />
                    <span className="text-sm text-text-primary">{t('addForm.sequentialOrder')}</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <Checkbox
                      checked={firstLastPiecePrio}
                      onChange={onFirstLastPiecePrioChange}
                    />
                    <span className="text-sm text-text-primary">{t('addForm.firstLastPieces')}</span>
                  </label>
                </div>

                {/* Rate Limits */}
                <div className="pt-4 border-t border-border">
                  <span className="mb-3 block text-xs font-medium text-text-secondary">{t('addForm.rateLimits')}</span>
                  <div className="grid grid-cols-2 gap-x-6 gap-y-4">
                    {/* DL Limit */}
                    <div>
                      <label className="mb-1 block text-xs font-medium text-text-secondary">
                        {t('addForm.limitDownloadRate')}
                      </label>
                      <div className="flex items-center gap-2">
                        <Checkbox
                          checked={dlLimit !== null}
                          onChange={(checked) => onDlLimitChange(checked ? 0 : null)}
                        />
                        <div className="min-w-0 flex-1">
                          <NumberInput
                            value={dlLimit ?? 0}
                            unitMode="bytes-per-second"
                            unitDefault="kb"
                            onValueChange={(value) => {
                              onDlLimitChange(value);
                            }}
                            disabled={dlLimit === null}
                            placeholder={t('addForm.zeroUnlimited')}
                            className="w-full rounded-sm border border-border bg-background px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus-visible:border-primary focus-visible:outline-none disabled:text-text-disabled"
                          />
                        </div>
                      </div>
                    </div>

                    {/* UL Limit */}
                    <div>
                      <label className="mb-1 block text-xs font-medium text-text-secondary">
                        {t('addForm.limitUploadRate')}
                      </label>
                      <div className="flex items-center gap-2">
                        <Checkbox
                          checked={upLimit !== null}
                          onChange={(checked) => onUpLimitChange(checked ? 0 : null)}
                        />
                        <div className="min-w-0 flex-1">
                          <NumberInput
                            value={upLimit ?? 0}
                            unitMode="bytes-per-second"
                            unitDefault="kb"
                            onValueChange={(value) => {
                              onUpLimitChange(value);
                            }}
                            disabled={upLimit === null}
                            placeholder={t('addForm.zeroUnlimited')}
                            className="w-full rounded-sm border border-border bg-background px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus-visible:border-primary focus-visible:outline-none disabled:text-text-disabled"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>

        {/* Footer actions — fixed bottom */}
        <DialogActions
          actions={[
            ...(onCancel
              ? [{ label: tCommon('actions.cancel'), onClick: onCancel, disabled: isSubmitting }]
              : []),
            {
              label: isSubmitting ? t('addForm.adding') : t('add'),
              onClick: onSubmit,
              variant: 'primary',
              disabled: isSubmitting,
            },
          ]}
          size="medium"
          stretch={false}
          className="shrink-0 items-center justify-end gap-3 border-t border-border px-4 py-4"
        />
      </div>
    );
  }
);

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 items-center justify-between gap-4">
      <span className="min-w-0">
        <span className="block text-sm font-medium text-text-primary">{label}</span>
        {description && (
          <span className="mt-1 block text-xs font-normal text-text-muted">{description}</span>
        )}
      </span>
      <ToggleSwitch checked={checked} onChange={onChange} />
    </label>
  );
}

AddTorrentScreenBody.displayName = 'AddTorrentScreenBody';
