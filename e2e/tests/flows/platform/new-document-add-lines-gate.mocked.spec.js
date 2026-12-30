// @covers tools/app-shell/src/components/contract-ui/DetailView.jsx
// @covers tools/app-shell/src/components/contract-ui/LinesEmptyState.jsx
// @covers tools/app-shell/src/components/contract-ui/CurrencyRatePicker.jsx
// @covers artifacts/sales-invoice/custom/InvoiceBottomPanel.jsx
// @covers artifacts/sales-order/generated/web/sales-order/HeaderPage.jsx
// @covers artifacts/sales-invoice/generated/web/sales-invoice/HeaderPage.jsx
// @covers artifacts/purchase-order/generated/web/purchase-order/HeaderPage.jsx
// @covers artifacts/sales-quotation/generated/web/sales-quotation/QuotationPage.jsx
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';
import { t } from '../../helpers/i18n.js';
import { addLinesEmptyStateButton, expandHeaderFields } from '../../helpers/purchase-helpers.js';

/**
 * The "+ Añadir líneas" action of header+lines documents (mocked). Two behaviors:
 * the gate that offers it on a NEW document (below), and the header auto-save it triggers
 * on an already-saved document with a pending edit (second describe, documented above it).
 *
 * New document — the gate ignores the header totals.
 *
 * DetailView offers "+ Añadir líneas" in the empty lines state of a NEW document only
 * once every key of the page's generated `requiredHeaderFields` has a value
 * (`resolveCanAddLines`). `/defaults` answers the backend-computed totals
 * (`grandTotalAmount`, `summedLineAmount`) with null on a new document, so a total in
 * that array keeps the button hidden until a manual save — which is how it vanished
 * from these four windows unnoticed: every integration spec saved by hand first.
 *
 * Per window, `/defaults` returns totals null in both tests:
 *   1. no business partner yet → the empty state renders, without the button;
 *   2. every required header field filled → the button is offered, and neither total
 *      is a header form input.
 * Test 2 is the one that fails on the regression; test 1 keeps it from passing on a
 * gate that is simply always open.
 *
 * The header is filled through `/defaults` (with `$_identifier` companions) rather
 * than by driving each selector: the gate reads the form data only, so how a value got
 * there does not change what is under test. The generic login() catch-all answers the
 * callouts and selectors the defaults trigger. The generated arrays themselves are
 * guarded by tools/app-shell/test/generated-required-header-fields.test.js.
 */

const DATE = '16-10-2026'; // /defaults format (dd-MM-yyyy), normalised by useEntity

test.beforeEach(async ({ page }) => {
  await login(page);
});

/** Present on every new document of these windows, partner or not. */
const BASE_DEFAULTS = {
  documentStatus: 'DR',
  documentNo: '<1000000>',
  currency: '102',
  'currency$_identifier': 'EUR',
  priceList: 'pl-e2e',
  'priceList$_identifier': 'Tarifa E2E',
  paymentTerms: 'pt-e2e',
  'paymentTerms$_identifier': '30 días',
  // The regression: the totals are computed from the lines, so a new document has none.
  grandTotalAmount: null,
  summedLineAmount: null,
};

const PARTNER_DEFAULTS = {
  businessPartner: 'bp-e2e',
  'businessPartner$_identifier': 'Cliente E2E',
  partnerAddress: 'addr-e2e',
  'partnerAddress$_identifier': 'Calle E2E 1',
};

const WAREHOUSE = { warehouse: 'wh-e2e', 'warehouse$_identifier': 'Almacén E2E' };

/** The window-specific required header fields, beyond BASE and PARTNER. */
const WINDOWS = [
  { spec: 'sales-order', entity: 'header', defaults: { orderDate: DATE, ...WAREHOUSE } },
  {
    spec: 'purchase-order',
    entity: 'header',
    defaults: { orderDate: DATE, scheduledDeliveryDate: DATE, ...WAREHOUSE },
  },
  {
    spec: 'sales-invoice',
    entity: 'header',
    defaults: {
      transactionDocument: 'dt-e2e',
      'transactionDocument$_identifier': 'Factura E2E',
      invoiceDate: DATE,
      accountingDate: DATE,
      paymentMethod: 'pm-e2e',
      'paymentMethod$_identifier': 'Transferencia',
    },
  },
  { spec: 'sales-quotation', entity: 'quotation', defaults: { orderDate: DATE } },
];

/** Answer `/<spec>/<entity>/defaults`, open `/<spec>/new` and wait for the empty lines state. */
async function openNewDocument(page, { spec, entity }, defaults) {
  await page.route(`**/sws/neo/${spec}/${entity}/defaults**`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ defaults }),
    });
  });
  const defaultsServed = page.waitForResponse((r) => r.url().includes(`/${spec}/${entity}/defaults`));

  await page.goto(`/${spec}/new`);
  await defaultsServed;
  await expect(page.getByTestId('detail-view')).toBeVisible({ timeout: 20_000 });
  // Anchor the negative assertion of test 1: the empty state itself must be rendered.
  await expect(page.getByText(t('noLinesYet')),
    `The empty lines state of a new ${spec} should render`,
  ).toBeVisible({ timeout: 10_000 });
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
}

