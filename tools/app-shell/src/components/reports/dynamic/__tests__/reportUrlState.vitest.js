// @covers tools/app-shell/src/components/reports/dynamic/reportUrlState.js
import { MAX_PICKER_IDS, readReportUrlState, reportOffers, reportUrlKeys, urlStateSpec, writeReportUrlState } from '../reportUrlState.js';

// The P&L's own definition (the contract's parameters), and a synthetic one that shares no
// parameter set with it: the helper must serve both with no change.
const PL = {
  parameters: [
    { name: 'orgId', type: 'search', selector: 'org', hidden: true },
    { name: 'yearId', type: 'search', selector: 'year' },
    { name: 'dateFrom', type: 'date' }, { name: 'dateTo', type: 'date' },
    { name: 'compareTo', type: 'toggle' },
    { name: 'columns', type: 'string', hidden: true },
    { name: 'bPartnerId', type: 'search', selector: 'bpartner' },
    { name: 'productId', type: 'search', selector: 'product' },
    { name: 'splitBy', type: 'string', hidden: true },
  ],
};
const SYNTHETIC = {
  parameters: [
    { name: 'acctSchemaId', type: 'search', selector: 'acctschema', hidden: true },
    { name: 'dateFrom', type: 'date' }, { name: 'dateTo', type: 'date' },
    { name: 'productId', type: 'search', selector: 'product' },
    { name: 'currencyId', type: 'search', selector: 'currency' }, // no picker for it in the panel (ETP-6417: the warehouse has one now)
    { name: 'hiddenProduct', type: 'search', selector: 'product', hidden: true },
  ],
};
const ORGS = ['ORG1', 'ORG2'];
const DEFAULTS = { orgId: 'ORG1', dateFrom: '2026-01-01', dateTo: '2026-11-17' };
const BASE = { orgId: 'ORG1', dateFrom: '2026-01-01', dateTo: '2026-11-17', bPartnerId: '', productId: '', compare: '', columns: 'total', splitBy: '' };

describe('reportUrlKeys / urlStateSpec', () => {
  it('derives the owned keys from each report definition', () => {
    expect(reportUrlKeys(PL)).toEqual(['orgId', 'dateFrom', 'dateTo', 'columns', 'compare', 'splitBy', 'bPartnerId', 'productId', '_display_bPartnerId', '_display_productId']);
    expect(reportUrlKeys(SYNTHETIC)).toEqual(['dateFrom', 'dateTo', 'productId', '_display_productId']);
    expect(reportUrlKeys({})).toEqual([]);
    expect(reportUrlKeys(undefined)).toEqual([]);
    expect(urlStateSpec(SYNTHETIC).pickers).toEqual([{ name: 'productId', selector: 'product' }]);
  });
});

describe('writeReportUrlState', () => {
  it('writes nothing for the defaults, and keeps other keys (report, category)', () => {
    expect(writeReportUrlState('', BASE, PL, DEFAULTS)).toBe('');
    expect(writeReportUrlState('?report=profit-loss&category=finance', BASE, PL, DEFAULTS)).toBe('?report=profit-loss&category=finance');
  });

  it('drops src (how the report was reached) and keeps the other foreign keys, including openingEntryAmount', () => {
    expect(writeReportUrlState('?report=x&category=finance&src=drilldown&openingEntryAmount=true', BASE, PL, DEFAULTS))
      .toBe('?report=x&category=finance&openingEntryAmount=true');
  });

  it('an untouched (or not yet known) period is absent; a changed one is written as a pair', () => {
    expect(writeReportUrlState('', { ...BASE, dateFrom: '', dateTo: '' }, PL, { orgId: 'ORG1' })).toBe('');
    expect(writeReportUrlState('', { ...BASE, dateFrom: '2026-10-01' }, PL, DEFAULTS)).toBe('?dateFrom=2026-10-01&dateTo=2026-11-17');
  });

  it('writes only the fields that differ, never display names, and clears a field set back to its default', () => {
    const state = { ...BASE, columns: 'month', compare: 'same-last-year', orgId: 'ORG2', splitBy: 'org', bPartnerId: 'A,B', _display_bPartnerId: 'Acme, Beta' };
    const search = writeReportUrlState('?report=profit-loss', state, PL, DEFAULTS);
    expect(Object.fromEntries(new URLSearchParams(search))).toEqual({
      report: 'profit-loss', orgId: 'ORG2', compare: 'same-last-year', columns: 'month', splitBy: 'org', bPartnerId: 'A,B',
    });
    expect(writeReportUrlState(search, BASE, PL, DEFAULTS)).toBe('?report=profit-loss');
  });

  it('a report without Columnas / comparison / org never gets those keys, whatever the state holds', () => {
    const state = { ...BASE, columns: 'month', compare: 'previous', orgId: 'ORG2', splitBy: 'org', productId: 'P1', dateFrom: '2026-03-01' };
    expect(Object.fromEntries(new URLSearchParams(writeReportUrlState('?report=x&columns=month', state, SYNTHETIC, DEFAULTS)))).toEqual({
      report: 'x', columns: 'month', dateFrom: '2026-03-01', dateTo: '2026-11-17', productId: 'P1',
    }); // `columns` is not this report's key: left exactly as found
  });
});

