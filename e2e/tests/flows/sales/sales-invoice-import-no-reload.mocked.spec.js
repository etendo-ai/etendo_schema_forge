// @covers artifacts/sales-invoice/custom/ImportFromShipmentModal.jsx
// @covers artifacts/sales-invoice/custom/InvoiceBottomPanel.jsx
// @covers artifacts/sales-invoice/custom/ImportFromSourceInvoiceModal.jsx
// @covers tools/app-shell/src/components/contract-ui/ImportLinesModal.jsx
// @covers artifacts/sales-invoice/custom/ImportFromOrderModal.jsx
// @covers artifacts/purchase-invoice/custom/ImportFromPurchaseOrderModal.jsx
// @covers tools/app-shell/src/windows/custom/shared/InvoiceOrderImportModal.jsx
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';
import { t } from '../../helpers/i18n.js';

/**
 * Sales Invoice — Import from Shipment: no page-reload after success (mocked).
 *
 * Covers the regression where onSuccess() called window.location.reload(),
 * which preserved location.state.openImportModal = true in browser history.
 * DetailView's useEffect detected that flag on the reloaded page and
 * re-opened the import modal immediately.
 *
 * Fix: replaced window.location.reload() with onRefresh?.() which only
 * re-fetches the invoice lines without a full page reload, so the modal
 * does not re-open.
 *
 * The last describes (one per window) guard the import-from-order flow of
 * sales-invoice and purchase-invoice: the order-line FK reaches the server.
 *
 * Routing note: login() installs a catch-all for /sws/**, so installMocks()
 * must run AFTER login() for specific routes to win.
 */

const INVOICE_ID = 'mock-inv-import-001';
const BP_ID = 'bp-mock-001';
const SHIPMENT_ID = 'ship-mock-001';
const SHIP_LINE_ID = 'ship-line-001';

const INVOICE_HEADER = {
  id: INVOICE_ID,
  documentNo: 'INV-MOCK-001',
  documentStatus: 'DR',
  'documentStatus$_identifier': 'Borrador',
  // Document type is a required header field; the add-lines / import buttons
  // stay hidden until it is set. Field renamed to transactionDocument in ETP-4299.
  transactionDocument: 'doctype-mock-001',
  'transactionDocument$_identifier': 'AR Invoice',
  businessPartner: BP_ID,
  'businessPartner$_identifier': 'Test Client',
  partnerAddress: 'addr-mock-001',
  invoiceDate: '2026-05-01',
  // ETP-5273: accountingDate is now an independent, required header field —
  // resolveCanAddLines needs it populated too, same reason as `currency` below.
  accountingDate: '2026-05-01',
  paymentTerms: 'pt-mock-001',
  paymentMethod: 'pm-mock-001',
  priceList: 'pl-mock-001',
  grandTotalAmount: 0,
  summedLineAmount: 0,
  // `currency` is a required header field; resolveCanAddLines checks the field
  // value (not the $_identifier), so both must be set or canAddLine stays false
  // and the empty-state import button never renders.
  currency: 'eur-1',
  'currency$_identifier': 'EUR',
};

// ETP-6099: the popup reads the invoice's availableShipments / availableShipmentLines actions
// (rows in the action contract's shape, `detail: true`).
const SHIPMENT = {
  id: SHIPMENT_ID,
  documentNo: 'SHIP-MOCK-001',
  date: '2026-05-01',
  businessPartner: BP_ID,
  'businessPartner$_identifier': 'Test Client',
  currency: 'eur-1',
  pendingLines: 1,
  order: null,
  orderDocumentNo: null,
  amount: 20,
};

const SHIP_LINE = {
  id: SHIP_LINE_ID,
  lineNo: 10,
  product: 'prod-001',
  'product$_identifier': 'Test Product',
  uOM: 'uom-1',
  pendingQuantity: 2,
  movementQuantity: 2,
  orderLine: null,
  orderLineDiscount: 0,
  importedHere: false,
  invoicedElsewhere: false,
};

/** The invoice's availableShipments / availableShipmentLines actions (POST reads). */
async function routeShipmentActions(page, lines) {
  await page.route(`**/sws/neo/sales-invoice/header/${INVOICE_ID}/action/availableShipment*`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const isLines = route.request().url().endsWith('/availableShipmentLines');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: isLines ? lines : [SHIPMENT], hasMore: false, nextOffset: null } }),
    });
  });
}

/**
 * Selects one shipment line in the import popup once its row is rendered, and waits for the
 * selection to take.
 *
 * Since ETP-6099 the popup loads a shipment's lines lazily, on expand: one
 * `availableShipmentLines` read, then the pricing context (header GET + product selector) and two
 * callouts per line, and only then are the line rows rendered. Waiting on the product NAME is not
 * enough: the catch-all selector stub of login() makes the header's «Dirección» chip read
 * «Test Product» too, so `getByText(/Test Product/).first()` resolved on the header form before the
 * lines arrived, the "last checkbox" was then the document's own one (which only expands an
 * unloaded document, it selects nothing) and the import button stayed disabled. The wait is scoped
 * to the popup's line row of this line id instead, and the click is checked through the row's
 * `data-selected`.
 */
