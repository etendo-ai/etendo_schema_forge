// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxConfirmPreview.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxPage.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxEmailSettings.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxCells.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxTable.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxToolbar.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxSelectionBar.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxDropZone.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxUploadTray.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxDiscardDialog.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxRowActions.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxDiscard.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewDrawer.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxReviewNav.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxConfirmDialog.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxConfirm.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxConfirmModel.js
import { useEffect, useState } from 'react';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';

const mockApi = {
  fetchNextPage: vi.fn(),
  fetchCounts: vi.fn(),
  fetchRowsById: vi.fn(),
  uploadInboxFile: vi.fn(),
  discardInboxDocument: vi.fn(),
  fetchReview: vi.fn(),
  confirmInboxDocument: vi.fn(),
  reprocessInboxDocuments: vi.fn(),
  reportReviewTime: vi.fn(async () => ({ applied: 0, ignored: 0, unsent: [] })),
};
vi.mock('../invoiceInboxApi.js', () => ({
  fetchNextPage: (...a) => mockApi.fetchNextPage(...a),
  fetchCounts: (...a) => mockApi.fetchCounts(...a),
  fetchRowsById: (...a) => mockApi.fetchRowsById(...a),
  // The real chunker is covered in invoiceInboxApi.vitest.js; here it forwards one call.
  fetchRowsByIdChunked: (api, ids) => mockApi.fetchRowsById(api, ids),
  uploadInboxFile: (...a) => mockApi.uploadInboxFile(...a),
  discardInboxDocument: (...a) => mockApi.discardInboxDocument(...a),
  fetchReview: (...a) => mockApi.fetchReview(...a),
  confirmInboxDocument: (...a) => mockApi.confirmInboxDocument(...a),
  reprocessInboxDocuments: (...a) => mockApi.reprocessInboxDocuments(...a),
  REPROCESS_MAX: 20,
  // ETP-6615: the request is covered in invoiceInboxApi.vitest.js; the page tests spy on what the page reports.
  REVIEW_TIME_PANEL: 'panel',
  REVIEW_TIME_UPLOAD: 'upload',
  reportReviewTime: (...a) => mockApi.reportReviewTime(...a),
}));
vi.mock('../InvoiceInboxReviewViewer.jsx', () => ({ default: ({ documentId }) => <div data-testid="viewer-stub" data-doc={documentId} /> }));
vi.mock('@/hooks/useCurrencyPrecision.js', () => ({ useCurrencyPrecision: () => 2 }));

const mockTrackOpened = vi.fn();
vi.mock('@/lib/productUsageTelemetry.js', async (importOriginal) => ({
  ...(await importOriginal()),
  trackInvoiceInboxOpened: (...a) => mockTrackOpened(...a),
}));

let mockAuth = null;
vi.mock('@etendo-ai/app-shell-core/auth', async (importOriginal) => ({
  ...(await importOriginal()),
  useAuthOptional: () => mockAuth,
}));

vi.mock('@/i18n', () => ({
  useUI: () => (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key),
  useMenuLabel: () => (key) => key,
  useLocaleSwitch: () => ({ locale: 'en_US' }),
}));
const mockApiFetch = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => mockApiFetch }));
const mockSetPageMeta = vi.fn();
vi.mock('@/components/layout/PageMetaContext', () => ({ useSetPageMeta: (meta) => mockSetPageMeta(meta) }));
vi.mock('@/components/layout/FavoritesContext', () => ({ useFavorites: () => ({ toggleFavorite: vi.fn(), isFavorite: () => false }) }));
vi.mock('@/hooks/useCurrency', () => ({ useCurrency: () => 'EUR' }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock('@/components/contract-ui/SelectionToolbar.jsx', () => ({
  default: ({ visible, children, 'data-testid': id }) => (visible ? <div data-testid={id}>{children}</div> : null),
}));
// A light DataTable: renders each column's cell and a checkbox only for selectable rows.
vi.mock('@/components/contract-ui', () => ({
  DataTable: function DataTable({ columns, data, loading, isRowSelectable, onSelectionChange, clearSelectionTrigger, emptyState, onRowClick, sortColumn, sortDirection, onSort }) {
    const [selected, setSelected] = useState([]);
    useEffect(() => { setSelected([]); onSelectionChange?.([]); }, [clearSelectionTrigger]); // eslint-disable-line react-hooks/exhaustive-deps
    const toggle = (row) => {
      const next = selected.includes(row.id) ? selected.filter((i) => i !== row.id) : [...selected, row.id];
      setSelected(next);
      onSelectionChange?.(data.filter((r) => next.includes(r.id)));
    };
    if (loading) return <div data-testid="table-loading" />;
    if (!data.length) return <div data-testid={emptyState?.testId}>{emptyState?.title}{emptyState?.description}{emptyState?.action}</div>;
    return (
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} data-col={c.key}>
                <button type="button" data-testid={`sort-${c.key}`} data-sorted={sortColumn === c.key ? sortDirection : undefined} onClick={() => onSort?.(c.key)}>{c.key}</button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row) => (
            <tr key={row.id} data-testid={`row-${row.id}`} onClick={() => onRowClick?.(row)}>
              <td>{isRowSelectable(row) && <input type="checkbox" data-testid={`check-${row.id}`} checked={selected.includes(row.id)} onChange={() => toggle(row)} />}</td>
              {columns.map((c) => <td key={c.key} data-col={c.key}>{c.render(row)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    );
  },
}));

import { toast } from 'sonner';
import InvoiceInboxPage from '../InvoiceInboxPage.jsx';
import { formatCalendarDate } from '@/lib/dateOnly.js';
import { formatCurrency } from '@/lib/formatCurrency.js';

const COUNTS = { pending: 4, error: 2, confirmed: 9, discarded: 1 };
const ROWS = [
  { id: 'p1', status: 'PROCESSING', fileName: 'proc.pdf', source: 'UPLOAD', created: '2026-08-10T09:30:00Z' },
  {
    id: 'r2', status: 'READY', fileName: 'ready.png', source: 'EMAIL', businessPartner: 'bp1', 'businessPartner$_identifier': 'ACME SL',
    'businessPartner$taxID': 'B1234', orderReference: 'F-100', invoiceDate: '2026-08-10', grandTotalAmount: 1234.5,
    duplicateOfInvoice: 'inv1', 'duplicateOfInvoice$_identifier': 'INV-9',
  },
  { id: 'r3', status: 'PENDING_REVIEW', fileName: 'x.pdf', extractedName: 'Extracted SL', extractedTaxID: 'X999' },
  { id: 'r4', status: 'ERROR', fileName: 'bad.pdf', errorCode: 'UNREADABLE' },
  {
    id: 'r5', status: 'CONFIRMED', fileName: 'done.pdf', businessPartner: 'bp1', 'businessPartner$_identifier': 'ACME SL',
    duplicateOfInvoice: 'inv1', 'duplicateOfInvoice$_identifier': 'INV-9', 'invoice$_identifier': 'INV-77',
  },
  { id: 'r6', status: 'DISCARDED', fileName: 'gone.pdf', duplicateOfInvoice: 'inv1' },
  { id: 'r7', status: 'READY', fileName: 'nodata.pdf' },
];
const page = (rows, more = false) => ({ rows, cursor: { index: 1, offset: 0 }, more });

const reviewOf = (id, over = {}) => ({
  id, status: 'READY', editable: true, fileName: `${id}.pdf`, source: 'UPLOAD', created: '2026-08-10T09:30:00Z',
  currency: { id: 'E', isoCode: 'EUR' },
  document: {
    header: { vendor: { state: 'none' }, documentNo: `N-${id}`, invoiceDate: '2026-08-01', totalAmount: 0, duplicate: { state: 'none' } },
    lines: [], validation: { missing: [] },
  },
  ...over,
});

const AUTH = { clientId: 'C1', account: { id: 'A1' } };

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mockAuth = AUTH;
  mockApi.fetchCounts.mockResolvedValue(COUNTS);
  mockApi.fetchNextPage.mockResolvedValue(page(ROWS));
  mockApi.fetchRowsById.mockResolvedValue([]);
  mockApi.fetchReview.mockImplementation(async (_f, id) => ({ status: 'ok', review: reviewOf(id) }));
});

async function renderPage() {
  const utils = render(<InvoiceInboxPage apiBaseUrl="/sws/neo/invoice-inbox" />);
  await screen.findByTestId('row-p1');
  return utils;
}

describe('InvoiceInboxPage — header, tabs and counters', () => {
  it('publishes title, breadcrumb and the pending + error counter to the top bar', async () => {
    await renderPage();
    await waitFor(() => expect(mockSetPageMeta.mock.calls.at(-1)[0].recordCount).toBe(6));
    expect(mockSetPageMeta.mock.calls.at(-1)[0]).toMatchObject({ title: 'Invoice Inbox', breadcrumb: 'Purchases / Invoice Inbox' });
  });

  it('shows one counter per tab, with all = pending + error + confirmed', async () => {
    await renderPage();
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-filter-count-all')).toHaveTextContent('15'));
    expect(screen.getByTestId('invoice-inbox-filter-count-pending')).toHaveTextContent('4');
    expect(screen.getByTestId('invoice-inbox-filter-count-error')).toHaveTextContent('2');
    expect(screen.getByTestId('invoice-inbox-filter-count-confirmed')).toHaveTextContent('9');
    expect(screen.getByTestId('invoice-inbox-filter-count-discarded')).toHaveTextContent('1');
  });

  it('shows no counter (not a 0) until the counters are known', async () => {
    mockApi.fetchCounts.mockReturnValue(new Promise(() => {}));
    await renderPage();
    expect(screen.queryByTestId('invoice-inbox-filter-count-all')).toBeNull();
  });

  it('a tab change reloads from the first page with that tab and clears the selection', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('check-r2'));
    expect(screen.getByTestId('invoice-inbox-selection-count')).toHaveTextContent('invoiceInboxSelectedOne');
    mockApi.fetchNextPage.mockClear();
    fireEvent.click(screen.getByTestId('invoice-inbox-filter-error'));
    await waitFor(() => expect(mockApi.fetchNextPage).toHaveBeenCalled());
    const streams = mockApi.fetchNextPage.mock.calls[0][1];
    expect(streams).toEqual([[{ fieldName: 'status', operator: 'equals', value: 'ERROR' }]]);
    await waitFor(() => expect(screen.queryByTestId('invoice-inbox-selection-bar')).toBeNull());
  });
});

describe('InvoiceInboxPage — opened telemetry', () => {
  it('records one invoice_inbox_opened on mount and none on a tab change', async () => {
    await renderPage();
    expect(mockTrackOpened).toHaveBeenCalledTimes(1);

    mockApi.fetchNextPage.mockClear();
    fireEvent.click(screen.getByTestId('invoice-inbox-filter-error'));
    await waitFor(() => expect(mockApi.fetchNextPage).toHaveBeenCalled());

    expect(mockTrackOpened).toHaveBeenCalledTimes(1);
  });
});

describe('InvoiceInboxPage — cells', () => {
  it('vendor: linked name with tax id; extracted name when unlinked; "no data" otherwise', async () => {
    await renderPage();
    const linked = within(screen.getByTestId('row-r2'));
    expect(linked.getByText('ACME SL')).toBeInTheDocument();
    expect(linked.getByText('B1234')).toBeInTheDocument();
    const extracted = within(screen.getByTestId('row-r3'));
    expect(extracted.getByText('Extracted SL')).toBeInTheDocument();
    expect(extracted.getByText('X999')).toBeInTheDocument();
    expect(within(screen.getByTestId('row-r7')).getByText('invoiceInboxVendorNoData')).toBeInTheDocument();
  });

  it('shows the possible-duplicate icon only while the row is not CONFIRMED or DISCARDED', async () => {
    await renderPage();
    expect(screen.getByTestId('invoice-inbox-duplicate-r2')).toHaveAttribute('aria-label', expect.stringContaining('INV-9'));
    expect(screen.queryByTestId('invoice-inbox-duplicate-r5')).toBeNull();
    expect(screen.queryByTestId('invoice-inbox-duplicate-r6')).toBeNull();
  });

  it('formats the invoice date with formatCalendarDate and the total with formatCurrency', async () => {
    await renderPage();
    const row = within(screen.getByTestId('row-r2'));
    expect(row.getByText(formatCalendarDate('2026-08-10', 'en_US'))).toBeInTheDocument();
    const squash = (t) => t.replace(/\s+/g, ' ');
    const expected = squash(formatCurrency('EUR', 1234.5));
    expect(squash(row.getByTestId('invoice-inbox-total-r2').textContent)).toBe(expected);
    expect(formatCurrency('EUR', 1234.5)).not.toBe('1234.5');
  });

  it('translates the status and the error reason; shows the confirmed document', async () => {
    await renderPage();
    expect(within(screen.getByTestId('invoice-inbox-status-r2')).getByText('invoiceInboxStatusReady')).toBeInTheDocument();
    const err = within(screen.getByTestId('invoice-inbox-status-r4'));
    expect(err.getByText('invoiceInboxStatusError')).toBeInTheDocument();
    expect(err.getByText('invoiceInboxErrorUnreadable')).toBeInTheDocument();
    expect(within(screen.getByTestId('invoice-inbox-status-r5')).getByText(/invoiceInboxConfirmedAs.*INV-77/)).toBeInTheDocument();
  });

  it('PROCESSING rows show placeholders instead of values and cannot be selected', async () => {
    await renderPage();
    const row = within(screen.getByTestId('row-p1'));
    expect(row.getAllByTestId('Skeleton__85f13c').length).toBe(4);
    expect(row.queryByText('invoiceInboxVendorNoData')).toBeNull();
    expect(screen.queryByTestId('check-p1')).toBeNull();
    expect(screen.queryByTestId('check-r5')).toBeNull();
    expect(screen.queryByTestId('check-r6')).toBeNull();
    expect(screen.getByTestId('check-r4')).toBeInTheDocument();
  });
});

