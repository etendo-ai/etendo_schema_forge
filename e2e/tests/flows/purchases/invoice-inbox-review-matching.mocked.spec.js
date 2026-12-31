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
 * Invoice Inbox — review panel, the vendor journey (mocked), in one flow test: a vendor chosen by name
 * similarity, picking another candidate, "Ninguno" into a new vendor whose address is required with
 * the `structuredAddressForSepa` flag ON, an ambiguous vendor resolved from its list and one found
 * through the search inside the modal drawer. The server decides the match and the SPA how it is
 * shown. The rules of each piece (percentages, collapsed lists, address fields, countries, regions,
 * refusals) are tested in Vitest under tools/app-shell/src/windows/custom/invoice-inbox/__tests__:
 * add a case there, or a step to this flow, never a new test() for one component.
 * Routes are installed AFTER login().
 */

const SPEC = 'invoice-inbox';

const tid = (page, id) => page.getByTestId(id);
const applied = (state) => (state.applied ?? []).filter((w) => w.kind === 'apply');
const vendorOps = (state, id) => (state.applied ?? []).filter((w) => w.kind === 'apply' && w.id === id)
  .flatMap((w) => w.body.operations).filter((o) => o.op === 'selectVendor' || o.op === 'newVendor');
/** The new-vendor writes of the country / region patch, and those of the "Clave NIF País Residencia" (its own op, never mixed). */
const locationOps = (state, id) => vendorOps(state, id).filter((o) => o.fields && ('countryName' in o.fields || 'region' in o.fields));
const keyOps = (state, id) => vendorOps(state, id).filter((o) => o.fields && 'taxIdKey' in o.fields);

/** A street longer than the 60 characters the address column takes (ETP-6843, CP-30b). */
const LONG_STREET = `Avenida de la Constitucion Espanola ${'1'.repeat(32)}`;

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


// ── The fake server: `apply`, `confirm`, selectors ────────────────────────────────────────────────

// Countries the browser cannot name from the label ("Estados Unidos de América", "Holanda"): the selector ids are the real
// numeric core ids and the review stores them behind the `id:` marker.
const US_ID = '100';
const NL_ID = '105';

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

/** Types into an autosaving field and leaves it: the blur commits. */
async function typeInto(page, testId, text) {
  const input = tid(page, testId);
  await input.fill(text);
  await input.blur();
}

const regionField = (page) => tid(page, 'invoice-inbox-review-vendor-new-region-field-field');
const regionCombo = (page) => regionField(page).getByTestId('inline-add-field-inbox-vendor-region');
const KEY = 'invoice-inbox-review-vendor-new-taxidkey';

async function pickCountry(page, id) {
  await tid(page, 'invoice-inbox-review-vendor-new-country-field').getByTestId('inline-add-field-inbox-vendor-country-chip').click();
  await tid(page, `inline-add-option-inbox-vendor-country-${id}`).click();
}

const checkedCandidates = (page) => tid(page, 'invoice-inbox-review-vendor-change-panel').locator('[role="radio"][aria-checked="true"]');
const ambiguousVendor = () => ({
  state: 'ambiguous', extracted: { name: 'ACM SL', taxId: 'B1' },
  candidates: [{ id: 'c1', name: 'ACME SL', taxId: 'B1', city: 'Madrid' }, { id: 'c2', name: 'ACME SA', taxId: 'B1', city: 'Sevilla' }],
});

