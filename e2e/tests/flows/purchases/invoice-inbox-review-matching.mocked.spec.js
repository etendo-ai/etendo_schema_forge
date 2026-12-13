// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewVendor.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewVendorAddress.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/useCountryIdByName.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewPickers.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewLines.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxReviewModel.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewDrawer.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewFooter.jsx
// @covers tools/app-shell/src/components/contract-ui/InlineSearchCombo.jsx
// New file justification: invoice-inbox-review-panel.mocked.spec.js (1,500+ lines) owns the panel shell, the
// generic edit flows and the confirm; this spec is the matching surface of the panel (how a vendor or a product
// is proposed, expanded or collapsed, and the new-vendor address), which needs its own `structuredAddressForSepa`
// capability stub and a fake `apply` that echoes the region, so it is a sibling instead of a longer one.
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';

/**
 * Invoice Inbox — review panel, vendor and product matching (mocked). The server decides the match and the SPA
 * decides how it is shown: a vendor chosen by name similarity (70-80 % expanded, above 80 % collapsed, the user may
 * pick another candidate), an ambiguous tax id (unchanged, no numbers), a product suggested (>= 70 %, collapsed) or
 * ambiguous (< 70 %, expanded, nothing preselected, Confirm blocked until a pick) and the new-vendor address with
 * the `structuredAddressForSepa` flag ON and OFF plus the Region picker. Routes are installed AFTER login().
 */

const SPEC = 'invoice-inbox';

const tid = (page, id) => page.getByTestId(id);
const applied = (state) => (state.applied ?? []).filter((w) => w.kind === 'apply');
const ops = (state) => applied(state).flatMap((w) => w.body.operations);
const vendorOps = (state) => ops(state).filter((o) => o.op === 'selectVendor' || o.op === 'newVendor');

const row = (id, status) => ({ id, status, fileName: `${id}.pdf`, source: 'UPLOAD', created: '2026-08-10T09:30:00Z' });

const LINE_PRODUCT = { state: 'linked', matchedBy: 'exact', id: 'P0', details: { name: 'Widget A', searchKey: 'W-1' } };
const lineOf = (index, product = LINE_PRODUCT, description = `Item ${index}`) => ({
  index, description, quantity: 1, unitPrice: 10, taxRate: 21,
  tax: { state: 'resolved', matchedBy: 'rate', id: 'T21', name: 'IVA 21%', rate: 21, docTaxAmount: 'D' },
  product,
});

function review(id, { vendor, lines = [lineOf(0)], missing = [], status = 'PENDING_REVIEW' } = {}) {
  return {
    id, status, errorCode: null, reviewed: false, adjusted: false, editable: true, updated: 'T0',
    fileName: `${id}.pdf`, sender: 'ana@proveedor.com', source: 'EMAIL', created: '2026-08-10T09:30:00Z',
    invoice: null, currency: { id: 'EUR1', isoCode: 'EUR', symbol: '€', scale: 2 },
    document: {
      header: {
        vendor: vendor ?? { state: 'linked', matchedBy: 'taxId', details: { name: 'ACME SL', taxId: 'B1234', city: 'Madrid' }, candidates: [], extracted: {} },
        documentNo: `N-${id}`, invoiceDate: '2026-08-01', totalAmount: 121, totalSource: 'lines',
        duplicate: { state: 'none', invoices: [], inbox: [] },
      },
      lines,
      validation: { missing },
    },
  };
}

// ── Fixtures of the matching contract ─────────────────────────────────────────────────────────────

/** A vendor linked by name similarity: `candidates[0]` is the chosen one, up to 3. */
const cand = (id, similarity, extra = {}) => ({ id, name: `Proveedor ${id}`, taxId: `T-${id}`, city: 'Madrid', similarity, probable: false, ...extra });
function similarityVendor(candidates) {
  const [best] = candidates;
  return {
    state: 'linked', matchedBy: 'similarity', id: best.id, name: best.name, similarity: best.similarity,
    candidates: candidates.map((c, i) => ({ ...c, probable: i === 0 })), extracted: { name: 'Provedor Documento' },
  };
}