describe('InvoiceInboxPage — batch bar and upload cards', () => {
  it('the batch bar shows the count with Discard and Confirm enabled (r2 and r3 are confirmable) and Mark for review disabled', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('check-r2'));
    fireEvent.click(screen.getByTestId('check-r3'));
    expect(screen.getByTestId('invoice-inbox-selection-count')).toHaveTextContent('invoiceInboxSelectedMany');
    expect(screen.getByTestId('invoice-inbox-bulk-mark-review')).toBeDisabled();
    expect(screen.getByTestId('invoice-inbox-bulk-confirm')).toBeEnabled();
    expect(screen.getByTestId('invoice-inbox-bulk-discard')).toBeEnabled();
    // Design order: Mark for review, Discard, Confirm.
    const order = ['mark-review', 'discard', 'confirm']
      .map((name) => screen.getByTestId(`invoice-inbox-bulk-${name}`));
    order.slice(1).forEach((button, i) => {
      expect(order[i].compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  });

  it('removes mail settings, the open dialog and saved address when the role loses mail access', async () => {
    const settings = {
      orgId: 'org', orgName: 'North', address: 'north@example.org', domain: 'example.org',
      enabled: true, deliveryReady: true, senders: [],
    };
    mockApiFetch.mockResolvedValueOnce({ ok: true, json: async () => settings });
    const props = { apiBaseUrl: '/sws/neo/invoice-inbox', onHistory: vi.fn() };
    const view = render(<InvoiceInboxPage {...props} canManageMail />);
    const card = within(screen.getByTestId('invoice-inbox-email-card'));
    expect(await card.findByText(settings.address)).toBeVisible();
    expect(card.getByRole('button', { name: 'invoiceMailHistory' })).toBeEnabled();
    fireEvent.click(card.getByRole('button', { name: 'invoiceMailConfigure' }));
    expect(screen.getByRole('dialog')).toBeVisible();

    view.rerender(<InvoiceInboxPage {...props} canManageMail={false} />);
    expect(screen.queryByTestId('invoice-inbox-email-card')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(settings.address)).toBeNull();
    expect(screen.getByTestId('invoice-inbox-refresh')).toBeEnabled();
  });

  it('cancels the pending settings request if access is revoked before it finishes', async () => {
    mockApiFetch.mockReturnValueOnce(new Promise(() => {}));
    const props = { apiBaseUrl: '/sws/neo/invoice-inbox', onHistory: vi.fn() };
    const view = render(<InvoiceInboxPage {...props} canManageMail />);
    await screen.findByTestId('row-p1');
    const [, { signal }] = mockApiFetch.mock.calls.find(([path]) => path === '/invoice-mail-settings');
    expect(signal.aborted).toBe(false);
    view.rerender(<InvoiceInboxPage {...props} canManageMail={false} />);
    expect(signal.aborted).toBe(true);
    expect(screen.queryByTestId('invoice-inbox-email-card')).toBeNull();
  });

  it.each([
    ['a callback without a permission', { onHistory: vi.fn() }],
    ['a callback with a denied permission', { canManageMail: false, onHistory: vi.fn() }],
    ['permission without a history action', { canManageMail: true }],
  ])('keeps refresh but skips mail settings for %s', async (_label, props) => {
    render(<InvoiceInboxPage apiBaseUrl="/sws/neo/invoice-inbox" {...props} />);
    await screen.findByTestId('row-p1');
    expect(screen.getByTestId('invoice-inbox-refresh')).toBeEnabled();
    expect(screen.queryByTestId('invoice-inbox-email-card')).toBeNull();
    expect(mockApiFetch).not.toHaveBeenCalledWith('/invoice-mail-settings', expect.anything());
  });
});

describe('InvoiceInboxPage — drop card and toolbar as in the design (ETP-6361)', () => {
  it('"Cargar facturas" lives INSIDE the drop card, once, and not in the toolbar', async () => {
    await renderPage();
    const card = screen.getByTestId('invoice-inbox-dropzone');
    expect(within(card).getByTestId('invoice-inbox-upload-button')).toHaveTextContent('invoiceInboxUploadButton');
    expect(screen.getAllByTestId('invoice-inbox-upload-button')).toHaveLength(1);
    expect(within(screen.getByTestId('invoice-inbox-toolbar')).queryByTestId('invoice-inbox-upload-button')).toBeNull();
    expect(card).toHaveTextContent('invoiceInboxDropTitle');
    expect(card).toHaveTextContent('invoiceInboxDropSubtitle');
    expect(card).toHaveTextContent('invoiceInboxDropHint');
  });

  it('the card button opens the file picker (the hidden input) and is a real keyboard-reachable button', async () => {
    await renderPage();
    const clicked = vi.fn();
    screen.getByTestId('invoice-inbox-file-input').addEventListener('click', clicked);
    const button = screen.getByTestId('invoice-inbox-upload-button');
    expect(button.tagName).toBe('BUTTON');
    expect(button).toHaveAttribute('type', 'button');
    fireEvent.click(button);
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('"Actualizar" has icon and text, sits in the filter row and reloads the list', async () => {
    await renderPage();
    const refresh = screen.getByTestId('invoice-inbox-refresh');
    expect(refresh).toHaveTextContent('refresh');
    expect(within(screen.getByTestId('invoice-inbox-view-bar')).getByTestId('invoice-inbox-refresh')).toBe(refresh);
    mockApi.fetchNextPage.mockClear();
    fireEvent.click(refresh);
    await waitFor(() => expect(mockApi.fetchNextPage).toHaveBeenCalled());
  });
});

describe('InvoiceInboxPage — empty and error states', () => {
  it('first use: nothing at all received', async () => {
    mockApi.fetchNextPage.mockResolvedValue(page([]));
    mockApi.fetchCounts.mockResolvedValue({ pending: 0, error: 0, confirmed: 0, discarded: 0 });
    render(<InvoiceInboxPage apiBaseUrl="/x" />);
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-empty')).toHaveTextContent('invoiceInboxFirstUseTitle'));
  });

  it('filtered: an empty tab shows the generic empty text, not the first-use text', async () => {
    await renderPage();
    mockApi.fetchNextPage.mockResolvedValue(page([]));
    fireEvent.click(screen.getByTestId('invoice-inbox-filter-confirmed'));
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-empty')).toHaveTextContent('invoiceInboxEmptyTitle'));
    expect(screen.getByTestId('invoice-inbox-empty')).not.toHaveTextContent('invoiceInboxFirstUseTitle');
  });

  it('load error shows a message and Retry reloads', async () => {
    mockApi.fetchNextPage.mockRejectedValueOnce(new Error('HTTP 500')).mockResolvedValue(page(ROWS));
    render(<InvoiceInboxPage apiBaseUrl="/x" />);
    const retry = await screen.findByTestId('invoice-inbox-retry');
    expect(screen.getByTestId('invoice-inbox-load-error')).toHaveTextContent('invoiceInboxLoadError');
    fireEvent.click(retry);
    await screen.findByTestId('row-p1');
  });

  it('shows "load more" only when there are more rows and appends on click', async () => {
    mockApi.fetchNextPage.mockResolvedValueOnce(page(ROWS.slice(0, 2), true)).mockResolvedValueOnce(page(ROWS.slice(2, 4)));
    render(<InvoiceInboxPage apiBaseUrl="/x" />);
    fireEvent.click(await screen.findByTestId('invoice-inbox-load-more'));
    await screen.findByTestId('row-r4');
    expect(screen.getByTestId('row-p1')).toBeInTheDocument();
    expect(screen.queryByTestId('invoice-inbox-load-more')).toBeNull();
  });
});

describe('InvoiceInboxPage — uploads', () => {
  const pick = (names, size = 1000) => {
    const files = names.map((n) => new File([new Uint8Array(size)], n));
    fireEvent.change(screen.getByTestId('invoice-inbox-file-input'), { target: { files } });
  };

  it('while files are sent the tray shows "X of N" and the stay notice; once all are delivered it shows "Completada" until closed', async () => {
    const gates = [];
    mockApi.uploadInboxFile.mockImplementation(() => new Promise((resolve) => gates.push(resolve)));
    await renderPage();
    pick(['a.pdf', 'b.pdf', 'c.pdf']);
    await waitFor(() => expect(mockApi.uploadInboxFile).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('invoice-inbox-upload-progress')).toHaveTextContent('invoiceInboxUploadCounter:{"done":0,"total":3}');
    expect(screen.getByTestId('invoice-inbox-upload-stay-notice')).toHaveTextContent('invoiceInboxUploadStayNotice:{"count":3}');
    await act(async () => { gates.splice(0).forEach((g, i) => g({ status: 'accepted', id: `U${i}` })); });
    await waitFor(() => expect(mockApi.uploadInboxFile).toHaveBeenCalledTimes(3));
    expect(screen.getByTestId('invoice-inbox-upload-progress')).toHaveTextContent('"done":2,"total":3');
    expect(screen.getByTestId('invoice-inbox-upload-stay-notice')).toHaveTextContent('"count":1');
    await act(async () => { gates.splice(0).forEach((g) => g({ status: 'accepted', id: 'U2' })); });
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-upload-complete')).toBeInTheDocument());
    expect(screen.queryByTestId('invoice-inbox-upload-stay-notice')).toBeNull();
    expect(mockApi.uploadInboxFile).toHaveBeenCalledTimes(3);
    fireEvent.click(screen.getByTestId('invoice-inbox-upload-close'));
    expect(screen.queryByTestId('invoice-inbox-upload-tray')).toBeNull();
  });

  it('the X of an in-flight file aborts its request and removes the card; a queued one is never sent', async () => {
    const signals = [];
    mockApi.uploadInboxFile.mockImplementation((_api, _file, options) => new Promise((_resolve, reject) => {
      signals.push(options.signal);
      options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    await renderPage();
    pick(['a.pdf', 'b.pdf', 'c.pdf']);
    await waitFor(() => expect(mockApi.uploadInboxFile).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByTestId('invoice-inbox-upload-item-remove-2'));
    expect(screen.getAllByTestId(/^invoice-inbox-upload-item-\d+$/)).toHaveLength(2);
    await act(async () => { fireEvent.click(screen.getByTestId('invoice-inbox-upload-item-remove-0')); });
    expect(signals[0].aborted).toBe(true);
    expect(screen.queryByText('a.pdf')).toBeNull();
    expect(mockApi.uploadInboxFile.mock.calls.map(([, f]) => f.name)).toEqual(['a.pdf', 'b.pdf']);
  });

  it('"Reintentar" resends only the failed file', async () => {
    mockApi.uploadInboxFile
      .mockResolvedValueOnce({ status: 'accepted', id: 'OK' })
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ status: 'accepted', id: 'OK2' });
    await renderPage();
    pick(['a.pdf', 'b.pdf']);
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-upload-item-retry-1')).toBeInTheDocument());
    expect(screen.getByTestId('invoice-inbox-upload-errors')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('invoice-inbox-upload-item-retry-1'));
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-upload-complete')).toBeInTheDocument());
    expect(mockApi.uploadInboxFile.mock.calls.map(([, f]) => f.name)).toEqual(['a.pdf', 'b.pdf', 'b.pdf']);
  });

  // ETP-6843: every refusal toast lasts 10 s and has a close button (the default ~5 s vanished before it was read).
  const PROBLEM_TOAST = { duration: 10000, closeButton: true };
  const errorToastsWith = (text) => toast.error.mock.calls.filter(([message]) => String(message).includes(text));

  it('mixed selection: uploads the pdf and the toast names the .webp, with the problem duration and a close button', async () => {
    mockApi.uploadInboxFile.mockResolvedValue({ status: 'accepted', id: 'D' });
    await renderPage();
    pick(['ok.pdf', 'pic.webp']);
    await waitFor(() => expect(mockApi.uploadInboxFile).toHaveBeenCalledTimes(1));
    expect(mockApi.uploadInboxFile.mock.calls[0][1].name).toBe('ok.pdf');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('pic.webp'), PROBLEM_TOAST);
  });

  it('21 files: warns once (with the problem duration) and uploads none', async () => {
    await renderPage();
    pick(Array.from({ length: 21 }, (_, i) => `f${i}.pdf`));
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith('invoiceInboxErrorTooMany', PROBLEM_TOAST);
    expect(mockApi.uploadInboxFile).not.toHaveBeenCalled();
  });

  it('21 files that are also invalid give ONLY the too-many toast (no per-file reasons)', async () => {
    await renderPage();
    pick(Array.from({ length: 21 }, (_, i) => `f${i}.webp`));
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error.mock.calls[0][0]).toBe('invoiceInboxErrorTooMany');
    expect(mockApi.uploadInboxFile).not.toHaveBeenCalled();
  });

  it('exactly 20 files is not too many: all are uploaded and no toast shows', async () => {
    mockApi.uploadInboxFile.mockResolvedValue({ status: 'accepted', id: 'D' });
    await renderPage();
    pick(Array.from({ length: 20 }, (_, i) => `f${i}.pdf`));
    await waitFor(() => expect(mockApi.uploadInboxFile).toHaveBeenCalledTimes(20));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('3 pdfs and 1 .docx: the 3 pdfs are uploaded in order and ONE toast names the .docx', async () => {
    mockApi.uploadInboxFile.mockResolvedValue({ status: 'accepted', id: 'D' });
    await renderPage();
    pick(['a.pdf', 'b.pdf', 'informe.docx', 'c.pdf']);
    await waitFor(() => expect(mockApi.uploadInboxFile).toHaveBeenCalledTimes(3));
    expect(mockApi.uploadInboxFile.mock.calls.map(([, f]) => f.name)).toEqual(['a.pdf', 'b.pdf', 'c.pdf']);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith('invoiceInboxRejectedFormatOne:{"count":1,"files":"informe.docx"}', PROBLEM_TOAST);
  });

  it('several invalid formats: one plural toast naming every file, in selection order, and nothing uploaded', async () => {
    await renderPage();
    pick(['a.docx', 'b.xlsx', 'c.webp']);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith('invoiceInboxRejectedFormatMany:{"count":3,"files":"a.docx, b.xlsx, c.webp"}', PROBLEM_TOAST);
    expect(mockApi.uploadInboxFile).not.toHaveBeenCalled();
  });

  it('format + empty + oversize together: one toast per reason, each with ITS file names, plus the valid one uploaded', async () => {
    mockApi.uploadInboxFile.mockResolvedValue({ status: 'accepted', id: 'D' });
    await renderPage();
    const files = [
      new File([new Uint8Array(10)], 'ok.pdf'),
      new File([new Uint8Array(10)], 'bad.docx'),
      new File([], 'empty.pdf'),
      new File([new Uint8Array(1)], 'huge.pdf'),
    ];
    Object.defineProperty(files[3], 'size', { value: 50 * 1024 * 1024 });
    fireEvent.change(screen.getByTestId('invoice-inbox-file-input'), { target: { files } });
    await waitFor(() => expect(mockApi.uploadInboxFile).toHaveBeenCalledTimes(1));
    expect(mockApi.uploadInboxFile.mock.calls[0][1].name).toBe('ok.pdf');
    expect(toast.error).toHaveBeenCalledTimes(3);
    expect(errorToastsWith('bad.docx')).toHaveLength(1);
    expect(errorToastsWith('empty.pdf')).toHaveLength(1);
    expect(errorToastsWith('huge.pdf')).toHaveLength(1);
    const keys = toast.error.mock.calls.map(([message]) => String(message).split(':')[0]);
    expect(new Set(keys)).toEqual(new Set(['invoiceInboxRejectedFormatOne', 'invoiceInboxRejectedEmptyOne', 'invoiceInboxRejectedTooLargeOne']));
    for (const [, options] of toast.error.mock.calls) expect(options).toEqual(PROBLEM_TOAST);
  });

  it('a refused file is reported even with the review panel open (the toast is global, not part of the covered page)', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r3'));
    await screen.findByTestId('invoice-inbox-review-form');
    pick(['pic.webp']);
    expect(toast.error).toHaveBeenCalledWith('invoiceInboxRejectedFormatOne:{"count":1,"files":"pic.webp"}', PROBLEM_TOAST);
  });

  it('refreshes the list once after accepted uploads', async () => {
    mockApi.uploadInboxFile.mockResolvedValue({ status: 'accepted', id: 'D' });
    await renderPage();
    mockApi.fetchNextPage.mockClear();
    pick(['a.pdf', 'b.pdf']);
    await waitFor(() => expect(mockApi.fetchNextPage).toHaveBeenCalledTimes(1), { timeout: 2000 });
  });

  it('a server refusal that stops the queue shows one translated toast', async () => {
    mockApi.uploadInboxFile.mockResolvedValue({ status: 'failed', code: 'org_not_allowed' });
    await renderPage();
    pick(['a.pdf', 'b.pdf', 'c.pdf']);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('invoiceInboxUploadOrgNotAllowed'));
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it('an upload accepted after unmount schedules no refresh', async () => {
    let finish;
    mockApi.uploadInboxFile.mockReturnValue(new Promise((r) => { finish = r; }));
    const { unmount } = await renderPage();
    pick(['a.pdf']);
    await waitFor(() => expect(mockApi.uploadInboxFile).toHaveBeenCalled());
    unmount();
    mockApi.fetchNextPage.mockClear();
    await act(async () => { finish({ status: 'accepted', id: 'D' }); });
    await new Promise((r) => setTimeout(r, 800));
    expect(mockApi.fetchNextPage).not.toHaveBeenCalled();
  });
});

describe('InvoiceInboxPage — a drop while the panel or a dialog covers the page (ETP-6843)', () => {
  const dropFiles = (names) => {
    const event = new Event('drop', { bubbles: true, cancelable: true });
    event.dataTransfer = { types: ['Files'], files: names.map((n) => new File([new Uint8Array(10)], n)) };
    fireEvent(screen.getByTestId('invoice-inbox-page'), event);
    return event;
  };

  it('with the panel open a file drop shows ONE info toast (10 s, close button), uploads nothing and leaves the event to the window guard (the browser never opens the file)', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r3'));
    await screen.findByTestId('invoice-inbox-review-form');
    const event = dropFiles(['a.pdf']);
    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith('invoiceInboxDropBlockedPanelOpen', { duration: 10000, closeButton: true });
    expect(mockApi.uploadInboxFile).not.toHaveBeenCalled();
    // Not cancelled by the zone itself (the hook test covers that) but by the window-level guard, so the browser never opens the file.
    expect(event.defaultPrevented).toBe(true);
  });

  it('with the panel closed the same drop uploads and shows no info toast', async () => {
    mockApi.uploadInboxFile.mockResolvedValue({ status: 'accepted', id: 'D' });
    await renderPage();
    dropFiles(['a.pdf']);
    await waitFor(() => expect(mockApi.uploadInboxFile).toHaveBeenCalledTimes(1));
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('a drag that carries no files (text) with the panel open shows no toast', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r3'));
    await screen.findByTestId('invoice-inbox-review-form');
    const event = new Event('drop', { bubbles: true, cancelable: true });
    event.dataTransfer = { types: ['text/plain'], files: [] };
    fireEvent(screen.getByTestId('invoice-inbox-page'), event);
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('closing the panel turns the zone back on: the next drop uploads', async () => {
    mockApi.uploadInboxFile.mockResolvedValue({ status: 'accepted', id: 'D' });
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r3'));
    await screen.findByTestId('invoice-inbox-review-form');
    fireEvent.click(screen.getByTestId('invoice-inbox-review-close'));
    await waitFor(() => expect(screen.queryByTestId('invoice-inbox-review-drawer')).toBeNull());
    dropFiles(['b.pdf']);
    await waitFor(() => expect(mockApi.uploadInboxFile).toHaveBeenCalledTimes(1));
    expect(toast.info).not.toHaveBeenCalled();
  });
});

describe('InvoiceInboxPage — polling of PROCESSING rows', () => {
  it('re-reads PROCESSING rows by id and swaps in the updated row', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mockApi.fetchRowsById.mockResolvedValue([{ id: 'p1', status: 'READY', fileName: 'proc.pdf', orderReference: 'F-FRESH' }]);
      await renderPage();
      expect(within(screen.getByTestId('row-p1')).getAllByTestId('Skeleton__85f13c').length).toBe(4);
      await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
      expect(mockApi.fetchRowsById.mock.calls[0][1]).toEqual(['p1']);
      await waitFor(() => expect(within(screen.getByTestId('row-p1')).getByText('F-FRESH')).toBeInTheDocument());
      expect(screen.getByTestId('check-p1')).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });
});

describe('InvoiceInboxPage — counters follow uploads whose rows are off screen (ETP-6361)', () => {
  it('uploading on another tab polls the delivered document and refreshes the counters when it is read, without touching the rows', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await renderPage();
      mockApi.fetchNextPage.mockResolvedValue(page([{ id: 'c1', status: 'CONFIRMED', fileName: 'c.pdf' }]));
      fireEvent.click(screen.getByTestId('invoice-inbox-filter-confirmed'));
      await screen.findByTestId('row-c1');
      mockApi.uploadInboxFile.mockResolvedValue({ status: 'accepted', id: 'NEW1' });
      fireEvent.change(screen.getByTestId('invoice-inbox-file-input'), { target: { files: [new File([new Uint8Array(10)], 'nuevo.pdf')] } });
      await waitFor(() => expect(screen.getByTestId('invoice-inbox-upload-complete')).toBeInTheDocument());
      // The delivered row is not in this tab: nothing on screen is PROCESSING, only the upload is watched.
      expect(screen.queryByTestId('row-NEW1')).toBeNull();
      mockApi.fetchRowsById.mockResolvedValue([{ id: 'NEW1', status: 'PENDING_REVIEW', fileName: 'nuevo.pdf' }]);
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
      mockApi.fetchCounts.mockClear();
      await act(async () => { await vi.advanceTimersByTimeAsync(3600); });
      expect(mockApi.fetchRowsById).toHaveBeenCalled();
      expect([...mockApi.fetchRowsById.mock.calls[0][1]]).toEqual(['NEW1']);
      await waitFor(() => expect(mockApi.fetchCounts).toHaveBeenCalled());
      expect(screen.queryByTestId('row-NEW1')).toBeNull();
      // Settled: it is not asked for again.
      mockApi.fetchRowsById.mockClear();
      await act(async () => { await vi.advanceTimersByTimeAsync(40000); });
      expect(mockApi.fetchRowsById).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('keeps polling the delivered document while it is still PROCESSING (counters unchanged until it is read)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await renderPage();
      mockApi.fetchNextPage.mockResolvedValue(page([{ id: 'c1', status: 'CONFIRMED', fileName: 'c.pdf' }]));
      fireEvent.click(screen.getByTestId('invoice-inbox-filter-confirmed'));
      await screen.findByTestId('row-c1');
      mockApi.uploadInboxFile.mockResolvedValue({ status: 'accepted', id: 'NEW1' });
      fireEvent.change(screen.getByTestId('invoice-inbox-file-input'), { target: { files: [new File([new Uint8Array(10)], 'nuevo.pdf')] } });
      await waitFor(() => expect(screen.getByTestId('invoice-inbox-upload-complete')).toBeInTheDocument());
      mockApi.fetchRowsById.mockResolvedValue([{ id: 'NEW1', status: 'PROCESSING', fileName: 'nuevo.pdf' }]);
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      mockApi.fetchCounts.mockClear();
      await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
      expect(mockApi.fetchRowsById.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(mockApi.fetchCounts).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
});

describe('InvoiceInboxPage — the list follows the active tab after a change (ETP-6361, live QA BUG-1)', () => {
  const deferred = () => {
    let resolve;
    const promise = new Promise((res) => { resolve = res; });
    return { promise, resolve };
  };

  it('a tab switch never shows the previous tab\'s rows while the new tab loads', async () => {
    await renderPage();
    mockApi.fetchNextPage.mockResolvedValue(page([{ id: 'e1', status: 'ERROR', fileName: 'e.pdf', errorCode: 'UNREADABLE' }]));
    fireEvent.click(screen.getByTestId('invoice-inbox-filter-error'));
    await screen.findByTestId('row-e1');
    const slow = deferred();
    mockApi.fetchNextPage.mockReturnValueOnce(slow.promise);

    fireEvent.click(screen.getByTestId('invoice-inbox-filter-discarded'));

    await screen.findByTestId('invoice-inbox-table-loading');
    expect(screen.queryByTestId('row-e1')).toBeNull();
    await act(async () => { slow.resolve(page([{ id: 'd1', status: 'DISCARDED', fileName: 'd.pdf' }])); await slow.promise; });
    await screen.findByTestId('row-d1');
    expect(screen.queryByTestId('row-e1')).toBeNull();
    expect(screen.queryByTestId('invoice-inbox-table-loading')).toBeNull();
  });

  it('a LATE answer of the previous tab is ignored: Errores answered after Descartadas does not overwrite its rows', async () => {
    await renderPage();
    const slowErrors = deferred();
    mockApi.fetchNextPage.mockReturnValueOnce(slowErrors.promise);
    fireEvent.click(screen.getByTestId('invoice-inbox-filter-error'));
    await waitFor(() => expect(mockApi.fetchNextPage).toHaveBeenCalledTimes(2));

    mockApi.fetchNextPage.mockResolvedValueOnce(page([{ id: 'd1', status: 'DISCARDED', fileName: 'd.pdf' }]));
    fireEvent.click(screen.getByTestId('invoice-inbox-filter-discarded'));
    await screen.findByTestId('row-d1');

    // The Errores answer arrives now, after the user is already on Descartadas.
    await act(async () => { slowErrors.resolve(page([{ id: 'e1', status: 'ERROR', fileName: 'e.pdf', errorCode: 'UNREADABLE' }])); await slowErrors.promise; });
    expect(screen.queryByTestId('row-e1')).toBeNull();
    expect(screen.getByTestId('row-d1')).toBeInTheDocument();
  });

  it('a row that finishes PROCESSING into another status leaves the Pendientes tab (the list is refetched, not only the counters)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await renderPage();
      mockApi.fetchNextPage.mockResolvedValue(page([{ id: 'p1', status: 'PROCESSING', fileName: 'proc.pdf' }, { id: 'r2', status: 'READY', fileName: 'ready.png' }]));
      fireEvent.click(screen.getByTestId('invoice-inbox-filter-pending'));
      await screen.findByTestId('row-p1');
      // The reader settles p1 as ERROR: Pendientes no longer holds it.
      mockApi.fetchRowsById.mockResolvedValue([{ id: 'p1', status: 'ERROR', fileName: 'proc.pdf', errorCode: 'UNREADABLE' }]);
      mockApi.fetchNextPage.mockClear();
      mockApi.fetchNextPage.mockResolvedValue(page([{ id: 'r2', status: 'READY', fileName: 'ready.png' }]));
      await act(async () => { await vi.advanceTimersByTimeAsync(4500); });
      await waitFor(() => expect(mockApi.fetchNextPage).toHaveBeenCalled());
      expect(mockApi.fetchNextPage.mock.calls[0][1]).toEqual([[{ fieldName: 'status', operator: 'inSet', value: ['PROCESSING', 'PENDING_REVIEW', 'READY'] }]]);
      await waitFor(() => expect(screen.queryByTestId('row-p1')).toBeNull());
      expect(screen.getByTestId('row-r2')).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  it('a row that is still PROCESSING does not refetch the list on every poll', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await renderPage();
      mockApi.fetchNextPage.mockResolvedValue(page([{ id: 'p1', status: 'PROCESSING', fileName: 'proc.pdf' }]));
      fireEvent.click(screen.getByTestId('invoice-inbox-filter-pending'));
      await screen.findByTestId('row-p1');
      mockApi.fetchRowsById.mockResolvedValue([{ id: 'p1', status: 'PROCESSING', fileName: 'proc.pdf' }]);
      mockApi.fetchNextPage.mockClear();
      await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
      expect(mockApi.fetchRowsById).toHaveBeenCalled();
      expect(mockApi.fetchNextPage).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('while the review panel is open the poll only refreshes the counters (the list is not reset); the list is refetched when the panel closes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await renderPage();
      const pendingRows = [
        { id: 'p1', status: 'PROCESSING', fileName: 'proc.pdf' },
        { id: 'r2', status: 'READY', fileName: 'ready.png' },
        { id: 'r3', status: 'READY', fileName: 'ready3.png' },
      ];
      mockApi.fetchNextPage.mockResolvedValue(page(pendingRows));
      fireEvent.click(screen.getByTestId('invoice-inbox-filter-pending'));
      await screen.findByTestId('row-p1');
      fireEvent.click(screen.getByTestId('row-r2'));
      await screen.findByTestId('invoice-inbox-review-form');

      // The reader settles p1 as ERROR while the panel is open.
      mockApi.fetchRowsById.mockResolvedValue([{ id: 'p1', status: 'ERROR', fileName: 'proc.pdf', errorCode: 'UNREADABLE' }]);
      mockApi.fetchNextPage.mockClear();
      mockApi.fetchCounts.mockClear();
      mockApi.fetchNextPage.mockResolvedValue(page(pendingRows.slice(1)));
      await act(async () => { await vi.advanceTimersByTimeAsync(4500); });
      await waitFor(() => expect(mockApi.fetchCounts).toHaveBeenCalled());
      // No page-1 reset behind the panel: the previous / next walk keeps its rows and position.
      expect(mockApi.fetchNextPage).not.toHaveBeenCalled();
      expect(screen.queryByTestId('invoice-inbox-review-position')).toBeNull();
      expect(screen.getByTestId('invoice-inbox-review-next')).toBeEnabled();
      expect(screen.getByTestId('viewer-stub')).toHaveAttribute('data-doc', 'r2');

      // Closing reconciles: p1 no longer belongs to Pendientes, so the tab is refetched.
      fireEvent.click(screen.getByTestId('invoice-inbox-review-close'));
      await waitFor(() => expect(mockApi.fetchNextPage).toHaveBeenCalled());
      expect(mockApi.fetchNextPage.mock.calls[0][1]).toEqual([[{ fieldName: 'status', operator: 'inSet', value: ['PROCESSING', 'PENDING_REVIEW', 'READY'] }]]);
      await waitFor(() => expect(screen.queryByTestId('row-p1')).toBeNull());
      expect(screen.getByTestId('row-r2')).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  it('a discard answered AFTER the user moved to Descartadas reloads the CURRENT tab and does not overwrite it', async () => {
    const discard = deferred();
    mockApi.discardInboxDocument.mockReturnValue(discard.promise);
    await renderPage();
    mockApi.fetchNextPage.mockResolvedValue(page([{ id: 'e1', status: 'ERROR', fileName: 'e.pdf', errorCode: 'UNREADABLE' }]));
    fireEvent.click(screen.getByTestId('invoice-inbox-filter-error'));
    await screen.findByTestId('row-e1');
    fireEvent.click(screen.getByTestId('invoice-inbox-row-discard-e1'));
    fireEvent.click(screen.getByTestId('invoice-inbox-discard-confirm'));
    await waitFor(() => expect(mockApi.discardInboxDocument).toHaveBeenCalled());

    // The discard is still in flight: the user switches to Descartadas.
    mockApi.fetchNextPage.mockResolvedValue(page([{ id: 'd9', status: 'DISCARDED', fileName: 'old.pdf' }]));
    fireEvent.click(screen.getByTestId('invoice-inbox-filter-discarded'));
    await screen.findByTestId('row-d9');
    expect(screen.queryByTestId('row-e1')).toBeNull();

    // Now the discard answers: its reload must ask for the DISCARDED rows, the tab on screen.
    mockApi.fetchNextPage.mockClear();
    mockApi.fetchNextPage.mockResolvedValue(page([
      { id: 'd9', status: 'DISCARDED', fileName: 'old.pdf' },
      { id: 'e1', status: 'DISCARDED', fileName: 'e.pdf' },
    ]));
    await act(async () => { discard.resolve({ status: 'discarded' }); await discard.promise; });
    await waitFor(() => expect(mockApi.fetchNextPage).toHaveBeenCalled());
    for (const call of mockApi.fetchNextPage.mock.calls) {
      expect(call[1]).toEqual([[{ fieldName: 'status', operator: 'equals', value: 'DISCARDED' }]]);
    }
    await screen.findByTestId('row-e1');
    expect(screen.getByTestId('row-d9')).toBeInTheDocument();
  });
});

describe('InvoiceInboxPage — discard', () => {
  const OKR = { status: 'discarded' };
  const selectTwo = () => {
    fireEvent.click(screen.getByTestId('check-r2'));
    fireEvent.click(screen.getByTestId('check-r3'));
  };
  const confirm = () => fireEvent.click(screen.getByTestId('invoice-inbox-discard-confirm'));

  it('batch bar Discard opens the dialog for the selection; Cancel closes it and sends nothing', async () => {
    await renderPage();
    selectTwo();
    fireEvent.click(screen.getByTestId('invoice-inbox-bulk-discard'));
    expect(screen.getByTestId('invoice-inbox-discard-dialog-title')).toHaveTextContent('invoiceInboxDiscardTitleMany:{"count":2}');
    fireEvent.click(screen.getByTestId('invoice-inbox-discard-cancel'));
    await waitFor(() => expect(screen.queryByTestId('invoice-inbox-discard-dialog')).toBeNull());
    expect(mockApi.discardInboxDocument).not.toHaveBeenCalled();
    expect(screen.getByTestId('invoice-inbox-selection-count')).toBeInTheDocument();
  });

  it('confirming sends one request per row, toasts, closes, clears the selection and refreshes list and counters', async () => {
    mockApi.discardInboxDocument.mockResolvedValue(OKR);
    await renderPage();
    selectTwo();
    fireEvent.click(screen.getByTestId('invoice-inbox-bulk-discard'));
    mockApi.fetchNextPage.mockClear();
    mockApi.fetchCounts.mockClear();
    confirm();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('invoiceInboxDiscardedMany:{"count":2}', { duration: 6000, closeButton: true }));
    expect(mockApi.discardInboxDocument.mock.calls.map((c) => c[1]).sort()).toEqual(['r2', 'r3']);
    await waitFor(() => expect(screen.queryByTestId('invoice-inbox-discard-dialog')).toBeNull());
    expect(screen.queryByTestId('invoice-inbox-selection-bar')).toBeNull();
    await waitFor(() => expect(mockApi.fetchNextPage).toHaveBeenCalled());
    await waitFor(() => expect(mockApi.fetchCounts).toHaveBeenCalled());
  });

  it('a partial batch shows a warning with the shared reason', async () => {
    mockApi.discardInboxDocument.mockImplementation(async (_f, id) => (id === 'r3' ? { status: 'failed', code: 'not_discardable', httpStatus: 409 } : OKR));
    await renderPage();
    selectTwo();
    fireEvent.click(screen.getByTestId('invoice-inbox-bulk-discard'));
    confirm();
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    const msg = toast.warning.mock.calls[0][0];
    expect(msg).toContain('invoiceInboxDiscardPartial');
    expect(msg).toContain('"ok":1');
    expect(msg).toContain('"failed":1');
    expect(msg).toContain('invoiceInboxDiscardReasonNotDiscardable');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('every row failing shows an error toast', async () => {
    mockApi.discardInboxDocument.mockResolvedValue({ status: 'failed', code: 'not_discardable', httpStatus: 409 });
    await renderPage();
    selectTwo();
    fireEvent.click(screen.getByTestId('invoice-inbox-bulk-discard'));
    confirm();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('invoiceInboxDiscardFailed'), { duration: 10000, closeButton: true }));
  });

  it('a double click on Discard sends a single batch', async () => {
    let release;
    mockApi.discardInboxDocument.mockImplementation(() => new Promise((r) => { release = () => r(OKR); }));
    await renderPage();
    fireEvent.click(screen.getByTestId('check-r2'));
    fireEvent.click(screen.getByTestId('invoice-inbox-bulk-discard'));
    confirm();
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-discard-confirm')).toBeDisabled());
    confirm();
    expect(screen.getByTestId('invoice-inbox-bulk-discard')).toBeDisabled();
    expect(mockApi.discardInboxDocument).toHaveBeenCalledTimes(1);
    await act(async () => { release(); });
    await waitFor(() => expect(screen.queryByTestId('invoice-inbox-discard-dialog')).toBeNull());
    expect(mockApi.discardInboxDocument).toHaveBeenCalledTimes(1);
  });

  it('the row trash opens the same dialog with count 1 and discards only that row', async () => {
    mockApi.discardInboxDocument.mockResolvedValue(OKR);
    await renderPage();
    fireEvent.click(screen.getByTestId('invoice-inbox-row-discard-r4'));
    expect(screen.getByTestId('invoice-inbox-discard-dialog-title')).toHaveTextContent('invoiceInboxDiscardTitleOne');
    confirm();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('invoiceInboxDiscardedOne:{}', { duration: 6000, closeButton: true }));
    expect(mockApi.discardInboxDocument).toHaveBeenCalledTimes(1);
    expect(mockApi.discardInboxDocument.mock.calls[0][1]).toBe('r4');
  });

  it('row actions: none on PROCESSING, trash only where discardable', async () => {
    await renderPage();
    expect(screen.queryByTestId('invoice-inbox-row-actions-p1')).toBeNull();
    for (const id of ['r2', 'r3', 'r4']) expect(screen.getByTestId(`invoice-inbox-row-discard-${id}`)).toBeInTheDocument();
    for (const id of ['r5', 'r6']) {
      expect(screen.getByTestId(`invoice-inbox-row-edit-${id}`)).toBeInTheDocument();
      expect(screen.queryByTestId(`invoice-inbox-row-discard-${id}`)).toBeNull();
    }
  });

  it('a feature_disabled refusal stops the batch with an error toast naming the reason', async () => {
    mockApi.discardInboxDocument.mockResolvedValue({ status: 'failed', code: 'feature_disabled', httpStatus: 403 });
    await renderPage();
    fireEvent.click(screen.getByTestId('check-r2'));
    fireEvent.click(screen.getByTestId('invoice-inbox-bulk-discard'));
    confirm();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('invoiceInboxDiscardReasonFeatureDisabled'), { duration: 10000, closeButton: true }));
  });

  it('DISCARDED rows show "Se eliminará el {fecha}" (discard date + 90 days)', async () => {
    mockApi.fetchNextPage.mockResolvedValue(page([{ id: 'd1', status: 'DISCARDED', fileName: 'g.pdf', discardedAt: '2026-08-10T09:30:00Z' }]));
    render(<InvoiceInboxPage apiBaseUrl="/x" />);
    const line = await screen.findByTestId('invoice-inbox-discarded-at-d1');
    expect(line).toHaveTextContent('invoiceInboxPurgeAt');
    expect(line).toHaveTextContent('11/08/2026');
  });

  it('an answer after unmount shows no toast and does not refresh', async () => {
    let release;
    mockApi.discardInboxDocument.mockImplementation(() => new Promise((r) => { release = () => r(OKR); }));
    const { unmount } = await renderPage();
    fireEvent.click(screen.getByTestId('check-r2'));
    fireEvent.click(screen.getByTestId('invoice-inbox-bulk-discard'));
    confirm();
    await waitFor(() => expect(mockApi.discardInboxDocument).toHaveBeenCalled());
    unmount();
    mockApi.fetchNextPage.mockClear();
    await act(async () => { release(); });
    expect(toast.success).not.toHaveBeenCalled();
    expect(mockApi.fetchNextPage).not.toHaveBeenCalled();
  });
});

describe('InvoiceInboxPage — "new" bar on rows delivered by uploads of this session (ETP-6361)', () => {
  const bar = (id) => screen.queryByTestId(`invoice-inbox-row-new-${id}`);
  const deliver = async (ids) => {
    mockApi.uploadInboxFile.mockImplementation(async (_api, file) => ({ status: 'accepted', id: file.name.replace('.pdf', '') }));
    fireEvent.change(screen.getByTestId('invoice-inbox-file-input'), {
      target: { files: ids.map((id) => new File([new Uint8Array(10)], `${id}.pdf`)) },
    });
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-upload-complete')).toBeInTheDocument());
  };

  it('marks only the rows an upload of this session delivered, not the others', async () => {
    await renderPage();
    expect(screen.queryAllByTestId(/^invoice-inbox-row-new-/)).toHaveLength(0);
    await deliver(['r2', 'r3']);
    expect(bar('r2')).toBeInTheDocument();
    expect(bar('r3')).toBeInTheDocument();
    expect(bar('r4')).toBeNull();
    expect(bar('r7')).toBeNull();
    expect(bar('p1')).toBeNull();
    // Decorative for sight, with a translated label for assistive technology.
    expect(bar('r2')).toHaveAttribute('aria-hidden', 'true');
    expect(within(screen.getByTestId('row-r2')).getByText('invoiceInboxRowNew')).toBeInTheDocument();
  });

  it('keeps the bars after closing the upload panel and after a list refresh and a re-sort', async () => {
    await renderPage();
    await deliver(['r2', 'r3']);
    fireEvent.click(screen.getByTestId('invoice-inbox-upload-close'));
    expect(screen.queryByTestId('invoice-inbox-upload-tray')).toBeNull();
    expect(bar('r2')).toBeInTheDocument();
    mockApi.fetchNextPage.mockClear();
    mockApi.fetchNextPage.mockResolvedValue(page([...ROWS].reverse()));
    fireEvent.click(screen.getByTestId('invoice-inbox-refresh'));
    await waitFor(() => expect(mockApi.fetchNextPage).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('sort-grandTotalAmount'));
    await waitFor(() => expect(mockApi.fetchNextPage.mock.calls.length).toBeGreaterThan(1));
    await screen.findByTestId('row-r7');
    expect(bar('r2')).toBeInTheDocument();
    expect(bar('r3')).toBeInTheDocument();
  });

  it('opening a row clears ITS bar only, and it does not come back after the panel closes', async () => {
    await renderPage();
    await deliver(['r2', 'r3']);
    fireEvent.click(screen.getByTestId('row-r2'));
    await screen.findByTestId('viewer-stub');
    expect(bar('r2')).toBeNull();
    expect(bar('r3')).toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('invoice-inbox-review-close'));
    await waitFor(() => expect(screen.queryByTestId('viewer-stub')).toBeNull());
    expect(bar('r2')).toBeNull();
    expect(bar('r3')).toBeInTheDocument();
  });

  it('a row that cannot be opened yet (still being read) keeps its bar when clicked', async () => {
    await renderPage();
    await deliver(['p1']);
    fireEvent.click(screen.getByTestId('row-p1'));
    expect(screen.queryByTestId('viewer-stub')).toBeNull();
    expect(bar('p1')).toBeInTheDocument();
  });

  it('is lost on reload (a new page session)', async () => {
    const first = await renderPage();
    await deliver(['r2']);
    expect(bar('r2')).toBeInTheDocument();
    first.unmount();
    await renderPage();
    expect(bar('r2')).toBeNull();
    expect(screen.queryAllByTestId(/^invoice-inbox-row-new-/)).toHaveLength(0);
  });
});

describe('InvoiceInboxPage — upload tray (the "Resultado de tus cargas" panel was removed, ETP-6361)', () => {
  const pickFiles = (names) => fireEvent.change(screen.getByTestId('invoice-inbox-file-input'), {
    target: { files: names.map((nm) => new File([new Uint8Array(10)], nm)) },
  });

  it('shows no result panel and no batch chip, before, during or after an upload', async () => {
    await renderPage();
    expect(screen.queryByTestId('invoice-inbox-result')).toBeNull();
    mockApi.uploadInboxFile.mockResolvedValue({ status: 'accepted', id: 'NEW1' });
    pickFiles(['a.pdf']);
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-upload-complete')).toBeInTheDocument());
    expect(screen.queryByTestId('invoice-inbox-result')).toBeNull();
    expect(screen.queryByTestId('invoice-inbox-filter-batch-chip')).toBeNull();
  });

  it('after delivery the tray keeps every file: the delivered one as "Cargado", the refused one with its reason', async () => {
    mockApi.uploadInboxFile
      .mockResolvedValueOnce({ status: 'accepted', id: 'OK1' })
      .mockResolvedValueOnce({ status: 'rejected', code: 'unsupported_type' });
    await renderPage();
    pickFiles(['good.pdf', 'bad.pdf']);
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-upload-close')).toBeInTheDocument());
    expect(screen.getAllByTestId(/^invoice-inbox-upload-item-\d+$/)).toHaveLength(2);
    expect(screen.getByTestId('invoice-inbox-upload-item-chip-0')).toHaveTextContent('invoiceInboxUploadChipDone');
    expect(screen.getByTestId('invoice-inbox-upload-item-message-1')).toHaveTextContent('invoiceInboxFileUnsupportedType');
    expect(screen.queryByTestId('invoice-inbox-upload-item-retry-1')).toBeNull();
    expect(screen.getByTestId('invoice-inbox-upload-errors')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('invoice-inbox-upload-close'));
    expect(screen.queryByTestId('invoice-inbox-upload-tray')).toBeNull();
  });

  it('the single poller re-reads only the PROCESSING rows on the page, once each', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mockApi.fetchRowsById.mockImplementation(async (_api, ids) => ids.map((id) => ({ id, status: 'PROCESSING', fileName: `${id}.pdf` })));
      await renderPage();
      mockApi.fetchRowsById.mockClear();
      await act(async () => { await vi.advanceTimersByTimeAsync(3600); });
      expect(mockApi.fetchRowsById).toHaveBeenCalledTimes(1);
      expect([...mockApi.fetchRowsById.mock.calls[0][1]]).toEqual(['p1']);
    } finally { vi.useRealTimers(); }
  });
});


describe('InvoiceInboxPage — document numbers from the list', () => {
  it('CONFIRMED rows show the plain invoice number, and the duplicate icon the plain duplicate number', async () => {
    mockApi.fetchNextPage.mockResolvedValue(page([
      { id: 'c1', status: 'CONFIRMED', fileName: 'c.pdf', 'invoice$documentNo': '10000007', 'invoice$_identifier': '10000007 - 2026-08-10 - 1.00' },
      { id: 'd1', status: 'READY', fileName: 'd.pdf', duplicateOfInvoice: 'i', 'duplicateOfInvoice$documentNo': '10000003', 'duplicateOfInvoice$_identifier': '10000003 - x' },
    ]));
    render(<InvoiceInboxPage apiBaseUrl="/sws/neo/invoice-inbox" />);
    await screen.findByTestId('row-c1');
    expect(within(screen.getByTestId('invoice-inbox-status-c1')).getByText(/invoiceInboxConfirmedAs.*10000007/)).toBeInTheDocument();
    expect(screen.getByTestId('invoice-inbox-status-c1')).not.toHaveTextContent('2026-08-10');
    expect(screen.getByTestId('invoice-inbox-duplicate-d1')).toHaveAttribute('aria-label', expect.stringContaining('10000003'));
    expect(screen.getByTestId('invoice-inbox-duplicate-d1').getAttribute('aria-label')).not.toContain('- x');
  });
});

describe('InvoiceInboxPage — review panel', () => {
  const drawer = () => screen.queryByTestId('invoice-inbox-review-drawer');

  it('a row click opens the panel on that document and reads it with GET review', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r3'));
    await screen.findByTestId('invoice-inbox-review-form');
    expect(mockApi.fetchReview).toHaveBeenCalledTimes(1);
    expect(mockApi.fetchReview.mock.calls[0][1]).toBe('r3');
    expect(screen.getByTestId('viewer-stub')).toHaveAttribute('data-doc', 'r3');
    expect(screen.getByTestId('invoice-inbox-review-invoice-no')).toHaveValue('N-r3');
  });

  it('the pencil opens it too (and the row click handler does not fire twice)', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('invoice-inbox-row-edit-r2'));
    await screen.findByTestId('invoice-inbox-review-form');
    expect(mockApi.fetchReview).toHaveBeenCalledTimes(1);
    expect(mockApi.fetchReview.mock.calls[0][1]).toBe('r2');
  });

  it('a PROCESSING row does not open it', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('row-p1'));
    expect(drawer()).toBeNull();
    expect(mockApi.fetchReview).not.toHaveBeenCalled();
  });

  it('shows no "n de total" counter, and next skips to the following openable row', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r2'));
    await screen.findByTestId('invoice-inbox-review-form');
    expect(screen.queryByTestId('invoice-inbox-review-position')).toBeNull();
    fireEvent.click(screen.getByTestId('invoice-inbox-review-next'));
    await waitFor(() => expect(screen.getByTestId('viewer-stub')).toHaveAttribute('data-doc', 'r3'));
    fireEvent.click(screen.getByTestId('invoice-inbox-review-prev'));
    await waitFor(() => expect(screen.getByTestId('viewer-stub')).toHaveAttribute('data-doc', 'r2'));
  });

  it('next at the end of the loaded rows loads the next page and moves on', async () => {
    mockApi.fetchNextPage.mockResolvedValueOnce(page([{ id: 'a1', status: 'READY', fileName: 'a.pdf' }], true));
    mockApi.fetchNextPage.mockResolvedValueOnce(page([{ id: 'a2', status: 'READY', fileName: 'b.pdf' }], false));
    render(<InvoiceInboxPage apiBaseUrl="/sws/neo/invoice-inbox" />);
    await screen.findByTestId('row-a1');
    fireEvent.click(screen.getByTestId('row-a1'));
    await screen.findByTestId('invoice-inbox-review-form');
    fireEvent.click(screen.getByTestId('invoice-inbox-review-next'));
    await waitFor(() => expect(screen.getByTestId('viewer-stub')).toHaveAttribute('data-doc', 'a2'));
    expect(mockApi.fetchNextPage).toHaveBeenCalledTimes(2);
  });

  it('closing re-reads the opened rows and the counters', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r2'));
    await screen.findByTestId('invoice-inbox-review-form');
    fireEvent.click(screen.getByTestId('invoice-inbox-review-next'));
    await waitFor(() => expect(screen.getByTestId('viewer-stub')).toHaveAttribute('data-doc', 'r3'));
    mockApi.fetchCounts.mockClear();
    mockApi.fetchRowsById.mockResolvedValue([{ id: 'r3', status: 'READY', fileName: 'x.pdf', orderReference: 'F-FRESH' }]);
    fireEvent.click(screen.getByTestId('invoice-inbox-review-close'));
    await waitFor(() => expect(drawer()).toBeNull());
    await waitFor(() => expect(mockApi.fetchRowsById).toHaveBeenCalled());
    expect([...mockApi.fetchRowsById.mock.calls.at(-1)[1]].sort()).toEqual(['r2', 'r3']);
    await waitFor(() => expect(mockApi.fetchCounts).toHaveBeenCalled());
    await waitFor(() => expect(within(screen.getByTestId('row-r3')).getByText('F-FRESH')).toBeInTheDocument());
  });

  it('discard from the footer reuses the dialog: one POST, the panel closes, list and counters refresh', async () => {
    mockApi.discardInboxDocument.mockResolvedValue({ status: 'discarded' });
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r2'));
    await screen.findByTestId('invoice-inbox-review-form');
    fireEvent.click(screen.getByTestId('invoice-inbox-review-discard'));
    // The footer first waits for the pending saves (`flush`), then opens the dialog.
    expect(await screen.findByTestId('invoice-inbox-discard-dialog-title')).toHaveTextContent('invoiceInboxDiscardTitleOne');
    mockApi.fetchNextPage.mockClear();
    mockApi.fetchCounts.mockClear();
    fireEvent.click(screen.getByTestId('invoice-inbox-discard-confirm'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('invoiceInboxDiscardedOne:{}', { duration: 6000, closeButton: true }));
    expect(mockApi.discardInboxDocument).toHaveBeenCalledTimes(1);
    expect(mockApi.discardInboxDocument.mock.calls[0][1]).toBe('r2');
    await waitFor(() => expect(drawer()).toBeNull());
    await waitFor(() => expect(mockApi.fetchNextPage).toHaveBeenCalled());
    await waitFor(() => expect(mockApi.fetchCounts).toHaveBeenCalled());
  });

  it('a failing discard keeps the panel open', async () => {
    mockApi.discardInboxDocument.mockResolvedValue({ status: 'failed', code: 'not_discardable', httpStatus: 409 });
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r2'));
    await screen.findByTestId('invoice-inbox-review-form');
    fireEvent.click(screen.getByTestId('invoice-inbox-review-discard'));
    fireEvent.click(await screen.findByTestId('invoice-inbox-discard-confirm'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(mockApi.discardInboxDocument).toHaveBeenCalledTimes(1);
    expect(drawer()).not.toBeNull();
    expect(screen.getByTestId('invoice-inbox-review-form')).toBeInTheDocument();
  });

  it('opening, navigating and closing fire no write request', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r2'));
    await screen.findByTestId('invoice-inbox-review-form');
    fireEvent.click(screen.getByTestId('invoice-inbox-review-next'));
    fireEvent.click(screen.getByTestId('invoice-inbox-review-close'));
    await waitFor(() => expect(drawer()).toBeNull());
    expect(mockApi.discardInboxDocument).not.toHaveBeenCalled();
    expect(mockApi.uploadInboxFile).not.toHaveBeenCalled();
  });
});

