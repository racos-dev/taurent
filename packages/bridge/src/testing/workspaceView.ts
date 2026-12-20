// Mock equivalent of the Rust WorkspaceViewEngine, shared by the desktop and mobile
// automation bridges so E2E tests exercise the full bridge contract path.

import type { WorkspaceView, WorkspaceViewRequest } from '../types';
import type { MaindataState, Torrent } from '@taurent/shared/types/qbittorrent';
import { isTorrentFilterType, matchesTorrentFilter, matchesTorrentSearch, torrentHasTag, matchesTorrentTracker, parseTorrentTags } from '@taurent/shared/utils/torrentFilter';
import { sortTorrents } from '@taurent/shared/utils/sortTorrents';
import type { SortField } from '@taurent/shared/utils/sortTorrents';

function isSortField(field: string): field is SortField {
  switch (field) {
    case 'added_on':
    case 'amount_left':
    case 'availability':
    case 'category':
    case 'completed':
    case 'completion_on':
    case 'dl_limit':
    case 'downloaded':
    case 'downloaded_session':
    case 'dlspeed':
    case 'eta':
    case 'force_start':
    case 'last_activity':
    case 'name':
    case 'num_complete':
    case 'num_incomplete':
    case 'num_leechs':
    case 'num_seeds':
    case 'popularity':
    case 'priority':
    case 'progress':
    case 'ratio':
    case 'ratio_limit':
    case 'save_path':
    case 'seeding_time':
    case 'seen_complete':
    case 'size':
    case 'state':
    case 'tags':
    case 'time_active':
    case 'total_size':
    case 'tracker':
    case 'up_limit':
    case 'uploaded':
    case 'uploaded_session':
    case 'upspeed':
      return true;
    default:
      return false;
  }
}


