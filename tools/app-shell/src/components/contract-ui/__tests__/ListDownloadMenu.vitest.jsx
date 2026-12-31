// @covers tools/app-shell/src/components/contract-ui/ListDownloadMenu.jsx
// @covers tools/app-shell/src/components/contract-ui/listingExport.js
/**
 * The list's direct "Export" download, in the toolbar and in the selection bar. Paging, the saved design's CSS and the value rules per column
 * type go through the shared module and are covered by the ReportDrawer tests; here only what the menu
 * adds: what each menu item asks for and saves, its busy state, its failures and when it drops a file.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const t = vi.hoisted(() => (key) => key);
vi.mock('@/i18n', () => ({
  useUI: () => t,
  useMenuLabel: () => t,
  useLocale: () => ({ genericLabels: {}, statuses: {} }),
  useLocaleSwitch: () => ({ locale: 'en_US', setLocale: vi.fn() }),
}));
vi.mock('@/hooks/useCurrency.jsx', () => ({ useCurrency: () => 'EUR' }));

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => apiFetch }));

const toast = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const saveBlobAsFile = vi.hoisted(() => vi.fn());
vi.mock('@/lib/portal/portalDownload.js', () => ({ saveBlobAsFile }));

const loadDocTemplateConfig = vi.hoisted(() => vi.fn());
vi.mock('@/windows/custom/shared/docTemplateConfig.js', () => ({ loadDocTemplateConfig }));

import ListDownloadMenu from '../ListDownloadMenu.jsx';
import { formatCurrency } from '@/lib/formatCurrency.js';

const REPORT_PATH = '/api/reports/printables';
const FILE = new Blob(['file']);
const ROW = { id: '1', documentNo: 'SO-001', grandTotal: 100 };
const PROPS = {
  windowName: 'sales-order',
  title: 'Sales Orders',
  columns: [
    { key: 'documentNo', label: 'Document No', type: 'string' },
    { key: 'grandTotal', label: 'Total', type: 'amount' },
  ],
  apiBaseUrl: 'http://localhost/sws/neo/sales-order',
  entity: 'header',
  token: 'test-token',
  buildListQuery: () => new URLSearchParams('_sortBy=documentNo&attrGrid=1'),
};

const listResponse = (rows = [ROW], ok = true) => ({
  ok, status: ok ? 200 : 500, json: async () => ({ response: { data: rows } }),
});
const reportResponse = ({ ok = true, status = 200 } = {}) => ({
  ok, status, headers: { get: () => 'application/pdf' }, blob: async () => FILE,
});

function deferred() {
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  return { promise, resolve };
}

/** `list` answers the record read, `report` the render; each may be a response or a promise of one. */
function mockBackend({ list = listResponse(), report = reportResponse() } = {}) {
  apiFetch.mockImplementation(async (path) => (path === REPORT_PATH ? report : list));
}

const reportCalls = () => apiFetch.mock.calls.filter(([path]) => path === REPORT_PATH);
const exportButton = () => screen.getByTestId('list-download-button');
// Busy or disabled the button stays focusable: it says so with aria-disabled, never natively.
const expectBlocked = () => expect(exportButton()).toHaveAttribute('aria-disabled', 'true');
const expectUsable = () => expect(exportButton()).not.toHaveAttribute('aria-disabled');
const menuItem = () => screen.queryByTestId('list-download-csv');

/** `testId` is the variant's prefix: `list-download` (toolbar) or `selection-download`. */
async function choose(user, format, testId = 'list-download') {
  await user.click(screen.getByTestId(`${testId}-button`));
  await user.click(await screen.findByTestId(`${testId}-${format}`));
}

beforeEach(() => {
  vi.clearAllMocks();
  loadDocTemplateConfig.mockResolvedValue({ variant: 'compact', color: '#B91C1C' });
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mockBackend();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ListDownloadMenu — the download', () => {
  it.each([
    ['pdf', formatCurrency('EUR', 100)],
    ['xlsx', 100],
    ['csv', 100],
  ])('%s: list query, columns and saved design, saved as <spec>.<ext>', async (format, total) => {
    const user = userEvent.setup();
    render(<ListDownloadMenu {...PROPS} />);

    await choose(user, format);

    await waitFor(() => expect(saveBlobAsFile).toHaveBeenCalledWith(FILE, `sales-order.${format}`));
    expect(apiFetch.mock.calls[0][0]).toBe('/header?_startRow=0&_endRow=199&_sortBy=documentNo');
    const payload = JSON.parse(reportCalls()[0][1].body);
    expect(payload).toMatchObject({ spec: 'sales-order', format, settings: { variant: 'compact', color: '#B91C1C' } });
    expect(payload.columns.map((c) => c.key)).toEqual(['documentNo', 'grandTotal']);
    expect(payload.rows).toEqual([{ documentNo: 'SO-001', grandTotal: total }]);
  });

  it.each([
    ['toolbar', 'list-download', 'csv'],
    ['selection', 'selection-download', 'pdf'],
    ['selection', 'selection-download', 'xlsx'],
    ['selection', 'selection-download', 'csv'],
  ])('%s variant: %s-%s takes exactly the rows the caller holds instead of reading the list', async (variant, testId, format) => {
    const user = userEvent.setup();
    const held = [{ documentNo: 'HELD-2' }, { documentNo: 'HELD-1' }];
    render(<ListDownloadMenu {...PROPS} columns={PROPS.columns.slice(0, 1)} variant={variant} getRows={() => held} />);

    await choose(user, format, testId);

    await waitFor(() => expect(saveBlobAsFile).toHaveBeenCalledWith(FILE, `sales-order.${format}`));
    expect(apiFetch.mock.calls.map(([path]) => path)).toEqual([REPORT_PATH]);
    expect(JSON.parse(reportCalls()[0][1].body)).toMatchObject({ format, rows: held });
  });
});

