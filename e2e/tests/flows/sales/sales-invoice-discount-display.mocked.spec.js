// @covers tools/app-shell/src/windows/custom/shared/InvoicePreview.jsx
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';

/**
 * Sales Invoice — Discount display regression tests (mocked).
 *
 * Covers two bugs fixed together:
 *
 * 1. PDF preview requests identify the invoice. NEO reads its discount data,
 *    covered in PrintableDataTest and the shared parity fixture in
 *    printableSources.vitest.js. Draft values must never override that data.
 *
 * 2. List + side panel (SalesInvoiceHeaderHandler.afterHandle()): API GET
 *    responses for draft invoices now return grandTotalAmount and
 *    outstandingAmount adjusted by (1 - etgoTotalDiscount/100).
 *    Since this adjustment is server-side, the mocked API returns the
 *    already-adjusted values and the test verifies the UI renders them.
 *
 * Routing note: login() installs a catch-all for /sws/**, so installMocks()
 * must run AFTER login() for specific routes to win.
 */

// ---------------------------------------------------------------------------
// Shared fixture data
// ---------------------------------------------------------------------------

const INVOICE_ID = 'FA001ABCDEF000000000000000000001';
const INVOICE_NO = 'INV-DISC-001';
const BP_ID = 'bp-disc-001';
const LINE_ID = 'line-disc-001';

// Raw totals before applying the 5% header discount:
//   listPrice=100, qty=5 → grossSubtotal=500
//   after 5% line discount: unitPrice=95, lineTotal=475
//   after 5% header discount: grandTotal = 475 * (1-0.05) + tax ≈ …
// For simplicity we use round numbers that make it clear:
//   invoiced at 470.63, etgoTotalDiscount=5
//   afterHandle adjusts → grandTotalAmount = 470.63 * 0.95 = 447.10 (rounded)
const ADJUSTED_TOTAL = 447.10;
const RAW_TOTAL = 470.63;
const TOTAL_DISCOUNT_PCT = 5;

const INVOICE_HEADER_DRAFT = {
  id: INVOICE_ID,
  documentNo: INVOICE_NO,
  documentStatus: 'DR',
  'documentStatus$_identifier': 'Borrador',
  businessPartner: BP_ID,
  'businessPartner$_identifier': 'Test Client',
  partnerAddress: 'addr-001',
  invoiceDate: '2026-05-01',
  paymentTerms: 'pt-001',
  'paymentTerms$_identifier': '30 días',
  paymentMethod: 'pm-001',
  'paymentMethod$_identifier': 'Transferencia',
  priceList: 'pl-001',
  // These values are what SalesInvoiceHeaderHandler.afterHandle returns
  // after applying the etgoTotalDiscount adjustment server-side:
  grandTotalAmount: ADJUSTED_TOTAL,
  outstandingAmount: ADJUSTED_TOTAL,
  summedLineAmount: 447.10,
  'currency$_identifier': 'EUR',
  etgoTotalDiscount: TOTAL_DISCOUNT_PCT,
  processed: 'N',
};

const INVOICE_LINE = {
  id: LINE_ID,
  lineNo: 10,
  product: 'prod-001',
  'product$_identifier': 'Cerveza Premium',
  description: 'Cerveza Premium',
  invoicedQuantity: 5,
  listPrice: 100,
  unitPrice: 95,
  etgoDiscount: 5,
  tax: 'tax-001',
  'tax$_identifier': 'IVA 10%',
  grossAmount: 475.00,
  lineNetAmount: 475.00,
};

// ---------------------------------------------------------------------------
// Route helpers
// ---------------------------------------------------------------------------

/**
 * Install list + detail mocks for the sales-invoice window.
 * Must be called AFTER login() so these routes win over the catch-all.
 *
 * @param {object} opts
 * @param {object} opts.headerOverride - override fields on the returned header
 * @param {Array}  opts.lines          - invoice lines to return
 */
// Non-matching methods use route.fallback(), NOT route.continue(): continue() sends the
// request to the real network, so a request these handlers do not model reached the live
// backend with the fake E2E token and came back 401. That was harmless while a 401 was
// ignored; since ETP-5022 routes an expired session to the login screen, it logged the test
// out and blanked the page. fallback() defers to login()'s /sws/** catch-all instead, which
// is what the rest of this suite already does.
async function installInvoiceMocks(page, { headerOverride = {}, lines = [INVOICE_LINE] } = {}) {
  const header = { ...INVOICE_HEADER_DRAFT, ...headerOverride };
  await page.route('**/api/reports/printables', route => route.fulfill({
    status: 200, contentType: 'application/pdf', body: '%PDF-1.4\\n%%EOF\\n',
  }));

  // Sales-invoice list endpoint (no specific ID)
  await page.route('**/sws/neo/sales-invoice/header{/**,}**', async (route) => {
    const req = route.request();
    const url = req.url();
    if (req.method() !== 'GET') return route.fallback();

    // Detail fetch: URL contains /header/<id>
    if (/\/header\/[^/?]+/.test(url)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [header] } }),
      });
    }

    // List fetch
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: [header], totalRows: 1 } }),
    });
  });

  // Invoice lines endpoint
  await page.route('**/sws/neo/sales-invoice/lines{/**,}**', async (route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: lines, totalRows: lines.length } }),
    });
  });

  // Payment plan — empty (no installments so side panel uses grandTotalAmount)
  await page.route('**/sws/neo/sales-invoice/paymentPlan{/**,}**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: [] } }),
    });
  });

  // invoicePayments action — empty
  await page.route('**/sws/neo/sales-invoice/header/**/action/invoicePayments', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: [] } }),
    });
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatAmount(n) {
  // Mirrors the app's formatAmount — two decimal places, locale-agnostic for test assertions
  return Number(n).toFixed(2);
}

