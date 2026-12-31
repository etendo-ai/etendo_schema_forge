// @covers tools/app-shell/src/components/reports/dynamic/DynamicJournalView.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicReportPanel.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicDrillPanel.jsx
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toJournalEntries } from '@etendo-ai/schema-forge-cli/src/report-grouping.js';
import { clearSessionIdentity } from '@/lib/sessionIdentity.js';

// Mocks follow DynamicReportView.vitest.jsx: the request boundary (useApiFetch), i18n and the picker/date stubs.
const apiFetchMock = vi.fn();
vi.mock('@/lib/observability.js', () => ({ track: vi.fn() }));
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => apiFetchMock }));
vi.mock('@/i18n', () => ({
  useUI: () => (key, params) => (params ? `${key}:${Object.values(params).join(',')}` : key),
  useMenuLabel: () => (key) => key,
  useLocaleSwitch: () => ({ locale: 'es_ES' }),
}));
vi.mock('@/components/layout/PageMetaContext', () => ({ useSetPageMeta: vi.fn() }));
vi.mock('@/components/ui/date-field', () => ({
  DateField: ({ value, onChange, 'data-testid': testId }) => <input data-testid={testId} value={value} onChange={(e) => onChange(e.target.value)} />,
}));
vi.mock('@/components/reports/PopupMultiSelector.jsx', () => ({
  PopupMultiSelector: ({ label, onChange, 'data-testid': testId }) => <button type="button" data-testid={testId} onClick={() => onChange('B1', 'Acme', ['Acme'], [{ id: 'B1', name: 'Acme' }])}>{label}</button>,
}));
vi.mock('@/components/reports/reportFilename.js', () => ({
  buildReportFilename: (id, format) => `${id}.${format}`,
}));

// Radix Select cannot be driven by jsdom: a native <select> double (the trigger's data-testid/id/data-value reach it).
vi.mock('@/components/ui/select', () => import('@/test/nativeSelectMock.jsx'));

import DynamicJournalView from '../DynamicJournalView.jsx';

const FAMILIES = ['invoice', 'goods', 'payment'].map((value) => ({ value, label: { es_ES: `Fam-${value}` } }));
const REPORT = {
  id: 'report-journal-entries',
  category: 'finance',
  body: 'entries',
  title: { es_ES: 'Diario de Asientos' },
  sections: [{ id: 'periodo', label: { es_ES: 'Periodo' } }, { id: 'alcance', label: { es_ES: 'Alcance' } }],
  parameters: [
    { name: 'dateFrom', type: 'date', label: { es_ES: 'Desde' } },
    { name: 'dateTo', type: 'date', label: { es_ES: 'Hasta' } },
    { name: 'orgId', type: 'search', selector: 'org', hidden: true },
    { name: 'bPartnerId', type: 'search', selector: 'bpartner', label: { es_ES: 'Contacto' } },
    { name: 'entryFamily', type: 'list', label: { es_ES: 'Tipo' }, options: FAMILIES },
    { name: 'fromEntryNo', type: 'number', label: { es_ES: 'Desde el asiento' } },
    { name: 'toEntryNo', type: 'number', label: { es_ES: 'Hasta el asiento' } },
  ],
};
const YEARS = [{ id: 'Y26', name: '2026', startDate: '2026-01-01', endDate: '2026-12-31' }];
const json = (body, { ok = true, status = 200 } = {}) => ({ ok, status, json: () => Promise.resolve(body) });