describe('readReportUrlState', () => {
  it('round-trips what writeReportUrlState wrote, for both definitions', () => {
    const state = { ...BASE, dateFrom: '2026-02-01', dateTo: '2026-02-28', columns: 'quarter', compare: 'previous', splitBy: 'product', productId: 'P1', orgId: 'ORG2' };
    expect(readReportUrlState(writeReportUrlState('', state, PL, DEFAULTS), PL, { orgIds: ORGS })).toEqual({
      orgId: 'ORG2', dateFrom: '2026-02-01', dateTo: '2026-02-28', columns: 'quarter', compare: 'previous', splitBy: 'product', productId: 'P1',
    });
    expect(readReportUrlState(writeReportUrlState('', state, SYNTHETIC, DEFAULTS), SYNTHETIC)).toEqual({ dateFrom: '2026-02-01', dateTo: '2026-02-28', productId: 'P1' });
  });

  it('a clean URL restores nothing', () => {
    expect(readReportUrlState('', PL)).toEqual({});
    expect(readReportUrlState('?report=profit-loss', PL)).toEqual({});
    expect(readReportUrlState(undefined, PL)).toEqual({});
  });

  it('only reads the keys of the report: a P&L link means nothing to the synthetic one', () => {
    const link = '?orgId=ORG2&columns=month&compare=previous&splitBy=org&dateFrom=2026-03-01&dateTo=2026-03-31&bPartnerId=B1&productId=P1';
    expect(readReportUrlState(link, SYNTHETIC, { orgIds: ORGS })).toEqual({ dateFrom: '2026-03-01', dateTo: '2026-03-31', productId: 'P1' });
  });

  it('drops a restored splitBy=org when the role reaches one org or none (ETP-6080)', () => {
    expect(readReportUrlState('?splitBy=org', PL, { orgIds: ['O1'] })).toEqual({});
    expect(readReportUrlState('?splitBy=org', PL)).toEqual({});
    expect(readReportUrlState('?splitBy=org', PL, { orgIds: ['O1', 'O2'] })).toEqual({ splitBy: 'org' });
    expect(readReportUrlState('?splitBy=product', PL, { orgIds: ['O1'] })).toEqual({ splitBy: 'product' });
  });

  it('ignores invalid values and falls back to the default', () => {
    const read = (q) => readReportUrlState(q, PL, { orgIds: ORGS });
    expect(read('?columns=week&compare=yesterday&splitBy=drop%20table')).toEqual({});
    expect(read('?dateFrom=2026-02-30&dateTo=2026-03-01')).toEqual({});
    expect(read('?dateFrom=2026-03-05&dateTo=2026-03-01')).toEqual({}); // reversed
    expect(read('?dateFrom=2026-03-01')).toEqual({}); // half a period
    expect(read('?dateFrom=2026-3-1&dateTo=2026-03-31')).toEqual({});
    expect(read("?bPartnerId=A,'B&productId=" + 'x'.repeat(65))).toEqual({});
    expect(read('?columns=total')).toEqual({}); // total is the default, never a restore
  });

  it('a filter holds at most MAX_PICKER_IDS ids: a longer list keeps the first ones', () => {
    const ids = Array.from({ length: 120 }, (_, i) => `ID${i}`);
    const patch = readReportUrlState(`?bPartnerId=${ids.join(',')}`, PL);
    expect(patch.bPartnerId.split(',')).toEqual(ids.slice(0, MAX_PICKER_IDS));
    expect(MAX_PICKER_IDS).toBe(100);
    // Duplicates count once, before the cap.
    expect(readReportUrlState(`?bPartnerId=${[...ids.slice(0, 99), ...ids.slice(0, 99), 'ID200', 'ID201'].join(',')}`, PL).bPartnerId.split(',')).toEqual([...ids.slice(0, 99), 'ID200']);
  });

  it('an org is restored only when the picker can offer it: unknown, 0 and * are ignored', () => {
    expect(readReportUrlState('?orgId=ORG2', PL, { orgIds: ORGS })).toEqual({ orgId: 'ORG2' });
    expect(readReportUrlState('?orgId=0123456789ABCDEF0123456789ABCDEF', PL, { orgIds: ORGS })).toEqual({});
    expect(readReportUrlState('?orgId=0', PL, { orgIds: ORGS })).toEqual({});
    expect(readReportUrlState('?orgId=*', PL, { orgIds: ORGS })).toEqual({});
    expect(readReportUrlState('?orgId=ORG2', PL)).toEqual({}); // no org list to check against
  });

  it('keeps picker ids as strings and takes no display names from the URL', () => {
    const patch = readReportUrlState('?bPartnerId=0123,ABC&_display_bPartnerId=Spoofed', PL);
    expect(patch).toEqual({ bPartnerId: '0123,ABC' });
  });
});

