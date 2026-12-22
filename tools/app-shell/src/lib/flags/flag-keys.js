/**
 * Registry of every feature flag the app evaluates.
 *
 * The default declared here is the value the app uses whenever the control
 * plane cannot answer (provider disabled, offline, misconfigured, or the flag
 * is missing in Mixpanel). It must always describe today's shipped behaviour,
 * so an unreachable control plane degrades to the current product instead of
 * exposing unfinished work.
 */

// `tenant-upgrade` was retired in ETP-4966. The paid productive-environment flow is permanent and
// cannot be switched off: this end evaluated the key through ConfigCat while the backend evaluated
// it through local properties that were unset in every deployed environment, so the browser offered
// a Stripe checkout the backend did not honour and paying accounts got a demo environment. Do not
// reintroduce a client-only gate over a capability the backend charges for.

/** Enables proactive DOM-based page-help suggestions next to the Copilot. */
export const PAGE_HELP_SUGGESTIONS = 'page-help-suggestions';

/**
 * Safe service-worker updates. On: a new app version never reloads the page by itself; it is
 * marked pending and loaded with a full navigation on the user's next screen change, and never
 * while work is in progress (Copilot answering, unsaved changes). The Copilot also saves the
 * user's message when it is sent and warns before leaving mid-answer. Off: the current
 * behaviour (reload on `controllerchange`, deferred only while typing).
 */
export const SAFE_SW_UPDATE = 'safe-sw-update';

/** Enables the admin-only public API key management entry point (ETP-5345). */
export const PUBLIC_API_KEYS = 'public-api-keys';

/**
 * NUMERIC flag (ETP-5676): rows per `/batch` request in the generic import, overriding every
 * window's `window.import.limit.batchSize`. `0` (the default), unset, negative or non-numeric means
 * "no override" — the window's decisions value applies, else 1; the engine clamps to 1..50. One
 * global flag by design, with no per-window variants. Read with `useNumberFlag`, resolved by
 * `resolveImportBatchSize` (`lib/importBatchSize.js`).
 */
export const IMPORT_BATCH_SIZE = 'import-batch-size';

/** Enables personal column views on supported business grids (ETP-5835). */
export const GRID_COLUMN_VIEWS = 'grid-column-views';

/**
 * ETP-5791 — the contact category decides the contact type. On: the Contact Category window shows
 * the required "Tipo de contacto" group (Cliente / Proveedor-Acreedor), the accounting tab grouped
 * by type, the list with the type columns and the "category has contacts" notice; Contacts
 * inherits its type from the category, checks it against the calling document when created from
 * a sale/purchase (and from OCR), labels the vendor box "Proveedor/Acreedor" and imports without
 * Cliente/Proveedor columns (the category decides). Off: the pre-ETP-5791 behaviour.
 * Visual gating only: com.etendoerp.go evaluates the same key independently and enforces the
 * contact-type rules on its own, so this default must stay `false` until both ends are ready.
 */
export const CONTACT_CATEGORY_TYPE = 'contact-category-type';

/**
 * ETP-5988 — choose the printed template of the commercial documents (sales invoice, sales order,
 * purchase order, quotation) per organization: variant (classic / compact / modern), logo and
 * footer, read from `GET /sws/neo/doctemplateconfig`. On: the shared document template is rendered
 * with the organization's saved choice, and the cached PDF is not served (it would hide a changed
 * choice). Off: the current template, byte for byte, and no request is made.
 * Visual gating only: the endpoint authorizes every read and write on its own.
 */
export const DOC_TEMPLATE_SELECTION = 'doc-template-selection';

/**
 * ETP-6080 — interactive accounting reports. On: Profit & Loss opens the dynamic view (filters apply
 * on change, the tree folds, variation columns, per-account split, side-panel drill-down). Off:
 * today's ReportViewerPage, byte for byte. Visual gating only: the `/query` route and the `/render`
 * organization check enforce access on their own, whatever this flag says.
 */
export const DYNAMIC_REPORTS = 'dynamic-reports';

/**
 * ETP-6083 — interactive Balance Sheet and Trial Balance (Sumas y Saldos), rolled out apart from the
 * Profit & Loss (`dynamic-reports`). On: those two open the dynamic view. Off: today's viewer. Visual
 * gating only, like `dynamic-reports`.
 */
export const DYNAMIC_BALANCE_REPORTS = 'dynamic-balance-reports';