test.describe('New document — add-lines action gate with null header totals', () => {
  for (const doc of WINDOWS) {
    test(`${doc.spec}: without a business partner the empty state offers no add-lines action`, async ({ page }) => {
      await openNewDocument(page, doc, { ...BASE_DEFAULTS, ...doc.defaults });

      await expect(addLinesEmptyStateButton(page),
        'A header still missing its business partner must not offer the add-lines action',
      ).toHaveCount(0);
    });

    test(`${doc.spec}: with the header filled the add-lines action is offered and the totals are no form inputs`, async ({ page }) => {
      await openNewDocument(page, doc, { ...BASE_DEFAULTS, ...PARTNER_DEFAULTS, ...doc.defaults });

      await expect(addLinesEmptyStateButton(page),
        'Every required header field is filled — null totals must not hold the add-lines action back',
      ).toBeVisible({ timeout: 10_000 });

      // Collapsed "Mostrar más datos" fields are not in the DOM: open them before
      // asserting absence, or the check would pass on a field that is merely hidden.
      await expandHeaderFields(page);
      for (const total of ['grandTotalAmount', 'summedLineAmount']) {
        await expect(page.getByTestId(`field-${total}`),
          `${total} is computed by the backend and must not be a header form input`,
        ).toHaveCount(0);
      }
    });
  }
});

/**
 * Sales Order — header auto-saves before "Añadir líneas" on a saved order.
 *
 * Bug: in ALL header+lines documents, editing a header field (e.g. currency)
 * without clicking Save first, then clicking "Añadir líneas" (or any
 * line-creation trigger), did NOT auto-save the header first — the new line
 * got created against stale header data. Root cause: `handleAddLineClick` /
 * `handleSecondaryAddLineToggle` / `handleCustomModalAddClick`
 * (DetailView.jsx) only auto-saved the header when the record was brand new
 * (`isNew`); the `else` branch — an ALREADY-SAVED record with a pending edit,
 * exactly this scenario — opened the line-creation UI straight away.
 *
 * CP-2 (QA test plan, Jira comment 145306): change currency EUR→USD on a
 * saved sales order, click "Añadir líneas" without manually saving, and
 * assert the header PATCH (carrying the new currency) fires and completes
 * BEFORE the line-creation UI opens.
 *
 * Sequencing is asserted with real timestamps captured on the PATCH route
 * handler (Node-side clock), the same technique as
 * `organization-save.mocked.spec.js`'s non-overlap assertion — not DOM-timing
 * polling, which would be flaky in either direction.
 *
 * Mock mode only. Routes are installed AFTER login() so they win over the
 * generic /sws/** catch-all login() seeds (Playwright LIFO route matching).
 * See docs/e2e-testing-guide.md for the two-route-per-endpoint convention
 * (`word/**` for sub-paths, `word**` for the bare/query-string case).
 */

const ORDER_ID = 'so-etp5147-001';

const CURRENCY_EUR = { id: '102', isoCode: 'EUR', rate: 1.0 };
const CURRENCY_USD = { id: '100', isoCode: 'USD', rate: 1.15 };
const CURRENCY_OPTIONS = [CURRENCY_EUR, CURRENCY_USD];

const ORDER = {
  id: ORDER_ID,
  documentNo: 'SO-ETP5147-001',
  documentStatus: 'DR',
  'documentStatus$_identifier': 'Borrador',
  currency: CURRENCY_EUR.id,
  'currency$_identifier': CURRENCY_EUR.isoCode,
  eTGOCurrencyRate: 1.0,
  orderDate: '2026-01-15',
  grandTotalAmount: 0,
  summedLineAmount: 0,
  'businessPartner$_identifier': 'Test BP',
  businessPartner: 'bp-001',
  partnerAddress: 'addr-001',
  'partnerAddress$_identifier': 'Test Address',
  priceList: 'pl-001',
  'priceList$_identifier': 'Standard Sales',
  paymentTerms: 'pt-001',
  'paymentTerms$_identifier': '30 days',
  warehouse: 'wh-001',
  'warehouse$_identifier': 'Main Warehouse',
  processed: false,
};

/**
 * Installs every route the sales-order detail page needs for this flow:
 * currency options (fetched with a `?date=…&organization=…` query, hence the
 * trailing `currencyOptions**` glob) + session, plus the header GET/PATCH and
 * an empty lines list. A currency change no longer queries
 * validate-exchange-rate, so that endpoint is not mocked.
 *
 * `patchDelayMs` holds the header PATCH open for that long — the same trick
 * `organization-save.mocked.spec.js` uses to make sequencing observable: a
 * PATCH that resolves instantly can't prove "the line UI opened AFTER the
 * save finished" versus "the line UI opened without ever waiting".
 *
 * @returns {{ patches: Array<{ body: any, startedAt: number, finishedAt: number }> }}
 */
