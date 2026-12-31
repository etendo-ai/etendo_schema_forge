/**
 * ETP-6080 — reports that open the interactive view when the `dynamic-reports` flag is on.
 * ETP-6084: Trial Balance joined, with its own contract-declared columns, filters and totals (`tree: 'chart'`).
 * ETP-6083: Balance Sheet joined: a balance at a date on the period tree, all from its contract (`dateFrom.role`, `dateTo.shortcuts`,
 * `compareTo.compareModes`, `accountLevel` options with `maxIndent`, `balanceCheck`).
 * ETP-6417: the Inventory Stock report joined on its own frontend-only flag `dynamic-stock-report`: a grouped listing (`tree: 'groups'`).
 * ETP-6513: Journal Entries joined on `dynamic-reports`: the first non-tree body (`body: 'entries'`, DynamicJournalView).
 * ETP-6618: the Tax Report joined on its own backend-only flag `dynamic-tax-report`, read as the capability
 * `dynamicTaxReport` (no web flag key): the handler answers the view only when that flag is on, so the screen must ask
 * the very same evaluator. The `flags` map therefore mixes web flag keys and capability keys; their names never collide.
 * ETP-6631: Antigüedad de Cobros joined on its own frontend-only flag `treasury-aging-reports` (`body: 'aging'`,
 * DynamicAgingView). ETP-6632: Antigüedad de Pagos joined by declaring `aging-payable` in the two tables below (same flag, same view).
 */
import { DYNAMIC_REPORTS, DYNAMIC_BALANCE_REPORTS, TREASURY_AGING_REPORTS, DYNAMIC_STOCK_REPORT } from '@/lib/flags/flag-keys.js';
import { DYNAMIC_TAX_REPORT_CAPABILITY } from '@/lib/capabilityVisibility.js';
import { TAX_EXPAND_DEFAULT } from '@etendo-ai/schema-forge-cli/src/report-grouping.js';

/** Each interactive report and the flag that opens it: the P&L (and the Journal / General Ledger) on `dynamic-reports`, the two balances and the Stock report on their own. */
const REPORT_FLAG = Object.freeze({
  'profit-loss': DYNAMIC_REPORTS,
  'report-trial-balance': DYNAMIC_BALANCE_REPORTS,
  'balance-sheet': DYNAMIC_BALANCE_REPORTS,
  'inventory-stock-report': DYNAMIC_STOCK_REPORT,
  'report-journal-entries': DYNAMIC_REPORTS,
  'report-general-ledger': DYNAMIC_REPORTS,
  'tax-report': DYNAMIC_TAX_REPORT_CAPABILITY,
  'aging-receivable': TREASURY_AGING_REPORTS,
  'aging-payable': TREASURY_AGING_REPORTS,
});

export const DYNAMIC_REPORT_IDS = Object.freeze(new Set(Object.keys(REPORT_FLAG)));

/**
 * Reports that need a descriptor key (core that forwards it): against an older core the descriptor lacks it and the
 * view would open broken, so they keep the old viewer. The Trial Balance needs `tree: 'chart'`, the Stock report
 * `tree: 'groups'`, the Journal `body: 'entries'`, the aging report `body: 'aging'`.
 */
const NEEDS_DESCRIPTOR = Object.freeze({
  'report-trial-balance': ['tree', 'chart'],
  'inventory-stock-report': ['tree', 'groups'],
  'report-journal-entries': ['body', 'entries'],
  'report-general-ledger': ['body', 'ledger'],
  'tax-report': ['body', 'taxes'],
  'aging-receivable': ['body', 'aging'],
  'aging-payable': ['body', 'aging'],
});

/** True when `reportId` has an interactive view and its flag is on. `flags`: flag (or capability) key → on; `report` is its descriptor. */
export function opensDynamicView(reportId, flags, report = null) {
  if (!DYNAMIC_REPORT_IDS.has(reportId) || !flags?.[REPORT_FLAG[reportId]]) return false;
  const [key, value] = NEEDS_DESCRIPTOR[reportId] ?? [];
  return !key || report?.[key] === value;
}

/** Result reports, whose tree adds up to income − expenses: they get the KPI strip on top. */
export const RESULT_REPORT_IDS = Object.freeze(new Set(['profit-loss']));

/**
 * ETP-6942 — the classic viewer's render params, naming that viewer when the report is a grouped listing (`tree: 'groups'`).
 * Its server prints the interactive view's format by default; the mark keeps the report's own source and templates. The
 * mark goes inside the params because the report server refuses an unknown field next to them, and core
 * `resolveRenderParams` removes it. Any other report gets its params back as they were.
 */
export function markClassicViewer(report, params) {
  return report?.tree === 'groups' ? { ...params, _viewer: 'classic' } : params;
}

/**
 * ETP-6618 — the classic viewer's render params for a report whose handler may answer only the dynamic body. With
 * `dynamic-tax-report` on, the Tax Report handler answers `data.view` alone (no classic `purchase` / `sales`), and the
 * flag is the backend's: if the screen still opened the classic viewer (the capability map failed, which reads off, or
 * the flag answered differently), its preview and exports would print an empty classic layout without an error. Sending
 * `expandedGroups` (the view's default fold) makes the render print the view whenever the answer carries one (core
 * `buildRenderTaxes`); an answer without `view` (flag off) still prints the classic layout, so nothing changes there.
 * Any other report, or a caller that already chose a fold, gets its params back as they were.
 */
export function classicRenderParams(report, params) {
  if (report?.body !== 'taxes' || params?.expandedGroups) return params;
  return { ...params, expandedGroups: TAX_EXPAND_DEFAULT };
}
