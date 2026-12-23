import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  invalidatePreferences,
  RESOURCE,
} from '@taurent/web-core/query';
import { useRemoteSettingsDraft } from '@taurent/web-core/screens';
import { useDeleteAddedTorrentFilesPreference } from '@taurent/web-core/hooks';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { LanguageSettingsPanel, RemoteSettingsPanel, RetryButton } from '@taurent/web-ui';
import { SkeletonBlock } from '@taurent/web-ui/components/shared/SkeletonBlock/SkeletonBlock';
import { useQBClient } from '../connection';
import { usePreferences, useSetPreferences, useToggleSpeedLimitsMode } from '../hooks/settings/useSettings';
import { useDesktopWindowSettings } from '../hooks/settings/useDesktopWindowSettings';
import { WindowBehaviorSettings } from '../components/Settings/WindowBehaviorSettings';
import { TaurentDownloadsSettings } from '../components/Settings/TaurentDownloadsSettings';
import { DesktopThemeSettings } from '../components/Settings/DesktopThemeSettings';
import { DesktopAboutSettings } from '../components/Settings/DesktopAboutSettings';
import { ServerOverviewSettings } from '../components/Settings/ServerOverviewSettings';
import { PathMappingsSettings, type PathMappingSaves } from '../components/Settings/PathMappingsSettings';
import { emitResourceInvalidated } from '../windows/settings/settingsWindow';
import { SettingsCloseOverlay } from '../components/SettingsCloseOverlay';
import { setScrollToSectionRef, setupScrollToSectionListener } from '../windows/settings/settingsWindow';
import { SettingsSidebar } from '../components/Settings/SettingsSidebar';
import {
  type SectionId,
  type SettingsNavGroup,
  REMOTE_SECTION_NAV,
  APP_NAV_ITEMS,
} from '../components/Settings/SettingsNavConfig';
import { useLocalizedErrorFormatter, useTaurentTranslation } from '@taurent/shared/i18n';
import { storage } from '../platform';

const REMOTE_SECTION_KEYS = REMOTE_SECTION_NAV.map((nav) => nav.key);

// ─── Component ─────────────────────────────────────────────────────────────