async function selectImportLine(page, lineId) {
  const lineRow = page.locator(`[data-testid="ImportLinesModal__lineRow"][data-line-id="${lineId}"]`);
  await expect(lineRow).toBeVisible({ timeout: 10_000 });
  await expect(lineRow).toContainText('Test Product');
  // Native click, as clickLastCheckbox() does: the Checkbox's visual target is occluded by its
  // decorative wrapper, which fails Playwright's pointer hit test.
  await lineRow.getByRole('checkbox').evaluate((el) => el.click());
  await expect(lineRow).toHaveAttribute('data-selected', 'true');
}

/**
 * Install mocks for the invoice detail + import flow.
 * Must be called AFTER login() so specific routes win over the catch-all.
 */
// Non-matching methods use route.fallback(), NOT route.continue(): continue() sends the
// request to the real network, so a request these handlers do not model reached the live
// backend with the fake E2E token and came back 401. That was harmless while a 401 was
// ignored; since ETP-5022 routes an expired session to the login screen, it logged the test
// out and blanked the page. fallback() defers to login()'s /sws/** catch-all instead, which
// is what the rest of this suite already does.
async function installMocks(page) {
  // Invoice header — detail page fetch
  await page.route(`**/sws/neo/sales-invoice/header/${INVOICE_ID}`, async (route) => {
    const req = route.request();
    // A PATCH on the header must echo the updated header. Deferring it to the /sws/**
    // catch-all instead answers with that route's generic saved-record body, which carries
    // no businessPartner — the detail view then holds a record with no customer, so the
    // import modal receives bpId === undefined and filters every shipment out.
    if (req.method() === 'PATCH' || req.method() === 'PUT') {
      const patch = req.postData() ? JSON.parse(req.postData()) : {};
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [{ ...INVOICE_HEADER, ...patch }] } }),
      });
      return;
    }
    if (req.method() !== 'GET') return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: [INVOICE_HEADER] } }),
    });
  });

  // ImportFromShipmentModal.fetchDocuments / fetchLines
  await routeShipmentActions(page, [SHIP_LINE]);
}

