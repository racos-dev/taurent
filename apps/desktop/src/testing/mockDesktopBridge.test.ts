import { describe, expect, it, vi } from 'vitest';
import type { AppUpdateInfo } from '@taurent/bridge/contracts';
import { makeEvent } from '@taurent/bridge/testing/fixtures/torrent';
import type { WorkspaceView } from '@taurent/bridge/types';
import {
  describeMockBridgeContract,
  getAutomation,
  makeRequest,
  type AutomationControl,
} from '@taurent/bridge/testing/mockBridgeContract';
import { createDesktopBridge } from './mockDesktopBridge';

interface DesktopAutomationControl extends AutomationControl {
  setUpdateAvailable: (update?: Partial<AppUpdateInfo> | null) => void;
  setUpdateError: (message: string | null) => void;
}

describe('mockDesktopBridge', () => {
  const bridge = createDesktopBridge();
  const automation = () => getAutomation<DesktopAutomationControl>();
  describeMockBridgeContract(bridge);

  describe('polling spy', () => {
    it('records an unexpected syncMaindata call', async () => {
      automation().reset();
      await expect((bridge.qBClient as unknown as { syncMaindata(): Promise<unknown> }).syncMaindata()).rejects.toThrow('Unexpected renderer syncMaindata poll');
      expect(automation().getRecordedCalls().map((call) => call.name)).toEqual(['syncMaindata']);
    });
  });

  describe('updater mock', () => {
    it('returns null when no update is configured', async () => {
      await expect(bridge.checkForUpdate()).resolves.toBeNull();
      expect(automation().getRecordedCalls().map((call) => call.name)).toContain('checkForUpdate');
    });

    it('returns configured update info and emits install progress', async () => {
      automation().setUpdateAvailable({ version: '2.0.0' });

      await expect(bridge.checkForUpdate()).resolves.toMatchObject({ version: '2.0.0' });

      const progress = vi.fn();
      await bridge.downloadAndInstallUpdate(progress);

      expect(progress.mock.calls.map((call) => call[0].event)).toEqual([
        'Started',
        'Progress',
        'Progress',
        'Finished',
      ]);
      expect(automation().getRecordedCalls().map((call) => call.name)).toEqual([
        'checkForUpdate',
        'downloadAndInstallUpdate',
      ]);
    });

    it('surfaces update check failures and records relaunch calls', async () => {
      automation().setUpdateError('updater unavailable');

      await expect(bridge.checkForUpdate()).rejects.toThrow('updater unavailable');

      automation().setUpdateError(null);
      await bridge.relaunchApp();

      expect(automation().getRecordedCalls().map((call) => call.name)).toEqual([
        'checkForUpdate',
        'relaunchApp',
      ]);
    });
  });

  describe('desktop workspace view', () => {
    it('setWorkspaceView computes the view from state and reflects applied filters', async () => {
      const view = await bridge.qBClient.setWorkspaceView(
        makeRequest({
          request_id: 'req-filter',
          filters: { status: 'downloading', category: null, tag: null, tracker: null, search: '' },
        }),
      );
      expect(view.request_id).toBe('req-filter');
      expect(view.is_filtered).toBe(true);
      expect(view.total_count).toBeGreaterThan(0);
    });

    it('setWorkspaceView sorts an unknown field like added_on', async () => {
      const sortBy = async (field: string) =>
        (await bridge.qBClient.setWorkspaceView(makeRequest({ sort: { field, direction: 'desc' } }))).sorted_hashes;
      expect(await sortBy('bogus')).toEqual(await sortBy('added_on'));
    });

    it('does not re-emit workspace-view-changed when maindata state changes', async () => {
      await bridge.qBClient.setWorkspaceView(makeRequest({ request_id: 'req-baseline' }));
      const handler = vi.fn();
      bridge.qBClient.addWorkspaceViewListener(handler);
      automation().emitMaindataSyncChanged(makeEvent(999));
      expect(handler).not.toHaveBeenCalled();
    });

    it('does not re-emit workspace-view-changed when injectCustomDelta changes the state', async () => {
      await bridge.qBClient.setWorkspaceView(makeRequest({ request_id: 'req-inject' }));
      const handler = vi.fn();
      bridge.qBClient.addWorkspaceViewListener(handler);
      const before = await bridge.qBClient.getWorkspaceView();
      automation().injectCustomDelta({
        rid: (before?.revision ?? 0) + 1,
        full_update: false,
        torrents: {
          injectedhash: {
            added_on: 1,
            amount_left: 0,
            auto_tmm: false,
            availability: 0,
            category: '',
            completed: 0,
            completion_on: 0,
            content_path: '/injected',
            dl_limit: 0,
            dlspeed: 0,
            download_path: '',
            downloaded: 0,
            downloaded_session: 0,
            eta: 0,
            f_l_piece_prio: false,
            force_start: false,
            hash: 'injectedhash',
            infohash_v1: '',
            infohash_v2: '',
            last_activity: 0,
            magnet_uri: '',
            max_ratio: 0,
            max_seeding_time: 0,
            name: 'Injected',
            num_complete: 0,
            num_incomplete: 0,
            num_leechs: 0,
            num_seeds: 0,
            priority: 0,
            progress: 1,
            ratio: 0,
            ratio_limit: 0,
            save_path: '/x',
            seeding_time: 0,
            seeding_time_limit: 0,
            seen_complete: 0,
            seq_dl: false,
            size: 1,
            state: 'uploading',
            super_seeding: false,
            tags: '',
            time_active: 0,
            total_size: 1,
            tracker: '',
            up_limit: 0,
            uploaded: 0,
            uploaded_session: 0,
            upspeed: 0,
          },
        },
      });

      expect(handler).not.toHaveBeenCalled();
      // The view is recomputed from live state, so total_count increased by 1.
      const after = await bridge.qBClient.getWorkspaceView();
      expect(after?.total_count).toBe((before?.total_count ?? 0) + 1);
    });

    it('automation control exposes emitWorkspaceViewChanged for parity with maindata-sync-changed', () => {
      const handler = vi.fn();
      bridge.qBClient.addWorkspaceViewListener(handler);
      const event: WorkspaceView = {
        request_id: 'manual',
        revision: 1,
        sorted_hashes: [],
        filtered_count: 0,
        total_count: 0,
        total_dl_speed: 0,
        total_ul_speed: 0,
        status_counts: {},
        category_counts: {},
        tag_counts: {},
        tracker_counts: {},
        sidebar_categories: [],
        sidebar_tags: [],
        sidebar_trackers: [],
        is_filtered: false,
      };
      automation().emitWorkspaceViewChanged(event);
      expect(handler).toHaveBeenCalledWith(event);
    });
  });
});
