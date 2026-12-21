// Test-only suite for assertions that desktop and mobile mock bridges must satisfy identically.
// Imported by each app's mock bridge test; never by production code.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MobileBridge } from '../contracts';
import type { MaindataSyncChangedEvent, WorkspaceView, WorkspaceViewRequest } from '../types';

export interface AutomationControl {
  emitMaindataSyncChanged: (event: MaindataSyncChangedEvent) => void;
  emitWorkspaceViewChanged: (event: WorkspaceView) => void;
  injectCustomDelta: (delta: { rid: number; full_update: boolean; torrents?: Record<string, unknown> }) => void;
  reset: () => void;
  clearRecordedCalls: () => void;
  getRecordedCalls: () => Array<{ name: string; args: unknown[] }>;
}

export type ContractBridge = Pick<MobileBridge, 'qBClient' | 'getSessionSnapshot'> & {
  application: object;
  torrents: Pick<MobileBridge['torrents'], 'getProperties' | 'getTrackers' | 'getFiles'>;
};

export function getAutomation<T extends AutomationControl = AutomationControl>(): T {
  const control = (globalThis as { __TAURENT_AUTOMATION__?: T }).__TAURENT_AUTOMATION__;
  if (!control) throw new Error('Expected the mock bridge to register a window automation control');
  return control;
}

export function makeEvent(revision: number): MaindataSyncChangedEvent {
  return {
    server_id: 'mock-server-id',
    session_generation: 1,
    revision,
    rid: revision,
    health: {
      state: 'healthy',
      consecutive_errors: 0,
      last_success_ts: Math.floor(Date.now() / 1000),
      last_error_ts: null,
      last_error_message: null,
    },
    changed_resources: ['torrents'],
    delta: null,
  };
}

export function makeRequest(overrides: Partial<WorkspaceViewRequest> = {}): WorkspaceViewRequest {
  return {
    request_id: 'req-1',
    filters: { status: 'all', category: null, tag: null, tracker: null, search: '' },
    sort: { field: 'name', direction: 'asc' },
    include_sorted_hashes: true,
    locale: 'en-US',
    ...overrides,
  };
}