function deferredPromise() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}
const confirmedAnswer = (id, documentNo, extra = {}) => ({
  status: 'confirmed', result: { id, status: 'CONFIRMED', invoice: { id: `inv-${id}`, documentNo }, createdProducts: 0, ...extra },
});

describe('InvoiceInboxPage — batch confirm', () => {
  const selectTwo = () => {
    fireEvent.click(screen.getByTestId('check-r2'));
    fireEvent.click(screen.getByTestId('check-r3'));
  };
  const openDialog = () => fireEvent.click(screen.getByTestId('invoice-inbox-bulk-confirm'));
  const runConfirm = async () => {
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-confirm-confirm')).toBeEnabled());
    fireEvent.click(screen.getByTestId('invoice-inbox-confirm-confirm'));
  };

  it('the batch Confirm is disabled, with its tooltip, when no selected row is confirmable (an unreadable error)', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('check-r4'));
    const button = screen.getByTestId('invoice-inbox-bulk-confirm');
    expect(button).toBeDisabled();
    expect(button.parentElement).toHaveAttribute('title', 'invoiceInboxConfirmNoneConfirmable');
    fireEvent.click(screen.getByTestId('check-r2'));
    expect(screen.getByTestId('invoice-inbox-bulk-confirm')).toBeEnabled();
  });

  it('Confirm opens the dialog for the confirmable rows of the selection; Cancel sends nothing', async () => {
    await renderPage();
    selectTwo();
    openDialog();
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-confirm-dialog-title')).toHaveTextContent('invoiceInboxConfirmBatchTitleMany:{"count":2}'));
    fireEvent.click(screen.getByTestId('invoice-inbox-confirm-cancel'));
    await waitFor(() => expect(screen.queryByTestId('invoice-inbox-confirm-dialog')).toBeNull());
    expect(mockApi.confirmInboxDocument).not.toHaveBeenCalled();
    expect(screen.getByTestId('invoice-inbox-selection-count')).toBeInTheDocument();
  });

  it('waits for selected live reviews, counts equivalent proposals once, and skips a now-invalid row', async () => {
    const pending = deferredPromise();
    const proposal = { name: '30 days', days: 30, scopeKey: 'ORG1' };
    const withProposal = (id) => {
      const review = reviewOf(id);
      review.document.header.proposedPaymentTerms = proposal;
      return review;
    };
    await renderPage();
    selectTwo();
    fireEvent.click(screen.getByTestId('check-r7'));
    fireEvent.click(screen.getByTestId('check-r4'));
    mockApi.fetchReview.mockClear();
    mockApi.fetchReview.mockImplementation(async (_f, id) => {
      if (id === 'r2') return pending.promise;
      const review = withProposal(id);
      if (id === 'r7') review.document.validation.missing = ['paymentTerms'];
      return { status: 'ok', review };
    });
    openDialog();
    expect(screen.getByTestId('invoice-inbox-confirm-confirm')).toBeDisabled();
    expect(mockApi.fetchReview.mock.calls.map(([, id]) => id)).toEqual(['r2', 'r3', 'r7']);
    expect(mockApi.confirmInboxDocument).not.toHaveBeenCalled();
    await act(async () => { pending.resolve({ status: 'ok', review: withProposal('r2') }); });
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-confirm-confirm')).toBeEnabled());
    // The popup no longer lists payment terms: only the skipped banner remains.
    expect(screen.queryByTestId('invoice-inbox-confirm-new-payment-terms')).toBeNull();
    expect(screen.getByTestId('invoice-inbox-confirm-skipped')).toHaveTextContent('invoiceInboxConfirmSkippedMany:{"count":2}');
  });

  it('the batch popup shows no payment-term notes, neither created nor reactivated ones (D24)', async () => {
    await renderPage();
    selectTwo();
    mockApi.fetchReview.mockClear();
    mockApi.fetchReview.mockImplementation(async (_f, id) => {
      const review = reviewOf(id);
      review.document.header.proposedPaymentTerms = id === 'r2'
        ? { name: '45 Días', days: 45, scopeKey: 'ORG1', reactivate: true }
        : { name: '25 Días', days: 25, scopeKey: 'ORG1' };
      return { status: 'ok', review };
    });
    openDialog();
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-confirm-confirm')).toBeEnabled());
    expect(screen.getByTestId('invoice-inbox-confirm-dialog-title')).toHaveTextContent('invoiceInboxConfirmBatchTitleMany:{"count":2}');
    expect(screen.queryByTestId('invoice-inbox-confirm-new-payment-terms')).toBeNull();
    expect(screen.queryByTestId('invoice-inbox-confirm-reactivated-payment-terms')).toBeNull();
  });

  it('a row whose live review fails (404 or network error) is skipped, the rest still confirm', async () => {
    mockApi.confirmInboxDocument.mockResolvedValue(confirmedAnswer('r3', 'FC1'));
    await renderPage();
    selectTwo();
    fireEvent.click(screen.getByTestId('check-r7'));
    mockApi.fetchReview.mockImplementation(async (_f, id) => {
      if (id === 'r2') return { status: 'failed', code: 'not_found', httpStatus: 404 };
      if (id === 'r7') throw Object.assign(new Error('offline'), { name: 'NetworkError', code: 'NETWORK' });
      return { status: 'ok', review: reviewOf(id) };
    });
    openDialog();
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-confirm-dialog-title')).toHaveTextContent('invoiceInboxConfirmSingleTitle'));
    expect(screen.getByTestId('invoice-inbox-confirm-skipped')).toHaveTextContent('invoiceInboxConfirmSkippedMany:{"count":2}');
    await runConfirm();
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(mockApi.confirmInboxDocument.mock.calls.map((c) => c[1])).toEqual(['r3']);
  });

  it('when every live review fails there is nothing to confirm and the dialog is not a retry loop', async () => {
    await renderPage();
    selectTwo();
    mockApi.fetchReview.mockImplementation(async () => ({ status: 'failed', code: null, httpStatus: 404 }));
    openDialog();
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-confirm-skipped')).toHaveTextContent('invoiceInboxConfirmSkippedMany:{"count":2}'));
    expect(screen.getByTestId('invoice-inbox-confirm-confirm')).toBeDisabled();
    expect(screen.getByTestId('invoice-inbox-confirm-confirm')).not.toHaveTextContent('retry');
    expect(mockApi.confirmInboxDocument).not.toHaveBeenCalled();
  });

  it('sends one request per row IN ORDER and one at a time, then toasts with the numbering, closes, clears and refreshes', async () => {
    const first = deferredPromise();
    mockApi.confirmInboxDocument
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValueOnce(confirmedAnswer('r3', 'FC1000144'));
    await renderPage();
    selectTwo();
    openDialog();
    mockApi.fetchNextPage.mockClear();
    mockApi.fetchCounts.mockClear();
    await runConfirm();
    await waitFor(() => expect(mockApi.confirmInboxDocument).toHaveBeenCalledTimes(1));
    // The dialog is locked and shows the progress while the first request is pending.
    expect(screen.getByTestId('invoice-inbox-confirm-dialog-body')).toHaveTextContent('invoiceInboxConfirmInProgress:{"done":0,"total":2}');
    expect(screen.getByTestId('invoice-inbox-confirm-confirm')).toBeDisabled();
    expect(mockApi.confirmInboxDocument).toHaveBeenCalledTimes(1);
    await act(async () => { first.resolve(confirmedAnswer('r2', 'FC1000143')); });
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(mockApi.confirmInboxDocument.mock.calls.map((c) => c[1])).toEqual(['r2', 'r3']);
    expect(toast.success.mock.calls[0][0]).toContain('invoiceInboxConfirmedToastMany:{"count":2}');
    expect(toast.success.mock.calls[0][0]).toContain('invoiceInboxConfirmRange:{"from":"FC1000143","to":"FC1000144"}');
    await waitFor(() => expect(screen.queryByTestId('invoice-inbox-confirm-dialog')).toBeNull());
    expect(screen.queryByTestId('invoice-inbox-selection-bar')).toBeNull();
    await waitFor(() => expect(mockApi.fetchNextPage).toHaveBeenCalled());
    await waitFor(() => expect(mockApi.fetchCounts).toHaveBeenCalled());
  });

  it('bulk confirm puts the matching tail in the toast and opens no result dialog', async () => {
    const m = (links, unlinkedQty) => [{ lineNo: 10, product: { name: 'W' }, invoicedQty: 1, links, unlinkedQty }];
    const link = [{ kind: 'receipt', documentNo: 'R1', lineNo: 1, qty: 1 }];
    mockApi.confirmInboxDocument
      .mockResolvedValueOnce(confirmedAnswer('r2', 'FC1000143', { matching: m(link, 0) }))
      .mockResolvedValueOnce(confirmedAnswer('r3', 'FC1000144', { matching: m([], 1) }));
    await renderPage();
    selectTwo();
    openDialog();
    await runConfirm();
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    const text = toast.success.mock.calls[0][0];
    expect(text).toContain('invoiceInboxConfirmMatchedOne:{"count":1}');
    expect(text).toContain('invoiceInboxConfirmUnmatchedOne:{"count":1}');
    expect(screen.queryByTestId('invoice-inbox-matching-dialog')).toBeNull();
  });

  it('a double click on the dialog Confirm sends the requests once', async () => {
    mockApi.confirmInboxDocument.mockResolvedValue(confirmedAnswer('r2', 'FC1'));
    await renderPage();
    fireEvent.click(screen.getByTestId('check-r2'));
    openDialog();
    await runConfirm();
    fireEvent.click(screen.getByTestId('invoice-inbox-confirm-confirm'));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(mockApi.confirmInboxDocument).toHaveBeenCalledTimes(1);
  });

  it('skipped rows are counted in the dialog and never sent', async () => {
    mockApi.confirmInboxDocument.mockResolvedValue(confirmedAnswer('r2', 'FC1'));
    await renderPage();
    fireEvent.click(screen.getByTestId('check-r2'));
    fireEvent.click(screen.getByTestId('check-r4'));
    openDialog();
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-confirm-dialog-title')).toHaveTextContent('invoiceInboxConfirmSingleTitle'));
    expect(screen.getByTestId('invoice-inbox-confirm-skipped')).toHaveTextContent('invoiceInboxConfirmSkippedOne');
    await runConfirm();
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(mockApi.confirmInboxDocument.mock.calls.map((c) => c[1])).toEqual(['r2']);
  });

  it('a partial run (one refused, one ok) shows a warning with the reason', async () => {
    mockApi.confirmInboxDocument
      .mockResolvedValueOnce(confirmedAnswer('r2', 'FC1'))
      .mockResolvedValueOnce({ status: 'failed', code: 'duplicate_invoice', httpStatus: 409 });
    await renderPage();
    selectTwo();
    openDialog();
    await runConfirm();
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    expect(toast.warning.mock.calls[0][0]).toContain('invoiceInboxConfirmPartialOne:{"failed":1,"reason":"invoiceInboxConfirmReasonDuplicate"}');
  });

  it('a failed confirm whose answer carries a detail shows that detail in the warning, with the problem duration', async () => {
    mockApi.confirmInboxDocument
      .mockResolvedValueOnce(confirmedAnswer('r2', 'FC1'))
      .mockResolvedValueOnce({ status: 'failed', code: 'confirm_failed', httpStatus: 422, detailInfo: { code: 'refused', params: { message: 'Period closed' } } });
    await renderPage();
    selectTwo();
    openDialog();
    await runConfirm();
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    const [text, options] = toast.warning.mock.calls[0];
    expect(text).toContain('invoiceInboxConfirmPartialOne');
    expect(text).toContain('invoiceInboxConfirmDetailRefused');
    expect(text).toContain('Period closed');
    expect(text).not.toContain('invoiceInboxConfirmReasonFailed');
    expect(options).toEqual({ duration: 10000, closeButton: true });
  });

  it('an all-failed confirm is an error toast with the problem duration and a close button', async () => {
    mockApi.confirmInboxDocument.mockResolvedValue({ status: 'failed', code: 'duplicate_invoice', httpStatus: 409 });
    await renderPage();
    selectTwo();
    openDialog();
    await runConfirm();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.error.mock.calls[0][1]).toEqual({ duration: 10000, closeButton: true });
  });

  it('a stopping code (feature flag off) stops the run and reports the unsent documents', async () => {
    mockApi.confirmInboxDocument.mockResolvedValueOnce({ status: 'failed', code: 'feature_disabled', httpStatus: 403 });
    await renderPage();
    selectTwo();
    openDialog();
    await runConfirm();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(mockApi.confirmInboxDocument).toHaveBeenCalledTimes(1);
    expect(toast.error.mock.calls[0][0]).toContain('invoiceInboxConfirmNotSent:{"count":1}');
  });

  it('a network error stops the run with the translated text', async () => {
    mockApi.confirmInboxDocument.mockRejectedValueOnce(Object.assign(new Error('Sin conexión'), { name: 'NetworkError', code: 'NETWORK' }));
    await renderPage();
    selectTwo();
    openDialog();
    await runConfirm();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.error.mock.calls[0][0]).toContain('Sin conexión');
  });

  it('a CONFIRM_FAILED row is confirmable again from the batch bar', async () => {
    mockApi.fetchNextPage.mockResolvedValue(page([{ id: 'f1', status: 'ERROR', errorCode: 'CONFIRM_FAILED', fileName: 'f.pdf' }]));
    mockApi.confirmInboxDocument.mockResolvedValue(confirmedAnswer('f1', 'FC9'));
    render(<InvoiceInboxPage apiBaseUrl="/sws/neo/invoice-inbox" />);
    await screen.findByTestId('row-f1');
    fireEvent.click(screen.getByTestId('check-f1'));
    openDialog();
    await runConfirm();
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(mockApi.confirmInboxDocument.mock.calls[0][1]).toBe('f1');
  });
});

