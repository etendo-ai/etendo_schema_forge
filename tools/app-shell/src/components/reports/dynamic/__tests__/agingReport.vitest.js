// @covers tools/app-shell/src/components/reports/dynamic/agingReport.js
import {
  agingAmountFields, agingBracketColumns, agingBracketDefaults, agingBracketsError, agingDocBalance, agingExportShowDetails, agingFilterRows, agingInitialState,
  agingIsOpen, agingNextSort, agingOverdueAmount, agingOverdueRows, agingQueryParams, agingRequestBody, agingShortcuts, agingSortRows, agingSource, agingTotals,
} from '../agingReport.js';

const REPORT = {
  id: 'aging-receivable',
  parameters: [
    { name: 'column1', default: 30 }, { name: 'column2', default: 60 }, { name: 'column3', default: 90 }, { name: 'column4', default: 120 },
    { name: 'docWindow', default: 'sales-invoice' },
  ],
};

describe('agingSource', () => {
  it('reads the contract neo endpoint/body, else the resource named as the report with an empty body', () => {
    expect(agingSource({ id: 'aging-receivable', neo: { endpoint: '/sws/neo/x', body: { recOrPay: 'RECEIVABLES' } } }))
      .toMatchObject({ url: '/sws/neo/x', body: { recOrPay: 'RECEIVABLES' } });
    expect(agingSource({ id: 'aging-receivable' })).toMatchObject({ url: '/sws/neo/aging-receivable', body: {} });
  });

  it('docWindow: the contract own value wins, else the hidden parameter default, else null', () => {
    expect(agingSource({ id: 'a', docWindow: 'purchase-invoice', parameters: [{ name: 'docWindow', default: 'sales-invoice' }] }).docWindow).toBe('purchase-invoice');
    expect(agingSource(REPORT).docWindow).toBe('sales-invoice');
    expect(agingSource({ id: 'a' }).docWindow).toBeNull();
  });
});

describe('agingInitialState / agingQueryParams / agingRequestBody', () => {
  it('starts on today, the contract bracket limits and no contact; every picker is cleared', () => {
    expect(agingInitialState('O1', '2026-12-09', REPORT, [{ name: 'bPartnerId' }])).toEqual({
      orgId: 'O1', dateTo: '2026-12-09', column1: '30', column2: '60', column3: '90', column4: '120',
      bPartnerId: '', _display_bPartnerId: '', _names_bPartnerId: null, _items_bPartnerId: null,
    });
    expect(agingInitialState('', '2026-12-09', {}, []).column1).toBe('');
  });

  it('the request uses the contract names: currentDate is the single date, glId the schema', () => {
    const state = { orgId: 'O1', dateTo: '2026-12-09', bPartnerId: 'B1', column1: '30', column2: '60', column3: '90', column4: '120' };
    expect(agingQueryParams(state, 'GL1')).toEqual({ orgId: 'O1', glId: 'GL1', currentDate: '2026-12-09', bPartnerId: 'B1', column1: '30', column2: '60', column3: '90', column4: '120' });
    expect(agingQueryParams({ ...state, bPartnerId: undefined, column2: undefined })).toMatchObject({ glId: '', bPartnerId: '', column2: '' });
  });

  it('the bracket limits are sent as typed: an empty one stays empty', () => {
    const state = { orgId: 'O1', dateTo: '2026-12-09', column1: '30', column2: '  ', column3: '95', column4: undefined };
    expect(agingQueryParams(state, '')).toMatchObject({ column1: '30', column2: '', column3: '95', column4: '' });
  });

  it('agingBracketsError judges only the active prefix the handler computes', () => {
    const ok = { column1: '30', column2: '60', column3: '90', column4: '120' };
    expect(agingBracketsError(ok)).toBeNull();
    expect(agingBracketsError({ ...ok, column1: '90', column2: '30' })).toBe('order');
    expect(agingBracketsError({ ...ok, column2: '30' })).toBe('order'); // equal is not ascending
    // emptying column2..4 is never an error, and what follows the first empty limit is ignored
    expect(agingBracketsError({ ...ok, column4: '' })).toBeNull();
    expect(agingBracketsError({ ...ok, column2: '', column3: '10' })).toBeNull();
    expect(agingBracketsError({ column1: '30', column2: '', column3: '', column4: '' })).toBeNull();
    // an empty column1 means the defaults: valid whatever follows
    expect(agingBracketsError({ ...ok, column1: '', column2: '5' })).toBeNull();
    expect(agingBracketDefaults(REPORT)).toEqual({ column1: '30', column2: '60', column3: '90', column4: '120' });
  });

  it('the body merges the contract body and params and always asks for the documents', () => {
    expect(agingRequestBody({ body: { recOrPay: 'RECEIVABLES' } })({ orgId: 'O1' })).toEqual({ recOrPay: 'RECEIVABLES', orgId: 'O1', showDetails: true });
  });
});

