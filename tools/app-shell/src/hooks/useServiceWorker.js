import { useEffect, useCallback, useRef } from 'react';
import { readFeatureFlag, SAFE_SW_UPDATE } from '../lib/flags/index.js';
import { hasWorkInProgress } from '../lib/workInProgress.js';

export async function clearServiceWorkerStateAndReload() {
  try {
    if ('caches' in window) {
      const cacheNames = await caches.keys();
      await Promise.all(cacheNames.map((name) => caches.delete(name)));
    }
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await reg.unregister();
    }
  } finally {
    window.location.reload();
  }
}

/**
 * Ask the browser to check for a newer service worker. getRegistration() and
 * update() can reject — e.g. a TypeError when the registration was uninstalled
 * after the update was scheduled (clearServiceWorkerStateAndReload or another
 * tab unregistered it, site data cleared, browser eviction). That is a benign
 * race: there is nothing to update and the next route change / tab focus
 * retries, so swallow it instead of leaking an unhandled rejection into RUM.
 * Deliberately not logged: the RUM SDK forwards console errors, which would
 * bring the noise back.
 */
function requestServiceWorkerUpdate() {
  const sw = navigator.serviceWorker;
  if (!sw) return Promise.resolve();
  return Promise.resolve()
    .then(() => sw.getRegistration())
    .then((reg) => reg?.update())
    .catch(() => {});
}

/**
 * True when focus is in an editable control (text input, textarea, select, or
 * a contentEditable region). Used to avoid reloading the page out from under a
 * user who is mid-typing — a reload would discard their input and steal focus.
 */
function isUserEditing() {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    el.isContentEditable === true
  );
}

/**
 * Hook to manage service worker updates.
 *
 * Registration is not done here: vite-plugin-pwa (injectRegister:'auto') injects
 * a <script src="/registerSW.js"> tag in the built HTML (autoUpdate mode with
 * skipWaiting + clientsClaim). That script is public/registerSW.js, which replaces
 * the generated one and handles a failed registration (one retry on a start
 * timeout, nothing leaks as an unhandled rejection). This hook only:
 * - Listens for SW controller changes (new version activated)
 * - Notifies via onUpdateAvailable when a new SW takes over
 * - Checks for updates on tab focus and route changes
 * - Provides clearCacheAndReload as a last-resort escape hatch
 */
export function useServiceWorker({ onUpdateAvailable } = {}) {
  const onUpdateRef = useRef(onUpdateAvailable);
  onUpdateRef.current = onUpdateAvailable;
  // safe-sw-update: a new version took over and has not been loaded yet.
  const pendingUpdateRef = useRef(false);
  const navigatingAwayRef = useRef(false);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    // Whether a SW already controlled this page when the hook mounted. On the
    // very first visit the page loads uncontrolled and the freshly-installed SW
    // claims it (clientsClaim) — that first 'controllerchange' carries no newer
    // assets, so reloading would only destroy in-progress input for nothing.
    const hadControllerAtMount = !!navigator.serviceWorker.controller;

    // When autoUpdate + skipWaiting + clientsClaim are active, a new SW
    // activates and claims clients immediately, firing 'controllerchange' on
    // every client. We reload to pick up new assets — but never on top of a
    // user who is mid-typing (see isUserEditing / pendingReload below).
    let reloading = false;
    let pendingReload = false;
    // Set when a full-page redirect (e.g. post-login window.location.href) is
    // about to happen — see 'etendo-go:navigating' below. A reload() here would
    // race that pending navigation and can win, silently canceling it (ETP-4425).
    let navigatingAway = false;

    function doReload() {
      if (reloading) return;
      reloading = true;
      onUpdateRef.current?.();
      window.location.reload();
    }

    function handleControllerChange() {
      // Guard 1: first-install claim — nothing newer to load, skip the reload.
      if (!hadControllerAtMount) return;
      // safe-sw-update: never reload by ourselves. The new SW already controls the page; the new
      // version is loaded by applyPendingUpdate() on the user's next screen change.
      if (readFeatureFlag(SAFE_SW_UPDATE)) {
        pendingUpdateRef.current = true;
        return;
      }
      // Guard 2: a genuine update arrived. If the user is editing, defer the
      // reload so we don't wipe their input or steal focus. The new SW already
      // controls the page, so fresh assets are served on their next navigation
      // regardless; we flush the deferred reload once focus leaves the field.
      if (isUserEditing()) {
        pendingReload = true;
        return;
      }
      // Guard 3: a full-page navigation is already in flight (e.g. post-login
      // redirect). The new SW already controls the page, so the destination
      // page loads fresh assets on its own — reloading now would only race
      // and potentially cancel that navigation.
      if (navigatingAway) return;
      doReload();
    }

    function handleNavigatingAway() {
      navigatingAway = true;
      navigatingAwayRef.current = true;
    }

    // Flush a deferred reload once the user stops editing. focusout fires before
    // focus settles on the next element, so re-check on the next tick: if focus
    // moved to another editable control we keep waiting, otherwise we reload.
    function handleFocusOut() {
      if (!pendingReload) return;
      setTimeout(() => {
        if (pendingReload && !isUserEditing()) {
          doReload();
        }
      }, 0);
    }

    navigator.serviceWorker.addEventListener(
      'controllerchange',
      handleControllerChange,
    );
    document.addEventListener('focusout', handleFocusOut);
    // Dispatched by @etendo-ai/etendo-go-core's OnboardingFlow right
    // before a post-login window.location.href redirect (see Guard 3 above).
    window.addEventListener('etendo-go:navigating', handleNavigatingAway);

    // Poll for updates when the tab regains focus
    function handleVisibilityChange() {
      if (document.visibilityState === 'visible') {
        requestServiceWorkerUpdate();
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      navigator.serviceWorker.removeEventListener(
        'controllerchange',
        handleControllerChange,
      );
      document.removeEventListener('focusout', handleFocusOut);
      window.removeEventListener('etendo-go:navigating', handleNavigatingAway);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  /** Delete every cache entry and unregister the SW, then reload */
  const clearCacheAndReload = useCallback(() => clearServiceWorkerStateAndReload(), []);

  /** Manually trigger an update check (useful on route changes) */
  const checkForUpdate = useCallback(() => requestServiceWorkerUpdate(), []);

  /**
   * safe-sw-update: call after a user-initiated route change. When a new version is pending and
   * nothing is in progress (Copilot answering, unsaved changes), reload the page on the URL the
   * user just reached, so it loads with the new assets. Returns whether it navigated.
   */
  const applyPendingUpdate = useCallback(() => {
    if (!pendingUpdateRef.current || navigatingAwayRef.current) return false;
    if (!readFeatureFlag(SAFE_SW_UPDATE) || hasWorkInProgress()) return false;
    pendingUpdateRef.current = false;
    navigatingAwayRef.current = true;
    onUpdateRef.current?.();
    window.location.assign(window.location.href);
    return true;
  }, []);

  return { clearCacheAndReload, checkForUpdate, applyPendingUpdate };
}