const pcand = (id, similarity, extra = {}) => ({ id, name: `Tornillo ${id}`, searchKey: `T-${id}`, category: 'Cat', uom: 'Ud', similarity, ...extra });
const suggestedProduct = () => ({
  state: 'linked', matchedBy: 'suggested', id: 'ps0', details: { name: 'Tornillo ps0', searchKey: 'T-ps0' },
  candidates: [pcand('ps0', 72), pcand('ps1', 66)],
});
const ambiguousProduct = () => ({ state: 'ambiguous', id: null, similarity: 63, candidates: [pcand('pa0', 63), pcand('pa1', 55), pcand('pa2', 52)] });

// ── The fake server: `apply`, `confirm`, selectors ────────────────────────────────────────────────

const CATALOG = {
  vendors: [],
  countries: [{ id: 'ES', name: 'España' }, { id: 'FR', name: 'Francia' }],
  regions: { ES: [{ id: 'R-MAD', name: 'Madrid' }, { id: 'R-BCN', name: 'Barcelona' }], FR: [{ id: 'R-IDF', name: 'Île-de-France' }] },
};

function missingOf(doc) {
  const missing = [];
  const vendor = doc.header.vendor ?? {};
  if (!(vendor.state === 'linked' || (vendor.state === 'new' && String(vendor.extracted?.name ?? '').trim()))) missing.push('vendor');
  doc.lines.forEach((l) => {
    const product = l.product ?? {};
    const fresh = product.new ?? {};
    const ok = product.state === 'linked' || (product.state === 'new' && fresh.categoryId && fresh.uomId);
    if (!ok) missing.push(`line[${l.index}].product`);
  });
  return missing;
}

/** The ops this spec drives; the region is echoed back with its name, as the server does. */
function applyOp(doc, op, state) {
  const { header } = doc;
  const lineAt = (index) => doc.lines.find((l) => l.index === index);
  const named = (list, id) => (list ?? []).find((item) => item.id === id);
  switch (op.op) {
    case 'selectVendor': {
      const found = named(header.vendor.candidates, op.id) ?? named(state.catalog.vendors, op.id);
      header.vendor = {
        state: 'linked', matchedBy: 'manual', id: op.id, candidates: header.vendor.candidates ?? [], extracted: header.vendor.extracted ?? {},
        details: { name: found.name, taxId: found.taxId, city: found.city },
      };
      break;
    }
    case 'newVendor': {
      const { candidates = [], extracted = {} } = header.vendor;
      const next = { ...extracted, ...(op.fields ?? {}) };
      if (op.fields && 'region' in op.fields) {
        const country = state.catalog.countries.find((c) => c.name === (next.countryName || 'España'));
        const region = named(state.catalog.regions[country?.id], op.fields.region);
        if (region) next.regionName = region.name;
        else { delete next.region; delete next.regionName; }
      }
      header.vendor = { state: 'new', candidates, extracted: next };
      break;
    }
    case 'selectProduct': {
      const l = lineAt(op.index);
      const found = named(l.product.candidates, op.id);
      l.product = { state: 'linked', matchedBy: 'manual', id: op.id, candidates: l.product.candidates ?? [], details: { name: found.name, searchKey: found.searchKey } };
      break;
    }
    default:
      throw new Error(`fake server: unknown op ${op.op}`);
  }
}

const refusal = (status, code, extra = {}) => ({ status, body: { error: { code, status, ...extra } } });

function handleWrite(state, id, kind, body) {
  const doc = state.docs[id];
  if (!doc) return refusal(404, 'not_found');
  if (body.updated !== doc.updated) return refusal(409, 'stale_document');
  if (kind !== 'apply') return refusal(500, 'unexpected_write');
  const working = structuredClone(doc);
  for (const op of body.operations) applyOp(working.document, op, state);
  working.document.validation = { missing: missingOf(working.document) };
  working.adjusted = true;
  working.updated = `T${++state.tokens}`;
  state.docs[id] = working;
  return { status: 200, body: working };
}

/** The confirm of the fake server: a document with a pending piece is refused with the validator's 422 (the button is disabled, so a spec only sees it if the panel lets a click through). */
function handleConfirm(state, id, body) {
  const doc = state.docs[id];
  state.confirms.push({ id, body });
  if (!doc) return refusal(404, 'not_found');
  if (body?.updated != null && body.updated !== doc.updated) return refusal(409, 'stale_document');
  const missing = missingOf(doc.document);
  if (missing.length) return refusal(422, 'not_valid', { missing, documentStatus: 'ERROR', updated: doc.updated });
  const invoice = { id: `inv-${id}`, documentNo: 'FC1000143', identifier: 'FC1000143' };
  state.docs[id] = { ...structuredClone(doc), status: 'CONFIRMED', editable: false, invoice, updated: `T${++state.tokens}` };
  const target = state.rows.find((r) => r.id === id);
  if (target) Object.assign(target, { status: 'CONFIRMED', invoice: invoice.id, 'invoice$documentNo': invoice.documentNo });
  return {
    status: 200,
    body: { id, status: 'CONFIRMED', invoice, adjusted: Boolean(doc.adjusted), createdVendor: false, createdProducts: 0, totalMismatch: false, alreadyConfirmed: false },
  };
}

