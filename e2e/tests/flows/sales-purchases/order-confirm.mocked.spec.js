// @covers artifacts/sales-order/custom/OrderCreateInvoice.jsx
// @covers artifacts/purchase-order/custom/PurchaseOrderActions.jsx
// @covers tools/app-shell/src/components/contract-ui/ConfirmResultModal.jsx
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';
import { installHeaderConfirmMock } from '../../helpers/confirmMocks.js';

/**
 * Order confirm modal — sales and purchase orders (mocked).
 *
 * One parametrized spec for both windows: `OrderCreateInvoice.jsx` (sales) and
 * `PurchaseOrderActions.jsx` (purchase) run the same confirm flow — `documentAction=CO`, then
 * an independent document step (shipment / goods receipt) and an independent invoice step —
 * and render the same `ConfirmResultModal`. Each case in `ORDER_CONFIRM_CASES` keeps its own
 * fixture (ids, documents, action names, messages, locators); the tests are written once.
 *
 * Three behaviours are guarded, for both windows:
 *
 *  1. Idempotency (ETP-3893, ETP-5063). A retry after a failed sub-action re-runs only the step
 *     that failed and never calls `documentAction=CO` again (the order is already `CO`, the
 *     backend would answer @AlreadyPosted@). The two steps run INDEPENDENTLY: a failure in one
 *     must not prevent the other from being attempted, and the modal aggregates the errors.
 *     Confirming with neither document ticked shows a toast, never the blocking result modal,
 *     and refreshes the header.
 *  2. The retry carries the current optimistic-locking token. `updated` is a per-record token
 *     that `apiFetch` injects into every PATCH from a client-side cache refreshed only from CRUD
 *     responses. Process actions move the row on the server without refreshing that cache, and
 *     `handleConfirm` starts every attempt with `onSave()` (an unconditional PATCH), so the retry
 *     used to be refused 409 `stale_record` forever and the user was told another person had
 *     edited their own order. ETP-5255 fixed both modals; these tests guard that fix.
 *  3. The retry skips the steps that already succeeded (no second confirm, no second invoice).
 *
 * Two fake backends, written once each, because they prove different things: the step counter
 * (idempotency) counts calls and fails a step once; the versioned server (stale token) checks
 * AND advances `updated` in one step, the way a real transaction does. Advancing it after
 * holding the response open would report 200/200 for the very interleaving it exists to catch.
 *
 * Mock mode only — routes are installed AFTER `login()` so they win over its generic `/sws/**`
 * catch-all (Playwright matches routes in reverse registration order).
 *
 * Non-matching methods use route.fallback(), NOT route.continue(): continue() sends the request
 * to the real network, so a request the handlers do not model reached the live backend with the
 * fake E2E token and came back 401. Since ETP-5022 a 401 routes to the login screen, which
 * logged the test out and blanked the page. fallback() defers to login()'s /sws/** catch-all.
 *
 * Route globs: two routes per entity, never one. A glob ending in a bare `word**` does NOT cross
 * a `/`, so `…/header**` alone matches neither `/header/<id>` nor `/header/<id>/action/<name>`;
 * those requests would fall through to `login()`'s catch-all, which answers every POST and PATCH
 * with a synthetic success, leaving the journal empty. See docs/e2e-testing-guide.md
 * § "Gotcha: a route pattern ending in a bare `word**`".
 *
 * Run with (the dev server must NOT be in `VITE_MOCK` mode — see docs/e2e-testing-guide.md
 * § "Gotcha: `VITE_MOCK=true` silently bypasses `page.route()` mocks"):
 *   cd e2e && npx playwright test tests/flows/sales-purchases/order-confirm.mocked.spec.js \
 *     --project=mocked
 *
 * Companion source-level test: artifacts/sales-order/custom/__tests__/OrderCreateInvoice.test.js
 */

// ── Cases ───────────────────────────────────────────────────────────────────────────────

/**
 * `bothStepsFailRetry`: the "both steps fail" test exists for sales only. ETP-3908 removed the
 * purchase variant because of behaviour specific to the mocked environment
 * (docs/generated-custom-windows/purchase-order.md). follow-up: Decide whether the
 * both-steps-fail confirm retry should also run for purchase orders.
 *
 * `answersListInvoices`: the sales stale-token server answers `GET …/action/listInvoices` (the
 * CO effect's invoice lookup) with an empty list; the purchase server never had that branch.
 *
 * `actionDataShape`: the sales modal reads `doc?.id` straight off `response.data` (an object);
 * the purchase modal unwraps an array.
 */
