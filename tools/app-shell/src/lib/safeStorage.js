/**
 * Safe access to `localStorage` (ETP-6961, Datadog `etendo-go-web` ReferenceError).
 *
 * Some WebViews, restricted modes and non-window contexts have no `localStorage`, or throw
 * `SecurityError` when it is read. A bare `localStorage` reference then throws `ReferenceError`.
 * Storage is always optional: every helper degrades to a fallback / `false` and never throws.
 * Never use the bare identifier elsewhere in app-shell; go through these helpers.
 *
 * follow-up: Migrate remaining guarded localStorage sites in app-shell and add a guardrail
 * follow-up: Guard bare localStorage access in schema_forge_core onboarding and sheet
 */

/** The storage object, or `null` when it is missing, blocked or not a Storage. */
export function getLocalStorage() {
  try {
    const storage = globalThis.localStorage;
    return storage && typeof storage.getItem === 'function' ? storage : null;
  } catch {
    return null;
  }
}

/** Value stored under `key`, or `fallback` when absent or storage is unavailable. */
export function safeGetItem(key, fallback = null) {
  try {
    const value = getLocalStorage()?.getItem(key);
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

/** Writes `value`; returns `true` on success, `false` when storage is missing or rejects it. */
export function safeSetItem(key, value) {
  try {
    const storage = getLocalStorage();
    if (!storage) return false;
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** Removes `key`; returns `true` on success, `false` when storage is missing or throws. */
export function safeRemoveItem(key) {
  try {
    const storage = getLocalStorage();
    if (!storage) return false;
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** Parsed JSON under `key`, or `fallback` when absent, invalid or storage is unavailable. */
export function safeGetJSON(key, fallback = null) {
  const raw = safeGetItem(key);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/** Stores `value` as JSON; returns `true` on success, `false` otherwise. */
export function safeSetJSON(key, value) {
  try {
    const serialized = JSON.stringify(value);
    return serialized === undefined ? false : safeSetItem(key, serialized);
  } catch {
    return false;
  }
}
