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
 * Invoice Inbox — review panel (mocked). Opens from a row and from the pencil, walks previous /
 * next across the loaded rows (skipping PROCESSING, loading more past 50), closes with Escape /
 * outside click / X returning focus, discards from the footer and renders the main states of
 * the mocked `GET /header/{id}/action/review` answer. ETP-6050 S2 adds the edit flows against a
 * small stateful fake of `apply` / `mark-reviewed` (the contract of plan 9.2: the token travels in
 * the body, every answer is the review body of the saved row, the server recomputes the verdict and
 * the status). Routes are installed AFTER login().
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
      // ETP-6843: the address of the document that will be created on an existing vendor without one.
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
  await page.getByTestId('menu-group-purchases').hover();
  await page.getByTestId('menu-item-invoice-inbox').click();
  await page.mouse.move(900, 700);
  await expect(page).toHaveURL(/\/invoice-inbox/);
  await expect(page.getByTestId('invoice-inbox-page')).toBeVisible();
}

const rowOf = (page, id) => page.locator('tr').filter({ has: page.getByTestId(`invoice-inbox-document-${id}`) });
const drawer = (page) => page.getByTestId('invoice-inbox-review-drawer');

function seedRows() {
  return [
    row('rdy1', 'READY'),
    row('proc1', 'PROCESSING'),
    row('rev1', 'PENDING_REVIEW'),
    row('rev2', 'PENDING_REVIEW'),
    row('conf1', 'CONFIRMED'),
  ];
}

test.describe('Invoice Inbox — review panel', () => {
  let state;
  test.beforeEach(() => { state = { rows: seedRows() }; });

  test('a row click opens the panel on that document; Escape closes it and focus returns', async ({ page }) => {
    await openInbox(page, state);
    await rowOf(page, 'rev1').getByTestId('invoice-inbox-document-rev1').click();
    await expect(drawer(page)).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-review-title')).toHaveText('rev1.pdf');
    await expect(page.getByTestId('invoice-inbox-review-invoice-no')).toHaveValue('N-rev1');
    expect(state.reviewReads).toEqual(['rev1']);
    await page.keyboard.press('Escape');
    await expect(drawer(page)).toHaveCount(0);
    // A row click focuses nothing: focus goes back to the pencil of that row (or the row), never to <body>.
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
  });

  test('the pencil opens it, and closing with it returns focus to the pencil', async ({ page }) => {
    await openInbox(page, state);
    const target = rowOf(page, 'rev2');
    await target.hover();
    const pencil = target.getByTestId('invoice-inbox-row-edit-rev2');
    await pencil.focus();
    await pencil.press('Enter');
    await expect(drawer(page)).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-review-title')).toHaveText('rev2.pdf');
    await page.getByTestId('invoice-inbox-review-close').click();
    await expect(drawer(page)).toHaveCount(0);
    await expect(pencil).toBeFocused();
  });

  test('an outside click (the veil) closes it', async ({ page }) => {
    await openInbox(page, state);
    await rowOf(page, 'rev1').getByTestId('invoice-inbox-document-rev1').click();
    await expect(drawer(page)).toBeVisible();
    await page.getByTestId('invoice-inbox-review-veil').click({ position: { x: 5, y: 300 } });
    await expect(drawer(page)).toHaveCount(0);
  });

  test('a PROCESSING row does not open it', async ({ page }) => {
    await openInbox(page, state);
    await rowOf(page, 'proc1').getByTestId('invoice-inbox-document-proc1').click();
    await expect(drawer(page)).toHaveCount(0);
    expect(state.reviewReads).toEqual([]);
  });

  test('previous / next walk the list skipping PROCESSING rows, with no "n de total" counter', async ({ page }) => {
    await openInbox(page, state);
    await rowOf(page, 'rdy1').getByTestId('invoice-inbox-document-rdy1').click();
    const position = page.getByTestId('invoice-inbox-review-position');
    await expect(page.getByTestId('invoice-inbox-review-title')).toHaveText('rdy1.pdf');
    await expect(position).toHaveCount(0);
    await expect(page.getByTestId('invoice-inbox-review-prev')).toBeDisabled();
    await page.getByTestId('invoice-inbox-review-next').click();
    await expect(page.getByTestId('invoice-inbox-review-title')).toHaveText('rev1.pdf');
    await expect(position).toHaveCount(0);
    await page.getByTestId('invoice-inbox-review-prev').click();
    await expect(page.getByTestId('invoice-inbox-review-title')).toHaveText('rdy1.pdf');
    expect(state.reviewReads).not.toContain('proc1');
  });

  test('next past the 50 loaded rows loads the next page (130 rows) and keeps going', async ({ page }) => {
    state.rows = Array.from({ length: 130 }, (_, i) => row(`b${String(i).padStart(3, '0')}`, 'READY'));
    await openInbox(page, state);
    await rowOf(page, 'b049').getByTestId('invoice-inbox-document-b049').click();
    await expect(page.getByTestId('invoice-inbox-review-title')).toHaveText('b049.pdf');
    await page.getByTestId('invoice-inbox-review-next').click();
    await expect(page.getByTestId('invoice-inbox-review-title')).toHaveText('b050.pdf');
    await expect(page.getByTestId('invoice-inbox-review-position')).toHaveCount(0);
  });

  test('walking stays inside the active filter', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-filter-pending').click();
    await rowOf(page, 'rev2').getByTestId('invoice-inbox-document-rev2').click();
    await expect(page.getByTestId('invoice-inbox-review-title')).toHaveText('rev2.pdf');
    await expect(page.getByTestId('invoice-inbox-review-next')).toBeDisabled();
  });

  test('discard from the footer: one POST, the panel closes and the counters update', async ({ page }) => {
    await openInbox(page, state);
    await rowOf(page, 'rev1').getByTestId('invoice-inbox-document-rev1').click();
    await expect(page.getByTestId('invoice-inbox-review-discard')).toBeVisible();
    await page.getByTestId('invoice-inbox-review-discard').click();
    await expect(page.getByTestId('invoice-inbox-discard-dialog')).toBeVisible();
    await page.getByTestId('invoice-inbox-discard-confirm').click();
    await expect(drawer(page)).toHaveCount(0);
    expect(state.writes).toEqual(['POST discard rev1']);
    await expect(page.getByTestId('invoice-inbox-filter-count-discarded')).toHaveText('1');
  });

  /** Waits until the page clock moved `ms` forward (the review clock counts real time), without a fixed sleep. */
  async function dwell(page, ms) {
    const start = await page.evaluate(() => performance.now());
    await expect.poll(() => page.evaluate(() => performance.now()), { intervals: [50] }).toBeGreaterThan(start + ms);
  }

  test('closing the panel reports the time spent on the document (review-time, source panel) and nothing else is written', async ({ page }) => {
    await openInbox(page, state);
    await rowOf(page, 'rev1').getByTestId('invoice-inbox-document-rev1').click();
    await expect(drawer(page)).toBeVisible();
    await page.getByTestId('invoice-inbox-review-form').click();
    await dwell(page, 600);
    await page.keyboard.press('Escape');
    await expect(drawer(page)).toHaveCount(0);
    await expect.poll(() => state.reviewTimes.length).toBeGreaterThan(0);
    expect(state.reviewTimes[0]).toMatchObject({ id: 'rev1', source: 'panel' });
    expect(state.reviewTimes[0].ms).toBeGreaterThanOrEqual(400);
    expect(state.writes).toEqual([]);
  });

  test('walking to the next document reports the one left; a full page load (pagehide) sends the time of the open one', async ({ page }) => {
    await openInbox(page, state);
    await rowOf(page, 'rev1').getByTestId('invoice-inbox-document-rev1').click();
    await expect(drawer(page)).toBeVisible();
    await page.getByTestId('invoice-inbox-review-form').click();
    await dwell(page, 400);
    await page.getByTestId('invoice-inbox-review-next').click();
    await expect.poll(() => state.reviewTimes.map((e) => e.id)).toContain('rev1');
    await expect(page.getByTestId('invoice-inbox-review-form')).toBeVisible();
    await page.getByTestId('invoice-inbox-review-form').click();
    await dwell(page, 400);
    // page.goto is a full page load: the window sends what is known on `pagehide` (keepalive). rev2 was never reported before.
    expect(state.reviewTimes.map((e) => e.id)).not.toContain('rev2');
    await page.goto('/');
    await expect.poll(() => state.reviewTimes.map((e) => e.id)).toContain('rev2');
    expect(state.reviewTimes.every((e) => e.source === 'panel' && e.ms > 0)).toBe(true);
  });

  test('opening, walking and closing fire no write request', async ({ page }) => {
    await openInbox(page, state);
    await rowOf(page, 'rdy1').getByTestId('invoice-inbox-document-rdy1').click();
    await page.getByTestId('invoice-inbox-review-next').click();
    await page.keyboard.press('Escape');
    await expect(drawer(page)).toHaveCount(0);
    expect(state.writes).toEqual([]);
  });

  test('states: ambiguous supplier, product chip toggle and the "not available" viewer', async ({ page }) => {
    state.reviews = {
      rev1: review('rev1', 'PENDING_REVIEW', {}, {
        header: {
          vendor: {
            state: 'ambiguous', extracted: { name: 'ACM SL', taxId: '' },
            candidates: [{ id: 'c1', name: 'ACME SL', taxId: 'B1', city: 'Madrid' }, { id: 'c2', name: 'ACME SA', taxId: 'A2', city: 'Sevilla' }],
          },
        },
        validation: { missing: ['vendor'] },
      }),
    };
    await openInbox(page, state);
    await rowOf(page, 'rev1').getByTestId('invoice-inbox-document-rev1').click();
    await expect(page.getByTestId('invoice-inbox-review-vendor-ambiguous-title')).toContainText('2 proveedores');
    await expect(page.getByTestId('invoice-inbox-review-vendor-likely-c1')).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-review-vendor-likely-c2')).toHaveCount(0);
    await expect(page.getByTestId('invoice-inbox-review-vendor-in-document')).toContainText('sin NIF legible');
    await expect(page.getByTestId('invoice-inbox-review-pending')).toContainText('1 obligatorio pendiente');
    const chip = page.getByTestId('invoice-inbox-review-line-0-product');
    await expect(page.getByTestId('invoice-inbox-review-line-0-panel')).toHaveCount(0);
    await chip.click();
    await expect(page.getByTestId('invoice-inbox-review-line-0-panel')).toBeVisible();
    await chip.click();
    await expect(page.getByTestId('invoice-inbox-review-line-0-panel')).toHaveCount(0);
    await expect(page.getByTestId('invoice-inbox-review-viewer-empty')).toBeVisible();
  });

  test('states: confirmed shows the banner with the document number and no footer', async ({ page }) => {
    state.reviews = { conf1: review('conf1', 'CONFIRMED', { editable: false, invoice: { id: 'I1', documentNo: '10000007', identifier: '10000007 - 2026-08-10 - 121.00' } }) };
    await openInbox(page, state);
    await rowOf(page, 'conf1').getByTestId('invoice-inbox-document-conf1').click();
    await expect(page.getByTestId('invoice-inbox-review-banner-confirmed-title')).toHaveText('10000007 registrada en Etendo · Completada');
    await expect(page.getByTestId('invoice-inbox-review-footer')).toHaveCount(0);
  });

  test('states: total mismatch shows at the bottom only for a 2-cent difference', async ({ page }) => {
    state.reviews = {
      rdy1: review('rdy1', 'READY', {}, { header: { totalAmount: 121.01, totalSource: 'printed' } }),
      rev1: review('rev1', 'PENDING_REVIEW', {}, { header: { totalAmount: 121.02, totalSource: 'printed' } }),
    };
    await openInbox(page, state);
    await rowOf(page, 'rdy1').getByTestId('invoice-inbox-document-rdy1').click();
    await expect(page.getByTestId('invoice-inbox-review-form')).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-review-banner-mismatch')).toHaveCount(0);
    await page.getByTestId('invoice-inbox-review-next').click();
    await expect(page.getByTestId('invoice-inbox-review-banner-mismatch')).toBeVisible();
  });

  test('states: foreign receiver is read-only with only Discard', async ({ page }) => {
    state.rows = [row('fr1', 'ERROR', { errorCode: 'FOREIGN_RECEIVER' })];
    state.reviews = { fr1: review('fr1', 'ERROR', { errorCode: 'FOREIGN_RECEIVER', editable: false }) };
    await openInbox(page, state);
    await rowOf(page, 'fr1').getByTestId('invoice-inbox-document-fr1').click();
    await expect(page.getByTestId('invoice-inbox-review-banner-error-FOREIGN_RECEIVER')).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-review-discard')).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-review-confirm')).toHaveCount(0);
  });

  test('a failed read shows the message and Retry reads again', async ({ page }) => {
    state.reviews = { rev1: { httpStatus: 500, body: { error: { code: 'internal' } } } };
    await openInbox(page, state);
    await rowOf(page, 'rev1').getByTestId('invoice-inbox-document-rev1').click();
    await expect(page.getByTestId('invoice-inbox-review-error')).toBeVisible();
    state.reviews = {};
    await page.getByTestId('invoice-inbox-review-retry').click();
    await expect(page.getByTestId('invoice-inbox-review-form')).toBeVisible();
    expect(state.reviewReads).toEqual(['rev1', 'rev1']);
  });
});