/**
 * ETP-6631 — Antigüedad de Cobros (aging-receivable) on the dynamic report engine (`DynamicAgingView`, `body: 'aging'`). On: the report
 * opens loaded at today's date, every filter recomputes on change and the contacts expand in place. Off: today's
 * viewer, byte for byte. It does not touch the menu. Frontend-only: the handler answers the same whatever this says. Visual gating
 * only, like `dynamic-reports`. ETP-6632: Antigüedad de Pagos (aging-payable) opens the same view behind the same key.
 */
export const TREASURY_AGING_REPORTS = 'treasury-aging-reports';

/**
 * ETP-6417 — interactive Stock report (inventory-stock-report, Warehouse cell) on the dynamic report engine
 * (`DynamicStockView`, `tree: 'groups'`). On: the report opens the dynamic view (stock at a date, grouping, comparison, KPIs,
 * movements and document drill). Off: today's viewer, byte for byte. Rolled out apart from `dynamic-reports`: neither flag
 * affects the other. Frontend-only: the handler answers the same whatever this says. Visual gating only, like `dynamic-reports`.
 */
export const DYNAMIC_STOCK_REPORT = 'dynamic-stock-report';

/**
 * ETP-6151 — PSD2 statement import settings. On: connecting a bank account asks for "Importar
 * desde" and the statement grouping (both required, sent with the link), the edit panel enforces
 * them with help text, and statements of a bank-connected account can be deleted (processed ones
 * included) behind a re-import notice. Off: the pre-ETP-6151 behaviour, byte for byte. Per
 * account/user. Visual gating only: com.etendoerp.go evaluates the same key with the same identity
 * and enforces the rules on its own, so this default must stay `false` until both ends are ready.
 */
export const PSD2_STATEMENT_IMPORT_SETTINGS = 'psd2-statement-import-settings';

/**
 * ETP-6733 — answering invitations and acting on a company from the app. On: "Mis empresas" offers
 * Accept / Decline on a pending invitation, Rename on an owned company and Leave on a company the
 * account was invited to; the Users window offers "Revoke invitation" and lets a revoked invitation
 * be resent once the user is active again. Off: the invitation is accepted from its email link and
 * none of those actions is shown. Visual gating only: com.etendoerp.go evaluates the same key per
 * account (`CompanyActionsFlag`) and refuses the endpoints with 403 `feature_disabled`.
 */
export const COMPANY_ACTIONS = 'company-actions';

/**
 * Telemetry kill switches (ETP-4578, D2). They are "kill" flags: `true` STOPS telemetry, so the
 * safe default is `false` (today's shipped behaviour: providers run as configured). They are
 * read by `observability/killSwitch.js`, never rendered by the UI, and are excluded from flag
 * exposure reporting so that reading a switch does not itself emit telemetry.
 *
 * The global switch stops every provider; a per-provider switch stops one. The keys after
 * `telemetry-kill-` are the adapter names the gateway knows.
 */
export const TELEMETRY_KILL_ALL = 'telemetry-kill-all';
export const TELEMETRY_KILL_PROVIDER_FLAGS = Object.freeze({
  datadog: 'telemetry-kill-datadog',
  'aws-rum': 'telemetry-kill-aws-rum',
  mixpanel: 'telemetry-kill-mixpanel',
});

/** Flags that must never be reported through the observability layer they control. */
export const NO_EXPOSURE_FLAGS = Object.freeze(
  new Set([TELEMETRY_KILL_ALL, ...Object.values(TELEMETRY_KILL_PROVIDER_FLAGS)])
);

export const FLAG_DEFAULTS = Object.freeze({
  [PAGE_HELP_SUGGESTIONS]: false,
  [SAFE_SW_UPDATE]: false,
  [PUBLIC_API_KEYS]: false,
  [IMPORT_BATCH_SIZE]: 0,
  [GRID_COLUMN_VIEWS]: false,
  [CONTACT_CATEGORY_TYPE]: false,
  [DOC_TEMPLATE_SELECTION]: false,
  [DYNAMIC_REPORTS]: false,
  [DYNAMIC_BALANCE_REPORTS]: false,
  [TREASURY_AGING_REPORTS]: false,
  [DYNAMIC_STOCK_REPORT]: false,
  [PSD2_STATEMENT_IMPORT_SETTINGS]: false,
  [COMPANY_ACTIONS]: false,
  [TELEMETRY_KILL_ALL]: false,
  ...Object.fromEntries(Object.values(TELEMETRY_KILL_PROVIDER_FLAGS).map((key) => [key, false])),
});

/**
 * Safe default for a key. Unknown keys resolve to `false` so a typo hides the
 * feature rather than revealing it. A declared numeric default (`0`) is returned
 * as is — `??` only replaces a missing entry, never a falsy one.
 */
export function defaultForFlag(key) {
  return FLAG_DEFAULTS[key] ?? false;
}
