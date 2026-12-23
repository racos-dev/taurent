// Canonical query key factories — ensures consistent keys across desktop and mobile.
// All keys are scoped by serverId + sessionGeneration to coallesce invalidation
// when the session changes (server switch, reconnect, etc.).
//
// Key shape: [resource, serverId, sessionGeneration, ...detail]
//
// Consumer hooks receive a QueryScope and call the factory to build their key array.

import type { QueryScope } from './scope';

/** Base resource names */
export const RESOURCE = {
  CATEGORIES: 'categories',
  TAGS: 'tags',
  PREFERENCES: 'preferences',
  TORRENTS: 'torrents',
  TORRENT_DETAIL: 'torrent-detail',
  TORRENT_PROPERTIES: 'torrent-properties',
  TORRENT_TRACKERS: 'torrent-trackers',
  TORRENT_FILES: 'torrent-files',
  TORRENT_PEERS: 'torrent-peers',
  TORRENT_WEBSEEDS: 'torrent-webseeds',
  TRANSFER: 'transfer',
  RSS: 'rss',
  SEARCH_PLUGINS: 'search-plugins',
  FREE_SPACE: 'free-space',
} as const;

// ---------------------------------------------------------------------------
// Scope-based key factories
// ---------------------------------------------------------------------------

/**
 * Categories list key.
 * Detail overload for a single category name when needed.
 */
export function categoriesKey(scope: QueryScope, categoryName?: string): (string | null | number)[] {
  return categoryName !== undefined
    ? [RESOURCE.CATEGORIES, scope.serverId, scope.sessionGeneration, categoryName]
    : [RESOURCE.CATEGORIES, scope.serverId, scope.sessionGeneration];
}

/** Tags list key */
export function tagsKey(scope: QueryScope): (string | null | number)[] {
  return [RESOURCE.TAGS, scope.serverId, scope.sessionGeneration];
}

/** App-level preferences key */
export function preferencesKey(scope: QueryScope): (string | null | number)[] {
  return [RESOURCE.PREFERENCES, scope.serverId, scope.sessionGeneration];
}

/** Free space at a server path */
export function freeSpaceKey(scope: QueryScope, path: string | null): (string | null | number)[] {
  return [RESOURCE.FREE_SPACE, scope.serverId, scope.sessionGeneration, path];
}

/** Torrent properties key for a specific hash */
export function torrentPropertiesKey(scope: QueryScope, hash: string): (string | null | number)[] {
  return [RESOURCE.TORRENT_PROPERTIES, scope.serverId, scope.sessionGeneration, hash];
}

/** Torrent trackers key for a specific hash */
export function torrentTrackersKey(scope: QueryScope, hash: string): (string | null | number)[] {
  return [RESOURCE.TORRENT_TRACKERS, scope.serverId, scope.sessionGeneration, hash];
}

/** Torrent files key for a specific hash */
export function torrentFilesKey(scope: QueryScope, hash: string): (string | null | number)[] {
  return [RESOURCE.TORRENT_FILES, scope.serverId, scope.sessionGeneration, hash];
}

/** Torrent peers key for a specific hash */
export function torrentPeersKey(scope: QueryScope, hash: string): (string | null | number)[] {
  return [RESOURCE.TORRENT_PEERS, scope.serverId, scope.sessionGeneration, hash];
}

/** Torrent web seeds key for a specific hash */
export function torrentWebseedsKey(scope: QueryScope, hash: string): (string | null | number)[] {
  return [RESOURCE.TORRENT_WEBSEEDS, scope.serverId, scope.sessionGeneration, hash];
}

/**
 * Convenience: build the full categories queryKey matching what useCategories
 * produces — useful in useMutation onSuccess handlers.
 */
export function buildCategoriesKey(serverId: string | null, sessionGeneration: number): (string | null | number)[] {
  return [RESOURCE.CATEGORIES, serverId, sessionGeneration];
}

/**
 * Convenience: build the full tags queryKey matching what useTags produces.
 */
export function buildTagsKey(serverId: string | null, sessionGeneration: number): (string | null | number)[] {
  return [RESOURCE.TAGS, serverId, sessionGeneration];
}

/**
 * Convenience: build the full search plugins queryKey.
 */
export function buildSearchPluginsKey(serverId: string | null, sessionGeneration: number): (string | null | number)[] {
  return [RESOURCE.SEARCH_PLUGINS, serverId, sessionGeneration];
}

/**
 * Convenience: build the full global speed limits queryKey.
 */
export function buildSpeedLimitsKey(serverId: string | null, sessionGeneration: number): (string | null | number)[] {
  return [RESOURCE.TRANSFER, serverId, sessionGeneration, 'speed-limits'];
}

/**
 * Convenience: build the full RSS items queryKey.
 */
export function buildRSSItemsKey(serverId: string | null, sessionGeneration: number): (string | null | number)[] {
  return [RESOURCE.RSS, serverId, sessionGeneration, 'items'];
}

/**
 * Convenience: build the full RSS rules queryKey.
 */
export function buildRSSRulesKey(serverId: string | null, sessionGeneration: number): (string | null | number)[] {
  return [RESOURCE.RSS, serverId, sessionGeneration, 'rules'];
}
