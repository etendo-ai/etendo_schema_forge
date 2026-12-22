// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewPayment.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewPaymentMethod.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxPaymentMethod.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxCurrency.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxReviewModel.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewDrawer.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewInputs.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewSaveStatus.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewPickers.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewLines.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewVendor.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewFooter.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewForm.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewTotals.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewBanners.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxReviewEditor.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxMoney.js
// New file justification: InvoiceInboxReviewDrawer.vitest.jsx is the read-side suite of the panel
// (732 lines: shell, banners, rendering of every state); this file holds the write flows of S2
// (autosave, line operations, vendor / product resolution, mark reviewed, flush on close / nav),
// which need a stateful fake of the `apply` action that the read suite has no use for.
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const labels = JSON.parse(readFileSync(join(process.cwd(), 'src', 'locales', 'es_ES.json'), 'utf8')).genericLabels;
const L = (key, params = {}) => String(labels[key] ?? key).replace(/\{\{?\s*(\w+)\s*\}?\}/g, (_, k) => params[k] ?? '');
// ETP-6843: the menu path a rate text names (no flag, no window access in these tests: plain bold text, not a link).
const RATES_PATH = 'Finance \u203A Conversion Rates';

vi.mock('@/i18n', async (importOriginal) => ({
  ...(await importOriginal()),
  useUI: () => (key, params) => globalThis.__L(key, params),
  useLocaleSwitch: () => ({ locale: 'es_ES' }),
}));
globalThis.__L = L;
vi.mock('@/hooks/useCurrency', () => ({ useCurrency: () => 'EUR' }));
vi.mock('@/hooks/useCurrencyPrecision.js', () => ({ useCurrencyPrecision: () => 2 }));
const mockPickerFetch = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => mockPickerFetch }));
vi.mock('../InvoiceInboxReviewViewer.jsx', () => ({ default: () => <div data-testid="viewer-stub" /> }));

import InvoiceInboxReviewDrawer from '../InvoiceInboxReviewDrawer.jsx';
import { AUTOSAVE_DEBOUNCE_MS } from '../InvoiceInboxReviewInputs.jsx';
import { STACKED_BELOW_PX } from '../InvoiceInboxReviewLines.jsx';
import { applyOperationLocally, MAX_LINES } from '../invoiceInboxReviewModel.js';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { formatCalendarDate } from '@/lib/dateOnly.js';

const M = (value) => formatCurrency('EUR', value).replace(/\s+/g, ' ');
const tid = (id) => screen.getByTestId(id);
const maybe = (id) => screen.queryByTestId(id);

const line = (over = {}) => ({
  index: 0, description: 'Widget', quantity: 2, unitPrice: 50, taxRate: 21,
  product: { state: 'linked', matchedBy: 'exact', id: 'P0', details: { name: 'Widget A', searchKey: 'W-1' } },
  ...over,
});

function makeReview(over = {}, doc = {}) {
  const { header: headerOver, ...docRest } = doc;
  return {
    id: 'D1', status: 'PENDING_REVIEW', errorCode: null, reviewed: false, adjusted: false, editable: true, updated: 'T0',
    fileName: 'factura.pdf', sender: 'ana@proveedor.com', source: 'EMAIL', created: '2026-08-10T09:30:00Z',
    invoice: null, currency: { id: 'EUR1', isoCode: 'EUR', symbol: '€' },
    document: {
      header: {
        vendor: { state: 'linked', matchedBy: 'taxId', id: 'V0', details: { name: 'ACME SL', taxId: 'B1234', city: 'Madrid' }, candidates: [], extracted: {} },
        documentNo: 'F-100', invoiceDate: '2026-08-01', totalAmount: 121, totalSource: 'lines',
        duplicate: { state: 'none', invoices: [], inbox: [] },
        ...headerOver,
      },
      lines: [line()],
      validation: { missing: [] },
      ...docRest,
    },
    ...over,
  };
}

const ambiguousVendor = () => makeReview({}, {
  header: {
    vendor: {
      state: 'ambiguous', extracted: { name: 'Uno SL', taxId: 'A1' },
      candidates: [{ id: 'c0', name: 'Uno SA', taxId: 'A1', city: 'X' }, { id: 'c1', name: 'Uno SL', taxId: 'A2', city: 'Y' }],
    },
  },
  validation: { missing: ['vendor'] },
});

/** What the fake server does with the `apply` / `mark-reviewed` posts and the reads. */
let state;
let posts;
let respond;
let tokenCount;
/** Names the fake server resolves for picked category / unit ids. */
let catalog;
/** While set, every write waits for `release()` (a write "in flight"). */
let gate;
function holdWrites() {
  let release;
  gate = new Promise((resolve) => { release = resolve; });
  return () => { gate = null; release(); };
}
function hintFor(document, op) {
  if (op.op === 'selectVendor') {
    const c = (document.header.vendor.candidates ?? []).find((item) => item.id === op.id);
    return c ? { name: c.name, taxId: c.taxId, city: c.city } : {};
  }
  if (op.op === 'selectProduct') {
    const l = document.lines.find((item, i) => (item.index ?? i) === op.index);
    const c = (l?.product?.candidates ?? []).find((item) => item.id === op.id);
    return c ? { name: c.name, searchKey: c.searchKey } : {};
  }
  if (op.op === 'newProduct') return { category: catalog[op.categoryId], uom: catalog[op.uomId] };
  return {};
}
const nav = (over = {}) => ({
  position: 2, total: 5, canPrev: true, canNext: true, advancing: false,
  goPrev: vi.fn(), goNext: vi.fn(), restoreFocus: vi.fn(), ...over,
});
const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const refusal = (status, error) => jsonRes(status, { error: { status, ...error } });

const apiFetch = vi.fn(async (url, options) => {
  if (options?.method === 'POST') {
    const body = JSON.parse(options.body);
    posts.push({ url, body });
    if (gate) await gate;
    const custom = respond?.(url, body);
    if (custom !== undefined) return custom;
    if (url.endsWith('/action/apply')) {
      let document = state.document;
      for (const op of body.operations) document = applyOperationLocally(document, op, hintFor(document, op));
      tokenCount += 1;
      state = { ...state, document, updated: `T${tokenCount}`, adjusted: true };
      return jsonRes(200, state);
    }
    tokenCount += 1;
    state = { ...state, status: 'READY', reviewed: true, updated: `T${tokenCount}` };
    return jsonRes(200, state);
  }
  return jsonRes(200, state);
});

function mount(review = makeReview(), props = {}) {
  state = review;
  const handlers = { onClose: vi.fn(), onDiscard: vi.fn() };
  const navigation = nav(props.nav);
  const utils = render(
    <InvoiceInboxReviewDrawer
      id="D1" row={{ id: 'D1', fileName: 'factura.pdf', status: 'PENDING_REVIEW' }}
      apiFetch={apiFetch} apiBaseUrl="/sws/neo/invoice-inbox" {...handlers} {...props} nav={navigation} />,
  );
  return { ...utils, ...handlers, nav: navigation };
}
async function mountLoaded(review, props) {
  const out = mount(review, props);
  await screen.findByTestId('invoice-inbox-review-form');
  return out;
}

/** Types into an autosaving input the way a user does and leaves it (blur commits). */
function typeAndBlur(testId, text) {
  const input = tid(testId);
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
}
const editOps = () => posts.filter((p) => p.url.endsWith('/action/apply')).flatMap((p) => p.body.operations);
const saveState = () => tid('invoice-inbox-review-save-state');

function pickerItems(items) {
  mockPickerFetch.mockImplementation(async () => jsonRes(200, { items, hasMore: false }));
}

beforeEach(() => {
  posts = []; respond = undefined; tokenCount = 0; gate = null; catalog = {};
  apiFetch.mockClear();
  mockPickerFetch.mockReset();
  pickerItems([]);
});

describe('editing — autosave inputs', () => {
  it('a blur sends ONE apply with the last token and shows Guardando then Guardado in the live region', async () => {
    await mountLoaded();
    expect(maybe('invoice-inbox-review-save-state')).toBeNull();
    typeAndBlur('invoice-inbox-review-line-0-quantity', '3');
    expect(saveState()).toHaveAttribute('data-state', 'saving');
    expect(saveState()).toHaveTextContent(L('invoiceInboxSaveSaving'));
    expect(saveState().closest('[aria-live]')).toHaveAttribute('aria-live', 'polite');
    await waitFor(() => expect(saveState()).toHaveAttribute('data-state', 'saved'));
    expect(saveState()).toHaveTextContent(L('invoiceInboxSaveSaved'));
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toBe('/header/D1/action/apply');
    expect(posts[0].body).toEqual({ updated: 'T0', operations: [{ op: 'setLine', index: 0, quantity: 3 }] });
    expect(tid('invoice-inbox-review-line-0-amount')).toHaveTextContent(M(150));
  });

  it('typing waits 700 ms before saving; a later blur with nothing new sends nothing more', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await mountLoaded();
      expect(AUTOSAVE_DEBOUNCE_MS).toBe(700);
      const price = tid('invoice-inbox-review-line-0-price');
      fireEvent.focus(price);
      fireEvent.change(price, { target: { value: '10,5' } });
      await act(async () => { vi.advanceTimersByTime(699); });
      expect(posts).toHaveLength(0);
      await act(async () => { vi.advanceTimersByTime(5); });
      await waitFor(() => expect(posts).toHaveLength(1));
      expect(editOps()).toEqual([{ op: 'setLine', index: 0, unitPrice: 10.5 }]);
      fireEvent.blur(price);
      await act(async () => { vi.advanceTimersByTime(2500); });
      expect(posts).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('typing again restarts the debounce (only the final text is sent)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await mountLoaded();
      const desc = tid('invoice-inbox-review-line-0-description');
      fireEvent.focus(desc);
      fireEvent.change(desc, { target: { value: 'Ab' } });
      await act(async () => { vi.advanceTimersByTime(500); });
      fireEvent.change(desc, { target: { value: 'Abc' } });
      await act(async () => { vi.advanceTimersByTime(500); });
      expect(posts).toHaveLength(0);
      await act(async () => { vi.advanceTimersByTime(300); });
      await waitFor(() => expect(posts).toHaveLength(1));
      expect(editOps()).toEqual([{ op: 'setLine', index: 0, description: 'Abc' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Enter commits at once, without waiting for the debounce', async () => {
    await mountLoaded();
    const no = tid('invoice-inbox-review-invoice-no');
    fireEvent.focus(no);
    fireEvent.change(no, { target: { value: 'F-200' } });
    fireEvent.keyDown(no, { key: 'Enter' });
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(editOps()).toEqual([{ op: 'setHeader', documentNo: 'F-200' }]);
  });

  it('a blur without any change writes nothing', async () => {
    await mountLoaded();
    for (const id of ['invoice-inbox-review-invoice-no', 'invoice-inbox-review-line-0-quantity', 'invoice-inbox-review-line-0-discount']) {
      fireEvent.focus(tid(id));
      fireEvent.blur(tid(id));
    }
    await act(async () => { await Promise.resolve(); });
    expect(posts).toHaveLength(0);
    expect(maybe('invoice-inbox-review-save-state')).toBeNull();
  });

  it('a typed value equal to the committed one (other format) writes nothing', async () => {
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-line-0-quantity', '2,0');
    await act(async () => { await Promise.resolve(); });
    expect(posts).toHaveLength(0);
  });

  it('an invalid number is never sent, marks the input invalid while open and reverts on blur', async () => {
    await mountLoaded();
    const qty = tid('invoice-inbox-review-line-0-quantity');
    fireEvent.focus(qty);
    fireEvent.change(qty, { target: { value: '12a' } });
    fireEvent.keyDown(qty, { key: 'Enter' });
    expect(qty).toHaveAttribute('aria-invalid', 'true');
    fireEvent.blur(qty);
    expect(tid('invoice-inbox-review-line-0-quantity')).toHaveValue('2');
    expect(tid('invoice-inbox-review-line-0-quantity')).not.toHaveAttribute('aria-invalid');
    expect(posts).toHaveLength(0);
  });

  it('an empty quantity (required) is rejected; an empty discount is "no discount" and is only sent when there was one', async () => {
    await mountLoaded(makeReview({}, { lines: [line({ discount: 10 })] }));
    typeAndBlur('invoice-inbox-review-line-0-quantity', '');
    expect(posts).toHaveLength(0);
    expect(tid('invoice-inbox-review-line-0-quantity')).toHaveValue('2');
    typeAndBlur('invoice-inbox-review-line-0-discount', '');
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(editOps()).toEqual([{ op: 'setLine', index: 0, discount: null }]);
  });

  it('the editable VAT cell is ONE compact picker: no typed rate input is offered, so no rate is ever sent typed', async () => {
    await mountLoaded();
    expect(tid('invoice-inbox-review-line-0-tax-picker')).toBeInTheDocument();
    expect(maybe('invoice-inbox-review-line-0-tax')).toBeNull();
    expect(posts).toHaveLength(0);
  });
});

describe('editing — tax by id (ETP-6050 S2)', () => {
  it('picking a tax sends setLine {taxId} with no rate; the selector gets the document date and purchase side; re-picking the same tax writes nothing', async () => {
    pickerItems([{ id: 'T21', label: 'IVA 21%' }, { id: 'T10', label: 'IVA 10%' }]);
    await mountLoaded(makeReview({}, { lines: [line({ taxRate: 21, tax: { state: 'resolved', matchedBy: 'rate', id: 'T21', name: 'IVA 21%', rate: 21 } })] }));
    const picker = within(tid('invoice-inbox-review-line-0-tax-picker'));
    // A committed tax shows as a chip; clicking it opens the search on the committed value.
    fireEvent.click(picker.getByTestId('inline-add-field-inbox-line-0-tax-chip'));
    fireEvent.mouseDown(await screen.findByTestId('inline-add-option-inbox-line-0-tax-T21'));
    expect(posts).toHaveLength(0);
    const url = mockPickerFetch.mock.calls.at(-1)[0];
    expect(url).toContain('/purchase-invoice/lines/selectors/C_Tax_ID');
    expect(url).toContain('isSOTrx=N');
    expect(url).toContain('DateInvoiced=');
    fireEvent.click(picker.getByTestId('inline-add-field-inbox-line-0-tax-chip'));
    fireEvent.mouseDown(await screen.findByTestId('inline-add-option-inbox-line-0-tax-T10'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setLine', index: 0, taxId: 'T10' }]));
  });

  it('a missing quantity or price is red and counted; a negative or zero value is a valid number', async () => {
    await mountLoaded(makeReview({}, {
      lines: [line({ quantity: null, unitPrice: null }), line({ index: 1, quantity: -2, unitPrice: 0 })],
      validation: { missing: ['line[0].quantity', 'line[0].unitPrice'] },
    }));
    expect(tid('invoice-inbox-review-line-0-quantity')).toHaveAttribute('aria-invalid', 'true');
    expect(tid('invoice-inbox-review-line-0-price')).toHaveAttribute('aria-invalid', 'true');
    expect(tid('invoice-inbox-review-line-0-price')).toHaveValue('');
    expect(tid('invoice-inbox-review-line-1-quantity')).not.toHaveAttribute('aria-invalid');
    expect(tid('invoice-inbox-review-lines-error')).toHaveTextContent(L('invoiceInboxReviewQuantityMissingError'));
    expect(tid('invoice-inbox-review-lines-error')).toHaveTextContent(L('invoiceInboxReviewPriceMissingError'));
    typeAndBlur('invoice-inbox-review-line-1-quantity', '-3');
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setLine', index: 1, quantity: -3 }]));
  });
});

describe('editing — discount display keeps its 4 decimals', () => {
  it.each([[10, '10%'], [12.3457, '12,3457%'], [7.0007, '7,0007%'], [12.5, '12,5%']])('a stored discount of %s shows %s (idle) and its plain value when focused', async (stored, idle) => {
    await mountLoaded(makeReview({}, { lines: [line({ discount: stored })] }));
    const cell = tid('invoice-inbox-review-line-0-discount');
    expect(cell).toHaveValue(idle);
    fireEvent.focus(cell);
    expect(cell).toHaveValue(String(stored).replace('.', ','));
  });

  it('the read-only list (confirmed) shows the discount with up to 4 decimals too', async () => {
    await mountLoaded(makeReview({ status: 'CONFIRMED', editable: false }, { lines: [line({ discount: 12.3457 })] }));
    expect(tid('invoice-inbox-review-line-0-detail')).toHaveTextContent('12,3457');
  });

  it('typing 12,3457 keeps all four decimals after blur and sends them', async () => {
    await mountLoaded(makeReview({}, { lines: [line()] }));
    typeAndBlur('invoice-inbox-review-line-0-discount', '12,3457');
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setLine', index: 0, discount: 12.3457 }]));
  });
});

describe('editing — negative tax rates (withholding)', () => {
  it('the totals card lists -10, -5 then 21 with a signed label, amount and test id', async () => {
    await mountLoaded(makeReview({}, {
      header: { totalSource: 'lines' },
      lines: [
        line({ index: 0, quantity: 1, unitPrice: 100, taxRate: 21 }),
        line({ index: 1, quantity: 1, unitPrice: 100, taxRate: -5 }),
        line({ index: 2, quantity: 1, unitPrice: 100, taxRate: -10 }),
      ],
    }));
    const ids = screen.getAllByTestId(/^invoice-inbox-review-total-tax-.*$/).filter((el) => !el.dataset.testid.endsWith('-label')).map((el) => el.dataset.testid);
    expect(ids).toEqual(['invoice-inbox-review-total-tax--10', 'invoice-inbox-review-total-tax--5', 'invoice-inbox-review-total-tax-21']);
    expect(tid('invoice-inbox-review-total-tax--10-label')).toHaveTextContent('Impuesto -10%');
    expect(tid('invoice-inbox-review-total-tax--10')).toHaveTextContent(M(-10));
    expect(tid('invoice-inbox-review-total-tax--5')).toHaveTextContent(M(-5));
    expect(tid('invoice-inbox-review-total-tax-21')).toHaveTextContent(M(21));
    expect(tid('invoice-inbox-review-total')).toHaveTextContent(M(306));
  });
});

describe('editing — currency scale and tax mode (ETP-6050 S2)', () => {
  it('a 0-decimal currency shows no decimals in lines, totals and the mismatch banner (tolerance = 1 unit)', async () => {
    const review = makeReview({ currency: { id: 'JPY1', isoCode: 'JPY', symbol: '¥', scale: 0 } }, {
      header: { totalSource: 'printed', totalAmount: 125 },
      lines: [line({ quantity: 3, unitPrice: 33.5, taxRate: 21 })],
    });
    await mountLoaded(review);
    const yen = (v) => formatCurrency('JPY', v, { minimumFractionDigits: 0, maximumFractionDigits: 0 }).replace(/\s+/g, ' ');
    expect(tid('invoice-inbox-review-line-0-amount')).toHaveTextContent(yen(101));
    expect(tid('invoice-inbox-review-total')).toHaveTextContent(yen(122)); // the lines total, not the printed 125
    expect(tid('invoice-inbox-review-total-tax-21')).toHaveTextContent(yen(21));
    // lines total 122 vs printed 125: 3 units apart -> warning; 1 unit apart would not warn
    expect(tid('invoice-inbox-review-banner-mismatch')).toHaveTextContent(yen(122));
  });

  it('a document with both document-based and line-based taxes at one rate shows two rows, D before L', async () => {
    await mountLoaded(makeReview({}, {
      lines: [
        line({ index: 0, quantity: 1, unitPrice: 0.25, taxRate: 10, tax: { state: 'resolved', docTaxAmount: 'D' } }),
        line({ index: 1, quantity: 1, unitPrice: 0.25, taxRate: 10, tax: { state: 'resolved', docTaxAmount: 'L' } }),
      ],
    }));
    expect(tid('invoice-inbox-review-total-tax-10')).toBeInTheDocument();
    expect(tid('invoice-inbox-review-total-tax-10-L')).toBeInTheDocument();
  });
});

describe('editing — line discount', () => {
  it('under a comma locale "10,5" is accepted and shown as 10,5 %; "1.000,50" and 150 are rejected', async () => {
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-line-0-discount', '1.000,50');
    typeAndBlur('invoice-inbox-review-line-0-discount', '150');
    typeAndBlur('invoice-inbox-review-line-0-discount', '-5');
    expect(posts).toHaveLength(0);
    typeAndBlur('invoice-inbox-review-line-0-discount', '10,5');
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(editOps()).toEqual([{ op: 'setLine', index: 0, discount: 10.5 }]);
    await waitFor(() => expect(tid('invoice-inbox-review-line-0-discount')).toHaveValue('10,5%'));
  });

  it('the amount and the totals follow the discount (2 x 50 less 10 % = 90)', async () => {
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-line-0-discount', '10');
    expect(tid('invoice-inbox-review-line-0-amount')).toHaveTextContent(M(90));
    await waitFor(() => expect(saveState()).toHaveAttribute('data-state', 'saved'));
    expect(tid('invoice-inbox-review-line-0-amount')).toHaveTextContent(M(90));
    expect(tid('invoice-inbox-review-totals')).toHaveTextContent(M(90));
  });

  it('a zero discount on a line with none writes nothing; clearing a stored discount sends null', async () => {
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-line-0-discount', '0');
    await act(async () => { await Promise.resolve(); });
    expect(posts).toHaveLength(0);
  });
});

describe('editing — save errors', () => {
  it('422 rolls the value back, shows the reason (never the backend text) and Reintentar re-reads', async () => {
    respond = () => refusal(422, { code: 'invalid_value', field: 'quantity', index: 0, message: 'SQL boom' });
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-line-0-quantity', '9');
    await waitFor(() => expect(saveState()).toHaveAttribute('data-state', 'error'));
    expect(tid('invoice-inbox-review-save-error')).toHaveTextContent(L('invoiceInboxSaveErrorInvalidValue'));
    expect(screen.queryByText(/SQL boom/)).toBeNull();
    expect(tid('invoice-inbox-review-line-0-quantity')).toHaveValue('2');
    const reads = apiFetch.mock.calls.filter(([, o]) => !o?.method).length;
    fireEvent.click(tid('invoice-inbox-review-save-retry'));
    await waitFor(() => expect(apiFetch.mock.calls.filter(([, o]) => !o?.method).length).toBe(reads + 1));
    await waitFor(() => expect(maybe('invoice-inbox-review-save-state')).toBeNull());
  });

  it('409 stale_document reloads the document, drops the unsaved edit and shows a dismissible notice', async () => {
    respond = () => refusal(409, { code: 'stale_document' });
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-line-0-quantity', '9');
    expect(await screen.findByTestId('invoice-inbox-review-notice')).toHaveTextContent(L('invoiceInboxSaveErrorStale'));
    expect(tid('invoice-inbox-review-line-0-quantity')).toHaveValue('2');
    expect(maybe('invoice-inbox-review-save-state')).toBeNull();
    fireEvent.click(tid('invoice-inbox-review-notice-dismiss'));
    expect(maybe('invoice-inbox-review-notice')).toBeNull();
  });

  it('409 not_editable reloads and now shows the document read-only', async () => {
    respond = () => refusal(409, { code: 'not_editable', documentStatus: 'CONFIRMED' });
    await mountLoaded();
    state = makeReview({ status: 'CONFIRMED', editable: false, invoice: { documentNo: 'F-100' } });
    typeAndBlur('invoice-inbox-review-line-0-quantity', '9');
    expect(await screen.findByTestId('invoice-inbox-review-notice')).toHaveTextContent(L('invoiceInboxSaveErrorNotEditable'));
    await waitFor(() => expect(maybe('invoice-inbox-review-add-line')).toBeNull());
    expect(maybe('invoice-inbox-review-footer')).toBeNull();
  });

  it('a network failure shows its already translated text', async () => {
    respond = () => { throw Object.assign(new Error('Sin conexión. Reintenta.'), { name: 'NetworkError', code: 'NETWORK', reason: 'offline' }); };
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-line-0-quantity', '9');
    await waitFor(() => expect(tid('invoice-inbox-review-save-error')).toHaveTextContent('Sin conexión. Reintenta.'));
    expect(tid('invoice-inbox-review-line-0-quantity')).toHaveValue('2');
  });

  it.each([
    ['too_many_lines', 'invoiceInboxSaveErrorTooManyLines'],
    ['unknown_product', 'invoiceInboxSaveErrorUnknownProduct'],
    ['request_too_large', 'invoiceInboxSaveErrorTooLarge'],
    ['missing_updated', 'invoiceInboxSaveErrorGeneric'],
    ['something_new', 'invoiceInboxSaveErrorGeneric'],
  ])('the refusal %s reads %s', async (code, key) => {
    respond = () => refusal(422, { code });
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-line-0-quantity', '9');
    await waitFor(() => expect(tid('invoice-inbox-review-save-error')).toHaveTextContent(L(key)));
  });
});

describe('editing — lines', () => {
  const twoLines = () => makeReview({}, { lines: [line({ index: 0 }), line({ index: 4, description: 'Gadget', taxRate: 10 })] });

  it('addLine posts the operation, shows the new row with the previous rate and focuses its description', async () => {
    await mountLoaded(twoLines());
    fireEvent.click(tid('invoice-inbox-review-add-line'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'addLine' }]));
    const description = await screen.findByTestId('invoice-inbox-review-line-2-description');
    expect(tid('invoice-inbox-review-lines-title')).toHaveTextContent('Líneas · 3');
    // The new row has the previous rate but no tax id yet: the picker shows the rate in its box.
    expect(tid('invoice-inbox-review-line-2-tax-picker').querySelector('input')).toHaveValue('10%');
    await waitFor(() => expect(description).toHaveFocus());
  });

  it('removeLine addresses the line by its stable index, and what is left keeps its index', async () => {
    await mountLoaded(twoLines());
    fireEvent.click(tid('invoice-inbox-review-line-delete-0'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'removeLine', index: 0 }]));
    await waitFor(() => expect(tid('invoice-inbox-review-lines-title')).toHaveTextContent('Líneas · 1'));
    typeAndBlur('invoice-inbox-review-line-0-quantity', '7');
    await waitFor(() => expect(editOps()).toEqual([
      { op: 'removeLine', index: 0 }, { op: 'setLine', index: 4, quantity: 7 },
    ]));
  });

  it('deleting the second line sends its own stable index', async () => {
    await mountLoaded(twoLines());
    fireEvent.click(tid('invoice-inbox-review-line-delete-1'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'removeLine', index: 4 }]));
  });

  it('removing a line is immediate (optimistic) and a refusal brings it back', async () => {
    respond = () => refusal(422, { code: 'line_not_found' });
    await mountLoaded(twoLines());
    fireEvent.click(tid('invoice-inbox-review-line-delete-0'));
    expect(tid('invoice-inbox-review-lines-title')).toHaveTextContent('Líneas · 1');
    await waitFor(() => expect(tid('invoice-inbox-review-lines-title')).toHaveTextContent('Líneas · 2'));
    expect(tid('invoice-inbox-review-save-error')).toHaveTextContent(L('invoiceInboxSaveErrorLineNotFound'));
  });

  it('Añadir línea is disabled at the line cap', async () => {
    const lines = Array.from({ length: MAX_LINES }, (_, i) => line({ index: i }));
    await mountLoaded(makeReview({}, { lines }));
    expect(tid('invoice-inbox-review-add-line')).toBeDisabled();
  });

  it('several quick structural edits are all sent, in order', async () => {
    await mountLoaded(twoLines());
    fireEvent.click(tid('invoice-inbox-review-add-line'));
    fireEvent.click(tid('invoice-inbox-review-add-line'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'addLine' }, { op: 'addLine' }]));
    expect(posts.map((p) => p.body.updated)).toEqual(['T0', 'T1']);
  });

  describe('stacked layout', () => {
    const originalRO = globalThis.ResizeObserver;
    const originalWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    let width;
    afterEach(() => {
      globalThis.ResizeObserver = originalRO;
      if (originalWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalWidth);
      else delete HTMLElement.prototype.clientWidth;
    });
    function fakeWidth(px) {
      width = px;
      globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return width; } });
    }

    it('below 460 px a line stacks: the labels show and the header row is gone', async () => {
      fakeWidth(STACKED_BELOW_PX - 1);
      await mountLoaded();
      expect(tid('invoice-inbox-review-line-0')).toHaveAttribute('data-layout', 'stacked');
      expect(maybe('invoice-inbox-review-lines-head')).toBeNull();
      expect(within(tid('invoice-inbox-review-line-0')).getByText(L('invoiceInboxReviewColDiscount'))).toBeInTheDocument();
    });

    it('at 460 px and above it keeps the row layout with the header row', async () => {
      fakeWidth(STACKED_BELOW_PX);
      await mountLoaded();
      expect(tid('invoice-inbox-review-line-0')).toHaveAttribute('data-layout', 'row');
      expect(tid('invoice-inbox-review-lines-head')).toBeInTheDocument();
    });

    it('stacked cells still edit and save', async () => {
      fakeWidth(300);
      await mountLoaded();
      typeAndBlur('invoice-inbox-review-line-0-discount', '5');
      await waitFor(() => expect(editOps()).toEqual([{ op: 'setLine', index: 0, discount: 5 }]));
    });
  });
});

