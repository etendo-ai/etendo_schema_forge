// @covers tools/app-shell/src/components/reports/dynamic/DynamicLedgerView.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicReportPanel.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicDrillPanel.jsx
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { clearSessionIdentity } from '@/lib/sessionIdentity.js';
import { MAX_PICKER_IDS } from '../reportUrlState.js';

// Mocks follow DynamicJournalView.vitest.jsx: the request boundary (useApiFetch), i18n and the picker/date stubs.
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
  PopupMultiSelector: ({ label, maxItems, onChange, 'data-testid': testId }) => <button type="button" data-testid={testId} data-max={maxItems} onClick={() => onChange('700', 'Ventas', ['Ventas'], [{ id: '700', name: 'Ventas' }])}>{label}</button>,
}));
vi.mock('@/components/reports/reportFilename.js', () => ({
  buildReportFilename: (id, format) => `${id}.${format}`,
}));

// Radix Select cannot be driven by jsdom: a native <select> double (the trigger's data-testid/id/data-value reach it).
vi.mock('@/components/ui/select', () => import('@/test/nativeSelectMock.jsx'));

import DynamicLedgerView from '../DynamicLedgerView.jsx';

const REPORT = {
  id: 'report-general-ledger',
  category: 'finance',
  body: 'ledger',
  title: { es_ES: 'Libro Mayor' },
  sections: [{ id: 'periodo', label: { es_ES: 'Periodo' } }, { id: 'alcance', label: { es_ES: 'Alcance' } }, { id: 'agrupacion', label: { es_ES: 'Agrupación' } }],
  labels: { ledgerNoValue: { es_ES: 'Sin valor' } },
  parameters: [
    { name: 'dateFrom', type: 'date', label: { es_ES: 'Desde' } },
    { name: 'dateTo', type: 'date', label: { es_ES: 'Hasta' } },
    { name: 'orgId', type: 'search', selector: 'org', hidden: true },
    { name: 'accountIds', type: 'search', selector: 'account', multi: true, label: { es_ES: 'Cuentas' } },
    { name: 'fromAccountId', type: 'search', selector: 'account', label: { es_ES: 'Desde la cuenta' } },
    { name: 'includeClosingEntries', type: 'toggle', default: false, label: { es_ES: 'Incluir cierres' } },
    { name: 'includeZero', type: 'toggle', default: false, label: { es_ES: 'Incluir sin movimientos' } },
    { name: 'showDimensions', type: 'toggle', default: false, label: { es_ES: 'Dimensiones' } },
    { name: 'bPartnerId', type: 'search', selector: 'bpartner', label: { es_ES: 'Contacto' }, groupByValue: 'bpartner' },
    { name: 'groupBy', type: 'select', label: { es_ES: 'Agrupar por' } },
  ],
};
const YEARS = [{ id: 'Y26', name: '2026', startDate: '2026-01-01', endDate: '2026-12-31' }];
const json = (body, { ok = true, status = 200 } = {}) => ({ ok, status, json: () => Promise.resolve(body) });

const L = (value, name, day, no, dr, cr, extra = {}) => ({
  value, name, account_id: `A${value}`, dateacct: day, fact_acct_group_id: `G${no}`, entry_no: no, documentno: `F-${no}`,
  document_type: 'AR Invoice', docbasetype: 'ARI', isreturn: 'N', description: '', bpname: '', amtacctdr: dr, amtacctcr: cr, ...extra,
});
const ROWS = [
  L('430', 'Clientes', '2026-02-10', 1, 100, 0, { bpname: 'Acme', description: 'Alquiler' }),
  L('430', 'Clientes', '2026-02-20', 2, 0, 30, { description: 'Abono' }),
  L('700', 'Ventas', '2026-02-10', 1, 0, 500),
];
const OPENING = [
  { value: '430', name: 'Clientes', account_id: 'A430', bpname: '', openingdr: 50, openingcr: 0, openingtotal: 50 },
  { value: '999', name: 'Sin movimientos', account_id: 'A999', bpname: '', openingdr: 70, openingcr: 0, openingtotal: 70 },
];
const ENTRY_ROWS = [
  { document_type: 'Factura', account_id: 'A430', account_no: '430', account_name: 'Clientes', amtacctdr: 100, amtacctcr: 0, doc_window: 'sales-invoice', doc_record_id: 'INV1', doc_query_key: '', doc_query_value: '' },
  { document_type: 'Factura', account_id: 'A700', account_no: '700', account_name: 'Ventas', amtacctdr: 0, amtacctcr: 100, doc_window: 'sales-invoice', doc_record_id: 'INV1', doc_query_key: '', doc_query_value: '' },
];