export function computeWorkspaceView(request: WorkspaceViewRequest, state: MaindataState): WorkspaceView {
  const { filters, sort, locale } = request;
  const { torrents: torrentsMap, categories, tags: allTags, rid } = state;
  void locale;
  void allTags;

  // Convert Record<string, Torrent> → Torrent[] with hash injected
  const torrents: Array<Torrent & { hash: string }> = Object.entries(torrentsMap).map(
    ([hash, t]) => ({ ...t, hash }),
  );

  // ── Filter by status ──
  const statusFilter = filters.status;
  let filtered = torrents;
  if (statusFilter && statusFilter !== 'all' && isTorrentFilterType(statusFilter)) {
    filtered = filtered.filter(t => matchesTorrentFilter(statusFilter, t));
  }

  // ── Filter by category ──
  const catFilter = filters.category;
  if (catFilter !== null) {
    if (catFilter === '') {
      filtered = filtered.filter(t => t.category === '');
    } else {
      filtered = filtered.filter(t => t.category === catFilter);
    }
  }

  // ── Filter by tag ──
  const tagFilter = filters.tag;
  if (tagFilter !== null && tagFilter !== '') {
    filtered = filtered.filter(t => torrentHasTag(t, tagFilter));
  }

  // ── Filter by tracker ──
  const trackerFilter = filters.tracker;
  if (trackerFilter !== null && trackerFilter !== '') {
    filtered = filtered.filter(t => matchesTorrentTracker(t, trackerFilter));
  }

  // ── Filter by search ──
  const searchFilter = filters.search;
  if (searchFilter !== '' && searchFilter.length > 0) {
    filtered = filtered.filter(t => matchesTorrentSearch(t, searchFilter));
  }

  // ── Sort ──
  const sortField = isSortField(sort.field) ? sort.field : 'name';
  const sorted_hashes = request.include_sorted_hashes
    ? sortTorrents(filtered, sortField, sort.direction).map(t => t.hash)
    : [];
  const filtered_count = filtered.length;
  const total_count = torrents.length;

  // Speed totals (over all torrents, unfiltered)
  const total_dl_speed = torrents.reduce((sum, t) => sum + (t.dlspeed ?? 0), 0);
  const total_ul_speed = torrents.reduce((sum, t) => sum + (t.upspeed ?? 0), 0);

  // ── Status counts (unfiltered) ──
  const status_counts: Record<string, number> = {
    all: total_count,
    downloading: 0,
    seeding: 0,
    completed: 0,
    stopped: 0,
    active: 0,
    inactive: 0,
    running: 0,
    stalled: 0,
    stalled_uploading: 0,
    stalled_downloading: 0,
    errored: 0,
  };
  for (const t of torrents) {
    switch (t.state) {
      case 'downloading': status_counts.downloading++; status_counts.active++; status_counts.running++; break;
      case 'seeding': status_counts.seeding++; status_counts.active++; status_counts.running++; break;
      case 'completed': status_counts.completed++; status_counts.inactive++; break;
      case 'stopped': status_counts.stopped++; status_counts.inactive++; break;
      case 'stalledUP': status_counts.stalled_uploading++; status_counts.active++; status_counts.running++; break;
      case 'stalledDL': status_counts.stalled_downloading++; status_counts.active++; status_counts.running++; break;
      case 'error': status_counts.errored++; status_counts.inactive++; break;
      case 'pausedUP': status_counts.completed++; status_counts.inactive++; break;
      case 'pausedDL': status_counts.stopped++; status_counts.inactive++; break;
      default: break;
    }
  }

  // ── Category counts (cross-filtered: honor status/tag/tracker/search, ignore category) ──
  let crossFiltered = torrents;
  if (statusFilter && statusFilter !== 'all' && isTorrentFilterType(statusFilter)) {
    crossFiltered = crossFiltered.filter(t => matchesTorrentFilter(statusFilter, t));
  }
  if (tagFilter !== null && tagFilter !== '') {
    crossFiltered = crossFiltered.filter(t => torrentHasTag(t, tagFilter));
  }
  if (trackerFilter !== null && trackerFilter !== '') {
    crossFiltered = crossFiltered.filter(t => matchesTorrentTracker(t, trackerFilter));
  }
  if (searchFilter !== '' && searchFilter.length > 0) {
    crossFiltered = crossFiltered.filter(t => matchesTorrentSearch(t, searchFilter));
  }

  const category_counts: Record<string, number> = {};
  for (const t of crossFiltered) {
    const cat = t.category || '';
    category_counts[cat] = (category_counts[cat] || 0) + 1;
  }

  // ── Tag counts (cross-filtered: honor status/category/tracker/search, ignore tag) ──
  crossFiltered = torrents;
  if (statusFilter && statusFilter !== 'all' && isTorrentFilterType(statusFilter)) {
    crossFiltered = crossFiltered.filter(t => matchesTorrentFilter(statusFilter, t));
  }
  if (catFilter !== null) {
    if (catFilter === '') {
      crossFiltered = crossFiltered.filter(t => t.category === '');
    } else {
      crossFiltered = crossFiltered.filter(t => t.category === catFilter);
    }
  }
  if (trackerFilter !== null && trackerFilter !== '') {
    crossFiltered = crossFiltered.filter(t => matchesTorrentTracker(t, trackerFilter));
  }
  if (searchFilter !== '' && searchFilter.length > 0) {
    crossFiltered = crossFiltered.filter(t => matchesTorrentSearch(t, searchFilter));
  }

  const tag_counts: Record<string, number> = {};
  for (const t of crossFiltered) {
    const tags = parseTorrentTags(t.tags);
    for (const tag of tags) {
      if (tag) tag_counts[tag] = (tag_counts[tag] || 0) + 1;
    }
  }

  // ── Tracker counts (cross-filtered: honor status/category/tag/search, ignore tracker) ──
  crossFiltered = torrents;
  if (statusFilter && statusFilter !== 'all' && isTorrentFilterType(statusFilter)) {
    crossFiltered = crossFiltered.filter(t => matchesTorrentFilter(statusFilter, t));
  }
  if (catFilter !== null) {
    if (catFilter === '') {
      crossFiltered = crossFiltered.filter(t => t.category === '');
    } else {
      crossFiltered = crossFiltered.filter(t => t.category === catFilter);
    }
  }
  if (tagFilter !== null && tagFilter !== '') {
    crossFiltered = crossFiltered.filter(t => torrentHasTag(t, tagFilter));
  }
  if (searchFilter !== '' && searchFilter.length > 0) {
    crossFiltered = crossFiltered.filter(t => matchesTorrentSearch(t, searchFilter));
  }

  const tracker_counts: Record<string, number> = {};
  const trackerHostnames = new Map<string, string>();
  for (const t of crossFiltered) {
    const tracker = t.tracker;
    if (tracker && tracker.length > 0) {
      tracker_counts[tracker] = (tracker_counts[tracker] || 0) + 1;
      if (!trackerHostnames.has(tracker)) {
        try {
          trackerHostnames.set(tracker, new URL(tracker).hostname);
        } catch {
          trackerHostnames.set(tracker, tracker);
        }
      }
    }
  }

  // ── Sidebar arrays ──
  const sidebar_categories = Object.entries(categories).map(([name, cat]) => ({
    name,
    save_path: cat.savePath,
    count: category_counts[name] || 0,
  }));
  if (category_counts[''] !== undefined) {
    sidebar_categories.unshift({
      name: '',
      save_path: '',
      count: category_counts[''],
    });
  }

  const sidebar_tags = Object.entries(tag_counts).map(([tag, count]) => ({
    tag,
    count,
  }));

  const sidebar_trackers = Object.entries(tracker_counts).map(([tracker_url, count]) => ({
    tracker_url,
    hostname: trackerHostnames.get(tracker_url) || tracker_url,
    count,
  }));

  const is_filtered =
    (statusFilter !== '' && statusFilter !== 'all') ||
    catFilter !== null ||
    (tagFilter !== null && tagFilter !== '') ||
    (trackerFilter !== null && trackerFilter !== '') ||
    (searchFilter !== '' && searchFilter.length > 0);

  return {
    request_id: request.request_id,
    revision: rid,
    sorted_hashes,
    filtered_count,
    total_count,
    total_dl_speed,
    total_ul_speed,
    status_counts,
    category_counts,
    tag_counts,
    tracker_counts,
    sidebar_categories,
    sidebar_tags,
    sidebar_trackers,
    is_filtered,
  };
}