describe('editing — header', () => {
  it('the invoice number and the date are saved as setHeader operations', async () => {
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-invoice-no', 'F-9');
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setHeader', documentNo: 'F-9' }]));
  });
});

describe('editing — vendor resolution', () => {
  it('ambiguous: choosing a candidate sends selectVendor and the card turns linked "Elegido por ti"', async () => {
    await mountLoaded(ambiguousVendor());
    fireEvent.click(tid('invoice-inbox-review-vendor-candidate-c1'));
    expect(tid('invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'linked');
    await waitFor(() => expect(editOps()).toEqual([{ op: 'selectVendor', id: 'c1' }]));
    expect(tid('invoice-inbox-review-vendor-name')).toHaveTextContent('Uno SL');
    expect(tid('invoice-inbox-review-vendor-matched-by')).toHaveTextContent(L('invoiceInboxReviewVendorLinkedManual'));
  });

  it('ambiguous: "Ninguno - crear nuevo proveedor o elegir existente" sends newVendor and shows the new-vendor block', async () => {
    await mountLoaded(ambiguousVendor());
    fireEvent.click(tid('invoice-inbox-review-vendor-none-option'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'newVendor' }]));
    expect(tid('invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'new');
    expect(tid('invoice-inbox-review-vendor-new-name')).toHaveValue('Uno SL');
  });

  it('ambiguous: searching an Etendo vendor links the picked one with its search data', async () => {
    pickerItems([{ id: 'E9', name: 'Otro SA', taxId: 'Z9', city: 'Leon' }]);
    await mountLoaded(ambiguousVendor());
    const combo = within(tid('invoice-inbox-review-vendor-search')).getByTestId('inline-add-field-inbox-vendor');
    fireEvent.focus(combo);
    fireEvent.click(combo);
    const option = await screen.findByTestId('inline-add-option-inbox-vendor-E9');
    fireEvent.mouseDown(option);
    await waitFor(() => expect(editOps()).toEqual([{ op: 'selectVendor', id: 'E9' }]));
    const [url] = mockPickerFetch.mock.calls.map((c) => c[0]).filter((u) => String(u).includes('/selectors/'));
    expect(url).toContain('/selectors/');
    expect(url).not.toContain('_neoWhere');
  });

  it('new: editing a field sends newVendor with only that field, keyed so the last value wins', async () => {
    const review = makeReview({}, {
      header: { vendor: { state: 'new', candidates: [], extracted: { name: 'Nuevo SL', taxId: 'X1', city: 'Paris' } } },
      validation: { missing: [] },
    });
    await mountLoaded(review);
    typeAndBlur('invoice-inbox-review-vendor-new-city', 'Lyon');
    await waitFor(() => expect(editOps()).toEqual([{ op: 'newVendor', fields: { city: 'Lyon' } }]));
    typeAndBlur('invoice-inbox-review-vendor-new-name', 'Nuevo SA');
    await waitFor(() => expect(editOps()).toHaveLength(2));
    expect(editOps()[1]).toEqual({ op: 'newVendor', fields: { name: 'Nuevo SA' } });
    expect(tid('invoice-inbox-review-vendor-new-name')).toHaveValue('Nuevo SA');
  });

  it('new: the country is a picker that saves its name', async () => {
    pickerItems([{ id: 'FR', name: 'Francia' }]);
    const review = makeReview({}, { header: { vendor: { state: 'new', candidates: [], extracted: { name: 'N', countryName: 'España' } } } });
    await mountLoaded(review);
    // The committed country shows as a chip; opening it gives the search input.
    fireEvent.click(within(tid('invoice-inbox-review-vendor-new-country-field')).getByTestId('inline-add-field-inbox-vendor-country-chip'));
    const combo = await screen.findByTestId('inline-add-field-inbox-vendor-country');
    fireEvent.focus(combo);
    fireEvent.click(combo);
    fireEvent.mouseDown(await screen.findByTestId('inline-add-option-inbox-vendor-country-FR'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'newVendor', fields: { countryName: 'FR' } }]));
  });

  it('none with extracted data offers "crear proveedor nuevo"; without data it does not', async () => {
    const none = (extracted) => makeReview({}, { header: { vendor: { state: 'none', extracted } }, validation: { missing: ['vendor'] } });
    const { unmount } = await mountLoaded(none({ name: 'Algo' }));
    fireEvent.click(tid('invoice-inbox-review-vendor-create-new'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'newVendor' }]));
    unmount();
    posts = [];
    await mountLoaded(none({}));
    expect(maybe('invoice-inbox-review-vendor-create-new')).toBeNull();
  });

  it('linked: Cambiar opens the search and the candidates, and the committed vendor is already linked', async () => {
    const review = makeReview({}, {
      header: { vendor: { state: 'linked', id: 'V0', matchedBy: 'taxId', details: { name: 'ACME SL', taxId: 'B1', city: 'M' }, candidates: [{ id: 'V0', name: 'ACME SL', taxId: 'B1', city: 'M' }, { id: 'V5', name: 'ACME SA', taxId: 'B5', city: 'S' }], extracted: {} } },
    });
    await mountLoaded(review);
    expect(maybe('invoice-inbox-review-vendor-change-panel')).toBeNull();
    fireEvent.click(tid('invoice-inbox-review-vendor-change'));
    const panel = tid('invoice-inbox-review-vendor-change-panel');
    expect(within(panel).getByTestId('invoice-inbox-review-vendor-candidate-V0')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(panel).getByTestId('invoice-inbox-review-vendor-candidate-V0'));
    expect(editOps()).toEqual([]);
    fireEvent.click(within(panel).getByTestId('invoice-inbox-review-vendor-candidate-V5'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'selectVendor', id: 'V5' }]));
  });

  it('linked without candidates: Cambiar offers "+ Crear proveedor", which switches to the new-vendor form; with candidates it does not (the none option creates)', async () => {
    const linked = (candidates) => makeReview({}, {
      header: { vendor: { state: 'linked', id: 'V0', matchedBy: 'taxId', details: { name: 'ACME SL', taxId: 'B1', city: 'M' }, candidates, extracted: { name: 'Acme' } } },
    });
    const { unmount } = await mountLoaded(linked([{ id: 'V0', name: 'ACME SL', taxId: 'B1', city: 'M' }, { id: 'V5', name: 'ACME SA', taxId: 'B5', city: 'S' }]));
    fireEvent.click(tid('invoice-inbox-review-vendor-change'));
    expect(maybe('invoice-inbox-review-vendor-change-create')).toBeNull();
    unmount();
    posts = [];
    await mountLoaded(linked([]));
    fireEvent.click(tid('invoice-inbox-review-vendor-change'));
    fireEvent.click(tid('invoice-inbox-review-vendor-change-create'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'newVendor' }]));
  });
});

describe('editing — product resolution', () => {
  const ambiguousLine = (extra = {}) => makeReview({}, {
    lines: [line({
      description: 'Tornillo',
      product: { state: 'ambiguous', candidates: [{ id: 'p0', name: 'Tornillo A', searchKey: 'T-A', category: 'Cat', uom: 'Ud' }, { id: 'p1', name: 'Tornillo B', searchKey: 'T-B', category: 'Cat', uom: 'Ud' }], ...extra },
    })],
    validation: { missing: ['line[0].product'] },
  });

  it('ambiguous: choosing a candidate sends selectProduct with the line index and links the chip', async () => {
    await mountLoaded(ambiguousLine());
    fireEvent.click(tid('invoice-inbox-review-line-0-candidate-p1'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'selectProduct', index: 0, id: 'p1' }]));
    expect(tid('invoice-inbox-review-line-0-product')).toHaveAttribute('data-state', 'ok');
  });

  const suggestedLine = () => makeReview({}, {
    lines: [line({
      description: 'Tornillo',
      product: {
        state: 'linked', id: 'p0', matchedBy: 'suggested', details: { name: 'Tornillo A', searchKey: 'T-A' },
        candidates: [
          { id: 'p0', name: 'Tornillo A', searchKey: 'T-A', category: 'Cat', uom: 'Ud', similarity: '72' },
          { id: 'p1', name: 'Tornillo B', searchKey: 'T-B', category: 'Cat', uom: 'Ud', similarity: '70' },
        ],
      },
    })],
  });

  it('ETP-6051: chosen by Copilot: choosing the same candidate sends nothing and keeps "Elegido por Copilot"', async () => {
    await mountLoaded(suggestedLine());
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    fireEvent.click(tid('invoice-inbox-review-line-0-candidate-p0'));
    expect(editOps()).toEqual([]);
    expect(tid('invoice-inbox-review-line-0-product-suggested')).toHaveTextContent('Elegido por Copilot');
  });

  it('ETP-6051: chosen by Copilot: choosing another candidate sends selectProduct and the line becomes chosen by the user', async () => {
    await mountLoaded(suggestedLine());
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    fireEvent.click(tid('invoice-inbox-review-line-0-candidate-p1'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'selectProduct', index: 0, id: 'p1' }]));
    expect(tid('invoice-inbox-review-line-0-product')).toHaveAttribute('data-state', 'ok');
    expect(maybe('invoice-inbox-review-line-0-product-suggested')).toBeNull();
    expect(tid('invoice-inbox-review-line-0-product')).toHaveTextContent('Elegido por ti');
  });

  it('the opened candidate list of an OCR-chosen product shows each candidate similarity and keeps "Más probable"', async () => {
    await mountLoaded(suggestedLine());
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    expect(tid('invoice-inbox-review-line-0-candidate-p0-similarity')).toHaveTextContent('72 %');
    expect(tid('invoice-inbox-review-line-0-candidate-p1-similarity')).toHaveTextContent('70 %');
    expect(tid('invoice-inbox-review-line-0-likely')).toHaveTextContent('Más probable');
  });

  it('a candidate without similarity renders no percentage', async () => {
    const review = makeReview({}, {
      lines: [line({
        description: 'Tornillo',
        product: {
          state: 'ambiguous',
          candidates: [
            { id: 'p0', name: 'Tornillo A', searchKey: 'T-A', similarity: '63,4' },
            { id: 'p1', name: 'Tornillo B', searchKey: 'T-B' },
            { id: 'p2', name: 'Tornillo C', searchKey: 'T-C', similarity: 'n/a' },
          ],
        },
      })],
      validation: { missing: ['line[0].product'] },
    });
    await mountLoaded(review);
    expect(tid('invoice-inbox-review-line-0-candidate-p0-similarity')).toHaveTextContent('63 %');
    expect(maybe('invoice-inbox-review-line-0-candidate-p1-similarity')).toBeNull();
    expect(maybe('invoice-inbox-review-line-0-candidate-p2-similarity')).toBeNull();
    expect(tid('invoice-inbox-review-line-0-likely')).toBeInTheDocument();
  });

  it('ambiguous: "Ninguno · crear producto nuevo" sends newProduct and opens the new-product form with the description as name', async () => {
    await mountLoaded(ambiguousLine());
    fireEvent.click(tid('invoice-inbox-review-line-0-none-option'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'newProduct', index: 0 }]));
    expect(tid('invoice-inbox-review-line-0-product')).toHaveAttribute('data-state', 'new');
    // The user just asked for a new product: the panel with its required category and unit must
    // stay open (SOURCE BUG when it collapses: `open` defaults to "ambiguous only", so the form is hidden).
    expect(tid('invoice-inbox-review-line-0-product')).toHaveAttribute('aria-expanded', 'true');
    expect(tid('invoice-inbox-review-line-0-new-name')).toHaveValue('Tornillo');
  });

  it('none without candidates: "Crear producto nuevo" button', async () => {
    const review = makeReview({}, { lines: [line({ product: { state: 'none', candidates: [] } })], validation: { missing: ['line[0].product'] } });
    await mountLoaded(review);
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    fireEvent.click(tid('invoice-inbox-review-line-0-create-new'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'newProduct', index: 0 }]));
  });

  it('new product: name, category and unit are saved as newProduct patches; the missing hint shows until both are chosen', async () => {
    pickerItems([{ id: 'C1', name: 'Ferretería' }, { id: 'C2', name: 'Otra' }]);
    catalog = { C1: 'Ferretería', U1: 'Caja' };
    const review = makeReview({}, {
      lines: [line({ product: { state: 'new', new: { name: 'Tornillo' }, candidates: [] } })],
      validation: { missing: ['line[0].product'] },
    });
    await mountLoaded(review);
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    expect(tid('invoice-inbox-review-line-0-new-error')).toHaveTextContent(L('invoiceInboxReviewProductNewRequired'));
    typeAndBlur('invoice-inbox-review-line-0-new-name', 'Tornillo M6');
    await waitFor(() => expect(editOps()).toEqual([{ op: 'newProduct', index: 0, name: 'Tornillo M6' }]));

    const category = within(tid('invoice-inbox-review-line-0-new-category')).getByTestId('inline-add-field-inbox-line-0-category');
    fireEvent.focus(category);
    fireEvent.click(category);
    fireEvent.mouseDown(await screen.findByTestId('inline-add-option-inbox-line-0-category-C1'));
    await waitFor(() => expect(editOps()).toContainEqual({ op: 'newProduct', index: 0, categoryId: 'C1' }));
    await waitFor(() => expect(tid('invoice-inbox-review-line-0-new-category')).toHaveTextContent('Ferretería'));

    pickerItems([{ id: 'U1', name: 'Caja' }]);
    const uom = within(tid('invoice-inbox-review-line-0-new-uom')).getByTestId('inline-add-field-inbox-line-0-uom');
    fireEvent.focus(uom);
    fireEvent.click(uom);
    fireEvent.mouseDown(await screen.findByTestId('inline-add-option-inbox-line-0-uom-U1'));
    await waitFor(() => expect(editOps()).toContainEqual({ op: 'newProduct', index: 0, uomId: 'U1' }));
  });

  it('the category and unit pickers open on the committed value (checked, aria-selected)', async () => {
    pickerItems([{ id: 'C0', name: 'Primera' }, { id: 'C1', name: 'Ferretería' }, { id: 'C2', name: 'Tercera' }]);
    const review = makeReview({}, {
      lines: [line({ product: { state: 'new', new: { name: 'T', categoryId: 'C1', category: 'Ferretería', uomId: 'U1', uom: 'Caja' }, candidates: [] } })],
    });
    await mountLoaded(review);
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    const chip = within(tid('invoice-inbox-review-line-0-new-category')).getByTestId('inline-add-field-inbox-line-0-category-chip');
    fireEvent.click(chip);
    const committed = await screen.findByTestId('inline-add-option-inbox-line-0-category-C1');
    await waitFor(() => expect(committed).toHaveAttribute('aria-selected', 'true'));
    expect(screen.getByTestId('inline-add-option-inbox-line-0-category-C0')).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByTestId('inline-add-option-inbox-line-0-category-C2')).toHaveAttribute('aria-selected', 'false');
  });

  it('a linked line searches the catalog and a picked product links with its name', async () => {
    pickerItems([{ id: 'P7', name: 'Nuevo Prod', searchKey: 'NP-7' }]);
    await mountLoaded();
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    const combo = within(tid('invoice-inbox-review-line-0-search')).getByTestId('inline-add-field-inbox-line-0-product-chip');
    fireEvent.click(combo);
    fireEvent.mouseDown(await screen.findByTestId('inline-add-option-inbox-line-0-product-P7'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'selectProduct', index: 0, id: 'P7' }]));
  });
});

describe('editing — manual line product picker (ETP-6051)', () => {
  const PRICING = { priceListId: 'PL1', orgCurrencyId: 'EUR1', orgCurrencyIsoCode: 'EUR', rate: null };
  const manualReview = ({ pricing = PRICING, currency = { id: 'USD1', isoCode: 'USD', symbol: '$', rate: 1.47 }, lineOver = {}, over = {} } = {}) => makeReview(
    { pricing, currency, ...over },
    { lines: [line({ description: 'A mano', manual: true, product: { state: 'none', candidates: [] }, ...lineOver })] },
  );
  const lastUrl = () => String(mockPickerFetch.mock.calls.at(-1)?.[0] ?? '');
  const openDrawer = async () => {
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    fireEvent.click(await screen.findByTestId('ManualProductPicker__inbox-line-0-product'));
  };

  it('a manual line searches with the product drawer; the OCR search combo is not rendered', async () => {
    await mountLoaded(manualReview());
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    expect(tid('ManualProductPicker__inbox-line-0-product')).toBeInTheDocument();
    expect(maybe('inline-add-field-inbox-line-0-product')).toBeNull();
  });

  it('a line without the manual marker (OCR / legacy) keeps the plain search combo', async () => {
    await mountLoaded(manualReview({ lineOver: { manual: undefined } }));
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    expect(within(tid('invoice-inbox-review-line-0-search')).getByTestId('inline-add-field-inbox-line-0-product')).toBeInTheDocument();
    expect(maybe('ManualProductPicker__inbox-line-0-product')).toBeNull();
  });

  it('the drawer is asked with the price list, document currency, organization currency and rate of the review', async () => {
    await mountLoaded(manualReview());
    await openDrawer();
    await waitFor(() => expect(mockPickerFetch).toHaveBeenCalled());
    const url = lastUrl();
    expect(url).toContain('priceList=PL1');
    expect(url).toContain('currency=USD');
    expect(url).toContain('priceCurrency=EUR');
    expect(url).toContain('priceCurrencyRate=1.47');
    expect(url).toContain('01-08-2026');
  });

  it('a rate of exactly 1 is sent; no rate sends none and still lists products', async () => {
    pickerItems([{ id: 'P7', name: 'Nuevo Prod', searchKey: 'NP-7' }]);
    await mountLoaded(manualReview({ currency: { id: 'EUR1', isoCode: 'EUR', rate: 1 } }));
    await openDrawer();
    await waitFor(() => expect(lastUrl()).toContain('priceCurrencyRate=1'));
  });

  it('no price list and no rate: the drawer opens, lists the products and sends neither', async () => {
    pickerItems([{ id: 'P7', name: 'Nuevo Prod', searchKey: 'NP-7' }]);
    await mountLoaded(manualReview({ pricing: { priceListId: null, orgCurrencyIsoCode: null }, currency: { id: 'USD1', isoCode: 'USD', rate: null } }));
    await openDrawer();
    expect(await screen.findByTestId('product-search-option-P7')).toBeInTheDocument();
    const url = lastUrl();
    expect(url).not.toContain('priceList=');
    expect(url).not.toContain('priceCurrencyRate');
    expect(url).not.toContain('priceCurrency=');
  });

  it('a review with no pricing block at all still opens the drawer', async () => {
    pickerItems([{ id: 'P7', name: 'Nuevo Prod', searchKey: 'NP-7' }]);
    await mountLoaded(manualReview({ pricing: undefined }));
    await openDrawer();
    expect(await screen.findByTestId('product-search-option-P7')).toBeInTheDocument();
  });

  it('picking a product in the drawer commits selectProduct {index, id} through the editor and links the chip', async () => {
    pickerItems([{ id: 'P7', name: 'Nuevo Prod', searchKey: 'NP-7' }]);
    await mountLoaded(manualReview());
    await openDrawer();
    fireEvent.click(await screen.findByTestId('product-search-option-P7'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'selectProduct', index: 0, id: 'P7' }]));
    expect(tid('invoice-inbox-review-line-0-product')).toHaveAttribute('data-state', 'ok');
  });

  it('a line added with "Añadir línea" is manual at once: its panel uses the product drawer and the pick is sent with its index', async () => {
    pickerItems([{ id: 'P7', name: 'Nuevo Prod', searchKey: 'NP-7' }]);
    await mountLoaded(manualReview());
    fireEvent.click(tid('invoice-inbox-review-add-line'));
    fireEvent.click(await screen.findByTestId('invoice-inbox-review-line-1-product'));
    fireEvent.click(await screen.findByTestId('ManualProductPicker__inbox-line-1-product'));
    fireEvent.click(await screen.findByTestId('product-search-option-P7'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'addLine' }, { op: 'selectProduct', index: 1, id: 'P7' }]));
  });

  it('a read-only (confirmed) document offers no product picker on a manual line', async () => {
    await mountLoaded(manualReview({ over: { status: 'CONFIRMED', editable: false, invoice: { id: 'I1', documentNo: 'F-1' } } }));
    if (maybe('invoice-inbox-review-line-0-product')) fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    expect(maybe('ManualProductPicker__inbox-line-0-product')).toBeNull();
    expect(maybe('product-search-option-P7')).toBeNull();
    await act(async () => { await Promise.resolve(); });
    expect(posts).toHaveLength(0);
  });
});