// ── ETP-6050 S2: editing, autosave, resolution of vendor / product, mark as reviewed ──────────────

const tid = (page, id) => page.getByTestId(id);
/** The rate a line's compact tax selector shows (ETP-6361: the tax cell is a selector chip, not a read-only input). */
const taxChip = (page, position) => tid(page, `invoice-inbox-review-line-${position}-tax-picker`).locator('[data-testid$="-tax-chip"]');
const applied = (state) => (state.applied ?? []).filter((w) => w.kind === 'apply');
const ops = (state) => applied(state).flatMap((w) => w.body.operations);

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

async function openDoc(page, state, id, filter = null) {
  await openInbox(page, state);
  if (filter) await page.getByTestId(`invoice-inbox-filter-${filter}`).click();
  await rowOf(page, id).getByTestId(`invoice-inbox-document-${id}`).click();
  await expect(tid(page, 'invoice-inbox-review-form')).toBeVisible();
}

const ambiguousVendorDoc = () => review('rev1', 'ERROR', { errorCode: 'MISSING_FIELDS' }, {
  header: {
    vendor: {
      state: 'ambiguous', extracted: { name: 'ACM SL', taxId: 'B1' },
      candidates: [{ id: 'c1', name: 'ACME SL', taxId: 'B1', city: 'Madrid' }, { id: 'c2', name: 'ACME SA', taxId: 'A2', city: 'Sevilla' }],
    },
  },
  validation: { missing: ['vendor'] },
});

test.describe('Invoice Inbox — review panel editing (S2)', () => {
  let state;
  test.beforeEach(() => { state = { rows: seedRows() }; });

  test('correcting a quantity saves with the token in the body and shows Guardado; amounts follow', async ({ page }) => {
    await openDoc(page, state, 'rev1');
    await typeInto(page, 'invoice-inbox-review-line-0-quantity', '3');
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'saved');
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveText('Guardado');
    expect(applied(state)).toHaveLength(1);
    expect(applied(state)[0].body).toEqual({ updated: 'T0', operations: [{ op: 'setLine', index: 0, quantity: 3 }] });
    await expect(tid(page, 'invoice-inbox-review-line-0-amount')).toContainText('150,00');
    await expect(tid(page, 'invoice-inbox-review-totals')).toContainText('181,50');
    // The next edit carries the token of the previous answer.
    await typeInto(page, 'invoice-inbox-review-invoice-no', 'F-9');
    await expect.poll(() => applied(state).length).toBe(2);
    expect(applied(state)[1].body.updated).toBe('T1');
  });

  test('typing and waiting saves by itself after the pause', async ({ page }) => {
    await openDoc(page, state, 'rev1');
    await tid(page, 'invoice-inbox-review-invoice-no').fill('F-DEBOUNCE');
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'saved');
    expect(ops(state)).toEqual([{ op: 'setHeader', documentNo: 'F-DEBOUNCE' }]);
  });

  test('a line discount changes the amount, the VAT and the total (fixture case 3 x 100 less 10 %)', async ({ page }) => {
    state.reviews = {
      rev1: review('rev1', 'PENDING_REVIEW', {}, {
        lines: [{ index: 0, description: 'Widget', quantity: 3, unitPrice: 100, taxRate: 21, product: { state: 'linked', matchedBy: 'exact', details: { name: 'W', searchKey: 'W-1' } } }],
      }),
    };
    await openDoc(page, state, 'rev1');
    await typeInto(page, 'invoice-inbox-review-line-0-discount', '10');
    await expect(tid(page, 'invoice-inbox-review-line-0-amount')).toContainText('270,00');
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'saved');
    await expect(tid(page, 'invoice-inbox-review-totals')).toContainText('56,70');
    await expect(tid(page, 'invoice-inbox-review-totals')).toContainText('326,70');
    expect(ops(state)).toEqual([{ op: 'setLine', index: 0, discount: 10 }]);
    // A thousands-grouped text is refused in the cell and never reaches the server.
    await typeInto(page, 'invoice-inbox-review-line-0-discount', '1.000,50');
    await expect(tid(page, 'invoice-inbox-review-line-0-discount')).toHaveValue('10%');
    expect(ops(state)).toHaveLength(1);
  });

  test('add then remove lines: stable indexes in the operations', async ({ page }) => {
    state.reviews = {
      rev1: review('rev1', 'PENDING_REVIEW', {}, {
        lines: [
          { index: 0, description: 'Uno', quantity: 1, unitPrice: 10, taxRate: 21, product: { state: 'linked', details: { name: 'A' } } },
          { index: 3, description: 'Dos', quantity: 1, unitPrice: 20, taxRate: 10, tax: { state: 'resolved', matchedBy: 'rate', id: 'T10', name: 'IVA 10%', rate: 10 }, product: { state: 'linked', details: { name: 'B' } } },
        ],
      }),
    };
    await openDoc(page, state, 'rev1');
    await tid(page, 'invoice-inbox-review-add-line').click();
    await expect(tid(page, 'invoice-inbox-review-lines-title')).toHaveText('Líneas · 3');
    await expect(tid(page, 'invoice-inbox-review-line-2-description')).toBeFocused();
    await expect(taxChip(page, 2)).toHaveText('10%');
    await tid(page, 'invoice-inbox-review-line-0').hover();
    await tid(page, 'invoice-inbox-review-line-delete-0').click();
    await expect(tid(page, 'invoice-inbox-review-lines-title')).toHaveText('Líneas · 2');
    await typeInto(page, 'invoice-inbox-review-line-0-quantity', '5');
    await expect.poll(() => ops(state).length).toBe(4);
    // The new line inherits the previous line's tax BY ID (a setLine right after the addLine).
    expect(ops(state)).toEqual([
      { op: 'addLine' }, { op: 'setLine', index: 4, taxId: 'T10' }, { op: 'removeLine', index: 0 }, { op: 'setLine', index: 3, quantity: 5 },
    ]);
  });

  test('ambiguous supplier: choosing a candidate links it and clears the pending counter', async ({ page }) => {
    state.reviews = { rev1: ambiguousVendorDoc() };
    await openDoc(page, state, 'rev1');
    await expect(tid(page, 'invoice-inbox-review-pending')).toContainText('1 obligatorio pendiente');
    await tid(page, 'invoice-inbox-review-vendor-candidate-c2').click();
    await expect(tid(page, 'invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'linked');
    await expect(tid(page, 'invoice-inbox-review-vendor-name')).toHaveText('ACME SA');
    await expect(tid(page, 'invoice-inbox-review-vendor-matched-by')).toHaveText('Elegido por ti');
    await expect(tid(page, 'invoice-inbox-review-pending')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toBeEnabled();
    expect(ops(state)).toEqual([{ op: 'selectVendor', id: 'c2' }]);
  });

  test('supplier search: the portaled results can be clicked inside the modal drawer', async ({ page }) => {
    state.reviews = { rev1: ambiguousVendorDoc() };
    await openDoc(page, state, 'rev1');
    const search = tid(page, 'invoice-inbox-review-vendor-search').getByTestId('inline-add-field-inbox-vendor');
    await search.click();
    await tid(page, 'inline-add-option-inbox-vendor-V9').click();
    await expect(tid(page, 'invoice-inbox-review-vendor-name')).toHaveText('Proveedor Nuevo SA');
    expect(ops(state)).toEqual([{ op: 'selectVendor', id: 'V9' }]);
  });

  test('new supplier: create it from the extracted data, then edit its fields', async ({ page }) => {
    state.reviews = {
      rev1: review('rev1', 'ERROR', { errorCode: 'MISSING_FIELDS' }, {
        header: { vendor: { state: 'none', extracted: { name: 'Nuevo SL', taxId: 'X1', city: 'Paris', address: 'Rue de Rivoli 1' } } },
        validation: { missing: ['vendor'] },
      }),
    };
    await openDoc(page, state, 'rev1');
    await tid(page, 'invoice-inbox-review-vendor-create-new').click();
    await expect(tid(page, 'invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'new');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-name')).toHaveValue('Nuevo SL');
    await typeInto(page, 'invoice-inbox-review-vendor-new-city', 'Lyon');
    await expect.poll(() => ops(state).length).toBe(2);
    expect(ops(state)).toEqual([{ op: 'newVendor' }, { op: 'newVendor', fields: { city: 'Lyon' } }]);
    await expect(tid(page, 'invoice-inbox-review-vendor-new-city')).toHaveValue('Lyon');
    await expect(tid(page, 'invoice-inbox-review-pending')).toHaveCount(0);
  });

  test('ambiguous product: choosing a candidate links the line product', async ({ page }) => {
    state.reviews = {
      rev1: review('rev1', 'ERROR', { errorCode: 'MISSING_FIELDS' }, {
        lines: [{
          index: 0, description: 'Tornillo', quantity: 1, unitPrice: 5, taxRate: 21,
          product: { state: 'ambiguous', candidates: [{ id: 'p1', name: 'Tornillo A', searchKey: 'TA' }, { id: 'p2', name: 'Tornillo B', searchKey: 'TB' }] },
        }],
        validation: { missing: ['line[0].product'] },
      }),
    };
    await openDoc(page, state, 'rev1');
    await expect(tid(page, 'invoice-inbox-review-line-0-panel')).toBeVisible();
    await tid(page, 'invoice-inbox-review-line-0-candidate-p2').click();
    await expect(tid(page, 'invoice-inbox-review-line-0-product')).toHaveAttribute('data-state', 'ok');
    await expect(tid(page, 'invoice-inbox-review-line-0-product-name')).toHaveText('Tornillo B');
    await expect(tid(page, 'invoice-inbox-review-pending')).toHaveCount(0);
    expect(ops(state)).toEqual([{ op: 'selectProduct', index: 0, id: 'p2' }]);
  });

  test('new product: name, then category and unit from the pickers, until the line is complete', async ({ page }) => {
    state.reviews = {
      rev1: review('rev1', 'ERROR', { errorCode: 'MISSING_FIELDS' }, {
        lines: [{ index: 0, description: 'Tornillo', quantity: 1, unitPrice: 5, taxRate: 21, product: { state: 'none', candidates: [] } }],
        validation: { missing: ['line[0].product'] },
      }),
    };
    await openDoc(page, state, 'rev1');
    await tid(page, 'invoice-inbox-review-line-0-product').click();
    await tid(page, 'invoice-inbox-review-line-0-create-new').click();
    await expect(tid(page, 'invoice-inbox-review-line-0-new-name')).toHaveValue('Tornillo');
    await expect(tid(page, 'invoice-inbox-review-line-0-new-error')).toBeVisible();
    await typeInto(page, 'invoice-inbox-review-line-0-new-name', 'Tornillo M8');
    await tid(page, 'invoice-inbox-review-line-0-new-category').getByTestId('inline-add-field-inbox-line-0-category').click();
    await tid(page, 'inline-add-option-inbox-line-0-category-C1').click();
    await expect(tid(page, 'invoice-inbox-review-line-0-new-category')).toContainText('Ferretería');
    await expect(tid(page, 'invoice-inbox-review-line-0-new-error')).toBeVisible();
    await tid(page, 'invoice-inbox-review-line-0-new-uom').getByTestId('inline-add-field-inbox-line-0-uom').click();
    await tid(page, 'inline-add-option-inbox-line-0-uom-U1').click();
    await expect(tid(page, 'invoice-inbox-review-line-0-new-uom')).toContainText('Caja');
    await expect(tid(page, 'invoice-inbox-review-line-0-new-error')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-pending')).toHaveCount(0);
    expect(ops(state)).toEqual([
      { op: 'newProduct', index: 0 },
      { op: 'newProduct', index: 0, name: 'Tornillo M8' },
      { op: 'newProduct', index: 0, categoryId: 'C1' },
      { op: 'newProduct', index: 0, uomId: 'U1' },
    ]);
    // The category picker reopens on the committed value.
    await tid(page, 'invoice-inbox-review-line-0-new-category').getByTestId('inline-add-field-inbox-line-0-category-chip').click();
    await expect(tid(page, 'inline-add-option-inbox-line-0-category-C1')).toHaveAttribute('aria-selected', 'true');
  });

  test('mark as reviewed: READY and "Revisada por ti", Confirm stays enabled; an edit afterwards goes back to pending', async ({ page }) => {
    state.reviews = { rev1: review('rev1', 'PENDING_REVIEW') };
    await openDoc(page, state, 'rev1');
    await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toBeEnabled();
    await tid(page, 'invoice-inbox-review-mark-reviewed').click();
    await expect(tid(page, 'invoice-inbox-review-reviewed')).toHaveText('Revisada por ti');
    await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
    const marks = (state.applied ?? []).filter((w) => w.kind === 'mark-reviewed');
    expect(marks).toHaveLength(1);
    expect(marks[0].body).toEqual({ updated: 'T0' });
    await typeInto(page, 'invoice-inbox-review-line-0-quantity', '4');
    await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-review-reviewed')).toHaveCount(0);
    expect(applied(state)[0].body.updated).toBe('T1');
  });

  test('mark as reviewed is disabled while a mandatory piece is missing', async ({ page }) => {
    state.reviews = { rev1: ambiguousVendorDoc() };
    await openDoc(page, state, 'rev1');
    await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toBeDisabled();
  });

  test('409 stale_document: the document reloads, the unsaved edit is dropped and a notice shows', async ({ page }) => {
    await openDoc(page, state, 'rev1');
    // Someone else changed the document: the server copy moved (new token, quantity 11).
    state.docs.rev1.updated = 'T77';
    state.docs.rev1.document.lines[0].quantity = 11;
    await typeInto(page, 'invoice-inbox-review-line-0-quantity', '9');
    await expect(tid(page, 'invoice-inbox-review-notice')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-review-notice')).toContainText('El documento cambió mientras lo editabas');
    await expect(tid(page, 'invoice-inbox-review-line-0-quantity')).toHaveValue('11');
    expect(applied(state).map((w) => w.status)).toEqual([409]);
    await tid(page, 'invoice-inbox-review-notice-dismiss').click();
    await expect(tid(page, 'invoice-inbox-review-notice')).toHaveCount(0);
    // The reload brought the new token: the next edit goes through.
    await typeInto(page, 'invoice-inbox-review-line-0-quantity', '12');
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'saved');
    expect(applied(state).at(-1).body.updated).toBe('T77');
  });

  test('422 invalid_value: the value goes back, the reason shows and Reintentar clears it', async ({ page }) => {
    await openDoc(page, state, 'rev1');
    state.refuse = () => refusal(422, 'invalid_value', { field: 'quantity', index: 0 });
    await typeInto(page, 'invoice-inbox-review-line-0-quantity', '9');
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'error');
    await expect(tid(page, 'invoice-inbox-review-save-error')).toContainText('El valor no es válido');
    await expect(tid(page, 'invoice-inbox-review-line-0-quantity')).toHaveValue('2');
    state.refuse = undefined;
    await tid(page, 'invoice-inbox-review-save-retry').click();
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveCount(0);
  });

  test('closing while a save is open waits for it, then closes', async ({ page }) => {
    await openDoc(page, state, 'rev1');
    let release;
    state.hold = new Promise((resolve) => { release = resolve; });
    await typeInto(page, 'invoice-inbox-review-line-0-quantity', '6');
    await expect.poll(() => state.log.filter((l) => l === 'POST apply rev1').length).toBe(1);
    await tid(page, 'invoice-inbox-review-close').click();
    await page.waitForTimeout(400);
    await expect(drawer(page)).toBeVisible();
    state.hold = null;
    release();
    await expect(drawer(page)).toHaveCount(0);
    expect(applied(state)).toHaveLength(1);
  });

  test('next with a value still being typed saves it first, then reads the next document', async ({ page }) => {
    await openDoc(page, state, 'rev1');
    await tid(page, 'invoice-inbox-review-line-0-quantity').fill('8');
    await tid(page, 'invoice-inbox-review-next').click();
    await expect(tid(page, 'invoice-inbox-review-title')).toHaveText('rev2.pdf');
    await expect.poll(() => state.log.includes('GET review rev2')).toBe(true);
    const log = state.log.filter((l) => l !== 'GET review rev1');
    expect(log.indexOf('POST apply rev1')).toBeGreaterThanOrEqual(0);
    expect(log.indexOf('POST apply rev1')).toBeLessThan(log.indexOf('GET review rev2'));
    expect(ops(state)).toEqual([{ op: 'setLine', index: 0, quantity: 8 }]);
  });

  test('a failed save keeps the panel on the document when moving on', async ({ page }) => {
    await openDoc(page, state, 'rev1');
    state.refuse = () => refusal(422, 'invalid_value');
    await tid(page, 'invoice-inbox-review-line-0-quantity').fill('8');
    await tid(page, 'invoice-inbox-review-next').click();
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'error');
    await expect(tid(page, 'invoice-inbox-review-title')).toHaveText('rev1.pdf');
  });

  for (const [name, over, code] of [
    ['CONFIRMED', { editable: false, invoice: { id: 'I1', documentNo: '10000007', identifier: '10000007' } }, null],
    ['DISCARDED', { editable: false }, null],
    ['FOREIGN_RECEIVER', { editable: false, errorCode: 'FOREIGN_RECEIVER' }, 'FOREIGN_RECEIVER'],
  ]) {
    test(`${name} is read only: nothing editable and no write`, async ({ page }) => {
      const status = name === 'FOREIGN_RECEIVER' ? 'ERROR' : name;
      state.rows = [row('ro1', status, code ? { errorCode: code } : {})];
      state.reviews = { ro1: review('ro1', status, over) };
      await openDoc(page, state, 'ro1', name === 'DISCARDED' ? 'discarded' : null);
      await expect(tid(page, 'invoice-inbox-review-add-line')).toHaveCount(0);
      await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toHaveCount(0);
      const quantity = page.getByTestId('invoice-inbox-review-line-0-quantity');
      if (await quantity.count()) await expect(quantity).toHaveAttribute('readonly', '');
      await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveCount(0);
      expect(state.applied ?? []).toEqual([]);
    });
  }

  test('at 768 px the lines stack, nothing scrolls sideways and the cells still save', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await openDoc(page, state, 'rev1');
    await expect(tid(page, 'invoice-inbox-review-line-0')).toHaveAttribute('data-layout', 'stacked');
    await expect(tid(page, 'invoice-inbox-review-lines-head')).toHaveCount(0);
    const overflow = await tid(page, 'invoice-inbox-review-scroll').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(pageOverflow).toBeLessThanOrEqual(0);
    const description = await tid(page, 'invoice-inbox-review-line-0-description').boundingBox();
    expect(description.width).toBeGreaterThan(120);
    await typeInto(page, 'invoice-inbox-review-line-0-discount', '5');
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'saved');
    expect(ops(state)).toEqual([{ op: 'setLine', index: 0, discount: 5 }]);
  });
});

