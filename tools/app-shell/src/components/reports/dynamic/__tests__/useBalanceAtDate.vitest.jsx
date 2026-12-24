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

  describe('drillRange in Mes / Trimestre (ETP-6292)', () => {
    const open = (columns, range, dateFrom = '2026-07-01', compared = false) => hookWith({ dateFrom, dateTo: '2026-11-03', columns }, true).drillRange({ range, compared });
    const cell = (from, to) => ({ from, to });
    const day = (d) => cell(d, d); // the one-day range of a compared cell

    it.each([
      ['month', cell('2026-09-01', '2026-09-30'), '2026-09-01'],
      ['quarter', cell('2026-10-01', '2026-11-03'), '2026-10-01'],
    ])('a current %s cell opens its own range', (columns, range, from) => {
      expect(open(columns, range)).toEqual({ from, to: range.to });
    });

    it.each([
      ['month', '2026-09-15', cell('2026-09-15', '2026-09-30')],
      ['quarter', '2026-10-15', cell('2026-10-15', '2026-11-03')],
    ])('a current %s cell that Desde cuts short opens from Desde', (columns, dateFrom, range) => {
      expect(open(columns, range, dateFrom)).toEqual({ from: dateFrom, to: range.to });
    });

    it.each([
      ['month', '2025-09-30', '2025-09-01'], // same date last year
      ['quarter', '2025-11-03', '2025-10-01'],
      ['month', '2026-06-30', '2026-06-01'], // previous fiscal close
      ['quarter', '2026-06-30', '2026-04-01'],
    ])('a compared %s cell dated %s opens from %s', (columns, date, from) => {
      expect(open(columns, day(date), '2026-07-01', true)).toEqual({ from, to: date });
    });

    it.each([
      ['month', '2025-11-10', '2025-11-30', '2025-11-01'],
      ['quarter', '2025-12-15', '2025-12-31', '2025-10-01'],
    ])('a compared %s is never cut by a Desde inside it', (columns, dateFrom, date, from) => {
      expect(open(columns, day(date), dateFrom, true)).toEqual({ from, to: date });
    });

    it('a current one-day bucket keeps its own range: from === to does not make it a compared cell', () => {
      expect(open('month', day('2026-09-30'), '2026-09-30')).toEqual(day('2026-09-30'));
    });

    it('a name click opens Desde to Hasta, even with Desde in an earlier fiscal year', () => {
      expect(open('month', null, '2025-02-10')).toEqual({ from: '2025-02-10', to: '2026-11-03' });
    });
  });

  describe('drillRange outside Mes / Trimestre', () => {
    const at = { dateFrom: '2026-09-15', dateTo: '2026-11-03' };

    it('starts the ledger inside the fiscal year of the cell date: from Desde for the own date, else the year start', () => {
      const { drillRange } = hookWith(at, false);
      expect(drillRange({ range: null })).toEqual({ from: '2026-09-15', to: '2026-11-03' });
      expect(drillRange({ range: { from: '2026-11-03', to: '2026-11-03' } })).toEqual({ from: '2026-09-15', to: '2026-11-03' });
      expect(drillRange({ range: { from: '2025-11-03', to: '2025-11-03' } })).toEqual({ from: '2025-07-01', to: '2025-11-03' });
    });

    it('without a ledger start (P&L, Trial Balance) the cell range is returned untouched', () => {
      const { result } = renderHook(() => useBalanceAtDate({ years: YEARS, state: at, today: '2026-11-03', fmt, ui }));
      const range = { from: '2026-09-01', to: '2026-09-30' };
      expect(result.current.drillRange({ range })).toBe(range);
      expect(result.current.drillRange(null)).toBeNull();
    });
  });
});