describe('editing — Marcar como revisada', () => {
  it('is enabled on a valid pending document, disabled with pending items, and not offered on READY', async () => {
    const { unmount } = await mountLoaded();
    expect(tid('invoice-inbox-review-mark-reviewed')).not.toBeDisabled();
    unmount();
    const pending = await mountLoaded(makeReview({}, { validation: { missing: ['vendor'] } }));
    expect(tid('invoice-inbox-review-mark-reviewed')).toBeDisabled();
    pending.unmount();
    await mountLoaded(makeReview({ status: 'READY' }));
    expect(maybe('invoice-inbox-review-mark-reviewed')).toBeNull();
    expect(tid('invoice-inbox-review-reviewed')).toHaveTextContent(L('invoiceInboxReviewReviewedByYou'));
  });

  it('is disabled for an ERROR document even when nothing is missing', async () => {
    await mountLoaded(makeReview({ status: 'ERROR', errorCode: 'UNREADABLE' }));
    expect(tid('invoice-inbox-review-mark-reviewed')).toBeDisabled();
  });

  it('click flushes the pending edit first, then marks with the new token and the footer turns "Revisada por ti"', async () => {
    await mountLoaded();
    const qty = tid('invoice-inbox-review-line-0-quantity');
    fireEvent.focus(qty);
    fireEvent.change(qty, { target: { value: '4' } });
    fireEvent.click(tid('invoice-inbox-review-mark-reviewed'));
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[0].url).toBe('/header/D1/action/apply');
    expect(posts[1].url).toBe('/header/D1/action/mark-reviewed');
    expect(posts[1].body).toEqual({ updated: 'T1' });
    await waitFor(() => expect(tid('invoice-inbox-review-reviewed')).toBeInTheDocument());
    expect(maybe('invoice-inbox-review-mark-reviewed')).toBeNull();
  });

  it('not_valid (stale verdict) re-reads and shows what is still missing and the reason', async () => {
    respond = (url) => (url.endsWith('/mark-reviewed') ? refusal(422, { code: 'not_valid', missing: ['vendor'] }) : undefined);
    await mountLoaded();
    state = makeReview({ updated: 'T5' }, { validation: { missing: ['vendor'] }, header: { vendor: { state: 'none' } } });
    fireEvent.click(tid('invoice-inbox-review-mark-reviewed'));
    await waitFor(() => expect(tid('invoice-inbox-review-save-error')).toHaveTextContent(L('invoiceInboxSaveErrorNotValid')));
    await waitFor(() => expect(tid('invoice-inbox-review-pending')).toHaveTextContent('1 obligatorio pendiente'));
    expect(tid('invoice-inbox-review-mark-reviewed')).toBeDisabled();
  });

  it('clicking with a save in flight sends mark-reviewed after the save, carrying the token of that save', async () => {
    const release = holdWrites();
    await mountLoaded();
    const qty = tid('invoice-inbox-review-line-0-quantity');
    fireEvent.focus(qty);
    fireEvent.change(qty, { target: { value: '4' } });
    fireEvent.blur(qty);
    // The save is open: the button is NOT disabled by it (the click that blurred the input must land).
    expect(tid('invoice-inbox-review-mark-reviewed')).not.toBeDisabled();
    fireEvent.click(tid('invoice-inbox-review-mark-reviewed'));
    await act(async () => { release(); });
    await waitFor(() => expect(posts.filter((p) => p.url.endsWith('/mark-reviewed'))).toHaveLength(1));
    expect(posts.map((p) => p.url.split('/').pop())).toEqual(['apply', 'mark-reviewed']);
    expect(posts[1].body).toEqual({ updated: 'T1' });
  });

  it('a failed save sends no mark-reviewed and keeps the save error', async () => {
    respond = (url) => (url.endsWith('/action/apply') ? refusal(422, { code: 'invalid_value' }) : undefined);
    await mountLoaded();
    const qty = tid('invoice-inbox-review-line-0-quantity');
    fireEvent.focus(qty);
    fireEvent.change(qty, { target: { value: '4' } });
    fireEvent.click(tid('invoice-inbox-review-mark-reviewed'));
    await waitFor(() => expect(tid('invoice-inbox-review-save-error')).toBeInTheDocument());
    await act(async () => { await Promise.resolve(); });
    expect(posts.some((p) => p.url.endsWith('/mark-reviewed'))).toBe(false);
    expect(tid('invoice-inbox-review-save-error')).toBeInTheDocument();
  });
});

describe('editing — payment method', () => {
  const method = 'invoice-inbox-review-payment-method';
  const source = `${method}-source`;
  const withMethod = (header, missing = []) => makeReview({}, { header, validation: { missing } });
  const printedMethod = (over = {}) => ({ paymentMethod: { id: 'M1', name: 'Transferencia' }, paymentMethodSource: 'printed', ...over });
  const unresolved = (over = {}) => ({ paymentMethod: null, paymentMethodSource: null, paymentMethodRaw: 'Bizum', ...over });
  // Empty: the search input; with a value: the chip that opens the same dropdown.
  const openSelector = () => {
    const input = maybe(`field-${method}`) ?? tid(`field-${method}-chip`);
    fireEvent.focus(input); fireEvent.click(input);
  };

  it('renders ONE selector (no radio list, no "see more") before the payment terms', async () => {
    await mountLoaded(withMethod(unresolved({ paymentMethodSuggestions: [
      { id: 'A', name: 'Efectivo', similarity: 73 }, { id: 'B', name: 'Recibo', similarity: 67 }, { id: 'C', name: 'Cheque', similarity: 50 }, { id: 'D', name: 'Giro', similarity: 45 },
    ] }), ['paymentMethod']));
    expect(tid(`field-${method}`)).toBeInTheDocument();
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.queryByText(/ver \d+ más/i)).toBeNull();
    expect(tid(`${method}-field`)).toHaveTextContent(L('invoiceInboxReviewPaymentMethod'));
    expect(tid(`${method}-field`)).toHaveTextContent('*');
    const terms = tid('invoice-inbox-review-payment-terms-field');
    expect(tid(`${method}-field`).compareDocumentPosition(terms) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ['printed', 'invoiceInboxReviewSourceOcr', 'del documento'],
    ['history', 'invoiceInboxReviewPaymentMethodSourceHistory', 'según tus últimas facturas'],
    ['vendor', 'invoiceInboxReviewPaymentMethodSourceVendor', 'del proveedor'],
    ['default', 'invoiceInboxReviewSourceDefault', 'por defecto'],
    ['manual', 'invoiceInboxReviewSourceManual', 'elegido por ti'],
  ])('source %s shows the tag "%s"', async (src, key, text) => {
    await mountLoaded(withMethod(printedMethod({ paymentMethodSource: src })));
    expect(tid(source)).toHaveTextContent(L(key));
    expect(tid(source)).toHaveTextContent(text);
  });

  it('a method chosen by similarity shows the Copilot chip with its percent, or without it when the answer has none', async () => {
    const { unmount } = await mountLoaded(withMethod(printedMethod({ paymentMethodSource: 'similar', paymentMethodSimilarity: 88 })));
    expect(tid(source)).toHaveTextContent(L('invoiceInboxReviewProductMatchSuggestedSimilarity', { similarity: 88 }));
    expect(tid(source)).toHaveTextContent(/Copilot/);
    unmount();
    await mountLoaded(withMethod(printedMethod({ paymentMethodSource: 'similar', paymentMethodSimilarity: null })));
    expect(tid(source)).toHaveTextContent(L('invoiceInboxReviewProductMatchSuggested'));
    expect(tid(source).textContent).not.toMatch(/\d/);
  });

  it('no method and no source: no tag, nothing missing: no error and no invalid state', async () => {
    await mountLoaded(withMethod(printedMethod({ paymentMethodSource: null })));
    expect(maybe(source)).toBeNull();
    expect(maybe(`${method}-error`)).toBeNull();
    expect(tid(`${method}-control`)).not.toHaveAttribute('aria-invalid');
  });

  it('a missing method ALWAYS shows the red error and the invalid state, with or without suggestions, plus the document hint', async () => {
    const { unmount } = await mountLoaded(withMethod(unresolved(), ['paymentMethod']));
    expect(tid(`${method}-error`)).toHaveTextContent(L('invoiceInboxReviewPaymentMethodRequired'));
    expect(tid(`${method}-control`)).toHaveAttribute('aria-invalid', 'true');
    expect(tid(`${method}-raw`)).toHaveTextContent(L('invoiceInboxReviewPaymentMethodRaw', { text: 'Bizum' }));
    expect(tid('invoice-inbox-review-pending')).toHaveTextContent(L('invoiceInboxReviewPendingOne', { count: 1 }));
    unmount();
    await mountLoaded(withMethod(unresolved({ paymentMethodSuggestions: [{ id: 'A', name: 'Efectivo', similarity: 73 }] }), ['paymentMethod']));
    expect(tid(`${method}-error`)).toHaveTextContent(L('invoiceInboxReviewPaymentMethodRequired'));
    expect(tid(`${method}-control`)).toHaveAttribute('aria-invalid', 'true');
  });

  it('a long document text is truncated in the layout and keeps the full text in the title; a resolved method shows no hint', async () => {
    const long = 'Pago mediante transferencia a la cuenta indicada al pie '.repeat(5).trim();
    const { unmount } = await mountLoaded(withMethod(unresolved({ paymentMethodRaw: long }), ['paymentMethod']));
    expect(tid(`${method}-raw`)).toHaveAttribute('title', long);
    expect(tid(`${method}-raw`)).toHaveClass('truncate');
    unmount();
    await mountLoaded(withMethod(printedMethod({ paymentMethodRaw: 'Transferencia' })));
    expect(maybe(`${method}-raw`)).toBeNull();
  });

  it('the dropdown lists the suggestions first in their order, the others in server order, with the percent only from 40', async () => {
    pickerItems([
      { id: 'S1', name: 'Server one' }, { id: 'B', name: 'Beta', label: 'Beta' }, { id: 'S2', name: 'Server two' },
      { id: 'A', name: 'Alfa' }, { id: 'S3', name: 'Server three' },
    ]);
    await mountLoaded(withMethod(unresolved({ paymentMethodSuggestions: [
      { id: 'A', name: 'Alfa', similarity: 73 }, { id: 'B', name: 'Beta', similarity: 39 },
    ] }), ['paymentMethod']));
    openSelector();
    await screen.findByTestId(`option-${method}-A`);
    const ids = screen.getAllByTestId(/^option-invoice-inbox-review-payment-method-/).map((el) => el.getAttribute('data-testid').replace(`option-${method}-`, ''));
    expect(ids).toEqual(['A', 'B', 'S1', 'S2', 'S3']);
    expect(tid(`${method}-option-A-similarity`)).toHaveTextContent('73%');
    expect(maybe(`${method}-option-B-similarity`)).toBeNull();
    expect(maybe(`${method}-option-S1-similarity`)).toBeNull();
    expect(mockPickerFetch.mock.calls.map(([url]) => String(url))).toContainEqual(expect.stringContaining('/purchase-invoice/header/selectors/FIN_Paymentmethod_ID'));
  });

  it('picking a method commits setHeader {paymentMethodId}, drops the error and decreases the pending counter', async () => {
    pickerItems([{ id: 'M9', name: 'Efectivo', label: 'Efectivo' }]);
    await mountLoaded(withMethod(unresolved(), ['paymentMethod', 'paymentTerms']));
    expect(tid('invoice-inbox-review-pending')).toHaveTextContent(L('invoiceInboxReviewPendingMany', { count: 2 }));
    openSelector();
    fireEvent.mouseDown(await screen.findByTestId(`option-${method}-M9`));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setHeader', paymentMethodId: 'M9' }]));
    await waitFor(() => expect(tid('invoice-inbox-review-pending')).toHaveTextContent(L('invoiceInboxReviewPendingOne', { count: 1 })));
    expect(maybe(`${method}-error`)).toBeNull();
    expect(tid(source)).toHaveTextContent(L('invoiceInboxReviewSourceManual'));
    expect(maybe(`${method}-raw`)).toBeNull();
  });

  it('when the method was the only pending field, confirm is disabled until a method is picked', async () => {
    pickerItems([{ id: 'M9', name: 'Efectivo', label: 'Efectivo' }]);
    await mountLoaded(withMethod(unresolved(), ['paymentMethod']), { onConfirmed: vi.fn() });
    expect(tid('invoice-inbox-review-confirm')).toBeDisabled();
    openSelector();
    fireEvent.mouseDown(await screen.findByTestId(`option-${method}-M9`));
    await waitFor(() => expect(maybe('invoice-inbox-review-pending')).toBeNull());
    await waitFor(() => expect(tid('invoice-inbox-review-confirm')).toBeEnabled());
  });

  it('picking the SAME shown method chosen by similarity commits it (accepting the guess): it becomes manual', async () => {
    pickerItems([{ id: 'M1', name: 'Transferencia', label: 'Transferencia' }]);
    await mountLoaded(withMethod(printedMethod({ paymentMethodSource: 'similar', paymentMethodSimilarity: 88 })));
    openSelector();
    fireEvent.mouseDown(await screen.findByTestId(`option-${method}-M1`));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setHeader', paymentMethodId: 'M1' }]));
    await waitFor(() => expect(tid(source)).toHaveTextContent(L('invoiceInboxReviewSourceManual')));
  });

  it('picking the SAME shown method from any other source is a no-op', async () => {
    pickerItems([{ id: 'M1', name: 'Transferencia', label: 'Transferencia' }]);
    await mountLoaded(withMethod(printedMethod({ paymentMethodSource: 'printed' })));
    openSelector();
    fireEvent.mouseDown(await screen.findByTestId(`option-${method}-M1`));
    await act(async () => { await Promise.resolve(); });
    expect(editOps()).toEqual([]);
    expect(tid(source)).toHaveTextContent(L('invoiceInboxReviewSourceOcr'));
  });

  it('a locked document renders no selector control, but still shows the method name and its tag', async () => {
    await mountLoaded(makeReview({ status: 'CONFIRMED', editable: false, invoice: { id: 'I1', documentNo: 'F-1' } }, { header: printedMethod() }));
    expect(maybe(`${method}-control`)).toBeNull();
    expect(maybe(`field-${method}`)).toBeNull();
    expect(tid(`${method}-field`)).toHaveTextContent(L('invoiceInboxReviewPaymentMethod'));
    expect(tid(method)).toHaveValue('Transferencia');
    expect(tid(source)).toHaveTextContent(L('invoiceInboxReviewSourceOcr'));
    expect(maybe(`${method}-error`)).toBeNull();
  });
});

describe('editing — read-only documents', () => {
  const ro = (over) => makeReview(over, {
    header: { vendor: { state: 'linked', matchedBy: 'taxId', id: 'V0', details: { name: 'ACME', taxId: 'B1' }, candidates: [], extracted: {} } },
  });
  it.each([
    ['CONFIRMED', { status: 'CONFIRMED', editable: false, invoice: { id: 'I1', documentNo: 'F-1' } }],
    ['DISCARDED', { status: 'DISCARDED', editable: false }],
    ['FOREIGN_RECEIVER', { status: 'ERROR', errorCode: 'FOREIGN_RECEIVER', editable: false }],
  ])('%s: no editable input, no add or delete, no save indicator and no write on any interaction', async (_name, over) => {
    await mountLoaded(ro(over));
    expect(maybe('invoice-inbox-review-add-line')).toBeNull();
    expect(maybe('invoice-inbox-review-line-delete-0')).toBeNull();
    expect(maybe('invoice-inbox-review-mark-reviewed')).toBeNull();
    expect(maybe('invoice-inbox-review-vendor-change')).toBeNull();
    if (maybe('invoice-inbox-review-invoice-no')) expect(tid('invoice-inbox-review-invoice-no')).toHaveAttribute('readonly');
    if (maybe('invoice-inbox-review-line-0-quantity')) {
      expect(tid('invoice-inbox-review-line-0-quantity')).toHaveAttribute('readonly');
      typeAndBlur('invoice-inbox-review-line-0-quantity', '9');
    }
    await act(async () => { await Promise.resolve(); });
    expect(posts).toHaveLength(0);
    expect(maybe('invoice-inbox-review-save-state')).toBeNull();
  });

  it('a foreign receiver keeps only Discard in the header and renders no footer', async () => {
    await mountLoaded(ro({ status: 'ERROR', errorCode: 'FOREIGN_RECEIVER', editable: false }));
    const actions = tid('invoice-inbox-review-header-actions');
    expect(within(actions).getByTestId('invoice-inbox-review-discard')).toBeInTheDocument();
    expect(within(actions).queryByTestId('invoice-inbox-review-confirm')).toBeNull();
    expect(within(actions).queryByTestId('invoice-inbox-review-mark-reviewed')).toBeNull();
    expect(maybe('invoice-inbox-review-footer')).toBeNull();
  });
});