const L = (group, day, no, extra, dr, cr, acct = ['430', 'Clientes']) => ({
  fact_acct_group_id: group, dateacct: day, entry_no: no, docbasetype: 'ARI', isreturn: 'N', document_type: 'AR Invoice',
  documentno: `F-${no}`, entry_family: 'invoice', bpname: '', entry_description: '', account_id: `A${acct[0]}`,
  account_no: acct[0], account_name: acct[1], amtacctdr: dr, amtacctcr: cr, ...extra,
});
const ROWS = [
  L('G1', '2026-02-10', 1, { bpname: 'Acme', entry_description: 'Alquiler' }, 100, 0),
  L('G1', '2026-02-10', 1, {}, 0, 100, ['700', 'Ventas']),
  L('G2', '2026-03-05', 2, { entry_family: 'payment', docbasetype: 'APP', document_type: 'AP Payment', bpname: 'Beta' }, 50, 0),
  L('G2', '2026-03-05', 2, { entry_family: 'payment', docbasetype: 'APP' }, 0, 40, ['572', 'Bancos']), // unbalanced
];
let rows;
const ENTRY_ROWS = [
  { document_type: 'AP factura', docbasetype: 'API', isreturn: 'N', account_id: 'A430', account_no: '430', account_name: 'Clientes', amtacctdr: 100, amtacctcr: 0, doc_window: 'sales-invoice', doc_record_id: 'INV1', doc_query_key: '', doc_query_value: '' },
  { document_type: 'AP factura', docbasetype: 'API', isreturn: 'N', account_id: 'A700', account_no: '700', account_name: 'Ventas', amtacctdr: 0, amtacctcr: 100, doc_window: 'sales-invoice', doc_record_id: 'INV1', doc_query_key: '', doc_query_value: '' },
];
const LEDGER = { kind: 'rows', rows: [{ value: '430', dateacct: '2026-02-10', fact_acct_group_id: 'G1', groupbyname: 'Acme', amtacctdr: 100, amtacctcr: 0 }], openingRows: [] };

function route(url, init) {
  if (url.includes('/report-selectors/acctschema')) return Promise.resolve(json({ items: [{ id: 'S1', name: 'Schema' }] }));
  if (url.includes('/report-selectors/year')) return Promise.resolve(json({ items: YEARS }));
  if (url.endsWith('/render')) return Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(new Blob(['x'])) });
  if (url.endsWith('/report-general-ledger/query')) return Promise.resolve(json(LEDGER));
  if (url.endsWith('/report-journal-entries/query')) {
    const { params } = JSON.parse(init.body);
    return Promise.resolve(json({ kind: 'rows', rows: params.factAcctGroupId ? ENTRY_ROWS : rows }));
  }
  return Promise.reject(new Error(`unexpected ${url}`));
}
const queries = () => apiFetchMock.mock.calls.filter(([u]) => u === '/api/reports/report-journal-entries/query').map(([, i]) => JSON.parse(i.body).params).filter((p) => !p.factAcctGroupId);
const FULL = { 'report-journal-entries': 'full', 'report-general-ledger': 'full' };
const renderView = (props = {}) => render(<DynamicJournalView report={REPORT} onBack={vi.fn()} selectedOrgId="O1" reportAccess={FULL} {...props} />);
const entryKeys = () => screen.queryAllByTestId('DynamicJournalView__entry').map((r) => r.dataset.entryKey);
const loaded = () => waitFor(() => expect(entryKeys().length).toBeGreaterThan(0));

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 3, 12));
  rows = ROWS;
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation(route);
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:x');
  globalThis.URL.revokeObjectURL = vi.fn();
});
afterEach(() => { vi.useRealTimers(); cleanup(); clearSessionIdentity(); });

