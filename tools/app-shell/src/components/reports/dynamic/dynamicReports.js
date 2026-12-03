/**
 * ETP-6080 — reports that open the interactive view when the `dynamic-reports` flag is on.
 * ETP-6084: Trial Balance joined, with its own contract-declared columns, filters and totals (`tree: 'chart'`).
 * ETP-6083: Balance Sheet joined: a balance at a date on the period tree, all from its contract (`dateFrom.role`, `dateTo.shortcuts`,
 * `compareTo.compareModes`, `accountLevel` options with `maxIndent`, `balanceCheck`).
 * ETP-6417: the Inventory Stock report joined on `dynamic-reports` (no flag of its own): a grouped listing (`tree: 'groups'`).
 * ETP-6513: Journal Entries joined on `dynamic-reports`: the first non-tree body (`body: 'entries'`, DynamicJournalView).
 */
import { DYNAMIC_REPORTS, DYNAMIC_BALANCE_REPORTS } from '@/lib/flags/flag-keys.js';

/** Each interactive report and the flag that opens it: the P&L on `dynamic-reports`, the two balances on their own. */
const REPORT_FLAG = Object.freeze({
  'profit-loss': DYNAMIC_REPORTS,
  'report-trial-balance': DYNAMIC_BALANCE_REPORTS,
  'balance-sheet': DYNAMIC_BALANCE_REPORTS,
  'inventory-stock-report': DYNAMIC_REPORTS,
  'report-journal-entries': DYNAMIC_REPORTS,
  'report-general-ledger': DYNAMIC_REPORTS,
});

export const DYNAMIC_REPORT_IDS = Object.freeze(new Set(Object.keys(REPORT_FLAG)));

/**
 * Reports that need a descriptor key (core that forwards it): against an older core the descriptor lacks it and the
 * view would open broken, so they keep the old viewer. The Trial Balance needs `tree: 'chart'`, the Stock report
 * `tree: 'groups'`, the Journal `body: 'entries'`.
 */
const NEEDS_DESCRIPTOR = Object.freeze({
  'report-trial-balance': ['tree', 'chart'],
  'inventory-stock-report': ['tree', 'groups'],
  'report-journal-entries': ['body', 'entries'],
  'report-general-ledger': ['body', 'ledger'],
});

/** True when `reportId` has an interactive view and its flag is on. `flags`: flag key → on; `report` is its descriptor. */
export function opensDynamicView(reportId, flags, report = null) {
  if (!DYNAMIC_REPORT_IDS.has(reportId) || !flags?.[REPORT_FLAG[reportId]]) return false;
  const [key, value] = NEEDS_DESCRIPTOR[reportId] ?? [];
  return !key || report?.[key] === value;
}

/** Result reports, whose tree adds up to income − expenses: they get the KPI strip on top. */
export const RESULT_REPORT_IDS = Object.freeze(new Set(['profit-loss']));
