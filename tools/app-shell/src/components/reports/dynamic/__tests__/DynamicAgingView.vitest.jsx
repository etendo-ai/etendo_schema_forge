// @covers tools/app-shell/src/components/reports/dynamic/DynamicAgingView.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicAgingPanel.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicAgingTable.jsx
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import contract from '@generated/aging-receivable/report-contract.json';
import payableContract from '@generated/aging-payable/report-contract.json';
import { formatCurrency } from '@/lib/formatCurrency.js';

const apiFetchMock = vi.fn();
const trackMock = vi.fn();
vi.mock('@/lib/observability.js', () => ({ track: (...args) => trackMock(...args) }));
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
  PopupMultiSelector: ({ label, onChange, 'data-testid': testId }) => (
    <button type="button" data-testid={testId} onClick={() => onChange('B1', 'Beta', ['Beta'], null)}>{label}</button>
  ),
}));
vi.mock('@/components/ui/select', () => import('@/test/nativeSelectMock.jsx'));

import DynamicAgingView from '../DynamicAgingView.jsx';

const REPORT = { id: contract.reportId, category: contract.category, title: contract.title, parameters: contract.parameters, sections: contract.sections, body: contract.body, outputs: contract.outputs };
const json = (body, ok = true, status = 200) => ({ ok, status, json: () => Promise.resolve(body), blob: () => Promise.resolve(new Blob(['x'])) });
const ANSWER = {
  response: {
    meta: { column1: 15, column2: 45, column3: 90, column4: 120, showBucket2: true, showBucket3: false, showBucket4: false, lastBucketLabel: '>45' },
    data: [
      { bPartnerId: 'B2', bPartner: 'Zeta SA', current: 100, days30: 10, days60: 0, days150plus: 5, total: 115, credits: -15, net: 100,
        docs: [{ invoiceId: 'INV2', docNo: 'F-200', dateInvoiced: '2026-11-01', current: 100, days30: 10, days150plus: 5 }] },
      { bPartnerId: 'B1', bPartner: 'Alfa SL', current: 50, days30: 20, days60: 5, days150plus: 0, total: 75, credits: 0, net: 75,
        docs: [{ invoiceId: 'INV1', docNo: 'F-100', dateInvoiced: '2026-10-31', current: 50, days30: 20, days60: 5 }] },
    ],
  },
};

