// Mock session and saved-server behavior shared by the desktop and mobile automation
// bridges. Each bridge creates its own session instance and keeps its own scenarios.

import type { SessionChangedEvent } from '../events';
import {
  makeServerCapabilities,
  type AddServerInput,
  type RssRule,
  type SavedServerSummary,
  type SessionSnapshot,
  type SessionStatus,
  type UpdateServerInput,
} from '../types';
import type { TorrentProperties } from '@taurent/shared/types/qbittorrent';
import { emitResourceInvalidated, emitSessionChanged } from './mockTauriTransport';

export const DEFAULT_SERVER: SavedServerSummary = {
  id: 'mock-server-id',
  name: 'Mock Server',
  url: 'http://localhost:8080',
  username: 'admin',
  credential_status: 'stored',
};

export const CREDENTIAL_MISSING_SERVER: SavedServerSummary = {
  ...DEFAULT_SERVER,
  id: 'mock-server-credential-missing',
  name: 'Credential Missing Server',
  credential_status: 'missing',
  credential_warning: 'Saved password missing. Enter it again to reconnect.',
};

export const CREDENTIAL_UNAVAILABLE_SERVER: SavedServerSummary = {
  ...DEFAULT_SERVER,
  id: 'mock-server-credential-unavailable',
  name: 'Credential Unavailable Server',
  credential_status: 'unavailable',
  credential_warning: 'Stored password unavailable on this device. Enter it again to reconnect.',
};

export function cloneServer(server: SavedServerSummary): SavedServerSummary {
  return { ...server };
}

export function cloneServers(servers: SavedServerSummary[]): SavedServerSummary[] {
  return servers.map(cloneServer);
}

export function buildMockSnapshot(
  status: SessionStatus,
  server: SavedServerSummary | null,
  lastError: string | null = null,
): SessionSnapshot {
  const params = new URLSearchParams(globalThis.location?.search);
  return {
    session_generation: 1,
    server_id: server?.id ?? null,
    server_name: server?.name ?? null,
    server_url: server?.url ?? null,
    // Mock renders a connected qBittorrent and reports 5.x — supports all
    // capabilities by default. Tests that need to gate a specific feature
    // can override the snapshot via `setAppState` or direct mutation.
    api_version: status === 'connected' ? '5.1.0' : null,
    app_version: status === 'connected' ? 'v5.0.0' : null,
    capabilities: makeServerCapabilities({
      supports_api_key_auth: true,
      supports_basic_auth: true,
      supports_categories_manage: true,
      supports_file_download: !params.has('mockLegacyFileDownload'),
      supports_file_renaming: true,
      supports_inactive_seeding_time_limit: !params.has('mockLegacyShareLimits'),
      supports_folder_renaming: true,
      supports_free_space_at_path: !params.has('mockLegacyFreeSpace'),
      supports_session_pause: !params.has('mockLegacySessionPause'),
      supports_latency_statistics: !params.has('mockLegacyStatistics'),
      supports_metadata_api: true,
      supports_pause_resume: true,
      supports_peer_contribution: !params.has('mockLegacyPeerContribution'),
      supports_piece_availability: true,
      supports_process_info: true,
      supports_rss: true,
      supports_rss_clone: true,
      supports_rss_matching: true,
      supports_rss_refresh: true,
      supports_rss_rule_import_export: !params.has('mockLegacyRssRules'),
      supports_rss_rules: true,
      supports_share_limit_action: !params.has('mockLegacyShareLimits'),
      supports_share_limits_mode: !params.has('mockLegacyShareLimits'),
      supports_search: true,
      supports_speed_limits_api: !params.has('mockLegacySpeedLimits'),
      supports_tags: true,
      supports_torrent_comments: !params.has('mockLegacyTorrentComments'),
      supports_tracker_editing: true,
      supports_webseed_management: true,
    }),
    status,
    last_error: lastError,
  };
}

export function getSavedCredentialError(server: SavedServerSummary | null | undefined): string | null {
  if (!server) return null;
  if (server.credential_status === 'missing') {
    return server.credential_warning ?? 'Saved password missing';
  }
  if (server.credential_status === 'unavailable') {
    return server.credential_warning ?? 'Stored password unavailable on this device';
  }
  return null;
}

export function newMockServer(count: number, input: AddServerInput): SavedServerSummary {
  return {
    id: `mock-server-${count + 1}`,
    name: input.name,
    url: savedMockServerUrl(input.url),
    username: input.username,
    allow_invalid_certs: input.allow_invalid_certs ?? false,
    credential_status: input.remember_password === false ? 'session_only' : 'stored',
  };
}