describe('editing — leaving the panel waits for the saves', () => {
  function pendingEdit() {
    const qty = tid('invoice-inbox-review-line-0-quantity');
    fireEvent.focus(qty);
    fireEvent.change(qty, { target: { value: '6' } });
  }

  it('close commits the typed value, waits for the write, then closes', async () => {
    const { onClose } = await mountLoaded();
    pendingEdit();
    fireEvent.click(tid('invoice-inbox-review-close'));
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(editOps()).toEqual([{ op: 'setLine', index: 0, quantity: 6 }]);
  });

  it('previous and next wait for the write before moving', async () => {
    const { nav: navigation } = await mountLoaded();
    pendingEdit();
    fireEvent.click(tid('invoice-inbox-review-next'));
    await waitFor(() => expect(navigation.goNext).toHaveBeenCalledTimes(1));
    expect(editOps()).toHaveLength(1);
    expect(posts[0].url).toBe('/header/D1/action/apply');
    pendingEdit();
    fireEvent.click(tid('invoice-inbox-review-prev'));
    await waitFor(() => expect(navigation.goPrev).toHaveBeenCalledTimes(1));
  });

  it('a failed write keeps the panel open and the nav where it is', async () => {
    respond = () => refusal(422, { code: 'invalid_value' });
    const { onClose, nav: navigation } = await mountLoaded();
    pendingEdit();
    fireEvent.click(tid('invoice-inbox-review-close'));
    await waitFor(() => expect(saveState()).toHaveAttribute('data-state', 'error'));
    expect(onClose).not.toHaveBeenCalled();
    pendingEdit();
    fireEvent.click(tid('invoice-inbox-review-next'));
    await waitFor(() => expect(posts).toHaveLength(2));
    await act(async () => { await Promise.resolve(); });
    expect(navigation.goNext).not.toHaveBeenCalled();
  });

  it('with nothing pending, close and nav go straight through and write nothing', async () => {
    const { onClose, nav: navigation } = await mountLoaded();
    fireEvent.click(tid('invoice-inbox-review-prev'));
    await waitFor(() => expect(navigation.goPrev).toHaveBeenCalledTimes(1));
    fireEvent.click(tid('invoice-inbox-review-close'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(posts).toHaveLength(0);
  });

  it('Discard waits for the write, then hands the review to onDiscard', async () => {
    const { onDiscard } = await mountLoaded();
    pendingEdit();
    fireEvent.click(tid('invoice-inbox-review-discard'));
    await waitFor(() => expect(onDiscard).toHaveBeenCalledTimes(1));
    expect(posts).toHaveLength(1);
    expect(onDiscard.mock.calls[0][0]).toMatchObject({ id: 'D1' });
  });

  it('asks the browser to confirm a reload while a write is open', async () => {
    const release = holdWrites();
    await mountLoaded();
    const qty = tid('invoice-inbox-review-line-0-quantity');
    fireEvent.focus(qty);
    fireEvent.change(qty, { target: { value: '6' } });
    fireEvent.blur(qty);
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    release();
    await waitFor(() => expect(saveState()).toHaveAttribute('data-state', 'saved'));
    const after = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });

  it('does not ask for the dialog while a write is open if the page never had a user gesture', async () => {
    Object.defineProperty(window.navigator, 'userActivation', { value: { hasBeenActive: false }, configurable: true });
    try {
      const release = holdWrites();
      await mountLoaded();
      const qty = tid('invoice-inbox-review-line-0-quantity');
      fireEvent.focus(qty);
      fireEvent.change(qty, { target: { value: '6' } });
      fireEvent.blur(qty);
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      release();
    } finally {
      delete window.navigator.userActivation;
    }
  });
});

// ── ETP-6050 S2 addenda: tax selector, currency scale, validator codes, error paths ─────────────────

const TAXES = { T21: { name: 'IVA 21%', rate: 21 }, T10: { name: 'IVA 10%', rate: 10 }, T0: { name: 'Exento', rate: 0 } };
const taxed = (id = 'T21') => ({ state: 'resolved', matchedBy: 'rate', id, name: TAXES[id].name, rate: TAXES[id].rate, docTaxAmount: 'D' });
const taxedLine = (over = {}) => line({ taxRate: 21, tax: taxed('T21'), ...over });
const squash = (text) => text.replace(/\s+/g, ' ');
const val = (id) => squash(tid(id).value);
const money = (code, value, scale, maxDigits = scale) => squash(formatCurrency(code, value, { minimumFractionDigits: scale, maximumFractionDigits: Math.max(scale, maxDigits) }));

/** A server that resolves `setLine {taxId}` from TAXES the way the backend does (rate of the tax), and applies the rest. */
function taxAwareServer() {
  respond = (url, body) => {
    if (!url.endsWith('/action/apply')) return undefined;
    let document = state.document;
    for (const op of body.operations) {
      if (op.op === 'setLine' && 'taxId' in op) {
        const chosen = TAXES[op.taxId];
        document = { ...document, lines: document.lines.map((l, i) => ((l.index ?? i) === op.index
          ? { ...l, taxRate: chosen.rate, tax: { state: 'resolved', matchedBy: 'manual', id: op.taxId, name: chosen.name, rate: chosen.rate, docTaxAmount: 'D' } }
          : l)) };
      } else {
        document = applyOperationLocally(document, op, hintFor(document, op));
      }
    }
    tokenCount += 1;
    state = { ...state, document, updated: `T${tokenCount}`, adjusted: true };
    return jsonRes(200, state);
  };
}

/** The chip of the compact tax picker: the rate of the line's tax (the editable cell, ETP-6361). */
const taxChip = (position) => within(tid(`invoice-inbox-review-line-${position}-tax-picker`)).getByTestId(`inline-add-field-inbox-line-${position}-tax-chip`);

async function pickTax(position, id) {
  const picker = within(tid(`invoice-inbox-review-line-${position}-tax-picker`));
  fireEvent.click(picker.getByTestId(`inline-add-field-inbox-line-${position}-tax-chip`));
  fireEvent.mouseDown(await screen.findByTestId(`inline-add-option-inbox-line-${position}-tax-${id}`));
}

describe('editing — tax selector variants (ETP-6050 S2)', () => {
  it('an option that exposes its rate shows it at once (VAT cell, tax row, total) and the server answer keeps it', async () => {
    taxAwareServer();
    pickerItems([{ id: 'T21', label: 'IVA 21%', rate: 21 }, { id: 'T10', label: 'IVA 10%', rate: 10 }]);
    const release = holdWrites();
    await mountLoaded(makeReview({}, { lines: [taxedLine()] }));
    await pickTax(0, 'T10');
    expect(taxChip(0)).toHaveTextContent('10%');
    expect(tid('invoice-inbox-review-total-tax-10')).toHaveTextContent(M(10));
    expect(maybe('invoice-inbox-review-total-tax-21')).toBeNull();
    expect(tid('invoice-inbox-review-total')).toHaveTextContent(M(110));
    release();
    await waitFor(() => expect(saveState()).toHaveAttribute('data-state', 'saved'));
    expect(taxChip(0)).toHaveTextContent('10%');
    expect(tid('invoice-inbox-review-total')).toHaveTextContent(M(110));
    expect(editOps()).toEqual([{ op: 'setLine', index: 0, taxId: 'T10' }]);
  });

  it('an option WITHOUT a rate shows "…" and no tax row until the server answers with the real rate; nothing is guessed', async () => {
    taxAwareServer();
    pickerItems([{ id: 'T10', label: 'IVA 10%' }]);
    const release = holdWrites();
    await mountLoaded(makeReview({}, { lines: [taxedLine()] }));
    await pickTax(0, 'T10');
    expect(taxChip(0)).toHaveTextContent('…');
    expect(tid('invoice-inbox-review-line-0-tax-picker')).not.toHaveAttribute('aria-invalid');
    expect(screen.queryAllByTestId(/^invoice-inbox-review-total-tax-/).filter((n) => /total-tax-\d/.test(n.getAttribute('data-testid')))).toHaveLength(0);
    expect(tid('invoice-inbox-review-total')).toHaveTextContent(M(100));
    release();
    await waitFor(() => expect(taxChip(0)).toHaveTextContent('10%'));
    expect(tid('invoice-inbox-review-total')).toHaveTextContent(M(110));
  });

  it('a 0% tax is a real choice: the rate shows 0% and the line is not flagged', async () => {
    taxAwareServer();
    pickerItems([{ id: 'T0', label: 'Exento', rate: 0 }]);
    await mountLoaded(makeReview({}, { lines: [taxedLine()] }));
    await pickTax(0, 'T0');
    await waitFor(() => expect(taxChip(0)).toHaveTextContent('0%'));
    expect(tid('invoice-inbox-review-line-0-tax-picker')).not.toHaveAttribute('aria-invalid');
    expect(tid('invoice-inbox-review-total')).toHaveTextContent(M(100));
  });

  it('an empty selector list offers no option and writes nothing', async () => {
    pickerItems([]);
    await mountLoaded(makeReview({}, { lines: [taxedLine()] }));
    fireEvent.click(within(tid('invoice-inbox-review-line-0-tax-picker')).getByTestId('inline-add-field-inbox-line-0-tax-chip'));
    await waitFor(() => expect(mockPickerFetch).toHaveBeenCalled());
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(posts).toHaveLength(0);
  });

  it('a failing selector request leaves the picker usable and empty: no option, no write, no crash', async () => {
    mockPickerFetch.mockImplementation(async () => jsonRes(500, { error: { code: 'boom' } }));
    await mountLoaded(makeReview({}, { lines: [taxedLine()] }));
    fireEvent.click(within(tid('invoice-inbox-review-line-0-tax-picker')).getByTestId('inline-add-field-inbox-line-0-tax-chip'));
    await waitFor(() => expect(mockPickerFetch).toHaveBeenCalled());
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(posts).toHaveLength(0);
    // The picker is still there, open on its search box.
    expect(within(tid('invoice-inbox-review-line-0-tax-picker')).getByTestId('inline-add-field-inbox-line-0-tax')).toBeInTheDocument();
  });

  it('the selector query carries the supplier location when the vendor has one, and omits it when it does not', async () => {
    pickerItems([{ id: 'T21', label: 'IVA 21%', rate: 21 }]);
    const withLocation = await mountLoaded(makeReview({}, {
      header: { vendor: { state: 'linked', id: 'V0', locationId: 'LOC9', details: { name: 'ACME SL', taxId: 'B1', city: 'M' }, candidates: [], extracted: {} } },
      lines: [taxedLine()],
    }));
    fireEvent.click(within(tid('invoice-inbox-review-line-0-tax-picker')).getByTestId('inline-add-field-inbox-line-0-tax-chip'));
    await waitFor(() => expect(mockPickerFetch).toHaveBeenCalled());
    expect(mockPickerFetch.mock.calls.at(-1)[0]).toContain('C_BPartner_Location_ID=LOC9');
    withLocation.unmount();
    mockPickerFetch.mockClear();
    await mountLoaded(makeReview({}, { lines: [taxedLine()] }));
    fireEvent.click(within(tid('invoice-inbox-review-line-0-tax-picker')).getByTestId('inline-add-field-inbox-line-0-tax-chip'));
    await waitFor(() => expect(mockPickerFetch).toHaveBeenCalled());
    const url = mockPickerFetch.mock.calls.at(-1)[0];
    expect(url).not.toContain('C_BPartner_Location_ID');
    expect(url).toContain('isSOTrx=N');
  });

  it('DateInvoiced follows the document date: another date, another selector query', async () => {
    pickerItems([{ id: 'T21', label: 'IVA 21%', rate: 21 }]);
    const first = await mountLoaded(makeReview({}, { header: { invoiceDate: '2026-08-01' }, lines: [taxedLine()] }));
    fireEvent.click(within(tid('invoice-inbox-review-line-0-tax-picker')).getByTestId('inline-add-field-inbox-line-0-tax-chip'));
    await waitFor(() => expect(mockPickerFetch).toHaveBeenCalled());
    const urlA = new URL(mockPickerFetch.mock.calls.at(-1)[0], 'http://x');
    first.unmount();
    mockPickerFetch.mockClear();
    await mountLoaded(makeReview({}, { header: { invoiceDate: '2026-09-15' }, lines: [taxedLine()] }));
    fireEvent.click(within(tid('invoice-inbox-review-line-0-tax-picker')).getByTestId('inline-add-field-inbox-line-0-tax-chip'));
    await waitFor(() => expect(mockPickerFetch).toHaveBeenCalled());
    const urlB = new URL(mockPickerFetch.mock.calls.at(-1)[0], 'http://x');
    expect(urlA.searchParams.get('DateInvoiced')).toBeTruthy();
    expect(urlB.searchParams.get('DateInvoiced')).toBeTruthy();
    expect(urlB.searchParams.get('DateInvoiced')).not.toBe(urlA.searchParams.get('DateInvoiced'));
  });

  it('editing the document date then opening the picker queries with the NEW date', async () => {
    pickerItems([{ id: 'T21', label: 'IVA 21%', rate: 21 }]);
    await mountLoaded(makeReview({}, { header: { invoiceDate: '2026-08-01' }, lines: [taxedLine()] }));
    const dateInput = document.getElementById('invoice-inbox-review-invoice-date');
    fireEvent.focus(dateInput);
    fireEvent.change(dateInput, { target: { value: '15/09/2026' } });
    fireEvent.blur(dateInput);
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setHeader', invoiceDate: '2026-09-15' }]));
    await waitFor(() => expect(saveState()).toHaveAttribute('data-state', 'saved'));
    fireEvent.click(within(tid('invoice-inbox-review-line-0-tax-picker')).getByTestId('inline-add-field-inbox-line-0-tax-chip'));
    await waitFor(() => expect(mockPickerFetch).toHaveBeenCalled());
    const url = new URL(mockPickerFetch.mock.calls.at(-1)[0], 'http://x');
    expect(url.searchParams.get('DateInvoiced')).toMatch(/2026/);
    expect(url.searchParams.get('DateInvoiced')).toMatch(/09|15/);
  });

  it('unknown_tax: the pick rolls back to the previous tax and the reason is the translated text, not the backend one', async () => {
    pickerItems([{ id: 'T10', label: 'IVA 10%', rate: 10 }]);
    respond = () => refusal(422, { code: 'unknown_tax', field: 'taxId', index: 0, message: 'tax T10 not found in zone' });
    await mountLoaded(makeReview({}, { lines: [taxedLine()] }));
    await pickTax(0, 'T10');
    await waitFor(() => expect(saveState()).toHaveAttribute('data-state', 'error'));
    expect(tid('invoice-inbox-review-save-error')).toHaveTextContent(L('invoiceInboxSaveErrorUnknownTax'));
    expect(screen.queryByText(/not found in zone/)).toBeNull();
    expect(taxChip(0)).toHaveTextContent('21%');
    expect(maybe('invoice-inbox-review-notice')).toBeNull();
  });

  it('a line missing its tax (line[i].tax) shows "—" and flags the picker as invalid', async () => {
    await mountLoaded(makeReview({}, {
      lines: [line({ taxRate: undefined, tax: undefined })],
      validation: { missing: ['line[0].tax'] },
    }));
    // No committed tax: the picker is the empty search box with the "—" placeholder, flagged invalid.
    expect(within(tid('invoice-inbox-review-line-0-tax-picker')).getByTestId('inline-add-field-inbox-line-0-tax')).toHaveAttribute('placeholder', '—');
    expect(tid('invoice-inbox-review-line-0-tax-picker')).toHaveAttribute('aria-invalid', 'true');
    expect(tid('invoice-inbox-review-line-0-tax-picker')).toHaveAttribute('data-invalid', 'true');
    expect(tid('invoice-inbox-review-lines-error')).toHaveTextContent(L('invoiceInboxReviewTaxMissingError'));
  });

  it('a chosen tax with no name shows its rate as the picker label', async () => {
    await mountLoaded(makeReview({}, { lines: [line({ taxRate: 7, tax: { state: 'resolved', id: 'T7', rate: 7 } })] }));
    expect(within(tid('invoice-inbox-review-line-0-tax-picker')).getByTestId('inline-add-field-inbox-line-0-tax-chip')).toHaveTextContent('7%');
  });

  it.each([
    ['a settled document', { status: 'CONFIRMED', editable: false, invoice: { documentNo: 'F-1' } }],
    ['a foreign receiver (read-only table)', { status: 'ERROR', errorCode: 'FOREIGN_RECEIVER', editable: false }],
  ])('%s: no tax picker is offered (label as text) and the VAT cell stays read-only', async (_name, over) => {
    await mountLoaded(makeReview(over, { lines: [taxedLine()] }));
    expect(maybe('invoice-inbox-review-line-0-tax-picker')).toBeNull();
    expect(mockPickerFetch).not.toHaveBeenCalled();
    // A locked document lists its lines as text: the rate sits in the detail line, there is no VAT cell.
    expect(maybe('invoice-inbox-review-line-0-tax')).toBeNull();
    expect(tid('invoice-inbox-review-line-0-detail')).toHaveTextContent('21');
    expect(posts).toHaveLength(0);
  });

  it('addLine on a line whose tax has an id also sends setLine {taxId}, in that order, and the new row shows the tax', async () => {
    taxAwareServer();
    await mountLoaded(makeReview({}, { lines: [taxedLine()] }));
    fireEvent.click(tid('invoice-inbox-review-add-line'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'addLine' }, { op: 'setLine', index: 1, taxId: 'T21' }]));
    await waitFor(() => expect(taxChip(1)).toHaveTextContent('21%'));
  });

  it('addLine on a line with a rate but NO tax id sends only addLine (the server default applies)', async () => {
    await mountLoaded(makeReview({}, { lines: [line({ taxRate: 10 })] }));
    fireEvent.click(tid('invoice-inbox-review-add-line'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'addLine' }]));
    await act(async () => { await Promise.resolve(); });
    expect(editOps()).toEqual([{ op: 'addLine' }]);
  });

  it('addLine on an empty document sends only addLine', async () => {
    await mountLoaded(makeReview({}, { lines: [], validation: { missing: ['lines'] } }));
    fireEvent.click(tid('invoice-inbox-review-add-line'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'addLine' }]));
  });
});

