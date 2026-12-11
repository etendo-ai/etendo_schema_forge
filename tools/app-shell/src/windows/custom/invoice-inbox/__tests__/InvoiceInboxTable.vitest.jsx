// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxTable.jsx
// New file justification: the Page test mocks DataTable and runs without matchMedia, so the narrow-screen
// handling of the hover actions (ETP-6361) is not covered anywhere else.
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const seen = { props: null };
vi.mock('@/components/contract-ui', () => ({
  DataTable: (props) => { seen.props = props; return <div data-testid="datatable-stub" />; },
}));
vi.mock('@/i18n', () => ({ useLocaleSwitch: () => ({ locale: 'es_ES' }), useUI: () => (key) => key }));
vi.mock('@/hooks/useCurrency', () => ({ useCurrency: () => 'EUR' }));

import InvoiceInboxTable, {
  TOTAL_MIN_WIDTH_PX, NARROW_TOTAL_MIN_WIDTH_PX, FIGMA_COLUMN_PX, COLUMN_FLOOR_PX, isDefaultSort,
} from '../InvoiceInboxTable.jsx';
import { INVOICE_INBOX_ROW_ACTIONS_WIDTH_PX } from '../InvoiceInboxRowActions.jsx';
import { listTableMinWidthPx } from '@/lib/linesColumnWidth.js';

