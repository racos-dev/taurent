import { describe, expect, it } from 'vitest';
import { buildSavedServerUpdate } from './savedServerUpdate';

const profile = { name: 'Mock', url: 'host:8080', username: 'user', allowInvalidCerts: false };
const draft = { ...profile, password: '' };

describe('buildSavedServerUpdate', () => {
  it('trims profile fields and omits blank credentials', () => {
    expect(buildSavedServerUpdate({
      ...draft, name: ' Mock ', username: ' user ', password: '  ',
    })).toStrictEqual(profile);
    expect(buildSavedServerUpdate({
      ...draft, useApiKey: true, username: '', apiKey: '  ', password: 'ignored',
    })).toStrictEqual({ ...profile, username: '' });
  });

  it('remembers a replacement password verbatim and clears any API key', () => {
    expect(buildSavedServerUpdate({
      ...draft, password: ' mock ', apiKey: 'ignored', allowInvalidCerts: true,
    })).toStrictEqual({
      ...profile, password: ' mock ', apiKey: null, rememberPassword: true, allowInvalidCerts: true,
    });
  });

  it('remembers a replacement API key without username or password credentials', () => {
    expect(buildSavedServerUpdate({
      ...draft, useApiKey: true, apiKey: 'mock', password: 'ignored',
    })).toStrictEqual({ ...profile, username: '', apiKey: 'mock', rememberPassword: true });
  });

  it.each([{ name: ' ' }, { username: ' ' }, { url: ' ' }, { url: 'https://' }, { url: 'file:///path' }])(
    'rejects missing fields and invalid URLs (%o)',
    (fields) => expect(buildSavedServerUpdate({ ...draft, ...fields })).toBeNull(),
  );

  it.each(['host:8080///', 'https://host/proxy/api/v2/'])(
    'leaves normalization of %s to the repository',
    (url) => expect(buildSavedServerUpdate({ ...draft, url: ` ${url} ` })?.url).toBe(url),
  );
});