/** The country and region selectors read their options from `state.catalog`, so a spec can change them mid-flow. */
async function installSelectors(page, state) {
  await page.route('**/selectors/**', async (route) => {
    const url = new URL(route.request().url());
    (state.selectorUrls ??= []).push(url.href);
    const column = url.pathname.split('/selectors/')[1];
    let list = [];
    if (column === 'C_Country_ID') list = state.catalog.countries;
    else if (column === 'C_Region_ID') list = state.catalog.regions[url.searchParams.get('C_Country_ID')] ?? [];
    else if (column === 'C_BPartner_ID') list = state.catalog.vendors;
    const items = list.map((item) => ({ ...item, label: item.name }));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items, hasMore: false }) });
  });
}

async function installInboxMock(page, state) {
  state.confirms = [];
  state.docs = {};
  state.tokens = 0;
  state.catalog = structuredClone(CATALOG);
  const live = (id) => (state.docs[id] ??= structuredClone(state.reviews[id]));
  await installSelectors(page, state);
  await page.route(`**/sws/neo/${SPEC}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const reviewRead = url.pathname.match(/\/header\/([^/]+)\/action\/review$/);
    if (req.method() === 'GET' && reviewRead) {
      await json(200, live(decodeURIComponent(reviewRead[1])));
      return;
    }
    const write = url.pathname.match(/\/header\/([^/]+)\/action\/(apply|mark-reviewed)$/);
    if (req.method() === 'POST' && write) {
      const id = decodeURIComponent(write[1]);
      live(id);
      const result = handleWrite(state, id, write[2], req.postDataJSON());
      state.applied = [...(state.applied ?? []), { id, kind: write[2], body: req.postDataJSON(), status: result.status }];
      await json(result.status, result.body);
      return;
    }
    const confirm = url.pathname.match(/\/header\/([^/]+)\/action\/confirm$/);
    if (req.method() === 'POST' && confirm) {
      const id = decodeURIComponent(confirm[1]);
      live(id);
      const result = handleConfirm(state, id, req.postDataJSON());
      await json(result.status, result.body);
      return;
    }
    if (req.method() !== 'GET') {
      await json(500, { error: { code: 'unexpected' } });
      return;
    }
    if (url.pathname.endsWith('/header')) {
      await json(200, { response: { data: state.rows, totalRows: state.rows.length } });
      return;
    }
    await route.fallback();
  });
  await page.route('**/sws/neo/attachments/**', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }));
}

/**
 * The window-access answer with `structuredAddressForSepa` set to `on` (every other capability stays granted, as
 * `login()` leaves them). Installed after `login()` and followed by a navigation, so its `window.fetch` wrapper
 * answers first (the same order `installNonAdminCapabilities` relies on).
 */
async function stubStructuredAddress(page, on) {
  await page.addInitScript((flag) => {
    const adminFetch = window.fetch.bind(window);
    const OPT_IN_OFF = new Set(['unifiedSupportCopilot', 'copilotNativeSupport']);
    const windowAccess = new Proxy({}, { get: () => 'full' });
    const capabilities = new Proxy({}, {
      get: (_target, key) => (key === 'structuredAddressForSepa' ? flag : !OPT_IN_OFF.has(key)),
    });
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input?.url;
      if (url && url.includes('/sws/neo/windowaccessmap')) {
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ windowAccess, capabilities }) });
      }
      return adminFetch(input, init);
    };
  }, on);
}

/** Opens the document `rev1` in the review panel. `flag` (true / false) stubs `structuredAddressForSepa`; undefined leaves login's. */
async function openDoc(page, state, flag) {
  await login(page);
  if (flag !== undefined) await stubStructuredAddress(page, flag);
  await installInboxMock(page, state);
  await page.goto(`/${SPEC}`);
  await expect(tid(page, 'invoice-inbox-page')).toBeVisible();
  await page.locator('tr').filter({ has: tid(page, 'invoice-inbox-document-rev1') }).getByTestId('invoice-inbox-document-rev1').click();
  await expect(tid(page, 'invoice-inbox-review-form')).toBeVisible();
}

const seed = (vendor, extra = {}) => ({ rows: [row('rev1', 'PENDING_REVIEW')], reviews: { rev1: review('rev1', { vendor, ...extra }) } });

/** Types into an autosaving field and leaves it: the blur commits. */
async function typeInto(page, testId, text) {
  const input = tid(page, testId);
  await input.fill(text);
  await input.blur();
}

const checkedCandidates = (page) => tid(page, 'invoice-inbox-review-vendor-change-panel').locator('[role="radio"][aria-checked="true"]');

// ── Vendor linked by name similarity ──────────────────────────────────────────────────────────────

test.describe('Invoice Inbox review — vendor chosen by name similarity', () => {
  test('75 %: the list starts expanded with the chosen candidate checked and every percentage', async ({ page }) => {
    const state = seed(similarityVendor([cand('s0', 75), cand('s1', 72), cand('s2', 70)]));
    await openDoc(page, state);
    await expect(tid(page, 'invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'linked');
    await expect(tid(page, 'invoice-inbox-review-vendor-name')).toHaveText('Proveedor s0');
    await expect(tid(page, 'invoice-inbox-review-vendor-matched-by')).toHaveText('Elegido por OCR · 75 %');
    await expect(tid(page, 'invoice-inbox-review-vendor-change-panel')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-review-vendor-candidate-s0')).toHaveAttribute('aria-checked', 'true');
    await expect(checkedCandidates(page)).toHaveCount(1);
    await expect(tid(page, 'invoice-inbox-review-vendor-candidate-s1-similarity')).toHaveText('72 %');
    await expect(tid(page, 'invoice-inbox-review-vendor-candidate-s2-similarity')).toHaveText('70 %');
    await expect(tid(page, 'invoice-inbox-review-vendor-none-option')).toContainText('Ninguno - crear nuevo proveedor o elegir existente');
    await expect(tid(page, 'invoice-inbox-review-vendor-others')).toHaveCount(0);
    expect(applied(state)).toHaveLength(0);
  });

  test('85.71 %: collapsed with "2 otros proveedores probables"; "Cambiar" expands it with the chosen one checked', async ({ page }) => {
    const state = seed(similarityVendor([cand('s0', 85.71), cand('s1', 74), cand('s2', 71)]));
    await openDoc(page, state);
    await expect(tid(page, 'invoice-inbox-review-vendor-matched-by')).toHaveText('Elegido por OCR · 86 %');
    await expect(tid(page, 'invoice-inbox-review-vendor-change-panel')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-vendor-others')).toHaveText('2 otros proveedores probables');
    await tid(page, 'invoice-inbox-review-vendor-change').click();
    await expect(tid(page, 'invoice-inbox-review-vendor-change-panel')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-review-vendor-candidate-s0')).toHaveAttribute('aria-checked', 'true');
    await expect(tid(page, 'invoice-inbox-review-vendor-candidate-s1-similarity')).toHaveText('74 %');
    await expect(tid(page, 'invoice-inbox-review-vendor-others')).toHaveCount(0);
    await tid(page, 'invoice-inbox-review-vendor-change').click();
    await expect(tid(page, 'invoice-inbox-review-vendor-change-panel')).toHaveCount(0);
    expect(applied(state)).toHaveLength(0);
  });

  test('picking another candidate of an expanded list links it as "Elegido por ti" and keeps the list', async ({ page }) => {
    const state = seed(similarityVendor([cand('s0', 75), cand('s1', 72), cand('s2', 70)]));
    await openDoc(page, state);
    await tid(page, 'invoice-inbox-review-vendor-candidate-s1').click();
    await expect(tid(page, 'invoice-inbox-review-vendor-name')).toHaveText('Proveedor s1');
    await expect(tid(page, 'invoice-inbox-review-vendor-matched-by')).toHaveText('Elegido por ti');
    await expect(tid(page, 'invoice-inbox-review-vendor-candidate-s1')).toHaveAttribute('aria-checked', 'true');
    await expect(tid(page, 'invoice-inbox-review-vendor-candidate-s0-similarity')).toHaveText('75 %');
    expect(vendorOps(state)).toEqual([{ op: 'selectVendor', id: 's1' }]);
  });

  test('picking another candidate after expanding a collapsed (85 %) list sends selectVendor and tags it "Elegido por ti"', async ({ page }) => {
    const state = seed(similarityVendor([cand('s0', 85.71), cand('s1', 74), cand('s2', 71)]));
    await openDoc(page, state);
    await tid(page, 'invoice-inbox-review-vendor-change').click();
    await tid(page, 'invoice-inbox-review-vendor-candidate-s2').click();
    await expect(tid(page, 'invoice-inbox-review-vendor-name')).toHaveText('Proveedor s2');
    await expect(tid(page, 'invoice-inbox-review-vendor-matched-by')).toHaveText('Elegido por ti');
    await expect(tid(page, 'invoice-inbox-review-vendor-change-panel')).toBeVisible();
    expect(vendorOps(state)).toEqual([{ op: 'selectVendor', id: 's2' }]);
  });

  test('"Ninguno - crear nuevo proveedor o elegir existente" turns the chosen vendor into the new-vendor form', async ({ page }) => {
    const state = seed(similarityVendor([cand('s0', 75), cand('s1', 72)]));
    await openDoc(page, state);
    await tid(page, 'invoice-inbox-review-vendor-none-option').click();
    await expect(tid(page, 'invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'new');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-name')).toHaveValue('Provedor Documento');
    expect(vendorOps(state)).toEqual([{ op: 'newVendor' }]);
  });

  test('a vendor ambiguous by tax id keeps its list: no percentages, nothing preselected, same "Ninguno" text', async ({ page }) => {
    const state = seed({
      state: 'ambiguous', extracted: { name: 'ACM SL', taxId: 'B1' },
      candidates: [{ id: 'c1', name: 'ACME SL', taxId: 'B1', city: 'Madrid' }, { id: 'c2', name: 'ACME SA', taxId: 'B1', city: 'Sevilla' }],
    }, { missing: ['vendor'] });
    await openDoc(page, state);
    await expect(tid(page, 'invoice-inbox-review-vendor-ambiguous-title')).toContainText('2 proveedores');
    await expect(tid(page, 'invoice-inbox-review-vendor-ambiguous').locator('[data-testid$="-similarity"]')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-vendor-ambiguous').locator('[role="radio"][aria-checked="true"]')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-vendor-others')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-vendor-none-option')).toContainText('Ninguno - crear nuevo proveedor o elegir existente');
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
    await tid(page, 'invoice-inbox-review-vendor-candidate-c2').click();
    await expect(tid(page, 'invoice-inbox-review-vendor-name')).toHaveText('ACME SA');
    await expect(tid(page, 'invoice-inbox-review-vendor-matched-by')).toHaveText('Elegido por ti');
    expect(vendorOps(state)).toEqual([{ op: 'selectVendor', id: 'c2' }]);
  });
});

// ── New vendor: address layout by `structuredAddressForSepa`, and the Region picker ───────────────

const newVendorState = (extracted = {}) => seed(
  { state: 'new', candidates: [], extracted: { name: 'Nuevo SL', taxId: 'X1', countryName: 'España', ...extracted } },
);
const regionWrapper = (page) => tid(page, 'invoice-inbox-review-vendor-new-region-field-field');
const regionCombo = (page) => regionWrapper(page).getByTestId('inline-add-field-inbox-vendor-region');
const regionChip = (page) => regionWrapper(page).getByTestId('inline-add-field-inbox-vendor-region-chip');

async function pickCountry(page, id) {
  await tid(page, 'invoice-inbox-review-vendor-new-country-field').getByTestId('inline-add-field-inbox-vendor-country-chip').click();
  await tid(page, `inline-add-option-inbox-vendor-country-${id}`).click();
}

test.describe('Invoice Inbox review — new vendor, structured address flag ON', () => {
  test('first line is "Calle" (required) with Número and Nombre del edificio under it, saved as their own keys', async ({ page }) => {
    const state = newVendorState();
    await openDoc(page, state, true);
    await expect(tid(page, 'invoice-inbox-review-vendor-new-address-field')).toContainText('Calle');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-address-field')).toContainText('*');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-city-field')).toContainText('*');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-building-row')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-review-vendor-new-buildingnumber')).toHaveAttribute('placeholder', 's/n');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-address')).toHaveAttribute('maxlength', '60');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-buildingnumber')).toHaveAttribute('maxlength', '16');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-buildingname')).toHaveAttribute('maxlength', '35');
    await typeInto(page, 'invoice-inbox-review-vendor-new-address', 'Calle Mayor');
    await typeInto(page, 'invoice-inbox-review-vendor-new-buildingnumber', '12');
    await typeInto(page, 'invoice-inbox-review-vendor-new-buildingname', 'Torre Norte');
    await expect.poll(() => vendorOps(state).length).toBe(3);
    expect(vendorOps(state)).toEqual([
      { op: 'newVendor', fields: { address: 'Calle Mayor' } },
      { op: 'newVendor', fields: { buildingNumber: '12' } },
      { op: 'newVendor', fields: { buildingName: 'Torre Norte' } },
    ]);
  });
});

test.describe('Invoice Inbox review — new vendor, structured address flag OFF', () => {
  test('keeps the flat "Dirección" with no building fields, and never sends them', async ({ page }) => {
    const state = newVendorState();
    await openDoc(page, state, false);
    await expect(tid(page, 'invoice-inbox-review-vendor-new-address-field')).toContainText('Dirección');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-address-field')).not.toContainText('*');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-building-row')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-vendor-new-buildingnumber')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-vendor-new-buildingname')).toHaveCount(0);
    await typeInto(page, 'invoice-inbox-review-vendor-new-address', 'Calle Mayor 12');
    await typeInto(page, 'invoice-inbox-review-vendor-new-city', 'Madrid');
    await expect.poll(() => vendorOps(state).length).toBe(2);
    expect(vendorOps(state)).toEqual([
      { op: 'newVendor', fields: { address: 'Calle Mayor 12' } },
      { op: 'newVendor', fields: { city: 'Madrid' } },
    ]);
    const keys = vendorOps(state).flatMap((o) => Object.keys(o.fields ?? {}));
    expect(keys).not.toContain('buildingNumber');
    expect(keys).not.toContain('buildingName');
  });
});

for (const [label, flag] of [['flag ON', true], ['flag OFF', false]]) {
  test.describe(`Invoice Inbox review — new vendor, Región picker (${label})`, () => {
    test('is always shown; once the country is known it lists that country regions; picking saves the region id', async ({ page }) => {
      const state = newVendorState();
      await openDoc(page, state, flag);
      await expect(regionWrapper(page)).toContainText('Región');
      await regionCombo(page).click();
      await expect(tid(page, 'inline-add-option-inbox-vendor-region-R-MAD')).toBeVisible();
      await expect(tid(page, 'inline-add-option-inbox-vendor-region-R-BCN')).toBeVisible();
      await tid(page, 'inline-add-option-inbox-vendor-region-R-BCN').click();
      await expect(regionChip(page)).toHaveText('Barcelona');
      await expect.poll(() => vendorOps(state).length).toBe(1);
      expect(vendorOps(state)).toEqual([{ op: 'newVendor', fields: { region: 'R-BCN' } }]);
      const regionUrl = state.selectorUrls.filter((u) => u.includes('/C_Region_ID')).at(-1);
      expect(new URL(regionUrl).searchParams.get('C_Country_ID')).toBe('ES');
    });

    test('clearing the region sends region: "" and empties the field', async ({ page }) => {
      const state = newVendorState({ region: 'R-MAD', regionName: 'Madrid' });
      await openDoc(page, state, flag);
      await expect(regionChip(page)).toHaveText('Madrid');
      await regionWrapper(page).getByLabel('Limpiar').click();
      await expect(regionChip(page)).toHaveCount(0);
      await expect.poll(() => vendorOps(state).length).toBe(1);
      expect(vendorOps(state)).toEqual([{ op: 'newVendor', fields: { region: '' } }]);
    });

    test('changing the country clears the region first, then saves the country, and the list follows the new country', async ({ page }) => {
      const state = newVendorState({ region: 'R-MAD', regionName: 'Madrid' });
      await openDoc(page, state, flag);
      await expect(regionChip(page)).toHaveText('Madrid');
      await pickCountry(page, 'FR');
      await expect.poll(() => vendorOps(state).length).toBe(2);
      expect(vendorOps(state)).toEqual([
        { op: 'newVendor', fields: { region: '' } },
        { op: 'newVendor', fields: { countryName: 'Francia' } },
      ]);
      await expect(regionChip(page)).toHaveCount(0);
      await regionCombo(page).click();
      await expect(tid(page, 'inline-add-option-inbox-vendor-region-R-IDF')).toBeVisible();
      await expect(tid(page, 'inline-add-option-inbox-vendor-region-R-MAD')).toHaveCount(0);
    });

    test('stays disabled ("Selecciona un país primero") until a country id is known: an unknown country, then a picked one', async ({ page }) => {
      const state = newVendorState({ countryName: 'Atlantis' });
      // Nothing matches "Atlantis" while the catalogue is empty: the lookup cannot resolve an id.
      await login(page);
      await stubStructuredAddress(page, flag);
      await installInboxMock(page, state);
      state.catalog.countries = [];
      await page.goto(`/${SPEC}`);
      await expect(tid(page, 'invoice-inbox-page')).toBeVisible();
      await tid(page, 'invoice-inbox-document-rev1').click();
      await expect(tid(page, 'invoice-inbox-review-form')).toBeVisible();
      const disabled = tid(page, 'invoice-inbox-review-vendor-new-region');
      await expect(disabled).toBeDisabled();
      await expect(disabled).toHaveAttribute('placeholder', 'Selecciona un país primero');
      expect(state.selectorUrls.filter((u) => u.includes('/C_Region_ID'))).toHaveLength(0);
      state.catalog.countries = CATALOG.countries;
      await pickCountry(page, 'ES');
      await expect(regionCombo(page)).toBeVisible();
      await regionCombo(page).click();
      await expect(tid(page, 'inline-add-option-inbox-vendor-region-R-MAD')).toBeVisible();
      expect(vendorOps(state)).toEqual([{ op: 'newVendor', fields: { countryName: 'España' } }]);
    });
  });
}

// ── Product lines: suggested vs ambiguous ─────────────────────────────────────────────────────────

test.describe('Invoice Inbox review — product match quality', () => {
  const productState = () => seed(undefined, {
    lines: [lineOf(0, suggestedProduct(), 'Tornillo sugerido'), lineOf(1, ambiguousProduct(), 'Tornillo dudoso')],
    missing: ['line[1].product'],
  });

  test('a suggested product (72 %) is collapsed with its "Elegido por OCR · 72 %" chip; an ambiguous one (63 %) starts expanded with nothing selected', async ({ page }) => {
    const state = productState();
    await openDoc(page, state);
    const suggested = tid(page, 'invoice-inbox-review-line-0-product');
    await expect(suggested).toHaveAttribute('aria-expanded', 'false');
    await expect(tid(page, 'invoice-inbox-review-line-0-product-suggested')).toHaveText('Elegido por OCR · 72 %');
    const ambiguous = tid(page, 'invoice-inbox-review-line-1-product');
    await expect(ambiguous).toHaveAttribute('aria-expanded', 'true');
    await expect(ambiguous).toHaveAttribute('data-state', 'pick');
    await expect(tid(page, 'invoice-inbox-review-line-1').locator('[role="radio"][aria-checked="true"]')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-line-1-candidate-pa0-similarity')).toHaveText('63 %');
    await expect(tid(page, 'invoice-inbox-review-line-1-candidate-pa1-similarity')).toHaveText('55 %');
    await expect(tid(page, 'invoice-inbox-review-line-1-none-option')).toContainText('Ninguno · crear producto nuevo');
    expect(applied(state)).toHaveLength(0);
  });

  test('Confirm is blocked while the ambiguous line has no pick, and goes through once it is picked', async ({ page }) => {
    const state = productState();
    await openDoc(page, state);
    await expect(tid(page, 'invoice-inbox-review-pending')).toHaveText('1 obligatorio pendiente');
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
    await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toBeDisabled();
    expect(state.confirms).toEqual([]);
    await tid(page, 'invoice-inbox-review-line-1-candidate-pa1').click();
    await expect(tid(page, 'invoice-inbox-review-line-1-product')).toHaveAttribute('data-state', 'ok');
    await expect(tid(page, 'invoice-inbox-review-line-1-product')).toContainText('Elegido por ti');
    await expect(tid(page, 'invoice-inbox-review-pending')).toHaveText('');
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
    expect(ops(state)).toEqual([{ op: 'selectProduct', index: 1, id: 'pa1' }]);
    await tid(page, 'invoice-inbox-review-confirm').click();
    await tid(page, 'invoice-inbox-confirm-confirm').click();
    await expect.poll(() => state.confirms.length).toBe(1);
    expect(state.confirms[0]).toEqual({ id: 'rev1', body: { updated: 'T1' } });
  });
});