// Returns the merged server and whether a credential error was cleared by the supplied password.
export function mergeMockServerUpdate(
  existing: SavedServerSummary,
  input: UpdateServerInput,
): { updated: SavedServerSummary; clearedCredentialError: boolean } {
  const passwordProvided = input.password !== undefined;
  return {
    clearedCredentialError: passwordProvided && getSavedCredentialError(existing) !== null,
    updated: {
      ...existing,
      name: input.name ?? existing.name,
      url: input.url === undefined ? existing.url : savedMockServerUrl(input.url),
      username: input.username ?? existing.username,
      allow_invalid_certs: input.allow_invalid_certs ?? existing.allow_invalid_certs,
      ...(passwordProvided
        ? {
            credential_status: input.remember_password !== false ? 'stored' : 'session_only',
            credential_warning: undefined,
          }
        : {}),
    },
  };
}

function trimTrailingSlashes(url: string): string {
  let end = url.length;
  while (url[end - 1] === '/') end--;
  return url.slice(0, end);
}

export function normalizeMockServerUrl(input: { url: string; defaultScheme?: string }): { normalized: string } {
  const scheme = input.url.includes('://') ? '' : input.defaultScheme ?? 'https://';
  const url = trimTrailingSlashes(input.url.trim()).replace(/\/api\/v2$/, '');
  return { normalized: scheme + trimTrailingSlashes(url) };
}

function savedMockServerUrl(url: string): string {
  const { normalized } = normalizeMockServerUrl({ url, defaultScheme: '' });
  if (!normalized) throw new Error('Server URL is required');
  return normalized;
}

export interface RecordedCall {
  name: string;
  args: unknown[];
}

export interface MutationFailureConfig {
  operation: string;
  error: string;
}

export interface MockSessionInit {
  servers: SavedServerSummary[];
  activeServerId: string | null;
  snapshot: SessionSnapshot;
  connectBehavior: 'success' | 'failure';
  connectError: string;
  connectDelayMs: number;
  healthCheckResult: boolean;
}

const GEN = 1;

