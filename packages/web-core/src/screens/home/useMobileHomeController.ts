// Build localized filter chips and count the torrents shown on mobile home.

import { useMemo } from 'react';
import {
  formatLabel,
  isTorrentFilterType,
  getTorrentFilterLabelKey,
  type SortField,
  type TorrentFilterType,
} from '@taurent/shared';
import type { Torrent } from '@taurent/shared/types/qbittorrent';
import { useTaurentTranslation } from '@taurent/shared/i18n';

// ─── Public types ─────────────────────────────────────────────────────────────

export interface SortOption {
  value: SortField;
  label: string;
  defaultOrder: 'asc' | 'desc';
}

export interface UseMobileHomeOptions {
  /** The already-derived torrent list (from useTorrents). */
  torrents: Torrent[];
  /** The active status filter (from URL). */
  statusFilter?: TorrentFilterType | string | null;
  /** The active category filter (from URL). */
  category?: string | null;
  /** The active tag filter (from URL). */
  tag?: string | null;
  /** The active tracker filter (from URL). */
  tracker?: string | null;
  /** The active search string. */
  search?: string | null;
}

export interface UseMobileHomeResult {
  // ─── Result count ───────────────────────────────────────────────
  resultCount: number;

  // ─── Filter summary chips ───────────────────────────────────────
  summaryItems: Array<{ label: string; tone?: 'default' | 'primary' | 'info' | 'success' | 'warning' | 'danger' }>;
}

export function useMobileHomeController({
  torrents,
  statusFilter,
  category,
  tag,
  tracker,
  search,
}: UseMobileHomeOptions): UseMobileHomeResult {
  const { t } = useTaurentTranslation('torrents');
  // ─── Result count ─────────────────────────────────────────────
  const resultCount = torrents.length;

  // ─── Filter summary chips ─────────────────────────────────────
  // The controller accepts the raw filter values and produces the formatted summary items.
  const summaryItems = useMemo(() => {
    const items: UseMobileHomeResult['summaryItems'] = [];

    if (statusFilter && isTorrentFilterType(statusFilter)) {
      const labelKey = getTorrentFilterLabelKey(statusFilter);
      items.push({ label: labelKey ? t(labelKey) : formatLabel(statusFilter as TorrentFilterType), tone: 'primary' });
    }
    if (category) {
      items.push({ label: t('summary.category', { value: category }) });
    }
    if (tag) {
      items.push({ label: t('summary.tag', { value: tag }) });
    }
    if (tracker) {
      try {
        const hostname = new URL(tracker).hostname;
        items.push({ label: t('summary.tracker', { value: hostname }) });
      } catch {
        items.push({ label: t('summary.tracker', { value: tracker }) });
      }
    }
    if (search) {
      items.push({ label: t('summary.search', { value: search }) });
    }

    return items;
  }, [statusFilter, category, search, t, tag, tracker]);

  return {
    resultCount,
    summaryItems,
  };
}