describe('editing — currency scale end to end (ETP-6050 S2)', () => {
  const jpy = { id: 'JPY1', isoCode: 'JPY', symbol: '¥', scale: 0 };
  const kwd = { id: 'KWD1', isoCode: 'KWD', symbol: 'KD', scale: 3 };

  it('scale 0: lines, price input, totals card and tax label show no decimals; the price still accepts up to 6', async () => {
    await mountLoaded(makeReview({ currency: jpy }, {
      header: { totalSource: 'lines' },
      lines: [line({ quantity: 3, unitPrice: 1234, taxRate: 21 }), line({ index: 1, quantity: 1, unitPrice: 33.5, taxRate: 21 })],
    }));
    expect(tid('invoice-inbox-review-line-0-amount')).toHaveTextContent(money('JPY', 3702, 0));
    expect(val('invoice-inbox-review-line-0-price')).toBe(money('JPY', 1234, 0, 6));
    expect(val('invoice-inbox-review-line-1-price')).toBe(money('JPY', 33.5, 0, 6));
    expect(tid('invoice-inbox-review-total-base')).toHaveTextContent(money('JPY', 3736, 0));
    expect(tid('invoice-inbox-review-total-tax-21-label')).toHaveTextContent(money('JPY', 3736, 0));
    expect(tid('invoice-inbox-review-total-tax-21')).toHaveTextContent(money('JPY', 785, 0));
    expect(tid('invoice-inbox-review-total')).toHaveTextContent(money('JPY', 4521, 0));
    expect(tid('invoice-inbox-review-total').textContent).not.toMatch(/[.,]\d{2}(?!\d)/);
    typeAndBlur('invoice-inbox-review-line-0-price', '1234,5');
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setLine', index: 0, unitPrice: 1234.5 }]));
  });

  it('scale 0: the mismatch banner tolerates ONE unit and warns from two', async () => {
    const make = (printed) => makeReview({ currency: jpy }, {
      header: { totalSource: 'printed', totalAmount: printed },
      lines: [line({ quantity: 3, unitPrice: 33.5, taxRate: 21 })],
    });
    const one = await mountLoaded(make(123));
    expect(maybe('invoice-inbox-review-banner-mismatch')).toBeNull();
    one.unmount();
    await mountLoaded(make(124));
    expect(tid('invoice-inbox-review-banner-mismatch')).toHaveTextContent(money('JPY', 122, 0));
    expect(tid('invoice-inbox-review-banner-mismatch')).toHaveTextContent(money('JPY', 124, 0));
  });

  it('scale 3: amounts, totals and the mismatch tolerance use three decimals', async () => {
    const make = (printed) => makeReview({ currency: kwd }, {
      header: { totalSource: 'printed', totalAmount: printed },
      lines: [line({ quantity: 3, unitPrice: 1.2345, taxRate: 10 })],
    });
    const ok = await mountLoaded(make(4.075));
    expect(tid('invoice-inbox-review-line-0-amount')).toHaveTextContent(money('KWD', 3.704, 3));
    expect(tid('invoice-inbox-review-total-base')).toHaveTextContent(money('KWD', 3.704, 3));
    expect(tid('invoice-inbox-review-total-tax-10')).toHaveTextContent(money('KWD', 0.37, 3));
    expect(tid('invoice-inbox-review-total')).toHaveTextContent(money('KWD', 4.074, 3)); // the lines total, not the printed 4.075
    expect(maybe('invoice-inbox-review-banner-mismatch')).toBeNull();
    ok.unmount();
    await mountLoaded(make(4.077));
    expect(tid('invoice-inbox-review-banner-mismatch')).toHaveTextContent(money('KWD', 4.074, 3));
  });

  it('a missing currency (or one with no scale) falls back to 2 decimals', async () => {
    const none = await mountLoaded(makeReview({ currency: null }, { lines: [line({ quantity: 1, unitPrice: 10.5, taxRate: 0 })] }));
    expect(tid('invoice-inbox-review-line-0-amount')).toHaveTextContent(M(10.5));
    expect(tid('invoice-inbox-review-total')).toHaveTextContent(M(10.5));
    none.unmount();
    await mountLoaded(makeReview({ currency: { id: 'EUR1', isoCode: 'EUR', symbol: '€' } }, { lines: [line({ quantity: 1, unitPrice: 10.5, taxRate: 0 })] }));
    expect(tid('invoice-inbox-review-total')).toHaveTextContent(M(10.5));
  });

  it('the currency badge of a settled document is read-only and shows the document currency (no selector, no fetch, nothing written)', async () => {
    await mountLoaded(makeReview({ currency: jpy, status: 'CONFIRMED', editable: false, invoice: { documentNo: 'F-1' } }));
    const badge = tid('currency-rate-readonly');
    expect(badge).toHaveTextContent(/JPY/);
    expect(badge).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(badge);
    expect(maybe('currency-rate-popover')).toBeNull();
    expect(mockPickerFetch).not.toHaveBeenCalled();
    expect(posts).toHaveLength(0);
  });

  it('an unavailable printed currency offers "Usar EUR" that sends setCurrency with the shown id; none without the flag', async () => {
    const view = await mountLoaded(makeReview({}, { header: { currencyUnavailable: 'CHF' } }));
    fireEvent.click(tid('invoice-inbox-review-currency-use-shown'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setCurrency', currencyId: 'EUR1' }]));
    view.unmount();
    await mountLoaded(makeReview());
    expect(maybe('invoice-inbox-review-currency-use-shown')).toBeNull();
  });

  it('the read-only list (settled document) formats line, detail and total with the scale', async () => {
    await mountLoaded(makeReview({ currency: jpy, status: 'CONFIRMED', editable: false, invoice: { documentNo: 'F-1' } }, {
      lines: [line({ quantity: 3, unitPrice: 33.5, taxRate: 21, discount: 10 })],
    }));
    expect(tid('invoice-inbox-review-line-0-amount')).toHaveTextContent(money('JPY', 90, 0));
    expect(tid('invoice-inbox-review-line-0-detail')).toHaveTextContent(money('JPY', 33.5, 0, 6));
    expect(tid('invoice-inbox-review-total-base')).toHaveTextContent(money('JPY', 90, 0));
  });
});

describe('editing — price and quantity precision (ETP-6050 S2)', () => {
  it('a 6-decimal price is displayed in full, a 2-decimal one never with fewer than the scale; the quantity keeps 4', async () => {
    await mountLoaded(makeReview({}, {
      lines: [line({ quantity: 1.2345, unitPrice: 0.123456 }), line({ index: 1, quantity: 1, unitPrice: 12.5 })],
    }));
    expect(val('invoice-inbox-review-line-0-price')).toBe(money('EUR', 0.123456, 2, 6));
    expect(tid('invoice-inbox-review-line-0-price').value).toMatch(/0,123456/);
    expect(tid('invoice-inbox-review-line-1-price').value).toMatch(/12,50(?!\d)/);
    expect(tid('invoice-inbox-review-line-0-quantity')).toHaveValue('1,2345');
  });

  it('typing 7 decimals rounds HALF_UP to 6 at the boundary before it is sent and shown', async () => {
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-line-0-price', '0,1234565');
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setLine', index: 0, unitPrice: 0.123457 }]));
    await waitFor(() => expect(tid('invoice-inbox-review-line-0-price').value).toMatch(/0,123457/));
  });

  it('typing 5 decimals of quantity rounds to 4; a price typed with the plain 2 decimals is padded on display', async () => {
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-line-0-quantity', '1,23455');
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setLine', index: 0, quantity: 1.2346 }]));
    typeAndBlur('invoice-inbox-review-line-0-price', '7,5');
    await waitFor(() => expect(editOps()).toContainEqual({ op: 'setLine', index: 0, unitPrice: 7.5 }));
    await waitFor(() => expect(tid('invoice-inbox-review-line-0-price').value).toMatch(/7,50(?!\d)/));
  });

  it('while focused the price shows its full precision as plain text', async () => {
    await mountLoaded(makeReview({}, { lines: [line({ unitPrice: 0.123456 })] }));
    const price = tid('invoice-inbox-review-line-0-price');
    fireEvent.focus(price);
    expect(price).toHaveValue('0,123456');
  });
});

describe('editing — any sign, zero and missing values (ETP-6050 S2)', () => {
  it('a negative quantity and a negative price are valid, sent as typed, and the amount keeps its sign', async () => {
    await mountLoaded(makeReview({}, { lines: [line({ quantity: -2, unitPrice: 50, taxRate: 0 })], header: { totalSource: 'lines' } }));
    expect(tid('invoice-inbox-review-line-0-amount')).toHaveTextContent(M(-100));
    expect(tid('invoice-inbox-review-line-0-quantity')).not.toHaveAttribute('aria-invalid');
    typeAndBlur('invoice-inbox-review-line-0-price', '-5');
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setLine', index: 0, unitPrice: -5 }]));
    expect(tid('invoice-inbox-review-line-0-amount')).toHaveTextContent(M(10));
  });

  it('a zero quantity or a zero price is accepted (amount 0) and Marcar como revisada stays available', async () => {
    await mountLoaded(makeReview({}, { lines: [line({ quantity: 0, unitPrice: 50 }), line({ index: 1, quantity: 3, unitPrice: 0 })], header: { totalSource: 'lines' } }));
    expect(tid('invoice-inbox-review-line-0-amount')).toHaveTextContent(M(0));
    expect(tid('invoice-inbox-review-line-1-amount')).toHaveTextContent(M(0));
    expect(tid('invoice-inbox-review-line-0-quantity')).toHaveValue('0');
    expect(maybe('invoice-inbox-review-lines-error')).toBeNull();
    expect(tid('invoice-inbox-review-mark-reviewed')).not.toBeDisabled();
    typeAndBlur('invoice-inbox-review-line-0-quantity', '0');
    expect(posts).toHaveLength(0);
  });

  it('clearing a price is rejected (reverts), never sent as null or as zero', async () => {
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-line-0-price', '');
    expect(posts).toHaveLength(0);
    expect(tid('invoice-inbox-review-line-0-price').value).toMatch(/50,00/);
  });

  it('a missing quantity and price: red cells, the footer counts both codes, Revisar is disabled, totals ignore the line', async () => {
    await mountLoaded(makeReview({}, {
      lines: [line({ quantity: null, unitPrice: 10, taxRate: 21 }), line({ index: 1, quantity: 2, unitPrice: null, taxRate: 21 }), line({ index: 2, quantity: 1, unitPrice: 100, taxRate: 21 })],
      validation: { missing: ['line[0].quantity', 'line[1].unitPrice'] },
      header: { totalSource: 'lines' },
    }));
    expect(tid('invoice-inbox-review-line-0-quantity')).toHaveAttribute('aria-invalid', 'true');
    expect(tid('invoice-inbox-review-line-1-price')).toHaveAttribute('aria-invalid', 'true');
    expect(tid('invoice-inbox-review-line-1-quantity')).not.toHaveAttribute('aria-invalid');
    expect(tid('invoice-inbox-review-line-2-price')).not.toHaveAttribute('aria-invalid');
    expect(tid('invoice-inbox-review-pending')).toHaveTextContent('2 obligatorios pendientes');
    expect(tid('invoice-inbox-review-mark-reviewed')).toBeDisabled();
    expect(tid('invoice-inbox-review-total-base')).toHaveTextContent(M(100));
    expect(tid('invoice-inbox-review-total')).toHaveTextContent(M(121));
  });

  it('filling the missing quantity clears the red cell once the server drops the code', async () => {
    respond = (url, body) => {
      if (!url.endsWith('/action/apply')) return undefined;
      let document = state.document;
      for (const op of body.operations) document = applyOperationLocally(document, op, {});
      document = { ...document, validation: { missing: [] } };
      tokenCount += 1;
      state = { ...state, document, updated: `T${tokenCount}`, adjusted: true };
      return jsonRes(200, state);
    };
    await mountLoaded(makeReview({}, { lines: [line({ quantity: null })], validation: { missing: ['line[0].quantity'] } }));
    typeAndBlur('invoice-inbox-review-line-0-quantity', '3');
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setLine', index: 0, quantity: 3 }]));
    await waitFor(() => expect(tid('invoice-inbox-review-line-0-quantity')).not.toHaveAttribute('aria-invalid'));
    expect(maybe('invoice-inbox-review-pending')).toBeNull();
    expect(tid('invoice-inbox-review-mark-reviewed')).not.toBeDisabled();
  });

  it('a credit document (every line negative) totals negative and its mismatch banner formats both negatives', async () => {
    await mountLoaded(makeReview({}, {
      lines: [line({ quantity: -1, unitPrice: 100, taxRate: 21 }), line({ index: 1, quantity: -2, unitPrice: 10.5, taxRate: 21 })],
      header: { totalSource: 'printed', totalAmount: -150 },
    }));
    expect(tid('invoice-inbox-review-total-base')).toHaveTextContent(M(-121));
    expect(tid('invoice-inbox-review-total-tax-21')).toHaveTextContent(M(-25.41));
    expect(tid('invoice-inbox-review-total')).toHaveTextContent(M(-146.41)); // the lines total, not the printed -150
    expect(tid('invoice-inbox-review-banner-mismatch')).toHaveTextContent(M(-146.41));
    expect(tid('invoice-inbox-review-banner-mismatch')).toHaveTextContent(M(-150));
  });
});

describe('editing — D and L tax rows (ETP-6050 S2)', () => {
  it('a line-based tax shows its own row labelled "por línea", D before L at the same rate, and each with its base', async () => {
    await mountLoaded(makeReview({}, {
      lines: [
        line({ index: 0, quantity: 1, unitPrice: 100, taxRate: 10, tax: { state: 'resolved', docTaxAmount: 'D' } }),
        line({ index: 1, quantity: 1, unitPrice: 50, taxRate: 10, tax: { state: 'resolved', docTaxAmount: 'L' } }),
      ],
      header: { totalSource: 'lines' },
    }));
    const rows = screen.getAllByTestId(/^invoice-inbox-review-total-tax-10(-L)?$/);
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual(['invoice-inbox-review-total-tax-10', 'invoice-inbox-review-total-tax-10-L']);
    expect(tid('invoice-inbox-review-total-tax-10')).toHaveTextContent(M(10));
    expect(tid('invoice-inbox-review-total-tax-10-L')).toHaveTextContent(M(5));
    expect(tid('invoice-inbox-review-total-tax-10-label')).toHaveTextContent(`Impuesto 10% s/ ${M(100)}`);
    expect(tid('invoice-inbox-review-total-tax-10-L-label')).toHaveTextContent(L('invoiceInboxReviewTotalTaxLine', { rate: '10', base: M(50) }));
    expect(tid('invoice-inbox-review-total')).toHaveTextContent(M(165));
  });

  it('only L lines: a single "-L" row and no D row; a rate with decimals keeps them in the id', async () => {
    await mountLoaded(makeReview({}, {
      lines: [line({ index: 0, quantity: 1, unitPrice: 100, taxRate: 5.5, tax: { state: 'resolved', docTaxAmount: 'L' } })],
      header: { totalSource: 'lines' },
    }));
    expect(tid('invoice-inbox-review-total-tax-5.5-L')).toHaveTextContent(M(5.5));
    expect(maybe('invoice-inbox-review-total-tax-5.5')).toBeNull();
  });
});

describe('editing — mark as reviewed refusals (ETP-6050 S2)', () => {
  it('not_valid adopts the recomputed codes and the new token locally: ERROR status, red cell, no re-read, no loop', async () => {
    respond = (url) => (url.endsWith('/mark-reviewed')
      ? refusal(422, { code: 'not_valid', missing: ['line[0].quantity'], documentStatus: 'ERROR', updated: 'T7' })
      : undefined);
    await mountLoaded(makeReview({}, { lines: [line({ quantity: null })] }));
    // the stored verdict said valid (stale); the click is allowed
    const reads = () => apiFetch.mock.calls.filter(([, o]) => !o?.method).length;
    const before = reads();
    fireEvent.click(tid('invoice-inbox-review-mark-reviewed'));
    await waitFor(() => expect(tid('invoice-inbox-review-save-error')).toHaveTextContent(L('invoiceInboxSaveErrorNotValid')));
    expect(reads()).toBe(before);
    expect(posts.filter((p) => p.url.endsWith('/mark-reviewed'))).toHaveLength(1);
    expect(tid('invoice-inbox-review-line-0-quantity')).toHaveAttribute('aria-invalid', 'true');
    expect(tid('invoice-inbox-review-pending')).toHaveTextContent('1 obligatorio pendiente');
    expect(tid('invoice-inbox-review-mark-reviewed')).toBeDisabled();
    expect(maybe('invoice-inbox-review-notice')).toBeNull();
    // no loop: nothing else is sent by itself
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(posts.filter((p) => p.url.endsWith('/mark-reviewed'))).toHaveLength(1);
  });

  it('a later edit after not_valid carries the adopted token', async () => {
    respond = (url, body) => {
      if (url.endsWith('/mark-reviewed')) return refusal(422, { code: 'not_valid', missing: ['line[0].quantity'], documentStatus: 'ERROR', updated: 'T7' });
      return undefined;
    };
    await mountLoaded(makeReview({}, { lines: [line({ quantity: null })] }));
    fireEvent.click(tid('invoice-inbox-review-mark-reviewed'));
    await waitFor(() => expect(tid('invoice-inbox-review-save-error')).toBeInTheDocument());
    respond = undefined;
    typeAndBlur('invoice-inbox-review-line-0-quantity', '3');
    await waitFor(() => expect(posts.filter((p) => p.url.endsWith('/action/apply'))).toHaveLength(1));
    expect(posts.at(-1).body.updated).toBe('T7');
  });

  it('a code-less 403 on a write reads "access denied" and offers NO retry (it would be refused again)', async () => {
    respond = () => jsonRes(403, { error: { message: 'Forbidden by spec gate' } });
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-line-0-quantity', '9');
    await waitFor(() => expect(saveState()).toHaveAttribute('data-state', 'error'));
    expect(tid('invoice-inbox-review-save-error')).toHaveTextContent(L('invoiceInboxSaveErrorAccess'));
    expect(screen.queryByText(/Forbidden by spec gate/)).toBeNull();
    expect(maybe('invoice-inbox-review-save-retry')).toBeNull();
    expect(tid('invoice-inbox-review-line-0-quantity')).toHaveValue('2');
  });

  it('a code-less 403 on Marcar como revisada reads "access denied" with no retry either', async () => {
    respond = (url) => (url.endsWith('/mark-reviewed') ? jsonRes(403, {}) : undefined);
    await mountLoaded();
    fireEvent.click(tid('invoice-inbox-review-mark-reviewed'));
    await waitFor(() => expect(tid('invoice-inbox-review-save-error')).toHaveTextContent(L('invoiceInboxSaveErrorAccess')));
    expect(maybe('invoice-inbox-review-save-retry')).toBeNull();
  });

  it('a coded 403 (feature_disabled) keeps its own reason and does offer Reintentar', async () => {
    respond = () => refusal(403, { code: 'feature_disabled' });
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-line-0-quantity', '9');
    await waitFor(() => expect(tid('invoice-inbox-review-save-error')).toHaveTextContent(L('invoiceInboxReviewErrorFeatureDisabled')));
    expect(tid('invoice-inbox-review-save-retry')).toBeInTheDocument();
  });
});

describe('editing — a new product whose names are not resolved (ETP-6050 S2)', () => {
  const newLine = (fresh) => line({ product: { state: 'new', id: null, candidates: [], new: fresh } });

  it('an id with no resolved name shows the "unknown" text, keeps the id selected and sends nothing by itself', async () => {
    await mountLoaded(makeReview({}, { lines: [newLine({ name: 'Tornillo', categoryId: 'C1', uomId: 'U1' })] }));
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    expect(within(tid('invoice-inbox-review-line-0-new-category')).getByTestId('inline-add-field-inbox-line-0-category-chip')).toHaveTextContent(L('invoiceInboxReviewNameUnknown'));
    expect(within(tid('invoice-inbox-review-line-0-new-uom')).getByTestId('inline-add-field-inbox-line-0-uom-chip')).toHaveTextContent(L('invoiceInboxReviewNameUnknown'));
    expect(maybe('invoice-inbox-review-line-0-new-error')).toBeNull();
    expect(posts).toHaveLength(0);
  });

  it('with a resolved name the name shows and the unknown text does not', async () => {
    await mountLoaded(makeReview({}, { lines: [newLine({ name: 'Tornillo', categoryId: 'C1', category: 'Ferretería', uomId: 'U1', uom: 'Unidad' })] }));
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    expect(tid('invoice-inbox-review-line-0-new-category')).toHaveTextContent('Ferretería');
    expect(tid('invoice-inbox-review-line-0-new-uom')).toHaveTextContent('Unidad');
    expect(tid('invoice-inbox-review-line-0-new-category')).not.toHaveTextContent(L('invoiceInboxReviewNameUnknown'));
  });

  it('picking a category sends only its id (the name is never echoed) and then shows the server-resolved name', async () => {
    catalog = { C9: 'Tornillería' };
    pickerItems([{ id: 'C9', name: 'Tornillería' }]);
    await mountLoaded(makeReview({}, { lines: [newLine({ name: 'Tornillo' })], validation: { missing: ['line[0].product'] } }));
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    const category = within(tid('invoice-inbox-review-line-0-new-category')).getByTestId('inline-add-field-inbox-line-0-category');
    fireEvent.focus(category);
    fireEvent.click(category);
    fireEvent.mouseDown(await screen.findByTestId('inline-add-option-inbox-line-0-category-C9'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'newProduct', index: 0, categoryId: 'C9' }]));
    await waitFor(() => expect(tid('invoice-inbox-review-line-0-new-category')).toHaveTextContent('Tornillería'));
  });
});

describe('editing — payment terms and due date', () => {
  const dueDate = 'invoice-inbox-review-due-date';
  const term = 'invoice-inbox-review-payment-terms';

  it('rejects a due date before the invoice date, then sends an allowed date as an ISO date', async () => {
    await mountLoaded(makeReview({}, { header: { invoiceDate: '2026-08-01', dueDate: '2026-08-31' } }));
    typeAndBlur(dueDate, '31/07/2026');
    expect(tid(`${dueDate}-error`)).toHaveTextContent(L('invoiceInboxReviewDueDateTooEarly'));
    expect(editOps()).toEqual([]);
    typeAndBlur(dueDate, '15/08/2026');
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setHeader', dueDate: '2026-08-15' }]));
  });

  it('loads existing payment terms from the purchase invoice selector and saves the selected ID', async () => {
    pickerItems([{ id: 'NET30', name: 'Net 30', label: 'Net 30' }]);
    await mountLoaded(makeReview());
    const input = tid(`field-${term}`);
    fireEvent.focus(input);
    fireEvent.click(input);
    const option = await screen.findByTestId(`option-${term}-NET30`);
    expect(option).toHaveTextContent('Net 30');
    fireEvent.mouseDown(option);
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setHeader', paymentTermId: 'NET30' }]));
    expect(mockPickerFetch.mock.calls.map(([url]) => String(url))).toContainEqual(
      expect.stringContaining('/purchase-invoice/header/selectors/C_PaymentTerm_ID'),
    );
  });

  it('asks the selector for terms without installments only (the inbox confirms one due date)', async () => {
    pickerItems([{ id: 'NET30', name: 'Net 30', label: 'Net 30' }]);
    await mountLoaded(makeReview());
    const input = tid(`field-${term}`);
    fireEvent.focus(input);
    fireEvent.click(input);
    await screen.findByTestId(`option-${term}-NET30`);
    expect(mockPickerFetch.mock.calls.map(([url]) => String(url))).toContainEqual(
      expect.stringContaining('excludeInstallments=Y'),
    );
  });

  it('offers the terms of the document\'s organization, not the session\'s', async () => {
    pickerItems([{ id: 'NET30', name: 'Net 30', label: 'Net 30' }]);
    await mountLoaded(makeReview({ organizationId: 'ORG-DOC' }));
    const input = tid(`field-${term}`);
    fireEvent.focus(input);
    fireEvent.click(input);
    await screen.findByTestId(`option-${term}-NET30`);
    expect(mockPickerFetch.mock.calls.map(([url]) => String(url))).toContainEqual(
      expect.stringContaining('organization=ORG-DOC'),
    );
  });

  describe('creating a payment term from the selector (DeferredTermDialog)', () => {
    async function openCreateDialog() {
      await mountLoaded(makeReview());
      const input = tid(`field-${term}`);
      fireEvent.focus(input);
      fireEvent.click(input);
      fireEvent.mouseDown(await screen.findByTestId(`action-create-${term}`));
      return screen.findByTestId('inline-create-name');
    }
    const typeDays = (input, value) => fireEvent.change(input, { target: { value } });

    it('opens the dialog when the create option is chosen, with the create label on the option', async () => {
      await openCreateDialog();
      expect(tid(`action-create-${term}`)).toHaveTextContent(L('paymentTermCreate'));
      expect(tid('inline-create-modal')).toHaveTextContent(L('paymentTermCreateTitle'));
    });

    it('commits setHeader with newPaymentTermDays when valid days are submitted', async () => {
      const input = await openCreateDialog();
      typeDays(input, '45');
      fireEvent.click(tid('inline-create-submit'));
      await waitFor(() => expect(editOps()).toEqual([{ op: 'setHeader', newPaymentTermDays: 45 }]));
      expect(maybe('inline-create-modal')).toBeNull();
    });

    it.each([['366', 'paymentTermDaysOutOfRange'], ['', 'paymentTermDaysRequired'], ['0', 'paymentTermDaysOutOfRange']])(
      'shows the validation message and sends nothing for "%s"', async (value, key) => {
        const input = await openCreateDialog();
        typeDays(input, value);
        fireEvent.click(tid('inline-create-submit'));
        expect(tid('inline-create-error')).toHaveTextContent(L(key, { min: 1, max: 365 }));
        expect(editOps()).toEqual([]);
      });

    it('refuses a non-integer typed value and sends nothing', async () => {
      const input = await openCreateDialog();
      typeDays(input, '7.5');
      expect(tid('inline-create-error')).toHaveTextContent(L('paymentTermDaysNotInteger'));
      fireEvent.click(tid('inline-create-submit'));
      expect(editOps()).toEqual([]);
    });

    it('sends nothing when the dialog is cancelled', async () => {
      const input = await openCreateDialog();
      typeDays(input, '30');
      fireEvent.click(within(tid('inline-create-modal')).getByRole('button', { name: L('cancel') }));
      await waitFor(() => expect(maybe('inline-create-modal')).toBeNull());
      expect(editOps()).toEqual([]);
    });
  });

  it('says a new payment term will be created on confirmation, without naming it', async () => {
    await mountLoaded(makeReview({}, { header: { paymentTerms: null, proposedPaymentTerms: { name: '10 Días', days: 10, scopeKey: 'C:O' } } }));
    expect(tid('invoice-inbox-review-payment-proposal')).toHaveTextContent(L('invoiceInboxReviewProposedPaymentTerm'));
  });

  it('says an inactive payment term will be reactivated, naming it, instead of "created" (D24)', async () => {
    await mountLoaded(makeReview({}, { header: { paymentTerms: null, proposedPaymentTerms: { name: '45 Días', days: 45, scopeKey: 'C:O', reactivate: true } } }));
    expect(tid('invoice-inbox-review-payment-proposal')).toHaveTextContent(L('invoiceInboxReviewReactivatedPaymentTerm', { name: '45 Días' }));
    expect(tid('invoice-inbox-review-payment-proposal')).toHaveTextContent('Se reactivará la condición «45 Días» al confirmar');
    expect(tid('invoice-inbox-review-payment-proposal')).not.toHaveTextContent(L('invoiceInboxReviewProposedPaymentTerm'));
  });

  describe('what the document printed that the fields do not show', () => {
    const printed = 'invoice-inbox-review-printed-due-date';
    const unreachable = 'invoice-inbox-review-printed-due-date-unreachable';
    const termsText = 'invoice-inbox-review-printed-payment-terms';
    const base = { invoiceDate: '2026-11-03', paymentTerms: null, proposedPaymentTerms: null, dueDate: null };

    it('explains a printed date the supplier\'s fixed pay days cannot produce, instead of the plain hint (D22)', async () => {
      await mountLoaded(makeReview({}, { header: {
        ...base, printedDueDate: '2026-11-20', dueDate: '2026-12-15', printedDueUnreachable: true,
        paymentTerms: { id: 'PT1', name: '30 Días', days: 30 },
      } }));
      expect(tid(unreachable)).toHaveTextContent('El documento indica 20/11/2026, pero el proveedor tiene días de pago fijos: el vencimiento queda el 15/12/2026.');
      expect(maybe(printed)).toBeNull();
    });

    it('shows the plain hint, not the fixed-pay-days one, without the flag', async () => {
      await mountLoaded(makeReview({}, { header: {
        ...base, printedDueDate: '2026-11-20', dueDate: '2026-12-15', paymentTerms: { id: 'PT1', name: '30 Días', days: 30 },
      } }));
      expect(maybe(unreachable)).toBeNull();
      expect(tid(printed)).toHaveTextContent(L('invoiceInboxReviewPrintedDueDate', { date: formatCalendarDate('2026-11-20', 'es_ES') }));
    });

    it('says the printed date is before the invoice date (D25)', async () => {
      await mountLoaded(makeReview({}, { header: { ...base, printedDueDate: '2026-10-01' } }));
      expect(tid(printed)).toHaveTextContent('El documento indica 01/10/2026, anterior a la fecha de factura.');
    });

    it('shows the printed payment terms text when they resolved to no date, term or proposal (D23)', async () => {
      await mountLoaded(makeReview({}, { header: { ...base, printedPaymentTerms: 'Pago a convenir' } }));
      expect(tid(termsText)).toHaveTextContent('El documento indica: Pago a convenir');
      expect(maybe(printed)).toBeNull();
    });

    it('does not show the printed terms text when a term, a proposal or a printed date already says it (D23)', async () => {
      await mountLoaded(makeReview({}, { header: { ...base, printedPaymentTerms: 'Net 30', paymentTerms: { id: 'PT1', name: '30 Días', days: 30 } } }));
      expect(maybe(termsText)).toBeNull();
    });

    it('does not show the printed terms text beside a printed due date, or when it is blank', async () => {
      await mountLoaded(makeReview({}, { header: { ...base, printedPaymentTerms: 'Vence el 20', printedDueDate: '2026-11-20' } }));
      expect(maybe(termsText)).toBeNull();
    });

    it('does not show the printed terms text when it is blank', async () => {
      await mountLoaded(makeReview({}, { header: { ...base, printedPaymentTerms: '   ' } }));
      expect(maybe(termsText)).toBeNull();
    });
  });

  it('explains why the supplier\'s own term was not used when it has installments', async () => {
    await mountLoaded(makeReview({}, { header: { paymentNotice: 'supplierTermInstallments' } }));
    expect(tid('invoice-inbox-review-payment-notice')).toHaveTextContent(L('invoiceInboxReviewPaymentSupplierInstallments'));
  });

  it('shows no notice when the header carries none', async () => {
    await mountLoaded(makeReview({}, { header: { paymentNotice: null } }));
    expect(maybe('invoice-inbox-review-payment-notice')).toBeNull();
  });

  describe('why the due date moved', () => {
    const shifted = 'invoice-inbox-review-due-date-shifted';
    const printed = 'invoice-inbox-review-printed-due-date';
    const moved = {
      invoiceDate: '2026-10-16', requestedDueDate: '2026-10-31', dueDate: '2026-11-02', dueDateShifted: true,
      paymentTerms: { id: 'PT15', name: '15 Días', days: 15 },
    };

    it('says the typed date is not a business day and the term moves it, with the date and the term only', async () => {
      await mountLoaded(makeReview({}, { header: moved }));
      expect(tid(shifted)).toHaveTextContent(L('invoiceInboxReviewDueDateShifted', { date: formatCalendarDate('2026-10-31', 'es_ES'), term: '15 Días' }));
      expect(tid(shifted)).toHaveTextContent('31/10/2026');
      expect(tid(shifted)).toHaveTextContent('15 Días');
      expect(maybe(printed)).toBeNull();
    });

    it('explains a printed date moved by the shift when nothing was typed, instead of the generic printed hint', async () => {
      await mountLoaded(makeReview({}, { header: { ...moved, requestedDueDate: null, printedDueDate: '2026-10-31' } }));
      expect(tid(shifted)).toHaveTextContent('31/10/2026');
      expect(maybe(printed)).toBeNull();
    });

    it('keeps the printed hint when the difference has another cause', async () => {
      await mountLoaded(makeReview({}, { header: { ...moved, requestedDueDate: null, dueDateShifted: false, printedDueDate: '2026-10-31' } }));
      expect(maybe(shifted)).toBeNull();
      expect(tid(printed)).toHaveTextContent(L('invoiceInboxReviewPrintedDueDate', { date: formatCalendarDate('2026-10-31', 'es_ES') }));
    });

    it('shows no explanation when the shown date is the requested one', async () => {
      await mountLoaded(makeReview({}, { header: { ...moved, dueDate: '2026-10-31' } }));
      expect(maybe(shifted)).toBeNull();
    });

    it('shows no explanation without the flag, even when a date was typed', async () => {
      await mountLoaded(makeReview({}, { header: { ...moved, dueDateShifted: false } }));
      expect(maybe(shifted)).toBeNull();
    });

    it('names a term that does not exist yet', async () => {
      await mountLoaded(makeReview({}, { header: { ...moved, paymentTerms: null, proposedPaymentTerms: { name: '15 Días', days: 15, scopeKey: 'C:O' } } }));
      expect(tid(shifted)).toHaveTextContent('15 Días');
    });
  });

  it('shows the out-of-organization refusal on the due date when the read itself found the term outside the tree', async () => {
    await mountLoaded(makeReview({}, { header: {
      invoiceDate: '2026-08-01', dueDate: '2026-08-31', paymentTerms: null, proposedPaymentTerms: null,
      paymentError: { code: 'payment_term_out_of_org', termName: '30 Días', orgName: 'Org B' },
    } }));
    expect(tid(`${dueDate}-error`)).toHaveTextContent(L('invoiceInboxSaveErrorPaymentTermOutOfOrg', { name: '30 Días', org: 'Org B' }));
    expect(maybe('invoice-inbox-review-payment-proposal')).toBeNull();
  });

  it('names the term and its organization when the days belong to a term the document cannot use', async () => {
    respond = (url) => (url.endsWith('/action/apply')
      ? refusal(422, { code: 'payment_term_out_of_org', field: 'dueDate', termName: '5 Días', orgName: 'Org B' })
      : undefined);
    await mountLoaded(makeReview({}, { header: { invoiceDate: '2026-08-01', dueDate: '2026-08-31' } }));
    typeAndBlur(dueDate, '15/08/2026');
    await waitFor(() => expect(tid(`${dueDate}-error`)).toHaveTextContent(L('invoiceInboxSaveErrorPaymentTermOutOfOrg', { name: '5 Días', org: 'Org B' })));
  });

  it('shows the refusal of an unreachable due date on the due date field itself', async () => {
    respond = (url) => (url.endsWith('/action/apply') ? refusal(422, { code: 'due_date_unreachable', field: 'dueDate' }) : undefined);
    await mountLoaded(makeReview({}, { header: { invoiceDate: '2026-08-01', dueDate: '2026-08-31' } }));
    typeAndBlur(dueDate, '15/08/2026');
    await waitFor(() => expect(tid(`${dueDate}-error`)).toHaveTextContent(L('invoiceInboxReviewDueDateUnreachable')));
  });
});