const onOpenRow = () => {};
const mountAt = (narrow) => {
  window.matchMedia = (query) => ({
    matches: narrow && query === '(max-width: 767px)',
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  render(<InvoiceInboxTable rows={[]} ui={(key) => key} onOpenRow={onOpenRow} onDiscardRow={() => {}} onReprocessRow={() => {}} />);
  return seen.props;
};
const ROW = { id: 'r1', status: 'READY', fileName: 'a.pdf', source: 'UPLOAD', grandTotalAmount: 12.5 };
const totalCell = (columns, row = ROW) => columns.find((c) => c.key === 'grandTotalAmount').render(row);

describe('InvoiceInboxTable hover actions by screen width', () => {
  afterEach(() => { delete window.matchMedia; });

  it('the shared quick-actions column is not used (it reserved ~160 px at the end of the row, away from the Total)', () => {
    expect(mountAt(false).rowQuickActions).toBeUndefined();
    cleanup();
    expect(mountAt(true).rowQuickActions).toBeUndefined();
  });

  it('wide screens: the hover actions are drawn inside the Total cell, in the slot of the amount', () => {
    const { columns } = mountAt(false);
    render(totalCell(columns));
    const band = screen.getByTestId('invoice-inbox-row-actions-r1');
    const amount = screen.getByTestId('invoice-inbox-total-r1');
    expect(band.parentElement).toContainElement(amount);
    expect(amount).toHaveTextContent(/12[.,]50/);
    // the three buttons of the design (pencil, reprocess, trash) and no kebab
    expect(screen.getByTestId('invoice-inbox-row-edit-r1')).toBeInTheDocument();
    expect(screen.getByTestId('invoice-inbox-row-reprocess-r1')).toBeInTheDocument();
    expect(screen.getByTestId('invoice-inbox-row-discard-r1')).toBeInTheDocument();
    expect(screen.queryByTestId('invoice-inbox-row-more-r1')).toBeNull();
  });

  it.each([
    ['a 7-digit amount', 1234567.89],
    ['a negative amount', -1234567.89],
    ['an 8-digit negative amount', -12345678.9],
  ])('%s: on hover or focus in the row the amount turns transparent (it stays in flow and in the DOM) and the band overlays its slot', (_label, grandTotalAmount) => {
    const { columns } = mountAt(false);
    render(totalCell(columns, { ...ROW, grandTotalAmount }));
    const band = screen.getByTestId('invoice-inbox-row-actions-r1');
    const amount = screen.getByTestId('invoice-inbox-total-r1');
    expect(amount).toHaveTextContent(/\d/);
    // the amount hides with the row (`group/row`), via opacity, never display/visibility, so nothing shifts and it stays readable
    expect(amount.className).toMatch(/group-hover\/row:opacity-0/);
    expect(amount.className).toMatch(/group-focus-within\/row:opacity-0/);
    expect(amount.className).not.toMatch(/hidden|invisible|sr-only/);
    // the band is absolutely positioned at the right edge of the same wrapper: it takes no room, so no layout shift
    expect(band.className).toMatch(/(^|\s)absolute(\s|$)/);
    expect(band.className).toMatch(/right-0/);
    expect(band.className).toMatch(/justify-end/);
    // hidden at rest, shown on row hover and while focus is in the row or on the band itself
    expect(band.className).toMatch(/(^|\s)opacity-0(\s|$)/);
    expect(band.className).toMatch(/group-hover\/row:opacity-100/);
    expect(band.className).toMatch(/group-focus-within\/row:opacity-100/);
    expect(band.className).toMatch(/focus-within:opacity-100/);
    expect(band.parentElement.className).toMatch(/(^|\s)relative(\s|$)/);
  });

  it('a PROCESSING row has no actions, so its amount slot is never hidden', () => {
    const { columns } = mountAt(false);
    render(totalCell(columns, { ...ROW, status: 'PROCESSING' }));
    expect(screen.queryByTestId('invoice-inbox-row-actions-r1')).toBeNull();
    expect(screen.getByTestId('invoice-inbox-total-r1').className).not.toMatch(/opacity-0/);
  });

  it('below 768 px: no hover actions at all, the amount is never hidden, and a row click still opens (onRowClick)', () => {
    const props = mountAt(true);
    render(totalCell(props.columns));
    expect(screen.queryByTestId('invoice-inbox-row-actions-r1')).toBeNull();
    expect(screen.getByTestId('invoice-inbox-total-r1').className).not.toMatch(/opacity-0/);
    expect(props.onRowClick).toBe(onOpenRow);
  });

  it('the Total column only holds the widest realistic amount (no band reservation) and the three buttons fit its slot', () => {
    // "-12.345.678,90 €" is 124 px (Inter bold 14 px) + 24 px cell padding
    expect(TOTAL_MIN_WIDTH_PX).toBe(124 + 24);
    expect(INVOICE_INBOX_ROW_ACTIONS_WIDTH_PX).toBe(3 * 32 + 2 * 2);
    expect(INVOICE_INBOX_ROW_ACTIONS_WIDTH_PX).toBeLessThanOrEqual(TOTAL_MIN_WIDTH_PX - 24);
    expect(mountAt(false).columns.at(-1).minWidth).toBe(TOTAL_MIN_WIDTH_PX);
    cleanup();
    expect(mountAt(true).columns.at(-1).minWidth).toBe(NARROW_TOTAL_MIN_WIDTH_PX);
    expect(NARROW_TOTAL_MIN_WIDTH_PX).toBeLessThan(TOTAL_MIN_WIDTH_PX);
  });

  it('the Figma widths and the floors this table uses (floors never exceed the Figma width except where the shared table forces it)', () => {
    expect(FIGMA_COLUMN_PX).toEqual({
      checkbox: 32, created: 124, fileName: 264, businessPartner: 300, orderReference: 172, invoiceDate: 124, status: 190, total: 170,
    });
    const columns = mountAt(false).columns;
    const floorOf = (key) => columns.find((c) => c.key === key).minWidth;
    for (const key of ['created', 'businessPartner', 'orderReference', 'invoiceDate', 'status']) {
      expect(floorOf(key)).toBeLessThanOrEqual(FIGMA_COLUMN_PX[key]);
    }
    expect(floorOf('fileName')).toBe(COLUMN_FLOOR_PX.fileName); // the shared grow minimum (320), above the design's 264
    expect(floorOf('businessPartner')).toBeGreaterThanOrEqual(260); // close to the design's 300, not 150
  });

  it('the column floors fit a 1440 px screen (a 1343 px scroller): no horizontal scrollbar', () => {
    const { columns } = mountAt(false);
    // The shared table raises the two date columns to their rendered header (131 / 122 px) and floors the growing column at 320.
    const withHeaders = columns.map((c) => ({
      ...c,
      headerMinWidthPx: { created: 131, invoiceDate: 122 }[c.key],
    }));
    expect(listTableMinWidthPx(withHeaders, 40)).toBeLessThanOrEqual(1343);
  });
});

describe('InvoiceInboxTable columns (ETP-6361, the design)', () => {
  afterEach(() => { delete window.matchMedia; });

  it('the order is upload date, document, vendor, invoice number, invoice date, status and, last, total', () => {
    const { columns } = mountAt(false);
    expect(columns.map((c) => c.key)).toEqual([
      'created', 'fileName', 'businessPartner', 'orderReference', 'invoiceDate', 'status', 'grandTotalAmount',
    ]);
  });

  it('the headers read "Fecha de carga", "Documento", ... "Fecha factura", "Estado" and "Total" (label keys)', () => {
    const { columns } = mountAt(false);
    expect(columns.map((c) => c.labels.es_ES)).toEqual([
      'invoiceInboxColUploadDate', 'invoiceInboxColDocument', 'invoiceInboxColVendor', 'invoiceInboxColNumber',
      'invoiceInboxColDate', 'invoiceInboxColStatus', 'invoiceInboxColTotal',
    ]);
  });

  it('the total is the last column and is an amount column (right-aligned by the shared table); every column sorts on its API key', () => {
    const { columns } = mountAt(false);
    const last = columns[columns.length - 1];
    expect(last.key).toBe('grandTotalAmount');
    expect(last.type).toBe('amount');
    expect(columns.every((c) => c.filterable === false)).toBe(true);
  });

  it('the document cell gets the row opener, so its file name is a button on every screen width', () => {
    for (const narrow of [false, true]) {
      const { columns } = mountAt(narrow);
      const { unmount } = render(columns.find((c) => c.key === 'fileName').render({ id: 'r1', status: 'READY', fileName: 'a.pdf', source: 'UPLOAD' }));
      const button = screen.getByRole('button', { name: 'invoiceInboxOpenReviewAria' });
      fireEvent.click(button);
      expect(button.tagName).toBe('BUTTON');
      unmount();
    }
  });
});

describe('InvoiceInboxTable sort arrow (ETP-6361, the design draws none in the default order)', () => {
  afterEach(() => { delete window.matchMedia; cleanup(); });
  const mountSorted = (sort) => {
    window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
    render(<InvoiceInboxTable rows={[]} ui={(key) => key} onOpenRow={onOpenRow} sort={sort} onSort={() => {}} />);
    return seen.props;
  };

  it('isDefaultSort: only newest-upload-first (or no sort) is the default', () => {
    expect(isDefaultSort(undefined)).toBe(true);
    expect(isDefaultSort({ key: 'created', dir: 'desc' })).toBe(true);
    expect(isDefaultSort({ key: 'created', dir: 'asc' })).toBe(false);
    expect(isDefaultSort({ key: 'grandTotalAmount', dir: 'desc' })).toBe(false);
  });

  it('the default order passes no sortColumn (no arrow) but keeps onSort so the headers still sort', () => {
    const props = mountSorted({ key: 'created', dir: 'desc' });
    expect(props.sortColumn).toBeUndefined();
    expect(typeof props.onSort).toBe('function');
  });

  it('any other order passes its column and direction, so the arrow shows', () => {
    const props = mountSorted({ key: 'grandTotalAmount', dir: 'asc' });
    expect(props.sortColumn).toBe('grandTotalAmount');
    expect(props.sortDirection).toBe('asc');
    cleanup();
    const reversed = mountSorted({ key: 'created', dir: 'asc' });
    expect(reversed.sortColumn).toBe('created');
  });
});
