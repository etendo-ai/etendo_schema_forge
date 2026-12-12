import { useAuth } from '@/auth/AuthContext.jsx';

// Same literal useCapabilitiesSafe.js matches (AuthContext.jsx in schema_forge_core).
const NO_AUTH_PROVIDER_MESSAGE = 'useAuth must be used within AuthProvider';

/**
 * ETP-6654 — whether the access maps (`capabilities`, `windowAccess`) have been fetched for this
 * session. `capabilities` alone cannot say it: `{}` is both "not loaded yet" and "loaded, and this
 * role has none". A list that is already seeded with static columns on its first render must not
 * drop a restored filter on a gated column while the answer is still unknown.
 *
 * Reads `accessLoaded` off `useAuth()` (exposed by `AuthProvider`, ETP-5189). Only an explicit
 * `false` means "still loading": a missing flag (no `AuthProvider`, a test double) counts as loaded,
 * which keeps the fail-closed behaviour of `useCapabilitiesSafe()` for those callers.
 *
 * @returns {boolean}
 */
export function useAccessLoadedSafe() {
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- see useCapabilitiesSafe.js
    return useAuth().accessLoaded !== false;
  } catch (err) {
    if (err instanceof Error && err.message === NO_AUTH_PROVIDER_MESSAGE) return true;
    throw err;
  }
}