// ETP-6084: the period columns have their own marker, and the Trial Balance's pickers are persisted too.
describe('reportOffers / pickers of a chart-tree report (ETP-6084)', () => {
  const TB = {
    parameters: [
      { name: 'orgId', type: 'search', selector: 'org', hidden: true },
      { name: 'dateFrom', type: 'date' }, { name: 'dateTo', type: 'date' },
      { name: 'compareTo', type: 'toggle' },
      { name: 'fromAccountId', type: 'search', selector: 'account' },
      { name: 'projectId', type: 'search', selector: 'project' },
      { name: 'costCenterId', type: 'search', selector: 'costcenter' },
    ],
  };

  it('offers the comparison without the period columns when only compareTo is declared', () => {
    expect(reportOffers(TB)).toEqual({ columns: false, compare: true, splitBy: false });
    expect(reportOffers(PL)).toEqual({ columns: true, compare: true, splitBy: true });
    expect(urlStateSpec(TB).controls).toEqual(['compare']);
  });

  it('persists the project, cost centre and account pickers', () => {
    expect(urlStateSpec(TB).pickers.map((p) => p.name)).toEqual(['fromAccountId', 'projectId', 'costCenterId']);
    const state = { orgId: 'ORG1', dateFrom: '2026-01-01', dateTo: '2026-11-17', compare: 'previous', fromAccountId: 'A1', projectId: 'P1,P2', costCenterId: '' };
    const search = writeReportUrlState('', state, TB, DEFAULTS);
    expect(Object.fromEntries(new URLSearchParams(search))).toEqual({ compare: 'previous', fromAccountId: 'A1', projectId: 'P1,P2' });
    expect(readReportUrlState(search, TB, { orgIds: ORGS })).toEqual({ compare: 'previous', fromAccountId: 'A1', projectId: 'P1,P2' });
    expect(readReportUrlState('?columns=month', TB, { orgIds: ORGS })).toEqual({}); // not offered: ignored
  });
});