describe('agingBracketColumns / agingAmountFields', () => {
  const meta = { column1: 30, column2: 60, column3: 90, column4: 120, showBucket2: true, showBucket3: true, showBucket4: true, lastBucketLabel: '>120' };

  it('labels come from meta: 1-c1, c1-c2, ..., then the last bucket label', () => {
    expect(agingBracketColumns(meta)).toEqual([
      { field: 'days30', label: '1-30' }, { field: 'days60', label: '30-60' }, { field: 'days90', label: '60-90' },
      { field: 'days120', label: '90-120' }, { field: 'days150plus', label: '>120' },
    ]);
  });

  it('leaves out a bracket the handler did not activate; without meta every bracket shows', () => {
    expect(agingBracketColumns({ ...meta, showBucket3: false, showBucket4: false }).map((c) => c.field)).toEqual(['days30', 'days60', 'days150plus']);
    expect(agingBracketColumns(undefined).map((c) => c.field)).toEqual(['days30', 'days60', 'days90', 'days120', 'days150plus']);
  });

  it('with meta present but the showBucket flags absent, only the first and last brackets show (current behaviour)', () => {
    expect(agingBracketColumns({ column1: 30, lastBucketLabel: '>30' })).toEqual([
      { field: 'days30', label: '1-30' }, { field: 'days150plus', label: '>30' },
    ]);
  });

  it('amount fields run current, the brackets shown, total, credits, net', () => {
    expect(agingAmountFields(agingBracketColumns({ ...meta, showBucket2: false, showBucket3: false, showBucket4: false })))
      .toEqual(['current', 'days30', 'days150plus', 'total', 'credits', 'net']);
  });
});

