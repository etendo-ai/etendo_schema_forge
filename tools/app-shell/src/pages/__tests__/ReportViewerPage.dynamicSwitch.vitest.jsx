// @covers tools/app-shell/src/pages/ReportViewerPage.jsx
// @covers tools/app-shell/src/components/reports/dynamic/dynamicReports.js
// @covers tools/app-shell/src/components/reports/dynamic/DynamicReportBadge.jsx
// @covers tools/app-shell/src/components/reports/dynamic/reportTelemetry.js
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DYNAMIC_REPORT_IDS, classicRenderParams, opensDynamicView } from '@/components/reports/dynamic/dynamicReports.js';

const toastMock = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastMock }));
let mockSearchParams = new URLSearchParams();
let lastView = null;
let lastLedgerView = null;
const setSearchParamsSpy = vi.fn();
// Stateful, so picking a report from the list re-renders the page like the router would.
vi.mock('react-router-dom', async () => {
  const { useState } = await import('react');
  return {
    useSearchParams: () => {
      const [value, set] = useState(mockSearchParams);
      return [value, (next, opts) => { setSearchParamsSpy(next, opts); set(next); }];
    },
  };
});
// The Journal's view (ETP-6513) is covered in its own suite; here only that the page picks it for a `body: 'entries'` report.
vi.mock('@/components/reports/dynamic/DynamicJournalView.jsx', () => ({
  default: ({ report }) => <div data-testid="DynamicJournalView">{report.title.en_US}</div>,
}));
// The General Ledger's view (ETP-6512) is covered in its own suite too.
vi.mock('@/components/reports/dynamic/DynamicLedgerView.jsx', async () => {
  const { useContext } = await import('react');
  const { ReportOpeningContext } = await import('@/components/reports/dynamic/reportTelemetry.js');
  return { default: (props) => {
    lastLedgerView = props;
    const opening = useContext(ReportOpeningContext);
    return (
      <div data-testid="DynamicLedgerView" data-source={props.source} data-session={opening?.sessionId} data-sent={String(opening?.sent)} data-opening-source={opening?.source} data-opening-report={opening?.reportId}>
        {props.report.title.en_US}
        <button type="button" data-testid="DynamicLedgerView__back" onClick={props.onBack}>back</button>
      </div>
    );
  } };
});
// The aging view (ETP-6631) is covered in its own suite.
vi.mock('@/components/reports/dynamic/DynamicAgingView.jsx', () => ({
  default: ({ report }) => <div data-testid="DynamicAgingView">{report.title.en_US}</div>,
}));
// The Stock view (ETP-6417) is covered in its own suite.
vi.mock('@/components/reports/dynamic/DynamicStockView.jsx', () => ({
  default: ({ report }) => <div data-testid="DynamicStockView">{report.title.en_US}</div>,
}));
// The view itself is covered in its own suite; here only what the page hands it.
vi.mock('@/components/reports/dynamic/DynamicReportView.jsx', async () => {
  const { useContext } = await import('react');
  const { ReportOpeningContext } = await import('@/components/reports/dynamic/reportTelemetry.js');
  return { default: (props) => {
    lastView = props;
    const { report, source, search, onBack } = props;
    const opening = useContext(ReportOpeningContext);
    return (
    <div data-testid="DynamicReportView" data-source={source} data-search={search} data-session={opening?.sessionId} data-sent={String(opening?.sent)}>
      <h2 data-testid="DynamicReportView__title">{report.title.en_US}</h2>
      <button type="button" data-testid="DynamicReportView__back" onClick={onBack}>back</button>
    </div>
    );
  } };
});
vi.mock('@/i18n', () => ({
  useUI: () => (key) => key,
  useMenuLabel: () => (key) => key,
  useLocaleSwitch: () => ({ locale: 'en_US', setLocale: vi.fn() }),
}));
vi.mock('@/auth/AuthContext.jsx', () => ({
  useAuth: () => ({ token: 't', selectedRole: { orgList: [] }, selectedOrg: { id: 'org1' } }),
  useWindowAccess: () => 'full',
  WindowAccessGuard: () => null,
}));
vi.mock('@/components/layout/PageMetaContext', () => ({ useSetPageMeta: vi.fn() }));
vi.mock('@/components/layout/FavoritesContext', () => ({ useFavorites: () => ({ toggleFavorite: vi.fn(), isFavorite: () => false }) }));
vi.mock('@/lib/rolesApi.js', () => ({
  fetchMyReportAccess: () => Promise.resolve({ reportAccess: { 'profit-loss': 'full', 'sales-report': 'full', 'report-trial-balance': 'full', 'report-journal-entries': 'full', 'report-general-ledger': 'full', 'aging-receivable': 'full', 'aging-payable': 'full', 'inventory-stock-report': 'full' } }),
}));
let mockFlagOn = false;
let mockAgingOn = false;
let mockStockOn = false;
vi.mock('@/lib/flags', async (importOriginal) => ({
  ...(await importOriginal()),
  useFeatureFlag: (key) => {
    if (key === 'treasury-aging-reports') return mockAgingOn;
    if (key === 'dynamic-stock-report') return mockStockOn;
    return key === 'dynamic-reports' || key === 'dynamic-balance-reports' ? mockFlagOn : false;
  },
}));

