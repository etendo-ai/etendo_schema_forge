// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxConfirmDialog.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxMatchingResultDialog.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxPage.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxTable.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxRowActions.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewDrawer.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewHeader.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewForm.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewVendor.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewLines.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewBanners.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewTotals.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxReviewModel.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxMoney.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewFooter.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxReviewNav.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxReview.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxReviewEditor.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewInputs.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewPickers.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewSaveStatus.jsx
// @covers tools/app-shell/src/components/contract-ui/InlineSearchCombo.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxConfirmModel.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxInvoiceLink.jsx
// New file justification: invoice-inbox-upload-and-status.mocked.spec.js covers the list, uploads and
// discard of the window; the review panel is a different flow (open, walk, close, states) with its
// own mocked `review` action, so it gets its own spec instead of growing that one.
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';

/**
 * Invoice Inbox — review panel (mocked): the panel flows in a real browser, one test per journey.
 *
 * P1 opens, walks, discards and closes the panel; P2 edits a document, resolves its products and
 * confirms it into the matching dialog; P4 reports the review time on a real close, next and
 * pagehide; P5 checks the layout at narrow widths; P6 walks the blockers that are fixed outside the
 * panel (a missing exchange rate, a vendor with no billing address), the address of an existing
 * vendor, a corrupt PDF and a vendor created by another document meanwhile. The vendor journey lives in
 * invoice-inbox-review-matching.mocked.spec.js. The behavior of each component (cells, banners,
 * refusals, read-only states, totals, dialogs) is tested in Vitest under
 * tools/app-shell/src/windows/custom/invoice-inbox/__tests__: add a case there, or a step to one of
 * these flows, never a new test() for one component.
 *
 * The fake `apply` / `mark-reviewed` follows plan 9.2: the token travels in the body, every answer
 * is the review body of the saved row, the server recomputes the verdict and the status. Routes
 * are installed AFTER login().
 */

const SPEC = 'invoice-inbox';

const row = (id, status, extra = {}) => ({
  id, status, fileName: `${id}.pdf`, source: 'UPLOAD', created: '2026-08-10T09:30:00Z', ...extra,
});

function review(id, status = 'READY', over = {}, doc = {}) {
  const { header: headerOver, ...docRest } = doc;
  return {
    id, status, errorCode: null, reviewed: false, adjusted: false, editable: true, updated: 'T0',
    fileName: `${id}.pdf`, sender: 'ana@proveedor.com', source: 'EMAIL', created: '2026-08-10T09:30:00Z',
    invoice: null, currency: { id: 'EUR1', isoCode: 'EUR', symbol: '€', scale: 2 },
    document: {
      header: {
        vendor: { state: 'linked', matchedBy: 'taxId', details: { name: 'ACME SL', taxId: 'B1234', city: 'Madrid' }, candidates: [], extracted: {} },
        documentNo: `N-${id}`, invoiceDate: '2026-08-01', totalAmount: 121, totalSource: 'lines',
        duplicate: { state: 'none', invoices: [], inbox: [] },
        ...headerOver,
      },
      lines: [{ index: 0, description: 'Widget', quantity: 2, unitPrice: 50, taxRate: 21, tax: { state: 'resolved', matchedBy: 'rate', id: 'T21', name: 'IVA 21%', rate: 21, docTaxAmount: 'D' }, product: { state: 'linked', matchedBy: 'exact', details: { name: 'Widget A', searchKey: 'W-1' } } }],
      validation: { missing: [] },
      ...docRest,
    },
    ...over,
  };
}

function matches(rowData, criteria) {
  return criteria.every(({ fieldName, operator, value }) => {
    const actual = rowData[fieldName];
    return operator === 'inSet' ? value.includes(actual) : actual === value;
  });
}

// ── Fake of `apply` / `mark-reviewed` (independent of the SPA's optimistic copy) ─────────────────

/** The tax selector's catalogue (`C_Tax_ID`): the options carry no rate, as the real selector may not expose one. */
const TAXES = {
  T21: { name: 'IVA 21%', rate: 21 }, T10: { name: 'IVA 10%', rate: 10 }, T4: { name: 'IVA 4%', rate: 4 },
};

const refusal = (status, code, extra = {}) => ({ status, body: { error: { code, status, ...extra } } });

/** The validator's verdict (plan 9.2.4 / 9.2.5), reduced to what these flows touch. */
function missingOf(doc) {
  const missing = [];
  const vendor = doc.header.vendor ?? {};
  if (vendor.state === 'linked' || (vendor.state === 'new' && String(vendor.extracted?.name ?? '').trim())) {
    // resolved
  } else {
    missing.push('vendor');
  }
  if (!doc.header.invoiceDate) missing.push('invoiceDate');
  if (doc.header.noRate) missing.push('exchangeRate');
  if (!doc.lines.length) missing.push('lines');
  doc.lines.forEach((l) => {
    const product = l.product ?? {};
    const fresh = product.new ?? {};
    const productOk = product.state === 'linked'
      || (product.state === 'new' && String(fresh.name ?? l.description ?? '').trim() && fresh.categoryId && fresh.uomId);
    if (!productOk) missing.push(`line[${l.index}].product`);
    if (l.taxRate == null) missing.push(`line[${l.index}].tax`);
    if (l.quantity == null) missing.push(`line[${l.index}].quantity`);
    if (l.unitPrice == null) missing.push(`line[${l.index}].unitPrice`);
  });
  return missing;
}