function route(url, init) {
  if (url.includes('/report-selectors/acctschema')) return Promise.resolve(json({ items: [{ id: 'S1', name: 'Schema' }] }));
  if (url.includes('/report-selectors/year')) return Promise.resolve(json({ items: YEARS }));
  if (url.endsWith('/render')) return Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(new Blob(['x'])) });
  if (url.endsWith('/report-general-ledger/query')) return Promise.resolve(json({ kind: 'rows', rows: ROWS, openingRows: OPENING }));
  if (url.endsWith('/report-journal-entries/query')) return Promise.resolve(json({ kind: 'rows', rows: ENTRY_ROWS }));
  return Promise.reject(new Error(`unexpected ${url} ${init?.body ?? ''}`));
}
const ledgerQueries = () => apiFetchMock.mock.calls
  .filter(([u]) => u === '/api/reports/report-general-ledger/query').map(([, i]) => JSON.parse(i.body).params);
const FULL = { 'report-journal-entries': 'full', 'report-general-ledger': 'full' };
const renderView = (props = {}) => render(<DynamicLedgerView report={REPORT} onBack={vi.fn()} selectedOrgId="O1" reportAccess={FULL} {...props} />);
const accounts = () => screen.queryAllByTestId('DynamicLedgerView__account');
const loaded = () => waitFor(() => expect(accounts().length).toBeGreaterThan(0));

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 3, 12));
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation(route);
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:x');
  globalThis.URL.revokeObjectURL = vi.fn();
});
afterEach(() => { vi.useRealTimers(); cleanup(); clearSessionIdentity(); });

