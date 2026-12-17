// @covers tools/app-shell/src/windows/custom/fiscal-config/fiscalConfigCache.js
//
// Unit tests of the module-level cache of the last fiscal configuration loaded per key. The key
// (NEO base + organization) is built by useFiscalConfig; what the hook does with the cache is
// covered in useFiscalConfig.vitest.js. These tests pin the cache's own contract: per-key
// entries, the epoch that keeps a stale read from writing back, and the session-identity clear.

import {
  clearFiscalConfigCache,
  fiscalConfigCacheEpoch,
  rememberFiscalConfig,
  rememberedFiscalConfig,
  syncFiscalConfigCacheWithSession,
} from '../fiscalConfigCache.js';

const SESSION = {
  username: 'ana',
  clientId: 'CLIENT-1',
  selectedRole: { id: 'ROLE-1' },
  token: 'tok-1',
};

const KEY_A = '/sws/neo|ORG-A';
const KEY_B = '/sws/neo|ORG-B';

function remember(key, value) {
  rememberFiscalConfig(key, value, fiscalConfigCacheEpoch());
}

describe('fiscalConfigCache', () => {
  beforeEach(() => {
    // Start every test from the same known session, with nothing remembered.
    syncFiscalConfigCacheWithSession(SESSION);
    clearFiscalConfigCache();
  });

  describe('entries per key', () => {
    it('returns what was remembered under the same key', () => {
      const value = { profile: 'tbai', records: [{ id: 'T1' }] };
      remember(KEY_A, value);
      expect(rememberedFiscalConfig(KEY_A)).toBe(value);
    });

    it('keeps entries of different keys apart (one organization never sees another one)', () => {
      remember(KEY_A, { org: 'A' });
      remember(KEY_B, { org: 'B' });
      expect(rememberedFiscalConfig(KEY_A)).toEqual({ org: 'A' });
      expect(rememberedFiscalConfig(KEY_B)).toEqual({ org: 'B' });
    });

    it('returns undefined for a key never remembered', () => {
      expect(rememberedFiscalConfig(KEY_A)).toBeUndefined();
    });

    it('overwrites the entry of a key with the latest value', () => {
      remember(KEY_A, { v: 1 });
      remember(KEY_A, { v: 2 });
      expect(rememberedFiscalConfig(KEY_A)).toEqual({ v: 2 });
    });

    it.each([[null], [undefined], ['']])('never returns a configuration for an empty key (%s), even after remembering under it', (key) => {
      remember(key, { v: 1 });
      expect(rememberedFiscalConfig(key)).toBeUndefined();
    });
  });

  describe('clearFiscalConfigCache', () => {
    it('forgets every remembered configuration', () => {
      remember(KEY_A, { org: 'A' });
      remember(KEY_B, { org: 'B' });
      clearFiscalConfigCache();
      expect(rememberedFiscalConfig(KEY_A)).toBeUndefined();
      expect(rememberedFiscalConfig(KEY_B)).toBeUndefined();
    });

    it('moves the epoch forward', () => {
      const before = fiscalConfigCacheEpoch();
      clearFiscalConfigCache();
      expect(fiscalConfigCacheEpoch()).not.toBe(before);
    });
  });

  describe('a late answer from a read started before a clear', () => {
    it('is not written back', () => {
      const startedAt = fiscalConfigCacheEpoch();
      clearFiscalConfigCache(); // e.g. logout while the read is in flight
      rememberFiscalConfig(KEY_A, { stale: true }, startedAt);
      expect(rememberedFiscalConfig(KEY_A)).toBeUndefined();
    });

    it('does not overwrite what a newer read stored after the clear', () => {
      const oldRead = fiscalConfigCacheEpoch();
      clearFiscalConfigCache();
      const newRead = fiscalConfigCacheEpoch();
      rememberFiscalConfig(KEY_A, { fresh: true }, newRead);
      rememberFiscalConfig(KEY_A, { stale: true }, oldRead);
      expect(rememberedFiscalConfig(KEY_A)).toEqual({ fresh: true });
    });

    it('a read started after the last clear is stored', () => {
      clearFiscalConfigCache();
      rememberFiscalConfig(KEY_A, { ok: true }, fiscalConfigCacheEpoch());
      expect(rememberedFiscalConfig(KEY_A)).toEqual({ ok: true });
    });
  });

  describe('syncFiscalConfigCacheWithSession', () => {
    it.each([
      ['another user', { ...SESSION, username: 'bob' }],
      ['another client', { ...SESSION, clientId: 'CLIENT-2' }],
      ['another role', { ...SESSION, selectedRole: { id: 'ROLE-2' } }],
      ['a logout (null session)', null],
    ])('clears the cache on %s', (_label, next) => {
      remember(KEY_A, { org: 'A' });
      syncFiscalConfigCacheWithSession(next);
      expect(rememberedFiscalConfig(KEY_A)).toBeUndefined();
    });

    it('a read started before the session change is not written back', () => {
      const startedAt = fiscalConfigCacheEpoch();
      syncFiscalConfigCacheWithSession({ ...SESSION, username: 'bob' });
      rememberFiscalConfig(KEY_A, { stale: true }, startedAt);
      expect(rememberedFiscalConfig(KEY_A)).toBeUndefined();
    });

    it('keeps the cache when the same identity is published again (token rotation)', () => {
      remember(KEY_A, { org: 'A' });
      const epoch = fiscalConfigCacheEpoch();
      syncFiscalConfigCacheWithSession({ ...SESSION, token: 'tok-2' });
      expect(rememberedFiscalConfig(KEY_A)).toEqual({ org: 'A' });
      expect(fiscalConfigCacheEpoch()).toBe(epoch);
    });

    it('keeps the cache when only the organization changes (the organization is in the key)', () => {
      remember(KEY_A, { org: 'A' });
      syncFiscalConfigCacheWithSession({ ...SESSION, selectedOrg: { id: 'ORG-B' } });
      expect(rememberedFiscalConfig(KEY_A)).toEqual({ org: 'A' });
    });

    it('clears only once for repeated publications of the new identity', () => {
      syncFiscalConfigCacheWithSession({ ...SESSION, username: 'bob' });
      remember(KEY_A, { org: 'A' });
      syncFiscalConfigCacheWithSession({ ...SESSION, username: 'bob' });
      expect(rememberedFiscalConfig(KEY_A)).toEqual({ org: 'A' });
    });
  });
});
