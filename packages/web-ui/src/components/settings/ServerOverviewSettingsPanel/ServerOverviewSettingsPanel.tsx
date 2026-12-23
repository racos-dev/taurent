import React, { useState, type FormEvent } from 'react';
import { cn, Icon } from '@taurent/shared';
import type { CredentialStatus } from '@taurent/shared/types/server';
import { AllowInvalidCertsToggle } from '../../server-setup/AllowInvalidCertsToggle';
import { Button } from '../../primitives/Button';
import { Input } from '../../primitives/Input';
import { ToggleSwitch } from '../../primitives/ToggleSwitch';
import { CredentialHealthIndicator } from '../../CredentialHealthIndicator';
import { SettingsCard } from '../SettingsCard';
import { StatusPanel } from '../../shared/StatusPanel';
import { useTaurentTranslation } from '@taurent/shared/i18n';

// Subset of Server from @taurent/shared/types/server — omits isAuthenticated
// so desktop's useServerManager result (which spreads anonymous server objects)
// can be passed directly without casting.
export interface ServerOverviewSettingsPanelServer {
  id: string;
  name: string;
  url: string;
  username?: string;
  allowInvalidCerts?: boolean;
  credentialStatus?: CredentialStatus;
}

export interface ServerEditDraft {
  id: string;
  name: string;
  url: string;
  username: string;
  password: string;
  apiKey: string;
  useApiKey: boolean;
  allowInvalidCerts: boolean;
}

export interface ServerOverviewSettingsPanelProps {
  servers: ServerOverviewSettingsPanelServer[];
  currentServer: ServerOverviewSettingsPanelServer | null;
  /** When provided, overrides currentServer?.id for the "active" indicator.
   *  This ensures the active badge reflects the real-time session state even
   *  when the ServerManager's currentServer reference is stale. */
  activeServerIdOverride?: string | null;
  isLoading: boolean;
  error: string | null;
  /** Renders the add-server form; it is unmounted when `onClose` is called. */
  renderAddForm: (onClose: () => void) => React.ReactNode;
  /** The saved server being edited, or null when no edit form is open. */
  editDraft: ServerEditDraft | null;
  editError: string | null;
  isSaving: boolean;
  onEditServer: (serverId: string) => void;
  onEditChange: (patch: Partial<ServerEditDraft>) => void;
  onEditCancel: () => void;
  onEditSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onRemoveServer: (serverId: string) => void;
  onSwitchServer: (serverId: string) => void;
  switchError: string | null;
  onDismissSwitchError: () => void;
}