describe('InvoiceInboxPage — confirm from the review panel', () => {
  const drawer = () => screen.queryByTestId('invoice-inbox-review-drawer');
  const open = async (id) => {
    fireEvent.click(screen.getByTestId(`row-${id}`));
    await screen.findByTestId('invoice-inbox-review-form');
  };

  it('confirms, shows the success toast, closes the panel (no jump to the next pending) and reloads list and counters', async () => {
    mockApi.confirmInboxDocument.mockResolvedValue(confirmedAnswer('r2', 'FC1'));
    await renderPage();
    await open('r2');
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-review-confirm')).toBeEnabled());
    mockApi.fetchNextPage.mockClear();
    mockApi.fetchCounts.mockClear();
    fireEvent.click(screen.getByTestId('invoice-inbox-review-confirm'));
    fireEvent.click(await screen.findByTestId('invoice-inbox-confirm-confirm'));
    await waitFor(() => expect(drawer()).toBeNull());
    expect(mockApi.confirmInboxDocument).toHaveBeenCalledTimes(1);
    expect(mockApi.confirmInboxDocument.mock.calls[0][1]).toBe('r2');
    expect(mockApi.confirmInboxDocument.mock.calls[0][2]).toBeNull();
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success.mock.calls[0][0]).toBe('invoiceInboxReviewConfirmedToast');
    // Only one document was ever read: the panel never advanced to r3.
    expect(mockApi.fetchReview.mock.calls.map((c) => c[1])).toEqual(['r2']);
    await waitFor(() => expect(mockApi.fetchNextPage).toHaveBeenCalled());
    await waitFor(() => expect(mockApi.fetchCounts).toHaveBeenCalled());
  });

  it('confirming the last pending document behaves the same: toast, panel closed, list reloaded', async () => {
    mockApi.confirmInboxDocument.mockResolvedValue(confirmedAnswer('r7', 'FC7'));
    await renderPage();
    await open('r7');
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-review-confirm')).toBeEnabled());
    mockApi.fetchNextPage.mockClear();
    fireEvent.click(screen.getByTestId('invoice-inbox-review-confirm'));
    fireEvent.click(await screen.findByTestId('invoice-inbox-confirm-confirm'));
    await waitFor(() => expect(drawer()).toBeNull());
    expect(toast.success.mock.calls[0][0]).toBe('invoiceInboxReviewConfirmedToast');
    await waitFor(() => expect(mockApi.fetchNextPage).toHaveBeenCalled());
  });

  it('with more pages beyond the loaded rows the confirm still just closes: no next page is loaded to advance', async () => {
    mockApi.fetchNextPage
      .mockResolvedValueOnce(page([{ id: 'a1', status: 'READY', fileName: 'a.pdf' }], true))
      .mockResolvedValue(page([{ id: 'a1', status: 'READY', fileName: 'a.pdf' }], true));
    mockApi.confirmInboxDocument.mockResolvedValue(confirmedAnswer('a1', 'FC1'));
    render(<InvoiceInboxPage apiBaseUrl="/sws/neo/invoice-inbox" />);
    await screen.findByTestId('row-a1');
    fireEvent.click(screen.getByTestId('row-a1'));
    await screen.findByTestId('invoice-inbox-review-form');
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-review-confirm')).toBeEnabled());
    fireEvent.click(screen.getByTestId('invoice-inbox-review-confirm'));
    fireEvent.click(await screen.findByTestId('invoice-inbox-confirm-confirm'));
    await waitFor(() => expect(drawer()).toBeNull());
    expect(mockApi.fetchReview.mock.calls.map((c) => c[1])).toEqual(['a1']);
  });

  describe('matching result (ETP-6520 auto-matching)', () => {
    const MATCHING = [
      { lineNo: 10, product: { id: 'p1', name: 'Widget' }, invoicedQty: 5, links: [{ kind: 'receipt', documentNo: 'R1', lineNo: 20, qty: 2 }, { kind: 'order', documentNo: 'O1', lineNo: 30, qty: 1 }], unlinkedQty: 2 },
      { lineNo: 20, product: { id: 'p2', name: 'Gadget' }, invoicedQty: 1, links: [], unlinkedQty: 1 },
    ];
    const confirmPanel = async (id) => {
      await renderPage();
      await open(id);
      await waitFor(() => expect(screen.getByTestId('invoice-inbox-review-confirm')).toBeEnabled());
      fireEvent.click(screen.getByTestId('invoice-inbox-review-confirm'));
      fireEvent.click(await screen.findByTestId('invoice-inbox-confirm-confirm'));
    };

    it('opens the result dialog with the per-line matching after the panel closes; the toast stays the plain confirmed message', async () => {
      mockApi.confirmInboxDocument.mockResolvedValue(confirmedAnswer('r2', 'FC1', { matching: MATCHING }));
      await confirmPanel('r2');
      expect(await screen.findByTestId('invoice-inbox-matching-dialog')).toBeInTheDocument();
      expect(screen.getByTestId('invoice-inbox-matching-title')).toHaveTextContent('invoiceInboxMatchTitleWithNo:{"documentNo":"FC1"}');
      expect(screen.getByTestId('invoice-inbox-match-line-10')).toHaveAttribute('data-state', 'partial');
      expect(screen.getByTestId('invoice-inbox-match-line-20')).toHaveAttribute('data-state', 'unlinked');
      // receipt + order on the same line: two link rows
      expect(screen.getByTestId('invoice-inbox-match-link-10-0')).toBeInTheDocument();
      expect(screen.getByTestId('invoice-inbox-match-link-10-1')).toBeInTheDocument();
      // ETP-6361: the toast is the plain message (the dialog carries the matching detail) and the panel is closed.
      expect(toast.success).toHaveBeenCalledTimes(1);
      expect(toast.success.mock.calls[0][0]).toBe('invoiceInboxReviewConfirmedToast');
      expect(drawer()).toBeNull();
      // the created invoice id reaches the dialog: the footer offers the invoice
      expect(screen.getByTestId('invoice-inbox-matching-view-invoice')).toHaveTextContent('invoiceInboxMatchViewInvoiceWithNo:{"documentNo":"FC1"}');
      fireEvent.click(screen.getByTestId('invoice-inbox-matching-close'));
      await waitFor(() => expect(screen.queryByTestId('invoice-inbox-matching-dialog')).toBeNull());
    });

    it('a panel confirm sends no timing, shows the toast first and only then opens the dialog', async () => {
      const dialogOpenAtToast = [];
      toast.success.mockImplementation(() => { dialogOpenAtToast.push(screen.queryByTestId('invoice-inbox-matching-dialog') !== null); });
      mockApi.confirmInboxDocument.mockResolvedValue(confirmedAnswer('r2', 'FC1', { matching: MATCHING }));
      await confirmPanel('r2');
      expect(await screen.findByTestId('invoice-inbox-matching-dialog')).toBeInTheDocument();
      expect(mockApi.confirmInboxDocument).toHaveBeenCalledTimes(1);
      expect(mockApi.confirmInboxDocument.mock.calls[0][3]?.shareMs ?? 0).toBe(0);
      expect(dialogOpenAtToast).toEqual([false]);
    });

    it('also opens for an alreadyConfirmed replay', async () => {
      mockApi.confirmInboxDocument.mockResolvedValue(confirmedAnswer('r2', 'FC1', { alreadyConfirmed: true, matching: MATCHING }));
      await confirmPanel('r2');
      expect(await screen.findByTestId('invoice-inbox-matching-dialog')).toBeInTheDocument();
    });

    const UNLINKED_ONLY = [
      { lineNo: 10, product: { id: 'p1', name: 'Widget' }, invoicedQty: 5, links: [], unlinkedQty: 5 },
      { lineNo: 20, product: { id: 'p2', name: 'Gadget' }, invoicedQty: 1, links: [], unlinkedQty: 1 },
    ];

    it('with no link on any line there is no dialog and the toast is the plain confirmed message', async () => {
      mockApi.confirmInboxDocument.mockResolvedValue(confirmedAnswer('r2', 'FC1', { matching: UNLINKED_ONLY }));
      await confirmPanel('r2');
      await waitFor(() => expect(toast.success).toHaveBeenCalled());
      expect(toast.success.mock.calls[0][0]).toBe('invoiceInboxReviewConfirmedToast');
      expect(screen.queryByTestId('invoice-inbox-matching-dialog')).toBeNull();
    });

    it('an alreadyConfirmed replay with no link opens no dialog either', async () => {
      mockApi.confirmInboxDocument.mockResolvedValue(confirmedAnswer('r2', 'FC1', { alreadyConfirmed: true, matching: UNLINKED_ONLY }));
      await confirmPanel('r2');
      await waitFor(() => expect(toast.success).toHaveBeenCalled());
      expect(screen.queryByTestId('invoice-inbox-matching-dialog')).toBeNull();
    });

    it('a single link on one line is enough to open the dialog, which then lists every line', async () => {
      const mixed = [UNLINKED_ONLY[0], { ...UNLINKED_ONLY[1], links: [{ kind: 'order', documentNo: 'O1', lineNo: 1, qty: 1 }], unlinkedQty: 0 }];
      mockApi.confirmInboxDocument.mockResolvedValue(confirmedAnswer('r2', 'FC1', { matching: mixed }));
      await confirmPanel('r2');
      expect(await screen.findByTestId('invoice-inbox-matching-dialog')).toBeInTheDocument();
      expect(screen.getByTestId('invoice-inbox-match-line-10')).toHaveAttribute('data-state', 'unlinked');
      expect(screen.getByTestId('invoice-inbox-match-line-20')).toHaveAttribute('data-state', 'linked');
    });

    it.each([['absent', undefined], ['empty', []], ['malformed', 'nope']])('does not open the dialog nor change the toast when matching is %s', async (_n, matching) => {
      mockApi.confirmInboxDocument.mockResolvedValue(confirmedAnswer('r2', 'FC1', matching === undefined ? {} : { matching }));
      await confirmPanel('r2');
      await waitFor(() => expect(toast.success).toHaveBeenCalled());
      expect(toast.success).toHaveBeenCalledWith('invoiceInboxReviewConfirmedToast', { duration: 6000, closeButton: true });
      expect(screen.queryByTestId('invoice-inbox-matching-dialog')).toBeNull();
    });
  });

  it('the single popup shows the vendor and total summary of the open document', async () => {
    await renderPage();
    await open('r2');
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-review-confirm')).toBeEnabled());
    fireEvent.click(screen.getByTestId('invoice-inbox-review-confirm'));
    expect(await screen.findByTestId('invoice-inbox-confirm-single-summary')).toBeInTheDocument();
    expect(screen.getByTestId('invoice-inbox-confirm-dialog-title')).toHaveTextContent('invoiceInboxConfirmSingleTitle');
    expect(screen.getByTestId('invoice-inbox-confirm-single-vendor-value')).toHaveTextContent('ACME SL');
  });

  it('while the confirm is in flight, Previous/Next and close do nothing and the button is locked', async () => {
    const gate = deferredPromise();
    mockApi.confirmInboxDocument.mockImplementation(() => gate.promise);
    await renderPage();
    await open('r3');
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-review-confirm')).toBeEnabled());
    fireEvent.click(screen.getByTestId('invoice-inbox-review-confirm'));
    fireEvent.click(await screen.findByTestId('invoice-inbox-confirm-confirm'));
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-review-confirm')).toBeDisabled());
    expect(screen.getByTestId('invoice-inbox-review-next')).toBeDisabled();
    expect(screen.getByTestId('invoice-inbox-review-prev')).toBeDisabled();
    fireEvent.click(screen.getByTestId('invoice-inbox-review-close'));
    expect(drawer()).not.toBeNull();
    fireEvent.click(screen.getByTestId('invoice-inbox-confirm-confirm'));
    expect(mockApi.confirmInboxDocument).toHaveBeenCalledTimes(1);
    await act(async () => { gate.resolve(confirmedAnswer('r3', 'FC3')); });
  });

  it('a refused confirm (duplicate) keeps the panel on the document with the full refusal banner and no toast', async () => {
    mockApi.confirmInboxDocument.mockResolvedValue({ status: 'failed', code: 'duplicate_invoice', httpStatus: 409 });
    await renderPage();
    await open('r2');
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-review-confirm')).toBeEnabled());
    fireEvent.click(screen.getByTestId('invoice-inbox-review-confirm'));
    fireEvent.click(await screen.findByTestId('invoice-inbox-confirm-confirm'));
    expect(await screen.findByTestId('invoice-inbox-review-refusal')).toHaveTextContent('invoiceInboxConfirmErrorDuplicate');
    expect(screen.getByTestId('viewer-stub')).toHaveAttribute('data-doc', 'r2');
    expect(toast.success).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('invoice-inbox-review-refusal-dismiss'));
    expect(screen.queryByTestId('invoice-inbox-review-refusal')).toBeNull();
  });
});