const ORDER_CONFIRM_CASES = [
  {
    title: 'Sales order',
    spec: 'sales-order',
    openEvent: 'sales-order:open-confirm-modal',
    docLabel: 'shipment',
    docStep: 'createShipment',
    invoiceStep: 'createDraftInvoice',
    bothStepsFailRetry: true,
    answersListInvoices: true,
    actionDataShape: 'object',
    idem: {
      orderId: 'idem-mock-order-001',
      docId: 'idem-mock-shipment-001',
      invoiceId: 'idem-mock-invoice-001',
      docNo: 'SHIP-001',
      invoiceNo: 'INV-001',
      total: 100,
      header: {
        id: 'idem-mock-order-001',
        documentNo: '1000999',
        documentStatus: 'DR',
        'documentStatus$_identifier': 'Borrador',
        grandTotalAmount: 100,
        summedLineAmount: 100,
        totalLines: 100,
        'businessPartner$_identifier': 'Test BP',
        'currency$_identifier': 'EUR',
      },
      line: {
        id: 'line-001',
        product: 'prod-1',
        'product$_identifier': 'Test Product',
        orderedQuantity: 1,
        listPrice: 100,
        lineGrossAmount: 100,
      },
      noDocHeader: {
        id: 'idem-mock-order-nodoc-001',
        documentNo: '1001999',
        documentStatus: 'DR',
        'documentStatus$_identifier': 'Borrador',
        grandTotalAmount: 80,
        summedLineAmount: 80,
        totalLines: 80,
        'businessPartner$_identifier': 'Test BP No Doc',
        'currency$_identifier': 'EUR',
      },
      docCard: (page) => page.getByText(/Crear albarán|Create shipment/i).first(),
      invoiceCard: (page) => page.getByText(/Crear factura|Create invoice/i).first(),
      confirmButton: (page) => page
        .getByRole('button')
        .filter({ hasText: /Confirmar.*albarán.*factura|Confirm.*shipment.*invoice|Confirmar \+|Confirm \+/i })
        .first(),
      // No stable data-testid on this modal's confirm-only button. Its name also pins the
      // `soConfirmActionOnly` label ("Confirmar pedido").
      noDocConfirmButton: (page) => page.getByRole('button', { name: 'Confirmar pedido', exact: true }),
      confirmedToast: 'Pedido confirmado',
    },
    stale: {
      orderId: 'so-sf-stale-1',
      order: {
        id: 'so-sf-stale-1',
        documentNo: 'SO/E2E-0001',
        documentStatus: 'DR',
        processed: false,
        orderDate: '2026-09-01',
        businessPartner: 'so-sf-bp-1',
        'businessPartner$_identifier': 'Cliente E2E, S.L.',
        partnerAddress: 'so-sf-loc-1',
        'partnerAddress$_identifier': 'Calle Falsa 123 - 28001 - Madrid',
        warehouse: 'so-sf-wh-1',
        'warehouse$_identifier': 'Almacén E2E',
        paymentTerms: 'so-sf-pt-1',
        'paymentTerms$_identifier': '30 días',
        paymentMethod: 'so-sf-pm-1',
        'paymentMethod$_identifier': 'Transferencia',
        priceList: 'so-sf-pl-1',
        'priceList$_identifier': 'Tarifa venta E2E',
        currency: 'so-sf-cur-1',
        'currency$_identifier': 'EUR',
        summedLineAmount: 1000,
        grandTotalAmount: 1210,
        etgoTotalDiscount: 0,
      },
      line: {
        id: 'so-sf-line-1',
        lineNo: 10,
        product: 'so-sf-prod-1',
        'product$_identifier': 'Servicio de mantenimiento E2E',
        orderedQuantity: 1,
        deliveredQuantity: 0,
        invoicedQuantity: 0,
        netUnitPrice: 1000,
        lineNetAmount: 1000,
        'currency$_identifier': 'EUR',
      },
      docError: 'Service products cannot be included in a shipment',
      invoicePayload: { id: 'so-sf-invoice-1', documentNo: 'FV/E2E-0001', grandTotalAmount: 1210 },
      dirtyField: 'orderDate',
      invoiceWord: 'sales invoice',
      confirmButton: (page) => page.getByTestId('sales-order-confirm-submit'),
      docCard: (page) => page.getByTestId('sales-order-confirm-shipment-card'),
      invoiceCard: (page) => page.getByTestId('sales-order-confirm-invoice-card'),
    },
  },
  {
    title: 'Purchase order',
    spec: 'purchase-order',
    openEvent: 'purchase-order:open-confirm-modal',
    docLabel: 'receipt',
    docStep: 'createGoodsReceipt',
    invoiceStep: 'createPurchaseInvoice',
    bothStepsFailRetry: false,
    answersListInvoices: false,
    actionDataShape: 'array',
    idem: {
      orderId: 'idem-mock-po-001',
      docId: 'idem-mock-receipt-001',
      invoiceId: 'idem-mock-pinvoice-001',
      docNo: 'REC-001',
      invoiceNo: 'PINV-001',
      total: 200,
      header: {
        id: 'idem-mock-po-001',
        documentNo: '2000999',
        documentStatus: 'DR',
        'documentStatus$_identifier': 'Borrador',
        grandTotalAmount: 200,
        summedLineAmount: 200,
        totalLines: 200,
        'businessPartner$_identifier': 'Test Vendor',
        'currency$_identifier': 'EUR',
      },
      line: {
        id: 'po-line-001',
        product: 'prod-1',
        'product$_identifier': 'Test Product',
        orderedQuantity: 2,
        listPrice: 100,
        lineGrossAmount: 200,
      },
      noDocHeader: {
        id: 'idem-mock-po-nodoc-001',
        documentNo: '2001999',
        documentStatus: 'DR',
        'documentStatus$_identifier': 'Borrador',
        grandTotalAmount: 150,
        summedLineAmount: 150,
        totalLines: 150,
        'businessPartner$_identifier': 'Test Vendor No Doc',
        'currency$_identifier': 'EUR',
      },
      docCard: (page) => page.getByText(/Crear albarán|Crear recepción|Create receipt/i).first(),
      invoiceCard: (page) => page.getByText(/Crear factura|Create invoice/i).first(),
      confirmButton: (page) => page.getByTestId('action-confirm-modal'),
      noDocConfirmButton: (page) => page.getByTestId('action-confirm-modal'),
      confirmedToast: 'Pedido de compra confirmado',
    },
    stale: {
      orderId: 'po-sf-stale-1',
      order: {
        id: 'po-sf-stale-1',
        documentNo: 'PO/E2E-0001',
        documentStatus: 'DR',
        processed: false,
        orderDate: '2026-09-01',
        scheduledDeliveryDate: '2026-09-15',
        businessPartner: 'po-sf-bp-1',
        'businessPartner$_identifier': 'Proveedor E2E, S.L.',
        partnerAddress: 'po-sf-loc-1',
        'partnerAddress$_identifier': 'Calle Falsa 123 - 28001 - Madrid',
        warehouse: 'po-sf-wh-1',
        'warehouse$_identifier': 'Almacén E2E',
        paymentTerms: 'po-sf-pt-1',
        'paymentTerms$_identifier': '30 días',
        paymentMethod: 'po-sf-pm-1',
        'paymentMethod$_identifier': 'Transferencia',
        priceList: 'po-sf-pl-1',
        'priceList$_identifier': 'Tarifa compra E2E',
        currency: 'po-sf-cur-1',
        'currency$_identifier': 'EUR',
        summedLineAmount: 1000,
        grandTotalAmount: 1210,
        etgoTotalDiscount: 0,
      },
      line: {
        id: 'po-sf-line-1',
        lineNo: 10,
        product: 'po-sf-prod-1',
        'product$_identifier': 'Servicio de mantenimiento E2E',
        orderedQuantity: 1,
        deliveredQuantity: 0,
        netUnitPrice: 1000,
        lineNetAmount: 1000,
        'currency$_identifier': 'EUR',
      },
      docError: 'Service products cannot be included in a goods receipt',
      invoicePayload: { id: 'po-sf-invoice-1', documentNo: 'FC/E2E-0001', grandTotalAmount: 1210 },
      dirtyField: 'scheduledDeliveryDate',
      invoiceWord: 'purchase invoice',
      confirmButton: (page) => page.getByTestId('action-confirm-modal'),
      // These were regex-on-translated-label until ETP-5255 gave `PoCheckboxCard` a `testId`
      // prop it actually applies. Locale-independent now.
      docCard: (page) => page.getByTestId('purchase-order-confirm-receipt-card'),
      invoiceCard: (page) => page.getByTestId('purchase-order-confirm-invoice-card'),
    },
  },
];