describe('DynamicJournalView — list (ETP-6513)', () => {
  it('shows one row per entry, its totals and the unbalanced warning; entries start closed', async () => {
    renderView();
    await loaded();
    expect(entryKeys()).toEqual(['G1|2026-02-10', 'G2|2026-03-05']);
    expect(screen.queryAllByTestId('DynamicJournalView__line')).toHaveLength(0);
    expect(screen.getByTestId('DynamicJournalView__totalDebit')).toHaveTextContent('150,00');
    expect(screen.getByTestId('DynamicJournalView__totalCredit')).toHaveTextContent('140,00');
    expect(screen.getByTestId('DynamicJournalView__totals')).toHaveTextContent('journalEntryCount:2');
    expect(screen.getAllByTestId('DynamicJournalView__unbalanced')).toHaveLength(1);
    expect(screen.getByTestId('DynamicJournalView__unbalancedWarning')).toHaveTextContent('journalUnbalancedWarningOne');
  });

  it('prints the document through docTypeLabel: ARI shows its relabelled name, not the dictionary one', async () => {
    renderView();
    await loaded();
    const first = screen.getAllByTestId('DynamicJournalView__entry')[0];
    expect(first).toHaveTextContent('Factura de Venta');
    expect(first).not.toHaveTextContent('AR Invoice');
    expect(first).toHaveTextContent('F-1');
    expect(screen.getAllByTestId('DynamicJournalView__entry')[1]).toHaveTextContent('Pago');
  });

  it('expands and collapses one entry, then all, then none', async () => {
    renderView();
    await loaded();
    fireEvent.click(screen.getAllByTestId('DynamicJournalView__toggle')[0]);
    expect(screen.getAllByTestId('DynamicJournalView__line')).toHaveLength(2);
    expect(screen.getAllByTestId('DynamicJournalView__toggle')[0]).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getAllByTestId('DynamicJournalView__toggle')[0]);
    expect(screen.queryAllByTestId('DynamicJournalView__line')).toHaveLength(0);
    fireEvent.click(screen.getByTestId('DynamicReportPanel__expandAll'));
    expect(screen.getAllByTestId('DynamicJournalView__line')).toHaveLength(4);
    fireEvent.click(screen.getByTestId('DynamicReportPanel__collapseAll'));
    expect(screen.queryAllByTestId('DynamicJournalView__line')).toHaveLength(0);
  });

  it('groups by month with a band per group, and the panel has no account level select', async () => {
    renderView();
    await loaded();
    expect(screen.queryByTestId('DynamicReportPanel__level')).toBeNull();
    expect(screen.queryAllByTestId('DynamicJournalView__group')).toHaveLength(0);
    fireEvent.change(screen.getByTestId('DynamicReportPanel__groupBy'), { target: { value: 'month' } });
    const bands = screen.getAllByTestId('DynamicJournalView__group');
    expect(bands).toHaveLength(2);
    expect(bands[0]).toHaveTextContent(/febrero de 2026/i);
    expect(bands[0]).toHaveTextContent('100,00');
    expect(screen.getByTestId('DynamicReportView__chip-groupBy')).toHaveTextContent('journalGroupMonth');
  });

  it('searches on screen without a new request, and says so when nothing matches', async () => {
    renderView();
    await loaded();
    const before = queries().length;
    fireEvent.change(screen.getByTestId('DynamicJournalView__search'), { target: { value: 'beta' } });
    expect(entryKeys()).toEqual(['G2|2026-03-05']);
    expect(screen.getByTestId('DynamicJournalView__totals')).toHaveTextContent('journalEntryCount:1');
    fireEvent.change(screen.getByTestId('DynamicJournalView__search'), { target: { value: 'zzz' } });
    expect(screen.getByTestId('DynamicReportView__empty')).toBeInTheDocument();
    expect(queries()).toHaveLength(before);
  });

  it('searches the document type as shown (docTypeLabel), not the dictionary name', async () => {
    renderView();
    await loaded();
    fireEvent.change(screen.getByTestId('DynamicJournalView__search'), { target: { value: 'factura de venta' } });
    expect(entryKeys()).toEqual(['G1|2026-02-10']);
    fireEvent.change(screen.getByTestId('DynamicJournalView__search'), { target: { value: 'AR Invoice' } });
    expect(screen.getByTestId('DynamicReportView__empty')).toBeInTheDocument();
  });

  it('sorts by date descending and by entry number', async () => {
    renderView();
    await loaded();
    fireEvent.change(screen.getByTestId('DynamicJournalView__sort'), { target: { value: 'date:desc' } });
    expect(entryKeys()).toEqual(['G2|2026-03-05', 'G1|2026-02-10']);
    fireEvent.change(screen.getByTestId('DynamicJournalView__sort'), { target: { value: 'entry:asc' } });
    expect(entryKeys()).toEqual(['G1|2026-02-10', 'G2|2026-03-05']);
  });

  it('pages the list: 100 entries first, "show more" adds the rest', async () => {
    rows = Array.from({ length: 105 }, (_, i) => L(`G${i}`, '2026-02-10', i + 1, {}, 10, 10));
    renderView();
    await loaded();
    expect(entryKeys()).toHaveLength(100);
    expect(screen.getByTestId('DynamicJournalView__showMore')).toHaveTextContent('journalShowMore:100,105');
    fireEvent.click(screen.getByTestId('DynamicJournalView__showMore'));
    expect(entryKeys()).toHaveLength(105);
    expect(screen.queryByTestId('DynamicJournalView__showMore')).toBeNull();
  });
});

