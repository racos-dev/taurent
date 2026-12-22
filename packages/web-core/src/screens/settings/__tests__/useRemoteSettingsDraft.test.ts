import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Preferences } from '@taurent/shared';
import { useRemoteSettingsDraft } from '../useRemoteSettingsDraft';

const preferences = { upnp: false, listen_port: 1000, dl_limit: 10 } as Preferences;

function renderDraft() {
  const setPreferences = vi.fn().mockResolvedValue(undefined);
  const initialProps = {
    preferences: preferences as Preferences | null,
    serverId: 'A',
    sessionGeneration: 1,
    sectionKeys: ['connection', 'speed'] as const,
    setPreferences,
  };
  const { result, rerender } = renderHook(useRemoteSettingsDraft, { initialProps });
  const editPort = (port: number) => act(() => result.current.setFieldValue('connection', 'listen_port', port));
  return { result, rerender, initialProps, setPreferences, editPort };
}

describe('useRemoteSettingsDraft', () => {
  it('skips clean saves, keeps edits across refetches and saves only changed fields', async () => {
    const { result, rerender, initialProps, setPreferences, editPort } = renderDraft();
    expect(await result.current.save()).toBe(true);
    expect(setPreferences).not.toHaveBeenCalled();

    editPort(2000);
    rerender({ ...initialProps, preferences: { ...preferences, upnp: true, dl_limit: 20 } });
    expect(result.current.effectivePreferences).toMatchObject({ listen_port: 2000, upnp: true, dl_limit: 20 });
    await act(async () => { expect(await result.current.save()).toBe(true); });
    expect(setPreferences).toHaveBeenCalledWith({ listen_port: 2000 });
    expect(result.current.isDirty).toBe(false);

    editPort(3000);
    act(() => result.current.discard());
    expect(result.current.effectivePreferences?.listen_port).toBe(2000);
    expect(result.current.isDirty).toBe(false);
  });

  it('keeps failed edits for retry and clears errors on edit or discard', async () => {
    const { result, setPreferences, editPort } = renderDraft();
    const error = new Error('Save failed');
    setPreferences.mockRejectedValueOnce(error).mockRejectedValueOnce(error);
    editPort(2000);
    await act(async () => { expect(await result.current.save()).toBe(false); });
    expect(result.current.saveError).toBe(error);
    expect(result.current.isSaving).toBe(false);
    expect(result.current.isDirty).toBe(true);
    editPort(3000);
    expect(result.current.saveError).toBeNull();
    await act(async () => { expect(await result.current.save()).toBe(false); });
    act(() => result.current.discard());
    expect(result.current.saveError).toBeNull();
    expect(result.current.effectivePreferences?.listen_port).toBe(1000);

    editPort(4000);
    await act(async () => { expect(await result.current.save()).toBe(true); });
    expect(setPreferences).toHaveBeenLastCalledWith({ listen_port: 4000 });
    expect(result.current.isDirty).toBe(false);
  });

  it('ignores optimistic data and duplicate saves, retaining edits made while saving', async () => {
    const { result, rerender, initialProps, setPreferences, editPort } = renderDraft();
    editPort(2000);
    let save!: Promise<boolean>;
    act(() => { save = result.current.save(); });
    expect(result.current.isSaving).toBe(true);
    rerender({ ...initialProps, preferences: { ...preferences, listen_port: 2000 } });
    expect(result.current.isDirty).toBe(true);
    editPort(3000);
    await act(async () => {
      expect(await result.current.save()).toBe(false);
      expect(await save).toBe(false);
    });
    expect(setPreferences).toHaveBeenCalledTimes(1);
    expect(result.current.baselineValues.connection?.listen_port).toBe(2000);
    expect(result.current.effectivePreferences?.listen_port).toBe(3000);
    expect(result.current.isDirty).toBe(true);
  });

  it('applies an update that arrived during a save once it settles', async () => {
    const { result, rerender, initialProps, setPreferences, editPort } = renderDraft();
    let finish!: () => void;
    setPreferences.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    editPort(2000);
    let save!: Promise<boolean>;
    act(() => { save = result.current.save(); });
    // Same reference during and after the save, as when the post-save refetch is equal.
    const fresh = { ...preferences, listen_port: 2000, dl_limit: 99 };
    rerender({ ...initialProps, preferences: fresh });
    await act(async () => { finish(); expect(await save).toBe(true); });
    expect(result.current.effectivePreferences).toMatchObject({ listen_port: 2000, dl_limit: 99 });
    expect(result.current.isDirty).toBe(false);
  });

  it.each(['success', 'failure'])('ignores stale %s after switching away and back', async (outcome) => {
    const { result, rerender, initialProps, setPreferences, editPort } = renderDraft();
    if (outcome === 'failure') setPreferences.mockRejectedValueOnce(new Error('Old failure'));
    editPort(2000);
    let save!: Promise<boolean>;
    act(() => { save = result.current.save(); });
    rerender({ ...initialProps, serverId: 'B', preferences: null });
    expect(result.current.isSaving).toBe(false);
    expect(result.current.isDirty).toBe(false);
    expect(result.current.stagedValues).toEqual({});
    void result.current.save();
    expect(setPreferences).toHaveBeenCalledTimes(1);
    rerender(initialProps);
    editPort(3000);
    await act(async () => { expect(await save).toBe(false); });
    expect(result.current.saveError).toBeNull();
    expect(result.current.baselineValues.connection?.listen_port).toBe(1000);
    expect(result.current.effectivePreferences?.listen_port).toBe(3000);
  });
});