const jsonOk = (data) => JSON.stringify({ response: { data } });

// ── Idempotency harness (step counter) ──────────────────────────────────────────────────

/**
 * Fine-grained mocks for the confirm flow on top of the generic /sws/** mock that login()
 * seeds. `state` lets the test toggle which step fails between attempts (each fails once, then
 * succeeds on retry) and counts how many times each endpoint was hit.
 */
async function installStepCounterMocks(page, cfg, state) {
  const { spec, idem } = cfg;
  // Header GET/PATCH — shared helper (see confirmMocks.js for the ETP-4468 rationale on why the
  // PATCH/PUT echo is required to keep ConfirmModal mounted through save-before-confirm).
  await installHeaderConfirmMock(page, { spec, recordId: idem.orderId, record: idem.header });

  // Lines GET — one line, so the modal computes a non-empty count
  await page.route(`**/sws/neo/${spec}/lines{/**,}**`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({ status: 200, contentType: 'application/json', body: jsonOk([idem.line]) });
  });

  const actionUrl = (name) => `**/sws/neo/${spec}/header/${idem.orderId}/action/${name}`;

  // Step 1 — documentAction=CO
  await page.route(actionUrl('documentAction'), async (route) => {
    state.calls.documentAction += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: jsonOk({ id: idem.orderId, documentNo: idem.header.documentNo, documentStatus: 'CO' }),
    });
  });

  // Steps 2 and 3 — the document and the invoice, each failing once when asked to
  const stepRoute = (name, counter, failKey, failMessage, doc) => page.route(actionUrl(name), async (route) => {
    state.calls[counter] += 1;
    if (state.failNext[failKey]) {
      state.failNext[failKey] = false; // fail once, succeed on retry
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ response: { message: failMessage } }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: jsonOk({ id: doc.id, documentNo: doc.documentNo, grandTotalAmount: idem.total }),
    });
  });

  await stepRoute(cfg.docStep, 'doc', 'doc', `simulated ${cfg.docLabel} failure`,
    { id: idem.docId, documentNo: idem.docNo });
  await stepRoute(cfg.invoiceStep, 'invoice', 'invoice', 'simulated invoice failure',
    { id: idem.invoiceId, documentNo: idem.invoiceNo });
}

