import { useCallback, useMemo } from 'react';
import { bucketStart, compareDates, compareRulesOf, endShortcutDate, fiscalYearStart, ledgerStartFor, matchingEndShortcut } from './dynamicDates.js';

const COMPARE_LABEL_KEYS = { sameDateLastYear: 'dynamicReportSameDateLastYear', previousFiscalYearClose: 'dynamicReportPreviousFiscalYearClose' };
/** ETP-6292: in Mes / Trimestre each column compares on its own date, so the labels name the rule, not one date. */
const PERIOD_COMPARE_LABEL_KEYS = { sameDateLastYear: 'dynamicReportSameDateLastYearPeriods', previousFiscalYearClose: 'dynamicReportPreviousFiscalYearClosePeriods' };

/**
 * ETP-6083 — everything a report that is a balance AT A DATE adds to the view, all from its contract (`dateFrom.role = 'ledgerStart'`,
 * `dateTo.shortcuts`, `compareTo.compareModes`); a report with none of them (the P&L) gets inert values.
 *
 *  - `queryFrom`: the start the request asks for: the fiscal year of Hasta (Desde never changes the amounts), so editing Desde sends no request;
 *  - `rules`: the one-day comparisons (`comparedRanges`); `compareOptions`: their panel labels, each naming its date;
 *  - `withLedgerStart(patch)`: keeps Desde inside the fiscal year of Hasta; moving Hasta to another year brings it to that year's start;
 *  - `drillRange(drill)`: the ledger's range for the clicked cell: from Desde (current bucket) or the year start (compared one) to the cell's date;
 *  - `shortcut` / `endShortcutDates` / `onEndShortcut`: the end-date shortcuts.
 *
 * ETP-6292 `periodMode` (Mes / Trimestre): Desde is the first column, so it is taken as it is (no clamp) and asked for;
 * the comparison labels name the rule without a date, since each column compares on its own. The ledger drill opens the
 * month or quarter of the cell's date (from Desde when it cuts that period short); a name click, Desde to Hasta.
 */
export function useBalanceAtDate({ ledgerStart, endShortcuts, compareModes, years, state, today, fmt, ui, periodMode = false }) {
  const rules = useMemo(() => compareRulesOf(compareModes, years), [compareModes, years]);
  const atDate = ledgerStart && !periodMode;
  const queryFrom = atDate && state.dateTo ? fiscalYearStart(years, state.dateTo) : state.dateFrom;

  const withLedgerStart = useCallback((patch) => {
    if (!atDate || !('dateTo' in patch || 'dateFrom' in patch)) return patch;
    const dateTo = patch.dateTo ?? state.dateTo;
    const yearChanged = fiscalYearStart(years, dateTo) !== fiscalYearStart(years, state.dateTo);
    let wanted = yearChanged ? '' : state.dateFrom;
    if ('dateFrom' in patch) wanted = patch.dateFrom;
    return { ...patch, dateFrom: ledgerStartFor(years, wanted, dateTo) };
  }, [atDate, years, state.dateFrom, state.dateTo]);

  const drillRange = useCallback((drill) => {
    if (!drill || !ledgerStart) return drill?.range ?? null;
    const to = drill.range?.to ?? state.dateTo;
    if (periodMode) {
      // Not `range.from`: a compared cell carries a one-day range (`atDay`).
      const start = drill.range ? bucketStart(to, state.columns) : state.dateFrom;
      return { from: start < state.dateFrom && state.dateFrom <= to ? state.dateFrom : start, to };
    }
    // The view's own date (the name click, or the current bucket's cell) honours Desde; a compared date is another fiscal year.
    const own = !drill.range || drill.range.to === state.dateTo;
    return { from: ledgerStartFor(years, own ? state.dateFrom : '', to), to };
  }, [ledgerStart, periodMode, years, state.columns, state.dateFrom, state.dateTo]);

  // A mode whose date does not exist (no earlier fiscal year) is not offered.
  const compareOptions = useMemo(() => {
    if (!rules) return null;
    const dates = state.dateTo ? compareDates(rules, state.dateTo) : {};
    return [
      ['', ui('dynamicReportNoComparison')],
      ...[['sly', 'same-last-year'], ['prev', 'previous']].flatMap(([mode, value]) => {
        const key = (periodMode ? PERIOD_COMPARE_LABEL_KEYS : COMPARE_LABEL_KEYS)[rules.modes[mode]];
        if (!key || !dates[mode]) return [];
        return [[value, periodMode ? ui(key) : ui(key, { date: fmt(dates[mode]) })]];
      }),
    ];
  }, [rules, state.dateTo, ui, fmt, periodMode]);

  const shortcut = endShortcuts ? matchingEndShortcut(state.dateTo, endShortcuts, today, years) : null;
  const endShortcutDates = useMemo(
    () => Object.fromEntries((endShortcuts ?? []).map((k) => [k, endShortcutDate(k, today, years)])),
    [endShortcuts, today, years],
  );
  return { rules, queryFrom, withLedgerStart, drillRange, compareOptions, shortcut, endShortcutDates };
}