async function installOrderMocks(page, { patchDelayMs = 0 } = {}) {
  const journal = { patches: [] };

  await page.route(`**/sws/neo/sales-order/header/${ORDER_ID}/action/currencyOptions**`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: CURRENCY_OPTIONS } }),
    });
  });

  await page.route(`**/sws/neo/session`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ currencyCode: CURRENCY_EUR.isoCode, currencyId: CURRENCY_EUR.id }),
    });
  });

  await page.route(`**/sws/neo/sales-order/header/${ORDER_ID}`, async (route) => {
    const method = route.request().method();
    if (method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [ORDER] } }),
      });
      return;
    }
    if (method === 'PATCH') {
      const startedAt = Date.now();
      let body = null;
      try {
        body = JSON.parse(route.request().postData() ?? 'null');
      } catch {
        // Surfaced as a `null` body assertion below rather than an
        // unrelated "route was not handled" Playwright error.
      }
      if (patchDelayMs > 0) {
        await new Promise((resolve) => { setTimeout(resolve, patchDelayMs); });
      }
      const finishedAt = Date.now();
      journal.patches.push({ body, startedAt, finishedAt });
      const updatedCurrency = CURRENCY_OPTIONS.find(c => c.id === body?.currency);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          response: {
            data: [{
              ...ORDER,
              ...body,
              'currency$_identifier': updatedCurrency?.isoCode ?? ORDER['currency$_identifier'],
            }],
          },
        }),
      });
      return;
    }
    route.fallback();
  });

  await page.route(`**/sws/neo/sales-order/header`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: [ORDER], totalRows: 1 } }),
    });
  });

  // No saved lines yet — the "Añadir líneas" trigger under test is the
  // LinesEmptyState button (`action-add-lines-empty-state`), which only
  // renders while the lines table is empty.
  await page.route(`**/sws/neo/sales-order/lines{/**,}**`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: [], totalRows: 0 } }),
    });
  });

  return journal;
}

async function waitForDetailView(page) {
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await expect(page.getByTestId('detail-view')).toBeVisible({ timeout: 10_000 });
}

/** Changes the header currency via CurrencyRatePicker's dropdown, without saving. */
async function changeCurrencyToUsd(page) {
  const currencyField = page.getByTestId('field-currency');
  const trigger = currencyField.getByTestId('currency-rate-trigger');
  await expect(trigger).toBeVisible({ timeout: 8_000 });
  await expect(trigger).toContainText('EUR');

  await trigger.click();
  const usdOption = page.getByRole('option', { name: /USD/ }).last();
  await expect(usdOption).toBeVisible({ timeout: 5_000 });
  await usdOption.click();

  await expect(trigger).toContainText('USD', { timeout: 5_000 });
}

test.describe('Sales Order — auto-save before "Añadir líneas"', () => {
  test('dirty currency + "Añadir líneas": header PATCH (new currency) completes BEFORE the line UI opens', async ({ page }) => {
    const journal = await installOrderMocks(page, { patchDelayMs: 500 });

    await page.goto(`/sales-order/${ORDER_ID}`);
    await waitForDetailView(page);

    await changeCurrencyToUsd(page);

    // Not saved yet — the header edit is still only in local (editing) state.
    expect(journal.patches).toHaveLength(0);

    const addLineTrigger = page.getByTestId('action-add-lines-empty-state');
    await expect(addLineTrigger).toBeVisible({ timeout: 8_000 });
    await addLineTrigger.click();

    // This is the bug: without the ETP-5147 fix, handleAddLineClick never
    // calls handleSave on an already-saved record's dirty header, so no
    // PATCH is ever sent here and this poll times out.
    await expect.poll(() => journal.patches.length, {
      timeout: 8_000,
      message: 'Expected the header to auto-save (PATCH) before the line UI opened, but no PATCH was ever sent — the dirty header edit (currency EUR→USD) was silently discarded.',
    }).toBeGreaterThan(0);

    const patch = journal.patches[0];
    expect(patch.body?.currency, `PATCH body: ${JSON.stringify(patch.body)}`).toBe(CURRENCY_USD.id);

    // The line-creation UI (inline add row) must only open once the header
    // save has actually finished — never before, and never without saving.
    const inlineAddRow = page.getByTestId('inline-add-row');
    await expect(inlineAddRow).toBeVisible({ timeout: 8_000 });
    const openedAt = Date.now();
    expect(
      openedAt,
      `The line UI opened at +${openedAt - patch.startedAt}ms, but the header PATCH only finished at +${patch.finishedAt - patch.startedAt}ms — the line UI must not open before the auto-save completes.`,
    ).toBeGreaterThanOrEqual(patch.finishedAt);
  });
});
