import { expect } from 'vitest';
import regen from '../../../../../cli/config/regen-windows.json';
import { collectAllowedIds } from '../../lib/menuTree.js';

// Reviewed product navigation baseline, NOT generated from menu.json. Keep only
// membership, location and permission intent here; labels/icons/order stay free.
// Sources: docs/generated-custom-windows/INDEX.md and each window's guide;
// runtime-routes.jsx for synthetic destinations. Additions/removals need review.
const groups = {
  // ETP-5190 — ungated, like Home: the checklist is every tenant's landing page,
  // so menu.json declares it with no windowId and no capability.
  'First Steps': 'first-steps',
  Home: 'dashboard',
  People: 'contacts',
  Sales: 'sales-quotation sales-order goods-shipment sales-invoice return-material-receipt',
  Purchases: 'purchase-order goods-receipt purchase-invoice return-to-vendor-shipment matched-purchase-invoices invoice-inbox',
  Inventory: 'product product-category price-list warehouse physical-inventory goods-movements internal-consumption report-viewer-inventory',
  // ETP-6389 — Tesorería: Cobro, Pago, Cuentas, an Informes link holding only the aging reports,
  // and Condiciones de pago (moved from Settings). ETP-6247 — Remesas moved here too, after Pago.
  Treasury: 'payment-in payment-out remittance financial-account payment-term report-viewer-treasury',
  // ETP-6388 — Proceso contable moved here from Settings, after Esquema contable.
  Finance: 'chart-of-accounts cost-center service-project general-ledger-configuration acct-process-monitor calendar assets asset-group amortization not-posted-documents manual-journals conversion-rates-legacy report-viewer-finance',
  // ETP-6380 — Impuestos: the fiscal windows out of Finance, an Informes link holding only the Tax
  // Report, and Configuración fiscal (moved from Settings).
  Taxes: 'tax tax-category fiscal-monitor fiscal-config fiscal-models report-viewer-taxes',
  Connections: 'authorize',
  Settings: 'organization document-sequence business-partner-category user roles invoice-mail-history custom-fields api-keys document-templates conversion-rates',
};