describe('DynamicJournalView — filters (ETP-6513)', () => {
  const exportParams = async () => {
    fireEvent.click(screen.getByTestId('DynamicReportView__export-pdf'));
    await waitFor(() => expect(apiFetchMock.mock.calls.some(([u]) => u.endsWith('/render'))).toBe(true));
    return JSON.parse(apiFetchMock.mock.calls.find(([u]) => u.endsWith('/render'))[1].body).params;
  };

  it('the type list cuts the loaded rows with no request, shows a chip and exports the values in option order', async () => {
    renderView();
    await loaded();
    const sent = queries().length;
    fireEvent.click(screen.getByTestId('DynamicReportPanel__list-entryFamily-payment'));
    expect(entryKeys()).toEqual(['G2|2026-03-05']);
    fireEvent.click(screen.getByTestId('DynamicReportPanel__list-entryFamily-invoice'));
    expect(entryKeys()).toEqual(['G1|2026-02-10', 'G2|2026-03-05']);
    expect(screen.getByTestId('DynamicReportView__chip-entryFamily')).toHaveTextContent('Fam-invoice, Fam-payment');
    expect((await exportParams()).entryFamily).toBe('invoice,payment');
    fireEvent.click(screen.getByTestId('DynamicReportPanel__list-entryFamily-invoice'));
    expect(entryKeys()).toEqual(['G2|2026-03-05']);
    expect(queries()).toHaveLength(sent);
  });

  it('the entry range accepts digits only (at most 9), cuts the loaded rows with no request and is exported as typed', async () => {
    renderView();
    await loaded();
    const sent = queries().length;
    fireEvent.change(screen.getByTestId('DynamicReportPanel__number-fromEntryNo'), { target: { value: '0a-2' } });
    expect(screen.getByTestId('DynamicReportPanel__number-fromEntryNo')).toHaveValue('02');
    expect(entryKeys()).toEqual(['G2|2026-03-05']);
    fireEvent.change(screen.getByTestId('DynamicReportPanel__number-toEntryNo'), { target: { value: '12345678901' } });
    expect(screen.getByTestId('DynamicReportPanel__number-toEntryNo')).toHaveValue('123456789');
    expect(screen.getByTestId('DynamicReportView__chip-entryRange')).toHaveTextContent('02 – 123456789');
    expect(await exportParams()).toMatchObject({ fromEntryNo: '02', toEntryNo: '123456789' });
    expect(queries()).toHaveLength(sent);
  });

  it('a dimension filter still asks the server', async () => {
    renderView();
    await loaded();
    const sent = queries().length;
    fireEvent.click(screen.getByTestId('DynamicReportPanel__bPartnerId'));
    await waitFor(() => expect(queries()).toHaveLength(sent + 1));
    expect(queries().at(-1).bPartnerId).toBe('B1');
  });

  it('the type and range selections persist in the URL', async () => {
    renderView();
    await loaded();
    fireEvent.click(screen.getByTestId('DynamicReportPanel__list-entryFamily-goods'));
    fireEvent.change(screen.getByTestId('DynamicReportPanel__number-fromEntryNo'), { target: { value: '7' } });
    await waitFor(() => {
      const q = new URLSearchParams(window.location.search);
      expect(q.get('entryFamily')).toBe('goods');
      expect(q.get('fromEntryNo')).toBe('7');
    });
  });
});