// ── ETP-6361: view bar, server sort, reprocess ──────────────────────────────────────────────

const lastRead = () => mockApi.fetchNextPage.mock.calls.at(-1);
const optionsOf = (call) => call[5];
const pageOf = (rows, totalRows, more = false) => ({ ...page(rows, more), totalRows });

const pickEmailOrigin = async () => {
  fireEvent.keyDown(screen.getByTestId('invoice-inbox-filter-origin'), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: 'invoiceInboxSourceEmail' }));
};

describe('InvoiceInboxPage — view bar (ETP-6361)', () => {
  it('the first read is the default view and the default sort', async () => {
    await renderPage();
    const { view, sort } = optionsOf(mockApi.fetchNextPage.mock.calls[0]);
    expect(view).toMatchObject({ vendorId: '', origin: '', from: '', to: '' });
    expect(sort).toEqual({ key: 'created', dir: 'desc' });
  });

  it('has no free-text search box (the top-bar search covers it): vendor, upload date and origin remain, and "Actualizar" closes the row', async () => {
    await renderPage();
    const bar = screen.getByTestId('invoice-inbox-view-bar');
    expect(screen.queryByTestId('invoice-inbox-filter-search')).toBeNull();
    expect(screen.queryByTestId('invoice-inbox-filter-search-wrap')).toBeNull();
    expect(screen.queryByTestId('invoice-inbox-filter-search-clear')).toBeNull();
    expect(within(bar).queryByRole('textbox')).toBeNull();
    expect(within(bar).getByTestId('invoice-inbox-filter-date')).toBeInTheDocument();
    expect(within(bar).getByTestId('invoice-inbox-filter-origin')).toBeInTheDocument();
    expect(within(bar).getByTestId('invoice-inbox-refresh')).toBeInTheDocument();
    expect(optionsOf(mockApi.fetchNextPage.mock.calls[0]).view).not.toHaveProperty('q');
  });

  it('the closed date filter reads "all upload dates" while no range is picked (like "all vendors" / "all origins")', async () => {
    await renderPage();
    expect(screen.getByTestId('invoice-inbox-filter-date')).toHaveTextContent('invoiceInboxFilterUploadDateAll');
  });

  it('shows no "N resultados · Limpiar" while the view is untouched', async () => {
    mockApi.fetchNextPage.mockResolvedValue(pageOf(ROWS, 7));
    await renderPage();
    expect(screen.queryByTestId('invoice-inbox-filter-summary')).toBeNull();
  });

  it('a filter shows "N resultados" and "Limpiar" (singular)', async () => {
    mockApi.fetchNextPage.mockResolvedValue(pageOf(ROWS, 7));
    await renderPage();
    mockApi.fetchNextPage.mockClear();
    mockApi.fetchNextPage.mockResolvedValue(pageOf([ROWS[1]], 1));
    await pickEmailOrigin();
    await waitFor(() => expect(optionsOf(lastRead()).view.origin).toBe('EMAIL'));
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-filter-count')).toHaveTextContent('invoiceInboxFilterResultsOne:{"count":1}'));
    expect(screen.getByTestId('invoice-inbox-filter-clear')).toHaveTextContent('invoiceInboxFilterClear');
  });

  it('the count is plural for several results', async () => {
    await renderPage();
    mockApi.fetchNextPage.mockResolvedValue(pageOf(ROWS, 7));
    await pickEmailOrigin();
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-filter-count')).toHaveTextContent('invoiceInboxFilterResultsMany:{"count":7}'));
  });

  it('Limpiar resets the view: the summary goes and the list reloads without the filter', async () => {
    await renderPage();
    await pickEmailOrigin();
    await waitFor(() => expect(optionsOf(lastRead()).view.origin).toBe('EMAIL'));
    mockApi.fetchNextPage.mockClear();
    fireEvent.click(await screen.findByTestId('invoice-inbox-filter-clear'));
    await waitFor(() => expect(optionsOf(lastRead()).view.origin).toBe(''));
    expect(screen.queryByTestId('invoice-inbox-filter-summary')).toBeNull();
  });

  it('the origin filter goes to the server', async () => {
    await renderPage();
    mockApi.fetchNextPage.mockClear();
    await pickEmailOrigin();
    await waitFor(() => expect(optionsOf(lastRead()).view.origin).toBe('EMAIL'));
    expect(await screen.findByTestId('invoice-inbox-filter-summary')).toBeInTheDocument();
  });

  it('an active view that matches nothing shows the filtered empty state, and "Limpiar filtros" resets the view', async () => {
    await renderPage();
    mockApi.fetchNextPage.mockResolvedValue(pageOf([], 0));
    await pickEmailOrigin();
    const empty = await screen.findByTestId('invoice-inbox-empty-filtered');
    expect(empty).toHaveTextContent('invoiceInboxFilterEmptyTitle');
    expect(empty).toHaveTextContent('invoiceInboxFilterEmptyHint');
    mockApi.fetchNextPage.mockClear();
    mockApi.fetchNextPage.mockResolvedValue(pageOf(ROWS, 7));
    fireEvent.click(screen.getByTestId('invoice-inbox-filter-empty-clear'));
    await waitFor(() => expect(optionsOf(lastRead()).view.origin).toBe(''));
    await screen.findByTestId('row-r2');
    expect(screen.queryByTestId('invoice-inbox-empty-filtered')).toBeNull();
  });

  it('a tab change keeps the view', async () => {
    await renderPage();
    await pickEmailOrigin();
    await waitFor(() => expect(optionsOf(lastRead()).view.origin).toBe('EMAIL'));
    mockApi.fetchNextPage.mockClear();
    fireEvent.click(screen.getByTestId('invoice-inbox-filter-error'));
    await waitFor(() => expect(mockApi.fetchNextPage).toHaveBeenCalled());
    expect(optionsOf(lastRead()).view.origin).toBe('EMAIL');
  });

  it('a new view clears the selection', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('check-r2'));
    expect(screen.getByTestId('invoice-inbox-selection-bar')).toBeInTheDocument();
    await pickEmailOrigin();
    await waitFor(() => expect(screen.queryByTestId('invoice-inbox-selection-bar')).toBeNull());
  });
});

