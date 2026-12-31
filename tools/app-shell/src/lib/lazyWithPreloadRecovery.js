import { lazy } from 'react';

// When `vite:preloadError` is prevented (vitePreloadRecovery.js does so right before reloading),
// Vite makes the dynamic import resolve to `undefined` instead of rejecting. A lazy component
// would then read `.default` of `undefined` and throw a TypeError while the reload is in flight.
// Keep Suspense pending until the reload navigates instead.
//
// Only `undefined`/`null` is held back: a module without `default` is a real bug and must surface.
// Caveat: if another listener ever prevents the event WITHOUT reloading, the view would stay on
// its Suspense fallback forever.
const pending = () => new Promise(() => {});

export function resolveLazyModule(mod) {
  return mod ?? pending();
}

export function lazyWithPreloadRecovery(factory) {
  return lazy(() => factory().then(resolveLazyModule));
}