function applyOp(doc, op, catalog) {
  const { header } = doc;
  const lineAt = (index) => doc.lines.find((l) => l.index === index);
  const named = (list, id) => (list ?? []).find((item) => item.id === id);
  switch (op.op) {
    case 'setHeader':
      if ('documentNo' in op) header.documentNo = op.documentNo;
      if ('invoiceDate' in op) { if (op.invoiceDate) header.invoiceDate = op.invoiceDate; else delete header.invoiceDate; }
      if ('discount' in op) { if (op.discount) header.discount = op.discount; else delete header.discount; }
      break;
    case 'setLine': {
      const l = lineAt(op.index);
      for (const k of ['description', 'quantity', 'unitPrice']) if (k in op) l[k] = op[k];
      if ('taxRate' in op) { l.taxRate = op.taxRate; l.tax = op.taxRate == null ? null : { state: 'resolved', rate: op.taxRate }; }
      if ('taxId' in op) {
        const chosen = TAXES[op.taxId];
        l.taxRate = chosen.rate;
        l.tax = { state: 'resolved', matchedBy: 'manual', id: op.taxId, name: chosen.name, rate: chosen.rate, docTaxAmount: chosen.docTaxAmount ?? 'D' };
      }
      if ('discount' in op) { if (!op.discount) delete l.discount; else l.discount = op.discount; }
      break;
    }
    case 'addLine': {
      const prev = doc.lines.at(-1);
      doc.lines.push({
        index: Math.max(-1, ...doc.lines.map((l) => l.index)) + 1, description: '', quantity: 1, unitPrice: 0,
        ...(prev?.taxRate == null ? {} : { taxRate: prev.taxRate, tax: { state: 'resolved', rate: prev.taxRate } }),
        product: { state: 'none', candidates: [] },
      });
      break;
    }
    case 'removeLine':
      doc.lines = doc.lines.filter((l) => l.index !== op.index);
      break;
    case 'selectVendor': {
      const found = named(header.vendor.candidates, op.id) ?? named(catalog.vendors, op.id);
      header.vendor = {
        state: 'linked', matchedBy: 'manual', id: op.id, candidates: header.vendor.candidates ?? [], extracted: header.vendor.extracted ?? {},
        details: { name: found.name, taxId: found.taxId, city: found.city },
      };
      break;
    }
    case 'newVendor': {
      const { candidates = [], extracted = {} } = header.vendor;
      header.vendor = { state: 'new', candidates, extracted: { ...extracted, ...(op.fields ?? {}) } };
      break;
    }
    case 'linkedVendorAddress':
      // The address of the document that will be created on an existing vendor without one.
      header.vendor = { ...header.vendor, addressDraft: { ...(header.vendor.addressDraft ?? {}), ...(op.fields ?? {}) } };
      break;
    case 'selectProduct': {
      const l = lineAt(op.index);
      const found = named(l.product.candidates, op.id) ?? named(catalog.products, op.id);
      l.product = { state: 'linked', matchedBy: 'manual', id: op.id, candidates: l.product.candidates ?? [], details: { name: found.name, searchKey: found.searchKey } };
      break;
    }
    case 'newProduct': {
      const l = lineAt(op.index);
      const fresh = { name: l.description, ...(l.product.new ?? {}) };
      if ('name' in op) fresh.name = op.name;
      if ('categoryId' in op) { fresh.categoryId = op.categoryId; fresh.category = named(catalog.categories, op.categoryId)?.name; }
      if ('uomId' in op) { fresh.uomId = op.uomId; fresh.uom = named(catalog.uoms, op.uomId)?.name; }
      l.product = { state: 'new', id: null, candidates: l.product.candidates ?? [], new: fresh };
      break;
    }
    default:
      throw new Error(`fake server: unknown op ${op.op}`);
  }
}

/** Runs the 9.2.5 recompute that the flows can see: verdict, status, token, ADJUSTED. */
function settle(doc, { adjusted }) {
  doc.document.validation = { missing: missingOf(doc.document) };
  if (['PENDING_REVIEW', 'READY', 'ERROR'].includes(doc.status) && doc.errorCode !== 'FOREIGN_RECEIVER') {
    const valid = doc.document.validation.missing.length === 0;
    doc.status = valid ? 'PENDING_REVIEW' : 'ERROR';
    doc.errorCode = valid ? null : 'MISSING_FIELDS';
    doc.reviewed = false;
  }
  if (adjusted) doc.adjusted = true;
}

async function handleWrite(state, id, kind, body) {
  const doc = state.docs[id];
  state.log.push(`POST ${kind} ${id}`);
  if (state.hold) await state.hold;
  if (kind === 'apply' && state.applyDelayMs) await new Promise((resolve) => setTimeout(resolve, state.applyDelayMs));
  const forced = state.refuse?.(kind, body);
  if (forced) return forced;
  if (!doc) return refusal(404, 'not_found');
  if (body.updated !== doc.updated) return refusal(409, 'stale_document');
  if (['CONFIRMED', 'DISCARDED'].includes(doc.status) || doc.editable === false) return refusal(409, 'not_editable', { documentStatus: doc.status });
  if (kind === 'apply') {
    const working = structuredClone(doc);
    for (const op of body.operations) {
      if (op.op === 'setCurrency') applySetCurrency(working, op, state);
      else applyOp(working.document, op, state.catalog);
    }
    settle(working, { adjusted: true });
    working.updated = `T${++state.tokens}`;
    state.docs[id] = working;
    return { status: 200, body: working };
  }
  if (doc.status === 'READY') return { status: 200, body: doc };
  if (doc.status !== 'PENDING_REVIEW') return refusal(409, 'not_reviewable', { documentStatus: doc.status });
  const missing = missingOf(doc.document);
  if (missing.length) {
    // The server stores the verdict: the row moves to ERROR with a NEW token, both answered in the refusal.
    const stored = { ...structuredClone(doc), status: 'ERROR', errorCode: 'MISSING_FIELDS', updated: `T${++state.tokens}` };
    stored.document.validation = { missing };
    state.docs[id] = stored;
    return refusal(422, 'not_valid', { missing, documentStatus: 'ERROR', updated: stored.updated });
  }
  const next = { ...structuredClone(doc), status: 'READY', reviewed: true, updated: `T${++state.tokens}` };
  state.docs[id] = next;
  return { status: 200, body: next };
}

/** ETP-6051: the registered currencies of the tenant (the `currencyOptions` answer). GBP has no conversion, so it is not listed. */
const CURRENCY_OPTIONS = [
  { id: 'EUR1', isoCode: 'EUR', rate: 1, isOrgCurrency: true },
  { id: 'USD1', isoCode: 'USD', rate: 1.47, isOrgCurrency: false },
];

/** `setCurrency`: the server takes the system conversion of the chosen currency, drops the unavailable flag and the ambiguity notice. */
function applySetCurrency(working, op, state) {
  const chosen = (state.currencyOptions ?? CURRENCY_OPTIONS).find((c) => c.id === op.currencyId);
  if (!chosen) throw new Error(`fake server: currency ${op.currencyId} is not registered`);
  const { header } = working.document;
  delete header.currencyUnavailable;
  header.noRate = chosen.rate == null;
  header.currencyId = chosen.id;
  header.currencySource = 'manual';
  working.document.notices = (working.document.notices ?? []).filter((n) => (n?.code ?? n) !== 'currency_symbol_ambiguous');
  working.currency = { id: chosen.id, isoCode: chosen.isoCode, symbol: chosen.isoCode === 'USD' ? '$' : '€', scale: 2, rate: chosen.rate, source: 'manual' };
}

const CATALOG = {
  vendors: [{ id: 'V9', name: 'Proveedor Nuevo SA', taxId: 'A9', city: 'Leon' }],
  products: [{ id: 'P9', name: 'Tornillo M8', searchKey: 'TM8' }],
  categories: [{ id: 'C1', name: 'Ferretería' }, { id: 'C2', name: 'Oficina' }],
  uoms: [{ id: 'U1', name: 'Caja' }, { id: 'U2', name: 'Unidad' }],
  taxes: Object.entries(TAXES).map(([id, tax]) => ({ id, name: tax.name })),
};
const SELECTOR_LISTS = { C_Tax_ID: 'taxes', C_BPartner_ID: 'vendors', M_Product_ID: 'products', M_Product_Category_ID: 'categories', C_UOM_ID: 'uoms', C_Country_ID: 'categories' };

async function installSelectors(page, state) {
  await page.route('**/selectors/**', async (route) => {
    const url = new URL(route.request().url());
    (state.selectorUrls ??= []).push(url.href);
    const column = url.pathname.split('/selectors/')[1];
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const items = (state.catalog[SELECTOR_LISTS[column]] ?? [])
      .filter((item) => !q || item.name.toLowerCase().includes(q))
      .map((item) => ({ ...item, label: item.name }));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items, hasMore: false }) });
  });
}