describe('InvoiceInboxPage — server sort from the headers (ETP-6361)', () => {
  it('the default order is upload date descending on the request, with no arrow in the header (the design draws none)', async () => {
    await renderPage();
    expect(screen.getByTestId('sort-created')).not.toHaveAttribute('data-sorted');
    expect(optionsOf(lastRead()).sort ?? { key: 'created', dir: 'desc' }).toEqual({ key: 'created', dir: 'desc' });
  });

  it('clicking the active column flips it: ascending, with the matching sort on the request', async () => {
    await renderPage();
    mockApi.fetchNextPage.mockClear();
    fireEvent.click(screen.getByTestId('sort-created'));
    await waitFor(() => expect(optionsOf(lastRead()).sort).toEqual({ key: 'created', dir: 'asc' }));
    await waitFor(() => expect(screen.getByTestId('sort-created')).toHaveAttribute('data-sorted', 'asc'));
  });

  it('another text column starts ascending, a total starts descending', async () => {
    await renderPage();
    mockApi.fetchNextPage.mockClear();
    fireEvent.click(screen.getByTestId('sort-fileName'));
    await waitFor(() => expect(optionsOf(lastRead()).sort).toEqual({ key: 'fileName', dir: 'asc' }));
    fireEvent.click(await screen.findByTestId('sort-grandTotalAmount'));
    await waitFor(() => expect(optionsOf(lastRead()).sort).toEqual({ key: 'grandTotalAmount', dir: 'desc' }));
  });

  it('every table column is sortable by its API key', async () => {
    await renderPage();
    for (const key of ['created', 'fileName', 'businessPartner', 'orderReference', 'invoiceDate', 'grandTotalAmount', 'status']) {
      expect(screen.getByTestId(`sort-${key}`)).toBeInTheDocument();
    }
  });

  it('a sort change clears the selection and keeps the view', async () => {
    await renderPage();
    await pickEmailOrigin();
    await waitFor(() => expect(optionsOf(lastRead()).view.origin).toBe('EMAIL'));
    fireEvent.click(await screen.findByTestId('check-r2'));
    fireEvent.click(screen.getByTestId('sort-status'));
    await waitFor(() => expect(optionsOf(lastRead()).sort).toEqual({ key: 'status', dir: 'asc' }));
    expect(optionsOf(lastRead()).view.origin).toBe('EMAIL');
    await waitFor(() => expect(screen.queryByTestId('invoice-inbox-selection-bar')).toBeNull());
  });
});