import ReportViewerPage from '../ReportViewerPage.jsx';

const REPORTS = [
  { id: 'profit-loss', title: { en_US: 'Profit & Loss' }, type: 'grouped', category: 'finance', outputs: ['pdf'], parameters: [] },
  { id: 'sales-report', title: { en_US: 'Sales Report' }, type: 'grouped', category: 'finance', outputs: ['pdf'], parameters: [] },
  { id: 'report-trial-balance', title: { en_US: 'Trial Balance' }, type: 'listing', category: 'finance', outputs: ['pdf'], parameters: [] },
  { id: 'report-journal-entries', title: { en_US: 'Journal Entries' }, type: 'grouped-listing', category: 'finance', outputs: ['pdf'], parameters: [], body: 'entries' },
  { id: 'report-general-ledger', title: { en_US: 'General Ledger' }, type: 'grouped-listing', category: 'finance', outputs: ['pdf'], parameters: [], body: 'ledger' },
  { id: 'aging-receivable', title: { en_US: 'Aging of Receivables' }, type: 'listing', category: 'treasury', outputs: ['pdf'], parameters: [], body: 'aging' },
  { id: 'aging-payable', title: { en_US: 'Aging of Payables' }, type: 'listing', category: 'treasury', outputs: ['pdf'], parameters: [], body: 'aging' },
];

function open(reportId) {
  mockSearchParams = new URLSearchParams(`report=${reportId}`);
  return render(<ReportViewerPage />);
}