// Composition aliases documented in calendar/fiscal-monitor/fiscal-config guides.
const aliases = { calendar: 'fiscal-calendar', 'fiscal-monitor': 'sii-monitor', 'fiscal-config': 'sii-config' };
const exceptions = {
  dashboard: {},
  // ETP-5395 — gated to the account Owner via the `isOwner` capability
  // (menu.json). Distinct capability name from `isAdminOrClientAdmin` below,
  // so it does not participate in the accessWindowId admin bypass or in the
  // `roles`/`acct-process-monitor` capability-sibling set.
  //
  // ETP-5364 — ALSO the only entry declaring `hideWhenFirstStepsDismissed`, the fourth menu
  // axis: a user preference rather than a permission, so it is not part of
  // `navigationPermissions()` (which models grants). A caller filtering the catalog has to pass
  // `false` as `filterMenuGroupsByAccess`'s 5th argument to mean "not dismissed"; omitting it
  // fails closed and drops this entry, deliberately — see registry.vitest.jsx.
  'first-steps': { capability: 'isOwner', hideWhenFirstStepsDismissed: true },
  authorize: {},
  roles: { capability: 'isAdminOrClientAdmin' },
  'api-keys': { capability: 'isAdminOrClientAdmin', flag: 'public-api-keys' },
  // ETP-6589 — Custom fields: a backend-only flag (capability) AND admin, the list form of `capability`.
  'custom-fields': { capability: ['customFields', 'isAdminOrClientAdmin'] },
  // ETP-5988 — the document template selector, behind its own flag and admin-only.
  'document-templates': { capability: 'isAdminOrClientAdmin', flag: 'doc-template-selection' },
  // ETP-6051 — a real AD_Menu node under Procurement > Transactions (com.etendoerp.go AD_MENU.xml),
  // so it is identified by `windowId` (membership in the role menu), not by `accessWindowId`.
  'invoice-mail-history': { windowId: '81AC659E93504927B459E0CAE80CE923', capability: ['invoiceInbox', 'isAdminOrClientAdmin'] },
  'invoice-inbox': { windowId: '81AC659E93504927B459E0CAE80CE923', capability: 'invoiceInbox' },
  // ETP-6148 — SEPA remittances: the Classic Remittance window, behind the per-account
  // sepa-remittances flag (capability) and the window grant, like invoice-inbox above.
  remittance: { accessWindowId: 'FF8080812E71F7C7012E71FD0499001B', capability: 'sepaRemittances' },
  // ETP-5269. Synthetic destination (runtime-routes.jsx), no AD window of its own.
  // GA (ETP-6425): an ordinary capability-gated entry, exactly like `roles` above. ETP-6388: in Finance.
  'acct-process-monitor': { capability: 'isAdminOrClientAdmin' },
  // Tax Report AD window: core-maps/ad-menu-cache.json (typed window entry),
  // app-shell-functional-flows.md, "Role-gated custom pages".
  'fiscal-models': { windowId: '3E8FEA1EA7404D979306C9EE7FD2E7E8' },
  // ETP-4802 — the real SII Monitor window id stays for the roles matrix; the sidebar gate is the GO feature.
  'fiscal-monitor': { windowId: 'FEF76C3E0F104F06A89AAD15A4A4A35C', accessFeature: 'fiscal-monitor' },
  // OBUIAPP permission documented in app-shell-functional-flows.md. The AD
  // cache omits this namespace; its "Not Posted Documents" row has null IDs.
  'not-posted-documents': { obuiappProcessId: 'D6AB95CE52D34E1599590526115E26C6' },
  // ETP-6365 — window 116 has two alternate entries on one route, `currency-conversion-v2`
  // deciding: the redesign (Settings) needs the capability, the legacy one (Finance, its
  // pre-ETP-6365 place and label) is hidden by it. Exactly one is ever visible.
  'conversion-rates': { windowId: '116', capability: 'currencyConversionV2' },
  'conversion-rates-legacy': { windowId: '116', hideWhenCapability: 'currencyConversionV2', path: 'conversion-rates' },
  // Independent content gates: ReportViewerPage.jsx and SmartScanPage.jsx.
  'report-viewer-finance': { accessFeature: 'financial-reports', path: 'report-viewer?category=finance' },
  'report-viewer-inventory': { accessFeature: 'inventory-stock-report', path: 'report-viewer?category=inventory' },
  // ETP-6389 — shares the Financial Reports anchor, but `requiresGroupReport` makes a grant on one
  // of its group's reports (`reportIds`) the condition that reveals it; the anchor alone does not.
  'report-viewer-treasury': {
    accessFeature: 'financial-reports',
    path: 'report-viewer?category=treasury',
    requiresGroupReport: true,
    reportIds: ['aging-receivable', 'aging-payable'],
  },
  // ETP-6380 — same shape as Treasury: revealed by a grant on the Tax Report, not by the anchor.
  'report-viewer-taxes': {
    accessFeature: 'financial-reports',
    path: 'report-viewer?category=taxes',
    requiresGroupReport: true,
    reportIds: ['tax-report'],
  },
};

export const defaultNavigation = Object.entries(groups).flatMap(([group, names]) => names.split(' ').map(name => {
  if (Object.hasOwn(exceptions, name)) return { name, group, path: name, ...exceptions[name] };
  const source = regen.windows.find(window => window.name === (aliases[name] || name));
  if (!source?.windowId) throw new Error(`Missing independent window identity for ${name}`);
  return { name, group, path: name, windowId: source.windowId };
}));

// Optional intent: the registry's Marketplace unlock and the two SDK apps. These are not default entitlements.
export const optionalNavigation = [
  { name: 'app-store', group: 'Marketplace', path: 'app-store', marketplace: true },
  { name: 'spike-hello-app', group: 'Marketplace', path: 'spike-hello-app', marketplace: true, app: 'spike-hello-app' },
  { name: 'quick-order-sales', group: 'Sales', path: 'quick-order-sales', app: 'quick-order' },
  { name: 'quick-order-purchase', group: 'Purchases', path: 'quick-order-purchase', app: 'quick-order' },
];