describe('chart-tree options in the URL (ETP-6084)', () => {
  const TB = {
    tree: 'chart',
    amountColumns: [{ field: 'debit', compare: 'optional' }],
    parameters: [
      { name: 'dateFrom', type: 'date' }, { name: 'dateTo', type: 'date' },
      { name: 'compareTo', type: 'toggle' },
      { name: 'bPartnerId', type: 'search', selector: 'bpartner', groupByValue: 'bpartner' },
      { name: 'groupBy', type: 'select' },
      { name: 'openingEntryAmount', type: 'toggle', default: true },
      { name: 'showOnlyAccountsWithValue', type: 'toggle', default: true },
    ],
  };
  const state = { ...BASE, groupBy: 'bpartner', openingEntryAmount: false, showOnlyAccountsWithValue: true, compareMovements: true };

  it('writes only what differs from the defaults and reads it back', () => {
    const search = writeReportUrlState('', state, TB, DEFAULTS);
    expect(Object.fromEntries(new URLSearchParams(search))).toEqual({ groupBy: 'bpartner', openingEntryAmount: 'false', compareMovements: 'true' });
    expect(readReportUrlState(search, TB, { orgIds: ORGS })).toEqual({ groupBy: 'bpartner', openingEntryAmount: false, compareMovements: true });
  });

  it('ignores a grouping the report does not offer and a malformed toggle', () => {
    expect(readReportUrlState('?groupBy=drop&openingEntryAmount=maybe', TB, { orgIds: ORGS })).toEqual({});
  });

  it('a non-chart report keeps its URL: none of these keys are owned or read', () => {
    expect(writeReportUrlState('', state, PL, DEFAULTS)).toBe('');
    expect(readReportUrlState('?groupBy=bpartner&openingEntryAmount=false&compareMovements=true', PL, { orgIds: ORGS })).toEqual({});
  });
});

// ETP-6417: a grouped-listing report (tree: 'groups', the Stock report) persists its date, comparison, grouping and sort.
describe('grouped listing (tree: groups)', () => {
  const STOCK = {
    tree: 'groups',
    parameters: [
      { name: 'orgId', type: 'search', selector: 'org', hidden: true },
      { name: 'M_Warehouse_ID', type: 'search', selector: 'warehouse' },
      { name: 'M_Product_Category_ID', type: 'search', selector: 'product-category' },
      { name: 'M_Product_ID', type: 'search', selector: 'product' },
      { name: 'includeZeroStock', type: 'toggle', default: false },
      { name: 'groupBy', type: 'select', default: 'warehouse' },
      { name: 'dateTo', type: 'date' },
      { name: 'compareDate', type: 'date', hidden: true, compareModes: ['previous-month', 'same-last-year', 'custom'] },
      { name: 'thenBy', type: 'select', options: [{ value: 'none' }, { value: 'category' }] },
      { name: 'measure', type: 'select', options: [{ value: 'both' }, { value: 'units' }] },
    ],
  };
  const state = { orgId: 'ORG1', dateTo: '2026-10-31', compare: 'same-last-year', compareDate: '', M_Warehouse_ID: 'W1,W2', includeZeroStock: true, groupBy: 'none', thenBy: 'none', measure: 'units', sortBy: 'qty', sortDir: 'desc' };

  it('writes only what differs from the default and reads it back (the warehouse and category are pickers now)', () => {
    const q = writeReportUrlState('', state, STOCK, { orgId: 'ORG1', dateTo: '2026-11-15' });
    expect(Object.fromEntries(new URLSearchParams(q))).toEqual({
      dateTo: '2026-10-31', compare: 'same-last-year', M_Warehouse_ID: 'W1,W2', includeZeroStock: 'true', groupBy: 'none', measure: 'units', sortBy: 'qty', sortDir: 'desc',
    });
    expect(readReportUrlState(q, STOCK, { orgIds: ORGS })).toMatchObject({ dateTo: '2026-10-31', compare: 'same-last-year', M_Warehouse_ID: 'W1,W2', includeZeroStock: true, groupBy: 'none', measure: 'units', sortBy: 'qty', sortDir: 'desc' });
  });

  it('ignores invalid values: a custom comparison with no date, an unknown sort or measure, a made-up date', () => {
    const patch = readReportUrlState('compare=custom&sortBy=drop&measure=all&dateTo=2026-02-30&thenBy=bogus', STOCK, { orgIds: ORGS });
    expect(patch).toEqual({});
    expect(readReportUrlState('compare=custom&compareDate=2026-01-31', STOCK, { orgIds: ORGS })).toMatchObject({ compare: 'custom', compareDate: '2026-01-31' });
  });

  it('reads only the comparisons the contract declares', () => {
    const only = { ...STOCK, parameters: STOCK.parameters.map((p) => (p.name === 'compareDate' ? { ...p, compareModes: ['same-last-year'] } : p)) };
    expect(urlStateSpec(only).groups.compare).toEqual(['same-last-year']);
    expect(readReportUrlState('compare=same-last-year', only, { orgIds: ORGS })).toMatchObject({ compare: 'same-last-year' });
    expect(readReportUrlState('compare=previous-month', only, { orgIds: ORGS })).toEqual({});
  });

  it('adds nothing to a report that is not a grouped listing', () => {
    expect(urlStateSpec(PL).groups).toEqual({ date: false, compare: false, thenBy: null, measure: false, sort: false });
  });
});