describe('ReportViewerPage — dynamic-reports switch (ETP-6080)', () => {
  beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: () => Promise.resolve(REPORTS) });
  });
  afterEach(() => vi.restoreAllMocks());

  it('flag on: Profit & Loss opens the dynamic view', async () => {
    mockFlagOn = true;
    open('profit-loss');
    expect(await screen.findByTestId('DynamicReportView')).toBeInTheDocument();
    expect(screen.getByTestId('DynamicReportView__title')).toHaveTextContent('Profit & Loss');
  });

  it('flag off: Profit & Loss opens the old viewer', async () => {
    mockFlagOn = false;
    open('profit-loss');
    await waitFor(() => expect(screen.getByTestId('action-cancel')).toBeInTheDocument());
    expect(screen.queryByTestId('DynamicReportView')).not.toBeInTheDocument();
  });

  it('flag on: the Trial Balance opens the dynamic view only when its descriptor carries tree "chart"; otherwise (or flag off) the old viewer (ETP-6084)', async () => {
    const chart = { ...REPORTS[2], tree: 'chart' };
    mockFlagOn = true;
    globalThis.fetch.mockResolvedValue({ ok: true, json: () => Promise.resolve([REPORTS[0], REPORTS[1], chart, REPORTS[3]]) });
    open('report-trial-balance');
    expect(await screen.findByTestId('DynamicReportView')).toBeInTheDocument();
    cleanup();
    // An older core: no `tree` in the descriptor, so the old viewer.
    open('report-trial-balance');
    cleanup();
    globalThis.fetch.mockResolvedValue({ ok: true, json: () => Promise.resolve(REPORTS) });
    open('report-trial-balance');
    await waitFor(() => expect(screen.getByTestId('action-cancel')).toBeInTheDocument());
    expect(screen.queryByTestId('DynamicReportView')).not.toBeInTheDocument();
    cleanup();
    mockFlagOn = false;
    globalThis.fetch.mockResolvedValue({ ok: true, json: () => Promise.resolve([REPORTS[0], REPORTS[1], chart, REPORTS[3]]) });
    open('report-trial-balance');
    await waitFor(() => expect(screen.getByTestId('action-cancel')).toBeInTheDocument());
    expect(screen.queryByTestId('DynamicReportView')).not.toBeInTheDocument();
  });

  it('flag on: a report whose descriptor body is "entries" opens the Journal view, not the account-tree one (ETP-6513)', async () => {
    mockFlagOn = true;
    open('report-journal-entries');
    expect(await screen.findByTestId('DynamicJournalView')).toHaveTextContent('Journal Entries');
    expect(screen.queryByTestId('DynamicReportView')).not.toBeInTheDocument();
  });

  it('flag on: a Journal descriptor without body "entries" (older core) keeps the old viewer (ETP-6513)', async () => {
    mockFlagOn = true;
    const { body, ...older } = REPORTS[3];
    globalThis.fetch.mockResolvedValue({ ok: true, json: () => Promise.resolve([REPORTS[0], REPORTS[1], REPORTS[2], older]) });
    open('report-journal-entries');
    await waitFor(() => expect(screen.getByTestId('action-cancel')).toBeInTheDocument());
    expect(screen.queryByTestId('DynamicJournalView')).not.toBeInTheDocument();
  });

  it('flag on: a descriptor with body "ledger" opens the General Ledger view, not the account-tree one (ETP-6512)', async () => {
    mockFlagOn = true;
    open('report-general-ledger');
    expect(await screen.findByTestId('DynamicLedgerView')).toHaveTextContent('General Ledger');
    expect(screen.queryByTestId('DynamicReportView')).not.toBeInTheDocument();
    expect(screen.queryByTestId('DynamicJournalView')).not.toBeInTheDocument();
  });

  it('a General Ledger descriptor without body "ledger" (older core), or with the flag off, keeps the old viewer (ETP-6512)', async () => {
    const { body, ...older } = REPORTS[4];
    mockFlagOn = true;
    globalThis.fetch.mockResolvedValue({ ok: true, json: () => Promise.resolve([...REPORTS.slice(0, 4), older]) });
    open('report-general-ledger');
    await waitFor(() => expect(screen.getByTestId('action-cancel')).toBeInTheDocument());
    expect(screen.queryByTestId('DynamicLedgerView')).not.toBeInTheDocument();
    cleanup();
    mockFlagOn = false;
    globalThis.fetch.mockResolvedValue({ ok: true, json: () => Promise.resolve(REPORTS) });
    open('report-general-ledger');
    await waitFor(() => expect(screen.getByTestId('action-cancel')).toBeInTheDocument());
    expect(screen.queryByTestId('DynamicLedgerView')).not.toBeInTheDocument();
  });

  it('flag on: a report without a dynamic view keeps the old viewer', async () => {
    mockFlagOn = true;
    open('sales-report');
    await waitFor(() => expect(screen.getByTestId('action-cancel')).toBeInTheDocument());
    expect(screen.queryByTestId('DynamicReportView')).not.toBeInTheDocument();
  });
});