/** ETP-6051: the confirm action of the fake server (answers the 9.2 contract: invoice, createdProducts, totalMismatch). */
async function handleConfirm(state, id, body) {
  const doc = state.docs[id];
  state.log.push(`POST confirm ${id}`);
  state.confirms.push({ id, body });
  if (state.confirmHold) await state.confirmHold;
  const forced = state.confirmRefuse?.[id];
  if (forced) return forced;
  const failure = state.confirmFail?.[id];
  if (failure && doc) {
    // The server stores the reason as an identifier on the row (ERROR / CONFIRM_FAILED) and refuses with it.
    state.docs[id] = { ...structuredClone(doc), status: 'ERROR', errorCode: 'CONFIRM_FAILED', errorInfo: failure, updated: `T${++state.tokens}` };
    return refusal(422, 'confirm_failed', { detailCode: failure.code, detailParams: failure.params });
  }
  if (!doc) return refusal(404, 'not_found');
  if (body?.updated != null && body.updated !== doc.updated) return refusal(409, 'stale_document');
  const retry = doc.status === 'ERROR' && ['CONFIRM_FAILED', 'MISSING_FIELDS'].includes(doc.errorCode);
  if (!['PENDING_REVIEW', 'READY'].includes(doc.status) && !retry) return refusal(409, 'not_confirmable', { documentStatus: doc.status });
  state.invoiceSeq += 1;
  const documentNo = `FC${1000142 + state.invoiceSeq}`;
  const invoice = { id: `inv-${id}`, documentNo, identifier: documentNo };
  state.docs[id] = { ...structuredClone(doc), status: 'CONFIRMED', editable: false, invoice, updated: `T${++state.tokens}` };
  const target = state.rows.find((r) => r.id === id);
  if (target) Object.assign(target, { status: 'CONFIRMED', invoice: invoice.id, 'invoice$documentNo': documentNo });
  return {
    status: 200,
    body: {
      id, status: 'CONFIRMED', invoice, adjusted: Boolean(doc.adjusted), createdVendor: false, createdProducts: 0,
      totalMismatch: Boolean(state.mismatch?.has(id)), alreadyConfirmed: Boolean(state.replay?.has(id)),
      // ETP-6520: the per-line matching result; the key is left out unless the test sets it (older backend).
      ...(state.matching && id in state.matching ? { matching: state.matching[id] } : {}),
    },
  };
}

