/**
 * ETP-6247 — ask a header DEPENDENT selector (EntityForm's `DependentSelect`, a `type: 'dependent'`
 * field with `dependsOn`) to re-read its options although its parent value did not change.
 *
 * `DependentSelect` fetches its options when the parent value changes. A window that changes the
 * server side of those options right after the parent was picked (remittance: picking an older Bank
 * account sets up its remittance types, `prepareRemittanceAccount`) needs the list read again once that
 * is done, or the user sees the empty list the first request got. The window dispatches this event
 * with the dependent field's key; every mounted `DependentSelect` for that key refetches. Nothing else
 * listens, so a window that never dispatches it sees no change.
 *
 * A plain module: no React, no `@/` import, loadable by `node --test`.
 */
export const DEPENDENT_SELECTOR_REFRESH_EVENT = 'sf:dependent-selector-refresh';

/** Dispatches the refresh for the dependent field `fieldKey` (a contract field key, e.g. `remittanceType`). */
export function requestDependentSelectorRefresh(fieldKey) {
  if (typeof window === 'undefined' || !fieldKey) return;
  window.dispatchEvent(new CustomEvent(DEPENDENT_SELECTOR_REFRESH_EVENT, { detail: { field: fieldKey } }));
}
