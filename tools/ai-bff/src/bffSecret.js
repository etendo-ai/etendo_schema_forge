import { log } from './log.js';

/**
 * The shared secret of the core endpoints only this BFF may call (`/roadmap` and `/code-search`, which return
 * internal knowledge). The user's own credential is also the browser's, so on its own it would let any
 * customer call them directly: the core also requires this secret, which the browser never has
 * (core env `ETGO_SUPPORT_BFF_SECRET`, same value here). Never logged, never part of a tool result.
 */
export const BFF_SECRET_HEADER = 'X-Support-Bff-Secret';

let warned = false;

/** `{ 'X-Support-Bff-Secret': value }`, or null (and one warning, without any value) when the env var is not set. */
export function bffSecretHeaders(secret = process.env.ETGO_SUPPORT_BFF_SECRET) {
  if (typeof secret === 'string' && secret.trim()) return { [BFF_SECRET_HEADER]: secret.trim() };
  if (!warned) {
    warned = true;
    log('warn', 'ETGO_SUPPORT_BFF_SECRET is not set: the roadmap and code-search tools are unavailable');
  }
  return null;
}

/** For tests. */
export function resetBffSecretWarning() { warned = false; }