describe('ListDownloadMenu — a list that also filters in the browser', () => {
  it('filters the rows of all the pages together', async () => {
    const user = userEvent.setup();
    const pages = [Array(200).fill({ documentNo: 'page 1' }), [{ documentNo: 'page 2' }]];
    apiFetch.mockImplementation(async (path) => {
      if (path === REPORT_PATH) return reportResponse();
      return listResponse(pages[path.includes('_startRow=0&') ? 0 : 1]);
    });
    const filterRows = vi.fn((rows) => rows.slice(-2));
    render(<ListDownloadMenu {...PROPS} columns={PROPS.columns.slice(0, 1)} filterRows={filterRows} />);

    await choose(user, 'csv');

    await waitFor(() => expect(saveBlobAsFile).toHaveBeenCalled());
    expect(filterRows.mock.calls).toEqual([[pages.flat()]]);
    expect(JSON.parse(reportCalls()[0][1].body).rows).toEqual([{ documentNo: 'page 1' }, { documentNo: 'page 2' }]);
  });
});

describe('ListDownloadMenu — busy state', () => {
  it('reads nothing on mount', () => {
    render(<ListDownloadMenu {...PROPS} />);

    expectUsable();
    expect(apiFetch).not.toHaveBeenCalled();
    expect(loadDocTemplateConfig).not.toHaveBeenCalled();
  });

  it('sends one request for a double choice and stays disabled until the file is saved', async () => {
    const user = userEvent.setup();
    const report = deferred();
    mockBackend({ report: report.promise });
    render(<ListDownloadMenu {...PROPS} />);
    await user.click(exportButton());
    const item = await screen.findByTestId('list-download-csv');

    // Both clicks land before the menu closes: the button's disabled state cannot stop the second one.
    act(() => {
      item.click();
      item.click();
    });

    await waitFor(() => expect(reportCalls()).toHaveLength(1));
    expectBlocked();
    expect(exportButton()).toHaveAttribute('aria-busy', 'true');
    await act(async () => { report.resolve(reportResponse()); });
    await waitFor(expectUsable);
    expect(reportCalls()).toHaveLength(1);
    expect(saveBlobAsFile).toHaveBeenCalledTimes(1);
  });
});

describe('ListDownloadMenu — menu', () => {
  it.each([
    ['disabled by the host', async () => {
      render(<ListDownloadMenu {...PROPS} disabled />);
    }],
    ['a download is running', async (user) => {
      mockBackend({ report: new Promise(() => {}) });
      render(<ListDownloadMenu {...PROPS} />);
      await choose(user, 'csv');
      await waitFor(() => expect(menuItem()).not.toBeInTheDocument());
    }],
  ])('stays closed on click and on Enter while %s', async (_case, arrange) => {
    const user = userEvent.setup();
    await arrange(user);
    expectBlocked();
    expect(exportButton()).not.toHaveAttribute('disabled');

    await user.click(exportButton());
    expect(menuItem()).not.toBeInTheDocument();
    act(() => exportButton().focus());
    await user.keyboard('{Enter}');
    expect(menuItem()).not.toBeInTheDocument();
  });

  it('closes an open menu when disabled and does not reopen it by itself', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ListDownloadMenu {...PROPS} />);
    await user.click(exportButton());
    expect(menuItem()).toBeInTheDocument();

    rerender(<ListDownloadMenu {...PROPS} disabled />);
    await waitFor(() => expect(menuItem()).not.toBeInTheDocument());
    rerender(<ListDownloadMenu {...PROPS} />);

    expectUsable();
    expect(menuItem()).not.toBeInTheDocument();
  });

  it('gives focus back to the button after a format is chosen, while the download runs', async () => {
    const user = userEvent.setup();
    mockBackend({ report: new Promise(() => {}) });
    render(<ListDownloadMenu {...PROPS} />);

    await choose(user, 'csv');

    await waitFor(expectBlocked);
    await waitFor(() => expect(exportButton()).toHaveFocus());
  });
});

