import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Pause,
  Play,
  Plus,
  Rocket,
  Settings,
  Trash2,
  PanelLeft,
  PanelTop,
} from '@taurent/shared';
import { useNavigate, useLocation } from 'react-router-dom';
import { useDesktopCommands } from '../../hooks/shell/useDesktopCommands';
import { useTransferCommandList } from '../../hooks/torrents/useTransferCommandList';
import { cn, ICON_SIZES } from '@taurent/shared';
import { useTorrentStore } from '@taurent/shared/stores';
import { useShellStore } from '@/stores';
import { ToolbarButton } from './ToolbarButton';
import { usePreferences } from '../../hooks';

import { Search } from '@taurent/shared';
import { Input } from '@taurent/web-ui';
import { useTaurentTranslation } from '@taurent/shared/i18n';

export function MainToolbar() {
  const { t } = useTaurentTranslation('desktop');
  const { addTorrent, openSettings } = useDesktopCommands();
  const { commands } = useTransferCommandList();
  const navigate = useNavigate();
  const location = useLocation();

  const [activeTooltip, setActiveTooltip] = useState<string | null>(null);
  const tabDown = useRef(false);
  const tooltipProps = { activeTooltip, setActiveTooltip, tabDown };

  useEffect(() => {
    const trackTab = (event: KeyboardEvent) => {
      if (event.code === 'Tab') tabDown.current = event.type === 'keydown' && !event.altKey;
    };
    const dismiss = () => {
      tabDown.current = false;
      setActiveTooltip(null);
    };
    const handleVisibilityChange = () => {
      if (document.hidden) dismiss();
    };
    window.addEventListener('keydown', trackTab);
    window.addEventListener('keyup', trackTab);
    window.addEventListener('blur', dismiss);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('keydown', trackTab);
      window.removeEventListener('keyup', trackTab);
      window.removeEventListener('blur', dismiss);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const searchQuery = useTorrentStore((state) => state.filters.search);
  const setSearchFilter = useTorrentStore((state) => state.setSearchFilter);

  const sidebarVisible = useShellStore((state) => state.sidebarVisible);
  const toggleSidebar = useShellStore((state) => state.toggleSidebar);

  const inWindowMenuBarVisible = useShellStore((state) => state.inWindowMenuBarVisible);
  const toggleInWindowMenuBarVisible = useShellStore((state) => state.toggleInWindowMenuBarVisible);

  const isMacPlatform = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);

  const { preferences } = usePreferences();
  const queueingEnabled = preferences?.queueing_enabled ?? true;

  const separatorClassName = cn('mx-1 h-5 w-px bg-border');

  const pauseCmd = commands.find((c) => c.id === 'pause');
  const resumeCmd = commands.find((c) => c.id === 'resume');
  const deleteCmd = commands.find((c) => c.id === 'delete');
  const forceStartCmd = commands.find((c) => c.id === 'force-start');
  const queueUpCmd = commands.find((c) => c.id === 'queue-up');
  const queueDownCmd = commands.find((c) => c.id === 'queue-down');
  const moveTopCmd = commands.find((c) => c.id === 'move-top');
  const moveBottomCmd = commands.find((c) => c.id === 'move-bottom');

  const currentPath = location.pathname;
  const navItems = [
    { label: t('toolbar.transfers'), path: '/' },
    { label: t('toolbar.search'), path: '/search' },
    { label: t('toolbar.rss'), path: '/rss' },
  ];

  return (
    <div
      role="toolbar"
      aria-label={t('toolbar.main')}
      data-testid="main-toolbar"
      className="flex h-9 items-center gap-1 border-b border-border bg-surface px-1"
    >
      {/* Left section - Torrent actions */}
      <div className="flex items-center">
        <ToolbarButton
          {...tooltipProps}
          icon={Plus}
          tooltip={t('toolbar.addTorrent')}
          dataTestId="toolbar-add"
          onClick={addTorrent}
        />

        <div aria-hidden="true" className={separatorClassName} />

        <ToolbarButton
          {...tooltipProps}
          icon={Trash2}
          tooltip={t('toolbar.removeSelected')}
          shortcut={deleteCmd?.shortcut}
          dataTestId="toolbar-remove"
          disabled={!deleteCmd?.enabled}
          onClick={deleteCmd?.onClick}
        />
        <ToolbarButton
          {...tooltipProps}
          icon={Play}
          tooltip={t('toolbar.resumeSelected')}
          shortcut={resumeCmd?.shortcut}
          dataTestId="toolbar-resume"
          disabled={!resumeCmd?.enabled}
          onClick={resumeCmd?.onClick}
        />
        <ToolbarButton
          {...tooltipProps}
          icon={Pause}
          tooltip={t('toolbar.pauseSelected')}
          shortcut={pauseCmd?.shortcut}
          dataTestId="toolbar-pause"
          disabled={!pauseCmd?.enabled}
          onClick={pauseCmd?.onClick}
        />
        <ToolbarButton
          {...tooltipProps}
          icon={Rocket}
          tooltip={t('toolbar.forceStartSelected')}
          dataTestId="toolbar-force-start"
          disabled={!forceStartCmd?.enabled}
          onClick={forceStartCmd?.onClick}
        />

        {queueingEnabled && (
          <>
            <ToolbarButton
              {...tooltipProps}
              icon={ArrowUp}
              tooltip={t('toolbar.queueUp')}
              dataTestId="toolbar-queue-up"
              disabled={!queueUpCmd?.enabled}
              onClick={queueUpCmd?.onClick}
            />
            <ToolbarButton
              {...tooltipProps}
              icon={ArrowDown}
              tooltip={t('toolbar.queueDown')}
              dataTestId="toolbar-queue-down"
              disabled={!queueDownCmd?.enabled}
              onClick={queueDownCmd?.onClick}
            />
            <ToolbarButton
              {...tooltipProps}
              icon={ArrowUpToLine}
              tooltip={t('toolbar.moveTop')}
              shortcut={moveTopCmd?.shortcut}
              dataTestId="toolbar-move-top"
              disabled={!moveTopCmd?.enabled}
              onClick={moveTopCmd?.onClick}
            />
            <ToolbarButton
              {...tooltipProps}
              icon={ArrowDownToLine}
              tooltip={t('toolbar.moveBottom')}
              shortcut={moveBottomCmd?.shortcut}
              dataTestId="toolbar-move-bottom"
              disabled={!moveBottomCmd?.enabled}
              onClick={moveBottomCmd?.onClick}
            />
          </>
        )}

        <div aria-hidden="true" className={separatorClassName} />

        <ToolbarButton
          {...tooltipProps}
          icon={PanelLeft}
          tooltip={t(sidebarVisible ? 'toolbar.hideSidebar' : 'toolbar.showSidebar')}
          ariaLabel={t('toolbar.toggleSidebar')}
          dataTestId="toolbar-toggle-sidebar"
          onClick={toggleSidebar}
        />

        <ToolbarButton
          {...tooltipProps}
          icon={Settings}
          tooltip={t('toolbar.settings')}
          dataTestId="toolbar-settings"
          onClick={openSettings}
        />

        {isMacPlatform && (
          <ToolbarButton
            {...tooltipProps}
            icon={PanelTop}
            tooltip={t(inWindowMenuBarVisible ? 'toolbar.hideMenuBar' : 'toolbar.showMenuBar')}
            dataTestId="toolbar-toggle-menubar"
            onClick={toggleInWindowMenuBarVisible}
          />
        )}
      </div>

      {/* Spacer */}
      <div className="flex-1" />

      {/* Center - Search */}
      <Input
        id="toolbar-search-input"
        type="text"
        size="sm"
        clearable
        icon={<Search size={ICON_SIZES.sm} />}
        className="w-40"
        placeholder={t('toolbar.filterPlaceholder')}
        value={searchQuery}
        onChange={(value) => setSearchFilter(value)}
      />

      <div aria-hidden="true" className={separatorClassName} />

      {/* Right section - View navigation */}
      <div className="flex items-center gap-px">
        {navItems.map((item) => {
          const isActive = item.path === '/' ? currentPath === '/' : currentPath.startsWith(item.path);
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => { void navigate(item.path); }}
              className={cn(
                'h-7 rounded-sm px-3 text-xs font-medium transition-colors',
                isActive
                  ? 'bg-primary text-text-on-primary'
                  : 'text-text-secondary hover:bg-surface-interactive hover:text-text-primary'
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