/**
 * Open the ConfirmModal on the rendered detail page. The modal is opened with the same custom
 * event the topbar dispatches, which avoids depending on a selector for the topbar button. The
 * dispatch is retried because the listener is registered in a useEffect (after paint).
 */
async function openConfirmModal(page, cfg, firstVisible) {
  await expect(page.getByTestId('detail-view')).toBeVisible({ timeout: 8_000 });
  for (let attempt = 0; attempt < 5; attempt++) {
    await page.evaluate((eventName) => {
      window.dispatchEvent(new CustomEvent(eventName));
    }, cfg.openEvent);
    try {
      await expect(firstVisible).toBeVisible({ timeout: 1000 });
      break;
    } catch (e) {
      if (attempt === 4) throw e;
    }
  }
}

/** Open the modal and tick both the document and the invoice card. */
async function openConfirmAndTickBoth(page, cfg) {
  const docCard = cfg.idem.docCard(page);
  await openConfirmModal(page, cfg, docCard);

  const invoiceCard = cfg.idem.invoiceCard(page);
  await expect(invoiceCard).toBeVisible();

  await docCard.click();
  await invoiceCard.click();
}

async function startIdempotencyFlow(page, cfg, failNext) {
  const state = {
    calls: { documentAction: 0, doc: 0, invoice: 0 },
    failNext,
  };
  await installStepCounterMocks(page, cfg, state);

  await page.goto(`/${cfg.spec}/${cfg.idem.orderId}`);
  await page.waitForLoadState('domcontentloaded');

  await openConfirmAndTickBoth(page, cfg);
  await cfg.idem.confirmButton(page).click();
  return state;
}

// ── Stale-token harness (versioned server) ──────────────────────────────────────────────

/**
 * Installs the header + lines routes of the case and returns the journal the tests assert on.
 *
 * @param {import('@playwright/test').Page} page
 */
