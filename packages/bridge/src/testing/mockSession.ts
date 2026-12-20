// Mock session and saved-server behavior shared by the desktop and mobile automation
// bridges. Each bridge keeps its own state; only the identical pure logic lives here.

import type {
  AddServerInput,
  SavedServerSummary,
  SessionSnapshot,
  SessionStatus,
  UpdateServerInput,
} from '../types';
import { makeServerCapabilities } from '../index';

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
      supports_file_download: true,
      supports_file_renaming: true,
      supports_folder_renaming: true,
      supports_metadata_api: true,
      supports_pause_resume: true,
      supports_piece_availability: true,
      supports_process_info: true,
      supports_rss: true,
      supports_rss_clone: true,
      supports_rss_matching: true,
      supports_rss_refresh: true,
      supports_rss_rules: true,
      supports_search: true,
      supports_speed_limits_api: true,
      supports_tags: true,
      supports_torrent_comments: true,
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
    url: input.url,
    username: input.username,
    credential_status: input.remember_password === false ? 'session_only' : 'stored',
  };
}

// Throws when the server is missing; otherwise returns the merged server and whether a
// credential error was cleared by the supplied password.
export function mergeMockServerUpdate(
  existing: SavedServerSummary | undefined,
  input: UpdateServerInput,
): { updated: SavedServerSummary; clearedCredentialError: boolean } {
  if (!existing) throw new Error('Server not found');
  const passwordProvided = input.password !== undefined;
  return {
    clearedCredentialError: passwordProvided && getSavedCredentialError(existing) !== null,
    updated: {
      ...existing,
      name: input.name ?? existing.name,
      url: input.url ?? existing.url,
      username: input.username ?? existing.username,
      ...(passwordProvided
        ? {
            credential_status: input.remember_password !== false ? 'stored' : 'session_only',
            credential_warning: undefined,
          }
        : {}),
    },
  };
}

export function normalizeMockServerUrl(input: { url: string; defaultScheme?: string }): { normalized: string } {
  const scheme = input.defaultScheme ?? 'http';
  const stripped = input.url.replace(/\/+$/, '').replace(/\/api\/v2\/?$/, '');
  return { normalized: /^[a-z]+:\/\//.test(stripped) ? stripped : `${scheme}://${stripped}` };
}
