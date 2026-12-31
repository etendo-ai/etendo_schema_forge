// ETP-6441 — a truncated or undecodable chunk makes a dynamic import fail with a TypeError nobody
// handles. Vite fires `vite:preloadError` for it: reload once per session to fetch it again.
import { readFeatureFlag, SAFE_SW_UPDATE } from './flags/index.js';
import { hasWorkInProgress } from './workInProgress.js';

const RELOAD_FLAG = 'vite-preload-reloaded';

export function installVitePreloadRecovery(target = window) {
  const onPreloadError = (event) => {
    // safe-sw-update: never reload under work in progress (Copilot answering, unsaved changes).
    // The flag stays unset, so a later error can still recover once the work is done.
    if (readFeatureFlag(SAFE_SW_UPDATE) && hasWorkInProgress()) return;
    try {
      if (target.sessionStorage.getItem(RELOAD_FLAG)) return;
      target.sessionStorage.setItem(RELOAD_FLAG, '1');
    } catch {
      return; // no storage, no way to bound the reloads: do not risk a loop
    }
    // preventDefault() makes Vite's import() resolve `undefined` instead of rejecting, so every
    // lazy component must be built with lazyWithPreloadRecovery (see lazyWithPreloadRecovery.js).
    event.preventDefault?.();
    target.location.reload();
  };
  target.addEventListener('vite:preloadError', onPreloadError);
  return () => target.removeEventListener('vite:preloadError', onPreloadError);
}