async function installVersionedOrderMock(page, cfg) {
  const { spec, stale } = cfg;
  /**
   * @type {{
   *   writes: Array<{sentUpdated: any, serverTokenAtArrival: string, status: number,
   *                  accepted: boolean, fields: string[], at: number}>,
   *   actions: Array<{name: string, status: number, serverTokenBefore: string,
   *                   serverTokenAfter: string, at: number}>,
   *   headerReads: number,
   * }}
   */
  const journal = { writes: [], actions: [], headerReads: 0 };

  // Server-side state. `version` is the record's optimistic-locking generation; every accepted
  // write AND every accepted process action moves it on, which is the entire point: the action
  // is a write the client never learns the new token of.
  let version = 1;
  let order = { ...stale.order, updated: 'T1' };
  const advance = () => {
    version += 1;
    order = { ...order, updated: `T${version}` };
    return order.updated;
  };

  const headerHandler = async (route) => {
    const request = route.request();
    const url = request.url();
    const method = request.method();

    // Non-record sub-routes (callout, defaults, selector lookups) are not the traffic under
    // test — let `login()`'s stub answer them, and keep them out of the `/header/<id>` regex
    // below, which would otherwise read "callout" as a record id.
    if (/\/header\/(callout|defaults)\b/.test(url) || /\/header\/selectors\//.test(url)) {
      await route.fallback();
      return;
    }

    const actionMatch = url.match(/\/header\/[^/?]+\/action\/([^/?]+)/);

    // `listInvoices` is a GET on an `/action/` path — the CO effect's invoice lookup, not a
    // record read. Answered explicitly so the `/header/<id>` detail branch below cannot hand
    // it the order record and have it parsed as an invoice list.
    if (cfg.answersListInvoices && actionMatch && actionMatch[1] === 'listInvoices') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: jsonOk([]) });
      return;
    }

    if (method === 'POST' && actionMatch) {
      const name = actionMatch[1];
      const serverTokenBefore = order.updated;

      // The document failure the user reported. A failed action rolls back, so it must NOT
      // advance the token — the staleness has to come from the steps that succeeded.
      if (name === cfg.docStep) {
        journal.actions.push({
          name, status: 500, serverTokenBefore, serverTokenAfter: order.updated, at: Date.now(),
        });
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { message: stale.docError } }),
        });
        return;
      }

      // `docAction: 'CO'` flips documentStatus and recalculates the totals — the row really is
      // rewritten, so `updated` really does advance. Nothing tells the client.
      if (name === 'documentAction') {
        order = { ...order, documentStatus: 'CO' };
      }
      const serverTokenAfter = advance();
      journal.actions.push({ name, status: 200, serverTokenBefore, serverTokenAfter, at: Date.now() });

      const payload = name === cfg.invoiceStep ? stale.invoicePayload : { ...order };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: jsonOk(cfg.actionDataShape === 'object' ? payload : [payload]),
      });
      return;
    }

    if (method === 'GET') {
      const isDetail = /\/header\/[^/?]+/.test(url);
      if (isDetail) journal.headerReads += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          isDetail
            ? { response: { data: [order] } }
            : { response: { data: [order], totalRows: 1 } },
        ),
      });
      return;
    }

    if (method === 'PATCH' && /\/header\/[^/?]+/.test(url)) {
      let body = null;
      try {
        body = JSON.parse(request.postData() ?? 'null');
      } catch {
        // A non-JSON body must surface in the assertions as `null`, not as an exception inside
        // the route handler (Playwright reports that as an unrelated "route was not handled").
      }
      const sentUpdated = body?.updated ?? null;
      const serverTokenAtArrival = order.updated;
      const fields = Object.keys(body ?? {}).filter((k) => k !== 'updated');

      // Check-and-advance in ONE step, before anything can await — a real transaction does
      // both under the same lock.
      if (sentUpdated !== serverTokenAtArrival) {
        journal.writes.push({
          sentUpdated, serverTokenAtArrival, status: 409, accepted: false, fields, at: Date.now(),
        });
        // The real shape from NeoCrudHandler#buildStaleRecordResponse — the client keys the
        // conflict dialog off `body.error === 'stale_record'` (a STRING), never off the 409
        // status alone, because a duplicate-key rejection is also a 409 with the opposite
        // remedy. A `{error:{message:'stale_record'}}` body would silently degrade to a plain
        // error toast and the dialog assertion would pass for the wrong reason.
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            status: 409,
            error: 'stale_record',
            message: 'The record you are saving has already been changed by another user',
            detail: 'This record was modified by someone else after you read it.',
            hint: "Re-read the record to get the current values and the fresh 'updated'.",
          }),
        });
        return;
      }

      order = { ...order, ...(body ?? {}) };
      advance();
      journal.writes.push({
        sentUpdated, serverTokenAtArrival, status: 200, accepted: true, fields, at: Date.now(),
      });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: jsonOk([order]),
      });
      return;
    }

    await route.fallback();
  };

  await page.route(`**/sws/neo/${spec}/header/**`, headerHandler);
  await page.route(`**/sws/neo/${spec}/header**`, headerHandler);

  const linesHandler = async (route) => {
    const request = route.request();
    const url = request.url();
    if (/\/lines\/selectors\//.test(url) || /\/lines\/(callout|defaults)\b/.test(url)) {
      await route.fallback();
      return;
    }
    if (request.method() !== 'GET') {
      await route.fallback();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: [stale.line], totalRows: 1 } }),
    });
  };

  await page.route(`**/sws/neo/${spec}/lines/**`, linesHandler);
  await page.route(`**/sws/neo/${spec}/lines**`, linesHandler);

  /** The token the fake server holds right now, read from inside the browser-side closure. */
  journal.currentServerToken = () => order.updated;

  return journal;
}

// ── Diagnostics ─────────────────────────────────────────────────────────────────────────

const describeJournal = (journal) => JSON.stringify(
  {
    serverTokenNow: journal.currentServerToken(),
    headerRecordReads: journal.headerReads,
    writes: journal.writes.map((w) => ({
      'PATCH sent updated': w.sentUpdated,
      'server held': w.serverTokenAtArrival,
      status: w.status,
      fields: w.fields,
    })),
    actions: journal.actions.map((a) => ({
      action: a.name,
      status: a.status,
      'token before': a.serverTokenBefore,
      'token after': a.serverTokenAfter,
    })),
  },
  null,
  2,
);

const actionsNamed = (journal, name) => journal.actions.filter((a) => a.name === name);

// ── Stale-token page helpers ────────────────────────────────────────────────────────────

async function openOrderDetail(page, cfg) {
  await login(page);
  const journal = await installVersionedOrderMock(page, cfg);
  await page.goto(`/${cfg.spec}/${cfg.stale.orderId}`);
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await expect(page.getByTestId('detail-view')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('detail-view')).toHaveAttribute('data-doc-status', 'DR');
  return journal;
}

/**
 * Dirties the header the way the user does: edit a field, then confirm without saving first
 * (the flow ETP-4468 exists for). The edited field is the header's date input (`DateField`,
 * a masked text input), so the value is typed in the locale's own pattern; `05/10/2026` is
 * valid under both `dd/mm` (es_ES, the mock-mode default) and `mm/dd` (en_US), and either
 * reading differs from the seeded date — which is all "dirty" requires.
 *
 * The Save-draft button is `disabled={… || !isDirty || …}`, so its enabling is a direct read of
 * `isDirty` and the only honest proof the edit landed.
 */
