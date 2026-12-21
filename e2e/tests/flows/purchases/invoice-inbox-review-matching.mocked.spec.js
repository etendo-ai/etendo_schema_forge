// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewVendor.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewVendorAddress.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewTaxIdKey.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxTaxIdKey.js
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
/** The new-vendor writes of the country / region patch, and those of the "Clave NIF País Residencia" (its own op, never mixed). */
const locationOps = (state) => vendorOps(state).filter((o) => o.fields && ('countryName' in o.fields || 'region' in o.fields));
const keyOps = (state) => vendorOps(state).filter((o) => o.fields && 'taxIdKey' in o.fields);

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

// Countries the browser cannot name from the label ("Estados Unidos de América", "Holanda"): the selector ids are the real
// numeric core ids and the review stores them behind the `id:` marker.
const US_ID = '100';
const NL_ID = '105';
const idMarker = (id) => `id:${id}`;

const CATALOG = {
  vendors: [],
  countries: [{ id: 'ES', name: 'España' }, { id: 'FR', name: 'Francia' }, { id: 'DE', name: 'Alemania' }, { id: 'PT', name: 'Portugal' },
    { id: US_ID, name: 'Estados Unidos de América', labels: { en_US: 'United States of America', es_AR: 'EE. UU. de América' } },
    { id: NL_ID, name: 'Holanda', labels: { en_US: 'Holland' } },
  ],
  // Selector ids are the ISO codes here; the labels are the es_ES translations only (as the real selector answers).
  regions: {
    ES: [{ id: 'R-MAD', name: 'Madrid' }, { id: 'R-BCN', name: 'Barcelona' }],
    FR: [{ id: 'R-IDF', name: 'Île-de-France' }],
    DE: [{ id: 'R-BY', name: 'Baviera' }],
    PT: [],
    [US_ID]: [{ id: 'R-NY', name: 'Nueva York' }],
    [NL_ID]: [{ id: 'R-NH', name: 'Holanda Septentrional' }],
  },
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
      // The server drops the region when the stored country text changes.
      if (op.fields && 'countryName' in op.fields && !('region' in op.fields) && op.fields.countryName !== extracted.countryName) {
        delete next.region;
        delete next.regionName;
      }
      // A server that re-seeds the "Clave NIF País Residencia" from the country id (`state.reseedKey`: country id -> key).
      if (state.reseedKey && op.fields && 'countryName' in op.fields && !('taxIdKey' in op.fields)) {
        const reseeded = state.reseedKey[String(next.countryName).replace(/^id:/, '')];
        if (reseeded) next.taxIdKey = reseeded;
      }
      if (op.fields && 'region' in op.fields) {
        const country = state.catalog.countries.find((c) => c.id === String(next.countryName ?? '').replace(/^id:/, '') || c.name === (next.countryName || 'España'));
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
  if (state.confirmRefuse?.[id]) return state.confirmRefuse[id];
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
    const items = list.map((item) => ({ id: item.id, name: item.name, label: item.labels?.[state.locale] ?? item.name }));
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
      if (state.applyDelayMs) await new Promise((r) => setTimeout(r, state.applyDelayMs));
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
    await expect(tid(page, 'invoice-inbox-review-vendor-matched-by')).toHaveText('Elegido por Copilot · 75 %');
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
    await expect(tid(page, 'invoice-inbox-review-vendor-matched-by')).toHaveText('Elegido por Copilot · 86 %');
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
    await expect(tid(page, 'invoice-inbox-review-vendor-new-address2')).toHaveCount(0);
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
  test('shows "Primera línea" and "Segunda línea" with no building fields, and never sends them', async ({ page }) => {
    const state = newVendorState();
    await openDoc(page, state, false);
    await expect(tid(page, 'invoice-inbox-review-vendor-new-address-field')).toContainText('Primera línea');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-address-field')).not.toContainText('Dirección');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-address2-field')).toContainText('Segunda línea');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-address2-field')).not.toContainText('*');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-address2')).toHaveAttribute('maxlength', '60');
    // Segunda línea sits in a row with Código postal, and the Ciudad / País / Región row comes after it.
    const row = tid(page, 'invoice-inbox-review-vendor-new-address2-row');
    await expect(row.getByTestId('invoice-inbox-review-vendor-new-postalcode')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-review-vendor-new-locality-row').getByTestId('invoice-inbox-review-vendor-new-city')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-review-vendor-new-address-field')).not.toContainText('*');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-building-row')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-vendor-new-buildingnumber')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-vendor-new-buildingname')).toHaveCount(0);
    await typeInto(page, 'invoice-inbox-review-vendor-new-address', 'Calle Mayor 12');
    await typeInto(page, 'invoice-inbox-review-vendor-new-address2', 'Planta 3');
    await typeInto(page, 'invoice-inbox-review-vendor-new-city', 'Madrid');
    await expect.poll(() => vendorOps(state).length).toBe(3);
    expect(vendorOps(state)).toEqual([
      { op: 'newVendor', fields: { address: 'Calle Mayor 12' } },
      { op: 'newVendor', fields: { address2: 'Planta 3' } },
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
      // The vendor holds the label "España" (not an ISO code): ONE op carries the ISO code with the region.
      await expect.poll(() => vendorOps(state).length).toBe(1);
      expect(vendorOps(state)).toEqual([{ op: 'newVendor', fields: { countryName: 'ES', region: 'R-BCN' } }]);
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
      expect(vendorOps(state)).toEqual([{ op: 'newVendor', fields: { countryName: 'ES', region: '' } }]);
    });

    test('changing the country clears the region first, then saves the country, and the list follows the new country', async ({ page }) => {
      const state = newVendorState({ region: 'R-MAD', regionName: 'Madrid' });
      await openDoc(page, state, flag);
      await expect(regionChip(page)).toHaveText('Madrid');
      await pickCountry(page, 'FR');
      await expect.poll(() => locationOps(state).length).toBe(1);
      expect(locationOps(state)).toEqual([{ op: 'newVendor', fields: { countryName: 'FR', region: '' } }]);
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
      expect(vendorOps(state)).toEqual([{ op: 'newVendor', fields: { countryName: 'ES' } }]);
    });
  });
}