describe('ReportViewerPage — how the dynamic view was opened (F10 source)', () => {
  beforeEach(() => {
    mockFlagOn = true;
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: () => Promise.resolve(REPORTS) });
  });
  afterEach(() => vi.restoreAllMocks());

  it('a URL that already names the report is a deep link', async () => {
    open('profit-loss');
    expect(await screen.findByTestId('DynamicReportView')).toHaveAttribute('data-source', 'deep_link');
  });

  it('a link a drill-down opened (src=drilldown) reports drilldown, not deep_link (ETP-6512)', async () => {
    mockSearchParams = new URLSearchParams('report=report-general-ledger&category=finance&src=drilldown');
    render(<ReportViewerPage />);
    expect(await screen.findByTestId('DynamicLedgerView')).toHaveAttribute('data-source', 'drilldown');
  });

  it('a link with any other src value is still a deep link (ETP-6512)', async () => {
    mockSearchParams = new URLSearchParams('report=report-general-ledger&category=finance&src=other');
    render(<ReportViewerPage />);
    expect(await screen.findByTestId('DynamicLedgerView')).toHaveAttribute('data-source', 'deep_link');
  });

  it('the source is read once when the report opens: it stays drilldown after the view rewrites the URL without src (ETP-6512)', async () => {
    mockSearchParams = new URLSearchParams('report=report-general-ledger&category=finance&src=drilldown');
    render(<ReportViewerPage />);
    expect(await screen.findByTestId('DynamicLedgerView')).toHaveAttribute('data-source', 'drilldown');
    await act(async () => { lastLedgerView.onSearchChange('report=report-general-ledger&category=finance'); });
    expect(screen.getByTestId('DynamicLedgerView')).toHaveAttribute('data-source', 'drilldown');
  });

  // CP-16: a remount of the view after it dropped `src` (here: the flag reads false for a moment, as a remote
  // flag provider can while the session context settles) must not turn the drill-down into a deep link.
  it('a remount of the view after the URL lost src keeps drilldown (ETP-6512 CP-16)', async () => {
    mockSearchParams = new URLSearchParams('report=report-general-ledger&category=finance&src=drilldown');
    const { rerender } = render(<ReportViewerPage />);
    expect(await screen.findByTestId('DynamicLedgerView')).toHaveAttribute('data-source', 'drilldown');
    await act(async () => { lastLedgerView.onSearchChange('report=report-general-ledger&category=finance'); });
    mockFlagOn = false;
    rerender(<ReportViewerPage />);
    await waitFor(() => expect(screen.queryByTestId('DynamicLedgerView')).toBeNull());
    mockFlagOn = true;
    rerender(<ReportViewerPage />);
    expect(await screen.findByTestId('DynamicLedgerView')).toHaveAttribute('data-source', 'drilldown');
  });

  it('a remount of the view keeps the same opening session (ETP-6512 CP-16)', async () => {
    mockSearchParams = new URLSearchParams('report=report-general-ledger&category=finance&src=drilldown');
    const { rerender } = render(<ReportViewerPage />);
    const first = (await screen.findByTestId('DynamicLedgerView')).dataset.session;
    expect(first).toBeTruthy();
    mockFlagOn = false;
    rerender(<ReportViewerPage />);
    await waitFor(() => expect(screen.queryByTestId('DynamicLedgerView')).toBeNull());
    mockFlagOn = true;
    rerender(<ReportViewerPage />);
    const again = await screen.findByTestId('DynamicLedgerView');
    expect(again.dataset.session).toBe(first);
    expect(again.dataset.sent).toBe('false');
  });

  it('going back and picking the same report again starts a new opening: new session, source menu, not sent (ETP-6512 CP-16)', async () => {
    mockSearchParams = new URLSearchParams('report=profit-loss&category=finance');
    render(<ReportViewerPage />);
    const first = (await screen.findByTestId('DynamicReportView')).dataset.session;
    expect(first).toBeTruthy();
    fireEvent.click(screen.getByTestId('DynamicReportView__back'));
    fireEvent.click(await screen.findByText('Profit & Loss'));
    const again = await screen.findByTestId('DynamicReportView');
    expect(again.dataset.session).toBeTruthy();
    expect(again.dataset.session).not.toBe(first);
    expect(again.dataset.source).toBe('menu');
    expect(again.dataset.sent).toBe('false');
  });

  it('opening another report gives it its own session and reportId (ETP-6512 CP-16)', async () => {
    mockSearchParams = new URLSearchParams('report=report-general-ledger&category=finance&src=drilldown');
    render(<ReportViewerPage />);
    const ledger = (await screen.findByTestId('DynamicLedgerView')).dataset;
    const ledgerSession = ledger.session;
    expect(ledger.openingReport).toBe('report-general-ledger');
    fireEvent.click(screen.getByTestId('DynamicLedgerView__back'));
    fireEvent.click(await screen.findByText('Profit & Loss'));
    const other = (await screen.findByTestId('DynamicReportView')).dataset;
    expect(other.session).toBeTruthy();
    expect(other.session).not.toBe(ledgerSession);
  });

  it('a different report opened later gets its own source (ETP-6512)', async () => {
    mockSearchParams = new URLSearchParams('report=report-general-ledger&category=finance&src=drilldown');
    render(<ReportViewerPage />);
    expect(await screen.findByTestId('DynamicLedgerView')).toHaveAttribute('data-source', 'drilldown');
    fireEvent.click(screen.getByTestId('DynamicLedgerView__back'));
    fireEvent.click(await screen.findByText('Profit & Loss'));
    expect(await screen.findByTestId('DynamicReportView')).toHaveAttribute('data-source', 'menu');
  });

  it('a report picked from the list was opened from the menu', async () => {
    mockSearchParams = new URLSearchParams('category=finance');
    render(<ReportViewerPage />);
    fireEvent.click(await screen.findByText('Profit & Loss'));
    expect(await screen.findByTestId('DynamicReportView')).toHaveAttribute('data-source', 'menu');
  });
});

