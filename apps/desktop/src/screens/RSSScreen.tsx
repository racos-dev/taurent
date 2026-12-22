/**
 * Desktop RSS Screen.
 *
 * Wires the shared RSSScreenBody to desktop-specific data sources
 * (useRssScreenModel from web-core + useQBClient for capability).
 */

import { useState } from 'react';
import { useTaurentTranslation } from '@taurent/shared/i18n';
import { getErrorMessage } from '@taurent/shared/utils/error';
import { openConfirmDialogWindow } from '../windows/dialogs/confirmDialogWindow';
import { useQBClient } from '../connection';
import { useRssScreenModel, createRssAdapterFns } from '@taurent/web-core';
import { BridgeAdapter } from '@taurent/bridge/adapters/desktop';
import { Button, RSSScreenBody } from '@taurent/web-ui';

function RuleFileActions({ serverId, sessionGeneration }: { serverId: string; sessionGeneration: number }) {
  const { t } = useTaurentTranslation('rss');
  const [status, setStatus] = useState<
    'busy' | 'exported' | 'writeFailed' | 'exportFailed' | 'importFailed' | 'sessionChanged' | null
  >(null);
  const busy = status === 'busy';

  async function transfer(action: 'import' | 'export') {
    setStatus('busy');
    try {
      if (action === 'export') {
        const result = await BridgeAdapter.qBClient.transferRssRules(action, serverId, sessionGeneration);
        setStatus(result ? 'exported' : null);
      } else {
        const snapshot = await BridgeAdapter.getSessionSnapshot();
        if (snapshot.server_id !== serverId || snapshot.session_generation !== sessionGeneration) {
          setStatus('sessionChanged');
          return;
        }
        await openConfirmDialogWindow({
          type: 'rss-import',
          name: snapshot.server_name || serverId,
          serverId,
          sessionGeneration: String(sessionGeneration),
        });
        setStatus(null);
      }
    } catch (err) {
      const code = getErrorMessage(err);
      if (code === 'stale_session_generation') setStatus('sessionChanged');
      else if (code === 'rss_file_write') setStatus('writeFailed');
      else setStatus(action === 'export' ? 'exportFailed' : 'importFailed');
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" disabled={busy} onClick={() => void transfer('import')}>{t('importRules')}</Button>
      <Button variant="secondary" disabled={busy} onClick={() => void transfer('export')}>{t('exportRules')}</Button>
      {status === 'exported' ? (
        <span role="status" className="text-xs text-text-secondary">{t(status)}</span>
      ) : status && !busy && (
        <span role="alert" className="text-xs text-error">{t(status)}</span>
      )}
    </div>
  );
}

export function RSSScreen() {
  const { serverId, sessionGeneration, isConnected, capabilities } = useQBClient();

  const { getRssItems, getRssRules, mutations } = createRssAdapterFns(BridgeAdapter.qBClient);

  const model = useRssScreenModel({
    scope: { serverId, sessionGeneration, isConnected },
    capabilities,
    getRssItems,
    getRssRules,
    mutations,
  });

  return (
    <div className="flex h-full flex-col bg-background">
      <RSSScreenBody
        key={model.sessionGeneration}
        variant="desktop"
        {...model}
        ruleActions={serverId && capabilities.supportsRssRuleImportExport && (
          <RuleFileActions serverId={serverId} sessionGeneration={sessionGeneration} />
        )}
      />
    </div>
  );
}
