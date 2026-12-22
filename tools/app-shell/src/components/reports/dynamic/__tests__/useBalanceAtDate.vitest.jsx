// @covers tools/app-shell/src/components/reports/dynamic/useBalanceAtDate.js
// New file: no existing test covers this hook (make find-tests found none); DynamicReportView.vitest.jsx tests it only through the view.
import { renderHook } from '@testing-library/react';
import { useBalanceAtDate } from '../useBalanceAtDate.js';

const YEARS = [
  { id: 'Y26', startDate: '2026-07-01', endDate: '2027-06-30' },
  { id: 'Y25', startDate: '2025-07-01', endDate: '2026-06-30' },
];
const COMPARE_MODES = { sly: 'sameDateLastYear', prev: 'previousFiscalYearClose' };
const ui = vi.fn((key, params) => (params ? `${key}:${params.date}` : key));
const fmt = (d) => d;

const hookWith = (state, periodMode) => renderHook(() => useBalanceAtDate({
  ledgerStart: true, endShortcuts: null, compareModes: COMPARE_MODES, years: YEARS, state, today: '2026-11-03', fmt, ui, periodMode,
})).result.current;

describe('useBalanceAtDate', () => {
  const state = { dateFrom: '2026-09-15', dateTo: '2026-11-03' };

  it('a balance at a date reads from the fiscal year start, clamps Desde and labels the comparisons with their date', () => {
    const r = hookWith(state, false);
    expect(r.queryFrom).toBe('2026-07-01');
    expect(r.withLedgerStart({ dateFrom: '2025-01-01' }).dateFrom).toBe('2026-07-01');
    const labels = r.compareOptions.map(([, text]) => text);
    expect(labels).toContain('dynamicReportSameDateLastYear:2025-11-03');
    expect(labels).toContain('dynamicReportPreviousFiscalYearClose:2026-06-30');
  });

  it('periodMode asks from Desde as it is, passes patches through and uses the *Periods labels', () => {
    const r = hookWith(state, true);
    expect(r.queryFrom).toBe('2026-09-15');
    const patch = { dateFrom: '2026-09-15', dateTo: '2027-02-01' };
    expect(r.withLedgerStart(patch)).toBe(patch);
    const keys = ui.mock.calls.map(([k]) => k);
    expect(keys).toContain('dynamicReportSameDateLastYearPeriods');
    expect(keys).toContain('dynamicReportPreviousFiscalYearClosePeriods');
    expect(r.compareOptions.map(([value]) => value)).toEqual(['', 'same-last-year', 'previous']);
  });
});
