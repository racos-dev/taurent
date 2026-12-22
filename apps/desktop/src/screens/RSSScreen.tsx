/**
 * Desktop RSS Screen.
 *
 * Wires the shared RSSScreenBody to desktop-specific data sources
 * (useRssScreenModel from web-core + useQBClient for capability).
 */

import { useQBClient } from '../connection';
import { useRssScreenModel, createRssAdapterFns } from '@taurent/web-core';
import { BridgeAdapter } from '@taurent/bridge/adapters/desktop'
import { RSSScreenBody } from '@taurent/web-ui';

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
      <RSSScreenBody key={model.sessionGeneration} variant="desktop" {...model} />
    </div>
  );
}