describe('DynamicLedgerView — account blocks (ETP-6512)', () => {
  it('a confirmed filter queries at once (ETP-6510)', async () => {
    const queries = () => apiFetchMock.mock.calls.filter(([url]) => url.endsWith('/report-general-ledger/query')).map(([, init]) => JSON.parse(init.body).params);
    renderView();
    await loaded();
    expect(queries()).toHaveLength(1);
    fireEvent.change(screen.getByTestId('DynamicReportPanel__dateFrom'), { target: { value: '2026-02-01' } });
    await new Promise((r) => setTimeout(r, 100)); // well under QUERY_DEBOUNCE_MS
    expect(queries()).toHaveLength(2);
    expect(queries().at(-1).dateFrom).toBe('2026-02-01');
  });

  it('renders one block per account in code order, open by default, with opening, lines and running balance', async () => {
    renderView();
    await loaded();
    expect(accounts().map((r) => r.dataset.accountKey)).toEqual(['430', '700']);
    expect(accounts()[0]).toHaveTextContent('430 · Clientes');
    expect(screen.getAllByTestId('DynamicLedgerView__opening')[0]).toHaveTextContent('dynamicReportOpening');
    expect(screen.getAllByTestId('DynamicLedgerView__opening')[0]).toHaveTextContent('50,00');
    const lines = screen.getAllByTestId('DynamicLedgerView__line');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toHaveTextContent('Factura de Venta'); // docTypeLabel, not the dictionary name
    expect(lines[0]).not.toHaveTextContent('AR Invoice');
    expect(lines[0]).toHaveTextContent('Acme · Alquiler');
    expect(lines[0]).toHaveTextContent('150,00'); // 50 + 100
    expect(lines[1]).toHaveTextContent('120,00'); // 150 - 30
    expect(accounts()[0].querySelector('[data-testid="DynamicLedgerView__closing"]')).toHaveTextContent('120,00');
    expect(screen.getByTestId('DynamicLedgerView__totals')).toHaveTextContent('ledgerAccountCount:2');
  });

  it('the toggle collapses an account and opens it again', async () => {
    renderView();
    await loaded();
    const toggle = screen.getAllByTestId('DynamicLedgerView__toggle')[0];
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(screen.getAllByTestId('DynamicLedgerView__toggle')[0]).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getAllByTestId('DynamicLedgerView__line')).toHaveLength(1); // only 700's
    fireEvent.click(screen.getAllByTestId('DynamicLedgerView__toggle')[0]);
    expect(screen.getAllByTestId('DynamicLedgerView__line')).toHaveLength(3);
  });

  it('"collapse all" closes every account and "expand all" opens them', async () => {
    renderView();
    await loaded();
    fireEvent.click(screen.getByTestId('DynamicReportPanel__collapseAll'));
    expect(screen.queryAllByTestId('DynamicLedgerView__line')).toHaveLength(0);
    fireEvent.click(screen.getByTestId('DynamicReportPanel__expandAll'));
    expect(screen.getAllByTestId('DynamicLedgerView__line')).toHaveLength(3);
  });

  it('the search narrows the lines on screen without a new request', async () => {
    renderView();
    await loaded();
    const before = ledgerQueries().length;
    fireEvent.change(screen.getByTestId('DynamicLedgerView__search'), { target: { value: 'abono' } });
    expect(screen.getAllByTestId('DynamicLedgerView__line')).toHaveLength(1);
    expect(accounts().map((r) => r.dataset.accountKey)).toEqual(['430']);
    fireEvent.change(screen.getByTestId('DynamicLedgerView__search'), { target: { value: 'zzz' } });
    expect(screen.getByTestId('DynamicReportView__empty')).toBeInTheDocument();
    expect(ledgerQueries()).toHaveLength(before);
  });

  it('sorting by amount hides the running balance and shows the note', async () => {
    renderView();
    await loaded();
    expect(screen.queryByTestId('DynamicLedgerView__balanceHidden')).toBeNull();
    fireEvent.change(screen.getByTestId('DynamicLedgerView__sort'), { target: { value: 'amount' } });
    expect(screen.getByTestId('DynamicLedgerView__balanceHidden')).toHaveTextContent('ledgerBalanceHidden');
    const cells = within(screen.getAllByTestId('DynamicLedgerView__line')[0]).getAllByRole('cell');
    expect(cells.at(-1)).toHaveTextContent(/^$/);
    // the account closing stays the real one
    expect(accounts()[0].querySelector('[data-testid="DynamicLedgerView__closing"]')).toHaveTextContent('120,00');
  });

  it('grouping by contact adds a band per group with its own opening, labelling the empty one "Sin valor"', async () => {
    renderView();
    await loaded();
    fireEvent.change(screen.getByTestId('DynamicReportPanel__groupBy'), { target: { value: 'bpartner' } });
    const bands = screen.getAllByTestId('DynamicLedgerView__group');
    expect(bands.map((b) => b.textContent).join('|')).toMatch(/Acme/);
    expect(bands.map((b) => b.textContent).join('|')).toMatch(/Sin valor/);
  });

  it('includeZero adds the accounts with an opening and no lines, with no new request', async () => {
    renderView();
    await loaded();
    const before = ledgerQueries().length;
    fireEvent.click(screen.getByTestId('DynamicReportPanel__toggle-includeZero'));
    await waitFor(() => expect(accounts().map((r) => r.dataset.accountKey)).toEqual(['430', '700', '999']));
    expect(ledgerQueries()).toHaveLength(before);
  });
});

describe('DynamicLedgerView — includeZero from a drill-down link (ETP-6292)', () => {
  it('shows an account with an opening and no movement, closing at its opening, not the empty state', async () => {
    window.history.replaceState(null, '', '/?includeZero=true');
    apiFetchMock.mockImplementation((url, init) => (url.endsWith('/report-general-ledger/query')
      ? Promise.resolve(json({ kind: 'rows', rows: [], openingRows: [OPENING[1]] }))
      : route(url, init)));
    renderView();
    await loaded();
    expect(accounts().map((r) => r.dataset.accountKey)).toEqual(['999']);
    expect(screen.getByTestId('DynamicLedgerView__opening')).toHaveTextContent('70,00');
    expect(screen.getByTestId('DynamicLedgerView__closing')).toHaveTextContent('70,00');
    expect(screen.queryByTestId('DynamicLedgerView__line')).toBeNull();
    expect(screen.queryByTestId('DynamicReportView__empty')).toBeNull();
  });
});