describe('ReportViewerPage — the catalog marks interactive reports', () => {
  beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: () => Promise.resolve(REPORTS) });
    mockSearchParams = new URLSearchParams('category=finance');
  });
  afterEach(() => vi.restoreAllMocks());

  it('flag on: only the reports with an interactive view carry the tag', async () => {
    mockFlagOn = true;
    render(<ReportViewerPage />);
    await screen.findByText('Sales Report');
    const tags = screen.getAllByTestId('DynamicReportBadge');
    expect(tags).toHaveLength(3); // the Trial Balance's descriptor here has no `tree`: not interactive
    expect(tags.map((t) => t.closest('button').textContent)).toEqual([expect.stringContaining('Profit & Loss'), expect.stringContaining('Journal Entries'), expect.stringContaining('General Ledger')]);
    expect(tags[0]).toHaveAttribute('aria-label', 'dynamicReportBadge: dynamicReportBadgeHint');
  });

  it('flag off: no report carries the tag', async () => {
    mockFlagOn = false;
    render(<ReportViewerPage />);
    await screen.findByText('Sales Report');
    expect(screen.queryByTestId('DynamicReportBadge')).toBeNull();
  });
});

// ETP-6239 — the dynamic view keeps its selections in the URL; they belong to that report only.
describe('ReportViewerPage — URL selections do not leak between reports (ETP-6239)', () => {
  beforeEach(() => {
    mockFlagOn = true;
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: () => Promise.resolve(REPORTS) });
  });
  afterEach(() => vi.restoreAllMocks());

  const LEAKY = 'report=profit-loss&category=finance&compare=same-last-year&columns=month&splitBy=product&dateFrom=2026-02-01&dateTo=2026-09-30';

  it('hands the view the current query string', async () => {
    mockSearchParams = new URLSearchParams(LEAKY);
    render(<ReportViewerPage />);
    expect((await screen.findByTestId('DynamicReportView')).dataset.search).toBe(LEAKY);
  });

  it('opening a dynamic report from the catalog starts with only the category and the report', async () => {
    mockSearchParams = new URLSearchParams('category=finance&dateFrom=2026-02-01&columns=month&compare=previous&foo=1');
    render(<ReportViewerPage />);
    fireEvent.click(await screen.findByText('Profit & Loss'));
    expect((await screen.findByTestId('DynamicReportView')).dataset.search).toBe('category=finance&report=profit-loss');
  });

  it('after Cancelar nothing but the category is left, so the next report opens clean', async () => {
    mockSearchParams = new URLSearchParams(LEAKY);
    render(<ReportViewerPage />);
    await screen.findByTestId('DynamicReportView');
    fireEvent.click(screen.getByTestId('DynamicReportView__back'));
    fireEvent.click(await screen.findByText('Profit & Loss'));
    expect((await screen.findByTestId('DynamicReportView')).dataset.search).toBe('category=finance&report=profit-loss');
  });

  it('the view writes its selections through the router, replacing the entry', async () => {
    mockSearchParams = new URLSearchParams('report=profit-loss&category=finance');
    render(<ReportViewerPage />);
    await screen.findByTestId('DynamicReportView');
    expect(lastView.onSearchChange).toBeInstanceOf(Function);
    setSearchParamsSpy.mockClear();
    act(() => lastView.onSearchChange('category=finance&compare=previous&report=profit-loss'));
    expect(setSearchParamsSpy).toHaveBeenCalledWith(expect.any(URLSearchParams), { replace: true });
    await waitFor(() => expect(screen.getByTestId('DynamicReportView').dataset.search).toBe('category=finance&compare=previous&report=profit-loss'));
  });
});

