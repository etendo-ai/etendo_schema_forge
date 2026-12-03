/**
 * Turns clicks on `data-report-action` elements inside a rendered report
 * document (the preview iframe) into the `postMessage` the report viewer
 * already listens for. Report templates must not use inline `on*` handlers:
 * the app's CSP (`script-src-attr`) blocks them. Plain module (no JSX, no `@/`
 * imports) so `node --test` can load it.
 */
export const REPORT_ACTION_TYPES = Object.freeze([
  'aging-drilldown',
  'trial-balance-drilldown',
  'gl-entry-drilldown',
  'navigate-invoice',
]);

const MARK = '__reportActionBridge';

/**
 * @param {Document} doc the report document (iframe contentDocument)
 * @param {Window} [targetWindow] the app window that owns the `message` listener
 * @returns {() => void} detach function
 */
export function attachReportActionBridge(doc, targetWindow = window) {
  if (!doc) return () => {};
  if (doc[MARK]) return doc[MARK];
  const onClick = (event) => {
    const el = event.target?.closest?.('[data-report-action]');
    if (!el) return;
    const { reportAction, ...payload } = el.dataset;
    if (!REPORT_ACTION_TYPES.includes(reportAction)) return;
    targetWindow.postMessage({ type: reportAction, ...payload }, targetWindow.location.origin);
  };
  doc.addEventListener('click', onClick);
  const detach = () => {
    doc.removeEventListener('click', onClick);
    delete doc[MARK];
  };
  doc[MARK] = detach;
  return detach;
}
