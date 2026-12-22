import { normalizeServerUrl } from '@taurent/shared/utils/server-url';
import type { ServerManagerContextType } from './ServerManagerContextType';

export function buildSavedServerUpdate(draft: {
  name: string;
  url: string;
  username: string;
  password: string;
  apiKey?: string;
  useApiKey?: boolean;
  allowInvalidCerts: boolean;
}): Parameters<ServerManagerContextType['updateServer']>[1] | null {
  const name = draft.name.trim();
  const username = draft.useApiKey ? '' : draft.username.trim();
  let url = draft.url.trim();
  if (url.includes('://')) {
    url = normalizeServerUrl(url);
  } else {
    // Preserve scheme-less addresses for the backend's connection fallback.
    while (url.endsWith('/')) url = url.slice(0, -1);
    url = url.replace(/\/api\/v2$/, '');
  }

  if (!name || !url || (!draft.useApiKey && !username)) return null;

  const profile = { name, url, username, allowInvalidCerts: draft.allowInvalidCerts };
  if (draft.useApiKey) {
    return draft.apiKey?.trim()
      ? { ...profile, apiKey: draft.apiKey, rememberPassword: true }
      : profile;
  }
  return draft.password.trim()
    ? { ...profile, password: draft.password, apiKey: null, rememberPassword: true }
    : profile;
}
