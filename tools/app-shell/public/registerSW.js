// Replaces the registerSW.js that vite-plugin-pwa generates: the plugin skips emitting its own file
// when this one exists in publicDir, but still injects the <script src="/registerSW.js"> tag.
// Same registration as the generated script (/sw.js, scope /, on window load), but a failed
// register() is handled: a browser timeout starting the SW (AbortError) is retried once after
// 30 s, and nothing leaks as an unhandled rejection into RUM. Any other error is not retried.
// Not logged on purpose: the RUM SDK forwards console errors and would bring the noise back.
// Plain ES5, no modules: it is served as is.
//
// Keep in sync with vite.config.js: if the plugin's base, scope or filename change, update the
// URL and scope below. After upgrading vite-plugin-pwa, run `node --test test/pwa.test.js`
// (it builds and checks that dist/registerSW.js is this file; CI does not run it).
//
// follow-up: Report service worker registration failures as an explicit RUM signal
(function () {
  if (!('serviceWorker' in navigator)) return;
  var RETRY_DELAY_MS = 30000;
  function register(attempt) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function (err) {
      var name = err && err.name;
      if (attempt === 0 && (name === 'AbortError' || name === 'TimeoutError')) {
        setTimeout(function () { register(1); }, RETRY_DELAY_MS);
      }
    });
  }
  window.addEventListener('load', function () { register(0); });
})();