test.describe('Sales Invoice — import from shipment no-reload', () => {
  test('modal closes after a successful import and does not re-open', async ({ page }) => {
    await login(page);
    await installMocks(page);

    await page.goto(`/sales-invoice/${INVOICE_ID}`);
    await page.waitForLoadState('domcontentloaded');

    // Empty state with the import button should be visible
    const importBtn = page.getByText(t('importFromShipment')).first();
    await expect(importBtn).toBeVisible({ timeout: 8_000 });
    await importBtn.click();

    // Modal opens and shows the shipment document
    const modalTitle = page.getByText(t('importFromShipment')).first();
    await expect(modalTitle).toBeVisible({ timeout: 5_000 });

    const shipmentRow = page.getByText(/SHIP-MOCK-001/i).first();
    await expect(shipmentRow).toBeVisible({ timeout: 5_000 });

    // Expand the shipment to load its lines
    await shipmentRow.click();

    // ETP-4299: ImportLinesModal no longer auto-selects lines — select it once it is loaded.
    await selectImportLine(page, SHIP_LINE_ID);

    // Click the import button
    const importSelectedBtn = page.getByRole('button', { name: /Import.*selected|Importar.*seleccionadas/i });
    await expect(importSelectedBtn).toBeEnabled({ timeout: 3_000 });
    await importSelectedBtn.click();

    // After import the modal must disappear
    const modal = page.locator('[data-testid="import-lines-modal"], .fixed.inset-0.z-50').first();
    // The modal is rendered with class "fixed inset-0 z-50" — wait for it to be gone
    await expect(page.locator('.fixed.inset-0.z-50')).toHaveCount(0, { timeout: 5_000 });

    // Wait a bit and confirm the modal does NOT re-open
    await page.waitForTimeout(600);
    await expect(page.locator('.fixed.inset-0.z-50')).toHaveCount(0);
  });

  test('window.location.reload is NOT called after a successful import', async ({ page }) => {
    // Inject a spy before the page boots so it catches any reload call.
    await page.addInitScript(() => {
      window.__reloadCallCount = 0;
      const descriptor = Object.getOwnPropertyDescriptor(window.location, 'reload');
      try {
        Object.defineProperty(window.location, 'reload', {
          configurable: true,
          writable: true,
          value: function reloadSpy(...args) {
            window.__reloadCallCount += 1;
            if (descriptor?.value) descriptor.value.apply(this, args);
          },
        });
      } catch {
        // Some browsers protect window.location.reload — fall back to wrapping via prototype
        const origReload = window.location.reload.bind(window.location);
        window.location.reload = function reloadSpy(...args) {
          window.__reloadCallCount += 1;
          origReload(...args);
        };
      }
    });

    await login(page);
    await installMocks(page);

    await page.goto(`/sales-invoice/${INVOICE_ID}`);
    await page.waitForLoadState('domcontentloaded');

    const importBtn = page.getByText(t('importFromShipment')).first();
    await expect(importBtn).toBeVisible({ timeout: 8_000 });
    await importBtn.click();

    await expect(page.getByText(/SHIP-MOCK-001/i).first()).toBeVisible({ timeout: 5_000 });
    await page.getByText(/SHIP-MOCK-001/i).first().click();

    // ETP-4299: ImportLinesModal no longer auto-selects lines — select it once it is loaded.
    await selectImportLine(page, SHIP_LINE_ID);

    const importSelectedBtn = page.getByRole('button', { name: /Import.*selected|Importar.*seleccionadas/i });
    await expect(importSelectedBtn).toBeEnabled({ timeout: 3_000 });
    await importSelectedBtn.click();

    // Give the success handler a moment to fire
    await page.waitForTimeout(800);

    const reloadCount = await page.evaluate(() => window.__reloadCallCount ?? 0);
    expect(reloadCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Discount carry-over: lines imported from a shipment inherit the discount
// from the originating sales order line (etgoDiscount on the invoice line).
// ---------------------------------------------------------------------------

const ORDER_LINE_ID = 'order-line-discount-001';
// The action row carries the order line and its discount (ETP-6099: no order-line GET).
const SHIP_LINE_WITH_ORDER = {
  ...SHIP_LINE,
  id: 'ship-line-disc-001',
  orderLine: ORDER_LINE_ID,
  orderLineDiscount: 10,
};

test.describe('Sales Invoice — import from shipment discount carry-over', () => {
  test('imported invoice line carries etgoDiscount from the originating order line', async ({ page }) => {
    const invoiceLinePosts = [];

    await login(page);

    // Invoice header
    await page.route(`**/sws/neo/sales-invoice/header/${INVOICE_ID}`, async (route) => {
      const req = route.request();
      // See the note on the same route in installMocks: a PATCH has to echo the header.
      if (req.method() === 'PATCH' || req.method() === 'PUT') {
        const patch = req.postData() ? JSON.parse(req.postData()) : {};
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ response: { data: [{ ...INVOICE_HEADER, ...patch }] } }),
        });
        return;
      }
      if (req.method() !== 'GET') return route.fallback();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [INVOICE_HEADER] } }),
      });
    });

    // Shipment list + lines — the line references an order line with a 10% discount
    await routeShipmentActions(page, [SHIP_LINE_WITH_ORDER]);

    // Capture the POST that creates the invoice line
    await page.route('**/sws/neo/sales-invoice/lines', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const body = route.request().postData() ? JSON.parse(route.request().postData()) : {};
      invoiceLinePosts.push(body);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [{ id: 'new-inv-line-001', ...body }] } }),
      });
    });

    await page.goto(`/sales-invoice/${INVOICE_ID}`);
    await page.waitForLoadState('domcontentloaded');

    const importBtn = page.getByText(t('importFromShipment')).first();
    await expect(importBtn).toBeVisible({ timeout: 8_000 });
    await importBtn.click();

    await expect(page.getByText(/SHIP-MOCK-001/i).first()).toBeVisible({ timeout: 5_000 });
    await page.getByText(/SHIP-MOCK-001/i).first().click();

    // ETP-4299: ImportLinesModal no longer auto-selects lines — select it once it is loaded.
    await selectImportLine(page, SHIP_LINE_WITH_ORDER.id);

    const importSelectedBtn = page.getByRole('button', { name: /Import.*selected|Importar.*seleccionadas/i });
    await expect(importSelectedBtn).toBeEnabled({ timeout: 3_000 });
    await importSelectedBtn.click();

    // Wait for the POST to fire
    await expect.poll(() => invoiceLinePosts.length, { timeout: 5_000 }).toBeGreaterThan(0);

    const posted = invoiceLinePosts[0];
    // The invoice line must carry etgoDiscount=10 from the order line.
    // This is the critical assertion — the discount field on C_OrderLine is mapped
    // to etgoDiscount on the invoice line so the backend sees the correct discount.
    expect(Number(posted.etgoDiscount)).toBe(10);
    // The POST must also include the salesOrderLine reference so re-import detection works.
    // ETP-5381: the key is `salesOrderLine` — the spec's java_qualifier for
    // C_INVOICELINE.C_OrderLine_ID. It used to be posted as `cOrderlineId`, a key that exists
    // in no NEO spec: NeoFieldFilter.filterRecord drops unknown keys SILENTLY (200, line
    // created, FK NULL), so the loss never surfaced. The dedicated regression guard lives in
    // the «Import from order — order-line FK» describes at the end of this file; this is the
    // discount test's own sanity check.
    expect(posted.salesOrderLine).toBe(ORDER_LINE_ID);
    expect(Object.hasOwn(posted, 'cOrderlineId')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// ETP-4737: Import from Source Invoice — negative quantity, already-imported
// detection, and the origin link. Since ETP-6002 the link to the source invoice
// (C_Invoice_Reverse) is written by the backend when each line is created from a
// POST carrying `sourceInvoiceLineId`; the modal no longer PATCHes the header's
// `originInvoices` (that PATCH always came back 409 stale_record).
// ---------------------------------------------------------------------------

const SRC_INVOICE_ID2 = 'mock-inv-src-001';
const SOURCE_INVOICE_ID = 'src-inv-001';
const SRC_LINE_1_ID = 'src-line-imported-1';
const SRC_LINE_2_ID = 'src-line-importable-2';

// A RECTIFICATIVA-subtype draft invoice — required for the "Import from Source
// Invoice" empty-state button to render (see InvoiceBottomPanel.jsx's isRectificativa gate).
const SRC_INVOICE_HEADER = {
  id: SRC_INVOICE_ID2,
  documentNo: 'INV-SRC-001',
  documentStatus: 'DR',
  'documentStatus$_identifier': 'Borrador',
  transactionDocument: 'doctype-rect-001',
  'transactionDocument$_identifier': 'AR Rectificativa',
  arInvoiceSubtype: 'RECTIFICATIVA',
  businessPartner: BP_ID,
  'businessPartner$_identifier': 'Test Client',
  partnerAddress: 'addr-mock-001',
  invoiceDate: '2026-05-01',
  // ETP-5273: accountingDate is now an independent, required header field —
  // resolveCanAddLines needs it populated too, same reason as `currency` below.
  accountingDate: '2026-05-01',
  paymentTerms: 'pt-mock-001',
  paymentMethod: 'pm-mock-001',
  priceList: 'pl-mock-001',
  grandTotalAmount: 0,
  summedLineAmount: 0,
  currency: 'eur-1',
  'currency$_identifier': 'EUR',
};

// What the rectificative's `availableOriginInvoices` action lists (ETP-6099): the server already
// keeps the customer's completed, non-rectificative invoices in the invoice's currency. `amount`
// (detail) = Σ unitPrice × |qty| over all its lines, the imported one included.
const SOURCE_INVOICE_DOC = {
  id: SOURCE_INVOICE_ID,
  documentNo: 'SRC-INV-001',
  businessPartner: BP_ID,
  'businessPartner$_identifier': 'Test Client',
  date: '2026-04-01',
  currency: 'eur-1',
  pendingLines: 1,
  amount: 65,
};

// Already imported into SRC_INVOICE_HEADER — must appear grayed out in the picker.
const SOURCE_LINE_1_IMPORTED = {
  id: SRC_LINE_1_ID,
  lineNo: 10,
  product: 'prod-a',
  'product$_identifier': 'Producto Origen A',
  invoicedQuantity: 2,
  pendingQuantity: 0,
  importedHere: true,
  unitPrice: 10,
  lineNetAmount: 20,
};

// Not yet imported — selectable, and used to assert the negative quantity stepper.
// It carries the originating order-line FK under `salesOrderLine` (the key NEO actually
// returns), so the test can assert the rectificativa's own line does NOT re-post it (ETP-6002).
const SOURCE_LINE_2_AVAILABLE = {
  id: SRC_LINE_2_ID,
  lineNo: 20,
  product: 'prod-b',
  'product$_identifier': 'Producto Origen B',
  invoicedQuantity: 3,
  pendingQuantity: 3,
  importedHere: false,
  unitPrice: 15,
  lineNetAmount: 45,
  salesOrderLine: ORDER_LINE_ID,
};

// Classifies a `.../{entity}/header...` request URL as the plain 'detail' GET/PATCH
// (`/header/{id}`, nothing after), the plain 'list' query (`/header` with only a
// querystring, no extra path segments), or `null` for anything else (selectors,
// actions, evaluate-display, etc.) — those must fall through to the generic /sws/**
// catch-all instead of being answered with the wrong response shape. A route pattern
// broad enough to match `/header**` also matches these unrelated sub-paths, and
// answering them incorrectly silently breaks unrelated UI state (confirmed empirically:
// intercepting `/header/{id}/action/currencyOptions` or `/header/selectors/...` with a
// header-shaped body made the whole "add line" area fail to render).
function classifyHeaderRequest(url, id) {
  const { pathname } = new URL(url);
  const idx = pathname.indexOf('/header');
  if (idx === -1) return null;
  const remainder = pathname.slice(idx + '/header'.length);
  if (remainder === '') return 'list';
  const segs = remainder.split('/').filter(Boolean);
  return (segs.length === 1 && segs[0] === id) ? 'detail' : null;
}

// Same idea for `.../{entity}/lines...` — isolates the plain create (POST `/lines`)
// and list (GET `/lines?parentId=...`) endpoints from `/lines/defaults`,
// `/lines/evaluate-display`, `/lines/callout`, etc.
function isPlainLinesPath(url) {
  const { pathname } = new URL(url);
  const idx = pathname.indexOf('/lines');
  if (idx === -1) return false;
  return pathname.slice(idx + '/lines'.length) === '';
}

async function installSourceInvoiceMocks(page, state) {
  // Header: detail GET, the popup's read actions (ETP-6099: availableOriginInvoices for the
  // candidates, availableOriginInvoiceLines for the source's lines, the already-imported one marked
  // `importedHere`), and any header PATCH — captured so the test can assert none of them carries
  // `originInvoices`.
  await page.route('**/sws/neo/sales-invoice/header{/**,}**', async (route) => {
    const req = route.request();
    const url = req.url();
    const { pathname } = new URL(url);
    if (req.method() === 'POST' && pathname.endsWith(`/header/${SRC_INVOICE_ID2}/action/availableOriginInvoices`)) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [SOURCE_INVOICE_DOC], hasMore: false } }),
      });
      return;
    }
    if (req.method() === 'POST' && pathname.endsWith(`/header/${SRC_INVOICE_ID2}/action/availableOriginInvoiceLines`)) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [SOURCE_LINE_1_IMPORTED, SOURCE_LINE_2_AVAILABLE], hasMore: false } }),
      });
      return;
    }
    const kind = classifyHeaderRequest(url, SRC_INVOICE_ID2);
    if (req.method() === 'PATCH') {
      if (kind !== 'detail') return route.fallback();
      const body = req.postData() ? JSON.parse(req.postData()) : {};
      state.patchBodies.push(body);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [{ ...SRC_INVOICE_HEADER, ...body }] } }),
      });
      return;
    }
    if (req.method() !== 'GET') return route.fallback();
    if (kind === 'detail') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [SRC_INVOICE_HEADER] } }),
      });
      return;
    }
    route.fallback();
  });

  // Lines: detail view's own (empty) fetch and the import's line POST.
  await page.route('**/sws/neo/sales-invoice/lines{/**,}**', async (route) => {
    const req = route.request();
    const url = req.url();
    if (!isPlainLinesPath(url)) return route.fallback();
    if (req.method() === 'POST') {
      const body = req.postData() ? JSON.parse(req.postData()) : {};
      state.postBodies.push(body);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [{ id: `new-line-${Date.now()}`, ...body }] } }),
      });
      return;
    }
    if (req.method() !== 'GET') return route.fallback();
    if (url.includes(`parentId=${SRC_INVOICE_ID2}`)) {
      // Detail view's own lines fetch — empty so LinesEmptyState (and its import button) renders.
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [] } }),
      });
      return;
    }
    route.fallback();
  });
}

