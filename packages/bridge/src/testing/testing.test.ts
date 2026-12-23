import { describe, expect, it } from 'vitest';
import { createMaindataState, createTorrent } from './fixtures/torrent';
import { computeWorkspaceView } from './workspaceView';
import { createSessionEventListener, emitSessionChanged } from './mockTauriTransport';
import type { SessionChangedEvent } from '../events';
import {
  buildMockSnapshot,
  createMockSession,
  CREDENTIAL_MISSING_SERVER,
  DEFAULT_SERVER,
  getSavedCredentialError,
  mergeMockServerUpdate,
  normalizeMockServerUrl,
} from './mockSession';
import type { WorkspaceViewRequest } from '../types';

const request: WorkspaceViewRequest = {
  request_id: 'r1',
  filters: { status: 'all', category: null, tag: null, tracker: null, search: '' },
  sort: { field: 'name', direction: 'desc' },
  include_sorted_hashes: true,
  locale: 'en-US',
};

describe('shared automation workspace view', () => {
  it('returns sorted hashes and counts for the same maindata', () => {
    const state = createMaindataState(5);
    const view = computeWorkspaceView(request, state);
    const expected = Object.entries(state.torrents)
      .sort(([, a], [, b]) => b.name.localeCompare(a.name))
      .map(([hash]) => hash);
    expect(view.sorted_hashes).toEqual(expected);
    expect(view.total_count).toBe(5);
    expect(view.filtered_count).toBe(5);
    expect(view.status_counts.all).toBe(5);
  });

  it('applies search filters and skips hashes when not requested', () => {
    const state = createMaindataState(5);
    const name = createTorrent(2).name;
    const view = computeWorkspaceView(
      { ...request, filters: { ...request.filters, search: name }, include_sorted_hashes: false },
      state,
    );
    expect(view.sorted_hashes).toEqual([]);
    expect(view.filtered_count).toBeGreaterThan(0);
    expect(view.is_filtered).toBe(true);
  });
});

describe('shared automation transport registry', () => {
  it('delivers events to listeners until they unlisten', async () => {
    const seen: SessionChangedEvent[] = [];
    const unlisten = await createSessionEventListener((e) => seen.push(e));
    const event = { status: 'connected' } as SessionChangedEvent;
    emitSessionChanged(event);
    await unlisten();
    emitSessionChanged(event);
    expect(seen).toEqual([event]);
  });
});

describe('shared mock session and server behavior', () => {
  it('merges a password update into a credential-error server', () => {
    const { updated, clearedCredentialError } = mergeMockServerUpdate(CREDENTIAL_MISSING_SERVER, {
      id: CREDENTIAL_MISSING_SERVER.id,
      password: 'secret',
      remember_password: false,
    });
    expect(clearedCredentialError).toBe(true);
    expect(updated.credential_status).toBe('session_only');
    expect(getSavedCredentialError(updated)).toBeNull();
  });

  it('builds deterministic snapshots and normalizes URLs', () => {
    expect(buildMockSnapshot('connected', DEFAULT_SERVER)).toEqual(buildMockSnapshot('connected', DEFAULT_SERVER));
    expect(buildMockSnapshot('disconnected', null).api_version).toBeNull();
    expect(normalizeMockServerUrl({ url: 'host:8080/api/v2/' })).toEqual({ normalized: 'https://host:8080' });
  });

  it('normalizes saved URLs and rejects empty edits before changing the server', async () => {
    const { servers } = createMockSession().api;
    const saved = await servers.addServer({ name: 'Test', url: ' host:8080///api/v2/// ', username: 'admin', password: '' });
    expect(saved.url).toBe('host:8080');
    const updated = await servers.updateServer({ id: saved.id, url: 'HTTP://host/api/v2/sync///' });
    expect(updated.url).toBe('HTTP://host/api/v2/sync');
    await expect(servers.updateServer({ id: saved.id, url: '/api/v2/' })).rejects.toThrow('Server URL');
    expect(await servers.listServers()).toEqual([updated]);
  });

  it('rejects updating a missing server and switches atomically', async () => {
    const session = createMockSession();
    session.reset({
      servers: [DEFAULT_SERVER],
      activeServerId: DEFAULT_SERVER.id,
      snapshot: buildMockSnapshot('connected', DEFAULT_SERVER),
      connectBehavior: 'failure',
      connectError: 'down',
      connectDelayMs: 0,
      healthCheckResult: true,
    });
    await expect(session.api.servers.updateServer({ id: 'missing' })).rejects.toThrow('Server not found');
    await expect(session.api.sessionSwitchServerById(DEFAULT_SERVER.id)).rejects.toThrow('down');
    expect(session.state.snapshot.status).toBe('connected');
    expect(session.state.recordedCalls.map((call) => call.name)).toEqual(['servers.updateServer', 'sessionSwitchServerById']);
  });
});