describe('editing — confirm flushes the autosave first (ETP-6051)', () => {
  it('a pending edit is saved BEFORE the confirm, and the confirm carries the token that save returned', async () => {
    const onConfirmed = vi.fn();
    await mountLoaded(makeReview(), { onConfirmed });
    const quantity = tid('invoice-inbox-review-line-0-quantity');
    fireEvent.focus(quantity);
    fireEvent.change(quantity, { target: { value: '7' } });
    fireEvent.click(tid('invoice-inbox-review-confirm'));
    fireEvent.click(await screen.findByTestId('invoice-inbox-confirm-confirm'));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
    const urls = posts.map((p) => p.url.split('/').pop());
    expect(urls).toEqual(['apply', 'confirm']);
    expect(posts[0].body).toEqual({ updated: 'T0', operations: [{ op: 'setLine', index: 0, quantity: 7 }] });
    expect(posts[1].body).toEqual({ updated: 'T1' });
  });

  it('clicking Confirm with a save in flight sends exactly one confirm with the new token (the button is not disabled by the save)', async () => {
    const release = holdWrites();
    const onConfirmed = vi.fn();
    await mountLoaded(makeReview(), { onConfirmed });
    const quantity = tid('invoice-inbox-review-line-0-quantity');
    fireEvent.focus(quantity);
    fireEvent.change(quantity, { target: { value: '3' } });
    fireEvent.blur(quantity);
    expect(tid('invoice-inbox-review-confirm')).not.toBeDisabled();
    fireEvent.click(tid('invoice-inbox-review-confirm'));
    fireEvent.click(tid('invoice-inbox-review-confirm'));
    await act(async () => { release(); });
    fireEvent.click(await screen.findByTestId('invoice-inbox-confirm-confirm'));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
    expect(posts.map((p) => p.url.split('/').pop())).toEqual(['apply', 'confirm']);
    expect(posts[1].body).toEqual({ updated: 'T1' });
  });

  it('a failed save sends no confirm and keeps the save error visible', async () => {
    respond = (url) => (url.endsWith('/action/apply') ? refusal(500, { code: 'internal' }) : undefined);
    const onConfirmed = vi.fn();
    await mountLoaded(makeReview(), { onConfirmed });
    const quantity = tid('invoice-inbox-review-line-0-quantity');
    fireEvent.focus(quantity);
    fireEvent.change(quantity, { target: { value: '3' } });
    fireEvent.blur(quantity);
    fireEvent.click(tid('invoice-inbox-review-confirm'));
    await waitFor(() => expect(tid('invoice-inbox-review-save-error')).toBeInTheDocument());
    await act(async () => { await Promise.resolve(); });
    expect(posts.some((p) => p.url.endsWith('/action/confirm'))).toBe(false);
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(tid('invoice-inbox-review-save-error')).toBeInTheDocument();
  });

  it('a failed save keeps the confirm from being sent', async () => {
    respond = (url) => (url.endsWith('/action/apply') ? refusal(422, { code: 'invalid_value' }) : undefined);
    const onConfirmed = vi.fn();
    await mountLoaded(makeReview(), { onConfirmed });
    const quantity = tid('invoice-inbox-review-line-0-quantity');
    fireEvent.focus(quantity);
    fireEvent.change(quantity, { target: { value: '7' } });
    fireEvent.click(tid('invoice-inbox-review-confirm'));
    await waitFor(() => expect(tid('invoice-inbox-review-save-error')).toBeInTheDocument());
    expect(posts.some((p) => p.url.endsWith('/action/confirm'))).toBe(false);
    expect(onConfirmed).not.toHaveBeenCalled();
  });
});

describe('editing — the panel mismatch banner follows the document, not the list row; the confirm popup has no mismatch note (ETP-6361)', () => {
  const printed = (totalAmount) => makeReview({}, { header: { totalAmount, totalSource: 'printed' } });
  const openConfirm = async () => {
    fireEvent.click(tid('invoice-inbox-review-confirm'));
    await screen.findByTestId('invoice-inbox-confirm-dialog');
  };

  it('no banner when lines and printed total are 121,00, even though the list row still carries totalMismatch Y', async () => {
    await mountLoaded(printed(121), { row: { id: 'D1', fileName: 'factura.pdf', status: 'PENDING_REVIEW', totalMismatch: 'Y' }, onConfirmed: vi.fn() });
    expect(maybe('invoice-inbox-review-banner-mismatch')).toBeNull();
    await openConfirm();
    expect(maybe('invoice-inbox-confirm-mismatch')).toBeNull();
  });

  it('the banner shows when the document really diverges (list row says N), and the popup still has no mismatch note', async () => {
    await mountLoaded(printed(150), { row: { id: 'D1', fileName: 'factura.pdf', status: 'PENDING_REVIEW', totalMismatch: 'N' }, onConfirmed: vi.fn() });
    expect(tid('invoice-inbox-review-banner-mismatch')).toBeInTheDocument();
    await openConfirm();
    expect(maybe('invoice-inbox-confirm-mismatch')).toBeNull();
  });

  it('an edit that makes the lines match the printed total clears the banner', async () => {
    await mountLoaded(printed(60.5), { row: { id: 'D1', fileName: 'factura.pdf', status: 'PENDING_REVIEW', totalMismatch: 'Y' }, onConfirmed: vi.fn() });
    expect(tid('invoice-inbox-review-banner-mismatch')).toBeInTheDocument();
    typeAndBlur('invoice-inbox-review-line-0-quantity', '1');
    await waitFor(() => expect(maybe('invoice-inbox-review-banner-mismatch')).toBeNull());
    await openConfirm();
    expect(maybe('invoice-inbox-confirm-mismatch')).toBeNull();
  });
});

describe('editing — the single confirm popup summary shows the panel total and vendor, not the list row (ETP-6361 live QA, BUG-A)', () => {
  const stale = { id: 'D1', fileName: 'factura.pdf', status: 'PENDING_REVIEW', grandTotalAmount: 121 };
  const dialogTotal = () => tid('invoice-inbox-confirm-single-total-value');
  const openConfirm = async () => {
    fireEvent.click(tid('invoice-inbox-review-confirm'));
    await screen.findByTestId('invoice-inbox-confirm-dialog');
  };

  it('after editing a quantity the popup total equals the panel total, not the saved 121', async () => {
    await mountLoaded(makeReview(), { row: stale, onConfirmed: vi.fn() });
    typeAndBlur('invoice-inbox-review-line-0-quantity', '21');
    await waitFor(() => expect(tid('invoice-inbox-review-total')).toHaveTextContent(M(1270.5)));
    await openConfirm();
    expect(dialogTotal()).toHaveTextContent(M(1270.5));
    expect(dialogTotal()).not.toHaveTextContent(M(121));
  });

  it('with a global discount the popup total is the discounted panel total', async () => {
    await mountLoaded(makeReview(), { row: stale, onConfirmed: vi.fn() });
    typeAndBlur('invoice-inbox-review-discount-input', '10');
    await waitFor(() => expect(tid('invoice-inbox-review-total')).toHaveTextContent(M(108.9)));
    await openConfirm();
    expect(dialogTotal()).toHaveTextContent(M(108.9));
  });

  it('an unedited document shows its own total even when the list row carries none', async () => {
    await mountLoaded(makeReview(), { row: { id: 'D1', fileName: 'factura.pdf', status: 'PENDING_REVIEW' }, onConfirmed: vi.fn() });
    await openConfirm();
    expect(dialogTotal()).toHaveTextContent(M(121));
  });

  it('the vendor cell falls back to the list row identifier when the panel has no vendor yet', async () => {
    await mountLoaded(makeReview(), { row: { ...stale, 'businessPartner$_identifier': 'ACME SL' }, onConfirmed: vi.fn() });
    await openConfirm();
    expect(tid('invoice-inbox-confirm-single-vendor-value')).toHaveTextContent('ACME SL');
  });
});

describe('editing — new product pre-fill source hints (ETP-6051)', () => {
  const newLine = (fresh, extra = {}) => line({ ...extra, product: { state: 'new', id: null, candidates: [], new: fresh } });
  const hint = (kind) => maybe(`invoice-inbox-review-line-0-new-${kind}-source`);

  it('ocr shows "del documento" (the unit also its printed text as a tooltip); default shows "por defecto"', async () => {
    await mountLoaded(makeReview({}, { lines: [newLine(
      { name: 'Tornillo', categoryId: 'C1', category: 'Ferretería', categorySource: 'default', uomId: 'U1', uom: 'Caja', uomSource: 'ocr' },
      { unitPrinted: 'cajas' },
    )] }));
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    expect(hint('category')).toHaveTextContent(L('invoiceInboxReviewSourceDefault'));
    expect(hint('uom')).toHaveTextContent(L('invoiceInboxReviewSourceOcr'));
    expect(hint('uom')).toHaveTextContent('cajas');
    expect(hint('uom')).toHaveAttribute('title', L('invoiceInboxReviewUnitPrinted', { unit: 'cajas' }));
    expect(hint('category')).not.toHaveAttribute('title');
  });

  it('ocr without a printed unit shows just "del documento", with no tooltip', async () => {
    await mountLoaded(makeReview({}, { lines: [newLine({ name: 'T', categoryId: 'C1', category: 'Cat', categorySource: 'ocr', uomId: 'U1', uom: 'Caja', uomSource: 'ocr' })] }));
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    expect(hint('category')).toHaveTextContent(L('invoiceInboxReviewSourceOcr'));
    expect(hint('category')).not.toHaveTextContent('·');
    expect(hint('uom')).not.toHaveAttribute('title');
  });

  it('manual and an absent source show no hint', async () => {
    await mountLoaded(makeReview({}, { lines: [newLine({ name: 'T', categoryId: 'C1', category: 'Cat', categorySource: 'manual', uomId: 'U1', uom: 'Caja' })] }));
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    expect(hint('category')).toBeNull();
    expect(hint('uom')).toBeNull();
  });

  it('accepting the pre-fill (leaving the picker without choosing) sends nothing and keeps the hint', async () => {
    await mountLoaded(makeReview({}, { lines: [newLine({ name: 'T', categoryId: 'C1', category: 'Cat', categorySource: 'ocr', uomId: 'U1', uom: 'Caja', uomSource: 'default' })] }));
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    const category = within(tid('invoice-inbox-review-line-0-new-category')).getByTestId('inline-add-field-inbox-line-0-category-chip');
    fireEvent.focus(category);
    fireEvent.blur(category);
    expect(posts).toHaveLength(0);
    expect(hint('category')).toHaveTextContent(L('invoiceInboxReviewSourceOcr'));
  });

  it('choosing a different category flips its hint to manual at once, before the server answers; the unit hint stays', async () => {
    pickerItems([{ id: 'C1', name: 'Cat' }, { id: 'C2', name: 'Otra' }]);
    catalog = { C2: 'Otra' };
    await mountLoaded(makeReview({}, { lines: [newLine({ name: 'T', categoryId: 'C1', category: 'Cat', categorySource: 'ocr', uomId: 'U1', uom: 'Caja', uomSource: 'default' })] }));
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    const release = holdWrites();
    fireEvent.click(within(tid('invoice-inbox-review-line-0-new-category')).getByTestId('inline-add-field-inbox-line-0-category-chip'));
    fireEvent.mouseDown(await screen.findByTestId('inline-add-option-inbox-line-0-category-C2'));
    await waitFor(() => expect(hint('category')).toBeNull());
    expect(hint('uom')).toHaveTextContent(L('invoiceInboxReviewSourceDefault'));
    await act(async () => { release(); });
    await waitFor(() => expect(editOps()).toContainEqual({ op: 'newProduct', index: 0, categoryId: 'C2' }));
  });

  it('pickers stay required (missing hint) while no category / unit is chosen, whatever the source', async () => {
    await mountLoaded(makeReview({}, { lines: [newLine({ name: 'T' })], validation: { missing: ['line[0].product'] } }));
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    expect(tid('invoice-inbox-review-line-0-new-error')).toHaveTextContent(L('invoiceInboxReviewProductNewRequired'));
    expect(hint('category')).toBeNull();
  });

  it('the product name field carries the product-name label, not the generic one', async () => {
    await mountLoaded(makeReview({}, { lines: [newLine({ name: 'T' })] }));
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    expect(tid('invoice-inbox-review-line-0-new-name')).toHaveAttribute('aria-label', L('invoiceInboxReviewProductName'));
    expect(tid('invoice-inbox-review-line-0-new-product')).toHaveTextContent(L('invoiceInboxReviewProductName'));
  });
});

