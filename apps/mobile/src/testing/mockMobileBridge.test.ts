import { describe, expect, it, vi } from 'vitest';
import {
  describeMockBridgeContract,
  getAutomation,
  makeRequest,
} from '@taurent/bridge/testing/mockBridgeContract';
import { createMobileTauriBridge } from './mockMobileBridge';

describe('mockMobileBridge', () => {
  const bridge = createMobileTauriBridge();
  describeMockBridgeContract(bridge);

  describe('mobile workspace view', () => {
    const sortBy = async (field: string) =>
      (await bridge.qBClient.setWorkspaceView(makeRequest({ sort: { field, direction: 'desc' } }))).sorted_hashes;

    it('setWorkspaceView sorts an unknown field like name', async () => {
      expect(await sortBy('bogus')).toEqual(await sortBy('name'));
    });

    it('does not re-emit workspace-view-changed when injectCustomDelta changes the state', async () => {
      await bridge.qBClient.setWorkspaceView(makeRequest({ request_id: 'req-inject' }));
      const handler = vi.fn();
      bridge.qBClient.addWorkspaceViewListener(handler);
      const before = await bridge.qBClient.getWorkspaceView();
      getAutomation().injectCustomDelta({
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

      // The static view is neither recomputed nor re-emitted.
      expect(handler).not.toHaveBeenCalled();
      const after = await bridge.qBClient.getWorkspaceView();
      expect(after?.total_count).toBe(before?.total_count);
    });
  });
});