let answer;
let spec = 'aging-receivable';
function route(url, init) {
  if (url.endsWith(`/${spec}`)) return Promise.resolve(typeof answer === 'function' ? answer(JSON.parse(init.body)) : json(answer));
  if (url.endsWith('/render')) return Promise.resolve(json({}));
  if (url.includes('acctschema')) return Promise.resolve(json({ items: [{ id: 'GL1', name: 'Schema' }] }));
  return Promise.resolve(json({ items: [] }));
}
const queries = () => apiFetchMock.mock.calls.filter(([url]) => url.endsWith(`/${spec}`)).map(([, init]) => JSON.parse(init.body));
const renderBody = () => JSON.parse(apiFetchMock.mock.calls.filter(([url]) => url.endsWith('/render')).at(-1)[1].body);
const sent = (name) => trackMock.mock.calls.filter(([event]) => event === name).map(([, props]) => props);
const renderView = (props = {}) => render(<DynamicAgingView report={REPORT} onBack={vi.fn()} selectedOrgId="O1" {...props} />);
const loaded = async () => { await screen.findAllByTestId('DynamicAgingTable__contact'); await waitFor(() => expect(sent('report_opened')).toHaveLength(1)); };
const contactNames = () => screen.getAllByTestId('DynamicAgingTable__contact').map((r) => within(r).getAllByRole('cell')[0].textContent);

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 9, 12));
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:x');
  globalThis.URL.revokeObjectURL = vi.fn();
  answer = ANSWER;
  spec = 'aging-receivable';
  trackMock.mockReset();
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation(route);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('DynamicAgingView — opening and filters', () => {
  it("opens at today's local date, asks for the documents, and emits report_opened but no filter event", async () => {
    renderView({ source: 'menu' });
    await loaded();
    expect(queries()).toHaveLength(1);
    expect(queries()[0]).toMatchObject({ orgId: 'O1', glId: 'GL1', currentDate: '2026-12-09', bPartnerId: '', column1: '30', column4: '120', showDetails: true });
    expect(screen.getByTestId('DynamicReportPanel__dateTo')).toHaveValue('2026-12-09');
    expect(sent('report_opened')[0]).toMatchObject({ specName: 'aging-receivable', source: 'menu', outcome: 'success' });
    expect(sent('report_filter_applied')).toEqual([]);
  });

  it('a date change sends one request and emits one report_filter_applied (period)', async () => {
    renderView();
    await loaded();
    fireEvent.change(screen.getByTestId('DynamicReportPanel__dateTo'), { target: { value: '2026-11-30' } });
    await waitFor(() => expect(sent('report_filter_applied')).toHaveLength(1));
    expect(queries()).toHaveLength(2);
    expect(queries()[1].currentDate).toBe('2026-11-30');
    expect(sent('report_filter_applied')[0]).toMatchObject({ type: 'period', outcome: 'success' });
  });

  it('a contact change sends one request and one event (business_partner)', async () => {
    renderView();
    await loaded();
    fireEvent.click(screen.getByTestId('DynamicReportPanel__bPartnerId'));
    await waitFor(() => expect(sent('report_filter_applied')).toHaveLength(1));
    expect(queries()).toHaveLength(2);
    expect(queries()[1].bPartnerId).toBe('B1');
    expect(sent('report_filter_applied')[0].type).toBe('business_partner');
  });

  it('a bracket change sends a request but is not marked as a filter event', async () => {
    renderView();
    await loaded();
    fireEvent.change(screen.getByTestId('DynamicReportPanel__number-column1'), { target: { value: '45' } });
    await waitFor(() => expect(queries()).toHaveLength(2));
    expect(queries()[1].column1).toBe('45');
    await waitFor(() => expect(screen.queryByTestId('DynamicReportView__loading')).toBeNull());
    expect(sent('report_filter_applied')).toEqual([]);
  });

  it('only Tramo 1 shows its default as placeholder; emptying Tramo 4 sends it empty and the table shows 3 brackets + ">90"', async () => {
    renderView();
    await loaded();
    expect(screen.getByTestId('DynamicReportPanel__number-column1')).toHaveAttribute('placeholder', '30');
    expect(screen.getByTestId('DynamicReportPanel__number-column4')).toHaveAttribute('placeholder', '');
    answer = { response: { ...ANSWER.response, meta: { column1: 30, column2: 60, column3: 90, column4: 120, showBucket2: true, showBucket3: true, showBucket4: false, lastBucketLabel: '>90' } } };
    fireEvent.change(screen.getByTestId('DynamicReportPanel__number-column4'), { target: { value: '' } });
    await waitFor(() => expect(queries()).toHaveLength(2));
    expect(queries()[1]).toMatchObject({ column1: '30', column3: '90', column4: '' });
    expect(await screen.findByText('>90')).toBeInTheDocument();
    expect(screen.getByText('60-90')).toBeInTheDocument();
    expect(screen.queryByText('90-120')).toBeNull();
    expect(screen.queryByTestId('DynamicAgingPanel__bracketsError')).toBeNull();
    expect(window.location.search).toContain('column4=');
  });

  it('an empty Tramo 1 is sent empty (the handler falls back to the four defaults) with no error', async () => {
    renderView();
    await loaded();
    fireEvent.change(screen.getByTestId('DynamicReportPanel__number-column1'), { target: { value: '' } });
    await waitFor(() => expect(queries()).toHaveLength(2));
    expect(queries()[1].column1).toBe('');
    expect(screen.queryByTestId('DynamicAgingPanel__bracketsError')).toBeNull();
  });

  it('limits after the first empty one are ignored by the validation', async () => {
    renderView();
    await loaded();
    fireEvent.change(screen.getByTestId('DynamicReportPanel__number-column2'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('DynamicReportPanel__number-column3'), { target: { value: '5' } });
    await waitFor(() => expect(queries().length).toBeGreaterThan(1));
    expect(screen.queryByTestId('DynamicAgingPanel__bracketsError')).toBeNull();
  });

  it('non-ascending limits show a message, send nothing, keep the data and disable the exports; fixing them resumes', async () => {
    renderView();
    await loaded();
    fireEvent.change(screen.getByTestId('DynamicReportPanel__number-column1'), { target: { value: '50' } });
    fireEvent.change(screen.getByTestId('DynamicReportPanel__number-column2'), { target: { value: '40' } });
    expect(screen.getByTestId('DynamicAgingPanel__bracketsError')).toHaveTextContent('agingBracketsOrder');
    expect(screen.getByTestId('DynamicReportView__export-pdf')).toBeDisabled();
    fireEvent.change(screen.getByTestId('DynamicReportPanel__dateTo'), { target: { value: '2026-11-30' } });
    await new Promise((r) => { setTimeout(r, 500); });
    expect(queries()).toHaveLength(1);
    expect(screen.getAllByTestId('DynamicAgingTable__contact')).toHaveLength(2);
    expect(sent('report_filter_applied')).toEqual([]);
    fireEvent.change(screen.getByTestId('DynamicReportPanel__number-column2'), { target: { value: '60' } });
    await waitFor(() => expect(queries()).toHaveLength(2));
    expect(queries()[1]).toMatchObject({ column1: '50', column2: '60', currentDate: '2026-11-30' });
    expect(screen.queryByTestId('DynamicAgingPanel__bracketsError')).toBeNull();
    expect(screen.getByTestId('DynamicReportView__export-pdf')).not.toBeDisabled();
  });

  it('"Limpiar filtros" goes back to the initial state and emits no event', async () => {
    renderView();
    await loaded();
    fireEvent.click(screen.getByTestId('DynamicReportPanel__bPartnerId'));
    await waitFor(() => expect(sent('report_filter_applied')).toHaveLength(1));
    const sentBefore = queries().length;
    fireEvent.click(screen.getByTestId('DynamicReportPanel__reset'));
    await new Promise((r) => { setTimeout(r, 400); }); // past the debounce: a kept answer sends nothing
    expect(queries()).toHaveLength(sentBefore);
    expect(screen.queryByTestId('DynamicReportView__loading')).toBeNull();
    expect(sent('report_filter_applied')).toHaveLength(1);
  });
});

describe('DynamicAgingView — date shortcuts', () => {
  const SHORTCUTS = ['today', 'lastMonthEnd', 'lastQuarterEnd', 'lastFiscalYearEnd'];

  it('renders the shortcuts the contract declares, with today pressed on opening', async () => {
    renderView();
    await loaded();
    for (const kind of SHORTCUTS) expect(screen.getByTestId(`DynamicReportPanel__shortcut-${kind}`)).toBeInTheDocument();
    expect(screen.getByTestId('DynamicReportPanel__shortcut-today')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('DynamicReportPanel__shortcut-lastMonthEnd')).toHaveAttribute('aria-pressed', 'false');
  });

  it.each([
    ['lastMonthEnd', '2026-11-30'],
    ['lastQuarterEnd', '2026-09-30'],
    ['lastFiscalYearEnd', '2025-12-31'],
  ])('%s sets the date to %s, sends one request and emits one period filter event', async (kind, date) => {
    renderView();
    await loaded();
    await waitFor(() => expect(screen.getByTestId(`DynamicReportPanel__shortcut-${kind}`)).not.toBeDisabled());
    fireEvent.click(screen.getByTestId(`DynamicReportPanel__shortcut-${kind}`));
    await waitFor(() => expect(sent('report_filter_applied')).toHaveLength(1));
    expect(screen.getByTestId('DynamicReportPanel__dateTo')).toHaveValue(date);
    expect(queries()).toHaveLength(2);
    expect(queries()[1].currentDate).toBe(date);
    expect(sent('report_filter_applied')[0]).toMatchObject({ type: 'period', outcome: 'success' });
    expect(screen.getByTestId(`DynamicReportPanel__shortcut-${kind}`)).toHaveAttribute('aria-pressed', 'true');
  });

  it('the opening default (today) emits no filter event', async () => {
    renderView();
    await loaded();
    expect(sent('report_filter_applied')).toEqual([]);
  });

  it('a contract without declared shortcuts keeps only "today"', async () => {
    const params = REPORT.parameters.map(({ shortcuts, ...rest }) => rest);
    renderView({ report: { ...REPORT, parameters: params } });
    await loaded();
    expect(screen.getByTestId('DynamicReportPanel__shortcut-today')).toBeInTheDocument();
    expect(screen.queryByTestId('DynamicReportPanel__shortcut-lastMonthEnd')).toBeNull();
  });
});

const OVERDUE_ROWS = [
  { bPartnerId: 'B2', bPartner: 'Zeta SA', current: 0, days30: 10, days60: 0, days150plus: 5, total: 15, credits: 20, net: -5,
    docs: [{ invoiceId: 'INV2', docNo: 'F-200', dateInvoiced: '2026-11-01', days30: 10, days60: 0, days150plus: 5 }] },
  { bPartnerId: 'B1', bPartner: 'Alfa SL', current: 0, days30: 20, days60: 5, days150plus: 0, total: 25, credits: 3, net: 22,
    docs: [{ invoiceId: 'INV1', docNo: 'F-100', dateInvoiced: '2026-10-31', days30: 20, days60: 5 }] },
];
const CURRENT_ONLY = { bPartnerId: 'B3', bPartner: 'Gamma LLC', current: 40, total: 40, credits: 0, net: 40, docs: [] };
const CURRENT_DOC = { invoiceId: 'CURRENT', docNo: 'F-CURRENT', dateInvoiced: '2026-12-01', current: 100 };
const NORMAL_ROWS = [
  { ...OVERDUE_ROWS[0], current: 100, total: 115, net: 95, docs: [...OVERDUE_ROWS[0].docs, CURRENT_DOC] },
  { ...OVERDUE_ROWS[1], current: 50, total: 75, net: 72 },
  CURRENT_ONLY,
];

function agingAnswer({ overdueOnly, currentDate, bPartnerId, column4 }) {
  let data = overdueOnly ? OVERDUE_ROWS : NORMAL_ROWS;
  const meta = { ...ANSWER.response.meta, overdueOnly: overdueOnly === true };
  if (overdueOnly && currentDate === '2026-11-30') data = [OVERDUE_ROWS[1]];
  if (overdueOnly && column4 === '') {
    Object.assign(meta, { lastBucketLabel: '>90', showBucket3: true });
    data = data.map((row) => ({ ...row, days90: row.days150plus, days150plus: 0 }));
  }
  if (bPartnerId) data = data.filter((row) => row.bPartnerId === bPartnerId);
  return json({ response: { meta, data } });
}

const overdueToggle = () => screen.getByTestId('DynamicReportPanel__toggle-overdueOnly');
const findContact = (name) => screen.getAllByTestId('DynamicAgingTable__contact').find((row) => within(row).queryByText(name));
const toggleContact = (name) => fireEvent.click(within(findContact(name)).getByTestId('DynamicAgingTable__toggle'));
const totalsRow = () => screen.getByTestId('DynamicAgingTable__totals');
const cellsOf = (row) => within(row).getAllByRole('cell').map((cell) => cell.textContent);
const moneyCells = (...values) => values.map((value) => formatCurrency(null, value));
const searchFor = (value) => fireEvent.change(screen.getByTestId('DynamicAgingView__search'), { target: { value } });

describe('DynamicAgingView — overdue only', () => {
  it('keeps the previous table, dimmed and in its own mode, while the overdue answer is pending', async () => {
    let release;
    answer = (params) => (params.overdueOnly
      ? new Promise((resolve) => { release = () => resolve(agingAnswer(params)); })
      : agingAnswer(params));
    renderView();
    await loaded();
    fireEvent.click(overdueToggle());
    await waitFor(() => expect(release).toBeDefined());
    // Pending: the OFF table is still there with its Actual column, dimmed; nothing of the overdue mode is mixed in.
    expect(screen.getByRole('columnheader', { name: 'agingColCurrent' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'agingColOverdueTotal' })).toBeNull();
    expect(cellsOf(totalsRow()).slice(1)).toEqual(moneyCells(190, 30, 5, 5, 230, 23, 207));
    expect(screen.getByRole('table').closest('.opacity-60')).not.toBeNull();
    release();
    await screen.findByRole('columnheader', { name: 'agingColOverdueTotal' });
    expect(screen.queryByRole('columnheader', { name: 'agingColCurrent' })).toBeNull();
    expect(screen.getByRole('table').closest('.opacity-60')).toBeNull();
  });

  it('shows the empty result when the server finds nothing overdue', async () => {
    answer = (params) => params.overdueOnly
      ? json({ response: { meta: { ...ANSWER.response.meta, overdueOnly: true }, data: [] } })
      : agingAnswer(params);
    renderView();
    await loaded();
    fireEvent.click(overdueToggle());
    expect(await screen.findByTestId('DynamicReportView__empty')).toBeInTheDocument();
    expect(screen.queryByTestId('DynamicAgingTable__contact')).toBeNull();
  });
});

describe('DynamicAgingView — table', () => {
  it('column headers come from the response meta; a bracket the handler left out is absent', async () => {
    renderView();
    await loaded();
    const head = screen.getByRole('table').querySelector('thead');
    const labels = within(head).getAllByRole('columnheader').map((th) => th.textContent);
    expect(labels).toEqual(expect.arrayContaining(['1-15', '15-45', '>45']));
    expect(labels).not.toContain('45-90');
    expect(labels).not.toContain('90-120');
  });

  it('the footer is the sum of the rows shown, and follows the search', async () => {
    renderView();
    await loaded();
    const totals = screen.getByTestId('DynamicAgingTable__totals');
    expect(totals).toHaveTextContent(formatCurrency(null, 150)); // current 100 + 50
    expect(totals).toHaveTextContent(formatCurrency(null, 190)); // total 115 + 75
    fireEvent.change(screen.getByTestId('DynamicAgingView__search'), { target: { value: 'alfa' } });
    expect(screen.getAllByTestId('DynamicAgingTable__contact')).toHaveLength(1);
    expect(screen.getByTestId('DynamicAgingTable__totals')).toHaveTextContent(formatCurrency(null, 75));
    expect(screen.getByTestId('DynamicAgingTable__totals')).not.toHaveTextContent(formatCurrency(null, 190));
  });

  it('rows start sorted by contact name; a header click re-sorts', async () => {
    renderView();
    await loaded();
    expect(contactNames()).toEqual(['Alfa SL', 'Zeta SA']);
    fireEvent.click(screen.getByTestId('DynamicAgingTable__sort-bPartner'));
    expect(contactNames()).toEqual(['Zeta SA', 'Alfa SL']);
  });

  it('expanding a contact shows its documents; the expand/collapse all buttons act on every contact', async () => {
    renderView();
    await loaded();
    expect(screen.queryAllByTestId('DynamicAgingTable__doc')).toHaveLength(0);
    fireEvent.click(screen.getAllByTestId('DynamicAgingTable__toggle')[0]);
    const docs = screen.getAllByTestId('DynamicAgingTable__doc');
    expect(docs).toHaveLength(1);
    expect(docs[0]).toHaveTextContent('F-100');
    // Crédito prints 0,00 on a document row, like the classic report; Neto is the document's balance.
    const cells = within(docs[0]).getAllByRole('cell').map((c) => c.textContent);
    expect(cells.at(-2)).toBe(formatCurrency(null, 0));
    expect(cells.at(-1)).toBe(formatCurrency(null, 75));
    fireEvent.click(screen.getByTestId('DynamicReportPanel__expandAll'));
    expect(screen.getAllByTestId('DynamicAgingTable__doc')).toHaveLength(2);
    fireEvent.click(screen.getByTestId('DynamicReportPanel__collapseAll'));
    expect(screen.queryAllByTestId('DynamicAgingTable__doc')).toHaveLength(0);
  });

  it('shows an empty message when the search matches nothing', async () => {
    renderView();
    await loaded();
    fireEvent.change(screen.getByTestId('DynamicAgingView__search'), { target: { value: 'zzz' } });
    expect(screen.getByTestId('DynamicReportView__empty')).toBeInTheDocument();
    expect(screen.queryByTestId('DynamicAgingTable')).toBeNull();
  });
});

describe('DynamicAgingView — empty answer, credits and document search', () => {
  it('an empty answer shows the empty message and no table; the exports stay enabled (the report did answer)', async () => {
    answer = { response: { meta: ANSWER.response.meta, data: [] } };
    renderView();
    expect(await screen.findByTestId('DynamicReportView__empty')).toBeInTheDocument();
    expect(screen.queryByTestId('DynamicAgingTable')).toBeNull();
    expect(screen.getByTestId('DynamicReportView__export-pdf')).not.toBeDisabled();
  });

  it('a contact whose credits make the net negative shows its sign, and the footer sums it', async () => {
    answer = { response: { meta: ANSWER.response.meta, data: [
      { bPartnerId: 'B1', bPartner: 'Alfa SL', current: 0, days30: 0, days60: 0, days150plus: 0, total: 0, credits: -20, net: -20, docs: [] },
      { bPartnerId: 'B2', bPartner: 'Zeta SA', current: 100, days30: 0, days60: 0, days150plus: 0, total: 100, credits: 0, net: 100, docs: [] },
    ] } };
    renderView();
    await loaded();
    const alfa = screen.getAllByTestId('DynamicAgingTable__contact')[0];
    expect(alfa).toHaveTextContent(formatCurrency(null, -20));
    expect(screen.getByTestId('DynamicAgingTable__totals')).toHaveTextContent(formatCurrency(null, 80)); // net -20 + 100
  });

  it('searching by a document number finds its contact', async () => {
    renderView();
    await loaded();
    fireEvent.change(screen.getByTestId('DynamicAgingView__search'), { target: { value: 'F-200' } });
    expect(contactNames()).toEqual(['Zeta SA']);
  });
});

describe('DynamicAgingView — invoice link', () => {
  const openFirstInvoice = async (report) => {
    const open = vi.spyOn(window, 'open').mockReturnValue({});
    renderView({ report });
    await loaded();
    fireEvent.click(screen.getAllByTestId('DynamicAgingTable__toggle')[0]);
    fireEvent.click(screen.getByTestId('DynamicAgingTable__openInvoice'));
    return open;
  };

  it('opens the invoice in the window of the hidden docWindow parameter (fallback), reporting a successful drill-down', async () => {
    const open = await openFirstInvoice(REPORT);
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/\/sales-invoice\/INV1$/), '_blank');
    expect(sent('report_drilldown')[0]).toMatchObject({ type: 'document', outcome: 'success' });
  });

  it("the report's own docWindow wins over the hidden parameter", async () => {
    const open = await openFirstInvoice({ ...REPORT, docWindow: 'purchase-invoice' });
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/\/purchase-invoice\/INV1$/), '_blank');
  });

  it('a blocked pop-up is reported as an error drill-down', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderView();
    await loaded();
    fireEvent.click(screen.getAllByTestId('DynamicAgingTable__toggle')[0]);
    fireEvent.click(screen.getByTestId('DynamicAgingTable__openInvoice'));
    expect(open).toHaveBeenCalled();
    expect(sent('report_drilldown')[0]).toMatchObject({ outcome: 'error' });
  });
});