// ETP-6513 — the Journal's `list` (type families) and `number` (entry range) parameters.
describe('lists and numbers in the URL (ETP-6513)', () => {
  const OPTIONS = ['invoice', 'goods', 'payment'].map((value) => ({ value }));
  const JOURNAL = {
    parameters: [
      { name: 'dateFrom', type: 'date' }, { name: 'dateTo', type: 'date' },
      { name: 'entryFamily', type: 'list', multi: true, options: OPTIONS },
      { name: 'hiddenList', type: 'list', hidden: true, options: OPTIONS },
      { name: 'noOptions', type: 'list' },
      { name: 'fromEntryNo', type: 'number' }, { name: 'toEntryNo', type: 'number' },
      { name: 'hiddenNo', type: 'number', hidden: true },
    ],
  };

  it('owns the visible lists and numbers only', () => {
    const spec = urlStateSpec(JOURNAL);
    expect(spec.lists).toEqual([{ name: 'entryFamily', values: ['invoice', 'goods', 'payment'] }]);
    expect(spec.numbers).toEqual(['fromEntryNo', 'toEntryNo']);
    expect(reportUrlKeys(JOURNAL)).toEqual(expect.arrayContaining(['entryFamily', 'fromEntryNo', 'toEntryNo']));
    expect(reportUrlKeys(JOURNAL)).not.toContain('hiddenList');
    expect(urlStateSpec(PL).lists).toEqual([]);
  });

  it('writes a set list or number and omits an empty one, keeping other keys', () => {
    const state = { entryFamily: 'invoice,payment', fromEntryNo: '10', toEntryNo: '' };
    const search = writeReportUrlState('?report=report-journal-entries', state, JOURNAL, {});
    expect(Object.fromEntries(new URLSearchParams(search))).toEqual({ report: 'report-journal-entries', entryFamily: 'invoice,payment', fromEntryNo: '10' });
    expect(writeReportUrlState(search, { entryFamily: '', fromEntryNo: '', toEntryNo: '' }, JOURNAL, {})).toBe('?report=report-journal-entries');
  });

  it('reads them back (round trip)', () => {
    const search = '?entryFamily=invoice,payment&fromEntryNo=10&toEntryNo=999999999';
    expect(readReportUrlState(search, JOURNAL)).toEqual({ entryFamily: 'invoice,payment', fromEntryNo: '10', toEntryNo: '999999999' });
  });

  it('drops a list holding an unknown option, deduplicates a repeated one', () => {
    expect(readReportUrlState('?entryFamily=invoice,drop', JOURNAL)).toEqual({});
    expect(readReportUrlState('?entryFamily=goods,goods', JOURNAL)).toEqual({ entryFamily: 'goods' });
  });

  it('a number is 1 to 9 digits: anything else is dropped', () => {
    for (const bad of ['abc', '-1', '1.5', '1234567890', '']) {
      expect(readReportUrlState(`?fromEntryNo=${encodeURIComponent(bad)}`, JOURNAL)).toEqual({});
    }
    expect(readReportUrlState('?fromEntryNo=1', JOURNAL)).toEqual({ fromEntryNo: '1' });
  });

  it('a report without lists ignores those keys', () => {
    expect(readReportUrlState('?entryFamily=invoice&fromEntryNo=3', PL, { orgIds: ORGS })).toEqual({});
  });
});