// ── ETP-6050 S2 addenda: tax selector, currency scale, validator codes, refusals ───────────────────

/**
 * Replaces the text of a cell whose focused (plain) text differs from its display text (the price:
 * "100,00 €" becomes "100" on focus). `fill` selects the DISPLAY text and the swap on focus moves the
 * caret, so the typed text would land inside the plain one; select what is there once focused instead.
 */
async function retype(page, testId, text) {
  const input = tid(page, testId);
  await input.click();
  await input.press('ControlOrMeta+a');
  await input.pressSequentially(text);
  await input.blur();
}

const lineOf = (over = {}) => ({
  index: 0, description: 'Widget', quantity: 2, unitPrice: 50, taxRate: 21,
  tax: { state: 'resolved', matchedBy: 'rate', id: 'T21', name: 'IVA 21%', rate: 21, docTaxAmount: 'D' },
  product: { state: 'linked', matchedBy: 'exact', details: { name: 'Widget A', searchKey: 'W-1' } },
  ...over,
});

test.describe('Invoice Inbox — review panel: tax, currency scale and validator codes (S2 addenda)', () => {
  let state;
  test.beforeEach(() => { state = { rows: seedRows() }; });

  test('picking a tax by id: the rate shows "…" until the server answers, then the VAT row and the total follow', async ({ page }) => {
    await openDoc(page, state, 'rev1');
    await expect(taxChip(page, 0)).toHaveText('21%');
    let release;
    state.hold = new Promise((resolve) => { release = resolve; });
    await tid(page, 'invoice-inbox-review-line-0-tax-picker').getByTestId('inline-add-field-inbox-line-0-tax-chip').click();
    await tid(page, 'inline-add-option-inbox-line-0-tax-T10').click();
    await expect(taxChip(page, 0)).toHaveText('…');
    await expect(tid(page, 'invoice-inbox-review-total-tax-21')).toHaveCount(0);
    state.hold = null;
    release();
    await expect(taxChip(page, 0)).toHaveText('10%');
    await expect(tid(page, 'invoice-inbox-review-total-tax-10')).toContainText('10,00');
    await expect(tid(page, 'invoice-inbox-review-total')).toContainText('110,00');
    expect(ops(state)).toEqual([{ op: 'setLine', index: 0, taxId: 'T10' }]);
    // The selector was asked for the purchase side and the document date.
    const url = new URL(state.selectorUrls.find((u) => u.includes('C_Tax_ID')));
    expect(url.searchParams.get('isSOTrx')).toBe('N');
    expect(url.searchParams.get('DateInvoiced')).toBeTruthy();
    // Re-picking the tax already chosen writes nothing.
    await tid(page, 'invoice-inbox-review-line-0-tax-picker').getByTestId('inline-add-field-inbox-line-0-tax-chip').click();
    await tid(page, 'inline-add-option-inbox-line-0-tax-T10').click();
    await page.waitForTimeout(300);
    expect(ops(state)).toHaveLength(1);
  });

  test('a new line inherits the previous line tax by id: addLine, then setLine {taxId}', async ({ page }) => {
    await openDoc(page, state, 'rev1');
    await tid(page, 'invoice-inbox-review-add-line').click();
    await expect.poll(() => ops(state).length).toBe(2);
    expect(ops(state)).toEqual([{ op: 'addLine' }, { op: 'setLine', index: 1, taxId: 'T21' }]);
    await expect(taxChip(page, 1)).toHaveText('21%');
  });

  test('a USD document (2 decimals) and a JPY one (0 decimals) format lines and totals with their scale; the currency selector shows the document currency', async ({ page }) => {
    state.rows = [row('usd1', 'PENDING_REVIEW'), row('jpy1', 'PENDING_REVIEW')];
    state.reviews = {
      usd1: review('usd1', 'PENDING_REVIEW', { currency: { id: 'USD1', isoCode: 'USD', symbol: '$', scale: 2 } }, {
        lines: [lineOf({ quantity: 3, unitPrice: 1234.5 })],
      }),
      jpy1: review('jpy1', 'PENDING_REVIEW', { currency: { id: 'JPY1', isoCode: 'JPY', symbol: '¥', scale: 0 } }, {
        lines: [lineOf({ quantity: 3, unitPrice: 1234 })],
      }),
    };
    await openDoc(page, state, 'usd1');
    await expect(tid(page, 'currency-rate-trigger')).toContainText('USD');
    await expect(tid(page, 'invoice-inbox-review-line-0-amount')).toContainText('3.703,50');
    await expect(tid(page, 'invoice-inbox-review-total')).toContainText('4.481,24');
    await page.keyboard.press('Escape');
    await expect(drawer(page)).toHaveCount(0);
    await rowOf(page, 'jpy1').getByTestId('invoice-inbox-document-jpy1').click();
    await expect(tid(page, 'invoice-inbox-review-title')).toHaveText('jpy1.pdf');
    await expect(tid(page, 'currency-rate-trigger')).toContainText('JPY');
    // 3 x 1.234 = 3.702; VAT 21 % = 777,42 -> 777; total 4.479: whole units only.
    await expect(tid(page, 'invoice-inbox-review-line-0-amount')).toContainText('3.702');
    await expect(tid(page, 'invoice-inbox-review-line-0-amount')).not.toContainText(',');
    await expect(tid(page, 'invoice-inbox-review-total-tax-21')).toContainText('777');
    await expect(tid(page, 'invoice-inbox-review-total')).toContainText('4.479');
    await expect(tid(page, 'invoice-inbox-review-total')).not.toContainText(',');
    await typeInto(page, 'invoice-inbox-review-line-0-quantity', '4');
    await expect(tid(page, 'invoice-inbox-review-total')).toContainText('5.973');
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'saved');
    await expect(tid(page, 'invoice-inbox-review-total')).toContainText('5.973');
  });

  test('a line-based (L) tax document shows its own "por línea" row next to the document-based one', async ({ page }) => {
    state.reviews = {
      rev1: review('rev1', 'PENDING_REVIEW', {}, {
        lines: [
          lineOf({ index: 0, quantity: 1, unitPrice: 100, taxRate: 10, tax: { state: 'resolved', id: 'T10', name: 'IVA 10%', rate: 10, docTaxAmount: 'D' } }),
          lineOf({ index: 1, description: 'Servicio', quantity: 1, unitPrice: 50, taxRate: 10, tax: { state: 'resolved', id: 'T10', name: 'IVA 10%', rate: 10, docTaxAmount: 'L' } }),
        ],
      }),
    };
    await openDoc(page, state, 'rev1');
    await expect(tid(page, 'invoice-inbox-review-total-tax-10')).toContainText('10,00');
    await expect(tid(page, 'invoice-inbox-review-total-tax-10-L')).toContainText('5,00');
    await expect(tid(page, 'invoice-inbox-review-total-tax-10-L-label')).toContainText('por línea');
    await expect(tid(page, 'invoice-inbox-review-total')).toContainText('165,00');
  });

  test('a negative line (credit) keeps its sign in the line and the totals, and does not block Marcar como revisada', async ({ page }) => {
    state.reviews = {
      rev1: review('rev1', 'PENDING_REVIEW', {}, {
        lines: [lineOf({ quantity: -1, unitPrice: 100 })],
      }),
    };
    await openDoc(page, state, 'rev1');
    await expect(tid(page, 'invoice-inbox-review-line-0-amount')).toContainText('-100,00');
    await expect(tid(page, 'invoice-inbox-review-total')).toContainText('-121,00');
    await expect(tid(page, 'invoice-inbox-review-line-0-quantity')).not.toHaveAttribute('aria-invalid', 'true');
    await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toBeEnabled();
    await retype(page, 'invoice-inbox-review-line-0-price', '-5');
    await expect.poll(() => ops(state).length).toBe(1);
    expect(ops(state)).toEqual([{ op: 'setLine', index: 0, unitPrice: -5 }]);
    await expect(tid(page, 'invoice-inbox-review-line-0-amount')).toContainText('5,00');
  });

  test('a missing quantity is a red cell, counted in the footer and under the table, until it is filled', async ({ page }) => {
    state.reviews = {
      rev1: review('rev1', 'ERROR', { errorCode: 'MISSING_FIELDS' }, {
        lines: [lineOf({ quantity: null })],
        validation: { missing: ['line[0].quantity'] },
      }),
    };
    await openDoc(page, state, 'rev1');
    await expect(tid(page, 'invoice-inbox-review-line-0-quantity')).toHaveAttribute('aria-invalid', 'true');
    await expect(tid(page, 'invoice-inbox-review-lines-error')).toContainText('Indica la cantidad de todas las líneas');
    await expect(tid(page, 'invoice-inbox-review-pending')).toContainText('1 obligatorio pendiente');
    await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toBeDisabled();
    await expect(tid(page, 'invoice-inbox-review-total-base')).toContainText('0,00');
    await typeInto(page, 'invoice-inbox-review-line-0-quantity', '3');
    await expect(tid(page, 'invoice-inbox-review-line-0-quantity')).not.toHaveAttribute('aria-invalid', 'true');
    await expect(tid(page, 'invoice-inbox-review-lines-error')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-pending')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toBeEnabled();
    await expect(tid(page, 'invoice-inbox-review-total-base')).toContainText('150,00');
    expect(ops(state)).toEqual([{ op: 'setLine', index: 0, quantity: 3 }]);
  });

  test('mark as reviewed answered 422 not_valid: the codes and the new token are adopted without a re-read, and fixing it then works', async ({ page }) => {
    // A stale verdict: the stored one says valid, the server recomputes and finds the quantity missing.
    state.reviews = {
      rev1: review('rev1', 'PENDING_REVIEW', {}, { lines: [lineOf({ quantity: null })], validation: { missing: [] } }),
    };
    await openDoc(page, state, 'rev1');
    const readsBefore = state.reviewReads.length;
    await tid(page, 'invoice-inbox-review-mark-reviewed').click();
    await expect(tid(page, 'invoice-inbox-review-save-error')).toContainText('Faltan datos obligatorios');
    await expect(tid(page, 'invoice-inbox-review-line-0-quantity')).toHaveAttribute('aria-invalid', 'true');
    await expect(tid(page, 'invoice-inbox-review-pending')).toContainText('1 obligatorio pendiente');
    await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toBeDisabled();
    expect(state.reviewReads.length).toBe(readsBefore);
    const marks = () => (state.applied ?? []).filter((w) => w.kind === 'mark-reviewed');
    expect(marks()).toHaveLength(1);
    expect(marks()[0].status).toBe(422);
    // The fix carries the NEW token the refusal answered (T1), not the stale one.
    await typeInto(page, 'invoice-inbox-review-line-0-quantity', '2');
    await expect.poll(() => applied(state).length).toBe(1);
    expect(applied(state)[0].body.updated).toBe('T1');
    await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toBeEnabled();
    await tid(page, 'invoice-inbox-review-mark-reviewed').click();
    await expect(tid(page, 'invoice-inbox-review-reviewed')).toHaveText('Revisada por ti');
    expect(marks()).toHaveLength(2);
  });

  test('a 403 without a code on a save reads "no permission", offers no Reintentar, and the value goes back', async ({ page }) => {
    await openDoc(page, state, 'rev1');
    state.refuse = () => ({ status: 403, body: {} });
    await typeInto(page, 'invoice-inbox-review-line-0-quantity', '9');
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'error');
    await expect(tid(page, 'invoice-inbox-review-save-error')).toContainText('No tienes permiso para editar documentos de la bandeja');
    await expect(tid(page, 'invoice-inbox-review-save-retry')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-line-0-quantity')).toHaveValue('2');
  });

  test('unknown_tax: the pick goes back to the previous tax and the translated reason shows', async ({ page }) => {
    await openDoc(page, state, 'rev1');
    state.refuse = () => refusal(422, 'unknown_tax', { field: 'taxId', index: 0 });
    await tid(page, 'invoice-inbox-review-line-0-tax-picker').getByTestId('inline-add-field-inbox-line-0-tax-chip').click();
    await tid(page, 'inline-add-option-inbox-line-0-tax-T4').click();
    await expect(tid(page, 'invoice-inbox-review-save-error')).toContainText('El impuesto elegido no está disponible para esta línea');
    await expect(taxChip(page, 0)).toHaveText('21%');
  });
});