describe('DynamicAgingView — export', () => {
  const exportPdf = async () => {
    fireEvent.click(screen.getByTestId('DynamicReportView__export-pdf'));
    await waitFor(() => expect(apiFetchMock.mock.calls.some(([url]) => url.endsWith('/render'))).toBe(true));
    return renderBody();
  };

  it('sends the same params as the query; showDetails is false while every contact is closed', async () => {
    renderView();
    await loaded();
    const { showDetails: _asked, ...queryParams } = queries()[0];
    const body = await exportPdf();
    expect(body).toMatchObject({ format: 'pdf', params: { ...queryParams, showDetails: false } });
  });

  it('showDetails is true with a contact open, and with expand-all', async () => {
    renderView();
    await loaded();
    fireEvent.click(screen.getAllByTestId('DynamicAgingTable__toggle')[0]);
    expect((await exportPdf()).params.showDetails).toBe(true);
    apiFetchMock.mockClear();
    fireEvent.click(screen.getAllByTestId('DynamicAgingTable__toggle')[0]); // closed again
    fireEvent.click(screen.getByTestId('DynamicReportPanel__expandAll'));
    expect((await exportPdf()).params.showDetails).toBe(true);
  });
});

describe('DynamicAgingView — export filters', () => {
  it('a selected contact is sent in the export params, and the client-side search text is not', async () => {
    renderView();
    await loaded();
    fireEvent.click(screen.getByTestId('DynamicReportPanel__bPartnerId'));
    await waitFor(() => expect(queries().at(-1).bPartnerId).toBe('B1'));
    fireEvent.change(screen.getByTestId('DynamicAgingView__search'), { target: { value: 'alfa' } });
    fireEvent.click(screen.getByTestId('DynamicReportView__export-pdf'));
    await waitFor(() => expect(apiFetchMock.mock.calls.some(([url]) => url.endsWith('/render'))).toBe(true));
    const { params } = renderBody();
    expect(params.bPartnerId).toBe('B1');
    expect(JSON.stringify(params)).not.toContain('alfa');
    expect(queries().every((q) => !JSON.stringify(q).includes('alfa'))).toBe(true);
  });
});