describe('the General Ledger in the URL (ETP-6512)', () => {
  const GL = {
    body: 'ledger',
    parameters: [
      { name: 'dateFrom', type: 'date' }, { name: 'dateTo', type: 'date' },
      { name: 'accountIds', type: 'search', selector: 'account', multi: true },
      { name: 'fromAccountId', type: 'search', selector: 'account' },
      { name: 'includeClosingEntries', type: 'toggle', default: false },
      { name: 'includeZero', type: 'toggle', default: false },
      { name: 'openingEntryAmount', type: 'toggle', default: false, hidden: true },
      { name: 'groupBy', type: 'select' },
      { name: 'bPartnerId', type: 'search', selector: 'bpartner', groupByValue: 'bpartner' },
      { name: 'productId', type: 'search', selector: 'product', groupByValue: 'product' },
    ],
  };

  it('a picker spec carries multi: true only for multi params', () => {
    const { pickers } = urlStateSpec(GL);
    expect(pickers.find((p) => p.name === 'accountIds')).toEqual({ name: 'accountIds', selector: 'account', multi: true });
    expect(pickers.find((p) => p.name === 'fromAccountId')).toEqual({ name: 'fromAccountId', selector: 'account' });
  });

  it('a body "ledger" report persists its visible toggles and its grouping values; hidden toggles stay out', () => {
    const { chart } = urlStateSpec(GL);
    expect(chart.toggles.map((t) => t.name)).toEqual(['includeClosingEntries', 'includeZero']);
    expect(chart.groupBy).toEqual(['bpartner', 'product']);
  });

  it('a toggle is written only when it differs from its default, the grouping only when set, and both read back', () => {
    const base = { dateFrom: '2026-01-01', dateTo: '2026-02-01', includeClosingEntries: false, includeZero: false, groupBy: '' };
    const defaults = { dateFrom: '2026-01-01', dateTo: '2026-02-01' };
    expect(writeReportUrlState('', base, GL, defaults)).toBe('');
    const on = writeReportUrlState('', { ...base, includeClosingEntries: true, groupBy: 'bpartner' }, GL, defaults);
    expect(new URLSearchParams(on).get('includeClosingEntries')).toBe('true');
    expect(new URLSearchParams(on).get('groupBy')).toBe('bpartner');
    expect(new URLSearchParams(on).has('includeZero')).toBe(false);
    expect(readReportUrlState(on, GL)).toMatchObject({ includeClosingEntries: true, groupBy: 'bpartner' });
    expect(readReportUrlState('?groupBy=bogus', GL)).not.toHaveProperty('groupBy');
  });

  it('a report with neither tree "chart" nor body "ledger" adds nothing to the URL', () => {
    expect(urlStateSpec({ ...GL, body: 'entries' }).chart).toMatchObject({ toggles: [], groupBy: null });
  });
});

