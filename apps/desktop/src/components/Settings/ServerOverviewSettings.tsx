import React, { type FormEvent } from 'react';
import { AddServerForm, ServerOverviewSettingsPanel, type ServerEditDraft } from '@taurent/web-ui';
import { BridgeAdapter } from '@taurent/bridge/adapters/desktop';
import { useLocalizedErrorFormatter, useTaurentTranslation } from '@taurent/shared/i18n';
import { buildSavedServerUpdate } from '@taurent/web-core/server';
import { useAddServerScreenController } from '@taurent/web-core/screens';
import { useQBClient, useServerManager } from '../../connection';
import { openServerDeleteDialogWindow } from '../../windows/dialogs/serverDeleteDialogWindow';

// Mounted only while open, so the form state resets on every reopen.
function InlineAddServerForm({ onClose }: { onClose: () => void }) {
  const { t } = useTaurentTranslation('auth');
  const formatError = useLocalizedErrorFormatter();
  const { addServer } = useServerManager();
  const controller = useAddServerScreenController({
    addServer,
    bridgeServers: BridgeAdapter.servers,
    formatError: (error) => formatError(error, 'add-server'),
    requiredFieldsMessage: t('form.requiredFields'),
    onSuccess: async () => {
      onClose();
    },
  });

  return (
    <div className="space-y-4">
      <AddServerForm
        name={controller.name}
        onNameChange={controller.setName}
        url={controller.url}
        onUrlChange={controller.setUrl}
        username={controller.username}
        onUsernameChange={controller.setUsername}
        password={controller.password}
        onPasswordChange={controller.setPassword}
        apiKey=""
        onApiKeyChange={() => {}}
        rememberPassword={controller.rememberPassword}
        onRememberPasswordChange={controller.setRememberPassword}
        useApiKey={false}
        onUseApiKeyChange={() => {}}
        allowInvalidCerts={controller.allowInvalidCerts}
        onAllowInvalidCertsChange={controller.setAllowInvalidCerts}
        error={controller.error}
        isSubmitting={controller.isSubmitting}
        onSubmit={controller.handleSubmit}
        onCancel={onClose}
        validationErrors={controller.validationErrors}
      />
    </div>
  );
}

export const ServerOverviewSettings = React.memo(() => {
  const {
    servers,
    currentServer,
    loading,
    error,
    updateServer,
    switchServer,
  } = useServerManager();
  const { connect, serverId: activeServerId } = useQBClient();
  const { t } = useTaurentTranslation('auth');
  const formatError = useLocalizedErrorFormatter();

  const [editDraft, setEditDraft] = React.useState<ServerEditDraft | null>(null);
  const [editError, setEditError] = React.useState<string | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);
  const [switchError, setSwitchError] = React.useState<string | null>(null);

  const startEdit = (serverId: string) => {
    const server = servers.find((s) => s.id === serverId);
    // A finishing save closes the form, so do not open another one under it.
    if (!server || isSaving) return;
    setEditDraft({
      id: server.id,
      name: server.name,
      url: server.url,
      username: server.username || '',
      password: '',
      apiKey: '',
      useApiKey: false,
      allowInvalidCerts: server.allowInvalidCerts ?? false,
    });
    setEditError(null);
  };

  const saveEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setEditError(null);

    if (!editDraft) return;
    const update = buildSavedServerUpdate(editDraft);
    if (!update) {
      setEditError(t('form.requiredFields'));
      return;
    }

    setIsSaving(true);
    try {
      await updateServer(editDraft.id, update);
      // Reconnect the live Rust session when the active server was edited, so the
      // new sessionGeneration refreshes the main window instead of showing stale content.
      if (editDraft.id === activeServerId) {
        await connect(editDraft.id);
      }
      setEditDraft(null);
    } catch (err) {
      setEditError(formatError(err, 'settings-save'));
    } finally {
      setIsSaving(false);
    }
  };

  const requestRemoveServer = async (serverId: string) => {
    const server = servers.find((s) => s.id === serverId);
    try {
      await openServerDeleteDialogWindow({ serverId, serverName: server?.name ?? '' });
    } catch (err) {
      console.error('Failed to delete server:', err);
    }
  };

  // Atomic switch: loads credentials, authenticates, probes — all before
  // touching session. No follow-up connect() call needed.
  const handleSwitchServer = async (serverId: string) => {
    setSwitchError(null);
    try {
      await switchServer(serverId);
    } catch (err) {
      setSwitchError(formatError(err, 'server-switch'));
    }
  };

  return (
    <ServerOverviewSettingsPanel
      servers={servers}
      currentServer={currentServer}
      activeServerIdOverride={activeServerId}
      isLoading={loading}
      error={error}
      renderAddForm={(onClose) => <InlineAddServerForm onClose={onClose} />}
      editDraft={editDraft}
      editError={editError}
      isSaving={isSaving}
      onEditServer={startEdit}
      onEditChange={(patch) => setEditDraft((draft) => draft && { ...draft, ...patch })}
      onEditCancel={() => setEditDraft(null)}
      onEditSubmit={saveEdit}
      onRemoveServer={requestRemoveServer}
      onSwitchServer={handleSwitchServer}
      switchError={switchError}
      onDismissSwitchError={() => setSwitchError(null)}
    />
  );
});

ServerOverviewSettings.displayName = 'ServerOverviewSettings';