/**
 * Click a DataTable row and wait for the GenericPreviewModal to open.
 *
 * Retries the click if the panel doesn't show up within a short window:
 * under full-suite concurrency the click can land before the row's onClick
 * is wired up, silently doing nothing, and a single long wait then just
 * burns its timeout on a panel that will never open.
 */
async function openInvoicePreviewPanel(page, row) {
  const panel = page.getByTestId('generic-preview-modal');
  const attempts = [2_000, 2_000, 6_000];
  for (let i = 0; i < attempts.length; i += 1) {
    await row.click();
    try {
      await panel.waitFor({ state: 'visible', timeout: attempts[i] });
      return panel;
    } catch (err) {
      if (i === attempts.length - 1) throw err;
    }
  }
  return panel;
}

// ---------------------------------------------------------------------------
// Group 1: List view — grandTotalAmount rendered from API response
// ---------------------------------------------------------------------------

test.describe('Sales Invoice — list view grandTotalAmount display (mocked)', () => {
  test('shows adjusted total in list when etgoTotalDiscount is set', async ({ page }) => {
    await login(page);
    await installInvoiceMocks(page);

    await page.goto('/sales-invoice');
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});

    // The DataTable should render a row with the invoice document number.
    // The row is identified by data-testid="row-<id>" (DataTable convention).
    const row = page.getByTestId(`row-${INVOICE_ID}`);
    await expect(row).toBeVisible({ timeout: 10_000 });

    // The grandTotalAmount column (type=amount) renders the adjusted value.
    // The cell renders the numeric amount — assert it contains 447.10.
    // We use a regex that matches "447.10" formatted with either . or , as decimal sep.
    await expect(row).toContainText(/447[.,]10/, { timeout: 5_000 });
  });
});

// ---------------------------------------------------------------------------
// Group 2: Side panel (GenericPreviewModal) — Total and Pendiente de pago
// ---------------------------------------------------------------------------

test.describe('Sales Invoice — side panel discount display (mocked)', () => {
  test('side panel shows adjusted Total from API response', async ({ page }) => {
    await login(page);
    await installInvoiceMocks(page);

    await page.goto('/sales-invoice');
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});

    // Click the row to open the preview side panel
    const row = page.getByTestId(`row-${INVOICE_ID}`);
    await expect(row).toBeVisible({ timeout: 10_000 });
    const panel = await openInvoicePreviewPanel(page, row);

    // The StatsPanel renders grandTotalAmount in the SectionCard titleRight area.
    // It shows: "EUR 447.10"
    await expect(panel).toContainText(/447[.,]10/, { timeout: 5_000 });
  });

  test('side panel shows adjusted Pendiente de pago when no payments are recorded', async ({ page }) => {
    // With no installments (paymentPlan returns []), useInvoicePreview derives:
    //   totalOutstanding = grandTotal (= ADJUSTED_TOTAL = 447.10)
    // The StatsPanel shows this as the outstanding amount.
    await login(page);
    await installInvoiceMocks(page);

    await page.goto('/sales-invoice');
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});

    const row = page.getByTestId(`row-${INVOICE_ID}`);
    await expect(row).toBeVisible({ timeout: 10_000 });
    const panel = await openInvoicePreviewPanel(page, row);

    // The Total SectionCard titleRight shows the grandTotalAmount.
    // It should be the adjusted value 447.10, not the raw 470.63.
    await expect(panel).toContainText(/447[.,]10/, { timeout: 5_000 });
    await expect(panel).not.toContainText(/470[.,]63/);
  });
});

// ---------------------------------------------------------------------------
// Group 3: Invoice preview renders the authorized record by ID.
// ---------------------------------------------------------------------------

test.describe('Sales Invoice — PDF preview discount source (mocked)', () => {
  for (const discount of [TOTAL_DISCOUNT_PCT, 0]) {
    test(`requests only the stored invoice when draft discounts are ${discount}%`, async ({ page }) => {
      await login(page);
      await installInvoiceMocks(page, {
        headerOverride: { etgoTotalDiscount: discount },
        lines: [{ ...INVOICE_LINE, etgoDiscount: discount }],
      });
      await page.goto('/sales-invoice');
      const row = page.getByTestId(`row-${INVOICE_ID}`);
      await expect(row).toBeVisible({ timeout: 10_000 });
      const [request] = await Promise.all([
        page.waitForRequest('**/api/reports/printables', { timeout: 20_000 }),
        openInvoicePreviewPanel(page, row),
      ]);
      expect(request.method()).toBe('POST');
      const { settings, ...body } = request.postDataJSON();
      expect(body).toEqual({
        kind: 'document', format: 'pdf', spec: 'sales-invoice',
        recordIds: [INVOICE_ID], locale: expect.any(String),
      });
      expect(settings).toBeUndefined();
    });
  }
});