test.describe('Invoice Inbox — review panel: printed currency without a conversion (ETP-6051)', () => {
  let state;
  test.beforeEach(() => { state = { rows: seedRows() }; });

  test('the missing-rate banner blocks Confirm; choosing a registered currency sends setCurrency and the banner goes away', async ({ page }) => {
    state.reviews = {
      rev1: review('rev1', 'PENDING_REVIEW', { currency: { id: 'EUR1', isoCode: 'EUR', symbol: '€', scale: 2, rate: 1, source: 'default' } }, {
        header: { currencyRaw: 'GBP', currencySource: 'default', currencyUnavailable: 'GBP', noRate: true },
        validation: { missing: ['exchangeRate'] },
      }),
    };
    await openDoc(page, state, 'rev1');
    const banner = tid(page, 'invoice-inbox-review-banner-blocker-exchangeRate');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('La moneda GBP no está en Etendo');
    await expect(banner).toContainText('GBP');
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
    await expect(tid(page, 'invoice-inbox-review-currency-use-shown')).toBeVisible();
    // The Moneda field itself is invalid and names the missing currency, not only the banner.
    await expect(tid(page, 'invoice-inbox-review-currency-wrap')).toHaveAttribute('aria-invalid', 'true');
    await expect(tid(page, 'invoice-inbox-review-currency-error')).toContainText('La moneda GBP no está en Etendo');
    expect(ops(state)).toEqual([]);

    await tid(page, 'currency-rate-trigger').click();
    await tid(page, 'currency-rate-option-USD1').click();

    await expect(banner).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'saved');
    await expect(tid(page, 'invoice-inbox-review-currency-error')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-currency-wrap')).not.toHaveAttribute('aria-invalid', /.*/);
    expect(ops(state)).toEqual([{ op: 'setCurrency', currencyId: 'USD1' }]);
    await expect(tid(page, 'currency-rate-trigger')).toContainText(/USD\s*—\s*1,47/);
    await expect(tid(page, 'invoice-inbox-review-currency-source')).toHaveText('elegido por ti');
    await expect(tid(page, 'invoice-inbox-review-currency-use-shown')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
  });
});

// ── ETP-6843: blockers fixed outside the panel, the address of an existing vendor, the viewer ──────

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

/** Opens `rev1` with the capabilities overridden (a full navigation, so the init script answers the window-access read). */
async function openWithCapabilities(page, state, overrides) {
  await login(page);
  await stubCapabilities(page, overrides);
  await installInboxMock(page, state);
  await page.goto(`/${SPEC}`);
  await expect(tid(page, 'invoice-inbox-page')).toBeVisible();
  await rowOf(page, 'rev1').getByTestId('invoice-inbox-document-rev1').click();
  await expect(tid(page, 'invoice-inbox-review-form')).toBeVisible();
}

/** A registered currency with no conversion rate on the invoice date (NOT the "currency is not registered" case, which has no link). */
const noRateDoc = () => review('rev1', 'PENDING_REVIEW', {}, {
  header: { noRate: true },
  validation: { missing: ['exchangeRate'] },
});

const LINKED_VENDOR = (extra = {}) => ({
  state: 'linked', id: 'V1', matchedBy: 'taxId', details: { name: 'ACME SL', taxId: 'B1234', city: 'Madrid' }, candidates: [], extracted: {}, ...extra,
});

test.describe('Invoice Inbox — review panel, blockers fixed outside the panel (ETP-6843)', () => {
  let state;
  test.beforeEach(() => { state = { rows: seedRows() }; });

  // The menu path of window 116 follows the per-account flag `currencyConversionV2`.
  const RATE_PATHS = [
    { flag: false, label: /Finanzas\s›\s/, other: /Configuración\s›\s/ },
    { flag: true, label: /Configuración\s›\s/, other: /Finanzas\s›\s/ },
  ];
  for (const { flag, label, other } of RATE_PATHS) {
    test(`the missing exchange rate banner names the menu path as a link to /conversion-rates (currencyConversionV2 ${flag ? 'ON' : 'OFF'})`, async ({ page, context }) => {
      state.reviews = { rev1: noRateDoc() };
      await openWithCapabilities(page, state, { currencyConversionV2: flag });
      const banner = tid(page, 'invoice-inbox-review-banner-blocker-exchangeRate');
      const link = banner.getByTestId('invoice-inbox-conversion-rates-link');
      await expect(link).toBeVisible();
      await expect(link).toHaveText(label);
      await expect(link).not.toHaveText(other);
      await expect(link).toHaveAttribute('href', /\/conversion-rates$/);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', /noopener/);
      // The same route is offered from the Moneda field error.
      await expect(tid(page, 'invoice-inbox-currency-conversion-rates-link')).toHaveAttribute('href', /\/conversion-rates$/);
      // It opens in a NEW tab: the panel (and what is typed in it) stays where it is.
      const [popup] = await Promise.all([context.waitForEvent('page'), link.click()]);
      expect(new URL(popup.url()).pathname).toMatch(/\/conversion-rates$/);
      await popup.close();
      await expect(tid(page, 'invoice-inbox-review-form')).toBeVisible();
      await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
    });
  }

  test('without access to the Conversion Rates window the path is plain text, not a dead link', async ({ page }) => {
    state.reviews = { rev1: noRateDoc() };
    await login(page, { windowAccessOverrides: { 116: 'none' } });
    await installInboxMock(page, state);
    await page.goto(`/${SPEC}`);
    await rowOf(page, 'rev1').getByTestId('invoice-inbox-document-rev1').click();
    const banner = tid(page, 'invoice-inbox-review-banner-blocker-exchangeRate');
    await expect(banner.getByTestId('invoice-inbox-conversion-rates-link-plain')).toBeVisible();
    await expect(banner.getByTestId('invoice-inbox-conversion-rates-link')).toHaveCount(0);
  });

  test('"Volver a comprobar" on the missing rate re-reads the document: it says it is still missing, then the banner goes once the rate exists', async ({ page }) => {
    state.reviews = { rev1: noRateDoc() };
    await openDoc(page, state, 'rev1');
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
    expect(state.reviewReads).toEqual(['rev1']);
    await tid(page, 'invoice-inbox-blocker-exchange-rate-recheck').click();
    await expect(tid(page, 'invoice-inbox-blocker-exchange-rate-recheck-still')).toHaveText('Se ha vuelto a comprobar y sigue sin haber tipo de cambio.');
    expect(state.reviewReads).toEqual(['rev1', 'rev1']);
    // Somebody adds the rate in Etendo: the server re-validates against the live data on the next read.
    const live = state.docs.rev1;
    delete live.document.header.noRate;
    live.document.validation = { missing: [] };
    await tid(page, 'invoice-inbox-blocker-exchange-rate-recheck').click();
    await expect(tid(page, 'invoice-inbox-review-banner-blocker-exchangeRate')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
    expect(ops(state)).toEqual([]);
  });

  const notBillTo = () => review('rev1', 'PENDING_REVIEW', {}, {
    header: { vendor: LINKED_VENDOR({ addressMissingKind: 'notBillTo', addressCreatable: false }) },
    validation: { missing: ['vendorAddress'] },
  });

  test('a vendor whose addresses are none of billing: its own banner, a link to the vendor in Contacts, Confirm blocked, and no address form', async ({ page }) => {
    state.reviews = { rev1: notBillTo() };
    await openDoc(page, state, 'rev1');
    const banner = tid(page, 'invoice-inbox-review-banner-blocker-vendorAddress');
    await expect(tid(page, 'invoice-inbox-review-banner-blocker-vendorAddress-title')).toHaveText('El proveedor no tiene dirección de facturación');
    await expect(banner).toContainText('ninguna es de facturación');
    const link = banner.getByTestId('invoice-inbox-vendor-contact-link');
    await expect(link).toHaveText('Abrir proveedor en Contactos');
    await expect(link).toHaveAttribute('href', /\/contacts\/V1$/);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
    await expect(tid(page, 'invoice-inbox-review-vendor-address')).toHaveCount(0);
  });

  test('notBillTo: "Volver a comprobar" says it is still missing, and once a billing address exists the banner goes and Confirm is enabled', async ({ page }) => {
    state.reviews = { rev1: notBillTo() };
    await openDoc(page, state, 'rev1');
    await tid(page, 'invoice-inbox-blocker-vendor-address-recheck').click();
    await expect(tid(page, 'invoice-inbox-blocker-vendor-address-recheck-still')).toHaveText('Se ha vuelto a comprobar y el proveedor sigue sin dirección.');
    expect(state.reviewReads).toEqual(['rev1', 'rev1']);
    const live = state.docs.rev1;
    delete live.document.header.vendor.addressMissingKind;
    live.document.validation = { missing: [] };
    await tid(page, 'invoice-inbox-blocker-vendor-address-recheck').click();
    await expect(tid(page, 'invoice-inbox-review-banner-blocker-vendorAddress')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
    expect(ops(state)).toEqual([]);
  });

  test('the Contacts link is not offered without access to the Contacts window', async ({ page }) => {
    state.reviews = { rev1: notBillTo() };
    await login(page, { windowAccessOverrides: { 123: 'none' } });
    await installInboxMock(page, state);
    await page.goto(`/${SPEC}`);
    await rowOf(page, 'rev1').getByTestId('invoice-inbox-document-rev1').click();
    await expect(tid(page, 'invoice-inbox-review-banner-blocker-vendorAddress')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-vendor-contact-link')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-blocker-vendor-address-recheck')).toBeVisible();
  });
});

test.describe('Invoice Inbox — review panel, an existing vendor without an address (ETP-6843)', () => {
  let state;
  test.beforeEach(() => { state = { rows: seedRows() }; });

  const addresslessVendorDoc = () => review('rev1', 'PENDING_REVIEW', {}, {
    header: {
      vendor: LINKED_VENDOR({
        addressMissingKind: 'noLocation', addressCreatable: true,
        addressDraft: { address: 'Calle Mayor 12', postalCode: '28001', city: 'Madrid', countryName: 'ES' },
      }),
    },
    validation: { missing: [] },
  });

  test('shows the address of the document prefilled and editable (with the note), and Confirm is enabled with no blocker banner', async ({ page }) => {
    state.reviews = { rev1: addresslessVendorDoc() };
    await openWithCapabilities(page, state, { structuredAddressForSepa: false });
    await expect(tid(page, 'invoice-inbox-review-vendor-linked')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-review-vendor-address-note')).toContainText('no tiene dirección en Etendo');
    await expect(tid(page, 'invoice-inbox-review-vendor-address-address')).toHaveValue('Calle Mayor 12');
    await expect(tid(page, 'invoice-inbox-review-vendor-address-postalcode')).toHaveValue('28001');
    await expect(tid(page, 'invoice-inbox-review-vendor-address-city')).toHaveValue('Madrid');
    // The tax id is the vendor's own, never editable.
    await expect(tid(page, 'invoice-inbox-review-vendor-address-taxid')).toHaveAttribute('readonly', '');
    await expect(tid(page, 'invoice-inbox-review-banner-blocker-vendorAddress')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
  });

  test('editing the address sends linkedVendorAddress (the vendor stays linked), and Confirm then goes out with the token of that save', async ({ page }) => {
    state.reviews = { rev1: addresslessVendorDoc() };
    await openWithCapabilities(page, state, { structuredAddressForSepa: false });
    await typeInto(page, 'invoice-inbox-review-vendor-address-city', 'Toledo');
    await expect.poll(() => ops(state).length).toBe(1);
    expect(ops(state)).toEqual([{ op: 'linkedVendorAddress', fields: { city: 'Toledo' } }]);
    await expect(tid(page, 'invoice-inbox-review-vendor-address-city')).toHaveValue('Toledo');
    await expect(tid(page, 'invoice-inbox-review-vendor-linked')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'saved');
    await typeInto(page, 'invoice-inbox-review-vendor-address-address', 'Calle Nueva 5');
    await expect.poll(() => ops(state).length).toBe(2);
    expect(ops(state)[1]).toEqual({ op: 'linkedVendorAddress', fields: { address: 'Calle Nueva 5' } });
    await acceptInvoiceConfirmation(page);
    await expect(drawer(page)).toHaveCount(0);
    expect(state.confirms).toHaveLength(1);
    // Two saves (T1, T2) and then the confirm, which carries the token of the LAST save.
    expect(state.confirms[0].body).toEqual({ updated: 'T2' });
    expect(state.docs.rev1.status).toBe('CONFIRMED');
    // What the server holds at confirm is the edited address, not the original draft.
    expect(state.docs.rev1.document.header.vendor.addressDraft).toMatchObject({ address: 'Calle Nueva 5', city: 'Toledo', postalCode: '28001' });
  });

  test('with the structured flag on the form adds Número and Nombre del edificio, prefilled', async ({ page }) => {
    state.reviews = {
      rev1: review('rev1', 'PENDING_REVIEW', {}, {
        header: {
          vendor: LINKED_VENDOR({
            addressMissingKind: 'noLocation', addressCreatable: true,
            addressDraft: { address: 'Calle Mayor', buildingNumber: '45', buildingName: 'Torre Norte', postalCode: '28001', city: 'Madrid' },
          }),
        },
        validation: { missing: [] },
      }),
    };
    await openWithCapabilities(page, state, { structuredAddressForSepa: true });
    await expect(tid(page, 'invoice-inbox-review-vendor-address-buildingnumber')).toHaveValue('45');
    await expect(tid(page, 'invoice-inbox-review-vendor-address-buildingname')).toHaveValue('Torre Norte');
    await typeInto(page, 'invoice-inbox-review-vendor-address-buildingnumber', '46');
    await expect.poll(() => ops(state).length).toBe(1);
    expect(ops(state)).toEqual([{ op: 'linkedVendorAddress', fields: { buildingNumber: '46' } }]);
  });

  test('a vendor with no address and nothing printed on the document keeps the blocker, with the "no usable address" body, and no form', async ({ page }) => {
    state.reviews = {
      rev1: review('rev1', 'PENDING_REVIEW', {}, {
        header: { vendor: LINKED_VENDOR({ addressMissingKind: 'noLocation', addressCreatable: false }) },
        validation: { missing: ['vendorAddress'] },
      }),
    };
    await openDoc(page, state, 'rev1');
    await expect(tid(page, 'invoice-inbox-review-vendor-address')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-banner-blocker-vendorAddress-title')).toHaveText('El proveedor no tiene dirección');
    await expect(tid(page, 'invoice-inbox-review-banner-blocker-vendorAddress')).toContainText('el documento no trae una dirección utilizable');
    await expect(tid(page, 'invoice-inbox-vendor-contact-link')).toHaveAttribute('href', /\/contacts\/V1$/);
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
  });
});

test.describe('Invoice Inbox — review panel viewer, a file that is not a valid PDF (ETP-6843)', () => {
  let state;
  test.beforeEach(() => { state = { rows: seedRows() }; });

  /** The attachment of `rev1` is a PDF by name and type whose bytes are not one. */
  async function serveBrokenPdf(page, bytes) {
    await page.route('**/sws/neo/attachments/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname.endsWith('/main')) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'att1', name: 'rev1.pdf', dataType: 'application/pdf' }) });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/pdf', body: bytes });
    });
  }

  test('a corrupt PDF shows "No se pudo mostrar el documento." with the cause in Spanish, and the rest of the panel keeps working', async ({ page }) => {
    await openInbox(page, state);
    await serveBrokenPdf(page, Buffer.from('this is not a pdf at all'));
    await rowOf(page, 'rev1').getByTestId('invoice-inbox-document-rev1').click();
    await expect(tid(page, 'invoice-inbox-review-form')).toBeVisible();
    const viewer = tid(page, 'invoice-inbox-review-viewer');
    await expect(viewer.getByTestId('pdf-viewer-error')).toHaveText('No se pudo mostrar el documento.', { timeout: 15_000 });
    await expect(viewer.getByTestId('pdf-viewer-error-detail')).toHaveText('El archivo está dañado o no es un PDF válido.');
    // Never the generic invoice wording nor an English text.
    await expect(viewer).not.toContainText(/Invalid PDF|Failed to load|invoice/i);
    await expect(tid(page, 'invoice-inbox-review-invoice-no')).toHaveValue('N-rev1');
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
  });
});

// ── ETP-6051: confirm from the panel ───────────────────────────────────────────────────────────

test.describe('Invoice Inbox — review panel confirm', () => {
  let state;
  test.beforeEach(() => { state = { rows: seedRows(), confirmRefuse: {}, mismatch: new Set() }; });
  const toasts = (page) => page.locator('[data-sonner-toast]');

  test('confirm sends the token, shows the success toast and CLOSES the panel (no jump to the next pending); the list reloads', async ({ page }) => {
    await openDoc(page, state, 'rdy1');
    await acceptInvoiceConfirmation(page);
    await expect(drawer(page)).toHaveCount(0);
    expect(state.reviewReads).toEqual(['rdy1']);
    expect(state.confirms).toEqual([{ id: 'rdy1', body: { updated: 'T0' } }]);
    // ETP-6615: the panel confirm never carries a timing; its panel time went through review-time first.
    expect(state.confirms[0].body).not.toHaveProperty('timing');
    await expect(toasts(page).filter({ hasText: 'Factura confirmada correctamente' })).toBeVisible();
    // The list behind already shows it confirmed.
    await expect(tid(page, 'invoice-inbox-filter-count-confirmed')).toHaveText('2');
  });

  // ETP-6520: the per-line matching result of the confirm answer.
  const MATCHING = [
    { lineNo: 10, product: { id: 'p1', name: 'Widget' }, invoicedQty: 5, links: [{ kind: 'receipt', documentNo: 'R-1', lineNo: 20, qty: 5 }], unlinkedQty: 0 },
    { lineNo: 20, product: { id: 'p2', name: 'Gadget' }, invoicedQty: 10, links: [{ kind: 'receipt', documentNo: 'R-2', lineNo: 10, qty: 6.5 }], unlinkedQty: 3.5 },
    { lineNo: 30, product: { id: 'p3', name: 'Gizmo' }, invoicedQty: 2, links: [], unlinkedQty: 2 },
  ];

  test('a confirm answer with matching opens the result dialog with one row per line and the unlinked quantity', async ({ page }) => {
    state.matching = { rdy1: MATCHING };
    await openDoc(page, state, 'rdy1');
    await acceptInvoiceConfirmation(page);
    await expect(tid(page, 'invoice-inbox-matching-dialog')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-matching-title')).toContainText('FC1000143');
    await expect(tid(page, 'invoice-inbox-match-line-10')).toHaveAttribute('data-state', 'linked');
    await expect(tid(page, 'invoice-inbox-match-line-20')).toHaveAttribute('data-state', 'partial');
    await expect(tid(page, 'invoice-inbox-match-line-30')).toHaveAttribute('data-state', 'unlinked');
    await expect(tid(page, 'invoice-inbox-match-product-20')).toContainText('Gadget');
    // Native related-document pill: "<Type> #<number>" + completed badge; no line, no quantity, no "Facturado".
    await expect(tid(page, 'invoice-inbox-match-link-20-0')).toHaveText(/^Recibo #R-2\s*Completado$/);
    await expect(tid(page, 'invoice-inbox-match-link-20-0')).not.toContainText('6,5');
    await expect(tid(page, 'invoice-inbox-matching-lines')).not.toContainText('Facturado');
    await expect(tid(page, 'invoice-inbox-match-unlinked-20')).toContainText('3,5');
    await expect(tid(page, 'invoice-inbox-match-none-30')).toBeVisible();
    // ETP-6361: the toast is the plain confirmed message and the panel is already closed behind the dialog.
    await expect(toasts(page).filter({ hasText: 'Factura confirmada correctamente' })).toBeVisible();
    await expect(drawer(page)).toHaveCount(0);
    await tid(page, 'invoice-inbox-matching-close').click();
    await expect(tid(page, 'invoice-inbox-matching-dialog')).toHaveCount(0);
  });

  test('the panel closes behind the open matching dialog; Escape closes the dialog and the list stays usable', async ({ page }) => {
    state.matching = { rdy1: MATCHING };
    await openDoc(page, state, 'rdy1');
    await acceptInvoiceConfirmation(page);
    await expect(tid(page, 'invoice-inbox-matching-dialog')).toBeVisible();
    // ETP-6361: no jump to the next pending document; the panel is closed while the dialog is shown.
    await expect(drawer(page)).toHaveCount(0);
    expect(state.reviewReads).toEqual(['rdy1']);
    await page.keyboard.press('Escape');
    await expect(tid(page, 'invoice-inbox-matching-dialog')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-filter-count-confirmed')).toHaveText('2');
  });

  test('a link with documentId is a pill that closes the dialog and opens the document; without it, plain text; "Ver factura" opens the invoice', async ({ page }) => {
    state.matching = { rdy1: [
      { lineNo: 10, product: { id: 'p1', name: 'Widget' }, invoicedQty: 6, links: [{ kind: 'receipt', documentNo: 'R-1', lineNo: 20, qty: 6, documentId: 'rcpt-77' }], unlinkedQty: 0 },
      { lineNo: 20, product: { id: 'p2', name: 'Gadget' }, invoicedQty: 4, links: [{ kind: 'order', documentNo: 'O-7', lineNo: 10, qty: 4 }], unlinkedQty: 0 },
    ] };
    await openDoc(page, state, 'rdy1');
    await acceptInvoiceConfirmation(page);
    await expect(tid(page, 'invoice-inbox-matching-dialog')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-match-pill-10-0')).toHaveAttribute('data-navigable', 'true');
    await expect(tid(page, 'invoice-inbox-match-pill-20-0')).toHaveAttribute('data-navigable', 'false');
    await expect(tid(page, 'invoice-inbox-match-pill-20-0').getByRole('button')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-matching-view-invoice')).toBeVisible();
    await tid(page, 'invoice-inbox-match-pill-10-0').getByRole('button').click();
    await expect(page).toHaveURL(/\/goods-receipt\/rcpt-77$/);
    await expect(tid(page, 'invoice-inbox-matching-dialog')).toHaveCount(0);
  });

  test('engine-shaped output: a line split 60/40 into two linked pieces plus a separate unlinked remainder line', async ({ page }) => {
    state.matching = { rdy1: [
      { lineNo: 10, product: { id: 'p1', name: 'Widget' }, invoicedQty: 6, links: [{ kind: 'receipt', documentNo: 'R-1', lineNo: 20, qty: 6 }], unlinkedQty: 0 },
      { lineNo: 11, product: { id: 'p1', name: 'Widget' }, invoicedQty: 4, links: [{ kind: 'order', documentNo: 'O-7', lineNo: 10, qty: 4 }], unlinkedQty: 0 },
      { lineNo: 12, product: { id: 'p1', name: 'Widget' }, invoicedQty: 1.5, links: [], unlinkedQty: 1.5 },
    ] };
    await openDoc(page, state, 'rdy1');
    await acceptInvoiceConfirmation(page);
    await expect(tid(page, 'invoice-inbox-matching-dialog')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-match-line-10')).toHaveAttribute('data-state', 'linked');
    await expect(tid(page, 'invoice-inbox-match-line-11')).toHaveAttribute('data-state', 'linked');
    await expect(tid(page, 'invoice-inbox-match-line-12')).toHaveAttribute('data-state', 'unlinked');
    await expect(tid(page, 'invoice-inbox-match-link-10-0')).toContainText('Recibo #R-1');
    await expect(tid(page, 'invoice-inbox-match-link-11-0')).toContainText('Pedido #O-7');
    await expect(tid(page, 'invoice-inbox-match-none-12')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-matching-summary')).toContainText('2 líneas vinculadas');
    await expect(tid(page, 'invoice-inbox-matching-summary')).toContainText('1 línea con unidades sin vincular');
  });

  test('matching with only unlinked lines opens no dialog and the toast is the plain confirmed message', async ({ page }) => {
    state.matching = { rdy1: [
      { lineNo: 10, product: { id: 'p1', name: 'Widget' }, invoicedQty: 5, links: [], unlinkedQty: 5 },
      { lineNo: 20, product: { id: 'p2', name: 'Gadget' }, invoicedQty: 1, links: [], unlinkedQty: 1 },
    ] };
    await openDoc(page, state, 'rdy1');
    await acceptInvoiceConfirmation(page);
    await expect(toasts(page).filter({ hasText: 'Factura confirmada correctamente' })).toBeVisible();
    await expect(tid(page, 'invoice-inbox-matching-dialog')).toHaveCount(0);
  });

  for (const [name, matching] of [['an empty matching', []], ['no matching key', undefined]]) {
    test(`${name} opens no dialog and keeps the plain confirmed toast`, async ({ page }) => {
      if (matching) state.matching = { rdy1: matching };
      await openDoc(page, state, 'rdy1');
      await acceptInvoiceConfirmation(page);
      await expect(toasts(page).filter({ hasText: 'Factura confirmada correctamente' })).toBeVisible();
      await expect(tid(page, 'invoice-inbox-matching-dialog')).toHaveCount(0);
    });
  }

  test('an alreadyConfirmed replay with matching also opens the dialog', async ({ page }) => {
    state.matching = { rdy1: MATCHING };
    state.replay = new Set(['rdy1']);
    await openDoc(page, state, 'rdy1');
    await acceptInvoiceConfirmation(page);
    await expect(tid(page, 'invoice-inbox-matching-dialog')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-match-line-20')).toHaveAttribute('data-state', 'partial');
  });

  test('on the last pending document the panel closes and the list reloads', async ({ page }) => {
    await openDoc(page, state, 'rev2');
    await acceptInvoiceConfirmation(page);
    await expect(drawer(page)).toHaveCount(0);
    expect(state.confirms.map((c) => c.id)).toEqual(['rev2']);
    await expect(tid(page, 'invoice-inbox-filter-count-confirmed')).toHaveText('2');
  });

  test('with more pages beyond the loaded rows the confirm still just closes the panel (130 rows)', async ({ page }) => {
    state.rows = Array.from({ length: 130 }, (_, i) => row(`b${String(i).padStart(3, '0')}`, 'READY'));
    await openInbox(page, state);
    await rowOf(page, 'b049').getByTestId('invoice-inbox-document-b049').click();
    await expect(tid(page, 'invoice-inbox-review-form')).toBeVisible();
    await acceptInvoiceConfirmation(page);
    await expect(drawer(page)).toHaveCount(0);
    expect(state.confirms.map((c) => c.id)).toEqual(['b049']);
    expect(state.reviewReads).toEqual(['b049']);
  });

  test('while the confirm is in flight Next, close and a second click do nothing; the answer then closes the panel', async ({ page }) => {
    let release;
    state.confirmHold = new Promise((resolve) => { release = resolve; });
    await openDoc(page, state, 'rdy1');
    await acceptInvoiceConfirmation(page);
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
    await expect(tid(page, 'invoice-inbox-review-next')).toBeDisabled();
    await expect(tid(page, 'invoice-inbox-review-prev')).toBeDisabled();
    await page.keyboard.press('Escape');
    await tid(page, 'invoice-inbox-review-close').click({ force: true });
    await expect(drawer(page)).toBeVisible();
    release();
    await expect(drawer(page)).toHaveCount(0);
    expect(state.confirms).toHaveLength(1);
  });

  test('a double click sends ONE confirm', async ({ page }) => {
    await openDoc(page, state, 'rdy1');
    await tid(page, 'invoice-inbox-review-confirm').click();
    await tid(page, 'invoice-inbox-confirm-confirm').dblclick();
    await expect(drawer(page)).toHaveCount(0);
    expect(state.confirms).toHaveLength(1);
  });

  test('a saved edit is followed by a confirm that carries the token of that save', async ({ page }) => {
    await openDoc(page, state, 'rdy1');
    await typeInto(page, 'invoice-inbox-review-line-0-quantity', '3');
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'saved');
    await acceptInvoiceConfirmation(page);
    await expect(drawer(page)).toHaveCount(0);
    expect(ops(state)).toEqual([{ op: 'setLine', index: 0, quantity: 3 }]);
    expect(state.confirms).toEqual([{ id: 'rdy1', body: { updated: 'T1' } }]);
    expect(state.log.indexOf('POST apply rdy1')).toBeLessThan(state.log.indexOf('POST confirm rdy1'));
  });

  test('clicking Confirm with a save in flight is not swallowed: one apply, then ONE confirm with the token of that save', async ({ page }) => {
    let release;
    await openDoc(page, state, 'rdy1');
    state.hold = new Promise((resolve) => { release = resolve; });
    await tid(page, 'invoice-inbox-review-line-0-quantity').fill('3');
    await tid(page, 'invoice-inbox-review-line-0-quantity').blur();
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
    await tid(page, 'invoice-inbox-review-confirm').click();
    await expect.poll(() => state.log.includes('POST apply rdy1')).toBe(true);
    expect(state.confirms).toEqual([]);
    state.hold = null;
    release();
    await tid(page, 'invoice-inbox-confirm-confirm').click();
    await expect(drawer(page)).toHaveCount(0);
    expect(ops(state)).toEqual([{ op: 'setLine', index: 0, quantity: 3 }]);
    expect(state.confirms).toEqual([{ id: 'rdy1', body: { updated: 'T1' } }]);
  });

  test('typing a quantity and clicking Confirm with NO blur: the click blurs, one slow apply, then one confirm with the new token', async ({ page }) => {
    state.applyDelayMs = 600;
    await openDoc(page, state, 'rdy1');
    await tid(page, 'invoice-inbox-review-line-0-quantity').fill('3');
    await acceptInvoiceConfirmation(page);
    await expect(drawer(page)).toHaveCount(0);
    expect(applied(state)).toHaveLength(1);
    expect(ops(state)).toEqual([{ op: 'setLine', index: 0, quantity: 3 }]);
    expect(state.confirms).toEqual([{ id: 'rdy1', body: { updated: 'T1' } }]);
    expect(state.log.indexOf('POST apply rdy1')).toBeLessThan(state.log.indexOf('POST confirm rdy1'));
  });

  test('a failed save sends no confirm and the save error stays on the panel', async ({ page }) => {
    state.refuse = (kind) => (kind === 'apply' ? refusal(422, 'invalid_value') : null);
    await openDoc(page, state, 'rdy1');
    await tid(page, 'invoice-inbox-review-line-0-quantity').fill('3');
    await tid(page, 'invoice-inbox-review-confirm').click();
    await expect(tid(page, 'invoice-inbox-confirm-dialog')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-save-error')).toBeVisible();
    expect(state.confirms).toEqual([]);
    await expect(tid(page, 'invoice-inbox-review-save-error')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-review-title')).toHaveText('rdy1.pdf');
  });

  // BUG-A: the single dialog opened from the panel totals the panel's live Total band, not the list row's saved total.
  const staleListTotal = (id, total) => { Object.assign(state.rows.find((r) => r.id === id), { grandTotalAmount: total, currency: 'EUR' }); };

  test('the single confirm dialog shows the panel live Total after a quantity edit, not the stale list total', async ({ page }) => {
    staleListTotal('rdy1', 100);
    await openDoc(page, state, 'rdy1');
    await typeInto(page, 'invoice-inbox-review-line-0-quantity', '3');
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'saved');
    await expect(tid(page, 'invoice-inbox-review-total')).toContainText('181,50');
    const panelTotal = (await tid(page, 'invoice-inbox-review-total').innerText()).trim();
    await tid(page, 'invoice-inbox-review-confirm').click();
    const amount = tid(page, 'invoice-inbox-confirm-single-total-value');
    await expect(amount).toBeVisible();
    await expect(amount).toContainText(panelTotal);
    await expect(amount).not.toContainText('100,00');
  });

  test('the single confirm dialog shows the discounted total after a 10 % global discount, equal to the panel total', async ({ page }) => {
    staleListTotal('rdy1', 100);
    await openDoc(page, state, 'rdy1');
    await typeInto(page, 'invoice-inbox-review-discount-input', '10');
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'saved');
    // base 100 - 10 % = 90; VAT 21 % = 18,90; total 108,90.
    await expect(tid(page, 'invoice-inbox-review-total')).toContainText('108,90');
    const panelTotal = (await tid(page, 'invoice-inbox-review-total').innerText()).trim();
    await tid(page, 'invoice-inbox-review-confirm').click();
    const amount = tid(page, 'invoice-inbox-confirm-single-total-value');
    await expect(amount).toBeVisible();
    await expect(amount).toContainText(panelTotal);
    await expect(amount).not.toContainText('100,00');
  });

  test('the batch dialog (rows selected, panel closed) shows the count and no amounts', async ({ page }) => {
    staleListTotal('rdy1', 100);
    staleListTotal('rev1', 40);
    await openInbox(page, state);
    await expect(tid(page, 'invoice-inbox-total-rev1')).toContainText('40,00');
    // The checkbox is visually hidden (sr-only): a DOM click avoids the viewport check that raced the list layout.
    await rowOf(page, 'rdy1').getByRole('checkbox').evaluate((el) => el.click());
    await rowOf(page, 'rev1').getByRole('checkbox').evaluate((el) => el.click());
    await expect(tid(page, 'invoice-inbox-selection-bar')).toBeVisible();
    await page.getByTestId('invoice-inbox-bulk-confirm').click();
    // The batch popup shows no amounts any more: only the count title and the plural body.
    await expect(tid(page, 'invoice-inbox-confirm-dialog-title')).toHaveText('¿Confirmar 2 facturas?');
    await expect(tid(page, 'invoice-inbox-confirm-totals')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-confirm-dialog')).not.toContainText('140,00');
  });

  test('the confirm dialog never carries a mismatch note, whatever the list row flag says', async ({ page }) => {
    state.rows.find((r) => r.id === 'rdy1').totalMismatch = 'Y';
    state.reviews = { rdy1: review('rdy1', 'READY', {}, { header: { totalAmount: 121, totalSource: 'printed' } }) };
    await openDoc(page, state, 'rdy1');
    await tid(page, 'invoice-inbox-review-confirm').click();
    await expect(tid(page, 'invoice-inbox-confirm-dialog')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-confirm-mismatch')).toHaveCount(0);
  });

  test('a real divergence shows the panel banner, not a popup note; an edit that makes the lines match clears the banner without reloading', async ({ page }) => {
    state.reviews = { rdy1: review('rdy1', 'READY', {}, { header: { totalAmount: 181.5, totalSource: 'printed' } }) };
    await openDoc(page, state, 'rdy1');
    await expect(tid(page, 'invoice-inbox-review-banner-mismatch')).toBeVisible();
    await tid(page, 'invoice-inbox-review-confirm').click();
    await expect(tid(page, 'invoice-inbox-confirm-dialog')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-confirm-mismatch')).toHaveCount(0);
    await tid(page, 'invoice-inbox-confirm-cancel').click();
    await expect(tid(page, 'invoice-inbox-confirm-dialog')).toHaveCount(0);
    // 3 x 50 + 21 % = 181,50: the lines now match the printed total.
    await typeInto(page, 'invoice-inbox-review-line-0-quantity', '3');
    await expect(tid(page, 'invoice-inbox-review-save-state')).toHaveAttribute('data-state', 'saved');
    await expect(tid(page, 'invoice-inbox-review-banner-mismatch')).toHaveCount(0);
    const reads = state.reviewReads.length;
    await tid(page, 'invoice-inbox-review-confirm').click();
    await expect(tid(page, 'invoice-inbox-confirm-dialog')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-confirm-mismatch')).toHaveCount(0);
    expect(state.reviewReads.length).toBe(reads);
  });

  for (const [name, info, text] of [
    ['closed accounting period', { code: 'refused', params: { message: 'The Period does not exist or it is not opened', messageKeys: ['PeriodNotAvailable'] } }, 'El período contable de la fecha del documento no está abierto.'],
    ['invalid tax id of the new supplier', { code: 'step_failed', params: { step: 'vendor', reason: 'The tax ID check digit does not match. Review the number.' } }, 'Nuevo proveedor: El dígito de control no coincide. Revisa el número.'],
  ]) {
    test(`a confirm refused with ${name} shows the localized reason in the panel banner, in Spanish`, async ({ page }) => {
      state.confirmFail = { rdy1: info };
      await openDoc(page, state, 'rdy1');
      await acceptInvoiceConfirmation(page);
      const banner = tid(page, 'invoice-inbox-review-banner-confirm-failed');
      await expect(banner).toContainText(text);
      await expect(banner).not.toContainText('The Period');
      await expect(banner).not.toContainText('check digit');
      await expect(tid(page, 'invoice-inbox-review-title')).toHaveText('rdy1.pdf');
    });
  }

  test('a failed confirm reads "Reintentar", shows the stored reason, and retrying confirms', async ({ page }) => {
    state.reviews = { rev1: review('rev1', 'ERROR', { errorCode: 'CONFIRM_FAILED', errorDetail: 'No hay un período contable abierto' }) };
    state.rows.find((r) => r.id === 'rev1').status = 'ERROR';
    state.rows.find((r) => r.id === 'rev1').errorCode = 'CONFIRM_FAILED';
    await openDoc(page, state, 'rev1');
    await expect(tid(page, 'invoice-inbox-review-confirm')).toHaveText('Reintentar');
    await expect(tid(page, 'invoice-inbox-review-banner-confirm-failed')).toContainText('No hay un período contable abierto');
    await acceptInvoiceConfirmation(page);
    await expect(toasts(page).filter({ hasText: 'Factura confirmada correctamente' })).toBeVisible();
    expect(state.confirms.map((c) => c.id)).toEqual(['rev1']);
  });

  test('the panel confirm toast is the single success message, with a success tone, even on a total mismatch', async ({ page }) => {
    state.mismatch = new Set(['rdy1']);
    await openDoc(page, state, 'rdy1');
    await acceptInvoiceConfirmation(page);
    const toast = toasts(page).filter({ hasText: 'Factura confirmada correctamente' });
    await expect(toast).toBeVisible();
    await expect(toast).toHaveAttribute('data-type', 'success');
    await expect(toasts(page).filter({ hasText: 'total distinto al impreso' })).toHaveCount(0);
  });

  test('stale_document on the confirm reloads the document with a notice and does not move on', async ({ page }) => {
    state.confirmRefuse = { rdy1: refusal(409, 'stale_document') };
    await openDoc(page, state, 'rdy1');
    await acceptInvoiceConfirmation(page);
    await expect(tid(page, 'invoice-inbox-review-notice')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-review-title')).toHaveText('rdy1.pdf');
  });

  // ETP-6843: the vendor (or a product) of the document was created by ANOTHER document meanwhile. The
  // server stores the corrected link and refuses with 409; the panel stays on the document, re-reads it
  // (the link is there), says so, and the next Confirm carries the new token and succeeds.
  const EXISTS_CASES = [
    {
      code: 'vendor_exists',
      text: 'El proveedor de este documento ya existe en el sistema',
      seed: () => review('rdy1', 'READY', {}, { header: { vendor: { state: 'new', candidates: [], extracted: { name: 'Nuevo SL', taxId: 'B1234' } } } }),
      stored: (doc) => {
        doc.document.header.vendor = { state: 'linked', matchedBy: 'taxId', details: { name: 'ACME SL', taxId: 'B1234', city: 'Madrid' }, candidates: [], extracted: {} };
      },
      shows: async (page) => {
        await expect(tid(page, 'invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'linked');
        await expect(tid(page, 'invoice-inbox-review-vendor-name')).toHaveText('ACME SL');
      },
    },
    {
      code: 'product_exists',
      text: 'Un producto nuevo de este documento coincide con varios productos que ya existen en el sistema',
      seed: () => review('rdy1', 'READY', {}, {
        lines: [{ index: 0, description: 'Widget', quantity: 2, unitPrice: 50, taxRate: 21, tax: { state: 'resolved', matchedBy: 'rate', id: 'T21', name: 'IVA 21%', rate: 21, docTaxAmount: 'D' }, product: { state: 'new', candidates: [], new: { name: 'Widget', categoryId: 'C1', uomId: 'U1' } } }],
      }),
      stored: (doc) => {
        doc.document.lines[0].product = { state: 'linked', matchedBy: 'exact', details: { name: 'Widget A', searchKey: 'W-1' } };
      },
      shows: async () => {},
    },
  ];
  for (const { code, text, seed, stored, shows } of EXISTS_CASES) {
    test(`${code} on the confirm: the panel stays on the document, re-reads it with the stored link and shows the notice; the next Confirm succeeds`, async ({ page }) => {
      state.reviews = { rdy1: seed() };
      // The refusal is the moment the server stored the link: the getter runs once, when the confirm is answered.
      state.confirmRefuse = {
        get rdy1() {
          stored(state.docs.rdy1);
          state.docs.rdy1.updated = 'T7';
          return refusal(409, code, { updated: 'T7', documentStatus: 'READY' });
        },
      };
      await openDoc(page, state, 'rdy1');
      await acceptInvoiceConfirmation(page);
      await expect(tid(page, 'invoice-inbox-review-notice')).toContainText(text);
      await expect(tid(page, 'invoice-inbox-review-title')).toHaveText('rdy1.pdf');
      await expect(drawer(page)).toBeVisible();
      await expect(page.getByTestId('invoice-inbox-review-refusal')).toHaveCount(0);
      expect(state.reviewReads).toEqual(['rdy1', 'rdy1']);
      await shows(page);
      expect(state.confirms).toEqual([{ id: 'rdy1', body: { updated: 'T0' } }]);
      state.confirmRefuse = {};
      await acceptInvoiceConfirmation(page);
      await expect(drawer(page)).toHaveCount(0);
      expect(state.confirms).toHaveLength(2);
      expect(state.confirms[1]).toEqual({ id: 'rdy1', body: { updated: 'T7' } });
    });
  }

  test('the exchange-rate and vendor-address blockers show their banner and keep Confirm disabled', async ({ page }) => {
    state.reviews = {
      rdy1: review('rdy1', 'READY', {}, { validation: { missing: ['exchangeRate'] } }),
      rev1: review('rev1', 'PENDING_REVIEW', {}, { validation: { missing: ['vendorAddress'] } }),
    };
    await openDoc(page, state, 'rdy1');
    await expect(tid(page, 'invoice-inbox-review-banner-blocker-exchangeRate-title')).toHaveText('Falta el tipo de cambio');
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
    await tid(page, 'invoice-inbox-review-next').click();
    await expect(tid(page, 'invoice-inbox-review-banner-blocker-vendorAddress-title')).toHaveText('El proveedor no tiene dirección');
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
  });

  test('a CONFIRMED document links to its purchase invoice', async ({ page }) => {
    state.reviews = { conf1: review('conf1', 'CONFIRMED', { editable: false, invoice: { id: 'I1', documentNo: '10000007' } }) };
    await openDoc(page, state, 'conf1');
    await expect(tid(page, 'invoice-inbox-review-invoice-link')).toHaveAttribute('href', /\/purchase-invoice\/I1$/);
  });

  for (const [code, status, text] of [
    ['duplicate_invoice', 409, 'Ya existe una factura de este proveedor con el mismo número.'],
    ['price_list_tax_included', 422, 'sin impuestos incluidos'],
    ['missing_exchange_rate', 422, 'No hay tipo de cambio'],
    ['vendor_address_missing', 422, 'no tiene una dirección utilizable'],
    ['QUOTA_EXCEEDED', 402, 'no tiene facturas disponibles'],
  ]) {
    test(`${code}: a full-width refusal banner at the top, no retry, the panel stays on the document`, async ({ page }) => {
      state.confirmRefuse = { rdy1: refusal(status, code) };
      await page.setViewportSize({ width: 1568, height: 900 });
      await openDoc(page, state, 'rdy1');
      await acceptInvoiceConfirmation(page);
      const banner = tid(page, 'invoice-inbox-review-refusal');
      await expect(banner).toContainText(text);
      await expect(banner).toContainText('No se pudo confirmar la factura');
      await expect(banner.getByRole('button', { name: /reintentar/i })).toHaveCount(0);
      await expect(tid(page, 'invoice-inbox-review-title')).toHaveText('rdy1.pdf');
      await expect(toasts(page)).toHaveCount(0);
      // Complete, wrapping text: nothing clipped.
      const clipped = await banner.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(clipped).toBeLessThanOrEqual(0);
      await tid(page, 'invoice-inbox-review-refusal-dismiss').click();
      await expect(banner).toHaveCount(0);
    });
  }

  for (const width of [360, 390, 420]) {
    test(`at ${width} px the header keeps the close button with a refusal showing, the lines fit and nothing scrolls sideways`, async ({ page }) => {
      state.confirmRefuse = { rdy1: refusal(409, 'duplicate_invoice') };
      await page.setViewportSize({ width, height: 800 });
      await openDoc(page, state, 'rdy1');
      await acceptInvoiceConfirmation(page);
      await expect(tid(page, 'invoice-inbox-review-refusal')).toBeVisible();
      const close = await tid(page, 'invoice-inbox-review-close').boundingBox();
      expect(close.x).toBeGreaterThanOrEqual(0);
      expect(close.x + close.width).toBeLessThanOrEqual(width);
      const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(pageOverflow).toBeLessThanOrEqual(0);
      const scrollOverflow = await tid(page, 'invoice-inbox-review-scroll').evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(scrollOverflow).toBeLessThanOrEqual(0);
      // The editable tax cell is the selector (`-tax-picker`); `-tax` is only the read-only input of a locked panel.
      for (const field of ['quantity', 'price', 'discount', 'tax-picker']) {
        const box = await tid(page, `invoice-inbox-review-line-0-${field}`).boundingBox();
        expect(box, field).not.toBeNull();
        expect(box.x, field).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, field).toBeLessThanOrEqual(width);
        expect(box.width, field).toBeGreaterThan(28);
      }
    });
  }

  test('the footer text stays clear of the floating chat bubble (76 px of right padding) and the footer has no buttons', async ({ page }) => {
    // rdy1 is READY: its footer reads "Revisada por ti"; the action buttons live in the header.
    await openDoc(page, state, 'rdy1');
    const footer = tid(page, 'invoice-inbox-review-footer');
    await expect(footer).toContainText('Revisada por ti');
    await expect(footer.getByRole('button')).toHaveCount(0);
    const padding = await footer.evaluate((el) => parseFloat(getComputedStyle(el).paddingRight));
    expect(padding).toBeGreaterThanOrEqual(76);
    // Both rectangles in ONE evaluation: the drawer slides in, so two separate reads could straddle a frame.
    const gap = await page.evaluate(() => {
      const text = document.querySelector('[data-testid="invoice-inbox-review-reviewed"]').getBoundingClientRect();
      const area = document.querySelector('[data-testid="invoice-inbox-review-footer"]').getBoundingClientRect();
      return area.right - text.right;
    });
    expect(gap).toBeGreaterThanOrEqual(76);
  });

  test('the header carries the actions in order (Confirmar, Marcar como revisada, Reprocesar, Descartar, X), with prev / next on the left', async ({ page }) => {
    // A PENDING_REVIEW document with nothing missing shows all five header controls (a READY one has no "Marcar como revisada").
    state.reviews = { rev1: review('rev1', 'PENDING_REVIEW') };
    await openDoc(page, state, 'rev1');
    const names = ['title', 'prev', 'next', 'confirm', 'mark-reviewed', 'reprocess', 'discard', 'close'];
    for (const name of names) await expect(tid(page, `invoice-inbox-review-${name}`), name).toBeVisible();
    // ONE evaluation: the drawer slides in, so separate reads could straddle a frame of the animation.
    const boxes = await page.evaluate((list) => Object.fromEntries(list.map((name) => {
      const rect = document.querySelector(`[data-testid="invoice-inbox-review-${name}"]`).getBoundingClientRect();
      return [name, { x: rect.x, width: rect.width }];
    })), names);
    expect(boxes.title.x).toBeLessThan(boxes.prev.x);
    expect(boxes.prev.x).toBeLessThan(boxes.next.x);
    expect(boxes.next.x + boxes.next.width).toBeLessThan(boxes.confirm.x);
    const order = ['confirm', 'mark-reviewed', 'reprocess', 'discard', 'close'];
    for (let i = 0; i < order.length - 1; i += 1) {
      expect(boxes[order[i]].x, order[i]).toBeLessThan(boxes[order[i + 1]].x);
    }
    await expect(tid(page, 'invoice-inbox-review-position')).toHaveCount(0);
  });
});

// ── Fast double activation of the footer / header controls (a real dblclick, two clicks a few ms apart) ──
test.describe('Invoice Inbox — review panel: double activation', () => {
  let state;
  test.beforeEach(() => { state = { rows: seedRows(), confirmRefuse: {}, mismatch: new Set(), reviews: { rev1: review('rev1', 'PENDING_REVIEW') } }; });
  const marks = () => (state.applied ?? []).filter((w) => w.kind === 'mark-reviewed');

  test('a double click on "Marcar como revisada" sends ONE mark-reviewed (server still answering)', async ({ page }) => {
    let release;
    await openDoc(page, state, 'rev1');
    state.hold = new Promise((resolve) => { release = resolve; });
    await tid(page, 'invoice-inbox-review-mark-reviewed').dblclick();
    await expect.poll(() => state.log.filter((l) => l === 'POST mark-reviewed rev1').length).toBe(1);
    await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toBeDisabled();
    state.hold = null;
    release();
    await expect(tid(page, 'invoice-inbox-review-reviewed')).toHaveText('Revisada por ti');
    expect(state.log.filter((l) => l === 'POST mark-reviewed rev1')).toHaveLength(1);
    expect(marks()).toHaveLength(1);
    expect(marks()[0].body).toEqual({ updated: 'T0' });
  });

  test('a double click on "Marcar como revisada" with a fast server sends ONE mark-reviewed', async ({ page }) => {
    await openDoc(page, state, 'rev1');
    await tid(page, 'invoice-inbox-review-mark-reviewed').dblclick();
    await expect(tid(page, 'invoice-inbox-review-reviewed')).toHaveText('Revisada por ti');
    expect(state.log.filter((l) => l === 'POST mark-reviewed rev1')).toHaveLength(1);
  });

  test('a double click on Confirmar sends ONE confirm (server still answering)', async ({ page }) => {
    let release;
    state.confirmHold = new Promise((resolve) => { release = resolve; });
    await openDoc(page, state, 'rev1');
    await tid(page, 'invoice-inbox-review-confirm').click();
    await tid(page, 'invoice-inbox-confirm-confirm').dblclick();
    await expect.poll(() => state.confirms.length).toBe(1);
    release();
    await expect(drawer(page)).toHaveCount(0);
    expect(state.confirms).toHaveLength(1);
  });

  test('while mark-reviewed runs a click on Confirmar sends nothing; once it answers Confirmar sends ONE', async ({ page }) => {
    let release;
    await openDoc(page, state, 'rev1');
    state.hold = new Promise((resolve) => { release = resolve; });
    await tid(page, 'invoice-inbox-review-mark-reviewed').click();
    await expect.poll(() => state.log.includes('POST mark-reviewed rev1')).toBe(true);
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
    await tid(page, 'invoice-inbox-review-confirm').click({ force: true });
    expect(state.confirms).toEqual([]);
    state.hold = null;
    release();
    await expect(tid(page, 'invoice-inbox-review-reviewed')).toHaveText('Revisada por ti');
    expect(state.confirms).toEqual([]);
    await acceptInvoiceConfirmation(page);
    await expect(drawer(page)).toHaveCount(0);
    expect(state.confirms).toEqual([{ id: 'rev1', body: { updated: 'T1' } }]);
  });

  test('while Confirmar runs a click on "Marcar como revisada" sends nothing', async ({ page }) => {
    let release;
    state.confirmHold = new Promise((resolve) => { release = resolve; });
    await openDoc(page, state, 'rev1');
    await acceptInvoiceConfirmation(page);
    await expect.poll(() => state.confirms.length).toBe(1);
    await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toBeDisabled();
    await tid(page, 'invoice-inbox-review-mark-reviewed').click({ force: true });
    release();
    await expect(drawer(page)).toHaveCount(0);
    expect(marks()).toHaveLength(0);
    expect(state.confirms).toHaveLength(1);
  });

  test('after a stale_document refusal a second click on Confirmar sends again with the re-read token', async ({ page }) => {
    state.confirmRefuse = { rev1: refusal(409, 'stale_document') };
    await openDoc(page, state, 'rev1');
    await acceptInvoiceConfirmation(page);
    await expect(tid(page, 'invoice-inbox-review-notice')).toBeVisible();
    state.confirmRefuse = {};
    await acceptInvoiceConfirmation(page);
    await expect(drawer(page)).toHaveCount(0);
    expect(state.confirms).toHaveLength(2);
    expect(state.confirms[1].body).toEqual({ updated: 'T0' });
  });

  // Two activations inside the same task (nothing re-rendered between them): the walk moves ONE document.
  // A real dblclick is NOT pinned: its second click lands on the already re-rendered button of the next
  // document, which is a genuine second "Next" (the panel shows k1 for a few ms), and its timing is not stable.
  for (const [control, start, expected, reads] of [
    ['next', 'k0', 'k1.pdf', ['k0', 'k1']],
    ['prev', 'k3', 'k2.pdf', ['k3', 'k2']],
  ]) {
    test(`two ${control} activations before the panel re-renders move ONE document`, async ({ page }) => {
      state.rows = Array.from({ length: 6 }, (_, i) => row(`k${i}`, 'READY'));
      await openInbox(page, state);
      await rowOf(page, start).getByTestId(`invoice-inbox-document-${start}`).click();
      await expect(tid(page, 'invoice-inbox-review-form')).toBeVisible();
      await tid(page, `invoice-inbox-review-${control}`).evaluate((el) => { el.click(); el.click(); });
      await expect(tid(page, 'invoice-inbox-review-title')).toHaveText(expected);
      await expect(tid(page, 'invoice-inbox-review-form')).toBeVisible();
      expect(state.reviewReads).toEqual(reads);
    });
  }

  test('a double click on the footer Discard opens ONE confirmation and sends ONE discard', async ({ page }) => {
    await openDoc(page, state, 'rev1');
    await tid(page, 'invoice-inbox-review-discard').dblclick();
    await expect(page.getByTestId('invoice-inbox-discard-dialog')).toHaveCount(1);
    expect(state.writes).toEqual([]);
    await page.getByTestId('invoice-inbox-discard-confirm').click();
    await expect(drawer(page)).toHaveCount(0);
    expect(state.writes).toEqual(['POST discard rev1']);
  });
});