describe('aging report (body: "aging")', () => {
  const AGING = {
    body: 'aging',
    parameters: [
      { name: 'orgId', type: 'search', selector: 'org', hidden: true },
      { name: 'currentDate', type: 'date' },
      { name: 'bPartnerId', type: 'search', selector: 'bpartner' },
      { name: 'column1', type: 'number', default: 30 }, { name: 'column2', type: 'number', default: 60 },
      { name: 'column3', type: 'number', default: 90 }, { name: 'column4', type: 'number', default: 120 },
    ],
  };
  const STATE = { orgId: 'ORG1', dateTo: '2026-12-09', bPartnerId: '', column1: '30', column2: '60', column3: '90', column4: '120' };
  const OPENING = { orgId: 'ORG1', dateTo: '2026-12-09' };

  it('persists the single date as dateTo, and only when it differs from the default', () => {
    expect(writeReportUrlState('', STATE, AGING, OPENING)).toBe('');
    expect(writeReportUrlState('', { ...STATE, dateTo: '2026-11-30' }, AGING, OPENING)).toBe('?dateTo=2026-11-30');
    expect(readReportUrlState('?dateTo=2026-11-30', AGING, { orgIds: ORGS })).toMatchObject({ dateTo: '2026-11-30' });
  });

  it('a bracket at the default its contract declares is not written; a changed one is, and round-trips', () => {
    expect(writeReportUrlState('?column1=45&column2=60', STATE, AGING, OPENING)).toBe('');
    const search = writeReportUrlState('', { ...STATE, column1: '45' }, AGING, OPENING);
    expect(Object.fromEntries(new URLSearchParams(search))).toEqual({ column1: '45' });
    expect(readReportUrlState(search, AGING, { orgIds: ORGS })).toMatchObject({ column1: '45' });
  });

  it('a number with no declared default behaves as before: any value is written, an empty one is not', () => {
    const noDefault = { parameters: [{ name: 'limit', type: 'number' }] };
    expect(writeReportUrlState('', { limit: '25' }, noDefault, {})).toBe('?limit=25');
    expect(writeReportUrlState('?limit=25', { limit: '' }, noDefault, {})).toBe('');
  });

  it('a report that is not aging never persists currentDate as dateTo', () => {
    expect(writeReportUrlState('', { dateTo: '2026-11-30' }, { parameters: [{ name: 'currentDate', type: 'date' }] }, {})).toBe('');
  });
});

describe('the aging report in the URL (ETP-6631)', () => {
  const AGING = {
    body: 'aging',
    parameters: [
      { name: 'orgId', type: 'search', selector: 'org', hidden: true },
      { name: 'currentDate', type: 'date' },
      { name: 'bPartnerId', type: 'search', selector: 'bpartner' },
      { name: 'column1', type: 'number' }, { name: 'column2', type: 'number' }, { name: 'column3', type: 'number' }, { name: 'column4', type: 'number' },
    ],
  };
  const WITH_DEFAULTS = { ...AGING, parameters: AGING.parameters.map((p, i) => (p.name.startsWith('column') ? { ...p, default: 30 * Number(p.name.slice(6)) } : p)) };

  it('an emptied bracket survives a reload (written as `column4=`), and is not confused with the default', () => {
    const state = { orgId: 'ORG1', dateTo: '2026-12-09', bPartnerId: '', column1: '30', column2: '60', column3: '90', column4: '' };
    const search = writeReportUrlState('', state, WITH_DEFAULTS, { orgId: 'ORG1', dateTo: '2026-12-09' });
    expect(Object.fromEntries(new URLSearchParams(search))).toEqual({ column4: '' });
    expect(readReportUrlState(search, WITH_DEFAULTS, { orgIds: ORGS })).toMatchObject({ column4: '' });
    expect(readReportUrlState('', WITH_DEFAULTS, { orgIds: ORGS }).column4).toBeUndefined();
  });

  it('reads the date as dateTo, the contact and the four limits; ignores a made-up date and a non numeric limit', () => {
    expect(readReportUrlState('?dateTo=2026-11-30&bPartnerId=B1&column1=45&column2=75&column3=100&column4=130', AGING, { orgIds: ORGS }))
      .toMatchObject({ dateTo: '2026-11-30', bPartnerId: 'B1', column1: '45', column2: '75', column3: '100', column4: '130' });
    const bad = readReportUrlState('?dateTo=2026-13-45&column1=abc', AGING, { orgIds: ORGS });
    expect(bad.dateTo).toBeUndefined();
    expect(bad.column1).toBeUndefined();
  });

  it('does not own dateFrom: a link carrying it restores nothing for it', () => {
    expect(readReportUrlState('?dateFrom=2026-01-01', AGING, { orgIds: ORGS }).dateFrom).toBeUndefined();
  });
});