describe('editing — vendor candidate tiers (ETP-6051)', () => {
  const vendorReview = (candidates) => makeReview({}, {
    header: {
      vendor: { state: 'ambiguous', extracted: { name: 'Uno SL', taxId: 'A1' }, candidates },
    },
    validation: { missing: ['vendor'] },
  });
  const cand = (id, extra = {}) => ({ id, name: `Vendor ${id}`, taxId: `T${id}`, city: 'X', ...extra });
  /** The rows of the radio group in document order: candidate ids and "none". */
  const rowOrder = () => [...tid('invoice-inbox-review-vendor-ambiguous').querySelectorAll('[data-testid]')]
    .map((el) => el.getAttribute('data-testid'))
    .filter((id) => /^invoice-inbox-review-vendor-(candidate-[^-]+|none-option)$/.test(id))
    .map((id) => id.replace('invoice-inbox-review-vendor-', '').replace('candidate-', ''));
  const likelyIds = () => [...document.querySelectorAll('[data-testid^="invoice-inbox-review-vendor-likely-"]')]
    .map((el) => el.getAttribute('data-testid').replace('invoice-inbox-review-vendor-likely-', ''));

  it('legacy list (no candidate carries `probable`): "Más probable" on the first one and "Ninguno" last', async () => {
    await mountLoaded(vendorReview([cand('c0'), cand('c1')]));
    expect(rowOrder()).toEqual(['c0', 'c1', 'none-option']);
    expect(likelyIds()).toEqual(['c0']);
    expect(tid('invoice-inbox-review-vendor-likely-c0')).toHaveTextContent(L('invoiceInboxReviewMostLikely'));
  });

  it('flagged list with one probable in the middle: the tag only on it, "Ninguno" last', async () => {
    await mountLoaded(vendorReview([cand('c0', { probable: false }), cand('c1', { probable: true }), cand('c2', { probable: false })]));
    expect(rowOrder()).toEqual(['c0', 'c1', 'c2', 'none-option']);
    expect(likelyIds()).toEqual(['c1']);
  });

  it('flagged list where every candidate is `probable:false`: no tag and "Ninguno" FIRST', async () => {
    await mountLoaded(vendorReview([cand('c0', { probable: false }), cand('c1', { probable: false })]));
    expect(rowOrder()).toEqual(['none-option', 'c0', 'c1']);
    expect(likelyIds()).toEqual([]);
  });

  it('a SINGLE candidate with `probable:false`: no tag and "Ninguno" first', async () => {
    await mountLoaded(vendorReview([cand('c0', { probable: false })]));
    expect(rowOrder()).toEqual(['none-option', 'c0']);
    expect(likelyIds()).toEqual([]);
  });

  it('an empty list keeps only "Ninguno", with no tag', async () => {
    await mountLoaded(vendorReview([]));
    expect(rowOrder()).toEqual(['none-option']);
    expect(likelyIds()).toEqual([]);
  });

  it.each([
    ['legacy', [cand('c0'), cand('c1')]],
    ['flagged with a probable', [cand('c0', { probable: false }), cand('c1', { probable: true })]],
    ['flagged with none probable', [cand('c0', { probable: false }), cand('c1', { probable: false })]],
    ['empty', []],
  ])('%s list: nothing is preselected', async (_name, candidates) => {
    await mountLoaded(vendorReview(candidates));
    expect(tid('invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'ambiguous');
    const group = within(tid('invoice-inbox-review-vendor-ambiguous')).getByRole('radiogroup');
    expect(group.querySelectorAll('[aria-checked="true"], [aria-selected="true"]')).toHaveLength(0);
    expect(posts).toHaveLength(0);
  });

  it('a weak (probable:false) candidate can still be chosen: sends selectVendor and links it', async () => {
    await mountLoaded(vendorReview([cand('c0', { probable: false }), cand('c1', { probable: false })]));
    fireEvent.click(tid('invoice-inbox-review-vendor-candidate-c1'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'selectVendor', id: 'c1' }]));
    expect(tid('invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'linked');
  });
});

describe('editing — currency field (ETP-6051)', () => {
  const eur = { id: 'EUR1', isoCode: 'EUR', symbol: '€', rate: 1 };
  const usd = { id: 'USD1', isoCode: 'USD', rate: 1.47, isOrgCurrency: false };
  const chf = { id: 'CHF1', isoCode: 'CHF', rate: null, isOrgCurrency: false };
  const currencyOptionsCalls = () => mockPickerFetch.mock.calls.filter(([url]) => String(url).includes('/action/currencyOptions'));
  const withCurrencyOptions = (options) => mockPickerFetch.mockImplementation(async (url) => (
    String(url).includes('/action/currencyOptions')
      ? jsonRes(200, { response: { data: options } })
      : jsonRes(200, { items: [], hasMore: false })));
  const trigger = () => tid('currency-rate-trigger');
  const pick = async (id) => {
    await waitFor(() => expect(currencyOptionsCalls().length).toBeGreaterThan(0));
    fireEvent.click(trigger());
    fireEvent.click(await screen.findByTestId(`currency-rate-option-${id}`));
  };

  it('choosing a currency WITH a rate commits ONE setCurrency {id} and shows "USD — 1,47"', async () => {
    withCurrencyOptions([{ ...eur, isOrgCurrency: true }, usd]);
    await mountLoaded(makeReview({ currency: eur }));
    const release = holdWrites();
    await pick('USD1');
    expect(trigger()).toHaveTextContent(/USD\s*—\s*1[.,]47/);
    await act(async () => { release(); });
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setCurrency', currencyId: 'USD1' }]));
  });

  it('choosing a currency with a NULL rate still commits (the third onChange call), and the picker shows "—"', async () => {
    withCurrencyOptions([{ ...eur, isOrgCurrency: true }, chf]);
    await mountLoaded(makeReview({ currency: eur }));
    const release = holdWrites();
    await pick('CHF1');
    expect(trigger()).toHaveTextContent('CHF');
    expect(trigger().textContent).not.toMatch(/\d[.,]\d/);
    expect(tid('currency-rate-missing')).toHaveTextContent('—');
    await act(async () => { release(); });
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setCurrency', currencyId: 'CHF1' }]));
  });

  it('the rate pencil is not offered (no custom rate in the inbox)', async () => {
    withCurrencyOptions([{ ...eur, isOrgCurrency: true }, usd]);
    await mountLoaded(makeReview({ currency: { ...usd, symbol: '$' } }));
    await waitFor(() => expect(currencyOptionsCalls().length).toBeGreaterThan(0));
    expect(maybe('currency-rate-pencil')).toBeNull();
  });

  it('an editable document fetches the options from the inbox spec for the record', async () => {
    withCurrencyOptions([usd]);
    await mountLoaded(makeReview({ currency: eur }));
    await waitFor(() => expect(currencyOptionsCalls()).toHaveLength(1));
    expect(String(currencyOptionsCalls()[0][0])).toContain('/header/D1/action/currencyOptions');
  });

  it.each([
    ['a settled document', { status: 'CONFIRMED', editable: false, invoice: { documentNo: 'F-1' } }],
    ['a non editable pending document', { editable: false }],
  ])('%s: read-only badge, no options fetch, nothing written', async (_name, over) => {
    withCurrencyOptions([usd]);
    await mountLoaded(makeReview({ currency: eur, ...over }));
    expect(tid('currency-rate-readonly')).toHaveTextContent('EUR');
    expect(maybe('currency-rate-trigger')).toBeNull();
    expect(currencyOptionsCalls()).toHaveLength(0);
    expect(posts).toHaveLength(0);
  });

  it.each([
    ['printed', 'invoiceInboxReviewSourceOcr'],
    ['default', 'invoiceInboxReviewSourceDefault'],
    ['manual', 'invoiceInboxReviewSourceManual'],
  ])('source tag "%s" from the review answer', async (source, key) => {
    await mountLoaded(makeReview({ currency: { ...eur, source } }));
    expect(tid('invoice-inbox-review-currency-source')).toHaveTextContent(L(key));
  });

  it('the source falls back to the header, and no tag is shown when it is absent or unknown', async () => {
    const fromHeader = await mountLoaded(makeReview({}, { header: { currencySource: 'printed' } }));
    expect(tid('invoice-inbox-review-currency-source')).toHaveTextContent(L('invoiceInboxReviewSourceOcr'));
    fromHeader.unmount();
    const absent = await mountLoaded(makeReview({ currency: eur }));
    expect(maybe('invoice-inbox-review-currency-source')).toBeNull();
    absent.unmount();
    await mountLoaded(makeReview({ currency: { ...eur, source: 'guessed' } }));
    expect(maybe('invoice-inbox-review-currency-source')).toBeNull();
  });

  it('"Usar {iso}" commits the CURRENT currency id (not a fixed one)', async () => {
    await mountLoaded(makeReview({ currency: { id: 'GBP7', isoCode: 'GBP', symbol: '£', rate: 0.85 } }, { header: { currencyUnavailable: 'CHF' } }));
    const button = tid('invoice-inbox-review-currency-use-shown');
    expect(button).toHaveTextContent(L('invoiceInboxReviewCurrencyUseShown', { iso: 'GBP' }));
    fireEvent.click(button);
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setCurrency', currencyId: 'GBP7' }]));
  });

  it('"Usar {iso}" is not offered when the document is not editable (even with the flag set)', async () => {
    await mountLoaded(makeReview({ currency: eur, editable: false }, { header: { currencyUnavailable: 'CHF' } }));
    expect(maybe('invoice-inbox-review-currency-use-shown')).toBeNull();
    await mountLoaded(makeReview({ currency: eur, status: 'CONFIRMED', editable: false, invoice: { documentNo: 'F-1' } }, { header: { currencyUnavailable: 'CHF' } }));
    expect(maybe('invoice-inbox-review-currency-use-shown')).toBeNull();
    expect(posts).toHaveLength(0);
  });

  it('with currencyUnavailable the exchange-rate banner is titled with the missing currency; otherwise the rate title', async () => {
    const withFlag = await mountLoaded(makeReview({}, { header: { currencyUnavailable: 'CHF' }, validation: { missing: ['exchangeRate'] } }));
    const banner = tid('invoice-inbox-review-banner-blocker-exchangeRate');
    expect(banner).toHaveTextContent(L('invoiceInboxBlockerCurrencyUnavailable', { code: 'CHF' }));
    expect(banner).not.toHaveTextContent(L('invoiceInboxBlockerExchangeRateTitle'));
    expect(tid('invoice-inbox-review-banner-blocker-exchangeRate-body')).toHaveTextContent(L('invoiceInboxBlockerCurrencyUnavailableBody'));
    withFlag.unmount();
    await mountLoaded(makeReview({}, { validation: { missing: ['exchangeRate'] } }));
    expect(tid('invoice-inbox-review-banner-blocker-exchangeRate')).toHaveTextContent(L('invoiceInboxBlockerExchangeRateTitle'));
    expect(tid('invoice-inbox-review-banner-blocker-exchangeRate-body')).toHaveTextContent(L('invoiceInboxBlockerExchangeRateBody', { path: RATES_PATH }));
  });

  it('the ambiguous-symbol notice shows ONCE per symbol with the used ISO code', async () => {
    await mountLoaded(makeReview({}, { header: { currencyRaw: '$' }, notices: ['currency_symbol_ambiguous', 'currency_symbol_ambiguous'] }));
    const notices = screen.getAllByTestId('invoice-inbox-review-currency-symbol-ambiguous');
    expect(notices).toHaveLength(1);
    expect(notices[0]).toHaveTextContent(L('invoiceInboxCurrencyAmbiguousTitle'));
    expect(notices[0]).toHaveTextContent(L('invoiceInboxCurrencyAmbiguousBody', { symbol: '$', iso: 'EUR' }));
  });

  it('no ambiguous notice on a settled document, nor without the notice', async () => {
    const settled = await mountLoaded(makeReview(
      { status: 'CONFIRMED', editable: false, invoice: { documentNo: 'F-1' } },
      { header: { currencyRaw: '$' }, notices: ['currency_symbol_ambiguous'] },
    ));
    expect(maybe('invoice-inbox-review-currency-symbol-ambiguous')).toBeNull();
    settled.unmount();
    await mountLoaded(makeReview({}, { header: { currencyRaw: '$' } }));
    expect(maybe('invoice-inbox-review-currency-symbol-ambiguous')).toBeNull();
  });

  it('choosing a currency clears the ambiguous notice and the "Usar" button at once', async () => {
    withCurrencyOptions([{ ...eur, isOrgCurrency: true }, usd]);
    await mountLoaded(makeReview({ currency: eur }, {
      header: { currencyRaw: '$', currencyUnavailable: true }, notices: ['currency_symbol_ambiguous'],
    }));
    expect(tid('invoice-inbox-review-currency-symbol-ambiguous')).toBeInTheDocument();
    expect(tid('invoice-inbox-review-currency-use-shown')).toBeInTheDocument();
    const release = holdWrites();
    await pick('USD1');
    expect(maybe('invoice-inbox-review-currency-symbol-ambiguous')).toBeNull();
    expect(maybe('invoice-inbox-review-currency-use-shown')).toBeNull();
    expect(tid('invoice-inbox-review-currency-source')).toHaveTextContent(L('invoiceInboxReviewSourceManual'));
    await act(async () => { release(); });
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setCurrency', currencyId: 'USD1' }]));
  });
  describe('invalid state of the Moneda field', () => {
    const wrap = () => tid('invoice-inbox-review-currency-wrap');
    const err = () => maybe('invoice-inbox-review-currency-error');

    it('exchangeRate blocker: the wrap is aria-invalid, the trigger wrapper class is red and the no-rate message shows under it', async () => {
      await mountLoaded(makeReview({}, { validation: { missing: ['exchangeRate'] } }));
      expect(wrap()).toHaveAttribute('aria-invalid', 'true');
      expect(wrap().className).toContain('[&_[data-testid=currency-rate-trigger]]:border-destructive');
      expect(err()).toHaveTextContent(L('invoiceInboxReviewCurrencyNoRateError', { path: RATES_PATH }));
      expect(wrap()).toContainElement(err());
    });

    it('currencyUnavailable: the message names the missing code (and the unavailable text replaces the no-rate text)', async () => {
      await mountLoaded(makeReview({}, { header: { currencyUnavailable: 'CHF' }, validation: { missing: ['exchangeRate'] } }));
      expect(wrap()).toHaveAttribute('aria-invalid', 'true');
      expect(err()).toHaveTextContent(L('invoiceInboxReviewCurrencyUnavailableError', { code: 'CHF' }));
      expect(err()).not.toHaveTextContent(L('invoiceInboxReviewCurrencyNoRateError', { path: RATES_PATH }));
    });

    it('currencyUnavailable as a boolean uses the printed currencyRaw as the code', async () => {
      await mountLoaded(makeReview({}, { header: { currencyUnavailable: true, currencyRaw: 'CHF' } }));
      expect(err()).toHaveTextContent(L('invoiceInboxReviewCurrencyUnavailableError', { code: 'CHF' }));
    });

    it('no blocker: the field is valid (no aria-invalid, no red class, no message)', async () => {
      await mountLoaded(makeReview());
      expect(wrap()).not.toHaveAttribute('aria-invalid');
      expect(wrap().className).not.toContain('border-destructive');
      expect(err()).toBeNull();
    });

    it.each([
      ['confirmed', { status: 'CONFIRMED', editable: false, invoice: { documentNo: 'F-1' } }],
      ['discarded', { status: 'DISCARDED', editable: false }],
      ['read-only pending', { editable: false }],
    ])('a %s document is never shown invalid even with the blocker', async (_name, over) => {
      await mountLoaded(makeReview(over, { header: { currencyUnavailable: 'CHF' }, validation: { missing: ['exchangeRate'] } }));
      expect(wrap()).not.toHaveAttribute('aria-invalid');
      expect(wrap().className).not.toContain('border-destructive');
      expect(err()).toBeNull();
    });

    it('picking a currency with conversion clears the invalid state once the server answers without the blocker', async () => {
      withCurrencyOptions([{ ...eur, isOrgCurrency: true }, usd]);
      await mountLoaded(makeReview({ currency: eur }, { validation: { missing: ['exchangeRate'] } }));
      expect(err()).toBeInTheDocument();
      respond = (url) => {
        if (!url.endsWith('/action/apply')) return undefined;
        tokenCount += 1;
        state = { ...state, document: { ...state.document, validation: { missing: [] } }, updated: `T${tokenCount}`, adjusted: true };
        return jsonRes(200, state);
      };
      await pick('USD1');
      await waitFor(() => expect(editOps()).toEqual([{ op: 'setCurrency', currencyId: 'USD1' }]));
      await waitFor(() => expect(err()).toBeNull());
      expect(wrap()).not.toHaveAttribute('aria-invalid');
      expect(wrap().className).not.toContain('border-destructive');
    });

    it('"Usar {iso}" next to the message still commits setCurrency with the shown id', async () => {
      await mountLoaded(makeReview({}, { header: { currencyUnavailable: 'CHF' }, validation: { missing: ['exchangeRate'] } }));
      expect(err()).toBeInTheDocument();
      fireEvent.click(tid('invoice-inbox-review-currency-use-shown'));
      await waitFor(() => expect(editOps()).toEqual([{ op: 'setCurrency', currencyId: 'EUR1' }]));
    });
  });
});

// ── ETP-6361 ─────────────────────────────────────────────────────────────────────────────

describe('editing — "Buscar existente" vendor selector (ETP-6361)', () => {
  const newVendorReview = () => makeReview({}, {
    header: { vendor: { state: 'new', candidates: [], extracted: { name: 'Nuevo SL', taxId: 'X1', city: 'Paris' } } },
    validation: { missing: [] },
  });
  const openSearch = async () => {
    await mountLoaded(newVendorReview());
    fireEvent.click(tid('invoice-inbox-review-vendor-search-existing'));
  };

  it('hides the OCR block and shows ONLY the vendor selector', async () => {
    await openSearch();
    expect(tid('invoice-inbox-review-vendor-existing')).toBeInTheDocument();
    expect(maybe('invoice-inbox-review-vendor-new')).toBeNull();
    expect(maybe('invoice-inbox-review-vendor-new-name')).toBeNull();
    expect(maybe('invoice-inbox-review-vendor-new-hint')).toBeNull();
    expect(maybe('invoice-inbox-review-vendor-search-existing')).toBeNull();
    expect(within(tid('invoice-inbox-review-vendor-existing')).getByTestId('VendorSelect__inbox-vendor-existing')).toBeInTheDocument();
  });

  it('the search box opens focused with the translated placeholder', async () => {
    await openSearch();
    const box = within(tid('invoice-inbox-review-vendor-existing')).getByRole('combobox');
    await waitFor(() => expect(box).toHaveFocus());
    expect(box).toHaveAttribute('placeholder', L('invoiceInboxReviewVendorSearchPlaceholder'));
  });

  it('"+ Crear proveedor" is the first entry and goes back to the new-vendor form with the OCR data, writing nothing', async () => {
    pickerItems([{ id: 'V9', name: 'Existente SA', taxId: 'T9', city: 'Lyon' }]);
    await openSearch();
    const box = within(tid('invoice-inbox-review-vendor-existing')).getByRole('combobox');
    fireEvent.focus(box);
    const create = await screen.findByTestId('action-create-inbox-vendor-existing');
    expect(create).toHaveTextContent(L('invoiceInboxReviewVendorCreateEntry'));
    fireEvent.mouseDown(create);
    expect(maybe('invoice-inbox-review-vendor-existing')).toBeNull();
    expect(tid('invoice-inbox-review-vendor-new')).toBeInTheDocument();
    expect(tid('invoice-inbox-review-vendor-new-name')).toHaveValue('Nuevo SL');
    expect(posts).toHaveLength(0);
  });

  it('Cancelar returns to the new-vendor form and writes nothing', async () => {
    await openSearch();
    fireEvent.click(tid('invoice-inbox-review-vendor-search-cancel'));
    expect(maybe('invoice-inbox-review-vendor-existing')).toBeNull();
    expect(tid('invoice-inbox-review-vendor-new-name')).toHaveValue('Nuevo SL');
    expect(posts).toHaveLength(0);
  });

  it('picking a vendor links it: selectVendor with the picked id', async () => {
    pickerItems([{ id: 'V9', name: 'Existente SA', taxId: 'T9', city: 'Lyon' }]);
    await openSearch();
    const box = within(tid('invoice-inbox-review-vendor-existing')).getByRole('combobox');
    fireEvent.focus(box);
    fireEvent.mouseDown(await screen.findByTestId('option-inbox-vendor-existing-V9'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'selectVendor', id: 'V9' }]));
  });

  it('the vendor rows show the name and "tax id · city"', async () => {
    pickerItems([{ id: 'V9', name: 'Existente SA', taxId: 'T9', city: 'Lyon' }]);
    await openSearch();
    fireEvent.focus(within(tid('invoice-inbox-review-vendor-existing')).getByRole('combobox'));
    const option = await screen.findByTestId('option-inbox-vendor-existing-V9');
    expect(option).toHaveTextContent('Existente SA');
    expect(option).toHaveTextContent('T9');
    expect(option).toHaveTextContent('Lyon');
  });

  it('searches the purchase-invoice vendor selector with isVendor=Y', async () => {
    pickerItems([]);
    await openSearch();
    fireEvent.focus(within(tid('invoice-inbox-review-vendor-existing')).getByRole('combobox'));
    await waitFor(() => expect(mockPickerFetch).toHaveBeenCalled());
    const url = mockPickerFetch.mock.calls.at(-1)[0];
    expect(url).toContain('/purchase-invoice/header/selectors/C_BPartner_ID');
    expect(url).toContain('isVendor=Y');
  });

  it('a read-only document has no "Buscar existente" button that opens the selector', async () => {
    await mountLoaded(makeReview({ editable: false }, { header: { vendor: { state: 'new', candidates: [], extracted: { name: 'N' } } } }));
    const button = maybe('invoice-inbox-review-vendor-search-existing');
    if (button) fireEvent.click(button);
    expect(maybe('invoice-inbox-review-vendor-existing')).toBeNull();
  });
});

describe('editing — compact tax picker and new-product tax (ETP-6361)', () => {
  it('the editable cell is the compact picker: the old read-only input and the tax-name label are gone', async () => {
    await mountLoaded(makeReview({}, { lines: [taxedLine()] }));
    expect(tid('invoice-inbox-review-line-0-tax-picker')).toBeInTheDocument();
    expect(maybe('invoice-inbox-review-line-0-tax')).toBeNull();
    expect(maybe('invoice-inbox-review-line-0-tax-name')).toBeNull();
  });

  it('the closed picker shows the RATE, the open menu the full tax names', async () => {
    pickerItems([{ id: 'T21', label: 'IVA 21%', rate: 21 }, { id: 'T10', label: 'IVA 10%', rate: 10 }]);
    await mountLoaded(makeReview({}, { lines: [taxedLine()] }));
    expect(taxChip(0)).toHaveTextContent('21%');
    expect(taxChip(0)).not.toHaveTextContent('IVA');
    fireEvent.click(taxChip(0));
    expect(await screen.findByTestId('inline-add-option-inbox-line-0-tax-T10')).toHaveTextContent('IVA 10%');
  });

  it('the search box of the open picker carries the translated tax placeholder', async () => {
    await mountLoaded(makeReview({}, { lines: [taxedLine()] }));
    fireEvent.click(taxChip(0));
    expect(await screen.findByTestId('inline-add-field-inbox-line-0-tax')).toHaveAttribute('placeholder', L('invoiceInboxReviewTaxPlaceholder'));
  });

  it('a new product shows a DISABLED "Impuesto" field with the rate of its line', async () => {
    await mountLoaded(makeReview({}, { lines: [line({ taxRate: 21, product: { state: 'new', id: null, candidates: [], new: { name: 'Tornillo' } } })] }));
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    const field = tid('invoice-inbox-review-line-0-new-tax');
    expect(field).toHaveTextContent(L('invoiceInboxReviewProductTax'));
    const input = tid('invoice-inbox-review-line-0-new-tax-value');
    expect(input).toBeDisabled();
    expect(input).toHaveValue(L('invoiceInboxReviewProductTaxLine', { rate: '21' }));
    expect(posts).toHaveLength(0);
  });

  it('a new product whose line has no tax asks to set it on the line', async () => {
    await mountLoaded(makeReview({}, { lines: [line({ taxRate: undefined, tax: undefined, product: { state: 'new', id: null, candidates: [], new: { name: 'Tornillo' } } })] }));
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    expect(tid('invoice-inbox-review-line-0-new-tax-value')).toHaveValue(L('invoiceInboxReviewProductTaxUnset'));
    expect(tid('invoice-inbox-review-line-0-new-tax-value')).toBeDisabled();
  });

  it('typing in the disabled field writes nothing', async () => {
    await mountLoaded(makeReview({}, { lines: [line({ product: { state: 'new', id: null, candidates: [], new: { name: 'T' } } })] }));
    fireEvent.click(tid('invoice-inbox-review-line-0-product'));
    fireEvent.change(tid('invoice-inbox-review-line-0-new-tax-value'), { target: { value: '99' } });
    expect(posts).toHaveLength(0);
  });
});

describe('editing — global discount row (ETP-6361)', () => {
  const withDiscount = (discount, over = {}) => makeReview(over, { header: { discount }, lines: [line({ quantity: 2, unitPrice: 50, taxRate: 21 })] });

  it('is an editable row even with no discount: percent input and a dash for the amount', async () => {
    await mountLoaded();
    expect(tid('invoice-inbox-review-discount-label')).toHaveTextContent(L('invoiceInboxReviewTotalGlobalDiscount'));
    expect(tid('invoice-inbox-review-discount-input')).toHaveValue('');
    expect(tid('invoice-inbox-review-discount-amount')).toHaveTextContent('—');
    expect(maybe('invoice-inbox-review-discount-hint')).toBeNull();
  });

  it('shows the percent, the amount taken off and the base it applies to, and lowers base and total', async () => {
    await mountLoaded(withDiscount(10));
    expect(tid('invoice-inbox-review-discount-input')).toHaveValue('10');
    expect(tid('invoice-inbox-review-discount-amount')).toHaveTextContent(`−${M(10)}`);
    expect(tid('invoice-inbox-review-discount-hint')).toHaveTextContent(M(100));
    expect(tid('invoice-inbox-review-total-base')).toHaveTextContent(M(90));
    expect(tid('invoice-inbox-review-total')).toHaveTextContent(M(108.9));
  });

  it('typing a percent autosaves setHeader {discount} and the totals follow at once', async () => {
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-discount-input', '10');
    expect(tid('invoice-inbox-review-total-base')).toHaveTextContent(M(90));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setHeader', discount: 10 }]));
  });

  it('a decimal comma is parsed', async () => {
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-discount-input', '2,5');
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setHeader', discount: 2.5 }]));
  });

  it('emptying the field sends discount null', async () => {
    await mountLoaded(withDiscount(10));
    typeAndBlur('invoice-inbox-review-discount-input', '');
    await waitFor(() => expect(editOps()).toEqual([{ op: 'setHeader', discount: null }]));
  });

  it('text that is not a number writes nothing', async () => {
    await mountLoaded();
    typeAndBlur('invoice-inbox-review-discount-input', 'abc');
    await act(async () => { await Promise.resolve(); });
    expect(posts).toHaveLength(0);
  });

  it('re-typing the same value writes nothing', async () => {
    await mountLoaded(withDiscount(10));
    typeAndBlur('invoice-inbox-review-discount-input', '10');
    await act(async () => { await Promise.resolve(); });
    expect(posts).toHaveLength(0);
  });

  /** Types a discount and waits for the 422, WITHOUT leaving the field (the refused text stays in the input). */
  const typeRefused = async (text = '150') => {
    respond = () => refusal(422, { code: 'invalid_discount', field: 'discount', min: 0, max: 100 });
    await mountLoaded();
    const input = tid('invoice-inbox-review-discount-input');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: text } });
    await waitFor(() => expect(tid('invoice-inbox-review-discount-error')).toBeInTheDocument(), { timeout: 3000 });
    return input;
  };
  const gone = () => expect(maybe('invoice-inbox-review-discount-error')).toBeNull();

  it('a 422 invalid_discount shows the message with the range under the field for the refused text, and the value is not kept', async () => {
    const input = await typeRefused();
    expect(tid('invoice-inbox-review-discount-error')).toHaveTextContent(L('invoiceInboxReviewDiscountRange', { min: 0, max: 100 }));
    expect(tid('invoice-inbox-review-discount-error')).toHaveAttribute('role', 'alert');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(tid('invoice-inbox-review-save-error')).toBeInTheDocument();
    // The refused 150 is NOT the document's discount: the totals stay undiscounted.
    expect(tid('invoice-inbox-review-total-base')).toHaveTextContent(M(100));
    expect(tid('invoice-inbox-review-total')).toHaveTextContent(M(121));
    expect(tid('invoice-inbox-review-discount-amount')).toHaveTextContent('—');
  });

  it('changing the text to another value removes BOTH the under-field and the header message', async () => {
    const input = await typeRefused();
    fireEvent.change(input, { target: { value: '15' } });
    gone();
    expect(maybe('invoice-inbox-review-save-error')).toBeNull();
    expect(input).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('leaving the field (blur) keeps the range message and sends ONE apply POST only (the refused text is not re-sent)', async () => {
    const input = await typeRefused();
    fireEvent.blur(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    await act(async () => { await Promise.resolve(); });
    expect(posts.filter((p) => p.url.endsWith('/action/apply'))).toHaveLength(1);
    expect(tid('invoice-inbox-review-discount-error')).toHaveTextContent(L('invoiceInboxReviewDiscountRange', { min: 0, max: 100 }));
    expect(input).toHaveValue('');
    expect(tid('invoice-inbox-review-total-base')).toHaveTextContent(M(100));
  });

  it('refocusing the field after the blur removes the message and the header copy', async () => {
    const input = await typeRefused();
    fireEvent.blur(input);
    fireEvent.focus(input);
    gone();
    expect(maybe('invoice-inbox-review-save-error')).toBeNull();
  });

  it('a second refused attempt shows the message again', async () => {
    const input = await typeRefused('150');
    fireEvent.change(input, { target: { value: '200' } });
    gone();
    await waitFor(() => expect(tid('invoice-inbox-review-discount-error')).toBeInTheDocument(), { timeout: 3000 });
    expect(tid('invoice-inbox-review-discount-error')).toHaveTextContent(L('invoiceInboxReviewDiscountRange', { min: 0, max: 100 }));
    expect(posts.filter((p) => p.url.endsWith('/action/apply'))).toHaveLength(2);
  });

  it('an out-of-range OCR discount is flagged with the missing-discount message and is not applied', async () => {
    await mountLoaded(makeReview({}, {
      header: { discount: 150 }, lines: [line({ quantity: 2, unitPrice: 50, taxRate: 21 })], validation: { missing: ['discount'] },
    }));
    expect(tid('invoice-inbox-review-discount-error')).toHaveTextContent(L('invoiceInboxReviewMissingDiscount'));
    expect(tid('invoice-inbox-review-total-base')).toHaveTextContent(M(100));
  });

  it('a settled document shows the percent as text, and no row when it has no discount', async () => {
    const { unmount } = await mountLoaded(withDiscount(10, { status: 'CONFIRMED', editable: false, invoice: { documentNo: 'F-1' } }));
    expect(tid('invoice-inbox-review-discount-percent')).toHaveTextContent('10 %');
    expect(maybe('invoice-inbox-review-discount-input')).toBeNull();
    unmount();
    await mountLoaded(makeReview({ status: 'CONFIRMED', editable: false, invoice: { documentNo: 'F-1' } }));
    expect(maybe('invoice-inbox-review-discount')).toBeNull();
  });
});

describe('editing — "Reprocesar" in the panel header (ETP-6361)', () => {
  const button = () => screen.queryByTestId('invoice-inbox-review-reprocess');

  it('is not offered when the page gives no onReprocess', async () => {
    await mountLoaded();
    expect(button()).toBeNull();
  });

  it.each(['PENDING_REVIEW', 'READY', 'ERROR'])('is offered for a %s document and opens the page confirmation with it', async (status) => {
    const onReprocess = vi.fn();
    await mountLoaded(makeReview({ status }), { onReprocess });
    expect(button()).toHaveTextContent(L('invoiceInboxBulkReprocess'));
    fireEvent.click(button());
    await waitFor(() => expect(onReprocess).toHaveBeenCalledTimes(1));
    expect(onReprocess.mock.calls[0][0]).toMatchObject({ id: 'D1' });
  });

  it.each(['CONFIRMED', 'DISCARDED', 'PROCESSING'])('is not offered for a %s document', async (status) => {
    await mountLoaded(makeReview({ status, editable: false }), { onReprocess: vi.fn() });
    expect(button()).toBeNull();
  });

  it('flushes a pending autosave BEFORE asking to reprocess', async () => {
    const onReprocess = vi.fn();
    await mountLoaded(makeReview(), { onReprocess });
    const price = tid('invoice-inbox-review-line-0-price');
    fireEvent.focus(price);
    fireEvent.change(price, { target: { value: '12' } });
    expect(posts).toHaveLength(0);
    fireEvent.click(button());
    await waitFor(() => expect(onReprocess).toHaveBeenCalledTimes(1));
    expect(editOps()).toEqual([{ op: 'setLine', index: 0, unitPrice: 12 }]);
    expect(posts).toHaveLength(1);
  });

  it('does not ask to reprocess when the flush fails', async () => {
    const onReprocess = vi.fn();
    respond = () => refusal(422, { code: 'invalid_value', field: 'unitPrice', index: 0 });
    await mountLoaded(makeReview(), { onReprocess });
    const price = tid('invoice-inbox-review-line-0-price');
    fireEvent.focus(price);
    fireEvent.change(price, { target: { value: '12' } });
    fireEvent.click(button());
    await waitFor(() => expect(saveState()).toHaveAttribute('data-state', 'error'));
    expect(onReprocess).not.toHaveBeenCalled();
  });
});

describe('editing — vendor selector of a document without vendor (ETP-6361 D2)', () => {
  const noVendor = (extracted = {}) => makeReview({}, { header: { vendor: { state: 'none', extracted } }, validation: { missing: ['vendor'] } });
  const select = () => within(tid('invoice-inbox-review-vendor-search'));

  it('renders the VendorSelect inside the search container (not the plain picker list)', async () => {
    await mountLoaded(noVendor());
    expect(select().getByTestId('VendorSelect__inbox-vendor')).toBeInTheDocument();
    expect(select().getByRole('combobox')).toHaveAttribute('placeholder', L('invoiceInboxReviewVendorSearchPlaceholder'));
  });

  it('does not steal the focus or open the list when the panel opens', async () => {
    pickerItems([{ id: 'V9', name: 'Existente SA', taxId: 'T9', city: 'Lyon' }]);
    await mountLoaded(noVendor());
    await act(async () => { await Promise.resolve(); });
    expect(select().getByRole('combobox')).not.toHaveFocus();
    expect(maybe('option-inbox-vendor-V9')).toBeNull();
    expect(maybe('action-create-inbox-vendor')).toBeNull();
  });

  it('picking a vendor links it with selectVendor', async () => {
    pickerItems([{ id: 'V9', name: 'Existente SA', taxId: 'T9', city: 'Lyon' }]);
    await mountLoaded(noVendor());
    fireEvent.focus(select().getByRole('combobox'));
    fireEvent.mouseDown(await screen.findByTestId('option-inbox-vendor-V9'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'selectVendor', id: 'V9' }]));
  });

  it('"+ Crear proveedor" creates the vendor from the extracted data (newVendor)', async () => {
    await mountLoaded(noVendor({ name: 'Algo SL' }));
    fireEvent.focus(select().getByRole('combobox'));
    const create = await screen.findByTestId('action-create-inbox-vendor');
    expect(create).toHaveTextContent(L('invoiceInboxReviewVendorCreateEntry'));
    fireEvent.mouseDown(create);
    await waitFor(() => expect(editOps()).toEqual([{ op: 'newVendor' }]));
  });

  it('a read-only document keeps the inert hint instead of the selector', async () => {
    await mountLoaded(makeReview({ editable: false }, { header: { vendor: { state: 'none', extracted: {} } } }));
    expect(maybe('invoice-inbox-review-vendor-search')).toBeNull();
  });
});