describe('totals, document balance, filter, sort, fold', () => {
  const rows = [
    { bPartnerId: 'b1', bPartner: 'Álvaro SL', current: 10, days30: '5', total: 15, docs: [{ docNo: 'F-100', current: 10, days30: 5 }] },
    { bPartnerId: 'b2', bPartner: 'Zeta', current: 2.5, days30: null, total: 2.5, docs: [] },
  ];

  it('the footer adds up only the rows given, treating missing or non numeric as 0', () => {
    expect(agingTotals(rows, ['current', 'days30', 'total'])).toEqual({ current: 12.5, days30: 5, total: 17.5 });
    expect(agingTotals([rows[1]], ['current', 'days30'])).toEqual({ current: 2.5, days30: 0 });
    expect(agingTotals([], ['current'])).toEqual({ current: 0 });
  });

  it('a document balance is the sum of its buckets', () => {
    expect(agingDocBalance({ current: 1, days30: 2, days60: '3', days150plus: 4 })).toBe(10);
    expect(agingDocBalance(undefined)).toBe(0);
  });

  it('filters by contact name or document number ignoring case and accents; empty keeps everything', () => {
    expect(agingFilterRows(rows, 'alvaro')).toEqual([rows[0]]);
    expect(agingFilterRows(rows, 'f-100')).toEqual([rows[0]]);
    expect(agingFilterRows(rows, 'nope')).toEqual([]);
    expect(agingFilterRows(rows, '  ')).toBe(rows);
  });

  it('sorts by name or amount in both directions without touching the input', () => {
    expect(agingSortRows(rows, { field: 'bPartner', direction: 'desc' }).map((r) => r.bPartnerId)).toEqual(['b2', 'b1']);
    expect(agingSortRows(rows, { field: 'current', direction: 'asc' }).map((r) => r.bPartnerId)).toEqual(['b2', 'b1']);
    expect(rows.map((r) => r.bPartnerId)).toEqual(['b1', 'b2']);
    expect(agingSortRows(rows, null)).toBe(rows);
  });

  it('the first click sorts ascending, the next one on the same column flips it, another column restarts', () => {
    expect(agingNextSort({ field: 'bPartner', direction: 'desc' }, 'total')).toEqual({ field: 'total', direction: 'asc' });
    expect(agingNextSort({ field: 'total', direction: 'asc' }, 'total')).toEqual({ field: 'total', direction: 'desc' });
    expect(agingNextSort({ field: 'total', direction: 'desc' }, 'total')).toEqual({ field: 'total', direction: 'asc' });
  });

  it('a contact is open when the base says so, flipped by the toggled ones; the export asks for details only if one is open', () => {
    expect(agingIsOpen({ all: false, flipped: new Set() }, rows[0])).toBe(false);
    expect(agingIsOpen({ all: false, flipped: new Set(['b1']) }, rows[0])).toBe(true);
    expect(agingIsOpen({ all: true, flipped: new Set(['b1']) }, rows[0])).toBe(false);
    expect(agingExportShowDetails(rows, { all: false, flipped: new Set() })).toBe(false);
    expect(agingExportShowDetails(rows, { all: false, flipped: new Set(['b2']) })).toBe(true);
    expect(agingExportShowDetails(rows, { all: true, flipped: new Set() })).toBe(true);
  });
});

describe('agingOverdueAmount / agingOverdueRows / agingShortcuts', () => {
  const rows = [
    { bPartnerId: 'A', current: 10, days30: 0, days150plus: 0, docs: [{ docNo: '1', current: 10 }] },
    { bPartnerId: 'B', current: 5, days30: 2, days60: 3, docs: [{ docNo: '2', current: 5 }, { docNo: '3', days60: 3 }, { docNo: '4', days30: 2 }] },
    { bPartnerId: 'C', current: 1, days120: 4 },
  ];

  it('overdue is every bucket but current', () => {
    expect(agingOverdueAmount(rows[0])).toBe(0);
    expect(agingOverdueAmount(rows[1])).toBe(5);
    expect(agingOverdueAmount({ days30: -3, days60: 2 })).toBe(-1);
    expect(agingOverdueAmount(undefined)).toBe(0);
  });

  it('off keeps the rows as they are', () => {
    expect(agingOverdueRows(rows, false)).toBe(rows);
  });

  it('on drops fully-current contacts and current documents, keeping every column, and does not mutate the input', () => {
    const out = agingOverdueRows(rows, true);
    expect(out.map((r) => r.bPartnerId)).toEqual(['B', 'C']);
    expect(out[0].docs.map((d) => d.docNo)).toEqual(['3', '4']);
    expect(out[0]).toMatchObject({ current: 5, days30: 2, days60: 3 });
    expect(out[1]).not.toHaveProperty('docs');
    expect(rows[1].docs).toHaveLength(3);
  });

  it('shortcuts come from currentDate, known kinds only; today when none is declared', () => {
    const report = (shortcuts) => ({ parameters: [{ name: 'currentDate', shortcuts }] });
    expect(agingShortcuts(report(['today', 'lastMonthEnd', 'bogus']))).toEqual(['today', 'lastMonthEnd']);
    expect(agingShortcuts({ parameters: [{ name: 'currentDate' }] })).toEqual(['today']);
    expect(agingShortcuts({})).toEqual(['today']);
  });
});
