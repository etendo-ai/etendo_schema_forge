// @covers tools/app-shell/src/windows/custom/calendar/YearTableWithCloseStatus.jsx
// @covers tools/app-shell/src/windows/custom/calendar/yearPeriodStatus.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const mockApiFetch = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({
  useApiFetch: (...a) => mockApiFetch(...a),
}));

// Stub DataTable so we can drive YearTableWithCloseStatus's OWN column definitions (in
// particular the synthetic yearCloseStatus column's `render`) without pulling in the whole
// generic table implementation — mirrors PaymentHeaderTableBase.vitest.jsx's convention.
vi.mock('@/components/contract-ui', () => ({
  DataTable: (props) => {
    const { columns, data, token, apiBaseUrl } = props;
    return (
      <div data-testid="DataTable__stub">
        {(data ?? []).map((row) => (
          <div key={row.id} data-testid={`row-${row.id}`}>
            {columns.map((col) => (
              <div key={col.key} data-testid={`col-${col.key}-${row.id}`}>
                {col.render ? col.render(row, { entity: 'year', token, apiBaseUrl }) : String(row[col.key] ?? '')}
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  },
}));

import YearTableWithCloseStatus, { CurrentFiscalYearContext } from '../YearTableWithCloseStatus.jsx';
import { YEAR_PERIOD_STATUS_LABELS, YEAR_PERIOD_STATUS_VARIANTS } from '../yearPeriodStatus.jsx';

const YEARS = [
  { id: 'y1', fiscalYear: '2026', description: 'FY26' },
  { id: 'y2', fiscalYear: '2027', description: 'FY27' },
];

describe('YearTableWithCloseStatus', () => {
  beforeEach(() => {
    mockApiFetch.mockReset();
    global.fetch = vi.fn();
  });

  it('lists fiscalYear, etgoPeriodStatus, description in order', () => {
    expect(YearTableWithCloseStatus.listColumns.map((c) => c.key)).toEqual(
      ['fiscalYear', 'etgoPeriodStatus', 'description']);
  });

  it('declares the status as a real AD status column carrying the period-status labels and tones', () => {
    const col = YearTableWithCloseStatus.listColumns.find((c) => c.key === 'etgoPeriodStatus');
    expect(col).toMatchObject({ column: 'EM_Etgo_Period_Status', type: 'status' });
    expect(col.enumLabels).toBe(YEAR_PERIOD_STATUS_LABELS);
    expect(col.enumVariants).toBe(YEAR_PERIOD_STATUS_VARIANTS);
    expect(YEAR_PERIOD_STATUS_LABELS).toEqual({
      N: 'calendarYearStatusAllNeverOpened',
      O: 'calendarYearStatusAllOpened',
      C: 'calendarYearStatusAllClosed',
      P: 'calendarYearStatusAllPermanentlyClosed',
      M: 'calendarPeriodStatusMixed',
    });
    expect(YEAR_PERIOD_STATUS_VARIANTS).toEqual(
      { N: 'neutral', O: 'green', C: 'yellow', P: 'red', M: 'neutral' });
  });

  it('feeds the table the status column and makes no per-row request', () => {
    const apiFetch = vi.fn();
    mockApiFetch.mockReturnValue(apiFetch);
    render(<YearTableWithCloseStatus data={YEARS.map((y) => ({ ...y, etgoPeriodStatus: 'O' }))} apiBaseUrl="https://api.test/fiscal-calendar" />);

    expect(screen.getByTestId('col-etgoPeriodStatus-y1')).toHaveTextContent('O');
    expect(screen.getByTestId('col-etgoPeriodStatus-y2')).toHaveTextContent('O');
    expect(apiFetch).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  // ETP-5577 tour: step "open the year" must target the current year, not the first row.
  it('marks only the current fiscal year (provided by the window) for the guided tour', () => {
    global.fetch = vi.fn(() => new Promise(() => {}));
    // Newest first, like the grid: 2027 has no periods, 2026 is the current year.
    render(
      <CurrentFiscalYearContext.Provider value="2026">
        <YearTableWithCloseStatus data={[YEARS[1], YEARS[0]]} apiBaseUrl="https://api.test/fiscal-calendar" />
      </CurrentFiscalYearContext.Provider>
    );

    expect(document.querySelectorAll('[data-current-fiscal-year]')).toHaveLength(1);
    expect(screen.getByTestId('col-fiscalYear-y1').querySelector('[data-current-fiscal-year]')).not.toBeNull();
    expect(screen.getByTestId('col-fiscalYear-y2').querySelector('[data-current-fiscal-year]')).toBeNull();
  });

  it.each([
    ['string/string', '2026', '2026'],
    ['number/number', 2026, 2026],
    ['number year/string context', 2026, '2026'],
    ['string year/number context', '2026', 2026],
  ])('marks exactly the middle row of an ascending list (%s)', (_label, rowYear, ctxYear) => {
    global.fetch = vi.fn(() => new Promise(() => {}));
    const rows = [
      { id: 'a', fiscalYear: rowYear - 1 },
      { id: 'b', fiscalYear: rowYear },
      { id: 'c', fiscalYear: Number(rowYear) + 1 },
    ];
    render(
      <CurrentFiscalYearContext.Provider value={ctxYear}>
        <YearTableWithCloseStatus data={rows} apiBaseUrl="https://api.test/fiscal-calendar" />
      </CurrentFiscalYearContext.Provider>
    );

    expect(document.querySelectorAll('[data-current-fiscal-year]')).toHaveLength(1);
    expect(screen.getByTestId('col-fiscalYear-b').querySelector('[data-current-fiscal-year]')).not.toBeNull();
  });

  it.each([[undefined], [[]]])('renders no marker and does not crash when data is %j', (data) => {
    global.fetch = vi.fn(() => new Promise(() => {}));
    render(
      <CurrentFiscalYearContext.Provider value="2026">
        <YearTableWithCloseStatus data={data} apiBaseUrl="https://api.test/fiscal-calendar" />
      </CurrentFiscalYearContext.Provider>
    );

    expect(screen.getByTestId('DataTable__stub')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-current-fiscal-year]')).toHaveLength(0);
  });

  it.each([[null], ['1999']])('falls back to the first row when the current year is %s', (year) => {
    global.fetch = vi.fn(() => new Promise(() => {}));
    render(
      <CurrentFiscalYearContext.Provider value={year}>
        <YearTableWithCloseStatus data={[YEARS[1], YEARS[0]]} apiBaseUrl="https://api.test/fiscal-calendar" />
      </CurrentFiscalYearContext.Provider>
    );

    expect(document.querySelectorAll('[data-current-fiscal-year]')).toHaveLength(1);
    expect(screen.getByTestId('col-fiscalYear-y2').querySelector('[data-current-fiscal-year]')).not.toBeNull();
  });

  it('still renders the standard fiscalYear/description columns', () => {
    global.fetch = vi.fn(() => new Promise(() => {}));
    render(<YearTableWithCloseStatus data={[YEARS[0]]} apiBaseUrl="https://api.test/fiscal-calendar" />);

    expect(screen.getByTestId('col-fiscalYear-y1')).toHaveTextContent('2026');
    expect(screen.getByTestId('col-description-y1')).toHaveTextContent('FY26');
  });
});