export function SettingsScreen() {
  const { t } = useTaurentTranslation('settings');
  const formatError = useLocalizedErrorFormatter();
  const queryClient = useQueryClient();
  const { isConnecting, isConnected, isHydrated, sessionGeneration, serverId, error: qbClientError } = useQBClient();

  const {
    preferences,
    error: remotePreferencesError,
    isLoading: isRemotePreferencesQueryLoading,
    refetch: refetchRemotePreferences,
  } = usePreferences();

  const setPreferencesMutation = useSetPreferences();
  const toggleAltSpeedMutation = useToggleSpeedLimitsMode();


  const {
    localSettings,
    isLocalSettingsLoading,
    localSettingsError,
    loadLocalSettings,
    handleSettingChange,
  } = useDesktopWindowSettings();
  const localTorrentFilePreference = useDeleteAddedTorrentFilesPreference(storage);

  // ─── Scroll anchoring ───────────────────────────────────────────────────
  const scrollRef = useRef<HTMLDivElement>(null);
  const [activeSection, setActiveSection] = useState<SectionId>('desktop-window');
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const isScrollingTo = useRef(false);

  const setSectionRef = useCallback((id: string) => (el: HTMLElement | null) => {
    sectionRefs.current[id] = el;
  }, []);

  const scrollToSection = useCallback((id: SectionId) => {
    const el = sectionRefs.current[id];
    if (el && scrollRef.current) {
      isScrollingTo.current = true;
      setActiveSection(id);
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(() => { isScrollingTo.current = false; }, 600);
    }
  }, []);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;

    const handleScroll = () => {
      if (isScrollingTo.current) return;
      const containerRect = container.getBoundingClientRect();
      // Activation line at 38% down from the top of the scroll container.
      // Select the last section whose top edge is above this line.
      const activationLine = containerRect.top + containerRect.height * 0.38;
      let activeId: string | null = null;

      for (const [id, el] of Object.entries(sectionRefs.current)) {
        if (!el) continue;
        if (el.getBoundingClientRect().top <= activationLine) {
          activeId = id;
        }
      }

      if (activeId) {
        setActiveSection(activeId as SectionId);
      }
    };

    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => container.removeEventListener('scroll', handleScroll);
  }, []);

  // Deep-link support
  const [searchParams] = useSearchParams();
  useEffect(() => {
    const section = searchParams.get('section');
    if (section) {
      requestAnimationFrame(() => scrollToSection(section as SectionId));
    }
  }, [searchParams, scrollToSection]);

  // ─── Tauri scroll-to-section event listener ─────────────────────────────
  // Allows the main window to scroll an already-open Settings window to a section
  // (no URL change needed, fixing the race condition for already-open windows).
  useEffect(() => {
    // Register scrollToSection so settingsWindow can call it via Tauri events
    // scrollToSection takes SectionId but listener emits string — the cast is safe
    // because the emitted values always match valid SectionId literals.
    setScrollToSectionRef(scrollToSection as (section: string) => void);
    const unlisten = setupScrollToSectionListener();
    return () => {
      unlisten();
      setScrollToSectionRef(null);
    };
  }, [scrollToSection]);

  const remoteDraft = useRemoteSettingsDraft({
    preferences: preferences ?? null,
    serverId,
    sessionGeneration,
    sectionKeys: REMOTE_SECTION_KEYS,
    setPreferences: setPreferencesMutation.mutateAsync,
  });
  const saveError = remoteDraft.saveError === null ? null : formatError(remoteDraft.saveError, 'settings-save');

  // ─── Per-section dirty tracking ────────────────────────────────────────
  const dirtySectionSet = useMemo(() => {
    const set = new Set<string>();
    for (const nav of REMOTE_SECTION_NAV) {
      if ((remoteDraft.dirtyKeys[nav.key]?.length ?? 0) > 0) {
        set.add(`remote-${nav.key}`);
      }
    }
    return set;
  }, [remoteDraft.dirtyKeys]);

  // Emit once for the successful mutation, even if the session changes later.
  const emitSettingsSavedInvalidation = useEffectEvent(() => {
    invalidatePreferences(queryClient, { serverId, sessionGeneration, isConnected });
    void emitResourceInvalidated({ session_generation: sessionGeneration, server_id: serverId, resource: RESOURCE.PREFERENCES });
  });

  useEffect(() => {
    if (setPreferencesMutation.isSuccess || toggleAltSpeedMutation.isSuccess) {
      emitSettingsSavedInvalidation();
    }
  }, [toggleAltSpeedMutation.isSuccess, setPreferencesMutation.isSuccess]);

  const handleRemoteRetry = useCallback(() => {
    setPreferencesMutation.reset();
    void refetchRemotePreferences();
  }, [refetchRemotePreferences, setPreferencesMutation]);

  // ─── Close overlay state ──────────────────────────────────────────────────
  const [mappingSaves] = useState<PathMappingSaves>(() => new Map());
  const [closePrompt, setClosePrompt] = useState<'remote' | { error: unknown } | null>(null);
  const programmaticCloseRef = useRef(false);

  useEffect(() => {
    setClosePrompt(null);
  }, [serverId, sessionGeneration]);

  const handleOverlayDiscard = () => {
    if (closePrompt && closePrompt !== 'remote') mappingSaves.clear();
    remoteDraft.discard();
    setClosePrompt(null);
    programmaticCloseRef.current = true;
    void getCurrentWindow().close();
  };

  const handleOverlaySave = async () => {
    setClosePrompt(null);
    const saved = await remoteDraft.save();
    if (saved) {
      programmaticCloseRef.current = true;
      await getCurrentWindow().close();
    }
  };

  const checkRemoteClose = useEffectEvent((event: { preventDefault: () => void }) => {
    if (remoteDraft.isSaving) {
      event.preventDefault();
      return;
    }
    if (!remoteDraft.isDirty) return;

    event.preventDefault();
    setClosePrompt('remote');
  });

  const handleCloseRequested = useEffectEvent(async (event: { preventDefault: () => void }) => {
    const programmatic = programmaticCloseRef.current;
    programmaticCloseRef.current = false;
    // Tauri awaits this handler before destroying the window. An edit made
    // during a write replaces its entry and must also finish before close.
    while (mappingSaves.size) {
      const results = await Promise.all(Array.from(mappingSaves.values(), (flush) => flush()));
      const failure = results.find((result) => result);
      if (failure) {
        event.preventDefault();
        setClosePrompt(failure);
        return;
      }
    }
    if (!programmatic) checkRemoteClose(event);
  });

  useEffect(() => {
    const unlistenPromise = getCurrentWindow().onCloseRequested((event) => handleCloseRequested(event));
    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, []);

  // ─── Derived state ─────────────────────────────────────────────────────
  const hasActiveServer = Boolean(serverId);
  let remoteConnectionError = false;
  if (isHydrated) {
    remoteConnectionError = (!isConnected && !isConnecting) || Boolean(qbClientError);
  }
  const isRemotePreferencesLoading = isConnecting || isRemotePreferencesQueryLoading;
  // Sections stay mounted as long as a server is selected. Initial loads and
  // errors use stable skeleton cards instead of editable controls with empty data.
  const showRemoteSections = hasActiveServer;
  // Banner appears only for actionable states (no server, persistent errors).
  // Loading is NOT a banner state — per-section skeletons handle that so no extra
  // height is inserted/removed, keeping scroll position stable during server switch.
  const showStatusBanner = isHydrated && (
    !hasActiveServer || Boolean(remoteConnectionError) || Boolean(remotePreferencesError)
  );

  const navigationGroups = useMemo<SettingsNavGroup[]>(() => {
    const remoteItems = REMOTE_SECTION_NAV.map((r) => ({
      id: `remote-${r.key}` as SectionId,
      domain: 'qbittorrent' as const,
      labelKey: r.labelKey,
      label: t(r.labelKey),
      icon: r.icon,
      remoteSection: r.key,
    }));

    const appItems = APP_NAV_ITEMS.map((item) => ({
      ...item,
      label: t(item.labelKey),
    }));

    return [
      { id: 'app', label: t('screen.app'), items: appItems },
      { id: 'qbittorrent', label: 'qBittorrent', items: remoteItems },
    ];
  }, [t]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex flex-1 overflow-hidden">
        <SettingsSidebar
          navigationGroups={navigationGroups}
          activeSection={activeSection}
          onSelectSection={scrollToSection}
          dirtySections={dirtySectionSet}
        />

        <main ref={scrollRef} className="min-w-0 flex-1 overflow-auto scroll-smooth">
          <div className="mx-auto max-w-4xl px-4 py-4">
            {/* ── Page header ── */}
            <div className="mb-4">
              <h1 className="text-lg font-semibold text-text-primary">{t('title')}</h1>
              <p className="mt-1 text-sm text-text-secondary">
                {t('screen.description')}
              </p>
            </div>

            {/* ── Sections ── */}
            <div className="space-y-6">
              {/* ── App: App Behavior ── */}
              <section ref={setSectionRef('desktop-window')} id="desktop-window" className="scroll-mt-8">
                <SectionHeading icon={APP_NAV_ITEMS.find(i => i.id === 'desktop-window')!.icon} label={t('appBehavior')} />
                <WindowBehaviorSettings
                  closeToTray={localSettings.closeToTray}
                  startMinimized={localSettings.startMinimized}
                  autoStart={localSettings.autoStart}
                  downloadCompletionNotifications={localSettings.downloadCompletionNotifications}
                  isLoading={isLocalSettingsLoading}
                  error={localSettingsError}
                  onRetry={loadLocalSettings}
                  onChange={handleSettingChange}
                />
              </section>
              {/* ── App: Downloads ── */}
              <section ref={setSectionRef('desktop-downloads')} id="desktop-downloads" className="scroll-mt-8">
                <SectionHeading icon={APP_NAV_ITEMS.find(i => i.id === 'desktop-downloads')!.icon} label={t('downloads')} />
                <TaurentDownloadsSettings
                  deleteAddedTorrentFiles={localTorrentFilePreference.deleteAddedTorrentFiles}
                  isLoading={localTorrentFilePreference.isLoading}
                  error={localTorrentFilePreference.error
                    ? formatError(localTorrentFilePreference.error, 'app-settings')
                    : null}
                  onRetry={() => void localTorrentFilePreference.reload()}
                  onChange={(value) => void localTorrentFilePreference.setDeleteAddedTorrentFiles(value)}
                />
              </section>
              {/* ── App: Theme ── */}
              <section ref={setSectionRef('desktop-theme')} id="desktop-theme" className="scroll-mt-8">
                <SectionHeading icon={APP_NAV_ITEMS.find(i => i.id === 'desktop-theme')!.icon} label={t('appearance')} />
                <DesktopThemeSettings />
              </section>

              <section ref={setSectionRef('desktop-language')} id="desktop-language" className="scroll-mt-8">
                <SectionHeading icon={APP_NAV_ITEMS.find(i => i.id === 'desktop-language')!.icon} label={t('language')} />
                <LanguageSettingsPanel />
              </section>

              {/* ── App: About ── */}
              <section ref={setSectionRef('desktop-about')} id="desktop-about" className="scroll-mt-8">
                <SectionHeading icon={APP_NAV_ITEMS.find(i => i.id === 'desktop-about')!.icon} label={t('about')} />
                <DesktopAboutSettings />
              </section>

              {/* ── App: Servers ── */}
              <section ref={setSectionRef('desktop-servers')} id="desktop-servers" className="scroll-mt-8">
                <SectionHeading icon={APP_NAV_ITEMS.find(i => i.id === 'desktop-servers')!.icon} label={t('servers')} />
                <ServerOverviewSettings />
              </section>

              {/* ── App: Path Mappings ── */}
              <section ref={setSectionRef('desktop-path-mappings')} id="desktop-path-mappings" className="scroll-mt-8">
                <SectionHeading icon={APP_NAV_ITEMS.find(i => i.id === 'desktop-path-mappings')!.icon} label={t('pathMappings')} />
                {serverId ? (
                  <PathMappingsSettings key={serverId} serverId={serverId} saves={mappingSaves} />
                ) : (
                  <p className="text-sm text-text-secondary">{t('remoteStatus.noActiveServer')}</p>
                )}
              </section>

              {/* ── qBittorrent remote connection status ── */}
              {showStatusBanner && (
                <div className="rounded-md border border-border bg-surface p-3">
                  {!hasActiveServer ? (
                    <div className="text-center">
                      <p className="text-sm font-medium text-text-primary">{t('remoteStatus.noActiveServer')}</p>
                      <p className="mt-1 text-xs text-text-secondary">
                        {t('screen.connectForRemote')}
                      </p>
                    </div>
                  ) : remoteConnectionError ? (
                    <div>
                      <p className="text-sm font-medium text-error">{t('remoteStatus.connectionFailed')}</p>
                      <p className="mt-1 text-xs text-text-secondary">{t('remoteStatus.couldNotReach')}</p>
                      <RetryButton onClick={handleRemoteRetry} className="mt-2" />
                    </div>
                  ) : remotePreferencesError ? (
                    <div>
                      <p className="text-sm font-medium text-error">{t('remoteStatus.loadFailed')}</p>
                      <p className="mt-1 text-xs text-text-secondary">{t('remoteStatus.couldNotFetch')}</p>
                      <RetryButton onClick={handleRemoteRetry} className="mt-2" />
                    </div>
                  ) : null}
                </div>
              )}

              {/* ── Remote sections ──
                  Kept in the DOM whenever a server exists so a server switch refreshes
                  values in-place without a layout collapse. Initial loads use stable
                  skeleton cards; background refreshes preserve the last values and
                  temporarily disable editing. ── */}
              {showRemoteSections && (
                <div className={
                  `space-y-6 ${
                    isRemotePreferencesLoading || !preferences
                      ? 'pointer-events-none opacity-50 transition-opacity duration-200'
                      : 'opacity-100 transition-opacity duration-200'
                  }`
                }>
                  {REMOTE_SECTION_NAV.map((nav) => {
                    return (
                      <section
                        key={nav.key}
                        ref={setSectionRef(`remote-${nav.key}`)}
                        id={`remote-${nav.key}`}
                        className="scroll-mt-8"
                      >
                        <SectionHeading icon={nav.icon} label={t(nav.labelKey)} />
                        {preferences ? (
                          <RemoteSettingsPanel
                            section={nav.key}
                            preferences={preferences as unknown as Record<string, unknown>}
                            stagedValues={remoteDraft.stagedValues[nav.key]}
                            baselineValues={remoteDraft.baselineValues[nav.key]}
                            onStagedChange={(key, value) => remoteDraft.setFieldValue(nav.key, key, value)}
                            dirtyKeys={remoteDraft.dirtyKeys[nav.key]}
                          />
                        ) : (
                          <RemoteSettingsSkeleton />
                        )}
                      </section>
                    );
                  })}
                </div>
              )}

            </div>
          </div>
        </main>
      </div>

      {/* ── Floating unsaved changes bar ── */}
      {remoteDraft.isDirty && (
        <div className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-md border border-border bg-surface-elevated px-4 py-2 shadow-sm">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-primary" />
            <span className="text-sm font-medium text-text-primary">{t('screen.unsavedChanges')}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={remoteDraft.discard}
              disabled={remoteDraft.isSaving}
              className="h-8 rounded-sm border border-border px-3 text-sm font-medium text-text-secondary transition-colors enabled:hover:bg-surface-interactive enabled:hover:text-text-primary disabled:text-text-disabled disabled:bg-bg-disabled disabled:text-text-disabled disabled:border-border-disabled"
            >
              {t('screen.discardAll')}
            </button>
            <button
              type="button"
              onClick={() => void remoteDraft.save()}
              disabled={remoteDraft.isSaving}
              className="h-8 rounded-sm border border-primary bg-primary px-4 text-sm font-medium text-text-on-primary transition-colors enabled:hover:bg-primary/90 disabled:text-text-disabled disabled:bg-bg-disabled disabled:text-text-disabled disabled:border-border-disabled"
            >
              {remoteDraft.isSaving ? t('screen.saving') : t('screen.saveAll')}
            </button>
          </div>
          {/* Global save error — rendered inside the floating bar so it doesn't scatter across panels */}
          {saveError !== null && (
            <span className="text-sm text-error">{saveError}</span>
          )}
        </div>
      )}

      {/* ── Close overlay prompt ── */}
      {closePrompt && (
        <SettingsCloseOverlay
          dirtyLabels={[
            ...(closePrompt === 'remote' ? [] : [t('pathMappings')]),
            ...REMOTE_SECTION_NAV
              .filter((nav) => dirtySectionSet.has(`remote-${nav.key}`))
              .map((nav) => t(nav.labelKey)),
          ]}
          isSaving={remoteDraft.isSaving}
          saveError={closePrompt === 'remote' ? saveError : formatError(closePrompt.error, 'path-mappings')}
          onStay={() => setClosePrompt(null)}
          onDiscard={handleOverlayDiscard}
          onSave={handleOverlaySave}
        />
      )}
    </div>
  );
}

function SectionHeading({ icon: Icon, label }: { icon: import('react').ComponentType<{ className?: string }>; label: string }) {
  return (
    <div className="mb-4 flex items-center gap-2">
      <Icon className="size-4 text-text-muted" />
      <h2 className="text-sm font-semibold text-text-primary">{label}</h2>
    </div>
  );
}

function RemoteSettingsSkeleton() {
  return (
    <div className="space-y-3 rounded-sm border border-border bg-surface p-4" aria-hidden="true">
      <SkeletonBlock height="2rem" background="bg-surface-interactive" />
      <SkeletonBlock height="2rem" background="bg-surface-interactive" />
      <SkeletonBlock height="2rem" background="bg-surface-interactive" />
    </div>
  );
}