describe('DynamicLedgerView — query params (ETP-6512)', () => {
  it('includeZero and showDimensions do NOT change the query params; includeClosingEntries does', async () => {
    renderView();
    await loaded();
    const first = ledgerQueries().at(-1);
    const before = ledgerQueries().length;
    expect(first.includeClosingEntries).toBe('false');
    expect(first).not.toHaveProperty('includeZero');
    expect(first).not.toHaveProperty('showDimensions');
    fireEvent.click(screen.getByTestId('DynamicReportPanel__toggle-includeZero'));
    fireEvent.click(screen.getByTestId('DynamicReportPanel__toggle-showDimensions'));
    await waitFor(() => expect(screen.getAllByTestId('DynamicLedgerView__account').length).toBe(3));
    expect(ledgerQueries()).toHaveLength(before);
    fireEvent.click(screen.getByTestId('DynamicReportPanel__toggle-includeClosingEntries'));
    await waitFor(() => expect(ledgerQueries().at(-1).includeClosingEntries).toBe('true'));
    expect(ledgerQueries().length).toBeGreaterThan(before);
  });

  it('an account filter cuts the loaded rows with no request, and the export still sends it', async () => {
    renderView();
    await loaded();
    const sent = ledgerQueries().length;
    fireEvent.click(screen.getByTestId('DynamicReportPanel__accountIds'));
    expect(accounts().map((r) => r.dataset.accountKey)).toEqual(['700']);
    fireEvent.click(screen.getByTestId('DynamicReportView__export-pdf'));
    await waitFor(() => expect(apiFetchMock.mock.calls.some(([u]) => u.endsWith('/render'))).toBe(true));
    expect(JSON.parse(apiFetchMock.mock.calls.find(([u]) => u.endsWith('/render'))[1].body).params.accountIds).toBe('700');
    expect(ledgerQueries()).toHaveLength(sent);
  });

  it('a dimension filter still asks the server', async () => {
    renderView();
    await loaded();
    const sent = ledgerQueries().length;
    fireEvent.click(screen.getByTestId('DynamicReportPanel__bPartnerId'));
    await waitFor(() => expect(ledgerQueries()).toHaveLength(sent + 1));
    expect(ledgerQueries().at(-1).bPartnerId).toBe('700');
  });

  it('an account range bound takes one account; the account list takes up to the picker cap', async () => {
    renderView();
    await loaded();
    expect(screen.getByTestId('DynamicReportPanel__fromAccountId')).toHaveAttribute('data-max', '1');
    expect(screen.getByTestId('DynamicReportPanel__accountIds')).toHaveAttribute('data-max', String(MAX_PICKER_IDS));
  });
});

describe('DynamicLedgerView — openingEntryAmount from a drill-down link (ETP-6512)', () => {
  const renderBody = () => JSON.parse(apiFetchMock.mock.calls.find(([u]) => u.endsWith('/render'))[1].body).params;
  const exportPdf = async () => {
    fireEvent.click(screen.getByTestId('DynamicReportView__export-pdf'));
    await waitFor(() => expect(apiFetchMock.mock.calls.some(([u]) => u.endsWith('/render'))).toBe(true));
  };

  it('carries openingEntryAmount "true" in the query and the export when the URL has it', async () => {
    window.history.replaceState(null, '', '/?openingEntryAmount=true');
    renderView();
    await loaded();
    expect(ledgerQueries().at(-1).openingEntryAmount).toBe('true');
    await exportPdf();
    expect(renderBody().openingEntryAmount).toBe('true');
  });

  it('carries no openingEntryAmount without it', async () => {
    renderView();
    await loaded();
    expect(ledgerQueries().at(-1)).not.toHaveProperty('openingEntryAmount');
    await exportPdf();
    expect(renderBody()).not.toHaveProperty('openingEntryAmount');
  });
});

describe('DynamicLedgerView — balanceAtDate from a drill-down link', () => {
  it('carries balanceAtDate "true" in the ledger query when the URL has it', async () => {
    window.history.replaceState(null, '', '/?balanceAtDate=true');
    renderView();
    await loaded();
    expect(ledgerQueries().at(-1).balanceAtDate).toBe('true');
  });

  it('carries no balanceAtDate without it', async () => {
    renderView();
    await loaded();
    expect(ledgerQueries().at(-1)).not.toHaveProperty('balanceAtDate');
  });
});