describe('DynamicAgingView — state restored from the URL', () => {
  it('a URL with the date, the contact and the four limits is restored into the first request', async () => {
    window.history.replaceState(null, '', '/?dateTo=2026-11-30&bPartnerId=B1&column1=45&column2=75&column3=100&column4=130');
    renderView();
    await loaded();
    expect(queries()[0]).toMatchObject({ currentDate: '2026-11-30', bPartnerId: 'B1', column1: '45', column2: '75', column3: '100', column4: '130' });
    expect(screen.getByTestId('DynamicReportPanel__dateTo')).toHaveValue('2026-11-30');
  });

  it('a single-org role shows no org selector', async () => {
    renderView({ roleOrgs: [{ id: 'O1', name: 'One' }] });
    await loaded();
    expect(screen.queryByTestId('DynamicReportPanel__org')).toBeNull();
  });

  it('several orgs offer the org selector', async () => {
    renderView({ roleOrgs: [{ id: 'O1', name: 'One' }, { id: 'O2', name: 'Two' }] });
    await loaded();
    expect(screen.getByTestId('DynamicReportPanel__org')).toBeInTheDocument();
  });
});

describe('DynamicAgingView — errors', () => {
  it('an org_access_denied answer shows the ReportError message for that code', async () => {
    answer = () => json({ code: 'ORG_ACCESS_DENIED', error: 'raw' }, false, 403);
    renderView();
    const error = await screen.findByTestId('DynamicReportView__error');
    expect(error).toHaveTextContent('reportErrorOrgAccess');
    expect(error).not.toHaveTextContent('raw');
    await waitFor(() => expect(sent('report_opened')[0]).toMatchObject({ outcome: 'error', errorCode: 'org_access_denied' }));
  });
});

