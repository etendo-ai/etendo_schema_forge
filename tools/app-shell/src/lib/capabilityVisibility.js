/**
 * ETP-4520 — Resolves whether a `visibleWhenCapability`-gated field/column/pill
 * should render, given the `capabilities` map from `useAuth()`
 * (`@etendo-ai/app-shell-core/auth`, populated via the SFWindowAccessMap
 * webhook — see `App.jsx`'s `fetchWindowAccess`).
 *
 * Plain function (not a hook) so callers can pull `capabilities` once via
 * `useCapabilitiesSafe()` (`@/hooks/useCapabilitiesSafe.js`) at the top of the
 * component and gate as many entries as needed per render, without violating
 * the rules of hooks (`useHasCapability` can't be called a variable number of
 * times). Kept dependency-free (no `@/` imports) so it can be covered by a
 * plain `node --test` unit test alongside this repo's other `src/lib/`
 * helpers — the hook counterpart lives separately for that reason.
 *
 * - No `key` → opt-in feature, default visible (`true`).
 * - `key` present → fails CLOSED: only an explicit `capabilities[key] === true`
 *   is visible. An unloaded map ({}) or a missing/falsy key both resolve
 *   `false`, matching `useHasCapability`'s fail-closed contract.
 *
 * @param {Record<string, boolean>|null|undefined} capabilities
 * @param {string|null|undefined} key
 * @returns {boolean}
 */
export function isCapabilityVisible(capabilities, key) {
  if (!key) return true;
  return capabilities?.[key] === true;
}

/**
 * ETP-5684 — the capability that gates every accounting surface (posting
 * status and posting actions). Served by `SFWindowAccessMap` as
 * `capabilities.showAccountingFields`, derived from `AD_Role.EM_ETGO_Show_Acct_Fields`.
 */
export const ACCOUNTING_CAPABILITY = 'showAccountingFields';

/**
 * ETP-5889 — the capability that switches on the Product window's Movements tab. Served by
 * `SFWindowAccessMap` as `capabilities.productMovements`: the backend evaluates the per-account feature
 * flag `product-movements-tab` and the browser never does, so both ends always agree. Fails closed.
 */
export const PRODUCT_MOVEMENTS_CAPABILITY = 'productMovements';

/**
 * ETP-6049 — the capability that switches on the Invoice Inbox (menu entry and page). Served by
 * `SFWindowAccessMap` as `capabilities.invoiceInbox`: the backend evaluates the per-account feature
 * flag `invoice-inbox` (the same evaluator that gates the upload endpoint) and the browser never
 * does. Fails closed. The menu item reads the same key through `menu.json` → `"capability"`.
 */
export const INVOICE_INBOX_CAPABILITY = 'invoiceInbox';

/**
 * Epic ETP-3504 (11-26) — unified help and support: the Copilot is the one help & support window
 * (support answered by ValerIA, "Ayuda y soporte" opens it, no floating bubbles, survey in the chat).
 * Served by `SFWindowAccessMap` as `capabilities.unifiedSupportCopilot`: the backend evaluates the
 * per-account feature flag `unified-support-copilot` and the browser never does. Fails closed (off =
 * everything as before). The AI agent chat is always on (GA, ETP-6424), so this is the only gate.
 */
export const UNIFIED_SUPPORT_CAPABILITY = 'unifiedSupportCopilot';

/**
 * Epic ETP-3504 (11-30, F4) — native support: the Copilot answers support itself and sends the user's
 * files to the support ticket. Served by `SFWindowAccessMap` as `capabilities.copilotNativeSupport`
 * (`SupportFeatureFlags.copilotNativeSupport`: unified AND native); the browser only uses it to offer
 * attaching files to the agent chat. Fails closed.
 */
export const COPILOT_NATIVE_SUPPORT_CAPABILITY = 'copilotNativeSupport';

/**
 * ETP-6148 — the capability that switches on SEPA remittances: the Remittance menu entry and page,
 * and the SEPA mandate section of a contact. (There is no per-account switch: Bank accounts get the
 * remittance payment methods when they are created, server-side.) Served by
 * `SFWindowAccessMap` as `capabilities.sepaRemittances`: the backend evaluates the per-account
 * feature flag `sepa-remittances` (the same evaluator that gates the remittance handlers) and the
 * browser never does. Fails closed.
 */
export const SEPA_REMITTANCES_CAPABILITY = 'sepaRemittances';

/**
 * ETP-6284 — the capability that switches on purchase-invoice imports with DUA: the DUA and
 * import-taxes cards of the SIF tab, the deferred-VAT check and the Confirm of an import invoice
 * without lines. Served by `SFWindowAccessMap` as `capabilities.siiImportDua`: the backend
 * evaluates the per-account feature flag `sii-import-dua` (the same evaluator that gates the tax
 * line writes and `siiDeferredVat`) and the browser never does. Fails closed.
 */
