import React, { type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRssScreenModel, type RssRuleFormValues } from '../useRssScreenModel';
import { buildRSSRulesKey } from '../../query/keys';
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

function renderModel(supportsRssClone = false) {
  const cloneRule = vi.fn();
  const setRule = vi.fn().mockResolvedValue(undefined);
  const client = new QueryClient();
  const { result, rerender } = renderHook(
    (sessionGeneration: number) =>
      useRssScreenModel({
        scope: { serverId: 'server', sessionGeneration, isConnected: true },
        capabilities: makeAppCapabilities({ supportsRss: true, supportsRssClone }),
        getRssItems: async () => ({ items: [] }),
        getRssRules: async () => ({ rules: [] }),
        mutations: {
          addFeed: vi.fn(),
          setFeedUrl: vi.fn(),
          removeItem: vi.fn(),
          setRule,
          renameRule: vi.fn(),
          cloneRule,
          removeRule: vi.fn(),
        },
      }),
    { initialProps: 1, wrapper: ({ children }: { children: ReactNode }) => React.createElement(QueryClientProvider, { client }, children) },
  );

  return { client, result, rerender, setRule, cloneRule };
}

async function submittedRule(form: RssRuleFormValues) {
  const { result, setRule } = renderModel();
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

it('omits Clone when the server only supports basic RSS', () => {
  expect(renderModel().result.current.onCloneRule).toBeUndefined();
});

it('refreshes only the submitted session when clone verification fails after reconnect', async () => {
  const { client, result, rerender, cloneRule, setRule } = renderModel(true);
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  let reject!: (error: Error) => void;
  cloneRule.mockReturnValue(new Promise((_, fail) => { reject = fail; }));
  let submission: Promise<void> | undefined;
  await act(async () => {
    submission = result.current.onCloneRule?.('Source', 'Copy');
  });
  rerender(2);
  await act(async () => {
    reject(new Error('Clone missing'));
    await expect(submission).rejects.toThrow('Clone missing');
  });

  expect(cloneRule).toHaveBeenCalledTimes(1);
  expect(cloneRule.mock.calls[0][0]).toEqual({ sourceName: 'Source', cloneName: 'Copy' });
  expect(setRule).not.toHaveBeenCalled();
  expect(invalidate).toHaveBeenCalledWith({ queryKey: buildRSSRulesKey('server', 1) });
  expect(invalidate).not.toHaveBeenCalledWith({ queryKey: buildRSSRulesKey('server', 2) });
  expect(result.current.error).toBeNull();
});
