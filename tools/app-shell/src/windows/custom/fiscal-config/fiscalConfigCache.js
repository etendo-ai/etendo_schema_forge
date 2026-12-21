/**
 * ETP-6759 — the last fiscal configuration loaded per NEO base + organization (see
 * `useFiscalConfig`). It lives in its own module so `App.jsx` can clear it on a session change
 * without pulling the fiscal configuration window into the entry bundle.
 */
const lastLoaded = new Map();
// Bumped by every clear: a read that started before it belongs to the previous session and must
// not put its records back when it lands.
let epoch = 0;
let sessionIdentity;

/** The moment a read starts; hand it back to `rememberFiscalConfig`. */
export const fiscalConfigCacheEpoch = () => epoch;

export const rememberedFiscalConfig = (key) => (key ? lastLoaded.get(key) : undefined);

/** Stores `value` under `key`, unless the cache was cleared after `sinceEpoch`. */
export function rememberFiscalConfig(key, value, sinceEpoch) {
  if (key && sinceEpoch === epoch) lastLoaded.set(key, value);
}

/** Forgets every remembered configuration. */
export function clearFiscalConfigCache() {
  epoch += 1;
  lastLoaded.clear();
}

/**
 * Forgets every remembered configuration when the session passes to another user, client or role
 * (a logout included). A token rotation keeps the same identity, and an organization switch needs
 * nothing: the organization is part of the key.
 *
 * @param {object|null} session the session just published by AuthProvider
 */
export function syncFiscalConfigCacheWithSession(session) {
  const identity = JSON.stringify([
    session?.username || null, session?.clientId || null, session?.selectedRole?.id ?? null,
  ]);
  if (identity === sessionIdentity) return;
  sessionIdentity = identity;
  clearFiscalConfigCache();
}