// ETP-6632: the payables report opens the very same view, purely by what its contract declares.
const reportOf = (c) => ({ id: c.reportId, category: c.category, title: c.title, parameters: c.parameters, sections: c.sections, body: c.body, outputs: c.outputs });
describe.each([
  ['aging-receivable', contract, 'sales-invoice'],
  ['aging-payable', payableContract, 'purchase-invoice'],
])('DynamicAgingView — %s contract', (specId, c, docWindow) => {
  beforeEach(() => { spec = specId; });

  it('queries its own NEO spec and emits report_opened with that specName', async () => {
    renderView({ report: reportOf(c), source: 'menu' });
    await loaded();
    expect(apiFetchMock.mock.calls.some(([url]) => url.endsWith(`/sws/neo/${specId}`))).toBe(true);
    expect(queries()).toHaveLength(1);
    expect(sent('report_opened')[0]).toMatchObject({ specName: specId, outcome: 'success' });
  });

  it('loads overdue data with signed net, restores normal columns and amounts on uncheck, and clears the filter', async () => {
    answer = agingAnswer;
    renderView({ report: reportOf(c) });
    await loaded();
    expect(overdueToggle()).not.toBeChecked();
    expect(queries()[0]).not.toHaveProperty('overdueOnly');
    expect(contactNames()).toEqual(['Alfa SL', 'Gamma LLC', 'Zeta SA']);
    expect(screen.getByRole('columnheader', { name: 'agingColCurrent' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'total' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'net' })).toBeInTheDocument();
    expect(cellsOf(totalsRow()).slice(1)).toEqual(moneyCells(190, 30, 5, 5, 230, 23, 207));

    fireEvent.click(overdueToggle());
    await screen.findByRole('columnheader', { name: 'agingColOverdueTotal' });
    expect(queries().at(-1)).toMatchObject({ overdueOnly: true, showDetails: true });
    expect(screen.queryByRole('columnheader', { name: 'agingColCurrent' })).toBeNull();
    expect(screen.getByRole('columnheader', { name: 'agingColOverdueNet' })).toBeInTheDocument();
    expect(contactNames()).toEqual(['Alfa SL', 'Zeta SA']);
    expect(cellsOf(findContact('Zeta SA')).slice(2)).toEqual(moneyCells(10, 0, 5, 15, 20, -5));
    expect(cellsOf(findContact('Alfa SL')).slice(-3)).toEqual(moneyCells(25, 3, 22));
    expect(cellsOf(totalsRow()).slice(1)).toEqual(moneyCells(30, 5, 5, 40, 23, 17));

    toggleContact('Zeta SA');
    expect(cellsOf(screen.getByTestId('DynamicAgingTable__doc')).slice(2)).toEqual(moneyCells(10, 0, 5, 15, 0, 15));
    expect(screen.getByTestId('DynamicAgingTable__doc')).toHaveTextContent('F-200');
    expect(screen.queryByText('F-CURRENT')).toBeNull();
    searchFor('F-200');
    expect(contactNames()).toEqual(['Zeta SA']);
    expect(cellsOf(totalsRow()).slice(1)).toEqual(moneyCells(10, 0, 5, 15, 20, -5));
    expect(sent('report_filter_applied')).toEqual([]);

    searchFor('');
    const sentBefore = queries().length;
    fireEvent.click(overdueToggle()); // back to the opening params: the kept answer
    await screen.findByText('Gamma LLC');
    expect(queries()).toHaveLength(sentBefore);
    expect(cellsOf(totalsRow()).slice(-3)).toEqual(moneyCells(230, 23, 207));
    fireEvent.click(overdueToggle());
    await screen.findByRole('columnheader', { name: 'agingColOverdueNet' });
    fireEvent.click(screen.getByTestId('DynamicReportPanel__reset'));
    await screen.findByText('Gamma LLC');
    expect(overdueToggle()).not.toBeChecked();
    expect(queries()).toHaveLength(sentBefore);
    expect(screen.getByRole('columnheader', { name: 'agingColCurrent' })).toBeInTheDocument();
  });

  it('keeps the overdue flag on date, bucket and contact requests', async () => {
    answer = agingAnswer;
    renderView({ report: reportOf(c) });
    await loaded();
    fireEvent.click(overdueToggle());
    await screen.findByRole('columnheader', { name: 'agingColOverdueNet' });

    fireEvent.change(screen.getByTestId('DynamicReportPanel__number-column4'), { target: { value: '' } });
    await screen.findByRole('columnheader', { name: '>90' });
    expect(queries().at(-1)).toMatchObject({ column4: '', overdueOnly: true });
    expect(screen.queryByRole('columnheader', { name: 'agingColCurrent' })).toBeNull();
    expect(cellsOf(totalsRow()).slice(1)).toEqual(moneyCells(30, 5, 5, 0, 40, 23, 17));

    fireEvent.change(screen.getByTestId('DynamicReportPanel__dateTo'), { target: { value: '2026-11-30' } });
    await waitFor(() => expect(contactNames()).toEqual(['Alfa SL']));
    expect(queries().at(-1)).toMatchObject({ currentDate: '2026-11-30', column4: '', overdueOnly: true });
    expect(cellsOf(totalsRow()).slice(-3)).toEqual(moneyCells(25, 3, 22));

    fireEvent.change(screen.getByTestId('DynamicReportPanel__dateTo'), { target: { value: '2026-12-09' } });
    await screen.findByText('Zeta SA');
    fireEvent.click(screen.getByTestId('DynamicReportPanel__bPartnerId'));
    await waitFor(() => expect(contactNames()).toEqual(['Alfa SL']));
    expect(queries().at(-1)).toMatchObject({ bPartnerId: 'B1', currentDate: '2026-12-09', overdueOnly: true });
    expect(cellsOf(totalsRow()).slice(-3)).toEqual(moneyCells(25, 3, 22));
  });

  it.each([[false, 'pdf'], [true, 'xlsx'], [true, 'csv']])('exports only shown contacts and their expanded documents (overdueOnly=%s, %s)', async (overdueOnly, format) => {
    answer = (params) => {
      const base = params.overdueOnly ? OVERDUE_ROWS : NORMAL_ROWS;
      return json({ response: {
        meta: { ...ANSWER.response.meta, overdueOnly: params.overdueOnly === true },
        data: params.overdueOnly ? [...base, { ...CURRENT_ONLY, current: 0, days30: 40 }] : base,
      } });
    };
    renderView({ report: reportOf(c) });
    await loaded();
    if (overdueOnly) {
      fireEvent.click(overdueToggle());
      await screen.findByRole('columnheader', { name: 'agingColOverdueTotal' });
    }
    toggleContact('Alfa SL');
    toggleContact('Gamma LLC');
    searchFor(' s');
    expect(contactNames()).toEqual(['Alfa SL', 'Zeta SA']);
    fireEvent.click(screen.getByTestId('DynamicAgingTable__sort-bPartner'));
    expect(contactNames()).toEqual(['Zeta SA', 'Alfa SL']);
    expect(screen.getByTestId('DynamicAgingTable__doc')).toHaveTextContent('F-100');

    fireEvent.click(screen.getByTestId(`DynamicReportView__export-${format}`));
    await waitFor(() => expect(apiFetchMock.mock.calls.some(([url]) => url.endsWith('/render'))).toBe(true));
    const { showDetails: _queryDetails, ...lastQuery } = queries().at(-1);
    expect(renderBody()).toMatchObject({ format, params: {
      ...lastQuery, visibleContactIds: ['B2', 'B1'], expandedContactIds: ['B1'], showDetails: true,
    } });
    if (overdueOnly) expect(renderBody().params.overdueOnly).toBe(true);
    else expect(renderBody().params).not.toHaveProperty('overdueOnly');
  });

  it('exports explicit empty selections when the search finds no visible contacts', async () => {
    renderView({ report: reportOf(c) });
    await loaded();
    fireEvent.click(screen.getByTestId('DynamicReportPanel__expandAll'));
    searchFor('no matching contact');
    expect(screen.getByTestId('DynamicReportView__empty')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('DynamicReportView__export-pdf'));
    await waitFor(() => expect(apiFetchMock.mock.calls.some(([url]) => url.endsWith('/render'))).toBe(true));
    expect(renderBody().params).toMatchObject({ visibleContactIds: [], expandedContactIds: [], showDetails: false });
  });

  it('opens the invoice in the window declared by its hidden docWindow parameter', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue({});
    renderView({ report: reportOf(c) });
    await loaded();
    fireEvent.click(screen.getAllByTestId('DynamicAgingTable__toggle')[0]);
    fireEvent.click(screen.getByTestId('DynamicAgingTable__openInvoice'));
    expect(open).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`/${docWindow}/INV1$`)), '_blank');
  });
});
