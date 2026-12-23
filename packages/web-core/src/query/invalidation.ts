// Invalidation helpers — centralize the side-band rules for when
// category / tag / preferences / torrent data must be evicted.
//
// These are plain functions that take a QueryClient and scope,
// then call invalidateQueries with the correct key pattern.
// App-local mutations call these instead of re-defining the key inline.

import type { QueryClient } from '@tanstack/react-query';
import type { QueryScope } from './scope';
import {
  buildCategoriesKey,
  buildTagsKey,
  preferencesKey,
  torrentPropertiesKey,
  torrentTrackersKey,
  torrentFilesKey,
  torrentWebseedsKey,
  torrentPeersKey,
  buildRSSItemsKey,
  buildRSSRulesKey,
  buildSearchPluginsKey,
  buildSpeedLimitsKey,
} from './keys';

/**
 * Invalidate all category queries for the given scope.
 * Call after create/edit/remove category.
 */
export function invalidateCategories(queryClient: QueryClient, scope: QueryScope): void {
  queryClient.invalidateQueries({ queryKey: buildCategoriesKey(scope.serverId, scope.sessionGeneration) });
}

/**
 * Invalidate all tag queries for the given scope.
 * Call after create/delete tag.
 */
export function invalidateTags(queryClient: QueryClient, scope: QueryScope): void {
  queryClient.invalidateQueries({ queryKey: buildTagsKey(scope.serverId, scope.sessionGeneration) });
}

/**
 * Invalidate all preferences queries for the given scope.
 * Call after setPreferences or a global speed-limit write.
 */
export function invalidatePreferences(queryClient: QueryClient, scope: QueryScope): void {
  queryClient.invalidateQueries({ queryKey: preferencesKey(scope) });
}

/**
 * Invalidate the global speed limits query for the given scope.
 */
export function invalidateSpeedLimits(queryClient: QueryClient, scope: QueryScope): void {
  queryClient.invalidateQueries({ queryKey: buildSpeedLimitsKey(scope.serverId, scope.sessionGeneration) });
}

/**
 * Invalidate torrent properties for a specific hash.
 * Call after setName, setLocation, or other property-affecting mutations.
 */
export function invalidateTorrentProperties(queryClient: QueryClient, scope: QueryScope, hash: string): void {
  queryClient.invalidateQueries({ queryKey: torrentPropertiesKey(scope, hash) });
}

/**
 * Invalidate torrent trackers for a specific hash.
 * Call after reannounce.
 */
export function invalidateTorrentTrackers(queryClient: QueryClient, scope: QueryScope, hash: string): void {
  queryClient.invalidateQueries({ queryKey: torrentTrackersKey(scope, hash) });
}

/**
 * Invalidate torrent files for a specific hash.
 * Call after setFilePriority.
 */
export function invalidateTorrentFiles(queryClient: QueryClient, scope: QueryScope, hash: string): void {
  queryClient.invalidateQueries({ queryKey: torrentFilesKey(scope, hash) });
}

/**
 * Invalidate torrent web seeds for a specific hash.
 * Call after add/edit/remove web seed operations.
 */
export function invalidateTorrentWebseeds(queryClient: QueryClient, scope: QueryScope, hash: string): void {
  queryClient.invalidateQueries({ queryKey: torrentWebseedsKey(scope, hash) });
}

/**
 * Invalidate torrent peers for a specific hash.
 * Call after banPeers or any peer-affecting mutation.
 */
export function invalidateTorrentPeers(queryClient: QueryClient, scope: QueryScope, hash: string): void {
  queryClient.invalidateQueries({ queryKey: torrentPeersKey(scope, hash) });
}

/**
 * Invalidate all search plugin queries for the given scope.
 * Call after installSearchPlugin, uninstallSearchPlugin, enableSearchPlugin, updateSearchPlugins.
 */
export function invalidateSearchPlugins(queryClient: QueryClient, scope: QueryScope): void {
  queryClient.invalidateQueries({ queryKey: buildSearchPluginsKey(scope.serverId, scope.sessionGeneration) });
}

/**
 * Invalidate both RSS items and rules queries for the given scope.
 * Call after any RSS mutation: add/edit/remove feed, create/edit/rename/remove rule.
 */
export function invalidateRss(queryClient: QueryClient, scope: QueryScope): void {
  queryClient.invalidateQueries({ queryKey: buildRSSItemsKey(scope.serverId, scope.sessionGeneration) });
  queryClient.invalidateQueries({ queryKey: buildRSSRulesKey(scope.serverId, scope.sessionGeneration) });
}