async function dirtyTheHeader(page, cfg) {
  const dateField = page.getByTestId(`field-${cfg.stale.dirtyField}`);
  await expect(dateField).toBeEnabled();
  await dateField.fill('05/10/2026');
  await dateField.press('Enter');
  await expect(
    page.getByTestId('action-save-draft'),
    'The header edit did not register as dirty, so no save-before-confirm PATCH would be '
    + 'issued and the reproduction would not be the user\'s flow. Check the DateField locale '
    + 'pattern before blaming the token.',
  ).toBeEnabled({ timeout: 10_000 });
}

/**
 * Runs the reported flow up to the point where the modal sits on the document error, and
 * asserts each precondition on the way: a red assertion here means the harness broke, not that
 * the defect changed.
 */
async function confirmOnceAndFail(page, cfg, journal) {
  const { stale } = cfg;
  await dirtyTheHeader(page, cfg);

  // The draftMode Confirm button. It runs `maybeSaveBeforeConfirm` (PATCH #1) and only then
  // dispatches the open-confirm-modal event.
  await page.getByTestId('action-save').click();

  const confirmButton = stale.confirmButton(page);
  await expect(confirmButton).toBeVisible({ timeout: 15_000 });

  await expect
    .poll(() => journal.writes.length, { timeout: 15_000, message: 'expected the save-before-confirm PATCH' })
    .toBe(1);
  expect(
    journal.writes[0].status,
    `The save-before-confirm PATCH was refused, so the flow never reached the actions and the `
    + `retry under test cannot be reproduced. Journal: ${describeJournal(journal)}`,
  ).toBe(200);

  await stale.docCard(page).click();
  await stale.invoiceCard(page).click();
  await confirmButton.click();

  // First attempt: PATCH #2 (accepted) → documentAction CO (accepted, token advances) →
  // document step (500) → invoice step (accepted, token advances again).
  await expect
    .poll(() => actionsNamed(journal, cfg.docStep).length, {
      timeout: 25_000,
      message: `expected the ${cfg.docLabel} POST of the first attempt`,
    })
    .toBe(1);
  await expect
    .poll(() => actionsNamed(journal, cfg.invoiceStep).length, { timeout: 15_000 })
    .toBe(1);

  expect(
    actionsNamed(journal, 'documentAction').map((a) => a.status),
    `The order was not confirmed on the first attempt, so the later retry is not the flow under `
    + `test. Journal: ${describeJournal(journal)}`,
  ).toEqual([200]);

  // The modal must still be open on the document error — that is what the user retries from.
  await expect(page.getByText(stale.docError)).toBeVisible({ timeout: 10_000 });
  await expect(confirmButton).toBeEnabled({ timeout: 10_000 });

  return confirmButton;
}

// ── Tests ───────────────────────────────────────────────────────────────────────────────