export const SII_IMPORT_DUA_CAPABILITY = 'siiImportDua';

/**
 * ETP-6365 — the capability that switches on the redesigned Currency Conversion window (manual
 * rates, "Vigentes hoy", grouped history). Served by `SFWindowAccessMap` as
 * `capabilities.currencyConversionV2`: the backend evaluates the per-account feature flag
 * `currency-conversion-v2` (the same evaluator that gates the manual rate writes) and the browser
 * never does. Fails closed: off, the `conversion-rates` route renders the generated read-only window.
 */
export const CURRENCY_CONVERSION_V2_CAPABILITY = 'currencyConversionV2';

/**
 * ETP-6618 — the capability that opens the Tax Report's interactive view (`DynamicTaxView`). Served by
 * `SFWindowAccessMap` as `capabilities.dynamicTaxReport`: the backend evaluates the per-account feature flag
 * `dynamic-tax-report` (the same evaluator that makes the handler answer the view and the MCP advertise its
 * parameters), and the browser never does. Fails closed: off, the Tax Report opens in the classic viewer.
 */
export const DYNAMIC_TAX_REPORT_CAPABILITY = 'dynamicTaxReport';

/**
 * ETP-6589 — the capability that switches on custom fields: the Settings › Custom fields entry and page
 * (together with `isAdminOrClientAdmin`), and later the record tab and the grid columns. Served by
 * `SFWindowAccessMap` as `capabilities.customFields`: the backend evaluates the per-account feature flag
 * `custom-fields` (`CustomFieldsFlag`, the same evaluator that gates the `attribute-definition` spec) and
 * the browser never does. Fails closed.
 */
export const CUSTOM_FIELDS_CAPABILITY = 'customFields';

/**
 * The capability axes of one menu.json item (ETP-4513 + ETP-6365):
 * - `"capability": "<key>"` shows the item only when `capabilities[key] === true` (fails CLOSED:
 *   a null / not-yet-loaded map hides it). It may also be a list, `["<key>", "<key>"]` (ETP-6589):
 *   the item shows only when EVERY key is `true` — a flag capability plus `isAdminOrClientAdmin`;
 * - `"hideWhenCapability": "<key>"` is the negation: it HIDES the item when
 *   `capabilities[key] === true`, and shows it while the map is null / loading or the key is off.
 *
 * A pair of entries — one with `capability: K`, its alternate with `hideWhenCapability: K` — is
 * therefore exactly one visible at a time, and the alternate is the default until the map says
 * otherwise (`conversion-rates` / `conversion-rates-legacy`, flag `currency-conversion-v2`). Every
 * consumer that filters menu items by capability (`filterMenuGroupsByAccess` in windows/registry.js,
 * CommandPalette, SideMenu's favorite labels) goes through this one function.
 *
 * @param {object} item a menu.json item
 * @param {Record<string, boolean>|null|undefined} capabilities
 * @returns {boolean} true when the capability axes hide the item
 */
export function isHiddenByCapability(item, capabilities) {
  const required = Array.isArray(item?.capability) ? item.capability : [item?.capability].filter(Boolean);
  if (required.some(key => capabilities?.[key] !== true)) return true;
  return Boolean(item?.hideWhenCapability) && capabilities?.[item.hideWhenCapability] === true;
}

// The generic posting actions served by `DocumentPostingService` for every
// postable document. A structural contract, not an entity name.
const POSTING_ACTIONS = new Set(['post', 'unpost']);

/**
 * ETP-5684 — whether an action descriptor posts or unposts a document.
 * Menu and row descriptors carry it as `neoAction`; bulk descriptors
 * (`BulkDocumentAction`) carry it as `value`. The `key` is not read: it is a
 * free label that a non-posting action could also use.
 *
 * @param {object|null|undefined} action
 * @returns {boolean}
 */
export function isPostingAction(action) {
  return POSTING_ACTIONS.has(action?.neoAction) || POSTING_ACTIONS.has(action?.value);
}

/**
 * ETP-5684 — drops the posting actions when the role cannot see accounting.
 * Returns the same array when nothing is dropped, so memoized callers keep a
 * stable reference. Fails closed like `isCapabilityVisible`.
 *
 * @template T
 * @param {T[]|null|undefined} actions
 * @param {Record<string, boolean>|null|undefined} capabilities
 * @returns {T[]|null|undefined}
 */
export function filterPostingActions(actions, capabilities) {
  if (!Array.isArray(actions) || isCapabilityVisible(capabilities, ACCOUNTING_CAPABILITY)) return actions;
  return actions.filter(a => !isPostingAction(a));
}

/**
 * The one gate for unified help and support: the backend's per-account capability. Used by the Copilot
 * context and by the support widget's request/action capture, so the old widget never captures for a
 * chat that is not the unified one.
 */
export function isUnifiedSupportEnabled(capabilities) {
  return isCapabilityVisible(capabilities, UNIFIED_SUPPORT_CAPABILITY);
}
