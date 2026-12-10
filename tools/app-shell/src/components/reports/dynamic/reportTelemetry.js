import { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { track } from '@/lib/observability.js';
import { OBSERVABILITY_EVENTS, buildObservabilityEvent } from '@/lib/observability/events.js';
import { startTiming } from '@/lib/observability/timing.js';
import { getSessionIdentity } from '@/lib/sessionIdentity.js';

// Read per event, not memoized: the identity may resolve after the report mounts (ETP-5808).
const accountProps = () => {
  const { clientId } = getSessionIdentity();
  return clientId ? { account_id: clientId } : {};
};

export const REPORT_EVENTS = Object.freeze({
  OPENED: OBSERVABILITY_EVENTS.REPORT_OPENED,
  FILTER_APPLIED: OBSERVABILITY_EVENTS.REPORT_FILTER_APPLIED,
  GROUP_TOGGLED: OBSERVABILITY_EVENTS.REPORT_GROUP_TOGGLED,
  DRILLDOWN: OBSERVABILITY_EVENTS.REPORT_DRILLDOWN,
  PANEL_TOGGLED: OBSERVABILITY_EVENTS.REPORT_PANEL_TOGGLED,
});

/** An event with no duration. Telemetry never breaks the screen. */
export function trackReportEvent(event, properties) {
  const { name, properties: safe } = buildObservabilityEvent(event, { ...accountProps(), ...properties });
  Promise.resolve(track(name, safe)).catch(() => {});
}

/** Starts the clock; the returned `stop(extra)` emits the event with `durationMs`, once. */
export function startReportTiming(event, properties) {
  const stop = startTiming(event, { properties: { ...accountProps(), ...properties } });
  return (extra) => { Promise.resolve(stop(extra)).catch(() => {}); };
}

/** `{ outcome, errorCode }` of a settled request. */
export const resultOf = (errorCode) => (errorCode ? { outcome: 'error', errorCode } : { outcome: 'success' });

// The view's state keys, in the KPI's filter types. The split dimension is not a filter type, and the
// comparison is emitted directly by the view (it sends no request, so there is nothing to time).
const FILTER_TYPES = [
  ['dateFrom', 'period'], ['dateTo', 'period'], ['orgId', 'organization'],
  ['bPartnerId', 'business_partner'], ['productId', 'product'], ['columns', 'columns'],
  // ETP-6084: the Trial Balance's filters and options.
  ['projectId', 'project'], ['costCenterId', 'cost_center'], ['fromAccountId', 'account_range'], ['toAccountId', 'account_range'],
  ['groupBy', 'grouping'], ['openingEntryAmount', 'opening_entry'], ['showOnlyAccountsWithValue', 'only_with_value'],
  // ETP-6513: the Journal's type families and entry-number range.
  ['entryFamily', 'document_type'], ['fromEntryNo', 'entry_number'], ['toEntryNo', 'entry_number'],
  // ETP-6512: the General Ledger's account list and "include accounts with no movements".
  ['accountIds', 'account'], ['includeZero', 'include_zero'],
  // The closing-entries toggle (Trial Balance and General Ledger) and the ledger's "show dimensions".
  ['includeClosingEntries', 'closing_entries'], ['showDimensions', 'show_dimensions'],
  // ETP-6618: the Tax Report's filters (its grouping is `groupBy`, 'grouping' above).
  ['taxIds', 'tax'], ['taxCategoryIds', 'tax_category'], ['taxType', 'tax_type'], ['transactionType', 'transaction_type'],
  ['dateType', 'date_type'], ['currencyId', 'currency'],
];
// ETP-6417: the Stock report's own filters, in the same KPI vocabulary (its single date is `date`, not `period`).
export const STOCK_FILTER_TYPES = [
  ['dateTo', 'date'], ['orgId', 'organization'], ['M_Warehouse_ID', 'warehouse'], ['M_Product_Category_ID', 'category'],
  ['M_Product_ID', 'product'], ['includeZeroStock', 'include_zero'], ['groupBy', 'grouping'], ['thenBy', 'grouping'],
  ['measure', 'measure'], ['compare', 'comparison'], ['compareDate', 'comparison'],
];
// ETP-6631: the aging report's filters, in the same KPI vocabulary (its single date is `period`, as the KPI's filter families
// name it). The bracket limits (`column1..4`) have no type in the KPI definition (etendo-kpis idea #20): a change of one
// sends its request but is not marked as a filter until product defines one, so none is invented here.
export const AGING_FILTER_TYPES = [
  ['dateTo', 'period'], ['orgId', 'organization'], ['bPartnerId', 'business_partner'],
];
/** The KPI filter type of a state patch (`table` = FILTER_TYPES, or the Stock report's STOCK_FILTER_TYPES). */
export function filterTypeOf(patch, table = FILTER_TYPES) {
  return table.find(([key]) => key in patch)?.[1] ?? null;
}

/**
 * ETP-6080 F10 — the report-session events of the interactive view (KPI analysis, PR #25).
 *
 * - A new `reportSessionId` per report: every event carries it with `specName`.
 * - `report_opened` once per session, when the first request settles (`durationMs` from mount).
 * - `report_filter_applied` for a change marked with `markFilter(type)`: timed from the params
 *   change to the result. A newer change replaces it (its request was aborted, so no event), and
 *   a params change nobody marked (the defaults, "Limpiar filtros") emits nothing.
 *
 * `settled` is `useReportQuery`'s counter: it moves once per answered request, never on abort.
 */
// randomUUID needs a secure context (https or localhost); getRandomValues works on a plain-http host too.
export const newReportSessionId = () => globalThis.crypto.randomUUID?.()
  ?? Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * ETP-6512 CP-16: one opening of a report, kept by the page above the view (`{ reportId, source, sessionId, sent }`).
 * The view can remount while the report stays open (a flag re-read, an access check): with this the remounted view
 * keeps the same session and does not send a second `report_opened`. Without a provider, each mount is an opening.
 */
export const ReportOpeningContext = createContext(null);

export function useReportTelemetry(reportId, { source, paramsKey, settled, errorCode, specName = reportId }) {
  const shared = useContext(ReportOpeningContext);
  const opening = shared?.reportId === reportId ? shared : null;
  // `specName` defaults to the report id; the Stock report names itself `stock_report` (ETP-6417).
  const session = useMemo(() => ({ specName, reportSessionId: opening?.sessionId ?? newReportSessionId() }), [specName, opening]);
  const opened = useRef(null);
  const marked = useRef(null);
  const pending = useRef(null);

  useEffect(() => {
    opened.current = opening?.sent ? null : startReportTiming(REPORT_EVENTS.OPENED, session);
    pending.current = null;
  }, [session, opening]);

  useEffect(() => {
    const type = marked.current;
    marked.current = null;
    // shortcut: a marked change that leaves the params unready sends nothing, so it is timed until the next answer; rare.
    if (type) pending.current = startReportTiming(REPORT_EVENTS.FILTER_APPLIED, { ...session, type });
  }, [paramsKey, session]);

  // Only `settled` moves this: errorCode and source are read as of that answer.
  const latest = useRef({ errorCode, source, opening });
  latest.current = { errorCode, source, opening };
  useEffect(() => {
    if (!settled) return;
    const result = resultOf(latest.current.errorCode);
    if (opened.current) {
      opened.current({ source: latest.current.source, ...result });
      if (latest.current.opening) latest.current.opening.sent = true;
    }
    opened.current = null;
    pending.current?.(result);
    pending.current = null;
  }, [settled]);

  const markFilter = useCallback((type) => { if (type) marked.current = type; }, []);
  const emit = useCallback((event, properties) => trackReportEvent(event, { ...session, ...properties }), [session]);
  return { session, markFilter, emit };
}