describe('DynamicLedgerView — export (ETP-6512)', () => {
  const renderParams = async () => {
    fireEvent.click(screen.getByTestId('DynamicReportView__export-pdf'));
    await waitFor(() => expect(apiFetchMock.mock.calls.some(([u]) => u.endsWith('/render'))).toBe(true));
    return JSON.parse(apiFetchMock.mock.calls.find(([u]) => u.endsWith('/render'))[1].body).params;
  };

  it('with nothing changed it sends "all", the date order and no search or grouping', async () => {
    renderView();
    await loaded();
    const params = await renderParams();
    expect(params).toMatchObject({ expandedAccounts: 'all', ledgerSort: 'date', includeZero: 'false', showDimensions: 'false' });
    expect(params.ledgerSearch).toBeUndefined();
    expect(params.ledgerGroupBy).toBeUndefined();
  });

  it('sends the open accounts after a flip, "none" when all are closed, and the search, order, grouping and includeZero as shown', async () => {
    renderView();
    await loaded();
    fireEvent.click(screen.getAllByTestId('DynamicLedgerView__toggle')[0]); // close 430
    fireEvent.change(screen.getByTestId('DynamicLedgerView__search'), { target: { value: ' ventas ' } });
    fireEvent.change(screen.getByTestId('DynamicLedgerView__sort'), { target: { value: 'amount' } });
    fireEvent.change(screen.getByTestId('DynamicReportPanel__groupBy'), { target: { value: 'bpartner' } });
    fireEvent.click(screen.getByTestId('DynamicReportPanel__toggle-includeZero'));
    expect(await renderParams()).toMatchObject({
      expandedAccounts: '700', ledgerSearch: 'ventas', ledgerSort: 'amount', ledgerGroupBy: 'bpartner', includeZero: 'true',
    });
    apiFetchMock.mockClear();
    apiFetchMock.mockImplementation(route);
    fireEvent.click(screen.getByTestId('DynamicReportPanel__collapseAll'));
    expect((await renderParams()).expandedAccounts).toBe('none');
  });
});

describe('DynamicLedgerView — drill to an entry (ETP-6512)', () => {
  it('an entry number opens the drill panel at that entry, highlighting the line of the account it came from', async () => {
    renderView();
    await loaded();
    fireEvent.click(screen.getAllByTestId('DynamicLedgerView__openEntry')[0]); // entry 1, account 430
    const rows = await screen.findAllByTestId('DynamicDrillPanel__entryRow');
    expect(screen.getByTestId('DynamicDrillPanel__crumb-report')).toHaveTextContent('Libro Mayor');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAttribute('data-source', 'true'); // 430 highlighted
    expect(rows[1]).not.toHaveAttribute('data-source');
    const entryQuery = apiFetchMock.mock.calls.map(([u, i]) => i && JSON.parse(i.body)).find((b) => b?.params?.factAcctGroupId);
    expect(entryQuery.params.factAcctGroupId).toBe('G1');
  });

  it('the line of another account highlights that account instead', async () => {
    renderView();
    await loaded();
    const buttons = screen.getAllByTestId('DynamicLedgerView__openEntry');
    fireEvent.click(buttons[2]); // entry 1 under account 700
    const rows = await screen.findAllByTestId('DynamicDrillPanel__entryRow');
    expect(rows[1]).toHaveAttribute('data-source', 'true');
    expect(rows[0]).not.toHaveAttribute('data-source');
  });
});

describe('DynamicLedgerView — the line page', () => {
  it('a collapsed account after a page filled exactly still shows its header, with no "show more"', async () => {
    const full = Array.from({ length: 300 }, (_, i) => L('430', 'Clientes', '2026-02-10', i + 1, 1, 0));
    apiFetchMock.mockImplementation((url, init) => (url.endsWith('/report-general-ledger/query')
      ? Promise.resolve(json({ kind: 'rows', rows: [...full, L('700', 'Ventas', '2026-02-10', 301, 0, 300)], openingRows: [] }))
      : route(url, init)));
    renderView();
    await loaded();
    // Close every account, open 430 alone: its 300 lines fill the page exactly, 700 stays closed.
    fireEvent.click(screen.getByTestId('DynamicReportPanel__collapseAll'));
    fireEvent.click(screen.getAllByTestId('DynamicLedgerView__toggle')[0]);
    expect(screen.getAllByTestId('DynamicLedgerView__line')).toHaveLength(300);
    expect(accounts().map((r) => r.dataset.accountKey)).toEqual(['430', '700']);
    expect(screen.queryByTestId('DynamicLedgerView__showMore')).toBeNull();
  });
});