// Hidden/route-only entries from the functional guides and current product
// exclusions. App Store is classified above, not permanently hidden.
// ETP-5196 — smart-scan moved here (hidden: true in menu.json); its runtime
// access gate lives in SmartScanPage.jsx's own content gate, unaffected by this.
// ETP-5402 — the 9 Informes-subsection report rows the real report-viewer gallery shows
// (tax-report, both aging schedules, inventory-stock-report, and the 5 financial-family
// reports resolved via the "Informes financieros" pseudo-window — balance-sheet,
// profit-loss, report-general-ledger, report-journal-entries, report-trial-balance), each
// `hidden: true` and carrying a `reportId` (not windowId/obuiappProcessId/processId/
// accessWindowId) — a grant-only identity key SideMenu's own filterMenuGroupsByAccess
// never reads at all. Their real access gate is server-side (SFRolesOverview/
// SFSystemRoleTemplates -> ReportAccessCatalog); `reportId` exists purely so the
// "Configuración > Roles" and "Roles del usuario" matrices can resolve a category/label
// override for them (same convention as match-rule/fiscal-calendar above, no live
// sidebar link either).
export const hiddenNavigation = 'business-partner deal activity lead hr employee absence report-viewer-purchases warehouse-storage-bins project time-tracking document match-rule fiscal-calendar open-close-period-control simple-g-l-journal recurring-invoice oauth2-clients smart-scan tax-report aging-receivable aging-payable inventory-stock-report balance-sheet profit-loss report-general-ledger report-journal-entries report-trial-balance'.split(' ');

export const navigationProfiles = [
  { label: 'default', apps: [], marketplace: false },
  { label: 'Marketplace unlocked without apps', apps: [], marketplace: true },
  { label: 'Quick Order installed with Marketplace locked', apps: ['quick-order'], marketplace: false },
  { label: 'Hello installed with Marketplace locked', apps: ['spike-hello-app'], marketplace: false },
  { label: 'all optional entries enabled', apps: ['quick-order', 'spike-hello-app'], marketplace: true },
];

// ETP-4802 — the key an entry is gated on in `windowAccess`: its GO feature id (`accessFeature`) or,
// for an anchor that is a real window, `accessWindowId`.
export function accessKeyOf(entry) {
  return entry.accessFeature || entry.accessWindowId;
}

/**
 * ETP-6365 — drops every `hideWhenCapability` entry whose capability another expected entry
 * declares: when the capability-gated member of an alternate pair is expected, its capability is
 * granted in that scenario, so the alternate is hidden. Idempotent.
 */
export function withoutHiddenAlternates(entries) {
  const granted = new Set(entries.flatMap(entry => [entry.capability ?? []].flat()));
  return entries.filter(entry => !entry.hideWhenCapability || !granted.has(entry.hideWhenCapability));
}

export function expectedNavigation({ apps = [], marketplace = false } = {}) {
  return withoutHiddenAlternates([...defaultNavigation, ...optionalNavigation.filter(entry =>
    (!entry.marketplace || marketplace) && (!entry.app || apps.includes(entry.app)))]);
}

// Build typed identities FIRST, then use the same flattening boundary as the
// role-menu hook. Never union raw cache IDs: window 800001 (Service Project)
// collides with the unrelated General Ledger Report process 800001 there.
// A `requiresGroupReport` entry (ETP-6389) is granted through its group's reports (`reportAccess`),
// not through its anchor window: it shares that anchor with another entry (Treasury and Finance
// Reports both use the Financial Reports window), so modelling it as a window grant would reveal
// the sibling too, and the window alone does not reveal it anyway.
export function navigationPermissions(entries = defaultNavigation, tier = 'full') {
  return {
    allowedIds: collectAllowedIds(entries.map(({ windowId, processId, obuiappProcessId }) => ({ windowId, processId, obuiappProcessId }))),
    windowAccess: Object.fromEntries(entries.filter(entry => accessKeyOf(entry) && !entry.requiresGroupReport)
      .map(entry => [accessKeyOf(entry), tier])),
    capabilities: Object.fromEntries(entries.flatMap(entry => [entry.capability ?? []].flat()).map(key => [key, true])),
    reportAccess: Object.fromEntries(entries.flatMap(entry => entry.reportIds ?? []).map(id => [id, tier])),
  };
}

// Every feature flag a catalog entry declares. SideMenu is the only layer that reads flags, so
// its profile specs enable exactly this set to assert catalog MEMBERSHIP; each flag's own
// on/off behaviour belongs in a dedicated test, not in the shared profiles.
export const catalogFeatureFlags = [...defaultNavigation, ...optionalNavigation]
  .filter(entry => entry.flag).map(entry => entry.flag);

// Exact named membership (including duplicates), groups and destinations, not
// circular counts. Used by registry and AppLayout against real built groups.
export function expectNavigation(groups, expected) {
  const actual = groups.flatMap(group => group.items.map(item => ({ name: item.name, group: group.group, path: item.path || item.name })));
  const byName = (a, b) => a.name.localeCompare(b.name);
  expect(actual.sort(byName)).toEqual(withoutHiddenAlternates(expected).map(({ name, group, path }) => ({ name, group, path })).sort(byName));
}