describe('ListDownloadMenu — label and tooltip', () => {
  // jsdom applies no Tailwind CSS: the compact look (no label, no caret) hangs from `data-toolbar-compact`.
  it.each([
    [false, null, null],
    [true, 'export', 'true'],
  ])('compact=%s keeps the accessible name, with title %s and data-toolbar-compact %s', (compact, title, attribute) => {
    render(<ListDownloadMenu {...PROPS} compact={compact} />);

    const button = screen.getByRole('button', { name: 'export' });
    expect(button.getAttribute('title')).toBe(title);
    expect(button.getAttribute('data-toolbar-compact')).toBe(attribute);
  });

  it('the selection variant has no label at all, only the accessible name and the tooltip', () => {
    render(<ListDownloadMenu {...PROPS} variant="selection" getRows={() => [ROW]} />);

    const button = screen.getByRole('button', { name: 'export' });
    expect(button).toHaveAttribute('title', 'export');
    expect(button).toHaveTextContent('');
  });
});

describe('ListDownloadMenu — nothing to save', () => {
  it.each([
    ['an empty list', [], undefined],
    ['a list whose browser filter leaves nothing', [ROW], () => []],
  ])('%s shows an info toast and renders no file', async (_case, rows, filterRows) => {
    const user = userEvent.setup();
    mockBackend({ list: listResponse(rows) });
    render(<ListDownloadMenu {...PROPS} filterRows={filterRows} />);

    await choose(user, 'pdf');

    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('noDataToDisplay'));
    expect(reportCalls()).toHaveLength(0);
    expect(saveBlobAsFile).not.toHaveBeenCalled();
    await waitFor(expectUsable);
  });

  it.each([
    ['the records cannot be read', 'pdf', { list: listResponse([], false) }, 'exportError'],
    ['the report service answers 503', 'pdf', { report: reportResponse({ ok: false, status: 503 }) }, 'reportServiceUnavailable'],
    ['the PDF render is refused', 'pdf', { report: reportResponse({ ok: false, status: 400 }) }, 'pdfGenerationFailed'],
    ['the CSV render is refused', 'csv', { report: reportResponse({ ok: false, status: 400 }) }, 'actionFailed'],
  ])('when %s, toasts the reason and enables the button again', async (_case, format, backend, message) => {
    const user = userEvent.setup();
    mockBackend(backend);
    render(<ListDownloadMenu {...PROPS} />);

    await choose(user, format);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(saveBlobAsFile).not.toHaveBeenCalled();
    await waitFor(expectUsable);
  });
});

describe('ListDownloadMenu — a download still running', () => {
  async function startPendingDownload(props = {}, testId = 'list-download') {
    const user = userEvent.setup();
    const report = deferred();
    mockBackend({ report: report.promise });
    const view = render(<ListDownloadMenu {...PROPS} {...props} />);
    await choose(user, 'pdf', testId);
    await waitFor(() => expect(reportCalls()).toHaveLength(1));
    const finish = () => act(async () => { report.resolve(reportResponse()); });
    return { ...view, finish };
  }

  it.each([
    ['unmounted', (view) => view.unmount(), 1],
    ['moved to another window', (view) => view.rerender(<ListDownloadMenu {...PROPS} windowName="purchase-order" />), 1],
    ['only re-rendered', (view) => view.rerender(<ListDownloadMenu {...PROPS} compact />), 2],
  ])('mid-pagination, once %s, it reads %i page(s) of the list', async (_case, leave, pages) => {
    const user = userEvent.setup();
    const firstPage = deferred();
    apiFetch.mockImplementation(async (path) => {
      if (path === REPORT_PATH) return reportResponse();
      return path.includes('_startRow=0&') ? firstPage.promise : listResponse();
    });
    const view = render(<ListDownloadMenu {...PROPS} />);
    await choose(user, 'csv');
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));

    leave(view);
    // A full page: there is a next one to ask for.
    await act(async () => { firstPage.resolve(listResponse(Array(200).fill(ROW))); });

    await waitFor(() => expect(saveBlobAsFile).toHaveBeenCalledTimes(pages === 2 ? 1 : 0));
    expect(apiFetch.mock.calls.filter(([path]) => path !== REPORT_PATH)).toHaveLength(pages);
  });

  it('the selection variant still saves its file after unmount (the bar was closed)', async () => {
    const { unmount, finish } = await startPendingDownload(
      { variant: 'selection', getRows: () => [ROW] }, 'selection-download',
    );

    unmount();
    await finish();

    await waitFor(() => expect(saveBlobAsFile).toHaveBeenCalledWith(FILE, 'sales-order.pdf'));
  });

  it('the toolbar variant saves nothing after unmount', async () => {
    const { unmount, finish } = await startPendingDownload();

    unmount();
    await finish();

    expect(saveBlobAsFile).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('saves nothing once it serves another window, and is usable there at once', async () => {
    const { rerender, finish } = await startPendingDownload();

    rerender(<ListDownloadMenu {...PROPS} windowName="purchase-order" />);
    expectUsable();
    await finish();

    expect(saveBlobAsFile).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});