for (const cfg of ORDER_CONFIRM_CASES) {
  const { idem, stale, docLabel } = cfg;

  test.describe(`${cfg.title} confirm — idempotency`, () => {
    test.beforeEach(async ({ page }) => {
      await login(page);
    });

    test(`${docLabel} succeeds, invoice fails — retry only re-runs the invoice step`, async ({ page }) => {
      const state = await startIdempotencyFlow(page, cfg, { doc: false, invoice: true });

      // First attempt: documentAction + document step + (failed) invoice step
      await expect(page.getByText(/simulated invoice failure/i)).toBeVisible({ timeout: 5000 });
      expect(state.calls.documentAction).toBe(1);
      expect(state.calls.doc).toBe(1);
      expect(state.calls.invoice).toBe(1);

      // The document card must now show the locked state
      await expect(page.getByText(/Ya creado|Already created/i)).toBeVisible();

      // Retry — invoice mock now succeeds
      await idem.confirmButton(page).click();

      // Wait on the result popup's own title (scoped by test id), NOT on loose page text — the
      // still-open ConfirmModal's static content (title "Confirmar pedido #X" + the "Una vez
      // confirmado..." warning banner) could otherwise match before the retry's invoice request
      // actually completes. Two documents → the plural title.
      await expect(page.getByTestId('confirm-result-title')).toHaveText(/Documentos creados|Documents created/i, { timeout: 5000 });

      // CRITICAL: documentAction and the document step must NOT have been called again
      expect(state.calls.documentAction).toBe(1);
      expect(state.calls.doc).toBe(1);
      expect(state.calls.invoice).toBe(2);

      // Both documents must show in the result modal
      await expect(page.getByText(idem.docNo)).toBeVisible();
      await expect(page.getByText(idem.invoiceNo)).toBeVisible();
    });

    test(`invoice succeeds, ${docLabel} fails — retry only re-runs the ${docLabel} step`, async ({ page }) => {
      const state = await startIdempotencyFlow(page, cfg, { doc: true, invoice: false });

      // First attempt: documentAction + (failed) document step + (independent) invoice step.
      // The document failure must NOT block the invoice — both steps are independent.
      await expect(page.getByText(new RegExp(`simulated ${docLabel} failure`, 'i'))).toBeVisible({ timeout: 5000 });
      expect(state.calls.documentAction).toBe(1);
      expect(state.calls.doc).toBe(1);
      expect(state.calls.invoice).toBe(1);

      // Invoice succeeded silently in the same attempt — its card must now be locked
      await expect(page.getByText(/Ya creado|Already created/i)).toBeVisible();

      // Retry — the document mock now succeeds, invoice is locked and skipped by the
      // !invoiceResult guard
      await idem.confirmButton(page).click();

      await expect(page.getByTestId('confirm-result-title')).toHaveText(/Documentos creados|Documents created/i, { timeout: 5000 });

      // CRITICAL: documentAction must not be called again, the document step is retried,
      // invoice is NOT re-run
      expect(state.calls.documentAction).toBe(1);
      expect(state.calls.doc).toBe(2);
      expect(state.calls.invoice).toBe(1);

      // Both documents must show in the result modal
      await expect(page.getByText(idem.docNo)).toBeVisible();
      await expect(page.getByText(idem.invoiceNo)).toBeVisible();
    });

    if (cfg.bothStepsFailRetry) {
      test('both steps fail — both errors are surfaced together and both retry-able', async ({ page }) => {
        const state = await startIdempotencyFlow(page, cfg, { doc: true, invoice: true });

        // First attempt: both step 2 and step 3 must run and both must fail
        await expect(page.getByText(new RegExp(`simulated ${docLabel} failure`, 'i'))).toBeVisible({ timeout: 5000 });
        await expect(page.getByText(/simulated invoice failure/i)).toBeVisible();
        expect(state.calls.documentAction).toBe(1);
        expect(state.calls.doc).toBe(1);
        expect(state.calls.invoice).toBe(1);

        // Neither card should be locked — both must remain retry-able
        await expect(page.getByText(/Ya creado|Already created/i)).toHaveCount(0);

        // Retry — both mocks now succeed
        await idem.confirmButton(page).click();

        await expect(page.getByTestId('confirm-result-title')).toHaveText(/Documentos creados|Documents created/i, { timeout: 5000 });
        expect(state.calls.documentAction).toBe(1);
        expect(state.calls.doc).toBe(2);
        expect(state.calls.invoice).toBe(2);

        await expect(page.getByText(idem.docNo)).toBeVisible();
        await expect(page.getByText(idem.invoiceNo)).toBeVisible();
      });
    }
  });

  // ETP-5063 — confirming with no related document created must show a toast, never the
  // blocking ConfirmResultModal, and must still trigger a refresh.
  test.describe(`${cfg.title} confirm — without related documents`, () => {
    test.beforeEach(async ({ page }) => {
      await login(page);
    });

    test(`confirming with neither ${docLabel} nor invoice checked shows a toast (not the result modal) and refreshes the header`, async ({ page }) => {
      const noDoc = idem.noDocHeader;
      let headerGetCount = 0;
      page.on('request', (req) => {
        if (req.method() === 'GET' && req.url().includes(`/${cfg.spec}/header/${noDoc.id}`)) {
          headerGetCount += 1;
        }
      });

      await installHeaderConfirmMock(page, { spec: cfg.spec, recordId: noDoc.id, record: noDoc });

      await page.route(`**/sws/neo/${cfg.spec}/lines{/**,}**`, async (route) => {
        if (route.request().method() !== 'GET') return route.fallback();
        await route.fulfill({ status: 200, contentType: 'application/json', body: jsonOk([idem.line]) });
      });

      let documentActionCalls = 0;
      await page.route(
        `**/sws/neo/${cfg.spec}/header/${noDoc.id}/action/documentAction`,
        async (route) => {
          documentActionCalls += 1;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: jsonOk({ id: noDoc.id, documentNo: noDoc.documentNo, documentStatus: 'CO' }),
          });
        },
      );

      await page.goto(`/${cfg.spec}/${noDoc.id}`);
      await page.waitForLoadState('domcontentloaded');
      await expect(page.getByTestId('detail-view')).toBeVisible({ timeout: 8_000 });

      // Wait for the initial detail GET so the baseline count reflects only the page-load
      // fetch, not any confirm-triggered refetch.
      await expect.poll(() => headerGetCount, { timeout: 8_000 }).toBeGreaterThan(0);
      const countBeforeConfirm = headerGetCount;

      // Open the confirm modal WITHOUT ticking either checkbox.
      const confirmBtn = idem.noDocConfirmButton(page);
      await openConfirmModal(page, cfg, confirmBtn);

      await confirmBtn.click();

      // Wait for the async confirm flow to fully resolve (documentAction fetch + the ETP-5063
      // useEffect firing the toast) before asserting on its side effects — a synchronous check
      // right after click() would race the in-flight fetch and read stale counters.
      const successToast = page.locator('[data-type="success"]').first();
      await expect(successToast).toBeVisible({ timeout: 5_000 });

      // A success toast communicates the outcome, with the exact resolved confirmed-title text.
      await expect(successToast).toContainText(idem.confirmedToast);

      // The old blocking ConfirmResultModal must NEVER appear — this is the bug fix.
      await expect(page.getByTestId('confirm-result-modal')).toHaveCount(0);
      expect(documentActionCalls).toBe(1);

      // onRefresh?.() actually ran — proven by a second header GET after confirm, not just by
      // the toast text being right.
      await expect.poll(() => headerGetCount, { timeout: 5_000 }).toBeGreaterThan(countBeforeConfirm);
    });
  });

  test.describe(`${cfg.title} confirm — retry after a failed sub-action`, () => {
    test('the retry PATCHes with the token the server currently holds, and is not refused as a stale record', async ({ page }) => {
      const journal = await openOrderDetail(page, cfg);
      const confirmButton = await confirmOnceAndFail(page, cfg, journal);

      const writesBeforeRetry = journal.writes.length;
      const serverTokenBeforeRetry = journal.currentServerToken();

      await confirmButton.click();

      await expect
        .poll(() => journal.writes.length, { timeout: 25_000, message: 'expected the retry PATCH' })
        .toBe(writesBeforeRetry + 1);

      const retry = journal.writes[journal.writes.length - 1];

      // ── The invariant ──
      // Two accepted process actions (documentAction CO, the invoice step) moved the row on
      // after the last CRUD write the client saw a response for. The retry's PATCH must carry
      // the token those actions left behind.
      expect(
        retry.sentUpdated,
        `The confirm retry PATCHed /${cfg.spec}/header/${stale.orderId} with \`updated: `
        + `${retry.sentUpdated}\`, but the server holds \`${serverTokenBeforeRetry}\`. The order's `
        + `own process actions moved the token on `
        + `(${journal.actions.filter((a) => a.status === 200).map((a) => `${a.name}: ${a.serverTokenBefore}→${a.serverTokenAfter}`).join(', ')}) `
        + `and nothing refreshed the version cache for the \`header\` bucket: ConfirmModal issues `
        + `the actions with a bare \`fetch\`, and \`entityFromPath\` would key an `
        + `\`/action/<name>\` response under the ACTION NAME anyway. So the retry is refused 409 `
        + `stale_record forever, and the user is told another person edited their own order. `
        + `Journal: ${describeJournal(journal)}`,
      ).toBe(serverTokenBeforeRetry);

      expect(
        retry.status,
        `The retry PATCH was refused with ${retry.status}. It must be accepted — nobody else `
        + `touched this record. Journal: ${describeJournal(journal)}`,
      ).toBe(200);

      // The user-visible half of the same defect: a concurrency dialog blaming another person
      // for a change the user's own confirm made.
      await expect(
        page.getByTestId('save-conflict-dialog'),
        'The "someone else edited this record" dialog came up after the user\'s own confirm. '
        + `Journal: ${describeJournal(journal)}`,
      ).toHaveCount(0);

      // And the retry must actually get as far as re-attempting the step that failed, instead
      // of aborting at the save with the save-before-confirm error.
      await expect
        .poll(() => actionsNamed(journal, cfg.docStep).length, {
          timeout: 20_000,
          message: `the retry must re-attempt the ${docLabel}, which is the step that failed`,
        })
        .toBe(2);
    });

    test('the retry skips the steps that already succeeded', async ({ page }) => {
      // The successful steps are latched in component state — it is what makes the modal show
      // "Crear factura / Ya creado" instead of confirming or invoicing the order twice.
      const journal = await openOrderDetail(page, cfg);
      const confirmButton = await confirmOnceAndFail(page, cfg, journal);

      const writesBeforeRetry = journal.writes.length;
      await confirmButton.click();
      await expect
        .poll(() => journal.writes.length, { timeout: 25_000 })
        .toBe(writesBeforeRetry + 1);

      // Give the retry room to issue anything else it was going to issue before concluding it
      // did not — a poll that has already reached its expected value proves nothing about what
      // arrives a tick later.
      await page.waitForTimeout(1_500);

      expect(
        actionsNamed(journal, 'documentAction').length,
        `The order was confirmed twice. \`docAction: 'CO'\` is not idempotent — the second one `
        + `answers @AlreadyPosted@. Journal: ${describeJournal(journal)}`,
      ).toBe(1);
      expect(
        actionsNamed(journal, cfg.invoiceStep).length,
        `A second ${stale.invoiceWord} was created for the same order. The first one succeeded `
        + `and is latched in \`invoiceResult\` — the modal shows it as "Ya creado". `
        + `Journal: ${describeJournal(journal)}`,
      ).toBe(1);
    });
  });
}