export function describeMockBridgeContract(bridge: ContractBridge): void {
  let automation: AutomationControl;

  beforeEach(() => {
    automation = getAutomation();
    automation.reset();
  });

  afterEach(() => {
    automation.reset();
  });

  describe('reset() listener hygiene', () => {
    it('stops calling pre-reset maindata sync listeners after reset', () => {
      const pre = vi.fn();
      bridge.qBClient.addMaindataSyncListener(pre);

      automation.emitMaindataSyncChanged(makeEvent(1));
      expect(pre).toHaveBeenCalledTimes(1);

      automation.reset();

      automation.emitMaindataSyncChanged(makeEvent(2));
      expect(pre).toHaveBeenCalledTimes(1);
    });

    it('still delivers events to listeners registered after reset', () => {
      const pre = vi.fn();
      bridge.qBClient.addMaindataSyncListener(pre);
      automation.emitMaindataSyncChanged(makeEvent(1));

      automation.reset();

      const post = vi.fn();
      bridge.qBClient.addMaindataSyncListener(post);

      automation.emitMaindataSyncChanged(makeEvent(2));
      expect(pre).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledTimes(1);
      const callArg = post.mock.calls[0]?.[0] as MaindataSyncChangedEvent;
      expect(callArg.revision).toBe(2);
      expect(callArg.rid).toBe(2);
    });

    it('clears every registered maindata sync listener in a single reset', () => {
      const listeners = [vi.fn(), vi.fn(), vi.fn()];
      for (const listener of listeners) bridge.qBClient.addMaindataSyncListener(listener);

      automation.emitMaindataSyncChanged(makeEvent(1));
      for (const listener of listeners) expect(listener).toHaveBeenCalledTimes(1);

      automation.reset();

      automation.emitMaindataSyncChanged(makeEvent(2));
      for (const listener of listeners) expect(listener).toHaveBeenCalledTimes(1);
    });

    it('preserves the synchronous unsubscribe contract for post-reset listeners', () => {
      automation.reset();
      const listener = vi.fn();
      const unsubscribe = bridge.qBClient.addMaindataSyncListener(listener);
      expect(typeof unsubscribe).toBe('function');
      // Unsubscribe should be synchronous and idempotent.
      unsubscribe();
      unsubscribe();
      automation.emitMaindataSyncChanged(makeEvent(1));
      expect(listener).not.toHaveBeenCalled();
    });
  });

  describe('application.getServerCapabilities()', () => {
    it('does not exist on the mock bridge — capabilities now arrive via session snapshot', () => {
      expect((bridge.application as Record<string, unknown>).getServerCapabilities).toBeUndefined();
    });

    it('session snapshot reports non-nullable boolean capabilities', async () => {
      const snapshot = await bridge.getSessionSnapshot();
      // The mock exposes every capability flag as `true` so renderer E2E flows
      // can exercise every supported action.
      expect(snapshot.capabilities).toEqual({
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
      });
      expect(snapshot.api_version).toBe('5.1.0');
      expect(snapshot.app_version).toBe('v5.0.0');
    });
  });

  describe('torrent detail mock fixtures', () => {
    it('torrents.getProperties returns a concrete TorrentProperties fixture', async () => {
      const properties = await bridge.torrents.getProperties('hash-1');
      expect(properties).toBeDefined();
      expect(typeof properties.save_path).toBe('string');
      expect(typeof properties.isPrivate).toBe('boolean');
      expect(typeof properties.total_size).toBe('number');
    });

    it('torrents.getTrackers returns a concrete Tracker[] fixture', async () => {
      const trackers = await bridge.torrents.getTrackers('hash-1');
      expect(Array.isArray(trackers)).toBe(true);
      expect(trackers.length).toBeGreaterThan(0);
      expect(typeof trackers[0].url).toBe('string');
      expect(typeof trackers[0].status).toBe('number');
    });

    it('torrents.getFiles returns a concrete TorrentFile[] fixture', async () => {
      const files = await bridge.torrents.getFiles('hash-1');
      expect(Array.isArray(files)).toBe(true);
      expect(files.length).toBeGreaterThan(0);
      expect(typeof files[0].name).toBe('string');
      expect(typeof files[0].size).toBe('number');
      expect(Array.isArray(files[0].piece_range)).toBe(true);
    });
  });

  describe('qBClient.workspaceView', () => {
    it('setWorkspaceView returns a snake_case WorkspaceView with sorted_hashes and facets', async () => {
      const view = await bridge.qBClient.setWorkspaceView(makeRequest());

      // Rust serde output is snake_case, so the mock must match exactly.
      expect(view.request_id).toBe('req-1');
      expect(typeof view.revision).toBe('number');
      expect(Array.isArray(view.sorted_hashes)).toBe(true);
      expect(typeof view.filtered_count).toBe('number');
      expect(typeof view.total_count).toBe('number');
      expect(typeof view.total_dl_speed).toBe('number');
      expect(typeof view.total_ul_speed).toBe('number');
      expect(typeof view.status_counts).toBe('object');
      expect(typeof view.category_counts).toBe('object');
      expect(typeof view.tag_counts).toBe('object');
      expect(typeof view.tracker_counts).toBe('object');
      expect(Array.isArray(view.sidebar_categories)).toBe(true);
      expect(Array.isArray(view.sidebar_tags)).toBe(true);
      expect(Array.isArray(view.sidebar_trackers)).toBe(true);
      expect(typeof view.is_filtered).toBe('boolean');

      // sorted_hashes must be hash-only — no Torrent objects.
      for (const hash of view.sorted_hashes) expect(typeof hash).toBe('string');

      for (const ft of ['all', 'downloading', 'seeding', 'completed', 'stopped']) {
        expect(typeof view.status_counts[ft]).toBe('number');
      }

      expect(view.total_count).toBeGreaterThan(0);
      expect(view.filtered_count).toBe(view.total_count);
      expect(view.is_filtered).toBe(false);
    });

    it('getWorkspaceView returns an unfiltered view before any setWorkspaceView call', async () => {
      const view = await bridge.qBClient.getWorkspaceView();
      expect(view).not.toBeNull();
      expect(view?.is_filtered).toBe(false);
      expect(view?.total_count).toBeGreaterThan(0);
    });

    it('getWorkspaceView returns an unfiltered view after setWorkspaceView', async () => {
      await bridge.qBClient.setWorkspaceView(makeRequest());
      const view = await bridge.qBClient.getWorkspaceView();
      expect(view).not.toBeNull();
      expect(view?.is_filtered).toBe(false);
      expect(view?.total_count).toBeGreaterThan(0);
    });

    it('addWorkspaceViewListener receives the view when setWorkspaceView is called', async () => {
      const handler = vi.fn();
      const unsubscribe = bridge.qBClient.addWorkspaceViewListener(handler);
      expect(typeof unsubscribe).toBe('function');

      await bridge.qBClient.setWorkspaceView(makeRequest({ request_id: 'req-listener' }));

      expect(handler).toHaveBeenCalledTimes(1);
      const arg = handler.mock.calls[0]?.[0] as WorkspaceView;
      expect(arg.request_id).toBe('req-listener');
    });

    it('addWorkspaceViewListener unsubscribe is synchronous and stops future emissions', async () => {
      const handler = vi.fn();
      const unsubscribe = bridge.qBClient.addWorkspaceViewListener(handler);
      unsubscribe();
      await bridge.qBClient.setWorkspaceView(makeRequest());
      expect(handler).not.toHaveBeenCalled();
    });

    it('reset() clears workspace view listeners', async () => {
      await bridge.qBClient.setWorkspaceView(makeRequest());
      const handler = vi.fn();
      bridge.qBClient.addWorkspaceViewListener(handler);
      handler.mockClear();

      automation.reset();

      expect(await bridge.qBClient.getWorkspaceView()).not.toBeNull();
      await bridge.qBClient.setWorkspaceView(makeRequest({ request_id: 'req-post-reset' }));
      expect(handler).not.toHaveBeenCalled();
    });
  });
}