describe.each([
  ['aging-receivable', 'Aging of Receivables'],
  ['aging-payable', 'Aging of Payables'],
])('ReportViewerPage — aging report switch: %s (ETP-6631, ETP-6632)', (id, title) => {
  beforeEach(() => {
    mockFlagOn = false;
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: () => Promise.resolve(REPORTS) });
  });
  afterEach(() => { mockAgingOn = false; vi.restoreAllMocks(); });

  it('treasury-aging-reports on: opens the aging view, not the account tree', async () => {
    mockAgingOn = true;
    open(id);
    expect(await screen.findByTestId('DynamicAgingView')).toHaveTextContent(title);
    expect(screen.queryByTestId('DynamicReportView')).not.toBeInTheDocument();
  });

  it('flag off: the old viewer, even with the other dynamic flags on', async () => {
    mockFlagOn = true;
    open(id);
    await waitFor(() => expect(screen.getByTestId('action-cancel')).toBeInTheDocument());
    expect(screen.queryByTestId('DynamicAgingView')).not.toBeInTheDocument();
  });
});

describe('ReportViewerPage — Stock report switch (ETP-6417)', () => {
  const STOCK_REPORT = { id: 'inventory-stock-report', title: { en_US: 'Inventory Stock' }, type: 'grouped', category: 'warehouse', outputs: ['pdf'], parameters: [], tree: 'groups' };
  beforeEach(() => {
    mockFlagOn = false;
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: () => Promise.resolve([...REPORTS, STOCK_REPORT]) });
  });
  afterEach(() => { mockStockOn = false; vi.restoreAllMocks(); });

  it('dynamic-stock-report on (dynamic-reports off): opens the Stock view', async () => {
    mockStockOn = true;
    open('inventory-stock-report');
    expect(await screen.findByTestId('DynamicStockView')).toHaveTextContent('Inventory Stock');
  });

  it('dynamic-reports on alone: the Stock report stays on the old viewer, which names itself in the render params (ETP-6942)', async () => {
    mockFlagOn = true;
    open('inventory-stock-report');
    await waitFor(() => expect(screen.getByTestId('action-cancel')).toBeInTheDocument());
    expect(screen.queryByTestId('DynamicStockView')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('runReport'));
    const renderCall = () => globalThis.fetch.mock.calls.find(([url]) => String(url).includes('/inventory-stock-report/render'));
    await waitFor(() => expect(renderCall()).toBeTruthy());
    const body = JSON.parse(renderCall()[1].body);
    expect(Object.keys(body).sort()).toEqual(['format', 'locale', 'params']);
    expect(body.params._viewer).toBe('classic');
  });

  it('dynamic-stock-report on alone: the P&L stays on the old viewer', async () => {
    mockStockOn = true;
    open('profit-loss');
    await waitFor(() => expect(screen.getByTestId('action-cancel')).toBeInTheDocument());
    expect(screen.queryByTestId('DynamicReportView')).not.toBeInTheDocument();
  });
});