describe('InvoiceInboxPage — reprocess (ETP-6361)', () => {
  const dialog = () => screen.queryByTestId('invoice-inbox-reprocess-dialog');
  const queued = (...ids) => ({
    status: 'done', queued: ids.length, skipped: 0, results: ids.map((id) => ({ id, outcome: 'queued', status: 'PROCESSING' })),
  });

  beforeEach(() => {
    mockApi.reprocessInboxDocuments.mockResolvedValue(queued('r2'));
  });

  it('the row action opens the dialog for that ONE row, with the singular wording and the keep-edits note', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('invoice-inbox-row-reprocess-r2'));
    expect(dialog()).toBeInTheDocument();
    expect(screen.getByTestId('invoice-inbox-reprocess-dialog-title')).toHaveTextContent('invoiceInboxReprocessTitleOne');
    expect(screen.getByTestId('invoice-inbox-reprocess-dialog-body')).toHaveTextContent('invoiceInboxReprocessBodyOne');
    expect(screen.getByTestId('invoice-inbox-reprocess-dialog-body')).toHaveTextContent('invoiceInboxReprocessKeepsEdits');
    expect(mockApi.reprocessInboxDocuments).not.toHaveBeenCalled();
  });

  it('row actions: reprocess only where the row can be reprocessed', async () => {
    await renderPage();
    for (const id of ['r2', 'r3', 'r4', 'r7']) expect(screen.getByTestId(`invoice-inbox-row-reprocess-${id}`)).toBeInTheDocument();
    for (const id of ['p1', 'r5', 'r6']) expect(screen.queryByTestId(`invoice-inbox-row-reprocess-${id}`)).toBeNull();
  });

  it('Cancel closes the dialog and sends nothing', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('invoice-inbox-row-reprocess-r2'));
    fireEvent.click(screen.getByTestId('invoice-inbox-reprocess-cancel'));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(mockApi.reprocessInboxDocuments).not.toHaveBeenCalled();
  });

  it('confirming sends ONE request with the row id, toasts the success, closes, and reloads the list and counters', async () => {
    await renderPage();
    mockApi.fetchNextPage.mockClear();
    mockApi.fetchCounts.mockClear();
    fireEvent.click(screen.getByTestId('invoice-inbox-row-reprocess-r2'));
    fireEvent.click(screen.getByTestId('invoice-inbox-reprocess-confirm'));
    await waitFor(() => expect(mockApi.reprocessInboxDocuments).toHaveBeenCalledTimes(1));
    expect(mockApi.reprocessInboxDocuments.mock.calls[0][1]).toEqual(['r2']);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('invoiceInboxReprocessQueuedOne:{}', expect.any(Object)));
    await waitFor(() => expect(dialog()).toBeNull());
    await waitFor(() => expect(mockApi.fetchNextPage).toHaveBeenCalled());
    expect(mockApi.fetchCounts).toHaveBeenCalled();
  });

  it('the batch bar reprocesses the selection with the plural wording and one request', async () => {
    mockApi.reprocessInboxDocuments.mockResolvedValue(queued('r2', 'r4'));
    await renderPage();
    fireEvent.click(screen.getByTestId('check-r2'));
    fireEvent.click(screen.getByTestId('check-r4'));
    const bar = screen.getByTestId('invoice-inbox-bulk-reprocess');
    expect(bar).not.toBeDisabled();
    fireEvent.click(bar);
    expect(screen.getByTestId('invoice-inbox-reprocess-dialog-title')).toHaveTextContent('invoiceInboxReprocessTitleMany:{"count":2}');
    expect(screen.getByTestId('invoice-inbox-reprocess-dialog-body')).toHaveTextContent('invoiceInboxReprocessBodyMany');
    fireEvent.click(screen.getByTestId('invoice-inbox-reprocess-confirm'));
    await waitFor(() => expect(mockApi.reprocessInboxDocuments).toHaveBeenCalledTimes(1));
    expect(mockApi.reprocessInboxDocuments.mock.calls[0][1]).toEqual(['r2', 'r4']);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('invoiceInboxReprocessQueuedMany:{"count":2}', expect.any(Object)));
    await waitFor(() => expect(screen.queryByTestId('invoice-inbox-selection-bar')).toBeNull());
  });

  it('documents the server skipped give a warning with their reasons', async () => {
    mockApi.reprocessInboxDocuments.mockResolvedValue({
      status: 'done', queued: 0, skipped: 1, results: [{ id: 'r2', outcome: 'skipped', status: 'CONFIRMED', reason: 'confirmed' }],
    });
    await renderPage();
    fireEvent.click(screen.getByTestId('invoice-inbox-row-reprocess-r2'));
    fireEvent.click(screen.getByTestId('invoice-inbox-reprocess-confirm'));
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    expect(toast.warning.mock.calls[0][0]).toContain('invoiceInboxReprocessNone');
    expect(toast.warning.mock.calls[0][0]).toContain('invoiceInboxReprocessSkipConfirmed');
  });

  it('a refused request is an error toast, and the selection is kept', async () => {
    mockApi.reprocessInboxDocuments.mockResolvedValue({ status: 'failed', code: 'feature_disabled', httpStatus: 403 });
    await renderPage();
    fireEvent.click(screen.getByTestId('check-r2'));
    fireEvent.click(screen.getByTestId('invoice-inbox-bulk-reprocess'));
    fireEvent.click(screen.getByTestId('invoice-inbox-reprocess-confirm'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.error.mock.calls[0][0]).toContain('invoiceInboxReprocessFailed');
    expect(screen.getByTestId('invoice-inbox-selection-bar')).toBeInTheDocument();
  });

  it('a double click on Reprocesar in the dialog sends one request', async () => {
    let release;
    mockApi.reprocessInboxDocuments.mockReturnValue(new Promise((resolve) => { release = () => resolve(queued('r2')); }));
    await renderPage();
    fireEvent.click(screen.getByTestId('invoice-inbox-row-reprocess-r2'));
    fireEvent.click(screen.getByTestId('invoice-inbox-reprocess-confirm'));
    fireEvent.click(screen.getByTestId('invoice-inbox-reprocess-confirm'));
    await act(async () => { release(); });
    expect(mockApi.reprocessInboxDocuments).toHaveBeenCalledTimes(1);
  });

  it('while the request runs the dialog is busy and cannot be cancelled', async () => {
    let release;
    mockApi.reprocessInboxDocuments.mockReturnValue(new Promise((resolve) => { release = () => resolve(queued('r2')); }));
    await renderPage();
    fireEvent.click(screen.getByTestId('invoice-inbox-row-reprocess-r2'));
    fireEvent.click(screen.getByTestId('invoice-inbox-reprocess-confirm'));
    await waitFor(() => expect(dialog()).toHaveAttribute('aria-busy', 'true'));
    expect(screen.getByTestId('invoice-inbox-reprocess-cancel')).toBeDisabled();
    expect(screen.getByTestId('invoice-inbox-reprocess-confirm')).toBeDisabled();
    expect(screen.getByTestId('invoice-inbox-reprocess-spinner')).toBeInTheDocument();
    await act(async () => { release(); });
    await waitFor(() => expect(dialog()).toBeNull());
  });

  it('the panel header button opens the dialog for the open document; confirming closes the panel (it is back to PROCESSING)', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r3'));
    await screen.findByTestId('invoice-inbox-review-form');
    mockApi.reprocessInboxDocuments.mockResolvedValue(queued('r3'));
    fireEvent.click(screen.getByTestId('invoice-inbox-review-reprocess'));
    await waitFor(() => expect(dialog()).toBeInTheDocument());
    expect(screen.getByTestId('invoice-inbox-reprocess-dialog-title')).toHaveTextContent('invoiceInboxReprocessTitleOne');
    fireEvent.click(screen.getByTestId('invoice-inbox-reprocess-confirm'));
    await waitFor(() => expect(mockApi.reprocessInboxDocuments.mock.calls[0][1]).toEqual(['r3']));
    await waitFor(() => expect(screen.queryByTestId('invoice-inbox-review-form')).toBeNull());
  });

  it('a reprocess that queued another document leaves the open panel alone', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r3'));
    await screen.findByTestId('invoice-inbox-review-form');
    mockApi.reprocessInboxDocuments.mockResolvedValue(queued('other'));
    fireEvent.click(screen.getByTestId('invoice-inbox-review-reprocess'));
    fireEvent.click(await screen.findByTestId('invoice-inbox-reprocess-confirm'));
    await waitFor(() => expect(mockApi.reprocessInboxDocuments).toHaveBeenCalled());
    await waitFor(() => expect(dialog()).toBeNull());
    expect(screen.getByTestId('invoice-inbox-review-form')).toBeInTheDocument();
  });
});