test.describe('Invoice Inbox review — vendor journey', () => {
  test('similarity list, another candidate, "Ninguno" into a new vendor with its required address, an ambiguous vendor and the search', async ({ page }) => {
    const state = {
      rows: [row('rev1', 'PENDING_REVIEW'), row('rev2', 'PENDING_REVIEW'), row('rev3', 'PENDING_REVIEW')],
      reviews: {
        rev1: review('rev1', { vendor: similarityVendor([cand('s0', 75), cand('s1', 72), cand('s2', 70)]) }),
        rev2: review('rev2', { vendor: ambiguousVendor(), missing: ['vendor'] }),
        rev3: review('rev3', { vendor: ambiguousVendor(), missing: ['vendor'] }),
      },
    };
    // The OCR scanned a 68-character street (the column takes 60): the new vendor form must flag it before the click.
    state.reviews.rev1.document.header.vendor.extracted = { name: 'Provedor Documento', address: LONG_STREET, city: 'Madrid' };
    await login(page);
    await stubStructuredAddress(page, true);
    await installInboxMock(page, state);
    state.catalog.vendors = [{ id: 'V9', name: 'Proveedor Nuevo SA', taxId: 'A9', city: 'Leon' }];
    await page.goto(`/${SPEC}`);
    await expect(tid(page, 'invoice-inbox-page')).toBeVisible();
    await tid(page, 'invoice-inbox-document-rev1').click();
    await expect(tid(page, 'invoice-inbox-review-form')).toBeVisible();

    await test.step('75 %: the list starts expanded with the chosen candidate checked and every percentage', async () => {
      await expect(tid(page, 'invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'linked');
      await expect(tid(page, 'invoice-inbox-review-vendor-name')).toHaveText('Proveedor s0');
      await expect(tid(page, 'invoice-inbox-review-vendor-matched-by')).toHaveText('Elegido por Copilot · 75 %');
      await expect(tid(page, 'invoice-inbox-review-vendor-candidate-s0')).toHaveAttribute('aria-checked', 'true');
      await expect(checkedCandidates(page)).toHaveCount(1);
      await expect(tid(page, 'invoice-inbox-review-vendor-candidate-s1-similarity')).toHaveText('72 %');
      await expect(tid(page, 'invoice-inbox-review-vendor-none-option')).toContainText('Ninguno - crear nuevo proveedor o elegir existente');
      expect(applied(state)).toHaveLength(0);
    });

    await test.step('picking another candidate links it as "Elegido por ti" and keeps the list', async () => {
      await tid(page, 'invoice-inbox-review-vendor-candidate-s1').click();
      await expect(tid(page, 'invoice-inbox-review-vendor-name')).toHaveText('Proveedor s1');
      await expect(tid(page, 'invoice-inbox-review-vendor-matched-by')).toHaveText('Elegido por ti');
      await expect(tid(page, 'invoice-inbox-review-vendor-candidate-s1')).toHaveAttribute('aria-checked', 'true');
      await expect(tid(page, 'invoice-inbox-review-vendor-candidate-s0-similarity')).toHaveText('75 %');
      expect(vendorOps(state, 'rev1')).toEqual([{ op: 'selectVendor', id: 's1' }]);
    });

    await test.step('"Ninguno" turns the vendor into the new-vendor form with the extracted name', async () => {
      await tid(page, 'invoice-inbox-review-vendor-none-option').click();
      await expect(tid(page, 'invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'new');
      await expect(tid(page, 'invoice-inbox-review-vendor-new-name')).toHaveValue('Provedor Documento');
      await expect.poll(() => vendorOps(state, 'rev1').length).toBe(2);
      expect(vendorOps(state, 'rev1')[1]).toEqual({ op: 'newVendor' });
    });

    await test.step('an address text longer than its column: the street shows "Máximo 60 caracteres (68)", Confirm is blocked and the counter counts it until it is shortened', async () => {
      expect(LONG_STREET).toHaveLength(68);
      const street = tid(page, 'invoice-inbox-review-vendor-new-address');
      await expect(street).toHaveValue(LONG_STREET);
      await expect(street).toHaveAttribute('aria-invalid', 'true');
      await expect(tid(page, 'invoice-inbox-review-vendor-new-address-error')).toHaveText('Máximo 60 caracteres (68)');
      await expect(tid(page, 'invoice-inbox-review-vendor-new-city-error')).toHaveCount(0);
      await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
      await expect(tid(page, 'invoice-inbox-review-pending')).toContainText('1 obligatorio pendiente');
      await expect(tid(page, 'invoice-inbox-review-banner-blocker-addressTooLong-title')).toHaveText('Un texto de la dirección es demasiado largo');
      await typeInto(page, 'invoice-inbox-review-vendor-new-address', LONG_STREET.slice(0, 60));
      await expect(tid(page, 'invoice-inbox-review-vendor-new-address-error')).toHaveCount(0);
      await expect(tid(page, 'invoice-inbox-review-banner-blocker-addressTooLong-title')).toHaveCount(0);
      await expect(tid(page, 'invoice-inbox-review-pending')).toHaveCount(0);
      await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
      expect(state.confirms).toEqual([]);
    });

    await test.step('with the flag ON the street and the city are required: a cleared one is red and blocks Confirm', async () => {
      await typeInto(page, 'invoice-inbox-review-vendor-new-address', 'Calle Mayor');
      await typeInto(page, 'invoice-inbox-review-vendor-new-city', 'Madrid');
      await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
      await typeInto(page, 'invoice-inbox-review-vendor-new-city', '');
      await expect(tid(page, 'invoice-inbox-review-vendor-new-city')).toHaveAttribute('aria-invalid', 'true');
      await expect(tid(page, 'invoice-inbox-review-vendor-new-city-error')).toHaveText('Indica la ciudad');
      await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
      await expect(tid(page, 'invoice-inbox-review-banner-blocker-vendorAddress-title')).toHaveText('La dirección del proveedor nuevo está incompleta');
      await typeInto(page, 'invoice-inbox-review-vendor-new-city', 'Madrid');
      await expect(tid(page, 'invoice-inbox-review-vendor-new-city-error')).toHaveCount(0);
      await expect(tid(page, 'invoice-inbox-review-confirm')).toBeEnabled();
      expect(state.confirms).toEqual([]);
    });

    await test.step('the country is saved as its ISO code alone, the Región picker lists the regions of that country', async () => {
      state.reseedKey = { FR: '2' };
      await pickCountry(page, 'FR');
      await expect.poll(() => locationOps(state, 'rev1').length).toBe(1);
      expect(locationOps(state, 'rev1')).toEqual([{ op: 'newVendor', fields: { countryName: 'FR' } }]);
      await regionCombo(page).click();
      await expect(tid(page, 'inline-add-option-inbox-vendor-region-R-IDF')).toBeVisible();
      await expect(tid(page, 'inline-add-option-inbox-vendor-region-R-MAD')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(tid(page, 'invoice-inbox-review-form')).toBeVisible();
    });

    await test.step('"Clave NIF País Residencia": a select ABOVE the tax id that follows the key the server re-seeds for the country; picking one writes it on its own', async () => {
      await expect(tid(page, `${KEY}-field`)).toContainText('Clave NIF País Residencia');
      const keyBox = await tid(page, `${KEY}-field`).boundingBox();
      const taxIdBox = await tid(page, 'invoice-inbox-review-vendor-new-taxid-field').boundingBox();
      expect(keyBox.y + keyBox.height).toBeLessThanOrEqual(taxIdBox.y + 1);
      await expect(tid(page, KEY)).toHaveAttribute('data-value', '2');
      expect(keyOps(state, 'rev1')).toEqual([]);
      await tid(page, KEY).click();
      for (const code of ['1', '2', '3', '4', '5', '6', '7']) await expect(tid(page, `${KEY}-option-${code}`)).toBeVisible();
      await tid(page, `${KEY}-option-3`).click();
      await expect.poll(() => keyOps(state, 'rev1').length).toBe(1);
      expect(keyOps(state, 'rev1')).toEqual([{ op: 'newVendor', fields: { taxIdKey: '3' } }]);
      await expect(tid(page, KEY)).toHaveAttribute('data-value', '3');
      await expect(tid(page, KEY)).toContainText('Pasaporte');
    });

    await test.step('next: an ambiguous vendor resolved from its list clears the pending counter', async () => {
      await tid(page, 'invoice-inbox-review-next').click();
      await expect(tid(page, 'invoice-inbox-review-title')).toHaveText('rev2.pdf');
      await expect(tid(page, 'invoice-inbox-review-pending')).toContainText('1 obligatorio pendiente');
      await expect(tid(page, 'invoice-inbox-review-confirm')).toBeDisabled();
      await tid(page, 'invoice-inbox-review-vendor-candidate-c2').click();
      await expect(tid(page, 'invoice-inbox-review-vendor')).toHaveAttribute('data-state', 'linked');
      await expect(tid(page, 'invoice-inbox-review-vendor-name')).toHaveText('ACME SA');
      await expect(tid(page, 'invoice-inbox-review-vendor-matched-by')).toHaveText('Elegido por ti');
      await expect(tid(page, 'invoice-inbox-review-pending')).toHaveCount(0);
      await expect(tid(page, 'invoice-inbox-review-mark-reviewed')).toBeEnabled();
      expect(vendorOps(state, 'rev2')).toEqual([{ op: 'selectVendor', id: 'c2' }]);
    });

    await test.step('next: the portaled vendor search results can be clicked inside the modal drawer', async () => {
      await tid(page, 'invoice-inbox-review-next').click();
      await expect(tid(page, 'invoice-inbox-review-title')).toHaveText('rev3.pdf');
      await tid(page, 'invoice-inbox-review-vendor-search').getByTestId('inline-add-field-inbox-vendor').click();
      await tid(page, 'inline-add-option-inbox-vendor-V9').click();
      await expect(tid(page, 'invoice-inbox-review-vendor-name')).toHaveText('Proveedor Nuevo SA');
      expect(vendorOps(state, 'rev3')).toEqual([{ op: 'selectVendor', id: 'V9' }]);
    });
  });
});