export const ServerOverviewSettingsPanel = React.memo<ServerOverviewSettingsPanelProps>(({
  servers,
  currentServer,
  activeServerIdOverride,
  isLoading,
  error,
  renderAddForm,
  editDraft,
  editError,
  isSaving,
  onEditServer,
  onEditChange,
  onEditCancel,
  onEditSubmit,
  onRemoveServer,
  onSwitchServer,
  switchError,
  onDismissSwitchError,
}) => {
  const { t } = useTaurentTranslation('auth');
  const { t: commonT } = useTaurentTranslation('common');
  const [showAddForm, setShowAddForm] = useState(false);

  return (
    <div className="max-w-4xl space-y-3">
      <SettingsCard
        title={t('server.savedListTitle')}
        description={t('server.savedListDescription')}
      >
        <div className="flex flex-col gap-4 mt-2">
          {!showAddForm && (
            <div>
              <Button onClick={() => setShowAddForm(true)} size="sm" variant="secondary">
                <Icon name="plus" iconSize="md" className="mr-2" />
                {t('server.addNew')}
              </Button>
            </div>
          )}

          {showAddForm && (
            <div className="rounded-sm border border-border bg-surface p-4">
              <h4 className="text-sm font-semibold text-text-primary mb-4">{t('server.addNew')}</h4>
              {renderAddForm(() => setShowAddForm(false))}
            </div>
          )}

          {error && !(editDraft && editError) && (
            <StatusPanel title={t('server.unableToRead')} description={error} tone="error" />
          )}

          {isLoading ? (
            <StatusPanel
              title={t('server.loadingSaved')}
              description={t('server.readingSaved')}
            />
          ) : servers.length === 0 && !showAddForm && !error ? (
            <StatusPanel title={t('server.noneSaved')} description={t('server.addToStart')} />
          ) : (
            <>
              {switchError && (
                <div className="rounded-md border border-error bg-error-20 p-3 text-sm text-error flex items-center gap-2">
                  <Icon name="alert" iconSize="md" className="shrink-0" />
                  <span>{switchError}</span>
                  <button
                    onClick={onDismissSwitchError}
                    className="ml-auto shrink-0 rounded-md p-1 hover:bg-error/20 transition-colors"
                    aria-label={t('actions.dismissError')}
                  >
                    <Icon name="x" iconSize="xs" />
                  </button>
                </div>
              )}
              <div className="flex flex-col gap-3">
              {servers.map((server) => {
                const isCurrent = activeServerIdOverride != null
                  ? server.id === activeServerIdOverride
                  : currentServer?.id === server.id;

                return (
                  <div
                    key={server.id}
                    className={cn(
                      'group relative flex flex-col rounded-sm border transition-all duration-200 overflow-hidden',
                      isCurrent
                        ? 'border-primary bg-primary/5'
                        : 'border-border bg-surface hover:border-border-focus'
                    )}
                  >
                    {isCurrent && (
                      <div className="absolute left-0 top-0 bottom-0 w-1 bg-primary" />
                    )}

                    <div className="p-3">
                      {editDraft?.id === server.id ? (
                        <form onSubmit={onEditSubmit} className="space-y-4">
                          <h4 className="text-sm font-semibold text-text-primary flex items-center gap-2">
                            <Icon name="settings" iconSize="md" /> {t('server.edit')}
                          </h4>

                          {editError && (
                            <div className="rounded-md border border-error bg-error-20 p-3 text-sm text-error">
                              {editError}
                            </div>
                          )}

                          <div className="grid gap-4 md:grid-cols-2">
                            <div className="space-y-1">
                              <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider">
                                {t('server.name')} <span className="text-error">*</span>
                              </label>
                              <Input
                                type="text"
                                value={editDraft.name}
                                onChange={(name) => onEditChange({ name })}
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider">
                                {t('server.url')} <span className="text-error">*</span>
                              </label>
                              <Input
                                type="text"
                                value={editDraft.url}
                                onChange={(url) => onEditChange({ url })}
                              />
                            </div>

                            {!editDraft.useApiKey && (
                              <div className="space-y-1">
                                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider">
                                  {t('server.username')} <span className="text-error">*</span>
                                </label>
                                <Input
                                  type="text"
                                  value={editDraft.username}
                                  onChange={(username) => onEditChange({ username })}
                                />
                              </div>
                            )}

                            <div className="space-y-1">
                              <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider">
                                {editDraft.useApiKey ? t('form.apiKey') : t('form.password')}
                              </label>
                              <Input
                                type={editDraft.useApiKey ? 'text' : 'password'}
                                value={editDraft.useApiKey ? editDraft.apiKey : editDraft.password}
                                onChange={(value) => onEditChange(editDraft.useApiKey ? { apiKey: value } : { password: value })}
                                placeholder={editDraft.useApiKey ? t('form.enterApiKey') : t('form.enterPasswordUpdate')}
                              />
                            </div>
                          </div>

                          <label className="flex items-center justify-between gap-3 rounded-sm border border-border bg-background p-3 cursor-pointer select-none transition-colors hover:border-border-focus">
                            <div className="flex flex-col gap-1">
                              <span className="text-sm font-medium text-text-primary">{t('form.useApiKey')}</span>
                              <span className="text-xs text-text-secondary">
                                {t('form.useApiKeyDescription')}
                              </span>
                            </div>
                            <ToggleSwitch checked={editDraft.useApiKey} onChange={(useApiKey) => onEditChange({ useApiKey })} />
                          </label>

                          <AllowInvalidCertsToggle
                            checked={editDraft.allowInvalidCerts}
                            onChange={(allowInvalidCerts) => onEditChange({ allowInvalidCerts })}
                            className="bg-background"
                          />

                          <div className="flex gap-3 pt-2">
                            <Button
                              type="button"
                              variant="outline"
                              onClick={onEditCancel}
                              disabled={isSaving}
                            >
                              {commonT('actions.cancel')}
                            </Button>
                            <Button type="submit" loading={isSaving}>
                              {t('form.saveChanges')}
                            </Button>
                          </div>
                        </form>
                      ) : (
                        <div className="flex flex-col gap-3">
                          <div className="flex flex-wrap items-center justify-between gap-4">

                            <div className="flex items-center gap-4 flex-1 min-w-0">
                              <div className={cn(
                                "flex h-10 w-10 shrink-0 items-center justify-center rounded-md transition-colors",
                                isCurrent ? "bg-primary/20 text-primary" : "bg-surface-elevated text-text-secondary group-hover:text-primary group-hover:bg-primary/10"
                              )}>
                                <Icon name="server" iconSize="lg" />
                              </div>

                              <div className="flex flex-col min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="truncate text-sm font-semibold text-text-primary" title={server.name}>
                                    {server.name}
                                  </span>
                                  {isCurrent && (
                                    <span className="text-xs uppercase tracking-wider font-bold text-primary bg-primary/10 px-2 py-1 rounded-sm">
                                      {t('server.active')}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 mt-1 text-xs text-text-secondary font-mono truncate" title={`${server.url} ${server.username ? `• ${server.username}` : ''}`}>
                                  <span>{server.url}</span>
                                  {server.username ? (
                                    <>
                                      <span className="text-text-muted">•</span>
                                      <span className="text-text-muted font-sans">{server.username}</span>
                                    </>
                                  ) : null}
                                </div>
                                {server.credentialStatus ? (
                                  <CredentialHealthIndicator
                                    credentialStatus={server.credentialStatus}
                                    className="mt-1"
                                  />
                                ) : null}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {!isCurrent && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => onSwitchServer(server.id)}
                                  className="mr-2"
                                >
                                  {t('form.connect')}
                                </Button>
                              )}

                              <div className="flex items-center gap-1 border-l border-border pl-2">
                                <button
                                  onClick={() => onEditServer(server.id)}
                                  className="flex h-8 w-8 items-center justify-center rounded-md text-text-muted hover:bg-surface-interactive hover:text-text-primary transition-colors"
                                  title={t('server.editAction')}
                                >
                                  <Icon name="settings" iconSize="md" />
                                </button>
                                <button
                                  onClick={() => onRemoveServer(server.id)}
                                  className="flex h-8 w-8 items-center justify-center rounded-md text-text-muted hover:bg-error-20 hover:text-error transition-colors"
                                  title={t('server.deleteAction')}
                                >
                                  <Icon name="trash" iconSize="md" />
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            </>
          )}
        </div>
      </SettingsCard>
    </div>
  );
});

ServerOverviewSettingsPanel.displayName = 'ServerOverviewSettingsPanel';