describe('DynamicJournalView — export (ETP-6513)', () => {
  const renderBody = async () => {
    fireEvent.click(screen.getByTestId('DynamicReportView__export-pdf'));
    await waitFor(() => expect(apiFetchMock.mock.calls.some(([u]) => u.endsWith('/render'))).toBe(true));
    return JSON.parse(apiFetchMock.mock.calls.find(([u]) => u.endsWith('/render'))[1].body).params;
  };

  it('with nothing opened, searched or grouped it sends "none" and the default order only', async () => {
    renderView();
    await loaded();
    const params = await renderBody();
    expect(params).toMatchObject({ expandedEntries: 'none', entrySort: 'date:asc' });
    expect(params.entryKeys).toBeUndefined();
    expect(params.entryGroupBy).toBeUndefined();
  });

  it('"expand all" sends "all"; flipping one entry afterwards sends the open keys', async () => {
    renderView();
    await loaded();
    fireEvent.click(screen.getByTestId('DynamicReportPanel__expandAll'));
    expect((await renderBody()).expandedEntries).toBe('all');
    apiFetchMock.mockClear();
    apiFetchMock.mockImplementation(route);
    fireEvent.click(screen.getAllByTestId('DynamicJournalView__toggle')[0]); // close G1
    expect((await renderBody()).expandedEntries).toBe('G2|2026-03-05');
  });

  it('sends the sort and the grouping as shown', async () => {
    renderView();
    await loaded();
    fireEvent.change(screen.getByTestId('DynamicJournalView__sort'), { target: { value: 'entry:desc' } });
    fireEvent.change(screen.getByTestId('DynamicReportPanel__groupBy'), { target: { value: 'family' } });
    expect(await renderBody()).toMatchObject({ entrySort: 'entry:desc', entryGroupBy: 'family' });
  });

  it('sends entryKeys only with a search: the listed keys, or "none" when nothing matches', async () => {
    renderView();
    await loaded();
    fireEvent.change(screen.getByTestId('DynamicJournalView__search'), { target: { value: 'beta' } });
    expect((await renderBody()).entryKeys).toBe('G2|2026-03-05');
    fireEvent.change(screen.getByTestId('DynamicJournalView__search'), { target: { value: 'zzz' } });
    // nothing listed disables nothing: the export button stays on the loaded data
    apiFetchMock.mockClear();
    apiFetchMock.mockImplementation(route);
    expect((await renderBody()).entryKeys).toBe('none');
  });
});

describe('DynamicJournalView — drill to an entry (ETP-6513)', () => {
  const openFirstEntry = async () => {
    renderView();
    await loaded();
    fireEvent.click(screen.getAllByTestId('DynamicJournalView__openEntry')[0]);
    await screen.findAllByTestId('DynamicDrillPanel__entryRow');
  };

  it('the entry heading is the Journal list label (docTypeLabel), never the raw document_type', async () => {
    await openFirstEntry();
    expect(screen.getByText('Factura de Compra')).toBeInTheDocument();
    expect(screen.queryByText('AP factura')).toBeNull();
  });

  it('an entry number opens the drill panel at that entry: crumbs report > entry, lines and the document', async () => {
    await openFirstEntry();
    expect(screen.getByTestId('DynamicDrillPanel__crumb-report')).toHaveTextContent('Diario de Asientos');
    expect(screen.getByTestId('DynamicDrillPanel__crumb-entry')).toHaveTextContent('dynamicReportEntry 1 (10/02/2026)');
    expect(screen.getAllByTestId('DynamicDrillPanel__entryRow')).toHaveLength(2);
    expect(screen.getByTestId('DynamicDrillPanel__openDocument')).toBeInTheDocument();
    const entryQuery = apiFetchMock.mock.calls.map(([u, i]) => [u, i && JSON.parse(i.body)]).find(([, b]) => b?.params?.factAcctGroupId);
    expect(entryQuery[1].params.factAcctGroupId).toBe('G1');
  });

  it('a line account opens its ledger, with the entry crumb going back to the entry', async () => {
    await openFirstEntry();
    fireEvent.click(screen.getAllByTestId('DynamicDrillPanel__openAccount')[0]);
    expect(await screen.findByTestId('DynamicDrillPanel__ledger')).toBeInTheDocument();
    expect(screen.getByTestId('DynamicDrillPanel__crumb-account')).toHaveTextContent('430 - Clientes');
    expect(screen.queryAllByTestId('DynamicDrillPanel__entryRow')).toHaveLength(0);
    fireEvent.click(screen.getByTestId('DynamicDrillPanel__crumb-entry'));
    expect(await screen.findAllByTestId('DynamicDrillPanel__entryRow')).toHaveLength(2);
  });

  it('without access to the General Ledger the lines are plain text', async () => {
    renderView({ reportAccess: { 'report-journal-entries': 'full' } });
    await loaded();
    fireEvent.click(screen.getAllByTestId('DynamicJournalView__openEntry')[0]);
    await screen.findAllByTestId('DynamicDrillPanel__entryRow');
    expect(screen.queryByTestId('DynamicDrillPanel__openAccount')).toBeNull();
  });

  it('closing the panel at the report crumb returns to the list', async () => {
    await openFirstEntry();
    fireEvent.click(screen.getByTestId('DynamicDrillPanel__crumb-report'));
    await waitFor(() => expect(screen.queryByTestId('DynamicDrillPanel')).toBeNull());
    expect(within(screen.getByTestId('DynamicJournalView__table')).getAllByTestId('DynamicJournalView__entry')).toHaveLength(2);
  });
});