async function installInboxMock(page, state) {
  state.confirms = [];
  state.reviewTimes = [];
  state.invoiceSeq = 0;
  state.reviewReads = [];
  state.writes = [];
  state.log = [];
  state.docs = {};
  state.tokens = 0;
  state.catalog = CATALOG;
  /** The live document of an id: the seeded one (`state.reviews`) or the default review. */
  const live = (id) => (state.docs[id] ??= structuredClone(state.reviews?.[id] ?? review(id)));
  await installSelectors(page, state);
  await page.route(`**/sws/neo/${SPEC}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const reviewMatch = url.pathname.match(/\/header\/([^/]+)\/action\/review$/);
    if (req.method() === 'GET' && reviewMatch) {
      const id = decodeURIComponent(reviewMatch[1]);
      state.reviewReads.push(id);
      state.log.push(`GET review ${id}`);
      const custom = state.reviews?.[id];
      if (custom?.httpStatus) { await json(custom.httpStatus, custom.body); return; }
      await json(200, live(id));
      return;
    }
    if (req.method() === 'GET' && /\/header\/[^/]+\/action\/currencyOptions$/.test(url.pathname)) {
      state.currencyOptionReads = (state.currencyOptionReads ?? 0) + 1;
      await json(200, { response: { data: state.currencyOptions ?? CURRENCY_OPTIONS } });
      return;
    }
    const write = url.pathname.match(/\/header\/([^/]+)\/action\/(apply|mark-reviewed)$/);
    if (req.method() === 'POST' && write) {
      const id = decodeURIComponent(write[1]);
      live(id);
      const result = await handleWrite(state, id, write[2], req.postDataJSON());
      state.applied = [...(state.applied ?? []), { id, kind: write[2], body: req.postDataJSON(), status: result.status }];
      await json(result.status, result.body);
      return;
    }
    // ETP-6615: the review-time reports of the panel are not document writes (they never touch the row's token).
    if (req.method() === 'POST' && url.pathname.endsWith('/review-time')) {
      const body = req.postDataJSON();
      state.reviewTimes.push(...body.entries);
      await json(200, { applied: body.entries.length, ignored: 0, results: body.entries.map((e) => ({ id: e.id, outcome: 'applied' })) });
      return;
    }
    const confirm = url.pathname.match(/\/header\/([^/]+)\/action\/confirm$/);
    if (req.method() === 'POST' && confirm) {
      const id = decodeURIComponent(confirm[1]);
      live(id);
      const result = await handleConfirm(state, id, req.postDataJSON());
      await json(result.status, result.body);
      return;
    }
    const discard = url.pathname.match(/\/header\/([^/]+)\/action\/discard$/);
    if (req.method() === 'POST' && discard) {
      const id = decodeURIComponent(discard[1]);
      state.writes.push(`${req.method()} discard ${id}`);
      const target = state.rows.find((r) => r.id === id);
      if (target) target.status = 'DISCARDED';
      await json(200, { id, status: 'DISCARDED', discardedAt: '2026-08-10T09:30:00Z', alreadyDiscarded: false });
      return;
    }
    if (req.method() !== 'GET') {
      state.writes.push(`${req.method()} ${url.pathname}`);
      await json(500, { error: { code: 'unexpected' } });
      return;
    }
    if (url.pathname.endsWith('/header')) {
      const criteria = JSON.parse(url.searchParams.get('criteria') ?? '[]');
      const found = state.rows.filter((r) => matches(r, criteria));
      const start = Number(url.searchParams.get('_startRow') ?? 0);
      const end = Number(url.searchParams.get('_endRow') ?? found.length);
      await json(200, { response: { data: found.slice(start, end + 1), totalRows: found.length } });
      return;
    }
    await route.fallback();
  });
  // The attachment of the document is read through /sws/neo/attachments: none here, so the viewer
  // shows its "not available" state.
  await page.route('**/sws/neo/attachments/**', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }));
}

async function openInbox(page, state) {
  await login(page);
  await installInboxMock(page, state);
  const hamburger = page.getByTestId('topbar-open-navigation');
  if (await hamburger.isVisible()) {
    // Phone widths: the menu is a closed drawer, so open it and expand the group by click.
    await hamburger.click();
    const group = page.getByTestId('menu-group-purchases');
    if ((await group.getAttribute('aria-expanded')) === 'false') await group.click();
  } else {
    await page.getByTestId('menu-group-purchases').hover();
  }
  await page.getByTestId('menu-item-invoice-inbox').click();
  await page.mouse.move(900, 700);
  await expect(page).toHaveURL(/\/invoice-inbox/);
  await expect(page.getByTestId('invoice-inbox-page')).toBeVisible();
}


const rowOf = (page, id) => page.locator('tr').filter({ has: page.getByTestId(`invoice-inbox-document-${id}`) });
const drawer = (page) => page.getByTestId('invoice-inbox-review-drawer');
const tid = (page, id) => page.getByTestId(id);
const toasts = (page) => page.locator('[data-sonner-toast]');
/** The rate a line's compact tax selector shows. */
const taxChip = (page, position) => tid(page, `invoice-inbox-review-line-${position}-tax-picker`).locator('[data-testid$="-tax-chip"]');
const applied = (state, id) => (state.applied ?? []).filter((w) => w.kind === 'apply' && (!id || w.id === id));
const ops = (state, id) => applied(state, id).flatMap((w) => w.body.operations);

function seedRows() {
  return [
    row('rdy1', 'READY'),
    row('proc1', 'PROCESSING'),
    row('rev1', 'PENDING_REVIEW'),
    row('rev2', 'PENDING_REVIEW'),
    row('conf1', 'CONFIRMED'),
  ];
}

/** Types into an autosaving cell and leaves it: the blur commits. */
async function typeInto(page, testId, text) {
  const input = tid(page, testId);
  await input.fill(text);
  await input.blur();
}

async function acceptInvoiceConfirmation(page) {
  await tid(page, 'invoice-inbox-review-confirm').click();
  await tid(page, 'invoice-inbox-confirm-confirm').click();
}

async function openRow(page, id) {
  await rowOf(page, id).getByTestId(`invoice-inbox-document-${id}`).click();
  await expect(tid(page, 'invoice-inbox-review-form')).toBeVisible();
}

/** Waits until the page clock moved `ms` forward (the review clock counts real time), without a fixed sleep. */
async function dwell(page, ms) {
  const start = await page.evaluate(() => performance.now());
  await expect.poll(() => page.evaluate(() => performance.now()), { intervals: [50] }).toBeGreaterThan(start + ms);
}

const pageOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('Invoice Inbox — review panel', () => {
  let state;
  test.beforeEach(() => { state = { rows: seedRows() }; });

  test('open, walk, discard and close the panel: focus comes back and nothing else is written', async ({ page }) => {
    // 130 rows: the seeded five, then READY rows past the first page of 50.
    state.rows = [...seedRows(), ...Array.from({ length: 125 }, (_, i) => row(`b${String(i).padStart(3, '0')}`, 'READY'))];
    await openInbox(page, state);
    const title = tid(page, 'invoice-inbox-review-title');

    await test.step('a row click opens the panel on that document; Escape closes it and focus returns', async () => {
      await openRow(page, 'rev1');
      await expect(title).toHaveText('rev1.pdf');
      await expect(tid(page, 'invoice-inbox-review-invoice-no')).toHaveValue('N-rev1');
      expect(state.reviewReads).toEqual(['rev1']);
      await page.keyboard.press('Escape');
      await expect(drawer(page)).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
    });

    await test.step('the pencil opens it, and closing with the X returns focus to the pencil', async () => {
      const target = rowOf(page, 'rev2');
      await target.hover();
      const pencil = target.getByTestId('invoice-inbox-row-edit-rev2');
      await pencil.focus();
      await pencil.press('Enter');
      await expect(title).toHaveText('rev2.pdf');
      await tid(page, 'invoice-inbox-review-close').click();
      await expect(drawer(page)).toHaveCount(0);
      await expect(pencil).toBeFocused();
    });

    await test.step('an outside click on the veil closes it; a PROCESSING row does not open it', async () => {
      await openRow(page, 'rev1');
      await tid(page, 'invoice-inbox-review-veil').click({ position: { x: 5, y: 300 } });
      await expect(drawer(page)).toHaveCount(0);
      const reads = state.reviewReads.length;
      await rowOf(page, 'proc1').getByTestId('invoice-inbox-document-proc1').click();
      await expect(drawer(page)).toHaveCount(0);
      expect(state.reviewReads).toHaveLength(reads);
    });

    await test.step('previous / next walk the list skipping PROCESSING rows, with no "n de total" counter', async () => {
      await openRow(page, 'rdy1');
      await expect(tid(page, 'invoice-inbox-review-position')).toHaveCount(0);
      await expect(tid(page, 'invoice-inbox-review-prev')).toBeDisabled();
      await tid(page, 'invoice-inbox-review-next').click();
      await expect(title).toHaveText('rev1.pdf');
      await tid(page, 'invoice-inbox-review-prev').click();
      await expect(title).toHaveText('rdy1.pdf');
      expect(state.reviewReads).not.toContain('proc1');
      await page.keyboard.press('Escape');
      await expect(drawer(page)).toHaveCount(0);
      // Opening, walking and closing wrote nothing.
      expect(state.writes).toEqual([]);
      expect(state.applied ?? []).toEqual([]);
    });

    await test.step('next past the 50 loaded rows loads the next page and keeps going', async () => {
      const [last, first] = [state.rows[49].id, state.rows[50].id];
      await openRow(page, last);
      await tid(page, 'invoice-inbox-review-next').click();
      await expect(title).toHaveText(`${first}.pdf`);
      await page.keyboard.press('Escape');
      await expect(drawer(page)).toHaveCount(0);
    });

    await test.step('walking stays inside the active filter', async () => {
      await tid(page, 'invoice-inbox-filter-confirmed').click();
      await openRow(page, 'conf1');
      await expect(tid(page, 'invoice-inbox-review-next')).toBeDisabled();
      await expect(tid(page, 'invoice-inbox-review-prev')).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(drawer(page)).toHaveCount(0);
      await tid(page, 'invoice-inbox-filter-all').click();
    });

    await test.step('discard from the footer: one POST, the panel closes and the counters update', async () => {
      await openRow(page, 'rev1');
      await tid(page, 'invoice-inbox-review-discard').click();
      await expect(tid(page, 'invoice-inbox-discard-dialog')).toBeVisible();
      await tid(page, 'invoice-inbox-discard-confirm').click();
      await expect(drawer(page)).toHaveCount(0);
      expect(state.writes).toEqual(['POST discard rev1']);
      await expect(tid(page, 'invoice-inbox-filter-count-discarded')).toHaveText('1');
    });
  });

  test('edit and confirm: autosave, discounts, lines, mark as reviewed, products, then the matching dialog', async ({ page }) => {
    state.reviews = {
      rev2: review('rev2', 'ERROR', { errorCode: 'MISSING_FIELDS' }, {
        lines: [
          { ...review('x').document.lines[0], index: 0, description: 'Tornillo sugerido', quantity: 1, unitPrice: 10,
            product: { state: 'linked', matchedBy: 'suggested', id: 'ps0', details: { name: 'Tornillo ps0', searchKey: 'T-ps0' },
              candidates: [{ id: 'ps0', name: 'Tornillo ps0', searchKey: 'T-ps0', similarity: 72 }, { id: 'ps1', name: 'Tornillo ps1', searchKey: 'T-ps1', similarity: 66 }] } },
          { ...review('x').document.lines[0], index: 1, description: 'Tornillo dudoso', quantity: 1, unitPrice: 10,
            product: { state: 'ambiguous', id: null, similarity: 63, candidates: [
              { id: 'pa0', name: 'Tornillo pa0', searchKey: 'T-pa0', similarity: 63 },
              { id: 'pa1', name: 'Tornillo pa1', searchKey: 'T-pa1', similarity: 55 },
              { id: 'pa2', name: 'Tornillo pa2', searchKey: 'T-pa2', similarity: 52 },
            ] } },
          { ...review('x').document.lines[0], index: 2, description: 'Tornillo', quantity: 1, unitPrice: 5, product: { state: 'none', candidates: [] } },
        ],
        validation: { missing: ['line[1].product', 'line[2].product'] },
      }),
    };
    // The per-line matching result of the confirm answer: linked (with a navigable receipt), partial and unlinked.
    state.matching = { rev2: [
      { lineNo: 10, product: { id: 'p1', name: 'Widget' }, invoicedQty: 5, links: [{ kind: 'receipt', documentNo: 'R-1', lineNo: 20, qty: 5, documentId: 'rcpt-77' }], unlinkedQty: 0 },
      { lineNo: 20, product: { id: 'p2', name: 'Gadget' }, invoicedQty: 10, links: [{ kind: 'receipt', documentNo: 'R-2', lineNo: 10, qty: 6.5 }], unlinkedQty: 3.5 },
      { lineNo: 30, product: { id: 'p3', name: 'Gizmo' }, invoicedQty: 2, links: [], unlinkedQty: 2 },
    ] };
    await openInbox(page, state);
    await openRow(page, 'rev1');
    const saveState = tid(page, 'invoice-inbox-review-save-state');

    await test.step('a quantity saves with the token in the body; a typed value saves by itself after the pause with the new token', async () => {
      await typeInto(page, 'invoice-inbox-review-line-0-quantity', '3');
      await expect(saveState).toHaveAttribute('data-state', 'saved');
      await expect(saveState).toHaveText('Guardado');
      expect(applied(state)[0].body).toEqual({ updated: 'T0', operations: [{ op: 'setLine', index: 0, quantity: 3 }] });
      await expect(tid(page, 'invoice-inbox-review-line-0-amount')).toContainText('150,00');
      await expect(tid(page, 'invoice-inbox-review-totals')).toContainText('181,50');
      await tid(page, 'invoice-inbox-review-invoice-no').fill('F-9');
      await expect.poll(() => applied(state).length).toBe(2);
      expect(applied(state)[1].body).toEqual({ updated: 'T1', operations: [{ op: 'setHeader', documentNo: 'F-9' }] });
    });

    await test.step('a line discount changes the amount, the VAT and the total; a thousands-grouped text is refused', async () => {
      await typeInto(page, 'invoice-inbox-review-line-0-discount', '10');
      await expect(tid(page, 'invoice-inbox-review-line-0-amount')).toContainText('135,00');
      await expect(saveState).toHaveAttribute('data-state', 'saved');
      await expect(tid(page, 'invoice-inbox-review-totals')).toContainText('28,35');
      await expect(tid(page, 'invoice-inbox-review-totals')).toContainText('163,35');
      await typeInto(page, 'invoice-inbox-review-line-0-discount', '1.000,50');
      await expect(tid(page, 'invoice-inbox-review-line-0-discount')).toHaveValue('10%');
      expect(ops(state, 'rev1').at(-1)).toEqual({ op: 'setLine', index: 0, discount: 10 });
    });

    await test.step('a new line takes focus and inherits the tax by id; removing it sends its stable index', async () => {
      await tid(page, 'invoice-inbox-review-add-line').click();
      await expect(tid(page, 'invoice-inbox-review-lines-title')).toHaveText('Líneas · 2');
      await expect(tid(page, 'invoice-inbox-review-line-1-description')).toBeFocused();
      await expect(taxChip(page, 1)).toHaveText('21%');
      await tid(page, 'invoice-inbox-review-line-1').hover();
      await tid(page, 'invoice-inbox-review-line-delete-1').click();
      await expect(tid(page, 'invoice-inbox-review-lines-title')).toHaveText('Líneas · 1');
      await expect.poll(() => ops(state, 'rev1').length).toBe(6);
      expect(ops(state, 'rev1').slice(3)).toEqual([{ op: 'addLine' }, { op: 'setLine', index: 1, taxId: 'T21' }, { op: 'removeLine', index: 1 }]);
    });

    await test.step('mark as reviewed: "Revisada por ti" and Confirm stays enabled; an edit afterwards goes back to pending', async () => {
      await expect(saveState).toHaveAttribute('data-state', 'saved');
      await tid(page, 'invoice-inbox-review-mark-reviewed').click();
      await expect(tid(page, 'invoice-inbox-review-reviewed')).toHaveText('Revisada por ti');
      await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toHaveCount(0);
      await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
      expect((state.applied ?? []).filter((w) => w.kind === 'mark-reviewed')).toHaveLength(1);
      await typeInto(page, 'invoice-inbox-review-line-0-quantity', '4');
      await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toBeVisible();
      await expect(tid(page, 'invoice-inbox-review-reviewed')).toHaveCount(0);
    });

    await test.step('next document: a suggested product is collapsed with its chip; an ambiguous one starts expanded with nothing selected', async () => {
      await tid(page, 'invoice-inbox-review-next').click();
      await expect(tid(page, 'invoice-inbox-review-title')).toHaveText('rev2.pdf');
      await expect(tid(page, 'invoice-inbox-review-line-0-product')).toHaveAttribute('aria-expanded', 'false');
      await expect(tid(page, 'invoice-inbox-review-line-0-product-suggested')).toHaveText('Elegido por Copilot · 72 %');
      const ambiguous = tid(page, 'invoice-inbox-review-line-1-product');
      await expect(ambiguous).toHaveAttribute('aria-expanded', 'true');
      await expect(ambiguous).toHaveAttribute('data-state', 'pick');
      await expect(tid(page, 'invoice-inbox-review-line-1').locator('[role="radio"][aria-checked="true"]')).toHaveCount(0);
      await expect(tid(page, 'invoice-inbox-review-line-1-candidate-pa0-similarity')).toHaveText('63 %');
      await expect(tid(page, 'invoice-inbox-review-line-1-none-option')).toContainText('Ninguno · crear producto nuevo');
      await expect(tid(page, 'invoice-inbox-review-pending')).toBeVisible();
      await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
      await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toBeDisabled();
      expect(applied(state, 'rev2')).toHaveLength(0);
    });

    await test.step('picking a candidate links the ambiguous line; a new product needs its name, category and unit', async () => {
      await tid(page, 'invoice-inbox-review-line-1-candidate-pa1').click();
      await expect(tid(page, 'invoice-inbox-review-line-1-product')).toHaveAttribute('data-state', 'ok');
      await expect(tid(page, 'invoice-inbox-review-line-1-product')).toContainText('Elegido por ti');
      await tid(page, 'invoice-inbox-review-line-2-product').click();
      await tid(page, 'invoice-inbox-review-line-2-create-new').click();
      await expect(tid(page, 'invoice-inbox-review-line-2-new-name')).toHaveValue('Tornillo');
      await expect(tid(page, 'invoice-inbox-review-line-2-new-error')).toBeVisible();
      await typeInto(page, 'invoice-inbox-review-line-2-new-name', 'Tornillo M8');
      await tid(page, 'invoice-inbox-review-line-2-new-category').getByTestId('inline-add-field-inbox-line-2-category').click();
      await tid(page, 'inline-add-option-inbox-line-2-category-C1').click();
      await expect(tid(page, 'invoice-inbox-review-line-2-new-category')).toContainText('Ferretería');
      await tid(page, 'invoice-inbox-review-line-2-new-uom').getByTestId('inline-add-field-inbox-line-2-uom').click();
      await tid(page, 'inline-add-option-inbox-line-2-uom-U1').click();
      await expect(tid(page, 'invoice-inbox-review-line-2-new-error')).toHaveCount(0);
      await expect(tid(page, 'invoice-inbox-review-pending')).toHaveCount(0);
      await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
      expect(ops(state, 'rev2')).toEqual([
        { op: 'selectProduct', index: 1, id: 'pa1' },
        { op: 'newProduct', index: 2 },
        { op: 'newProduct', index: 2, name: 'Tornillo M8' },
        { op: 'newProduct', index: 2, categoryId: 'C1' },
        { op: 'newProduct', index: 2, uomId: 'U1' },
      ]);
    });

    await test.step('a quantity typed with NO blur and Confirm: one slow apply, then one confirm with its token; the panel closes', async () => {
      await expect(saveState).toHaveAttribute('data-state', 'saved');
      state.applyDelayMs = 600;
      const before = state.tokens;
      await tid(page, 'invoice-inbox-review-line-0-quantity').fill('3');
      await acceptInvoiceConfirmation(page);
      await expect(drawer(page)).toHaveCount(0);
      expect(ops(state, 'rev2').at(-1)).toEqual({ op: 'setLine', index: 0, quantity: 3 });
      expect(state.confirms).toEqual([{ id: 'rev2', body: { updated: `T${before + 1}` } }]);
      expect(state.log.lastIndexOf('POST apply rev2')).toBeLessThan(state.log.indexOf('POST confirm rev2'));
      await expect(toasts(page).filter({ hasText: 'Factura confirmada correctamente' })).toBeVisible();
      await expect(tid(page, 'invoice-inbox-filter-count-confirmed')).toHaveText('2');
    });

    await test.step('the matching dialog shows one row per line; a receipt with its id opens the receipt', async () => {
      await expect(tid(page, 'invoice-inbox-matching-dialog')).toBeVisible();
      await expect(tid(page, 'invoice-inbox-matching-title')).toContainText('FC1000143');
      await expect(tid(page, 'invoice-inbox-match-line-10')).toHaveAttribute('data-state', 'linked');
      await expect(tid(page, 'invoice-inbox-match-line-20')).toHaveAttribute('data-state', 'partial');
      await expect(tid(page, 'invoice-inbox-match-line-30')).toHaveAttribute('data-state', 'unlinked');
      await expect(tid(page, 'invoice-inbox-match-link-20-0')).toHaveText(/^Recibo #R-2\s*Completado$/);
      await expect(tid(page, 'invoice-inbox-match-unlinked-20')).toContainText('3,5');
      await expect(tid(page, 'invoice-inbox-match-none-30')).toBeVisible();
      await expect(tid(page, 'invoice-inbox-match-pill-10-0')).toHaveAttribute('data-navigable', 'true');
      await expect(tid(page, 'invoice-inbox-match-pill-20-0')).toHaveAttribute('data-navigable', 'false');
      await expect(tid(page, 'invoice-inbox-matching-view-invoice')).toBeVisible();
      await tid(page, 'invoice-inbox-match-pill-10-0').getByRole('button').click();
      await expect(page).toHaveURL(/\/goods-receipt\/rcpt-77$/);
      await expect(tid(page, 'invoice-inbox-matching-dialog')).toHaveCount(0);
    });
  });

  test('review time: a real close, next and pagehide report the time on each document', async ({ page }) => {
    await openInbox(page, state);

    await test.step('closing the panel reports the time spent on the document and nothing else is written', async () => {
      await openRow(page, 'rev1');
      await tid(page, 'invoice-inbox-review-form').click();
      await dwell(page, 600);
      await page.keyboard.press('Escape');
      await expect(drawer(page)).toHaveCount(0);
      await expect.poll(() => state.reviewTimes.length).toBeGreaterThan(0);
      expect(state.reviewTimes[0]).toMatchObject({ id: 'rev1', source: 'panel' });
      expect(state.reviewTimes[0].ms).toBeGreaterThanOrEqual(400);
      expect(state.writes).toEqual([]);
    });

    await test.step('walking to the next document reports the one left; pagehide sends the time of the open one', async () => {
      await openRow(page, 'rev1');
      await tid(page, 'invoice-inbox-review-form').click();
      await dwell(page, 400);
      const before = state.reviewTimes.length;
      await tid(page, 'invoice-inbox-review-next').click();
      await expect.poll(() => state.reviewTimes.slice(before).map((e) => e.id)).toContain('rev1');
      await expect(tid(page, 'invoice-inbox-review-title')).toHaveText('rev2.pdf');
      await tid(page, 'invoice-inbox-review-form').click();
      await dwell(page, 600);
      expect(state.reviewTimes.map((e) => e.id)).not.toContain('rev2');
      // Dispatched on the live page instead of navigating: a real unload races Playwright's routing of
      // the keepalive request issued by the dying document.
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));
      await expect.poll(() => state.reviewTimes.map((e) => e.id)).toContain('rev2');
      expect(state.reviewTimes.every((e) => e.source === 'panel' && e.ms > 0)).toBe(true);
      expect(state.reviewTimes.filter((e) => e.id === 'rev2').reduce((sum, e) => sum + e.ms, 0)).toBeGreaterThanOrEqual(400);
    });
  });

  test('narrow layout: the footer clears the chat bubble, lines stack at 768px, the header fits at 360 to 420px', async ({ page }) => {
    state.confirmRefuse = { rdy1: refusal(409, 'duplicate_invoice') };
    await openInbox(page, state);

    await test.step('the footer text stays clear of the floating chat bubble and has no buttons', async () => {
      await openRow(page, 'rdy1');
      const footer = tid(page, 'invoice-inbox-review-footer');
      await expect(footer).toContainText('Revisada por ti');
      await expect(footer.getByRole('button')).toHaveCount(0);
      expect(await footer.evaluate((el) => parseFloat(getComputedStyle(el).paddingRight))).toBeGreaterThanOrEqual(76);
      // Both rectangles in ONE evaluation: the drawer slides in, so two separate reads could straddle a frame.
      const gap = await page.evaluate(() => {
        const text = document.querySelector('[data-testid="invoice-inbox-review-reviewed"]').getBoundingClientRect();
        const area = document.querySelector('[data-testid="invoice-inbox-review-footer"]').getBoundingClientRect();
        return area.right - text.right;
      });
      expect(gap).toBeGreaterThanOrEqual(76);
      await page.keyboard.press('Escape');
      await expect(drawer(page)).toHaveCount(0);
    });

    await test.step('at 768px the lines stack, nothing scrolls sideways and the cells still save', async () => {
      await page.setViewportSize({ width: 768, height: 900 });
      await openRow(page, 'rev1');
      await expect(tid(page, 'invoice-inbox-review-line-0')).toHaveAttribute('data-layout', 'stacked');
      await expect(tid(page, 'invoice-inbox-review-lines-head')).toHaveCount(0);
      expect(await tid(page, 'invoice-inbox-review-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      expect((await tid(page, 'invoice-inbox-review-line-0-description').boundingBox()).width).toBeGreaterThan(120);
      await typeInto(page, 'invoice-inbox-review-line-0-discount', '5');
      await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'saved');
      expect(ops(state)).toEqual([{ op: 'setLine', index: 0, discount: 5 }]);
    });

    await test.step('at 390px every header control stays inside the viewport', async () => {
      await page.setViewportSize({ width: 390, height: 800 });
      for (const name of ['confirm', 'mark-reviewed', 'discard', 'close', 'prev', 'next']) {
        const edge = async () => {
          const box = await tid(page, `invoice-inbox-review-${name}`).boundingBox();
          return box ? box.x + box.width : Infinity;
        };
        await expect.poll(edge, { message: name }).toBeLessThanOrEqual(390);
        expect((await tid(page, `invoice-inbox-review-${name}`).boundingBox()).x, name).toBeGreaterThanOrEqual(0);
      }
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      await tid(page, 'invoice-inbox-review-close').click();
      await expect(drawer(page)).toHaveCount(0);
    });

    await test.step('with a refusal showing, the header keeps the close button and the lines fit at 360, 390 and 420px', async () => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openRow(page, 'rdy1');
      await acceptInvoiceConfirmation(page);
      await expect(tid(page, 'invoice-inbox-review-refusal')).toBeVisible();
      for (const width of [360, 390, 420]) {
        await page.setViewportSize({ width, height: 800 });
        await expect.poll(async () => {
          const box = await tid(page, 'invoice-inbox-review-close').boundingBox();
          return box ? box.x + box.width : Infinity;
        }, { message: `close at ${width}` }).toBeLessThanOrEqual(width);
        expect((await tid(page, 'invoice-inbox-review-close').boundingBox()).x).toBeGreaterThanOrEqual(0);
        expect(await pageOverflow(page), `${width}`).toBeLessThanOrEqual(0);
        expect(await tid(page, 'invoice-inbox-review-scroll').evaluate((el) => el.scrollWidth - el.clientWidth), `${width}`).toBeLessThanOrEqual(0);
        for (const field of ['quantity', 'price', 'discount', 'tax-picker']) {
          const box = await tid(page, `invoice-inbox-review-line-0-${field}`).boundingBox();
          expect(box, `${field} at ${width}`).not.toBeNull();
          expect(box.x, `${field} at ${width}`).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width, `${field} at ${width}`).toBeLessThanOrEqual(width);
          expect(box.width, `${field} at ${width}`).toBeGreaterThan(28);
        }
      }
    });
  });
});

// ── P6: blockers fixed outside the panel, the address of an existing vendor, the viewer ────────────

/** The window-access answer with the capabilities of `login()` plus `overrides` (installed after login(), before a navigation). */
async function stubCapabilities(page, overrides) {
  await page.addInitScript((over) => {
    const adminFetch = window.fetch.bind(window);
    const OPT_IN_OFF = new Set(['unifiedSupportCopilot', 'copilotNativeSupport']);
    const windowAccess = new Proxy({}, { get: () => 'full' });
    const capabilities = new Proxy({}, { get: (_target, key) => (key in over ? over[key] : !OPT_IN_OFF.has(key)) });
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input?.url;
      if (url && url.includes('/sws/neo/windowaccessmap')) {
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ windowAccess, capabilities }) });
      }
      return adminFetch(input, init);
    };
  }, overrides);
}

const LINKED_VENDOR = (extra = {}) => ({
  state: 'linked', id: 'V1', matchedBy: 'taxId', details: { name: 'ACME SL', taxId: 'B1234', city: 'Madrid' }, candidates: [], extracted: {}, ...extra,
});

test.describe('Invoice Inbox — review panel, blockers fixed outside the panel', () => {
  test('exchange rate, a vendor with no billing address, an existing vendor with none, a corrupt PDF and a vendor created meanwhile', async ({ page, context }) => {
    const state = { rows: [...seedRows(), row('rev3', 'PENDING_REVIEW')] };
    state.reviews = {
      // A registered currency with no conversion rate on the invoice date.
      rev1: review('rev1', 'PENDING_REVIEW', {}, { header: { noRate: true }, validation: { missing: ['exchangeRate'] } }),
      rev2: review('rev2', 'PENDING_REVIEW', {}, {
        header: { vendor: LINKED_VENDOR({ addressMissingKind: 'notBillTo', addressCreatable: false }) },
        validation: { missing: ['vendorAddress'] },
      }),
      rev3: review('rev3', 'PENDING_REVIEW', {}, {
        header: {
          vendor: LINKED_VENDOR({
            addressMissingKind: 'noLocation', addressCreatable: true,
            addressDraft: { address: 'Calle Mayor 12', postalCode: '28001', city: 'Madrid', countryName: 'ES' },
          }),
        },
        validation: { missing: [] },
      }),
      // The vendor of this one is created by another document before this one is confirmed.
      rdy1: review('rdy1', 'READY', {}, { header: { vendor: { state: 'new', candidates: [], extracted: { name: 'Nuevo SL', taxId: 'B1234' } } } }),
    };
    const reads = (id) => state.reviewReads.filter((read) => read === id).length;
    await login(page);
    await stubCapabilities(page, { currencyConversionV2: false, structuredAddressForSepa: false });
    await installInboxMock(page, state);
    await page.goto(`/${SPEC}`);
    await expect(tid(page, 'invoice-inbox-page')).toBeVisible();

    await test.step('a missing exchange rate names the menu path as a link to /conversion-rates that opens in a new tab; "Volver a comprobar" re-reads the document', async () => {
      await openRow(page, 'rev1');
      const banner = tid(page, 'invoice-inbox-review-banner-blocker-exchangeRate');
      const link = banner.getByTestId('invoice-inbox-conversion-rates-link');
      await expect(link).toHaveText(/Finanzas\s›\s/);
      await expect(link).toHaveAttribute('href', /\/conversion-rates$/);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', /noopener/);
      await expect(tid(page, 'invoice-inbox-currency-conversion-rates-link')).toHaveAttribute('href', /\/conversion-rates$/);
      const [popup] = await Promise.all([context.waitForEvent('page'), link.click()]);
      expect(new URL(popup.url()).pathname).toMatch(/\/conversion-rates$/);
      await popup.close();
      await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
      expect(reads('rev1')).toBe(1);
      await tid(page, 'invoice-inbox-blocker-exchange-rate-recheck').click();
      await expect(tid(page, 'invoice-inbox-blocker-exchange-rate-recheck-still')).toHaveText('Se ha vuelto a comprobar y sigue sin haber tipo de cambio.');
      expect(reads('rev1')).toBe(2);
      // Somebody adds the rate in Etendo: the server re-validates against the live data on the next read.
      delete state.docs.rev1.document.header.noRate;
      state.docs.rev1.document.validation = { missing: [] };
      await tid(page, 'invoice-inbox-blocker-exchange-rate-recheck').click();
      await expect(tid(page, 'invoice-inbox-review-banner-blocker-exchangeRate')).toHaveCount(0);
      await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
      expect(ops(state, 'rev1')).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(drawer(page)).toHaveCount(0);
    });

    await test.step('a vendor whose addresses are none of billing: its own banner, a link to Contacts, no address form; once one exists the banner goes', async () => {
      await openRow(page, 'rev2');
      await expect(tid(page, 'invoice-inbox-review-banner-blocker-vendorAddress-title')).toHaveText('El proveedor no tiene dirección de facturación');
      await expect(tid(page, 'invoice-inbox-review-banner-blocker-vendorAddress')).toContainText('ninguna es de facturación');
      const link = tid(page, 'invoice-inbox-review-banner-blocker-vendorAddress').getByTestId('invoice-inbox-vendor-contact-link');
      await expect(link).toHaveText('Abrir proveedor en Contactos');
      await expect(link).toHaveAttribute('href', /\/contacts\/V1$/);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
      await expect(tid(page, 'invoice-inbox-review-vendor-address')).toHaveCount(0);
      await tid(page, 'invoice-inbox-blocker-vendor-address-recheck').click();
      await expect(tid(page, 'invoice-inbox-blocker-vendor-address-recheck-still')).toHaveText('Se ha vuelto a comprobar y el proveedor sigue sin dirección.');
      expect(reads('rev2')).toBe(2);
      delete state.docs.rev2.document.header.vendor.addressMissingKind;
      state.docs.rev2.document.validation = { missing: [] };
      await tid(page, 'invoice-inbox-blocker-vendor-address-recheck').click();
      await expect(tid(page, 'invoice-inbox-review-banner-blocker-vendorAddress')).toHaveCount(0);
      await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
      expect(ops(state, 'rev2')).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(drawer(page)).toHaveCount(0);
    });

    await test.step('an existing vendor without an address: the document address is prefilled and editable, Confirm is enabled, and the edits go as linkedVendorAddress', async () => {
      await openRow(page, 'rev3');
      await expect(tid(page, 'invoice-inbox-review-vendor-linked')).toBeVisible();
      await expect(tid(page, 'invoice-inbox-review-vendor-address-note')).toContainText('no tiene dirección en Etendo');
      await expect(tid(page, 'invoice-inbox-review-vendor-address-address')).toHaveValue('Calle Mayor 12');
      await expect(tid(page, 'invoice-inbox-review-vendor-address-postalcode')).toHaveValue('28001');
      await expect(tid(page, 'invoice-inbox-review-vendor-address-city')).toHaveValue('Madrid');
      // The tax id is the vendor's own, never editable.
      await expect(tid(page, 'invoice-inbox-review-vendor-address-taxid')).toHaveAttribute('readonly', '');
      await expect(tid(page, 'invoice-inbox-review-banner-blocker-vendorAddress')).toHaveCount(0);
      await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
      await typeInto(page, 'invoice-inbox-review-vendor-address-city', 'Toledo');
      await expect.poll(() => ops(state, 'rev3').length).toBe(1);
      expect(ops(state, 'rev3')).toEqual([{ op: 'linkedVendorAddress', fields: { city: 'Toledo' } }]);
      await expect(tid(page, 'invoice-inbox-review-vendor-linked')).toBeVisible();
      await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'saved');
      await typeInto(page, 'invoice-inbox-review-vendor-address-address', 'Calle Nueva 5');
      await expect.poll(() => ops(state, 'rev3').length).toBe(2);
      expect(ops(state, 'rev3')[1]).toEqual({ op: 'linkedVendorAddress', fields: { address: 'Calle Nueva 5' } });
      await acceptInvoiceConfirmation(page);
      await expect(drawer(page)).toHaveCount(0);
      // Two saves (T1, T2) and then the confirm, which carries the token of the LAST save.
      expect(state.confirms).toEqual([{ id: 'rev3', body: { updated: 'T2' } }]);
      expect(state.docs.rev3.document.header.vendor.addressDraft).toMatchObject({ address: 'Calle Nueva 5', city: 'Toledo', postalCode: '28001' });
    });

    await test.step('a corrupt PDF shows the viewer error in Spanish and the rest of the panel keeps working', async () => {
      await page.route('**/sws/neo/attachments/**', async (route) => {
        if (new URL(route.request().url()).pathname.endsWith('/main')) {
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'att1', name: 'rdy1.pdf', dataType: 'application/pdf' }) });
          return;
        }
        await route.fulfill({ status: 200, contentType: 'application/pdf', body: Buffer.from('this is not a pdf at all') });
      });
      await openRow(page, 'rdy1');
      const viewer = tid(page, 'invoice-inbox-review-viewer');
      await expect(viewer.getByTestId('pdf-viewer-error')).toHaveText('No se pudo mostrar el documento.', { timeout: 15_000 });
      await expect(viewer.getByTestId('pdf-viewer-error-detail')).toHaveText('El archivo está dañado o no es un PDF válido.');
      await expect(viewer).not.toContainText(/Invalid PDF|Failed to load|invoice/i);
      await expect(tid(page, 'invoice-inbox-review-invoice-no')).toHaveValue('N-rdy1');
    });

    await test.step('the vendor was created by another document meanwhile: the panel re-reads the stored link, shows the notice, and the next Confirm succeeds', async () => {
      // The refusal is the moment the server stored the link: the getter runs once, when the confirm is answered.
      state.confirmRefuse = {
        get rdy1() {
          state.docs.rdy1.document.header.vendor = { state: 'linked', matchedBy: 'taxId', details: { name: 'ACME SL', taxId: 'B1234', city: 'Madrid' }, candidates: [], extracted: {} };
          state.docs.rdy1.updated = 'T7';
          return refusal(409, 'vendor_exists', { updated: 'T7', documentStatus: 'READY' });
        },
      };
      const reviewReads = reads('rdy1');
      await acceptInvoiceConfirmation(page);
      await expect(tid(page, 'invoice-inbox-review-notice')).toContainText('El proveedor de este documento ya existe en el sistema');
      await expect(tid(page, 'invoice-inbox-review-title')).toHaveText('rdy1.pdf');
      await expect(drawer(page)).toBeVisible();
      await expect(page.getByTestId('invoice-inbox-review-refusal')).toHaveCount(0);
      expect(reads('rdy1')).toBe(reviewReads + 1);
      await expect(tid(page, 'invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'linked');
      await expect(tid(page, 'invoice-inbox-review-vendor-name')).toHaveText('ACME SL');
      expect(state.confirms.filter((c) => c.id === 'rdy1')).toEqual([{ id: 'rdy1', body: { updated: 'T0' } }]);
      state.confirmRefuse = {};
      await acceptInvoiceConfirmation(page);
      await expect(drawer(page)).toHaveCount(0);
      expect(state.confirms.filter((c) => c.id === 'rdy1')[1]).toEqual({ id: 'rdy1', body: { updated: 'T7' } });
    });
  });
});