test.describe('Sales Invoice — Import from Source Invoice into a rectificative', () => {
  test('shows negative quantity, blocks re-import of an already-imported line, and links the source via the line POST, not a header PATCH', async ({ page }) => {
    const state = { postBodies: [], patchBodies: [] };

    await login(page);
    await installSourceInvoiceMocks(page, state);

    await page.goto(`/sales-invoice/${SRC_INVOICE_ID2}`);
    await page.waitForLoadState('domcontentloaded');

    const importBtn = page.getByText(/Import.*Source Invoice|Importar.*factura origen/i).first();
    await expect(importBtn).toBeVisible({ timeout: 8_000 });
    await importBtn.click();

    const sourceDocRow = page.getByText('SRC-INV-001').first();
    await expect(sourceDocRow).toBeVisible({ timeout: 5_000 });
    await sourceDocRow.click();

    await expect(page.getByText('Producto Origen A').first()).toBeVisible({ timeout: 5_000 });
    await expect(page.getByText('Producto Origen B').first()).toBeVisible({ timeout: 5_000 });

    // Assertion: the already-imported source line is grayed out / cannot be re-selected.
    await expect(page.getByText(/already imported|ya importado/i)).toBeVisible();
    const checkboxes = page.getByRole('checkbox');
    // nth(0) = document-level checkbox, nth(1) = the lines table's master checkbox,
    // nth(2) = line 1 (already imported), nth(3) = line 2.
    await expect(checkboxes.nth(2)).toBeDisabled();

    // Assertion: the quantity stepper displays a NEGATIVE value (negativeQuantity prop),
    // not a positive magnitude — checked on the selectable line (invoicedQuantity=3 → -3).
    const qtyInputs = page.getByTestId('ImportLinesModal__qtyInput');
    await expect(qtyInputs.nth(1)).toHaveValue('-3', { timeout: 5_000 });

    // Select the selectable line and import it. Uses a native evaluate()-click (same
    // as the shared clickLastCheckbox() helper) instead of Playwright's actionability
    // click — the Checkbox's 1px visual target is frequently occluded by its own
    // decorative wrapper div, which fails Playwright's pointer-events hit test.
    await checkboxes.nth(3).evaluate((el) => el.click());
    const importSelectedBtn = page.getByRole('button', { name: /Import.*selected|Importar.*seleccionadas/i });
    await expect(importSelectedBtn).toBeEnabled({ timeout: 3_000 });
    await importSelectedBtn.click();

    // The imported line's POST body must carry a negative invoicedQuantity.
    await expect.poll(() => state.postBodies.length, { timeout: 5_000 }).toBeGreaterThan(0);
    expect(Number(state.postBodies[0].invoicedQuantity)).toBeLessThan(0);

    // ETP-6002 (as ETP-5729 for the return path): the rectificativa line must NOT carry the
    // source line's order line, under any key. C_INVOICE_POST would subtract the negative
    // quantity from C_OrderLine.QtyInvoiced (the returned quantity turns invoiceable again) and
    // match the rectificativa to the order's shipment (M_MatchSI), a transitive relation.
    expect(Object.hasOwn(state.postBodies[0], 'salesOrderLine')).toBe(false);
    expect(Object.hasOwn(state.postBodies[0], 'cOrderlineId')).toBe(false);

    // ETP-6002: the source-invoice link is carried by the line itself — each line POST
    // must reference its source line under `sourceInvoiceLineId`, which is what the backend
    // (SalesRectificativeLineLinkSupport) uses to write C_Invoice_Reverse in the same
    // transaction as the line. Dropping this key would leave the rectificativa unlinked
    // with no error anywhere.
    expect(state.postBodies[0].sourceInvoiceLineId).toBe(SRC_LINE_2_ID);

    // The import has finished once the modal is gone (it closes on success). Checked after
    // that point, not polled, so a header PATCH carrying `originInvoices` cannot slip in
    // unseen: the modal must not PATCH the header to link the source invoice any more (that
    // PATCH carried the pre-import `updated` token and always came back 409 stale_record).
    await expect(page.locator('.fixed.inset-0.z-50')).toHaveCount(0, { timeout: 5_000 });
    expect(state.patchBodies.filter((b) => Object.hasOwn(b, 'originInvoices'))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Import from order (sales-invoice and purchase-invoice): the order-line FK
// reaches the server as `sourceLineId` in one importOrderLines call. Reuses
// classifyHeaderRequest() and isPlainLinesPath() above; its fixtures and mocks
// are its own, so the shipment / source-invoice tests above are unaffected.
// ---------------------------------------------------------------------------

/**
 * Invoice import — the order-line FK must reach the server (ETP-5381, mocked).
 *
 * The bug
 * -------
 * The sales-invoice import modals posted the invoice-line → order-line FK under the key
 * `cOrderlineId`, which exists in NO NEO spec. `NeoFieldFilter.filterRecord` drops any body
 * key absent from the spec **silently** — HTTP 200, line created, FK NULL. With
 * `C_OrderLine_ID` NULL, `C_INVOICE_POST` never wrote `M_MATCHSO` nor `QtyInvoiced`, so the
 * order stayed invoiceable forever (double invoicing).
 *
 * Both windows import the same way (ETP-6002 for sales; purchases since ETP-5828 QA MCP-2, which
 * retired their per-line `POST /purchase-invoice/lines` and the `pendingBasis: 'classic'` listing
 * that offered lines other draft invoices held): ONE request,
 * `POST /{invoice}/header/{id}/action/importOrderLines`, with
 * `{ orders: [{ orderId, lines: [{ sourceLineId, quantity }] }], carryGlobalDiscount }`. The FK
 * travels as `sourceLineId` and the server builds the line; pending quantities are read through
 * `.../action/availableOrderLines`, never computed in the browser. The popup LISTS through the
 * invoice's actions: `availableOrders` for the orders and one `availableOrderLines`
 * (`includeCovered: true`) per order for the lines, their price and pending — the order GETs are
 * not read.
 *
 * What this section locks, per window:
 *   1. The FK of the selected order line reaches the server as `sourceLineId`, and the dead
 *      `cOrderlineId` key is sent nowhere.
 *   2. No per-line `POST /lines` is sent, and the quantity sent is the server's
 *      `pendingQuantity` (2, drafts counted), not ordered − invoiced (3).
 *
 * Routing notes
 * -------------
 * - `login()` installs a catch-all for `/sws/**`; install specific routes AFTER it so they
 *   win (Playwright matches routes in reverse registration order).
 * - Every endpoint that can receive a sub-path is registered TWICE (`word/**` and `word**`).
 *   A bare `word**` does not cross a `/`, so `/lines/callout` or `/header/{id}` would fall
 *   through to the catch-all and silently answer with the wrong shape. See
 *   docs/e2e-testing-guide.md § "a route pattern ending in a bare `word**`".
 */

const ORDER_IMPORT_BP_ID = 'bp-import-fk-001';

// ---------------------------------------------------------------------------
// Per-window matrix
// ---------------------------------------------------------------------------

const WINDOWS = [
  {
    label: 'sales-invoice ← sales-order',
    invoiceSpec: 'sales-invoice',
    orderSpec: 'sales-order',
    // ui('importFromSalesOrder') — "Import from order" / "Importar desde pedido"
    importButton: /Import from order|Importar desde pedido/i,
    documentType: { transactionDocument: 'doctype-ar-001', 'transactionDocument$_identifier': 'AR Invoice' },
  },
  {
    label: 'purchase-invoice ← purchase-order',
    invoiceSpec: 'purchase-invoice',
    orderSpec: 'purchase-order',
    // ui('importFromPurchaseOrder') — "Import from PO" / "Importar desde pedido"
    importButton: /Import from PO|Importar desde pedido/i,
    documentType: { transactionDocument: 'doctype-ap-001', 'transactionDocument$_identifier': 'AP Invoice' },
  },
];

function buildFixtures({ invoiceSpec, orderSpec, documentType }) {
  const invoiceId = `mock-${invoiceSpec}-fk-001`;
  const orderId = `mock-${orderSpec}-fk-001`;
  const orderLine1Id = `${orderSpec}-line-fk-1`;
  const orderLine2Id = `${orderSpec}-line-fk-2`;

  return {
    invoiceId,
    orderId,
    orderLine1Id,
    orderLine2Id,
    // A draft invoice with every field resolveCanAddLines requires — without them
    // canAddLine stays false and the empty-state import buttons never render.
    invoiceHeader: {
      id: invoiceId,
      documentNo: `INV-FK-001`,
      documentStatus: 'DR',
      'documentStatus$_identifier': 'Borrador',
      ...documentType,
      businessPartner: ORDER_IMPORT_BP_ID,
      'businessPartner$_identifier': 'Cliente Test',
      partnerAddress: 'addr-fk-001',
      invoiceDate: '2026-05-01',
      accountingDate: '2026-05-01',
      paymentTerms: 'pt-fk-001',
      paymentMethod: 'pm-fk-001',
      priceList: 'pl-fk-001',
      grandTotalAmount: 0,
      summedLineAmount: 0,
      currency: 'eur-1',
      'currency$_identifier': 'EUR',
    },
    // Completed, same partner, same currency, invoiceStatus < 100 — the three conditions
    // ImportFrom{Sales,Purchase}OrderModal.fetchDocuments filters candidates on.
    order: {
      id: orderId,
      documentNo: 'ORD-FK-001',
      documentStatus: 'CO',
      businessPartner: ORDER_IMPORT_BP_ID,
      'businessPartner$_identifier': 'Cliente Test',
      orderDate: '2026-04-01',
      currency: 'eur-1',
      invoiceStatus: 0,
    },
    // Two lines: the dedup tests mark line 1 as already invoiced, and line 2 keeps the
    // order visible in the picker (a document whose lines are ALL already imported is
    // filtered out of the list entirely by ImportLinesModal).
    orderLines: [
      {
        id: orderLine1Id,
        product: 'prod-fk-a',
        'product$_identifier': 'Producto Pedido A',
        orderedQuantity: 4,
        invoicedQuantity: 0,
        unitPrice: 10,
        listPrice: 10,
        uOM: 'uom-1',
        tax: 'tax-1',
      },
      {
        id: orderLine2Id,
        product: 'prod-fk-b',
        'product$_identifier': 'Producto Pedido B',
        orderedQuantity: 3,
        invoicedQuantity: 0,
        unitPrice: 20,
        listPrice: 20,
        uOM: 'uom-1',
        tax: 'tax-1',
      },
    ],
    // What `.../action/availableOrderLines` answers. Line 2 has pendingQuantity 2 (drafts counted)
    // while ordered − invoiced is 3: the quantity sent tells that the server's pending was used.
    pendingByLine: [
      { id: orderLine1Id, pendingQuantity: 4 },
      { id: orderLine2Id, pendingQuantity: 2 },
    ],
  };
}

// Classifies `.../header/{id}/action/{name}` and returns `name`, or null for anything else.
function headerActionName(url, id) {
  const { pathname } = new URL(url);
  const m = pathname.match(/\/header\/([^/]+)\/action\/([^/]+)$/);
  return m && m[1] === id ? m[2] : null;
}

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

/**
 * @param {object} opts
 * @param {Array}  opts.existingInvoiceLines invoice lines the modal's fetchDocuments sees
 *                                           (`_endRow=200`); the detail view always gets an
 *                                           empty list so the empty state renders.
 * @param {object} opts.state                mutable capture bag — `state.postBodies` (plain
 *                                           `POST /lines`) and `state.actionCalls`
 *                                           (`{ name, body }` per `/header/{id}/action/*`).
 */
async function installOrderImportMocks(page, cfg, { existingInvoiceLines = [], state }) {
  const { invoiceSpec, orderSpec } = cfg;
  const { invoiceId, orderId, invoiceHeader, order, orderLines, pendingByLine } = cfg.fixtures;

  // Invoice header — detail GET, plus the PATCH handleImportOrderClick fires before opening
  // the modal (onSave). The PATCH must echo the full header: answering it from the /sws/**
  // catch-all returns a body with no businessPartner, and the modal then filters every
  // candidate order out because bpId is undefined.
  const invoiceHeaderHandler = async (route) => {
    const req = route.request();
    const kind = classifyHeaderRequest(req.url(), invoiceId);
    if (kind !== 'detail') return route.fallback();
    if (req.method() === 'PATCH' || req.method() === 'PUT') {
      const patch = req.postData() ? JSON.parse(req.postData()) : {};
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [{ ...invoiceHeader, ...patch }] } }),
      });
      return;
    }
    if (req.method() !== 'GET') return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: [invoiceHeader] } }),
    });
  };
  await page.route(`**/sws/neo/${invoiceSpec}/header/**`, invoiceHeaderHandler);
  await page.route(`**/sws/neo/${invoiceSpec}/header**`, invoiceHeaderHandler);

  // Header actions — the sales-invoice import reads pending quantities and imports through
  // `/header/{id}/action/*` (two segments deep, so only the `header/**` pattern reaches it).
  // Registered after the header handler, so it is tried first; anything that is not one of
  // the two import actions falls back to it and then to the catch-all.
  const invoiceActionHandler = async (route) => {
    const req = route.request();
    const name = headerActionName(req.url(), invoiceId);
    if (req.method() !== 'POST'
      || !['availableOrders', 'availableOrderLines', 'importOrderLines'].includes(name)) {
      return route.fallback();
    }
    const body = req.postData() ? JSON.parse(req.postData()) : {};
    state.actionCalls.push({ name, body });
    let data;
    if (name === 'availableOrders') {
      // The order row as the action reports it (ETP-5828): `date`, `globalDiscount` as a %.
      data = [{
        id: orderId, documentNo: order.documentNo, date: order.orderDate,
        businessPartner: order.businessPartner, 'businessPartner$_identifier': order['businessPartner$_identifier'],
        currency: order.currency, globalDiscount: 0, pendingLines: pendingByLine.length,
      }];
    } else if (name === 'availableOrderLines') {
      // Each line with its product, price and the server's pending (ETP-5828: one call per order).
      data = body.orderId !== orderId ? [] : pendingByLine.map((p, i) => {
        const line = orderLines.find((l) => l.id === p.id);
        return {
          id: p.id, lineNo: (i + 1) * 10, product: line.product,
          'product$_identifier': line['product$_identifier'], uOM: line.uOM,
          pendingQuantity: p.pendingQuantity,
          unitPrice: line.unitPrice, discount: 0,
        };
      });
    } else {
      data = { importedCount: body.orders?.flatMap(o => o.lines || []).length ?? 0 };
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data } }),
    });
  };
  await page.route(`**/sws/neo/${invoiceSpec}/header/**`, invoiceActionHandler);

  // Invoice lines — POST capture, the modal's own-lines lookup (_endRow=200, feeds duplicate
  // detection) and the detail view's own fetch (empty, so the import buttons render).
  const invoiceLinesHandler = async (route) => {
    const req = route.request();
    const url = req.url();
    if (!isPlainLinesPath(url)) return route.fallback();
    if (req.method() === 'POST') {
      const body = req.postData() ? JSON.parse(req.postData()) : {};
      state.postBodies.push(body);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [{ id: `new-inv-line-${state.postBodies.length}`, ...body }] } }),
      });
      return;
    }
    if (req.method() !== 'GET') return route.fallback();
    const isModalFetch = url.includes('_endRow=200');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: isModalFetch ? existingInvoiceLines : [] } }),
    });
  };
  await page.route(`**/sws/neo/${invoiceSpec}/lines/**`, invoiceLinesHandler);
  await page.route(`**/sws/neo/${invoiceSpec}/lines**`, invoiceLinesHandler);

  // Order header list — only read when availableOrders lists nothing (the «none in this currency»
  // fallback); kept so an unexpected read still gets the right shape.
  const orderHeaderHandler = async (route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.fallback();
    if (classifyHeaderRequest(req.url(), orderId) !== 'list') return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: [order] } }),
    });
  };
  await page.route(`**/sws/neo/${orderSpec}/header/**`, orderHeaderHandler);
  await page.route(`**/sws/neo/${orderSpec}/header**`, orderHeaderHandler);
}

