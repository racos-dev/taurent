import { describe, expect, it } from 'vitest';
import { createMaindataState, createTorrent } from './fixtures/torrent';
import { computeWorkspaceView } from './workspaceView';
import { createSessionEventListener, emitSessionChanged } from './mockTauriTransport';
import type { SessionChangedEvent } from '../events';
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