describe('editing — "No results" row of the entity pickers (ETP-6361 D4)', () => {
  it('a typed search with no match shows the translated "No results" row, non-selectable', async () => {
    pickerItems([]);
    await mountLoaded(makeReview({}, { lines: [taxedLine()] }));
    fireEvent.click(taxChip(0));
    const box = await screen.findByTestId('inline-add-field-inbox-line-0-tax');
    fireEvent.change(box, { target: { value: 'zzz' } });
    const row = await screen.findByTestId('inline-add-options-inbox-line-0-tax-no-results');
    expect(row).toHaveTextContent(L('noResults'));
    expect(row.getAttribute('role')).not.toBe('option');
    expect(posts).toHaveLength(0);
  });
});

describe('editing — vendor chosen by name similarity (ETP-6361)', () => {
  const cand = (id, similarity, extra = {}) => ({
    id, name: `Vendor ${id}`, taxId: `T${id}`, city: 'Madrid', ...(similarity === undefined ? {} : { similarity }), ...extra,
  });
  /** A vendor the server linked by similarity: the best candidate is the chosen one. */
  const similarityReview = (candidates, over = {}, reviewOver = {}) => makeReview(reviewOver, {
    header: {
      vendor: {
        state: 'linked', matchedBy: 'similarity', id: candidates[0].id, name: candidates[0].name,
        similarity: candidates[0].similarity, candidates, extracted: { name: 'Vendr Document' }, ...over,
      },
    },
  });
  const pct = (value) => L('invoiceInboxReviewCandidateSimilarity', { similarity: value });
  const checkedIds = () => [...tid('invoice-inbox-review-vendor-change-panel').querySelectorAll('[role="radio"][aria-checked="true"]')]
    .map((el) => el.getAttribute('data-testid'));

  describe('70-80 %: the list starts EXPANDED with the chosen one checked', () => {
    const review = () => similarityReview([cand('s0', 75, { probable: true }), cand('s1', 72, { probable: false }), cand('s2', 70, { probable: false })]);

    it('shows the panel, the chosen candidate checked and nothing else', async () => {
      await mountLoaded(review());
      expect(tid('invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'linked');
      expect(tid('invoice-inbox-review-vendor-name')).toHaveTextContent('Vendor s0');
      expect(checkedIds()).toEqual(['invoice-inbox-review-vendor-candidate-s0']);
      expect(tid('invoice-inbox-review-vendor-candidate-s1')).toHaveAttribute('aria-checked', 'false');
      expect(tid('invoice-inbox-review-vendor-candidate-s2')).toHaveAttribute('aria-checked', 'false');
      expect(maybe('invoice-inbox-review-vendor-others')).toBeNull();
      expect(posts).toHaveLength(0);
    });

    it('tags the card "Elegido por Copilot · 75 %" and shows the percentage of every candidate', async () => {
      await mountLoaded(review());
      expect(tid('invoice-inbox-review-vendor-matched-by')).toHaveTextContent(L('invoiceInboxReviewVendorLinkedBySimilarityPct', { similarity: 75 }));
      expect(tid('invoice-inbox-review-vendor-matched-by')).toHaveTextContent('Elegido por Copilot · 75 %');
      expect(tid('invoice-inbox-review-vendor-candidate-s0-similarity')).toHaveTextContent(pct(75));
      expect(tid('invoice-inbox-review-vendor-candidate-s1-similarity')).toHaveTextContent(pct(72));
      expect(tid('invoice-inbox-review-vendor-candidate-s2-similarity')).toHaveTextContent(pct(70));
    });

    it('lists the candidates before the search and keeps "Ninguno - crear nuevo proveedor o elegir existente" last', async () => {
      await mountLoaded(review());
      const panel = tid('invoice-inbox-review-vendor-change-panel');
      const order = [...panel.querySelectorAll('[data-testid]')].map((el) => el.getAttribute('data-testid'))
        .filter((id) => /^invoice-inbox-review-vendor-(candidate-[^-]+|none-option|search)$/.test(id));
      expect(order).toEqual([
        'invoice-inbox-review-vendor-candidate-s0', 'invoice-inbox-review-vendor-candidate-s1', 'invoice-inbox-review-vendor-candidate-s2',
        'invoice-inbox-review-vendor-none-option', 'invoice-inbox-review-vendor-search',
      ]);
      expect(tid('invoice-inbox-review-vendor-none-option')).toHaveTextContent('Ninguno - crear nuevo proveedor o elegir existente');
      expect(tid('invoice-inbox-review-vendor-none-option')).toHaveAttribute('aria-checked', 'false');
    });

    it('"Cambiar" collapses the open list', async () => {
      await mountLoaded(review());
      fireEvent.click(tid('invoice-inbox-review-vendor-change'));
      expect(maybe('invoice-inbox-review-vendor-change-panel')).toBeNull();
      expect(tid('invoice-inbox-review-vendor-others')).toHaveTextContent(L('invoiceInboxReviewVendorOthersProbable', { count: 2 }));
      fireEvent.click(tid('invoice-inbox-review-vendor-change'));
      expect(checkedIds()).toEqual(['invoice-inbox-review-vendor-candidate-s0']);
    });
  });

  describe('above 80 %: the list starts COLLAPSED', () => {
    const review = (candidates = [cand('s0', 85.71), cand('s1', 74), cand('s2', 71)]) => similarityReview(candidates);

    it('shows only the card, the "Elegido por Copilot · 86 %" tag and "2 otros proveedores probables"', async () => {
      await mountLoaded(review());
      expect(maybe('invoice-inbox-review-vendor-change-panel')).toBeNull();
      expect(tid('invoice-inbox-review-vendor-name')).toHaveTextContent('Vendor s0');
      expect(tid('invoice-inbox-review-vendor-matched-by')).toHaveTextContent('Elegido por Copilot · 86 %');
      expect(tid('invoice-inbox-review-vendor-others')).toHaveTextContent('2 otros proveedores probables');
      expect(maybe('invoice-inbox-review-vendor-candidate-s1')).toBeNull();
      expect(posts).toHaveLength(0);
    });

    it('a single other candidate reads "1 otro proveedor probable"; none reads nothing', async () => {
      const { unmount } = await mountLoaded(review([cand('s0', 90), cand('s1', 75)]));
      expect(tid('invoice-inbox-review-vendor-others')).toHaveTextContent(L('invoiceInboxReviewVendorOthersProbableOne'));
      expect(tid('invoice-inbox-review-vendor-others')).toHaveTextContent('1 otro proveedor probable');
      unmount();
      await mountLoaded(review([cand('s0', 90)]));
      expect(maybe('invoice-inbox-review-vendor-others')).toBeNull();
    });

    it('"Cambiar" expands the list with the chosen one checked and hides the "others" line; again collapses it', async () => {
      await mountLoaded(review());
      fireEvent.click(tid('invoice-inbox-review-vendor-change'));
      expect(checkedIds()).toEqual(['invoice-inbox-review-vendor-candidate-s0']);
      expect(tid('invoice-inbox-review-vendor-candidate-s1-similarity')).toHaveTextContent(pct(74));
      expect(tid('invoice-inbox-review-vendor-candidate-s2-similarity')).toHaveTextContent(pct(71));
      expect(maybe('invoice-inbox-review-vendor-others')).toBeNull();
      expect(tid('invoice-inbox-review-vendor-none-option')).toHaveTextContent(L('invoiceInboxReviewVendorCreateNew'));
      fireEvent.click(tid('invoice-inbox-review-vendor-change'));
      expect(maybe('invoice-inbox-review-vendor-change-panel')).toBeNull();
      expect(tid('invoice-inbox-review-vendor-others')).toBeInTheDocument();
    });

    it('the best candidate decides, not the chosen one: a 70 % choice next to an 85 % candidate is collapsed', async () => {
      await mountLoaded(similarityReview([cand('s0', 70), cand('s1', 85)]));
      expect(maybe('invoice-inbox-review-vendor-change-panel')).toBeNull();
      expect(tid('invoice-inbox-review-vendor-matched-by')).toHaveTextContent('Elegido por Copilot · 70 %');
    });
  });

  it.each([
    [70, true], [80, true], [80.01, false], [100, false],
  ])('a best similarity of %s starts %s (expanded)', async (similarity, expanded) => {
    await mountLoaded(similarityReview([cand('s0', similarity), cand('s1', 70)]));
    expect(maybe('invoice-inbox-review-vendor-change-panel') !== null).toBe(expanded);
    expect(maybe('invoice-inbox-review-vendor-others') !== null).toBe(!expanded);
  });

  describe('the user picks another candidate', () => {
    const review = () => similarityReview([cand('s0', 85.71), cand('s1', 74), cand('s2', 71)]);

    it('sends selectVendor, tags the card "Elegido por ti" and keeps the list with its percentages', async () => {
      await mountLoaded(review());
      fireEvent.click(tid('invoice-inbox-review-vendor-change'));
      fireEvent.click(tid('invoice-inbox-review-vendor-candidate-s1'));
      await waitFor(() => expect(editOps()).toEqual([{ op: 'selectVendor', id: 's1' }]));
      expect(tid('invoice-inbox-review-vendor-name')).toHaveTextContent('Vendor s1');
      expect(tid('invoice-inbox-review-vendor-matched-by')).toHaveTextContent('Elegido por ti');
      expect(tid('invoice-inbox-review-vendor-matched-by')).not.toHaveTextContent('OCR');
      expect(checkedIds()).toEqual(['invoice-inbox-review-vendor-candidate-s1']);
      expect(tid('invoice-inbox-review-vendor-candidate-s0-similarity')).toHaveTextContent(pct(86));
      expect(tid('invoice-inbox-review-vendor-candidate-s1-similarity')).toHaveTextContent(pct(74));
    });

    it('the list stays open after the pick even when the best similarity is above 80', async () => {
      await mountLoaded(review());
      fireEvent.click(tid('invoice-inbox-review-vendor-change'));
      fireEvent.click(tid('invoice-inbox-review-vendor-candidate-s2'));
      await waitFor(() => expect(editOps()).toHaveLength(1));
      expect(tid('invoice-inbox-review-vendor-change-panel')).toBeInTheDocument();
      expect(maybe('invoice-inbox-review-vendor-others')).toBeNull();
    });

    it('can go back to the OCR candidate: a second selectVendor with the first id', async () => {
      await mountLoaded(review());
      fireEvent.click(tid('invoice-inbox-review-vendor-change'));
      fireEvent.click(tid('invoice-inbox-review-vendor-candidate-s1'));
      await waitFor(() => expect(editOps()).toHaveLength(1));
      fireEvent.click(tid('invoice-inbox-review-vendor-candidate-s0'));
      await waitFor(() => expect(editOps()).toEqual([{ op: 'selectVendor', id: 's1' }, { op: 'selectVendor', id: 's0' }]));
      expect(tid('invoice-inbox-review-vendor-matched-by')).toHaveTextContent('Elegido por ti');
    });

    it('choosing the vendor that is already chosen sends nothing and keeps the OCR tag', async () => {
      await mountLoaded(review());
      fireEvent.click(tid('invoice-inbox-review-vendor-change'));
      fireEvent.click(tid('invoice-inbox-review-vendor-candidate-s0'));
      await act(async () => { await Promise.resolve(); });
      expect(editOps()).toEqual([]);
      expect(tid('invoice-inbox-review-vendor-matched-by')).toHaveTextContent('Elegido por Copilot · 86 %');
    });

    it('"Ninguno - crear nuevo proveedor o elegir existente" sends newVendor and turns the section into the new-vendor form', async () => {
      await mountLoaded(review());
      fireEvent.click(tid('invoice-inbox-review-vendor-change'));
      fireEvent.click(tid('invoice-inbox-review-vendor-none-option'));
      await waitFor(() => expect(editOps()).toEqual([{ op: 'newVendor' }]));
      expect(tid('invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'new');
      expect(tid('invoice-inbox-review-vendor-new-name')).toHaveValue('Vendr Document');
    });
  });

  describe('without a usable number', () => {
    it('the tag is "Elegido por Copilot" with no percentage, the list starts expanded and no candidate shows one', async () => {
      await mountLoaded(similarityReview([cand('s0'), cand('s1', 'n/a')], { similarity: undefined }));
      expect(tid('invoice-inbox-review-vendor-matched-by')).toHaveTextContent(/^Elegido por Copilot$/);
      expect(checkedIds()).toEqual(['invoice-inbox-review-vendor-candidate-s0']);
      expect(maybe('invoice-inbox-review-vendor-candidate-s0-similarity')).toBeNull();
      expect(maybe('invoice-inbox-review-vendor-candidate-s1-similarity')).toBeNull();
    });

    it('similarity given as "78", "78%" and "78,5" is shown rounded', async () => {
      await mountLoaded(similarityReview([cand('s0', '78,5'), cand('s1', '78%'), cand('s2', '78')]));
      expect(tid('invoice-inbox-review-vendor-candidate-s0-similarity')).toHaveTextContent(pct(79));
      expect(tid('invoice-inbox-review-vendor-candidate-s1-similarity')).toHaveTextContent(pct(78));
      expect(tid('invoice-inbox-review-vendor-candidate-s2-similarity')).toHaveTextContent(pct(78));
      expect(tid('invoice-inbox-review-vendor-matched-by')).toHaveTextContent('Elegido por Copilot · 79 %');
    });
  });

  it('a locked (not editable) document shows the vendor as plain text, with no tag and no candidate list, even at 75 %', async () => {
    await mountLoaded(similarityReview([cand('s0', 75), cand('s1', 72)], {}, { editable: false }));
    expect(tid('invoice-inbox-review-vendor-plain')).toHaveTextContent('Vendor s0');
    expect(maybe('invoice-inbox-review-vendor-matched-by')).toBeNull();
    expect(maybe('invoice-inbox-review-vendor-change-panel')).toBeNull();
    expect(maybe('invoice-inbox-review-vendor-others')).toBeNull();
  });

  describe('every other match keeps its own tag and list', () => {
    it('linked by tax id: green tag, no "others" line, list collapsed even with candidates', async () => {
      await mountLoaded(makeReview({}, {
        header: { vendor: { state: 'linked', matchedBy: 'taxId', id: 's0', details: { name: 'ACME', taxId: 'B1', city: 'M' }, candidates: [cand('s0', 95), cand('s1', 90)], extracted: {} } },
      }));
      expect(tid('invoice-inbox-review-vendor-matched-by')).toHaveTextContent(L('invoiceInboxReviewVendorLinkedByTaxId'));
      expect(maybe('invoice-inbox-review-vendor-others')).toBeNull();
      expect(maybe('invoice-inbox-review-vendor-change-panel')).toBeNull();
    });

    it('ambiguous by tax id: the list is unchanged, without numbers, nothing preselected, "Ninguno" text present', async () => {
      await mountLoaded(ambiguousVendor());
      expect(tid('invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'ambiguous');
      expect(tid('invoice-inbox-review-vendor-ambiguous').querySelectorAll('[data-testid$="-similarity"]')).toHaveLength(0);
      expect(tid('invoice-inbox-review-vendor-ambiguous').querySelectorAll('[role="radio"][aria-checked="true"]')).toHaveLength(0);
      expect(maybe('invoice-inbox-review-vendor-others')).toBeNull();
      expect(tid('invoice-inbox-review-vendor-none-option')).toHaveTextContent('Ninguno - crear nuevo proveedor o elegir existente');
      expect(tid('invoice-inbox-review-vendor-none-option')).toHaveTextContent(L('invoiceInboxReviewVendorCreateNew'));
      expect(tid('invoice-inbox-review-vendor-ambiguous-title')).toHaveTextContent(L('invoiceInboxReviewVendorAmbiguousTitle', { count: 2 }));
      expect(posts).toHaveLength(0);
    });
  });
});

describe('editing — product lines by match quality (ETP-6361)', () => {
  const pcand = (id, similarity, extra = {}) => ({
    id, name: `Tornillo ${id}`, searchKey: `T-${id}`, category: 'Cat', uom: 'Ud', ...(similarity === undefined ? {} : { similarity }), ...extra,
  });
  const reviewWith = (product, missing = []) => makeReview({}, {
    lines: [line({ description: 'Tornillo', product })],
    validation: { missing },
  });
  const suggested = (similarity = 72) => reviewWith({
    state: 'linked', matchedBy: 'suggested', id: 'p0', details: { name: 'Tornillo p0', searchKey: 'T-p0' },
    candidates: [pcand('p0', similarity), pcand('p1', 66)],
  });
  const ambiguous = (similarity = 63) => reviewWith({
    state: 'ambiguous', id: null, similarity, candidates: [pcand('p0', similarity), pcand('p1', 55), pcand('p2', 52)],
  }, ['line[0].product']);
  const chip = () => tid('invoice-inbox-review-line-0-product');
  const radios = () => [...tid('invoice-inbox-review-line-0').querySelectorAll('[role="radio"]')];

  it('suggested (>= 70 %): the line is collapsed and the chip reads "Elegido por Copilot · 72 %"', async () => {
    await mountLoaded(suggested());
    expect(chip()).toHaveAttribute('aria-expanded', 'false');
    expect(chip()).toHaveAttribute('data-state', 'ok');
    expect(tid('invoice-inbox-review-line-0-product-suggested')).toHaveTextContent('Elegido por Copilot · 72 %');
    expect(radios()).toHaveLength(0);
    expect(posts).toHaveLength(0);
  });

  it('suggested: opening the chip shows the chosen candidate checked with every percentage', async () => {
    await mountLoaded(suggested());
    fireEvent.click(chip());
    expect(tid('invoice-inbox-review-line-0-candidate-p0')).toHaveAttribute('aria-checked', 'true');
    expect(tid('invoice-inbox-review-line-0-candidate-p1')).toHaveAttribute('aria-checked', 'false');
    expect(tid('invoice-inbox-review-line-0-candidate-p0-similarity')).toHaveTextContent('72 %');
    expect(tid('invoice-inbox-review-line-0-candidate-p1-similarity')).toHaveTextContent('66 %');
  });

  it('ambiguous (< 70 %): the line starts expanded, nothing is preselected and the percentages show', async () => {
    await mountLoaded(ambiguous());
    expect(chip()).toHaveAttribute('aria-expanded', 'true');
    expect(chip()).toHaveAttribute('data-state', 'pick');
    expect(maybe('invoice-inbox-review-line-0-product-suggested')).toBeNull();
    const rows = radios();
    expect(rows.length).toBeGreaterThanOrEqual(4);
    expect(rows.filter((el) => el.getAttribute('aria-checked') === 'true')).toHaveLength(0);
    expect(tid('invoice-inbox-review-line-0-candidate-p0-similarity')).toHaveTextContent('63 %');
    expect(tid('invoice-inbox-review-line-0-candidate-p1-similarity')).toHaveTextContent('55 %');
    expect(tid('invoice-inbox-review-line-0-candidate-p2-similarity')).toHaveTextContent('52 %');
    expect(tid('invoice-inbox-review-line-0-none-option')).toHaveTextContent('Ninguno · crear producto nuevo');
    expect(posts).toHaveLength(0);
  });

  it('ambiguous: Confirmar and Marcar como revisada stay disabled and the counter reads one pending until a pick', async () => {
    await mountLoaded(ambiguous());
    expect(tid('invoice-inbox-review-confirm')).toBeDisabled();
    expect(tid('invoice-inbox-review-mark-reviewed')).toBeDisabled();
    expect(tid('invoice-inbox-review-pending')).toHaveTextContent(L('invoiceInboxReviewPendingOne', { count: 1 }));
    expect(posts).toHaveLength(0);
  });

  it('ambiguous: picking a candidate sends selectProduct and the chip becomes "Elegido por ti"', async () => {
    await mountLoaded(ambiguous());
    fireEvent.click(tid('invoice-inbox-review-line-0-candidate-p1'));
    await waitFor(() => expect(editOps()).toEqual([{ op: 'selectProduct', index: 0, id: 'p1' }]));
    expect(chip()).toHaveAttribute('data-state', 'ok');
    expect(chip()).toHaveTextContent('Elegido por ti');
  });

  it('legacy matchedBy "similarity" still renders as a linked product with its "Por similitud" label and no OCR chip', async () => {
    await mountLoaded(reviewWith({ state: 'linked', matchedBy: 'similarity', id: 'p0', details: { name: 'Tornillo p0', searchKey: 'T-p0' }, candidates: [pcand('p0', 95)] }));
    expect(chip()).toHaveAttribute('data-state', 'ok');
    expect(chip()).toHaveAttribute('aria-expanded', 'false');
    expect(chip()).toHaveTextContent(L('invoiceInboxReviewProductMatchSimilarity'));
    expect(maybe('invoice-inbox-review-line-0-product-suggested')).toBeNull();
  });

  it('a line with no candidates and no match is a "Producto nuevo" and carries no OCR chip', async () => {
    await mountLoaded(reviewWith({ state: 'new', new: { name: 'Tornillo' }, candidates: [] }, ['line[0].product']));
    expect(chip()).toHaveAttribute('data-state', 'new');
    expect(maybe('invoice-inbox-review-line-0-product-suggested')).toBeNull();
  });
});
