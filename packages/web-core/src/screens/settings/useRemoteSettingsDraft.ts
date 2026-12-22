import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Preferences } from '@taurent/shared';
import {
  type RemoteSettingsSectionKey,
  REMOTE_SETTINGS_SECTIONS,
  getDirtyFieldKeys,
} from '@taurent/shared/settings';

export type RemoteSettingsSnapshots = Partial<Record<RemoteSettingsSectionKey, Record<string, unknown>>>;

interface UseRemoteSettingsDraftOptions {
  preferences: Preferences | null;
  serverId: string | null;
  sessionGeneration: number;
  sectionKeys: readonly RemoteSettingsSectionKey[];
  setPreferences: (updates: Record<string, unknown>) => Promise<unknown>;
}

function buildRemoteSettingsSnapshots(
  preferences: Preferences,
  sectionKeys: readonly RemoteSettingsSectionKey[],
): RemoteSettingsSnapshots {
  const snapshots: RemoteSettingsSnapshots = {};
  for (const section of sectionKeys) {
    const snapshot: Record<string, unknown> = {};
    for (const field of REMOTE_SETTINGS_SECTIONS[section].desktopFields) {
      snapshot[field.key] = preferences[field.key];
    }
    snapshots[section] = snapshot;
  }
  return snapshots;
}

export function useRemoteSettingsDraft({
  preferences,
  serverId,
  sessionGeneration,
  sectionKeys,
  setPreferences,
}: UseRemoteSettingsDraftOptions) {
  const [{ baselineValues, stagedValues }, setDraft] = useState<{
    baselineValues: RemoteSettingsSnapshots;
    stagedValues: RemoteSettingsSnapshots;
  }>({ baselineValues: {}, stagedValues: {} });
  const [saveError, setSaveError] = useState<unknown>(null);
  const [isSaving, setIsSaving] = useState(false);
  const pending = useRef<{ edited: boolean } | null>(null);

  useLayoutEffect(() => {
    setDraft({ baselineValues: {}, stagedValues: {} });
    setSaveError(null);
    setIsSaving(false);
    return () => { pending.current = null; };
  }, [serverId, sessionGeneration]);

  useLayoutEffect(() => {
    // The mutation writes optimistic preferences before the server accepts them.
    if (!preferences || pending.current) return;

    const snapshots = buildRemoteSettingsSnapshots(preferences, sectionKeys);
    setDraft((previous) => {
      const staged = { ...snapshots };
      for (const section of sectionKeys) {
        const values = previous.stagedValues[section];
        if (!values) continue;
        const dirty = getDirtyFieldKeys(values, previous.baselineValues[section]);
        if (dirty.length) {
          const merged = { ...snapshots[section] };
          for (const key of dirty) merged[key] = values[key];
          staged[section] = merged;
        }
      }
      return { baselineValues: snapshots, stagedValues: staged };
    });
  }, [preferences, sectionKeys, serverId, sessionGeneration, isSaving]);

  const setFieldValue = useCallback((section: RemoteSettingsSectionKey, key: string, value: unknown) => {
    if (pending.current) pending.current.edited = true;
    setSaveError(null);
    setDraft((previous) => ({
      ...previous,
      stagedValues: {
        ...previous.stagedValues,
        [section]: { ...previous.stagedValues[section], [key]: value },
      },
    }));
  }, []);

  const dirtyKeys = useMemo(() => {
    const result: Partial<Record<RemoteSettingsSectionKey, string[]>> = {};
    for (const section of sectionKeys) {
      result[section] = getDirtyFieldKeys(stagedValues[section], baselineValues[section]);
    }
    return result;
  }, [baselineValues, sectionKeys, stagedValues]);

  const isDirty = Object.values(dirtyKeys).some((keys) => keys.length > 0);

  // True means the caller can safely close the settings window.
  const save = async (): Promise<boolean> => {
    if (pending.current) return false;
    if (!isDirty) return true;

    const updates: Record<string, unknown> = {};
    for (const section of sectionKeys) {
      for (const key of dirtyKeys[section] ?? []) {
        updates[key] = stagedValues[section]?.[key];
      }
    }

    const request = { edited: false };
    pending.current = request;
    setIsSaving(true);
    setSaveError(null);
    try {
      await setPreferences(updates);
      if (pending.current !== request) return false;
      setDraft((current) => ({ ...current, baselineValues: stagedValues }));
      return !request.edited;
    } catch (error) {
      if (pending.current === request) setSaveError(error);
      return false;
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setIsSaving(false);
      }
    }
  };

  const discard = useCallback(() => {
    setDraft((current) => ({ ...current, stagedValues: current.baselineValues }));
    setSaveError(null);
  }, []);

  const effectivePreferences = useMemo((): Preferences | null => {
    if (!preferences) return null;
    return Object.assign({ ...preferences }, ...Object.values(stagedValues));
  }, [preferences, stagedValues]);

  return {
    baselineValues,
    stagedValues,
    dirtyKeys,
    isDirty,
    effectivePreferences,
    setFieldValue,
    save,
    isSaving,
    saveError,
    discard,
  };
}