// ---------------------------------------------------------------------------
// Interactions
// ---------------------------------------------------------------------------

async function openImportFromOrderModal(page, cfg) {
  const btn = page.getByText(cfg.importButton).first();
  await expect(btn).toBeVisible({ timeout: 10_000 });
  await btn.click();
  await expect(page.getByTestId('import-lines-search')).toBeVisible({ timeout: 10_000 });
}

async function expandOrder(page) {
  const docRow = page.getByText('ORD-FK-001').first();
  await expect(docRow).toBeVisible({ timeout: 10_000 });
  await docRow.click();
}

// The modal's Checkbox renders its native input sr-only inside a 1px clip-rect, which
// Playwright's mouse-based click cannot reliably hit (same reason the shared
// clickLastCheckbox() helper uses a DOM click). Index 0 is the document-level checkbox, 1 the
// master checkbox of the expanded order's lines table, 2..n the lines in render order.
function modalCheckboxes(page) {
  return page.locator('.fixed.inset-0.z-50').first().getByRole('checkbox');
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

for (const win of WINDOWS) {
  const cfg = { ...win, fixtures: buildFixtures(win) };
  const { invoiceId, orderId, orderLine2Id } = cfg.fixtures;

  test.describe(`Import from order — order-line FK (${cfg.label})`, () => {
    test('the selected order line\'s FK reaches the server in ONE importOrderLines call, and no cOrderlineId key at all', async ({ page }) => {
      const state = { postBodies: [], actionCalls: [] };

      await login(page);
      await installOrderImportMocks(page, cfg, { state });

      await page.goto(`/${cfg.invoiceSpec}/${invoiceId}`);
      await page.waitForLoadState('domcontentloaded');

      await openImportFromOrderModal(page, cfg);
      await expandOrder(page);

      await expect(page.getByText('Producto Pedido B').first()).toBeVisible({ timeout: 10_000 });

      // Select the second order line only, so the assertion pins a specific id.
      await modalCheckboxes(page).nth(3).evaluate((el) => el.click());

      // ui('importSelected') — "Import selected (1)" / "Importar seleccionadas (1)" (counts lines)
      const importBtn = page.getByRole('button', { name: /Import selected|Importar seleccionad[ao]s/i });
      await expect(importBtn).toBeEnabled({ timeout: 5_000 });
      await importBtn.click();

      const imports = () => state.actionCalls.filter((c) => c.name === 'importOrderLines');
      await expect.poll(() => imports().length, { timeout: 10_000 }).toBe(1);

      // The orders and the pending quantities came from the server (ETP-5828: listed through
      // availableOrders, lines in ONE availableOrderLines per order, covered ones included).
      // `detail` (ETP-6099) on the list only; an order with nothing left (pendingLines 0) is hidden
      // at open, while a line partly on this invoice keeps it listed (QA UI-7). No
      // `pendingBasis`: the server rule (drafts deducted), on both windows.
      expect(state.actionCalls.filter((c) => c.name === 'availableOrders').map((c) => c.body))
        .toContainEqual({ limit: 1000, includeCovered: true, detail: true });
      expect(state.actionCalls.filter((c) => c.name === 'availableOrderLines').map((c) => c.body))
        .toContainEqual({ orderId, includeCovered: true });

      // ONE request: the order, its selected line by FK, the server's pending quantity (2,
      // not ordered − invoiced = 3), and no global discount to carry (the order has none).
      expect(imports()[0].body).toEqual({
        orders: [{ orderId, lines: [{ sourceLineId: orderLine2Id, quantity: 2 }] }],
        carryGlobalDiscount: false,
      });
      // The server builds the line: nothing is POSTed per line any more.
      expect(state.postBodies).toEqual([]);
      expect(JSON.stringify(state.actionCalls)).not.toContain('cOrderlineId');
    });
  });
}
