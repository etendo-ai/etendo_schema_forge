/**
 * "Work in progress" registry: things that must not be thrown away by an automatic reload or a
 * full-page navigation (service-worker update, Vite preload recovery).
 *
 * Two sources: explicit keys registered with {@link beginWork}/{@link endWork} (e.g. the Copilot
 * while it is answering) and the unsaved-changes registry. Module-level on purpose, like
 * `unsavedChanges.js`: the caller (a hook, a bootstrap listener) is far from the work.
 */
import { hasUnsavedChanges } from './unsavedChanges.js';

const activeWork = new Map();

/** Mark `key` as busy. Calls are counted, so two begins need two ends. */
export function beginWork(key) {
  activeWork.set(key, (activeWork.get(key) ?? 0) + 1);
}

/** Release one {@link beginWork} of `key`. Extra calls are ignored. */
export function endWork(key) {
  const count = activeWork.get(key) ?? 0;
  if (count <= 1) activeWork.delete(key);
  else activeWork.set(key, count - 1);
}

/** @returns {boolean} true when something registered work or a form holds unsaved changes. */
export function hasWorkInProgress() {
  return activeWork.size > 0 || hasUnsavedChanges();
}

/** Test helper: forget every registered key. */
export function resetWorkInProgress() {
  activeWork.clear();
}