// ── Product lines: suggested vs ambiguous ─────────────────────────────────────────────────────────

test.describe('Invoice Inbox review — product match quality', () => {
  const productState = () => seed(undefined, {
    lines: [lineOf(0, suggestedProduct(), 'Tornillo sugerido'), lineOf(1, ambiguousProduct(), 'Tornillo dudoso')],
    missing: ['line[1].product'],
  });

  test('a suggested product (72 %) is collapsed with its "Elegido por Copilot · 72 %" chip; an ambiguous one (63 %) starts expanded with nothing selected', async ({ page }) => {
    const state = productState();
    await openDoc(page, state);
    const suggested = tid(page, 'invoice-inbox-review-line-0-product');
    await expect(suggested).toHaveAttribute('aria-expanded', 'false');
    await expect(tid(page, 'invoice-inbox-review-line-0-product-suggested')).toHaveText('Elegido por Copilot · 72 %');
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
    await expect(tid(page, 'invoice-inbox-review-pending')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
    expect(ops(state)).toEqual([{ op: 'selectProduct', index: 1, id: 'pa1' }]);
    await tid(page, 'invoice-inbox-review-confirm').click();
    await tid(page, 'invoice-inbox-confirm-confirm').click();
    await expect.poll(() => state.confirms.length).toBe(1);
    expect(state.confirms[0]).toEqual({ id: 'rev1', body: { updated: 'T1' } });
  });
});

// ── ETP-6361: address validation, country as ISO code, refusals, empty regions ────────────────────

const addressError = (page, key) => tid(page, `invoice-inbox-review-vendor-new-${key}-error`);
const clickConfirm = async (page) => {
  await tid(page, 'invoice-inbox-review-confirm').click();
  await tid(page, 'invoice-inbox-confirm-confirm').click();
};

test.describe('Invoice Inbox review — new vendor address rules, flag ON', () => {
  test('clearing Calle or Ciudad paints the field red with its message and disables Confirm, with no server call', async ({ page }) => {
    const state = newVendorState({ address: 'Calle Mayor', city: 'Madrid' });
    await openDoc(page, state, true);
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
    await typeInto(page, 'invoice-inbox-review-vendor-new-address', '');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-address')).toHaveAttribute('aria-invalid', 'true');
    await expect(addressError(page, 'address')).toHaveText('Indica la calle');
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
    await expect(tid(page, 'invoice-inbox-review-banner-blocker-vendorAddress-title')).toHaveText('La dirección del proveedor nuevo está incompleta');
    await expect(tid(page, 'invoice-inbox-review-banner-blocker-vendorAddress-body')).toHaveText('Completa la dirección para poder crear la factura.');
    await typeInto(page, 'invoice-inbox-review-vendor-new-address', 'Calle Mayor');
    await expect(addressError(page, 'address')).toHaveCount(0);
    await typeInto(page, 'invoice-inbox-review-vendor-new-city', '');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-city')).toHaveAttribute('aria-invalid', 'true');
    await expect(addressError(page, 'city')).toHaveText('Indica la ciudad');
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
    expect(state.confirms).toEqual([]);
    await typeInto(page, 'invoice-inbox-review-vendor-new-city', 'Madrid');
    await expect(addressError(page, 'city')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
    expect(state.confirms).toEqual([]);
  });

  test('only Número filled: the street is required', async ({ page }) => {
    const state = newVendorState({ countryName: '', buildingNumber: '12' });
    await openDoc(page, state, true);
    await expect(addressError(page, 'address')).toHaveText('Indica la calle');
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
  });
});

test.describe('Invoice Inbox review — new vendor address rules, flag OFF', () => {
  test('postal code and city alone do not block the confirm and show no required message', async ({ page }) => {
    const state = newVendorState({ postalCode: '28001', city: 'Madrid' });
    await openDoc(page, state, false);
    await expect(tid(page, 'invoice-inbox-review-form')).toBeVisible();
    await expect(addressError(page, 'address')).toHaveCount(0);
    await expect(addressError(page, 'city')).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
  });
});

test.describe('Invoice Inbox review — new vendor country as ISO code', () => {
  for (const printed of ['Spain', 'France', 'Deutschland']) {
    test(`a printed country "${printed}" resolves to a selector country and enables Región (es_ES labels only)`, async ({ page }) => {
      const state = newVendorState({ countryName: printed });
      await openDoc(page, state, true);
      await expect(tid(page, 'invoice-inbox-review-vendor-new-region')).toHaveCount(0);
      await expect(regionCombo(page)).toBeVisible();
    });
  }

  test('picking a country saves its ISO code, not the label', async ({ page }) => {
    const state = newVendorState();
    await openDoc(page, state, true);
    await pickCountry(page, 'DE');
    await expect.poll(() => locationOps(state).length).toBe(1);
    expect(locationOps(state)).toEqual([{ op: 'newVendor', fields: { countryName: 'DE' } }]);
  });

  test('a vendor stored with the label "España" reopens with Región enabled and its region chip', async ({ page }) => {
    const state = newVendorState({ countryName: 'España', region: 'R-MAD', regionName: 'Madrid' });
    await openDoc(page, state, true);
    await expect(regionChip(page)).toHaveText('Madrid');
    await expect(tid(page, 'invoice-inbox-review-vendor-new-country-field')).toContainText('España');
    expect(applied(state)).toHaveLength(0);
  });

  test('re-picking the same country when the stored text is not an ISO code writes the ISO code and re-sends the region in one op', async ({ page }) => {
    const state = newVendorState({ countryName: 'Spain', region: 'R-MAD', regionName: 'Madrid' });
    await openDoc(page, state, true);
    await pickCountry(page, 'ES');
    await expect.poll(() => vendorOps(state).length).toBe(1);
    expect(vendorOps(state)).toEqual([{ op: 'newVendor', fields: { countryName: 'ES', region: 'R-MAD' } }]);
    await expect(regionChip(page)).toHaveText('Madrid');
  });

  test('re-picking the same country when it is already stored as its ISO code sends nothing', async ({ page }) => {
    const state = newVendorState({ countryName: 'ES' });
    await openDoc(page, state, true);
    await pickCountry(page, 'ES');
    await expect(regionCombo(page)).toBeVisible();
    expect(applied(state)).toHaveLength(0);
  });

  test('picking a region of a country stored as a printed name writes the ISO code in the same op', async ({ page }) => {
    const state = newVendorState({ countryName: 'Deutschland' });
    await openDoc(page, state, true);
    await regionCombo(page).click();
    await tid(page, 'inline-add-option-inbox-vendor-region-R-BY').click();
    await expect.poll(() => vendorOps(state).length).toBe(1);
    expect(vendorOps(state)).toEqual([{ op: 'newVendor', fields: { countryName: 'DE', region: 'R-BY' } }]);
  });
});

test.describe('Invoice Inbox review — new vendor, "Clave NIF País Residencia"', () => {
  const KEY = 'invoice-inbox-review-vendor-new-taxidkey';
  const keyTrigger = (page) => tid(page, KEY);
  const keyHint = (page) => tid(page, 'invoice-inbox-review-vendor-new-taxidkey-hint');
  async function pickKey(page, code) {
    await keyTrigger(page).click();
    await tid(page, `${KEY}-option-${code}`).click();
  }

  for (const flag of [true, false]) {
    test(`is a select under the tax id, prefilled from the server's seed (structured address ${flag ? 'ON' : 'OFF'})`, async ({ page }) => {
      const state = newVendorState({ taxId: '30-71564823-3', taxIdKey: '4' });
      await openDoc(page, state, flag);
      await expect(keyTrigger(page)).toBeVisible();
      await expect(keyTrigger(page)).toHaveAttribute('data-value', '4');
      await expect(keyTrigger(page)).toContainText('Documento oficial de identificación expedido por el país');
      await expect(tid(page, 'invoice-inbox-review-vendor-new-taxidkey-field')).toContainText('Clave NIF País Residencia');
      expect(applied(state)).toHaveLength(0);
    });
  }

  test('a document the server seeded no key for shows the NIF key', async ({ page }) => {
    const state = newVendorState();
    await openDoc(page, state, true);
    await expect(keyTrigger(page)).toHaveAttribute('data-value', '1');
    await expect(keyTrigger(page)).toContainText('NIF');
  });

  test('is not shown for a vendor that is linked', async ({ page }) => {
    const state = seed(undefined);
    await openDoc(page, state);
    await expect(tid(page, 'invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'linked');
    await expect(keyTrigger(page)).toHaveCount(0);
  });

  test('lists the seven keys, and picking one sends it as a newVendor field and shows it', async ({ page }) => {
    const state = newVendorState();
    await openDoc(page, state, true);
    await keyTrigger(page).click();
    for (const code of ['1', '2', '3', '4', '5', '6', '7']) await expect(tid(page, `${KEY}-option-${code}`)).toBeVisible();
    await tid(page, `${KEY}-option-3`).click();
    await expect.poll(() => keyOps(state).length).toBe(1);
    expect(keyOps(state)).toEqual([{ op: 'newVendor', fields: { taxIdKey: '3' } }]);
    await expect(keyTrigger(page)).toHaveAttribute('data-value', '3');
    await expect(keyTrigger(page)).toContainText('Pasaporte');
  });

  test('a country pick sends the country alone; the select follows the key the server re-seeds (EU 2, then Spain 1)', async ({ page }) => {
    const state = newVendorState();
    state.reseedKey = { FR: '2', ES: '1' };
    await openDoc(page, state, true);
    await pickCountry(page, 'FR');
    await expect.poll(() => locationOps(state).length).toBe(1);
    await expect(keyTrigger(page)).toHaveAttribute('data-value', '2');
    await pickCountry(page, 'ES');
    await expect.poll(() => locationOps(state).length).toBe(2);
    await expect(keyTrigger(page)).toHaveAttribute('data-value', '1');
    expect(keyOps(state)).toEqual([]);
  });

  test('a key the person picked is never replaced by a later country pick', async ({ page }) => {
    const state = newVendorState();
    await openDoc(page, state, true);
    await pickKey(page, '3');
    await expect.poll(() => keyOps(state).length).toBe(1);
    await pickCountry(page, 'FR');
    await expect.poll(() => locationOps(state).length).toBe(1);
    await expect(keyTrigger(page)).toHaveAttribute('data-value', '3');
    expect(keyOps(state)).toEqual([{ op: 'newVendor', fields: { taxIdKey: '3' } }]);
  });

  test('a country the browser cannot name (Holanda) sends no key op; the select shows the key the server answered', async ({ page }) => {
    const state = newVendorState();
    state.reseedKey = { [NL_ID]: '2' };
    await openDoc(page, state, true);
    await expect(keyTrigger(page)).toHaveAttribute('data-value', '1');
    await pickCountry(page, NL_ID);
    await expect.poll(() => locationOps(state).length).toBe(1);
    await expect(keyTrigger(page)).toHaveAttribute('data-value', '2');
    expect(locationOps(state)).toEqual([{ op: 'newVendor', fields: { countryName: idMarker(NL_ID) } }]);
    expect(keyOps(state)).toEqual([]);
  });

  test('with the key NIF and a tax id that is no Spanish one it warns; changing the key takes the warning away', async ({ page }) => {
    const state = newVendorState({ taxId: 'FR64443061841', taxIdKey: '1', address: 'Rue de Rivoli 1', city: 'Paris', postalCode: '75001', countryName: 'FR' });
    await openDoc(page, state, true);
    await expect(keyHint(page)).toContainText('La clave es NIF, pero el identificador fiscal no parece un NIF, CIF o NIE español');
    await pickKey(page, '2');
    await expect(keyHint(page)).toHaveCount(0);
    // The warning never blocks: the document stays confirmable (no key-related pending piece).
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
  });

  test('a Spanish vendor with a key that is not NIF warns, never blocks, and the warning goes with the key', async ({ page }) => {
    const state = newVendorState({ taxId: 'B12345674', taxIdKey: '4', address: 'Calle Mayor 1', city: 'Madrid', postalCode: '28001', countryName: 'ES' });
    await openDoc(page, state, true);
    await expect(keyHint(page)).toContainText('La clave no es NIF, pero el identificador fiscal parece español. Revisa la clave.');
    await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
    await pickKey(page, '1');
    await expect(keyHint(page)).toHaveCount(0);
  });

  test('the Spanish-id hint is not shown for a vendor of another country', async ({ page }) => {
    const state = newVendorState({ taxId: 'B12345674', taxIdKey: '2', countryName: 'FR' });
    await openDoc(page, state, true);
    await expect(keyTrigger(page)).toHaveAttribute('data-value', '2');
    await expect(keyHint(page)).toHaveCount(0);
  });
});

test.describe('Invoice Inbox review — country then region during an open save', () => {
  test('a quick region pick right after a country pick ends as ONE op {countryName, region}, with no refusal', async ({ page }) => {
    const state = newVendorState();
    await openDoc(page, state, true);
    state.applyDelayMs = 800;
    await pickCountry(page, 'DE');
    await regionCombo(page).click();
    await tid(page, 'inline-add-option-inbox-vendor-region-R-BY').click();
    await expect(regionChip(page)).toHaveText('Baviera');
    await expect.poll(() => locationOps(state).at(-1)?.fields?.region).toBe('R-BY');
    expect(locationOps(state).at(-1)).toEqual({ op: 'newVendor', fields: { countryName: 'DE', region: 'R-BY' } });
    expect((state.applied ?? []).every((w) => w.status === 200)).toBe(true);
    await expect(regionChip(page)).toHaveText('Baviera');
  });
});

test.describe('Invoice Inbox review — vendor address confirm refusals', () => {
  test('vendor_address_incomplete names the fields (the "any" form is defensive tolerance, the backend only sends "all"): "Calle, Ciudad", or "al menos uno de" when any is enough', async ({ page }) => {
    const state = newVendorState({ address: 'Calle Mayor', city: 'Madrid' });
    state.confirmRefuse = { rev1: refusal(422, 'vendor_address_incomplete', { fields: ['address', 'city'], require: 'all' }) };
    await openDoc(page, state, false);
    await clickConfirm(page);
    const banner = tid(page, 'invoice-inbox-review-refusal');
    await expect(banner).toContainText('La dirección del proveedor nuevo está incompleta: Calle, Ciudad.');
    await tid(page, 'invoice-inbox-review-refusal-dismiss').click();
    state.confirmRefuse.rev1 = refusal(422, 'vendor_address_incomplete', { fields: ['address', 'city'], require: 'any' });
    await clickConfirm(page);
    await expect(banner).toContainText('La dirección del proveedor nuevo está incompleta (al menos uno de: Calle, Ciudad).');
  });

  test('vendor_address_missing on a linked vendor shows its own distinct text', async ({ page }) => {
    const state = seed(undefined);
    state.confirmRefuse = { rev1: refusal(422, 'vendor_address_missing') };
    await openDoc(page, state);
    await clickConfirm(page);
    const banner = tid(page, 'invoice-inbox-review-refusal');
    await expect(banner).toContainText('El proveedor no tiene una dirección utilizable.');
    await expect(banner).not.toContainText('nuevo');
    await expect(banner).not.toContainText('incompleta');
  });
});

test.describe('Invoice Inbox review — empty region list and Escape', () => {
  test('a country without regions shows "Este país no tiene regiones", and Escape closes only the list', async ({ page }) => {
    const state = newVendorState({ countryName: 'Portugal' });
    await openDoc(page, state, true);
    await regionCombo(page).click();
    const empty = tid(page, 'inline-add-options-inbox-vendor-region-no-results');
    await expect(empty).toHaveText('Este país no tiene regiones');
    await page.keyboard.press('Escape');
    await expect(empty).toHaveCount(0);
    await expect(tid(page, 'invoice-inbox-review-form')).toBeVisible();
  });
});

test.describe('Invoice Inbox review — "+ Crear proveedor"', () => {
  test('a linked vendor without candidates offers it under Cambiar, and it turns into the new-vendor form', async ({ page }) => {
    const state = seed(undefined);
    await openDoc(page, state);
    await expect(tid(page, 'invoice-inbox-review-vendor-change-create')).toHaveCount(0);
    await tid(page, 'invoice-inbox-review-vendor-change').click();
    const create = tid(page, 'invoice-inbox-review-vendor-change-create');
    await expect(create).toHaveText('+ Crear proveedor');
    await create.click();
    await expect(tid(page, 'invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'new');
    expect(vendorOps(state)).toEqual([{ op: 'newVendor' }]);
  });

  test('a vendor with candidates does not show it (the "Ninguno" option already creates)', async ({ page }) => {
    const state = seed(similarityVendor([cand('s0', 75), cand('s1', 72)]));
    await openDoc(page, state);
    await expect(tid(page, 'invoice-inbox-review-vendor-change-panel')).toBeVisible();
    await expect(tid(page, 'invoice-inbox-review-vendor-change-create')).toHaveCount(0);
  });
});

// ── ETP-6361: a country the browser cannot name is stored by its id ───────────────────────────────

const countryUrls = (state) => (state.selectorUrls ?? []).filter((u) => u.includes('/C_Country_ID'));

/** Sets the UI language before the app boots (it persists in localStorage) and tells the fake selector which labels to answer. */
async function setUiLocale(page, state, locale) {
  state.locale = locale;
  await page.addInitScript((value) => localStorage.setItem('schema-forge-locale', value), locale);
}

test.describe('Invoice Inbox review — country stored by its id', () => {
  test('picking "Estados Unidos de América" saves "id:100" and clears the region in ONE op; a region pick then sends {countryName: id, region}', async ({ page }) => {
    const state = newVendorState({ countryName: 'ES', region: 'R-MAD', regionName: 'Madrid' });
    await openDoc(page, state, true);
    await pickCountry(page, US_ID);
    await expect.poll(() => locationOps(state).length).toBe(1);
    expect(locationOps(state)).toEqual([{ op: 'newVendor', fields: { countryName: idMarker(US_ID), region: '' } }]);
    await expect(regionChip(page)).toHaveCount(0);
    await regionCombo(page).click();
    await tid(page, 'inline-add-option-inbox-vendor-region-R-NY').click();
    await expect.poll(() => locationOps(state).length).toBe(2);
    expect(locationOps(state)[1]).toEqual({ op: 'newVendor', fields: { countryName: idMarker(US_ID), region: 'R-NY' } });
    await expect(regionChip(page)).toHaveText('Nueva York');
  });

  test('re-picking the id-stored country saves nothing', async ({ page }) => {
    const state = newVendorState({ countryName: idMarker(US_ID) });
    await openDoc(page, state, true);
    await expect(regionCombo(page)).toBeVisible();
    await pickCountry(page, US_ID);
    await expect(regionCombo(page)).toBeVisible();
    expect(applied(state)).toHaveLength(0);
  });

  for (const [locale, label] of [['es_ES', 'Estados Unidos de América'], ['es_AR', 'EE. UU. de América'], ['en_US', 'United States of America']]) {
    test(`reopening an id-stored country in ${locale} shows "${label}", enables Región and keeps the saved region`, async ({ page }) => {
      const state = newVendorState({ countryName: idMarker(US_ID), region: 'R-NY', regionName: 'Nueva York' });
      await login(page);
      await stubStructuredAddress(page, true);
      await setUiLocale(page, state, locale);
      await installInboxMock(page, state);
      await page.goto(`/${SPEC}`);
      await expect(tid(page, 'invoice-inbox-page')).toBeVisible();
      await tid(page, 'invoice-inbox-document-rev1').click();
      await expect(tid(page, 'invoice-inbox-review-form')).toBeVisible();
      await expect(tid(page, 'invoice-inbox-review-vendor-new-country-field')).toContainText(label);
      await expect(tid(page, 'invoice-inbox-review-vendor-new-country-field')).not.toContainText(idMarker(US_ID));
      await expect(regionChip(page)).toHaveText('Nueva York');
      // Región is enabled (the disabled "Selecciona un país primero" input is gone) and keeps its region.
      await expect(tid(page, 'invoice-inbox-review-vendor-new-region')).toHaveCount(0);
      // One request for the whole list (limit 1000, nothing typed) instead of a search by the label.
      const urls = countryUrls(state).map((u) => new URL(u).searchParams);
      expect(urls.some((q) => q.get('limit') === '1000' && (q.get('q') ?? '') === '')).toBe(true);
      expect(applied(state)).toHaveLength(0);
    });
  }

  test('an old document that stored the label "Holanda" still enables Región; picking it again saves the id', async ({ page }) => {
    const state = newVendorState({ countryName: 'Holanda' });
    await openDoc(page, state, true);
    await expect(tid(page, 'invoice-inbox-review-vendor-new-country-field')).toContainText('Holanda');
    await expect(regionCombo(page)).toBeVisible();
    expect(applied(state)).toHaveLength(0);
    await pickCountry(page, NL_ID);
    await expect.poll(() => locationOps(state).length).toBe(1);
    expect(locationOps(state)).toEqual([{ op: 'newVendor', fields: { countryName: idMarker(NL_ID) } }]);
    expect(keyOps(state)).toEqual([]);
  });
});

test.describe('Invoice Inbox review — header at 390 px', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('Confirmar, Marcar como revisada, Descartar and the close X stay inside the viewport and the page does not scroll sideways', async ({ page }) => {
    const state = seed(undefined);
    await openDoc(page, state);
    // The drawer slides in over 260 ms: poll each right edge until the animation has settled.
    for (const name of ['confirm', 'mark-reviewed', 'discard', 'close', 'prev', 'next']) {
      const edge = async () => {
        const box = await tid(page, `invoice-inbox-review-${name}`).boundingBox();
        return box ? box.x + box.width : Infinity;
      };
      await expect.poll(edge, { message: name }).toBeLessThanOrEqual(390);
      const box = await tid(page, `invoice-inbox-review-${name}`).boundingBox();
      expect(box.x, name).toBeGreaterThanOrEqual(0);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