// One instance per renderer bridge: owns server/session state, recorded calls and failure
// injection. The bridge keeps its own scenarios, resets and non-session events.
export function createMockSession() {
  const state = {
    servers: [] as SavedServerSummary[],
    activeServerId: null as string | null,
    snapshot: buildMockSnapshot('connected', DEFAULT_SERVER),
    connectBehavior: 'success' as 'success' | 'failure',
    connectError: 'Unable to connect',
    connectDelayMs: 0,
    healthCheckResult: true,
    recordedCalls: [] as RecordedCall[],
    nextMutationFailure: null as MutationFailureConfig | null,
  };

  const getActiveServer = () => state.servers.find((server) => server.id === state.activeServerId) ?? null;

  function recordCall(name: string, args: unknown[]) {
    state.recordedCalls.push({ name, args });
  }

  function maybeFail(operation: string) {
    if (state.nextMutationFailure?.operation !== operation) return null;
    const error = new Error(state.nextMutationFailure.error);
    state.nextMutationFailure = null;
    return error;
  }

  function updateSnapshot(status: SessionStatus, server: SavedServerSummary | null, lastError: string | null = null) {
    state.snapshot = buildMockSnapshot(status, server, lastError);
  }

  function emitSession(status: SessionStatus, server: SavedServerSummary | null, lastError: string | null = null) {
    updateSnapshot(status, server, lastError);
    emitSessionChanged({
      session_generation: state.snapshot.session_generation,
      server_id: server?.id ?? null,
      status,
      last_error: lastError,
    } satisfies SessionChangedEvent);
  }

  const comments = new Map<string, string>();

  function torrentProperties(fixture: TorrentProperties) {
    const key = (hash: string) => `${state.snapshot.server_id}:${hash}`;
    return {
      async getProperties(hash: string) {
        recordCall('torrents.getProperties', [hash]);
        return { ...fixture, comment: comments.get(key(hash)) ?? fixture.comment };
      },
      async setComment(hash: string, comment: string, sessionGeneration: number) {
        recordCall('torrents.setComment', [hash, comment, sessionGeneration]);
        const error = maybeFail('torrents.setComment');
        if (error) throw error;
        comments.set(key(hash), comment);
        const scope = { server_id: state.snapshot.server_id, session_generation: sessionGeneration };
        emitResourceInvalidated({ ...scope, resource: `torrent-properties:${hash}` });
        return { ...scope, success: true };
      },
    };
  }

  function reset(init: MockSessionInit) {
    comments.clear();
    state.servers = cloneServers(init.servers);
    state.activeServerId = init.activeServerId;
    state.snapshot = { ...init.snapshot };
    state.connectBehavior = init.connectBehavior;
    state.connectError = init.connectError;
    state.connectDelayMs = init.connectDelayMs;
    state.healthCheckResult = init.healthCheckResult;
  }

  // Atomic switch: failures reject without mutating the session or emitting an event.
  function switchServerById(serverId: string) {
    const failError = maybeFail('sessionSwitchServerById');
    if (failError) return Promise.reject(failError);
    const server = state.servers.find((s) => s.id === serverId) ?? null;
    const credentialError = getSavedCredentialError(server);
    if (credentialError) return Promise.reject(new Error(credentialError));
    if (state.connectBehavior === 'failure') return Promise.reject(new Error(state.connectError));
    state.activeServerId = serverId;
    emitSession('connected', server, null);
    return Promise.resolve(GEN);
  }

  function reconnect(server: SavedServerSummary | null, failureEmitsEvent: boolean) {
    const fail = (message: string) => {
      if (failureEmitsEvent) emitSession('error', server, message);
      else updateSnapshot('error', server, message);
      return Promise.reject(new Error(message));
    };
    const credentialError = getSavedCredentialError(server);
    if (credentialError) return fail(credentialError);
    if (state.connectBehavior === 'failure') return fail(state.connectError);
    setTimeout(() => emitSession('connected', server, null), state.connectDelayMs);
    return Promise.resolve(GEN);
  }

  const api = {
    sessionConnectById(serverId: string) {
      recordCall('sessionConnectById', [serverId]);
      return reconnect(state.servers.find((candidate) => candidate.id === serverId) ?? getActiveServer(), false);
    },
    sessionDisconnect() {
      recordCall('sessionDisconnect', []);
      emitSession('disconnected', null, null);
      return Promise.resolve(GEN);
    },
    sessionReconnect() {
      recordCall('sessionReconnect', []);
      return reconnect(getActiveServer(), true);
    },
    sessionSwitchServerById(serverId: string) {
      recordCall('sessionSwitchServerById', [serverId]);
      return switchServerById(serverId);
    },
    sessionHealthCheck() {
      recordCall('sessionHealthCheck', []);
      return Promise.resolve(getSavedCredentialError(getActiveServer()) ? false : state.healthCheckResult);
    },
    servers: {
      listServers() {
        recordCall('servers.listServers', []);
        return Promise.resolve(cloneServers(state.servers));
      },
      getActiveServer() {
        recordCall('servers.getActiveServer', []);
        const active = getActiveServer();
        return Promise.resolve(active ? cloneServer(active) : null);
      },
      async addServer(input: AddServerInput) {
        recordCall('servers.addServer', [input]);
        const server = newMockServer(state.servers.length, input);
        state.servers = [...state.servers, server];
        state.activeServerId ??= server.id;
        return cloneServer(server);
      },
      async updateServer(input: UpdateServerInput) {
        recordCall('servers.updateServer', [input]);
        const error = maybeFail('servers.updateServer');
        if (error) throw error;
        const existing = state.servers.find((server) => server.id === input.id);
        if (!existing) throw new Error('Server not found');
        const { updated, clearedCredentialError } = mergeMockServerUpdate(existing, input);
        state.servers = state.servers.map((server) => (server.id === input.id ? updated : server));
        if (clearedCredentialError) {
          state.connectBehavior = 'success';
          state.connectError = 'Unable to connect';
          state.healthCheckResult = true;
        }
        if (state.snapshot.server_id === input.id && state.snapshot.status === 'connected') {
          updateSnapshot('connected', updated, null);
        }
        return cloneServer(updated);
      },
      removeServer(serverId: string) {
        recordCall('servers.removeServer', [serverId]);
        state.servers = state.servers.filter((server) => server.id !== serverId);
        if (state.activeServerId === serverId) state.activeServerId = null;
        if (state.snapshot.server_id === serverId) updateSnapshot('disconnected', null, null);
        return Promise.resolve();
      },
      selectServer(serverId: string) {
        recordCall('servers.selectServer', [serverId]);
        state.activeServerId = serverId;
        return Promise.resolve();
      },
      sessionSwitchServerById(serverId: string) {
        recordCall('servers.sessionSwitchServerById', [serverId]);
        return switchServerById(serverId);
      },
      normalizeServerUrl(input: { url: string; defaultScheme?: string }) {
        recordCall('servers.normalizeServerUrl', [input]);
        return Promise.resolve(normalizeMockServerUrl(input));
      },
    },
  };

  // Fixed answers so renderer tests can tell a full disk from an unknown one.
  function getFreeSpaceAtPath(path: string) {
    recordCall('application.getFreeSpaceAtPath', [path]);
    const error = maybeFail('application.getFreeSpaceAtPath');
    if (error) return Promise.reject(error);
    const free_space = path === '/full' ? 0 : path === '/unknown' ? null : 500 * 1024 ** 3;
    return Promise.resolve({ session_generation: 1, server_id: state.activeServerId, free_space });
  }

  // Records only: like the real app, the new state arrives through sync.
  function setSessionPaused(paused: boolean) {
    recordCall('transfer.setSessionPaused', [paused]);
    const error = maybeFail('transfer.setSessionPaused');
    if (error) return Promise.reject(error);
    return Promise.resolve({ session_generation: 1, server_id: state.activeServerId, success: true });
  }

  // Distinct, non-round values so tests can tell every field apart and catch rounding.
  function getSpeedLimits() {
    recordCall('transfer.getSpeedLimits', []);
    const error = maybeFail('transfer.getSpeedLimits');
    if (error) return Promise.reject(error);
    const limits = { dl_limit: 50 * 1024, up_limit: 1500, alt_dl_limit: 10 * 1024, alt_up_limit: 0 };
    return Promise.resolve({ session_generation: 1, server_id: state.activeServerId, limits });
  }

  function setSpeedLimits(limits: unknown, sessionGeneration: number) {
    recordCall('transfer.setSpeedLimits', [limits, sessionGeneration]);
    const error = maybeFail('transfer.setSpeedLimits');
    if (error) return Promise.reject(error);
    return Promise.resolve({ session_generation: sessionGeneration, server_id: state.activeServerId, success: true });
  }

  return { state, api, reset, torrentProperties, getSpeedLimits, setSpeedLimits, recordCall, maybeFail, emitSession, getFreeSpaceAtPath, setSessionPaused };
}