describe('InvoiceInboxPage — file drop is off while a panel or dialog covers the page (ETP-6361)', () => {
  const files = () => [new File(['%PDF'], 'dropped.pdf', { type: 'application/pdf' })];
  const withFiles = (list = []) => ({ dataTransfer: { types: ['Files'], files: list, dropEffect: '' } });

  it('with nothing open, a file drag lights the overlay and a drop uploads the file', async () => {
    mockApi.uploadInboxFile.mockResolvedValue({ status: 'accepted', id: 'N1' });
    await renderPage();
    const zone = screen.getByTestId('invoice-inbox-page');
    fireEvent.dragEnter(zone, withFiles());
    expect(screen.getByTestId('invoice-inbox-drag-overlay')).toBeInTheDocument();
    fireEvent.drop(zone, withFiles(files()));
    await waitFor(() => expect(mockApi.uploadInboxFile).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('invoice-inbox-drag-overlay')).toBeNull();
  });

  it('with the review panel open there is no overlay and a drop uploads nothing', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r3'));
    await screen.findByTestId('invoice-inbox-review-form');
    const zone = screen.getByTestId('invoice-inbox-page');
    fireEvent.dragEnter(zone, withFiles());
    expect(screen.queryByTestId('invoice-inbox-drag-overlay')).toBeNull();
    fireEvent.drop(zone, withFiles(files()));
    expect(mockApi.uploadInboxFile).not.toHaveBeenCalled();
  });

  it('with the reprocess dialog open there is no overlay and a drop uploads nothing', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('invoice-inbox-row-reprocess-r2'));
    const zone = screen.getByTestId('invoice-inbox-page');
    fireEvent.dragEnter(zone, withFiles());
    expect(screen.queryByTestId('invoice-inbox-drag-overlay')).toBeNull();
    fireEvent.drop(zone, withFiles(files()));
    expect(mockApi.uploadInboxFile).not.toHaveBeenCalled();
  });

  it('with the discard dialog open there is no overlay and a drop uploads nothing', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('invoice-inbox-row-discard-r2'));
    const zone = screen.getByTestId('invoice-inbox-page');
    fireEvent.dragEnter(zone, withFiles());
    expect(screen.queryByTestId('invoice-inbox-drag-overlay')).toBeNull();
    fireEvent.drop(zone, withFiles(files()));
    expect(mockApi.uploadInboxFile).not.toHaveBeenCalled();
  });

  it('a file dropped outside the page is cancelled at window level (the browser does not open it)', async () => {
    await renderPage();
    const event = new Event('drop', { bubbles: true, cancelable: true });
    event.dataTransfer = { types: ['Files'], files: files() };
    document.body.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(mockApi.uploadInboxFile).not.toHaveBeenCalled();
  });
});

describe('InvoiceInboxPage — processing time (ETP-6615)', () => {
  let nowMs;
  const reports = () => mockApi.reportReviewTime.mock.calls.flatMap(([, entries]) => entries);
  const confirmBodies = () => mockApi.confirmInboxDocument.mock.calls.map(([, id, updated, timing]) => ({ id, updated, timing }));

  beforeEach(() => {
    nowMs = 5_000;
    vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
    mockApi.reportReviewTime.mockClear();
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('closing the panel reports the time spent on that document as source panel', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r3'));
    await screen.findByTestId('invoice-inbox-review-form');
    nowMs += 25_000;
    fireEvent.click(screen.getByTestId('invoice-inbox-review-close'));
    await waitFor(() => expect(reports()).toContainEqual({ id: 'r3', ms: 25_000, source: 'panel' }));
    expect(screen.queryByTestId('invoice-inbox-review-drawer')).toBeNull();
  });

  it('a click inside the panel is an activity: an idle gap longer than 120 s before it is discarded', async () => {
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r3'));
    await screen.findByTestId('invoice-inbox-review-form');
    nowMs += 10_000;
    fireEvent.pointerDown(screen.getByTestId('invoice-inbox-review-form'));
    nowMs += 600_000;
    fireEvent.pointerDown(screen.getByTestId('invoice-inbox-review-form'));
    nowMs += 5_000;
    fireEvent.click(screen.getByTestId('invoice-inbox-review-close'));
    await waitFor(() => expect(reports().length).toBeGreaterThan(0));
    const total = reports().filter((e) => e.id === 'r3').reduce((n, e) => n + e.ms, 0);
    expect(total).toBe(15_000);
  });

  it('the panel confirm reports the panel time first and sends no timing', async () => {
    mockApi.confirmInboxDocument.mockResolvedValue(confirmedAnswer('r2', 'FC1'));
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r2'));
    await screen.findByTestId('invoice-inbox-review-form');
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-review-confirm')).toBeEnabled());
    nowMs += 20_000;
    // A real click starts with a pointerdown, which decides the gap before it.
    fireEvent.pointerDown(screen.getByTestId('invoice-inbox-review-confirm'));
    fireEvent.click(screen.getByTestId('invoice-inbox-review-confirm'));
    fireEvent.click(await screen.findByTestId('invoice-inbox-confirm-confirm'));
    await waitFor(() => expect(mockApi.confirmInboxDocument).toHaveBeenCalledTimes(1));
    expect(reports()).toContainEqual({ id: 'r2', ms: 20_000, source: 'panel' });
    expect(mockApi.reportReviewTime.mock.invocationCallOrder[0]).toBeLessThan(mockApi.confirmInboxDocument.mock.invocationCallOrder[0]);
    expect(confirmBodies()[0]).toEqual({ id: 'r2', updated: null, timing: undefined });
  });

  it('the batch confirm splits the dialog time equally among the confirmable documents', async () => {
    mockApi.confirmInboxDocument.mockImplementation(async (_f, id) => confirmedAnswer(id, `FC-${id}`));
    await renderPage();
    fireEvent.click(screen.getByTestId('check-r2'));
    fireEvent.click(screen.getByTestId('check-r3'));
    fireEvent.click(screen.getByTestId('invoice-inbox-bulk-confirm'));
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-confirm-confirm')).toBeEnabled());
    nowMs += 9_001;
    fireEvent.click(screen.getByTestId('invoice-inbox-confirm-confirm'));
    await waitFor(() => expect(mockApi.confirmInboxDocument).toHaveBeenCalledTimes(2));
    expect(confirmBodies().map((b) => [b.id, b.timing])).toEqual([['r2', { shareMs: 4501 }], ['r3', { shareMs: 4501 }]]);
  });

  it('the panel confirm waits for a report still in flight (settled, not just flush) and keeps the panel locked meanwhile', async () => {
    let release;
    mockApi.reportReviewTime.mockImplementation(() => new Promise((resolve) => { release = () => resolve({ applied: 1, ignored: 0, unsent: [] }); }));
    mockApi.confirmInboxDocument.mockImplementation(async (_f, id) => confirmedAnswer(id, `FC-${id}`));
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r2'));
    await screen.findByTestId('invoice-inbox-review-form');
    nowMs += 4_000;
    fireEvent.click(screen.getByTestId('invoice-inbox-review-next')); // r2's report is now in flight and held
    await waitFor(() => expect(screen.getByTestId('viewer-stub')).toHaveAttribute('data-doc', 'r3'));
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-review-confirm')).toBeEnabled());
    fireEvent.pointerDown(screen.getByTestId('invoice-inbox-review-confirm'));
    fireEvent.click(screen.getByTestId('invoice-inbox-review-confirm'));
    fireEvent.click(await screen.findByTestId('invoice-inbox-confirm-confirm'));
    await act(async () => { await Promise.resolve(); });
    expect(mockApi.confirmInboxDocument).not.toHaveBeenCalled();
    // Locked while waiting: close and next do nothing, a second click does not repeat anything.
    fireEvent.click(screen.getByTestId('invoice-inbox-review-close'));
    fireEvent.click(screen.getByTestId('invoice-inbox-review-next'));
    expect(screen.getByTestId('viewer-stub')).toHaveAttribute('data-doc', 'r3');
    expect(screen.queryByTestId('invoice-inbox-review-drawer')).not.toBeNull();
    await act(async () => { release(); });
    await waitFor(() => expect(mockApi.confirmInboxDocument).toHaveBeenCalledTimes(1));
    expect(mockApi.confirmInboxDocument.mock.calls[0][1]).toBe('r3');
    mockApi.reportReviewTime.mockImplementation(async () => ({ applied: 0, ignored: 0, unsent: [] }));
  });

  it('the panel confirm still happens when the report never answers: the 2 s cap wins', async () => {
    mockApi.reportReviewTime.mockImplementation(() => new Promise(() => {}));
    mockApi.confirmInboxDocument.mockImplementation(async (_f, id) => confirmedAnswer(id, `FC-${id}`));
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r2'));
    await screen.findByTestId('invoice-inbox-review-form');
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-review-confirm')).toBeEnabled());
    nowMs += 4_000;
    fireEvent.pointerDown(screen.getByTestId('invoice-inbox-review-confirm'));
    fireEvent.click(screen.getByTestId('invoice-inbox-review-confirm'));
    fireEvent.click(await screen.findByTestId('invoice-inbox-confirm-confirm'));
    await act(async () => { await Promise.resolve(); });
    expect(mockApi.confirmInboxDocument).not.toHaveBeenCalled();
    await waitFor(() => expect(mockApi.confirmInboxDocument).toHaveBeenCalledTimes(1), { timeout: 5_000 });
    mockApi.reportReviewTime.mockImplementation(async () => ({ applied: 0, ignored: 0, unsent: [] }));
  });

  it('the batch confirm is "preparing" from the press until the run ends: Cancel, Escape and a second click are ignored', async () => {
    let release;
    mockApi.reportReviewTime.mockImplementation(() => new Promise((resolve) => { release = () => resolve({ applied: 1, ignored: 0, unsent: [] }); }));
    mockApi.confirmInboxDocument.mockImplementation(async (_f, id) => confirmedAnswer(id, `FC-${id}`));
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r3'));
    await screen.findByTestId('invoice-inbox-review-form');
    nowMs += 4_000;
    fireEvent.click(screen.getByTestId('invoice-inbox-review-close')); // closing report held in flight
    await waitFor(() => expect(mockApi.reportReviewTime).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('check-r2'));
    fireEvent.click(screen.getByTestId('invoice-inbox-bulk-confirm'));
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-confirm-confirm')).toBeEnabled());
    fireEvent.click(screen.getByTestId('invoice-inbox-confirm-confirm'));
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-confirm-confirm')).toBeDisabled());
    expect(screen.getByTestId('invoice-inbox-confirm-cancel')).toBeDisabled();
    fireEvent.click(screen.getByTestId('invoice-inbox-confirm-cancel'));
    fireEvent.keyDown(screen.getByTestId('invoice-inbox-confirm-dialog'), { key: 'Escape' });
    fireEvent.click(screen.getByTestId('invoice-inbox-confirm-confirm'));
    expect(screen.queryByTestId('invoice-inbox-confirm-dialog')).not.toBeNull();
    expect(mockApi.confirmInboxDocument).not.toHaveBeenCalled();
    await act(async () => { release(); });
    await waitFor(() => expect(mockApi.confirmInboxDocument).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId('invoice-inbox-confirm-dialog')).toBeNull());
    expect(mockApi.confirmInboxDocument).toHaveBeenCalledTimes(1);
    mockApi.reportReviewTime.mockImplementation(async () => ({ applied: 0, ignored: 0, unsent: [] }));
  });

  describe('batch confirm dialog time follows the idle rule (D5b)', () => {
    const openDialogFor = async (id = 'r2') => {
      await renderPage();
      fireEvent.click(screen.getByTestId(`check-${id}`));
      fireEvent.click(screen.getByTestId('invoice-inbox-bulk-confirm'));
      await waitFor(() => expect(screen.getByTestId('invoice-inbox-confirm-confirm')).toBeEnabled());
    };
    const pressConfirm = async () => {
      fireEvent.click(screen.getByTestId('invoice-inbox-confirm-confirm'));
      await waitFor(() => expect(mockApi.confirmInboxDocument).toHaveBeenCalledTimes(1));
    };
    const shareMs = () => mockApi.confirmInboxDocument.mock.calls[0][3];
    const setHidden = (hidden) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    };
    beforeEach(() => { mockApi.confirmInboxDocument.mockImplementation(async (_f, id) => confirmedAnswer(id, `FC-${id}`)); });
    afterEach(() => setHidden(false));

    it('Confirm pressed within 120 s with no interaction counts the whole gap', async () => {
      await openDialogFor();
      nowMs += 90_000;
      await pressConfirm();
      expect(shareMs()).toEqual({ shareMs: 90_000 });
    });

    it('a dialog idle for more than 120 s counts 0 and sends no timing (also a 30-minute-open dialog: no 600 s clamp)', async () => {
      await openDialogFor();
      nowMs += 30 * 60_000;
      await pressConfirm();
      expect(shareMs()).toEqual({ shareMs: 0 });
    });

    it('activity inside the dialog closes a gap: 30 s, interaction, 200 s idle, Confirm = 30 s', async () => {
      await openDialogFor();
      nowMs += 30_000;
      fireEvent.pointerDown(screen.getByTestId('invoice-inbox-confirm-dialog'));
      nowMs += 200_000;
      await pressConfirm();
      expect(shareMs()).toEqual({ shareMs: 30_000 });
    });

    it('a hidden tab pauses it and the hidden time never counts', async () => {
      await openDialogFor();
      nowMs += 10_000;
      setHidden(true);
      nowMs += 600_000;
      setHidden(false);
      nowMs += 5_000;
      await pressConfirm();
      expect(shareMs()).toEqual({ shareMs: 15_000 });
    });

    it('cancelling discards the clock and reopening starts fresh', async () => {
      await openDialogFor();
      nowMs += 100_000;
      fireEvent.click(screen.getByTestId('invoice-inbox-confirm-cancel'));
      await waitFor(() => expect(screen.queryByTestId('invoice-inbox-confirm-dialog')).toBeNull());
      fireEvent.click(screen.getByTestId('invoice-inbox-bulk-confirm'));
      await waitFor(() => expect(screen.getByTestId('invoice-inbox-confirm-confirm')).toBeEnabled());
      nowMs += 20_000;
      await pressConfirm();
      expect(shareMs()).toEqual({ shareMs: 20_000 });
    });

    it('the dialog time is split by the confirmable count after the idle rule', async () => {
      await renderPage();
      fireEvent.click(screen.getByTestId('check-r2'));
      fireEvent.click(screen.getByTestId('check-r3'));
      fireEvent.click(screen.getByTestId('invoice-inbox-bulk-confirm'));
      await waitFor(() => expect(screen.getByTestId('invoice-inbox-confirm-confirm')).toBeEnabled());
      nowMs += 60_000;
      fireEvent.click(screen.getByTestId('invoice-inbox-confirm-confirm'));
      await waitFor(() => expect(mockApi.confirmInboxDocument).toHaveBeenCalledTimes(2));
      expect(mockApi.confirmInboxDocument.mock.calls.map((c) => c[3])).toEqual([{ shareMs: 30_000 }, { shareMs: 30_000 }]);
    });
  });

  it('the batch confirm waits for the review-time reports in flight before confirming', async () => {
    let release;
    mockApi.reportReviewTime.mockImplementation(() => new Promise((resolve) => { release = () => resolve({ applied: 1, ignored: 0, unsent: [] }); }));
    mockApi.confirmInboxDocument.mockImplementation(async (_f, id) => confirmedAnswer(id, `FC-${id}`));
    await renderPage();
    fireEvent.click(screen.getByTestId('row-r3'));
    await screen.findByTestId('invoice-inbox-review-form');
    nowMs += 4_000;
    fireEvent.click(screen.getByTestId('invoice-inbox-review-close')); // closing report now in flight
    await waitFor(() => expect(mockApi.reportReviewTime).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('check-r2'));
    fireEvent.click(screen.getByTestId('invoice-inbox-bulk-confirm'));
    await waitFor(() => expect(screen.getByTestId('invoice-inbox-confirm-confirm')).toBeEnabled());
    fireEvent.click(screen.getByTestId('invoice-inbox-confirm-confirm'));
    await act(async () => { await Promise.resolve(); });
    expect(mockApi.confirmInboxDocument).not.toHaveBeenCalled();
    await act(async () => { release(); });
    await waitFor(() => expect(mockApi.confirmInboxDocument).toHaveBeenCalledTimes(1));
    mockApi.reportReviewTime.mockImplementation(async () => ({ applied: 0, ignored: 0, unsent: [] }));
  });
});