describe('ReportViewerPage — report link the catalogue does not hold (ETP-6722 obs 9)', () => {
  beforeEach(() => {
    toastMock.error.mockClear();
    setSearchParamsSpy.mockClear();
    mockFlagOn = true;
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: () => Promise.resolve(REPORTS) });
  });
  afterEach(() => vi.restoreAllMocks());

  it('an unknown report id says so once and drops `report` from the URL, keeping the category', async () => {
    mockSearchParams = new URLSearchParams('report=no-such-report&category=finance');
    render(<ReportViewerPage />);
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith('reportNotFound'));
    const [next, opts] = setSearchParamsSpy.mock.calls.at(-1);
    expect(next.has('report')).toBe(false);
    expect(next.get('category')).toBe('finance');
    expect(opts).toEqual({ replace: true });
    expect(toastMock.error).toHaveBeenCalledTimes(1);
  });

  it('a report the catalogue holds opens without any toast', async () => {
    open('profit-loss');
    expect(await screen.findByTestId('DynamicReportView')).toBeInTheDocument();
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it('the old viewer\'s back button reads "goBack" and keeps its test id', async () => {
    mockFlagOn = false;
    open('profit-loss');
    expect(await screen.findByTestId('action-cancel')).toHaveTextContent('goBack');
  });
});

