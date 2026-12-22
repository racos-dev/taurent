import React, { type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRssScreenModel, type RssRuleFormValues } from '../useRssScreenModel';
import { makeAppCapabilities } from '../../capabilities';

afterEach(cleanup);

const EMPTY_FORM: RssRuleFormValues = {
  enabled: false,
  mustContain: '',
  mustNotContain: '',
  useRegex: false,
  episodeFilter: '',
  smartFilter: false,
  affectedFeeds: ' \n  \n',
  assignedCategory: '',
  savePath: '',
  addPaused: false,
  ignoreDays: 0,
};

async function submittedRule(form: RssRuleFormValues) {
  const setRule = vi.fn().mockResolvedValue(undefined);
  const client = new QueryClient();
  const { result } = renderHook(
    () =>
      useRssScreenModel({
        scope: { serverId: 'server', sessionGeneration: 1, isConnected: false },
        capabilities: makeAppCapabilities({ supportsSearch: true, supportsRss: true, supportsWebseedManagement: true }),
        getRssItems: async () => ({ items: [] }),
        getRssRules: async () => ({ rules: [] }),
        mutations: {
          addFeed: vi.fn(),
          setFeedUrl: vi.fn(),
          removeItem: vi.fn(),
          setRule,
          renameRule: vi.fn(),
          removeRule: vi.fn(),
        },
      }),
    { wrapper: ({ children }: { children: ReactNode }) => React.createElement(QueryClientProvider, { client }, children) },
  );

  await act(() => result.current.onSetRule('rule', form));
  return setRule.mock.lastCall?.[0].rule;
}

describe('useRssScreenModel rule mapping', () => {
  it('omits empty values and keeps explicit false and zero', async () => {
    expect(await submittedRule(EMPTY_FORM)).toStrictEqual({
      enabled: false,
      mustContain: undefined,
      mustNotContain: undefined,
      useRegex: false,
      episodeFilter: undefined,
      smartFilter: false,
      affectedFeeds: undefined,
      assignedCategory: undefined,
      savePath: undefined,
      addPaused: false,
      ignoreDays: 0,
    });
  });

  it('trims the feed list and omits negative ignore days', async () => {
    const rule = await submittedRule({ ...EMPTY_FORM, affectedFeeds: ' a \n\n b\r\n', ignoreDays: -1 });
    expect(rule.affectedFeeds).toEqual(['a', 'b']);
    expect(rule.ignoreDays).toBeUndefined();
  });
});