describe('DynamicJournalView — "Abrir mayor completo" in the ledger step (ETP-6512)', () => {
  const openLedger = async (props) => {
    renderView(props);
    await loaded();
    fireEvent.click(screen.getAllByTestId('DynamicJournalView__openEntry')[0]);
    await screen.findAllByTestId('DynamicDrillPanel__entryRow');
    fireEvent.click(screen.getAllByTestId('DynamicDrillPanel__openAccount')[0]);
    await screen.findByTestId('DynamicDrillPanel__ledger');
  };

  it('shows a new-tab link to the General Ledger for the account, with its period and src=drilldown', async () => {
    await openLedger();
    const link = screen.getByTestId('DynamicDrillPanel__openFullLedger');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveTextContent('dynamicReportOpenFullLedger');
    const q = new URL(link.getAttribute('href'), 'http://x').searchParams;
    expect(q.get('report')).toBe('report-general-ledger');
    expect(q.get('accountIds')).toBe('430');
    expect(q.get('src')).toBe('drilldown');
    expect(q.get('dateFrom')).toBeTruthy();
  });

  it('has no link when the role cannot open the General Ledger', async () => {
    // The ledger step itself needs that access, so the panel is opened at an entry and its line account stays plain text.
    renderView({ reportAccess: { 'report-journal-entries': 'full' } });
    await loaded();
    fireEvent.click(screen.getAllByTestId('DynamicJournalView__openEntry')[0]);
    await screen.findAllByTestId('DynamicDrillPanel__entryRow');
    expect(screen.queryByTestId('DynamicDrillPanel__openFullLedger')).toBeNull();
  });
});


describe('DynamicJournalView — whole-entry balance and partial note', () => {
  const partialDebitOnly = (flags) => [L('G1', '2026-02-10', 1, flags, 100, 0)];

  it('a line-filtered entry that is balanced as a whole shows no unbalanced tag or warning, and the partial note', async () => {
    rows = partialDebitOnly({ entry_balanced: true, entry_partial: true });
    renderView();
    await loaded();
    expect(screen.queryByTestId('DynamicJournalView__unbalanced')).toBeNull();
    expect(screen.queryByTestId('DynamicJournalView__unbalancedWarning')).toBeNull();
    const note = screen.getByTestId('DynamicJournalView__partialNote');
    expect(note).toBeInTheDocument();
    // ETP-6594 CP-11: the shared warning banner, a status that cannot be dismissed.
    expect(note).toHaveAttribute('role', 'status');
    expect(within(note).queryByRole('button')).toBeNull();
  });

  it('an entry flagged unbalanced as a whole is still reported, even when its rows are partial', async () => {
    rows = partialDebitOnly({ entry_balanced: false, entry_partial: true });
    renderView();
    await loaded();
    expect(screen.getAllByTestId('DynamicJournalView__unbalanced')).toHaveLength(1);
    expect(screen.getByTestId('DynamicJournalView__unbalancedWarning')).toHaveTextContent('journalUnbalancedWarningOne');
    expect(screen.getByTestId('DynamicJournalView__partialNote')).toBeInTheDocument();
  });

  it.each([
    ['entry_partial false', { entry_balanced: true, entry_partial: false }],
    ['no flags', {}],
  ])('shows no partial note when rows carry %s', async (_name, flags) => {
    rows = [L('G1', '2026-02-10', 1, flags, 100, 0), L('G1', '2026-02-10', 1, flags, 0, 100, ['700', 'Ventas'])];
    renderView();
    await loaded();
    expect(screen.queryByTestId('DynamicJournalView__partialNote')).toBeNull();
  });
});