describe('opensDynamicView', () => {
  it.each(['aging-receivable', 'aging-payable'])('%s needs its own flag and a descriptor with body "aging"', (id) => {
    const ON = { 'treasury-aging-reports': true };
    expect(opensDynamicView(id, ON, { body: 'aging' })).toBe(true);
    expect(opensDynamicView(id, ON)).toBe(false);
    expect(opensDynamicView(id, ON, { body: 'entries' })).toBe(false);
    expect(opensDynamicView(id, { 'treasury-aging-reports': false }, { body: 'aging' })).toBe(false);
    expect(opensDynamicView(id, { 'dynamic-reports': true, 'dynamic-balance-reports': true }, { body: 'aging' })).toBe(false);
  });

  it('needs both the flag and a listed report', () => {
    expect([...DYNAMIC_REPORT_IDS]).toEqual(['profit-loss', 'report-trial-balance', 'balance-sheet', 'inventory-stock-report', 'report-journal-entries', 'report-general-ledger', 'tax-report', 'aging-receivable', 'aging-payable']);
    expect(opensDynamicView('report-general-ledger', { 'dynamic-reports': true })).toBe(false); // needs body 'ledger'
    expect(opensDynamicView('report-general-ledger', { 'dynamic-reports': true }, { body: 'entries' })).toBe(false);
    expect(opensDynamicView('report-general-ledger', { 'dynamic-reports': true }, { body: 'ledger' })).toBe(true);
    expect(opensDynamicView('report-general-ledger', {}, { body: 'ledger' })).toBe(false);
    expect(opensDynamicView('report-journal-entries', { 'dynamic-reports': true })).toBe(false); // needs body 'entries'
    expect(opensDynamicView('report-journal-entries', { 'dynamic-reports': true }, { body: 'entries' })).toBe(true);
    expect(opensDynamicView('report-journal-entries', {}, { body: 'entries' })).toBe(false);
    const ALL = { 'dynamic-reports': true, 'dynamic-balance-reports': true };
    expect(opensDynamicView('report-trial-balance', ALL)).toBe(false); // needs tree: 'chart'
    expect(opensDynamicView('report-trial-balance', ALL, { tree: 'chart' })).toBe(true);
    expect(opensDynamicView('report-trial-balance', {}, { tree: 'chart' })).toBe(false);
    expect(opensDynamicView('profit-loss', ALL)).toBe(true);
    expect(opensDynamicView('profit-loss', {})).toBe(false);
    // ETP-6417: the Stock report needs a descriptor that carries tree: 'groups' (a core that forwards it) and its own flag.
    const STOCK_ON = { 'dynamic-stock-report': true };
    expect(opensDynamicView('inventory-stock-report', STOCK_ON)).toBe(false);
    expect(opensDynamicView('inventory-stock-report', STOCK_ON, { tree: 'groups' })).toBe(true);
    expect(opensDynamicView('sales-report', ALL)).toBe(false);
    expect(opensDynamicView(null, ALL)).toBe(false);
  });

  it('the P&L follows dynamic-reports, the Balance Sheet and the Trial Balance follow dynamic-balance-reports (ETP-6083)', () => {
    const pnlOnly = { 'dynamic-reports': true };
    const balancesOnly = { 'dynamic-balance-reports': true };
    expect(opensDynamicView('profit-loss', pnlOnly)).toBe(true);
    expect(opensDynamicView('profit-loss', balancesOnly)).toBe(false);
    expect(opensDynamicView('balance-sheet', pnlOnly)).toBe(false);
    expect(opensDynamicView('balance-sheet', balancesOnly)).toBe(true);
    expect(opensDynamicView('report-trial-balance', pnlOnly, { tree: 'chart' })).toBe(false);
    expect(opensDynamicView('report-trial-balance', balancesOnly, { tree: 'chart' })).toBe(true);
  });

  // ETP-6417: the Stock report and the others do not share a flag.
  it.each([
    ['inventory-stock-report', { tree: 'groups' }, { 'dynamic-reports': true, 'dynamic-balance-reports': true }, false],
    ['profit-loss', undefined, { 'dynamic-stock-report': true }, false],
  ])('%s stays classic when only the other dynamic flags differ from its own', (id, descriptor, flags, expected) => {
    expect(opensDynamicView(id, flags, descriptor)).toBe(expected);
  });
});

// ETP-6618: the classic viewer's render params carry the Tax view's default fold, so a Tax Report answered with the
// dynamic view alone still prints; a fold already chosen and every other report pass through untouched.
describe('classicRenderParams', () => {
  it.each([
    ['a body "taxes" report gets the default fold', { body: 'taxes' }, { dateFrom: '2026-01-01' }, { dateFrom: '2026-01-01', expandedGroups: 'default' }],
    ['a fold already chosen is kept', { body: 'taxes' }, { expandedGroups: 'all' }, { expandedGroups: 'all' }],
    ['a report with another body is unchanged', { body: 'ledger' }, { dateFrom: '2026-01-01' }, { dateFrom: '2026-01-01' }],
    ['a report without body is unchanged', { id: 'report-trial-balance' }, { groupBy: '' }, { groupBy: '' }],
    ['no report descriptor is unchanged', undefined, { groupBy: '' }, { groupBy: '' }],
  ])('%s', (_name, report, params, expected) => {
    const before = { ...params };
    expect(classicRenderParams(report, params)).toEqual(expected);
    expect(params).toEqual(before); // never mutates the caller's params
  });
});