/** RSS rule methods backed by an in-memory store, so renderer tests can edit what they created. */
export function createMockRssRules({ recordCall, maybeFail }: ReturnType<typeof createMockSession>) {
  const rules = new Map<string, RssRule>();
  const envelope = { session_generation: 1, server_id: null };

  function mutate(operation: string, args: unknown[], apply: () => void) {
    recordCall(operation, args);
    const error = maybeFail(operation);
    if (error) return Promise.reject(error);
    apply();
    return Promise.resolve({ ...envelope, success: true });
  }

  return {
    getRssRules() {
      recordCall('qBClient.getRssRules', []);
      return Promise.resolve({ ...envelope, rules: [...rules.values()] });
    },
    setRssRule(ruleName: string, rule: object) {
      return mutate('qBClient.setRssRule', [ruleName, rule], () => {
        rules.set(ruleName, {
          name: ruleName, enabled: true, mustContain: '', mustNotContain: '', useRegex: false,
          episodeFilter: '', smartFilter: false, affectedFeeds: [], ignoreDays: 0, lastMatch: '',
          addPaused: false, assignedCategory: '', savePath: '',
          // Drop omitted (undefined) fields so they keep the defaults above.
          ...(JSON.parse(JSON.stringify(rule)) as Partial<RssRule>),
        });
      });
    },
    cloneRssRule(sourceName: string, cloneName: string) {
      return mutate('qBClient.cloneRssRule', [sourceName, cloneName], () => {
        const rule = rules.get(sourceName);
        if (!rule || rules.has(cloneName)) throw new Error('Cannot clone RSS rule');
        rules.set(cloneName, { ...rule, name: cloneName, enabled: false, lastMatch: '' });
      });
    },
    renameRssRule(ruleName: string, newRuleName: string) {
      return mutate('qBClient.renameRssRule', [ruleName, newRuleName], () => {
        const rule = rules.get(ruleName);
        if (!rule) return;
        rules.delete(ruleName);
        rules.set(newRuleName, { ...rule, name: newRuleName });
      });
    },
  };
}