describe('DynamicJournalView — folded list (journals over 20,000 rows)', () => {
  // G1 comes on two days: two entries that share the group id.
  const FOLD_ROWS = [
    ...ROWS,
    L('G1', '2026-04-01', 3, {}, 7, 0, ['600', 'Compras']),
    L('G1', '2026-04-01', 3, {}, 0, 7, ['400', 'Proveedores']),
  ];
  const fold = (list) => ({ kind: 'entries', entries: toJournalEntries(list).map(({ lines, ...entry }) => entry) });
  /** Answers the list folded when asked to, and the lines of a group or the whole journal as rows. */
  const foldedRoute = (url, init) => {
    if (!url.endsWith('/report-journal-entries/query')) return route(url, init);
    const { params, fold: folded } = JSON.parse(init.body);
    const id = params.factAcctGroupId;
    if (id) return Promise.resolve(json({ kind: 'rows', rows: rows.filter((r) => r.fact_acct_group_id === id) }));
    return Promise.resolve(json(folded ? fold(rows) : { kind: 'rows', rows }));
  };
  /** Holds the next journal request matching `match` until the returned function answers it. */
  const holdRequest = (match) => {
    let answer;
    apiFetchMock.mockImplementation((url, init) => (url.endsWith('/report-journal-entries/query') && match(JSON.parse(init.body))
      ? new Promise((resolve) => { answer = resolve; })
      : foldedRoute(url, init)));
    return (response) => act(async () => { answer(response); });
  };
  const sent = () => apiFetchMock.mock.calls.filter(([u]) => u === '/api/reports/report-journal-entries/query').map(([, i]) => JSON.parse(i.body));
  const lineRequests = () => sent().filter((b) => b.params.factAcctGroupId);
  const lines = () => screen.queryAllByTestId('DynamicJournalView__line');
  const toggle = (i) => fireEvent.click(screen.getAllByTestId('DynamicJournalView__toggle')[i]);
  /** Longer than the query debounce, so "no request" means none is coming. */
  const settle = () => act(() => new Promise((resolve) => { setTimeout(resolve, 400); }));
  const renderFolded = async () => {
    rows = FOLD_ROWS;
    apiFetchMock.mockImplementation(foldedRoute);
    renderView();
    await loaded();
    expect(sent()[0].fold).toBe(true); // otherwise the mock answered rows and nothing below is about folding
  };

  it('asks for the folded list, also after a filter change', async () => {
    renderView();
    await loaded();
    fireEvent.click(screen.getByTestId('DynamicReportPanel__bPartnerId'));
    await waitFor(() => expect(sent().at(-1).params.bPartnerId).toBe('B1'));
    expect(sent().map((b) => b.fold)).toEqual(sent().map(() => true));
  });

  it('shows entries, totals, warning, search and grouping as with rows, with no line request', async () => {
    await renderFolded();
    expect(entryKeys()).toEqual(['G1|2026-02-10', 'G2|2026-03-05', 'G1|2026-04-01']);
    expect(screen.getAllByTestId('DynamicJournalView__entry')[0]).toHaveTextContent('Factura de Venta F-1AcmeAlquiler');
    expect(screen.getByTestId('DynamicJournalView__totalDebit')).toHaveTextContent('157,00');
    expect(screen.getByTestId('DynamicJournalView__totalCredit')).toHaveTextContent('147,00');
    expect(screen.getByTestId('DynamicJournalView__totals')).toHaveTextContent('journalEntryCount:3');
    expect(screen.getByTestId('DynamicJournalView__unbalancedWarning')).toHaveTextContent('journalUnbalancedWarningOne');
    fireEvent.change(screen.getByTestId('DynamicJournalView__search'), { target: { value: 'beta' } });
    expect(entryKeys()).toEqual(['G2|2026-03-05']);
    fireEvent.change(screen.getByTestId('DynamicJournalView__search'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('DynamicReportPanel__groupBy'), { target: { value: 'month' } });
    expect(screen.getAllByTestId('DynamicJournalView__group')).toHaveLength(3);
    await settle();
    expect(lines()).toHaveLength(0);
    expect(lineRequests()).toHaveLength(0);
  });

  it('opening an entry asks for its lines with the current params and shows only those of its day', async () => {
    await renderFolded();
    fireEvent.click(screen.getByTestId('DynamicReportPanel__bPartnerId'));
    await waitFor(() => expect(sent().at(-1).params.bPartnerId).toBe('B1'));
    await loaded();
    const listParams = sent().at(-1).params;
    toggle(0);
    await waitFor(() => expect(lines()).toHaveLength(2));
    expect(lines()[0]).toHaveTextContent('430');
    expect(lines()[1]).toHaveTextContent('700');
    await settle();
    expect(lineRequests()).toHaveLength(1);
    expect(lineRequests()[0].params).toEqual({ ...listParams, factAcctGroupId: 'G1' });
  });

  it('"expand all" asks once for the whole journal; "collapse all" asks nothing', async () => {
    await renderFolded();
    const before = sent().length;
    const answer = holdRequest((body) => !body.fold);
    fireEvent.click(screen.getByTestId('DynamicReportPanel__expandAll'));
    await settle();
    expect(sent()).toHaveLength(before + 1);
    expect(sent().at(-1)).not.toHaveProperty('fold');
    expect(lineRequests()).toHaveLength(0);
    await answer(json({ kind: 'rows', rows: FOLD_ROWS }));
    expect(lines()).toHaveLength(6);
    fireEvent.click(screen.getByTestId('DynamicReportPanel__collapseAll'));
    await settle();
    expect(lines()).toHaveLength(0);
    expect(sent()).toHaveLength(before + 1);
  });

  it('shows the line request loading and then failing inside the table, keeping the list', async () => {
    await renderFolded();
    const answer = holdRequest((body) => body.params.factAcctGroupId);
    toggle(0);
    const table = within(screen.getByTestId('DynamicJournalView__table'));
    expect(await table.findByTestId('DynamicDrillPanel__loading')).toBeInTheDocument();
    await waitFor(() => expect(lineRequests()).toHaveLength(1));
    await answer(json({ error: 'boom' }, { ok: false, status: 500 }));
    expect(table.getByTestId('DynamicDrillPanel__error')).toBeInTheDocument();
    expect(entryKeys()).toHaveLength(3);
  });

  it('refresh with an entry open asks for the list and then for its lines again', async () => {
    await renderFolded();
    toggle(0);
    await waitFor(() => expect(lines()).toHaveLength(2));
    const before = sent().length;
    fireEvent.click(screen.getByTestId('DynamicReportView__refresh'));
    await waitFor(() => expect(sent()).toHaveLength(before + 2));
    expect(sent().slice(before).map((b) => b.params.factAcctGroupId)).toEqual([undefined, 'G1']);
    await waitFor(() => expect(lines()).toHaveLength(2));
  });

  it('exports the open entry keys as with rows, without fold', async () => {
    await renderFolded();
    toggle(0);
    fireEvent.click(screen.getByTestId('DynamicReportView__export-pdf'));
    await waitFor(() => expect(apiFetchMock.mock.calls.some(([u]) => u.endsWith('/render'))).toBe(true));
    const body = JSON.parse(apiFetchMock.mock.calls.find(([u]) => u.endsWith('/render'))[1].body);
    expect(body.params.expandedEntries).toBe('G1|2026-02-10');
    expect(body).not.toHaveProperty('fold');
    expect(body.params).not.toHaveProperty('fold');
  });
});
