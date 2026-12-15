// @covers tools/app-shell/src/components/contract-ui/BulkDocumentAction.jsx
// @covers tools/app-shell/src/components/contract-ui/RowQuickActions.jsx
// @covers tools/app-shell/src/components/contract-ui/ListView.jsx
// @covers tools/app-shell/src/windows/custom/shared/useRowConfirmAction.jsx
// @covers tools/app-shell/src/components/contract-ui/ConfirmResultModal.jsx
// @covers tools/app-shell/src/windows/custom/shared/buildReturnRowConfirmModal.jsx
// @covers tools/app-shell/src/components/contract-ui/ConfirmInOutModal.jsx
// @covers artifacts/matched-purchase-invoices/custom/MatchedInvoiceBulkActions.jsx
import { test, expect } from '../../helpers/test.js';
import { login, installNonAdminCapabilities } from '../../helpers/auth.js';
import { t } from '../../helpers/i18n.js';
import { buildRectifiableInvoicesPayload } from '../../helpers/rectifiable-invoices-mock.js';

/**
 * Return windows — the selection bar must offer Descontabilizar for a posted row (mocked).
 *
 * ETP-5378 QA follow-up, cases SEL-05 / SEL-06.
 *
 * <b>The defect.</b> On both "Albarán de devolución" windows (sales and purchase) a row that
 * was Completed AND "Contabilizado" offered <i>Descontabilizar</i> in the row-hover kebab,
 * but ticking that same row's checkbox produced a selection bar with only copy-link / print /
 * delete — no accounting action at all. Each window mounted exactly two `BulkDocumentAction`s,
 * `buildInOutActions` (Procesar) and `buildPostActions` (Contabilizar); the latter only fires
 * for a row that is `processed && !posted`, so on an already-posted row BOTH builders returned
 * `[]` and `BulkDocumentAction` rendered `null` each time. The kebab had had the action all
 * along, via `buildDocumentRowQuickActionsPostMenu({ includeUnpost: true })` in
 * `shared/ReturnWindowShell.jsx` — a grid-vs-selection asymmetry, not a missing feature.
 *
 * <b>Why this needs an E2E and not only the unit specs.</b> The per-window
 * `index.vitest.jsx` files assert that a third `BulkDocumentAction` is mounted with the
 * shared unpost helpers, but they stub the component itself — they cannot see the one thing
 * QA actually reported, which is what the BAR RENDERS. `BulkDocumentAction` returning `null`
 * on an empty action list is the behaviour under test, and it only happens for real inside
 * ListView's selection toolbar, against a real row payload.
 *
 * Parametrized over both windows because the same two-line omission existed in two
 * independent `index.jsx` files and had to be fixed twice — a single-window spec would report
 * the regression only half the time.
 *
 * <b>Selector notes</b> (each of these cost an iteration, do not "simplify" them):
 *   - The selection bar is `SelectionToolbar__620cbc`. There is no `selection-toolbar` testid.
 *   - `BulkDocumentAction` hardcodes `data-testid="Button__90fe6a"` on its trigger, so the
 *     per-window `data-testid` the window passes never reaches the DOM and cannot be used to
 *     tell the three instances apart. The buttons are matched by their visible label instead,
 *     SCOPED to the bar.
 *   - The label match must be EXACT: "Descontabilizar" contains "Contabilizar", so a
 *     substring match would make the negative assertions ("Contabilizar is absent") pass
 *     against the broken build and the fixed one alike. Anchored regexes are used rather than
 *     `exact: true` strings so the spec survives an en_US run (mock mode defaults to es_ES).
 *   - The row checkbox input is `sr-only` with a styled div over it, so `check()` needs
 *     `{ force: true }` — without it Playwright waits forever for a "visible" element.
 *
 * <b>ETP-5684 — roles without "Show Accounting Fields".</b> The second describe block replays
 * the same rows for a non-admin role whose `capabilities.showAccountingFields` is false: the
 * "Contabilizado" column, the bulk Contabilizar/Descontabilizar and the row-kebab entries must
 * all be gone. The admin describe pins the positive half (bar + kebab offer them), so the
 * negative assertions cannot pass vacuously.
 *
 * <b>Row-hover Confirmar.</b> The third describe block (ETP-5378 CP-10 / CP-15) drives the
 * grid row kebab's Confirmar on a Borrador return and checks the rectify picker; it has its
 * own fixtures and route mocks (`CONFIRM_WINDOWS`, `installRowConfirmMocks`), documented there.
 *
 * <b>Matched Purchase Invoices (neoAction mode).</b> The final describe block (ETP-5075) covers
 * the same shared `BulkDocumentAction` in `actionMode="neoAction"`: mixed post/unpost selection,
 * rowFilter omission and the `processExecutedWithOmitted` warning toast, with its own fixtures
 * and route mocks (`ROWS`, `installMatchedInvoiceMock`).
 *
 * Mock mode only — no backend required.
 */

// ---------------------------------------------------------------------------
// Per-window fixtures
// ---------------------------------------------------------------------------

/**
 * Both rows are Completed and `processed: 'Y'`; they differ ONLY in `posted`. That is
 * deliberate — it isolates the single field the two builders disagree on, so a failure here
 * cannot be explained by document status, and it gives the mirror assertion (SEL-06: the
 * not-yet-posted row must still get Contabilizar and must NOT get Descontabilizar) for free.
 *
 * `processed: 'Y'` is load-bearing on the unposted row: `buildPostActions` requires
 * `processed && !posted`, so without it that row would offer nothing either and the SEL-06
 * half of this spec would pass vacuously.
 */
const WINDOWS = {
  'return-material-receipt': {
    entity: 'returnMaterialReceipt',
    postedId: 'ret-posted',
    postedDocNo: 'RD/09001',
    unpostedId: 'ret-unposted',
    unpostedDocNo: 'RD/09002',
    partner: 'Test Customer',
    warehouse: 'España Norte',
  },
  'return-to-vendor-shipment': {
    entity: 'returnToVendorShipment',
    postedId: 'rtvs-posted',
    postedDocNo: 'RTVS/09001',
    unpostedId: 'rtvs-unposted',
    unpostedDocNo: 'RTVS/09002',
    partner: 'Proveedor Test S.L.',
    warehouse: 'Almacén Principal',
  },
};

/** Fresh row objects per test — the action mock mutates `posted` in place. */
function buildRows(cfg) {
  const base = {
    documentStatus: 'CO',
    'documentStatus$_identifier': 'Completado',
    'businessPartner$_identifier': cfg.partner,
    'currency$_identifier': 'EUR',
    warehouse: 'wh-001',
    'warehouse$_identifier': cfg.warehouse,
    invoiceStatus: 0,
    returnInvoices: [],
    hasReturnInvoice: false,
    // Completed in both cases — the ONLY difference between the two rows is `posted`.
    processed: 'Y',
  };
  return [
    { ...base, id: cfg.postedId, documentNo: cfg.postedDocNo, movementDate: '2026-05-01', posted: 'Y' },
    { ...base, id: cfg.unpostedId, documentNo: cfg.unpostedDocNo, movementDate: '2026-05-02', posted: 'N' },
  ];
}

// ---------------------------------------------------------------------------
// Route installation
// ---------------------------------------------------------------------------

/**
 * Install list + detail + action mocks for one return window.
 *
 * Must be called AFTER login() so these handlers win over the generic `/sws/**` stub login()
 * seeds — Playwright matches routes in reverse registration order.
 *
 * TWO `page.route()` registrations per endpoint, deliberately, instead of the brace pattern
 * `word{/**,}**`: inside a brace group Playwright's glob compiler degrades `**` to a
 * single-segment match, which covers `/{entity}/{id}` but NOT the two-segments-deep
 * `/{entity}/{id}/action/unpost` POST this whole spec is about. That request would then fall
 * through to the generic stub and the assertion would fail for a reason unrelated to the code
 * under test. See docs/e2e-testing-guide.md.
 *
 * The Line entity is registered LAST so it wins over the header handler, whose bare glob also
 * matches `…Line…` by substring.
 *
 * @param {object} opts
 * @param {Array}  opts.rows  the fixture rows, mutated in place by the action handler
 * @param {object} opts.state capture bag — `state.actions` collects `{ action, recordId }`
 *        per NEO action POST.
 */
async function installReturnWindowMocks(page, spec, { rows, state }) {
  const { entity } = WINDOWS[spec];

  const headerHandler = async (route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();

    // POST /{entity}/{id}/action/{post|unpost} — the NEO action endpoint useNeoAction hits.
    // `apiBaseUrl` is already spec-scoped, so the spec segment is NOT repeated in the path.
    if (method === 'POST' && /\/action\/(post|unpost)(\?|$)/.test(url)) {
      const actionName = url.match(/\/action\/([^/?]+)/)?.[1];
      const recordId = url.match(new RegExp(`/${entity}/([^/?]+)/action`))?.[1];
      state.actions.push({ action: actionName, recordId, url });
      // Reflect the new accounting state so the in-place refetch ListView triggers after the
      // bulk run returns a consistent list rather than the pre-action one.
      const row = rows.find((r) => r.id === recordId);
      if (row) row.posted = actionName === 'unpost' ? 'N' : 'Y';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, message: 'OK' }),
      });
      return;
    }

    // Detail GET — `/{entity}/{id}` with no further path segments.
    if (method === 'GET' && new RegExp(`/${entity}/[^/?]+(\\?|$)`).test(url)) {
      const id = url.match(new RegExp(`/${entity}/([^/?]+)`))?.[1];
      // Framework sub-paths are not records.
      if (id && !['selectors', 'defaults', 'evaluate-display', 'action'].includes(id)) {
        const found = rows.find((r) => r.id === id) ?? rows[0];
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ response: { data: [found] } }),
        });
        return;
      }
    }

    // List GET
    if (method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: rows, totalRows: rows.length } }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: [] } }),
    });
  };

  await page.route(`**/sws/neo/${spec}/${entity}/**`, headerHandler);
  await page.route(`**/sws/neo/${spec}/${entity}**`, headerHandler);

  const linesHandler = async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: [], totalRows: 0 } }),
    });
  };
  await page.route(`**/sws/neo/${spec}/${entity}Line/**`, linesHandler);
  await page.route(`**/sws/neo/${spec}/${entity}Line**`, linesHandler);
}

// ---------------------------------------------------------------------------
// Locators
// ---------------------------------------------------------------------------

/** The floating selection pill. There is no `selection-toolbar` testid — this is the one. */
const selectionBar = (page) => page.getByTestId('SelectionToolbar__620cbc');

/**
 * Anchored so "Contabilizar" can never match inside "Descontabilizar"; two locales because
 * mock mode defaults to es_ES while a live run may be en_US.
 */
const BULK_LABELS = {
  unpost: /^(Descontabilizar|Unpost)$/,
  post: /^(Contabilizar|Post)$/,
  process: /^(Procesar|Process)$/,
  accept: /^(Aceptar|Accept)$/,
};

const barButton = (page, key) => selectionBar(page).getByRole('button', { name: BULK_LABELS[key] });

/**
 * Hover a row and open its kebab when it has one. A role without posting rights may have no
 * kebab at all on a row whose only entry was Descontabilizar — that is a valid outcome too.
 */
async function openRowKebab(page, docNo) {
  const row = page.locator('tbody tr').filter({ hasText: docNo }).first();
  await expect(row).toBeVisible({ timeout: 10_000 });
  await row.hover();
  await expect(row.getByTestId('row-quick-actions')).toBeVisible({ timeout: 5_000 });
  const more = row.getByTestId('row-quick-action-more');
  if (await more.count()) await more.click();
}

/**
 * Tick a row. The input is `sr-only` behind a styled div, so it is never "visible" to
 * Playwright's actionability check — `force: true` is required, not a workaround.
 */
async function selectRow(page, id) {
  const checkbox = page.getByTestId(`row-${id}`).locator('input[type="checkbox"]').first();
  await checkbox.check({ force: true });
}

// ---------------------------------------------------------------------------
// The flow
// ---------------------------------------------------------------------------

for (const spec of Object.keys(WINDOWS)) {
  const cfg = WINDOWS[spec];

  test.describe(`${spec} — bulk Descontabilizar on a posted row`, () => {
    let rows;
    let state;

    test.beforeEach(async ({ page }) => {
      rows = buildRows(cfg);
      state = { actions: [] };
      await login(page);
      await installReturnWindowMocks(page, spec, { rows, state });
      await page.goto(`/${spec}`);
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    });

    // ── SEL-05 ───────────────────────────────────────────────────────────────
    test('selecting a Completed + Contabilizado row shows Descontabilizar and not Contabilizar', async ({ page }) => {
      const row = page.locator('tbody tr').filter({ hasText: cfg.postedDocNo }).first();
      await expect(row).toBeVisible({ timeout: 10_000 });

      await selectRow(page, cfg.postedId);

      const bar = selectionBar(page);
      await expect(bar).toBeVisible({ timeout: 10_000 });

      // THE regression. Before the fix this bar carried only copy-link / print / delete:
      // every mounted builder returned [] for a posted row, so each BulkDocumentAction
      // rendered null.
      await expect(barButton(page, 'unpost')).toBeVisible({ timeout: 10_000 });

      // Contabilizar must NOT be offered for an already-posted row — `buildPostActions`
      // gates on `processed && !posted`. This is the half that would silently break if the
      // fix had been implemented by widening the post builder instead of adding a third
      // instance.
      await expect(barButton(page, 'post')).toHaveCount(0);

      // Procesar is absent too: the row is Completed, and `buildInOutActions` only offers
      // CO for a Borrador. Asserted so "the bar has SOME button" cannot be mistaken for
      // "the bar has the right button".
      await expect(barButton(page, 'process')).toHaveCount(0);
    });

    // ── SEL-06 (mirror) ──────────────────────────────────────────────────────
    test('selecting a Completed, not-yet-posted row shows Contabilizar and not Descontabilizar', async ({ page }) => {
      const row = page.locator('tbody tr').filter({ hasText: cfg.unpostedDocNo }).first();
      await expect(row).toBeVisible({ timeout: 10_000 });

      await selectRow(page, cfg.unpostedId);

      const bar = selectionBar(page);
      await expect(bar).toBeVisible({ timeout: 10_000 });

      await expect(barButton(page, 'post')).toBeVisible({ timeout: 10_000 });
      // The new button must be gated, not permanent: offering "Descontabilizar" on a
      // document that was never posted would be a second defect of the same family.
      await expect(barButton(page, 'unpost')).toHaveCount(0);
    });

    // ── Row kebab (ETP-5684 positive control) ────────────────────────────────
    test('the row kebab of a posted row offers Descontabilizar', async ({ page }) => {
      await openRowKebab(page, cfg.postedDocNo);
      await expect(page.getByTestId('menu-action-unpost')).toBeVisible({ timeout: 5_000 });
      await expect(page.getByTestId('column-header-posted').first()).toBeVisible();
    });

    // ── The action actually runs ─────────────────────────────────────────────
    test('running Descontabilizar POSTs to /action/unpost for the selected record', async ({ page }) => {
      const row = page.locator('tbody tr').filter({ hasText: cfg.postedDocNo }).first();
      await expect(row).toBeVisible({ timeout: 10_000 });

      await selectRow(page, cfg.postedId);
      await expect(selectionBar(page)).toBeVisible({ timeout: 10_000 });

      await barButton(page, 'unpost').click();

      // BulkDocumentAction's dialog preselects `actions[0]` on open, so with `unpost` as the
      // only available action the dropdown is already set and the confirm button is enabled.
      const dialog = page.getByTestId('DialogContent__90fe6a');
      await expect(dialog).toBeVisible({ timeout: 10_000 });

      // Armed BEFORE the click: the POST and the dialog close race each other.
      const actionRequest = page.waitForRequest(
        (r) => r.method() === 'POST'
          && r.url().includes(`/sws/neo/${spec}/${cfg.entity}/${cfg.postedId}/action/unpost`),
        { timeout: 20_000 },
      );

      await dialog.getByRole('button', { name: BULK_LABELS.accept }).click();

      const req = await actionRequest;
      expect(req.url()).toMatch(/\/action\/unpost(\?|$)/);

      // Exactly one row was acted on, and it was the one that was ticked — a `rowFilter`
      // regression that let the unposted row through would show up here as a second entry.
      expect(state.actions).toEqual([
        expect.objectContaining({ action: 'unpost', recordId: cfg.postedId }),
      ]);

      // The bulk run ends with `clearSelection()`, so the pill goes away on success. Pins
      // that the action was treated as a success rather than swallowed as a failed row.
      await expect(selectionBar(page)).toBeHidden({ timeout: 15_000 });
    });
  });
}

// ---------------------------------------------------------------------------
// ETP-5684 — a role without "Show Accounting Fields"
// ---------------------------------------------------------------------------

for (const spec of Object.keys(WINDOWS)) {
  const cfg = WINDOWS[spec];

  test.describe(`${spec} — no posting surface without Show Accounting Fields`, () => {
    test.beforeEach(async ({ page }) => {
      const rows = buildRows(cfg);
      await login(page);
      await installNonAdminCapabilities(page);
      await installReturnWindowMocks(page, spec, { rows, state: { actions: [] } });
      await page.goto(`/${spec}`);
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    });

    test('the list has no Contabilizado column', async ({ page }) => {
      await expect(page.locator('tbody tr').filter({ hasText: cfg.postedDocNo }).first()).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId('column-header-documentNo').first()).toBeVisible();
      await expect(page.getByTestId('column-header-posted')).toHaveCount(0);
    });

    test('the selection bar offers neither Descontabilizar nor Contabilizar', async ({ page }) => {
      await expect(page.locator('tbody tr').filter({ hasText: cfg.postedDocNo }).first()).toBeVisible({ timeout: 10_000 });
      await selectRow(page, cfg.postedId);
      await selectRow(page, cfg.unpostedId);
      await expect(selectionBar(page)).toBeVisible({ timeout: 10_000 });
      await expect(barButton(page, 'unpost')).toHaveCount(0);
      await expect(barButton(page, 'post')).toHaveCount(0);
    });

    test('the row kebab of a posted row has no Descontabilizar', async ({ page }) => {
      await openRowKebab(page, cfg.postedDocNo);
      await expect(page.getByTestId('menu-action-unpost')).toHaveCount(0);
    });
  });
}

// ===========================================================================
// Row-hover Confirmar offers the rectify picker (ETP-5378 CP-10 / CP-15)
// ===========================================================================

/**
 * Row-hover Confirmar must offer the rectify picker.
 *
 * ETP-5378 QA follow-up, cases CP-10 / CP-15.
 *
 * <b>The defect.</b> Confirming an albarán de devolución from the GRID row-hover kebab
 * with "Crear Factura Rectificativa" ON answered HTTP 400 and left the document
 * Completed with no invoice. Both return windows reproduced it.
 *
 * <b>Why it could not be caught by the existing specs.</b> return-material-receipt.mocked
 * and return-to-vendor-shipment.mocked both drive the FORM path
 * (`action-confirm-with-credit` on the detail view), and the form path was never broken:
 * `ConfirmWithCreditButtonBase` always passed `rectifiableInvoicesUrl` to
 * `ConfirmInOutModal`. The grid path builds its popup through a different file —
 * `shared/buildReturnRowConfirmModal.jsx`, mounted by `shared/useRowConfirmAction.jsx` —
 * and that one passed neither the URL nor the token. `ConfirmInOutModal` gates the whole
 * picker on
 *
 *     rectifyActive = !!rectifiableInvoicesUrl && !!invoiceAction && invoiceRequested
 *
 * so the "Factura a rectificar" field simply never rendered, `buildInvoiceBody()` never
 * added `originInvoices`, and `ReturnShipmentUtils#resolveRectifiedInvoiceIds` fell back to
 * walking the return chain. On a return with no invoiced origin — the CP-10 fixture below,
 * `suggestedInvoiceIds: []` — that walk finds nothing and the action answers 400
 * (ERR_RECTIFIED_INVOICE_REQUIRED).
 *
 * <b>Why the 400 was the least of it.</b> `runConfirm()` posts `documentAction
 * {docAction:'CO'}` and `createReturnInvoice` as TWO separate requests. The CO had already
 * committed when the second one failed, so the user was left with a Completed albarán, no
 * invoice, and no way back from the UI. That is why the assertions below check the DISABLED
 * confirm button before anything else: the fix's real job is to make that request
 * unsendable while empty, not merely to render a field.
 *
 * Parametrized over both windows because the grid popup is built by one shared factory —
 * a regression there breaks both at once, and a single-window spec would say so only half
 * the time. The form flows stay where they are; this section is strictly the ROW path.
 */

// ---------------------------------------------------------------------------
// Row-hover Confirmar — per-window fixtures
// ---------------------------------------------------------------------------

/**
 * Candidate invoices returned by the `rectifiableInvoices` action. Field names mirror
 * ReturnShipmentUtils#runInvoiceQuery exactly (id, documentNo, invoiceDate,
 * grandTotalAmount, currency, businessPartner) — `businessPartner` carries the NAME, not an
 * id, because these rows come from a hand-built SQL projection rather than the entity
 * serializer (see InvoicePickerModal.jsx).
 */
const CONFIRM_WINDOWS = {
  'return-material-receipt': {
    entity: 'returnMaterialReceipt',
    drDocNo: 'RD/00001',
    drId: 'ret-001',
    partner: 'Test Customer',
    rows: [
      {
        id: 'ret-001',
        documentNo: 'RD/00001',
        documentStatus: 'DR',
        'documentStatus$_identifier': 'Borrador',
        'businessPartner$_identifier': 'Test Customer',
        'currency$_identifier': 'EUR',
        movementDate: '2026-05-01',
        warehouse: 'wh-001',
        'warehouse$_identifier': 'España Norte',
        invoiceStatus: 0,
        returnInvoices: [],
        hasReturnInvoice: false,
        sourceShipments: [{ id: 'ship-001', documentNo: 'ALB/00042' }],
      },
      {
        id: 'ret-002',
        documentNo: 'RD/00002',
        documentStatus: 'CO',
        'documentStatus$_identifier': 'Completado',
        'businessPartner$_identifier': 'Test Customer',
        'currency$_identifier': 'EUR',
        movementDate: '2026-05-02',
        warehouse: 'wh-001',
        'warehouse$_identifier': 'España Norte',
        invoiceStatus: 0,
        returnInvoices: [],
        hasReturnInvoice: false,
        sourceShipments: [{ id: 'ship-002', documentNo: 'ALB/00043' }],
      },
    ],
    rectifiableInvoices: [
      {
        id: 'rect-inv-a',
        documentNo: 'FC/00050',
        invoiceDate: '2026-04-10',
        grandTotalAmount: 150,
        currency: 'EUR',
        businessPartner: 'Test Customer',
      },
      {
        id: 'rect-inv-b',
        documentNo: 'FC/00051',
        invoiceDate: '2026-04-20',
        grandTotalAmount: 90,
        currency: 'EUR',
        businessPartner: 'Test Customer',
      },
    ],
    pickInvoiceId: 'rect-inv-b',
    pickInvoiceDocNo: 'FC/00051',
    // `documentStatus: 'CO'` is what the real endpoint returns: ETP-5381 made these
    // invoices created AND confirmed in one step, and ReturnShipmentUtils#finalizeReturnInvoice
    // puts the COMPLETED invoice's status in the response. Dropping it from this fixture would
    // make the badge assertion below vacuous.
    createdInvoice: { id: 'inv-new', documentNo: 'FC/00100', grandTotalAmount: -150, documentStatus: 'CO' },
    // ETP-5674 — the result popup is titled after the doc type this window passes.
    resultTitle: /^(Factura rectificativa creada|Rectificative invoice created)$/,
    // ETP-6179 CP-12 — the customer return dry-runs createReturnInvoice (`validateOnly`) BEFORE
    // completing, so a refused invoice never leaves the return confirmed. The vendor return
    // does not (no `validateInvoiceBeforeConfirm` on its row popup).
    validatesInvoiceFirst: true,
  },
  'return-to-vendor-shipment': {
    entity: 'returnToVendorShipment',
    drDocNo: 'RTVS-DR-001',
    drId: 'rtvs-dr-001',
    partner: 'Proveedor Test S.L.',
    rows: [
      {
        id: 'rtvs-dr-001',
        documentNo: 'RTVS-DR-001',
        documentStatus: 'DR',
        'documentStatus$_identifier': 'Borrador',
        businessPartner: 'bp-vendor-001',
        'businessPartner$_identifier': 'Proveedor Test S.L.',
        'currency$_identifier': 'EUR',
        movementDate: '2026-05-15',
        warehouse: 'wh-001',
        'warehouse$_identifier': 'Almacén Principal',
        invoiceStatus: 0,
        linesCount: 1,
        returnInvoices: [],
        hasReturnInvoice: false,
        sourceReceipts: [],
        description: '',
      },
      {
        id: 'rtvs-co-001',
        documentNo: 'RTVS-CO-001',
        documentStatus: 'CO',
        'documentStatus$_identifier': 'Completado',
        businessPartner: 'bp-vendor-001',
        'businessPartner$_identifier': 'Proveedor Test S.L.',
        'currency$_identifier': 'EUR',
        movementDate: '2026-05-16',
        warehouse: 'wh-001',
        'warehouse$_identifier': 'Almacén Principal',
        invoiceStatus: 0,
        linesCount: 1,
        returnInvoices: [],
        hasReturnInvoice: false,
        sourceReceipts: [],
        description: '',
      },
    ],
    rectifiableInvoices: [
      {
        id: 'rtv-rect-inv-a',
        documentNo: 'FC-RTV-OLD-001',
        invoiceDate: '2026-04-10',
        grandTotalAmount: 250,
        currency: 'EUR',
        businessPartner: 'Proveedor Test S.L.',
      },
      {
        id: 'rtv-rect-inv-b',
        documentNo: 'FC-RTV-OLD-002',
        invoiceDate: '2026-04-22',
        grandTotalAmount: 120,
        currency: 'EUR',
        businessPartner: 'Proveedor Test S.L.',
      },
    ],
    pickInvoiceId: 'rtv-rect-inv-b',
    pickInvoiceDocNo: 'FC-RTV-OLD-002',
    // See the sales-side note: the real endpoint returns the COMPLETED status.
    createdInvoice: { id: 'inv-new-001', documentNo: 'FC-RTV-NEW-001', grandTotalAmount: -250, documentStatus: 'CO' },
    resultTitle: /^(Factura rectificativa creada|Rectificative invoice created)$/,
  },
};

// ---------------------------------------------------------------------------
// Row-hover Confirmar — route installation
// ---------------------------------------------------------------------------

/**
 * Install list + detail + action mocks for one return window.
 *
 * Must be called AFTER login() so these specific handlers win over the generic `/sws/**`
 * stub login() seeds — Playwright matches routes in reverse registration order.
 *
 * TWO `page.route()` registrations per endpoint, deliberately, instead of the brace
 * pattern `word{/**,}**`: Playwright's glob→regex compiler only lets `**` cross path
 * separators when it is immediately followed by `/` (or the end of the glob). Inside a
 * brace group the `**` before the `,` is followed by `,`, so it silently degrades to a
 * single-segment `[^/]*` — which matches `/returnMaterialReceipt/ret-001` but NOT the
 * two-segments-deep `/returnMaterialReceipt/<id>/action/<name>` POSTs this whole spec is
 * about (`rectifiableInvoices`, `documentAction`, `createReturnInvoice`). Those would fall
 * through to the generic stub and the picker would look empty for reasons that have
 * nothing to do with the code under test. See docs/e2e-testing-guide.md.
 *
 * The Line entity is registered LAST so it wins over the header handler, whose bare glob
 * (`…/returnMaterialReceipt**`) also matches `…/returnMaterialReceiptLine…` by substring.
 *
 * @param {object}   opts
 * @param {string[]} [opts.suggestedInvoiceIds] ids the backend auto-detected by walking the
 *        return chain. CP-10 is the empty case: a standalone return with no invoiced
 *        origin, where the user MUST choose by hand and the auto-detection the broken build
 *        fell back on would have found nothing.
 * @param {object}   opts.state capture bag — `state.rectifiableRequests` collects
 *        `{ url, body }` per picker POST, `state.invoicePosts` every createReturnInvoice body.
 */
async function installRowConfirmMocks(page, spec, { suggestedInvoiceIds = [], state } = {}) {
  const cfg = CONFIRM_WINDOWS[spec];
  const { entity, rows } = cfg;

  const headerHandler = async (route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();

    // POST action/documentAction → the record comes back Completed.
    if (method === 'POST' && url.includes('/action/documentAction')) {
      const idMatch = url.match(new RegExp(`/${entity}/([^/]+)/action`));
      const row = rows.find(r => r.id === idMatch?.[1]) ?? rows[0];
      state?.documentActions?.push({ url, body: req.postData() ? JSON.parse(req.postData()) : {} });
      state?.calls?.push('documentAction');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          response: {
            data: [{ ...row, documentStatus: 'CO', 'documentStatus$_identifier': 'Completado' }],
          },
        }),
      });
      return;
    }

    // POST action/rectifiableInvoices → the candidate list the picker shows.
    //
    // MUST be matched before the generic detail/list branches below: the URL also matches
    // `/{entity}/{id}/…`, and answering it with a header-shaped body leaves `data.invoices`
    // undefined, which the hook reads as "nothing to rectify" — the confirm button then
    // stays disabled forever and the test fails for the wrong reason (indistinguishable, at
    // the assertion, from the actual bug).
    //
    // Search and paging are SERVER-SIDE, so the payload is derived from the request body via
    // the shared helper rather than answering the same list regardless.
    if (method === 'POST' && url.includes('/action/rectifiableInvoices')) {
      const body = req.postData() ? JSON.parse(req.postData()) : {};
      state?.rectifiableRequests?.push({ url, body });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          response: {
            data: buildRectifiableInvoicesPayload({
              invoices: cfg.rectifiableInvoices,
              suggestedInvoiceIds,
              body,
            }),
          },
        }),
      });
      return;
    }

    // POST action/createReturnInvoice → synthetic rectificativa, NEGATIVE total (return flow).
    // The response key is `grandTotalAmount` (not `grandTotal`) — that is the field
    // ConfirmInOutModal actually reads.
    // ETP-6179 CP-12: a `validateOnly` body is the dry run asked before completing — answered
    // with the success shape the backend returns for it (nothing is created).
    if (method === 'POST' && url.includes('/action/createReturnInvoice')) {
      const body = req.postData() ? JSON.parse(req.postData()) : {};
      state?.invoicePosts?.push(body);
      state?.calls?.push(body.validateOnly ? 'createReturnInvoice:validateOnly' : 'createReturnInvoice');
      const data = body.validateOnly
        ? { validateOnly: true, rectifiedInvoices: body.originInvoices ?? [] }
        : cfg.createdInvoice;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data } }),
      });
      return;
    }

    // Detail GET — `/{entity}/{id}` with no further path segments. useRowConfirmAction
    // refetches the record before opening the popup (the grid row lacks the detail-only
    // enrichment), so this branch is on the critical path of the flow under test.
    if (method === 'GET' && new RegExp(`/${entity}/[^/?]+(\\?|$)`).test(url)) {
      const idMatch = url.match(new RegExp(`/${entity}/([^/?]+)`));
      const id = idMatch?.[1];
      // Framework sub-paths are not records.
      if (id && !['selectors', 'defaults', 'evaluate-display', 'action'].includes(id)) {
        const found = rows.find(r => r.id === id) ?? rows[0];
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ response: { data: [found] } }),
        });
        return;
      }
    }

    // List GET
    if (method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: rows, totalRows: rows.length } }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: [] } }),
    });
  };

  await page.route(`**/sws/neo/${spec}/${entity}/**`, headerHandler);
  await page.route(`**/sws/neo/${spec}/${entity}**`, headerHandler);

  // Lines — registered last so they win over the header globs' substring match.
  const linesHandler = async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: [], totalRows: 0 } }),
    });
  };
  await page.route(`**/sws/neo/${spec}/${entity}Line/**`, linesHandler);
  await page.route(`**/sws/neo/${spec}/${entity}Line**`, linesHandler);
}

// ---------------------------------------------------------------------------
// Row-hover Confirmar — the flow
// ---------------------------------------------------------------------------

for (const spec of Object.keys(CONFIRM_WINDOWS)) {
  const cfg = CONFIRM_WINDOWS[spec];

  test.describe(`${spec} — row-hover Confirmar offers the rectify picker`, () => {
    let state;

    test.beforeEach(async ({ page }) => {
      // CP-10: no invoiced origin, so the backend auto-detects nothing. This is exactly the
      // fixture under which the broken build produced the 400 — the grid popup sent no
      // originInvoices and the server had nothing to fall back to.
      state = { rectifiableRequests: [], invoicePosts: [], documentActions: [], calls: [] };
      await login(page);
      await installRowConfirmMocks(page, spec, { suggestedInvoiceIds: [], state });
      await page.goto(`/${spec}`);
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    });

    test('row kebab → Confirmar loads the candidates, gates the button, and posts originInvoices', async ({ page }) => {
      test.setTimeout(120_000); // list load + detail refetch + picker round trip + confirm

      // ── Open the popup from the GRID, not the form ───────────────────────────
      const drRow = page.locator('tbody tr').filter({ hasText: cfg.drDocNo }).first();
      await expect(drRow).toBeVisible({ timeout: 10_000 });
      await drRow.hover();

      await expect(drRow.getByTestId('row-quick-actions')).toBeVisible({ timeout: 5_000 });
      const moreBtn = drRow.getByTestId('row-quick-action-more');
      await expect(moreBtn).toBeVisible();
      await moreBtn.click();

      // The kebab popover is portaled to <body>, so it is NOT a descendant of the row.
      const confirmEntry = page.getByTestId('menu-action-confirm');
      await expect(confirmEntry).toBeVisible({ timeout: 5_000 });

      // Assertion 1 — the picker's own POST must go out. Armed BEFORE the click:
      // useRectifiableInvoices fetches from a mount effect, so the request races the popup's
      // first paint. This is the single most direct proof of the fix: with no
      // `rectifiableInvoicesUrl` the hook is disabled and this request never exists.
      const rectifyRequest = page.waitForRequest(
        (r) => r.method() === 'POST' && r.url().includes('/action/rectifiableInvoices'),
        { timeout: 20_000 },
      );

      await confirmEntry.click();

      const req = await rectifyRequest;
      // The URL is built from base + specName + entityName + record id — the same string the
      // form path builds. A wrong id here would still return rows (the mock is lenient) but
      // would mean the grid popup is asking about a different document than it confirms.
      expect(req.url()).toContain(`/sws/neo/${spec}/${cfg.entity}/${cfg.drId}/action/rectifiableInvoices`);

      const popup = page.getByTestId('confirm-inout-modal');
      await expect(popup).toBeVisible({ timeout: 10_000 });

      // The "create invoice" toggle is on by default — without it `invoiceRequested` is false
      // and `rectifyActive` collapses for a reason unrelated to this fix.
      const invoiceToggle = page.getByTestId('confirm-modal-invoice-toggle');
      await expect(invoiceToggle).toBeVisible({ timeout: 8_000 });
      await expect(invoiceToggle).toHaveAttribute('aria-checked', 'true');

      // ── Assertion 2 — the "Factura a rectificar" field is present ────────────
      // This is the field that did not render at all before the fix.
      const rectifyOpen = page.getByTestId('confirm-modal-rectify-open');
      await expect(rectifyOpen).toBeVisible({ timeout: 10_000 });

      // ── Assertion 3 — the gate holds while nothing is selected ───────────────
      // `canConfirm` includes `rectify.isSatisfied`. With `suggestedInvoiceIds: []` nothing is
      // preselected, so the confirm button MUST be unclickable: this is what makes the
      // commit-then-fail sequence (documentAction CO, then a 400 on createReturnInvoice)
      // unreachable from the UI.
      const confirmBtn = page.getByTestId('confirm-modal-confirm-btn');
      await expect(confirmBtn).toBeVisible();
      await expect(confirmBtn).toBeDisabled();

      // Nothing has been sent yet — neither half of the two-request confirm.
      expect(state.documentActions).toHaveLength(0);
      expect(state.invoicePosts).toHaveLength(0);

      // The server reported no auto-detected candidate for this return, and the picker must
      // not invent one.
      const firstRectifyBody = state.rectifiableRequests[0]?.body ?? {};
      expect(firstRectifyBody).toMatchObject({ startRow: 0 });
      await expect(page.getByTestId(`confirm-modal-rectify-selected-${cfg.pickInvoiceId}`)).toHaveCount(0);

      // ── Assertion 4 — pick an invoice, the gate opens, originInvoices is sent ─
      await rectifyOpen.click();
      const picker = page.getByTestId('confirm-modal-rectify-picker-modal');
      await expect(picker).toBeVisible({ timeout: 10_000 });

      // Both candidates offered; neither badged as suggested (suggestedInvoiceIds is empty).
      for (const inv of cfg.rectifiableInvoices) {
        await expect(picker.getByTestId(`confirm-modal-rectify-option-${inv.id}`)).toBeVisible();
        await expect(picker.getByTestId(`confirm-modal-rectify-suggested-${inv.id}`)).toHaveCount(0);
      }

      await picker.getByTestId(`confirm-modal-rectify-option-${cfg.pickInvoiceId}`).click();
      await picker.getByTestId('confirm-modal-rectify-apply').click();
      await expect(picker).toBeHidden({ timeout: 8_000 });

      const chip = page.getByTestId(`confirm-modal-rectify-selected-${cfg.pickInvoiceId}`);
      await expect(chip).toBeVisible();
      await expect(chip).toContainText(cfg.pickInvoiceDocNo);
      await expect(confirmBtn).toBeEnabled({ timeout: 8_000 });

      await confirmBtn.click();

      const resultModal = page.getByTestId('confirm-result-modal');
      await expect(resultModal).toBeVisible({ timeout: 15_000 });
      await expect(resultModal).toContainText(cfg.createdInvoice.documentNo);
      await expect(page.getByTestId('confirm-result-title')).toHaveText(cfg.resultTitle);

      // ── The status badge (second ETP-5378 QA defect, same file) ──────────────
      // ConfirmResultModal badges each doc via `doc.documentStatus === 'CO'` and otherwise
      // renders the warning `statusDraft` badge. This path built its `docs` array without
      // `documentStatus`, so `undefined === 'CO'` was false and a rectificative invoice the
      // backend had already created AND confirmed was announced as "Borrador" — QA saw
      // REC-1000015 read "Borrador" here and "Completado" on its own detail page. The negative
      // half is the one that actually pins the regression: the completed badge could also be
      // satisfied by a `doc.status` override, but "Borrador" reappearing is unambiguous.
      // Scoped to the modal (title/banner/footer carry no status wording) and locale-tolerant
      // because mock mode defaults to es_ES while a live run may be en_US. An invoice takes
      // the feminine "Completada" (ETP-5674).
      await expect(resultModal).toContainText(/completada|completed/i);
      await expect(resultModal).not.toContainText(/borrador|draft/i);

      // The payload is the point: `buildInvoiceBody()` only adds `originInvoices` when
      // `rectifyActive` is true, which requires the URL prop this fix restored. Without it the
      // body went out bare and the backend answered 400 — after the CO had already committed.
      // ETP-6179 CP-12: the customer return also dry-runs the invoice before completing —
      // exactly one `validateOnly` post BEFORE documentAction and one real post AFTER it, both
      // carrying the picked invoice. The vendor return goes straight to documentAction.
      if (cfg.validatesInvoiceFirst) {
        expect(state.invoicePosts).toEqual([
          { originInvoices: [cfg.pickInvoiceId], validateOnly: true },
          { originInvoices: [cfg.pickInvoiceId] },
        ]);
        expect(state.calls).toEqual(['createReturnInvoice:validateOnly', 'documentAction', 'createReturnInvoice']);
      } else {
        expect(state.invoicePosts).toHaveLength(1);
        expect(state.invoicePosts[0].originInvoices).toEqual([cfg.pickInvoiceId]);
        expect(state.invoicePosts[0]).not.toHaveProperty('validateOnly');
        expect(state.calls).toEqual(['documentAction', 'createReturnInvoice']);
      }
      // And the confirm did complete the document once.
      expect(state.documentActions).toHaveLength(1);
      expect(state.documentActions[0].body).toMatchObject({ docAction: 'CO' });
    });
  });
}

// ---------------------------------------------------------------------------
// Matched Purchase Invoices — bulk post/unpost through `actionMode="neoAction"`
// ---------------------------------------------------------------------------
// `MatchedInvoiceBulkActions` reuses the shared `BulkDocumentAction` floating-toolbar
// modal via `actionMode="neoAction"` — the per-row call goes to the generic NEO action
// endpoint (`POST .../matchedInvoice/{id}/action/{post|unpost}`) instead of the DocAction
// one, since this window has no DocAction/`documentStatus` at all.
//
// Mock mode only: installs window-specific routes on top of the generic /sws/** mock
// that login() seeds, so it does not need a backend. Own fixtures and handler below.

const SPEC = 'matched-purchase-invoices';
const ENTITY_PATH = 'matchedInvoice';

// M_MatchInv.Posted is NOT boolean — mixing an unposted ('T') and a posted ('Y') row
// exercises buildPostActions' mixed-selection branch: both 'post' and 'unpost' must be
// offered in the dropdown.
const ROWS = [
  {
    id: 'mi-001',
    posted: 'T',
    'product$_identifier': 'Product A',
    invoiceLine: 'il-1',
    goodsShipmentLine: 'sl-1',
    quantity: 10,
    transactionDate: '2026-01-10',
    processed: true,
  },
  {
    id: 'mi-002',
    posted: 'Y',
    'product$_identifier': 'Product B',
    invoiceLine: 'il-2',
    goodsShipmentLine: 'sl-2',
    quantity: 5,
    transactionDate: '2026-01-12',
    processed: true,
  },
];

async function installMatchedInvoiceMock(page, actionRequests) {
  const handler = async (route) => {
    const req = route.request();
    const url = req.url();

    // Per-row accounting action — the call under test.
    const actionMatch = url.match(new RegExp(`/${ENTITY_PATH}/([^/?]+)/action/(\\w+)`));
    if (req.method() === 'POST' && actionMatch) {
      actionRequests.push({ id: actionMatch[1], action: actionMatch[2] });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [{ success: true }] } }),
      });
      return;
    }

    // List fetch.
    if (req.method() === 'GET' && !new RegExp(`/${ENTITY_PATH}/[^/?]+`).test(url)) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: ROWS, totalRows: ROWS.length } }),
      });
      return;
    }

    // Detail fetch — return the matching row by id.
    if (req.method() === 'GET') {
      const m = url.match(new RegExp(`/${ENTITY_PATH}/([^/?]+)`));
      const found = ROWS.find((r) => r.id === m?.[1]) ?? ROWS[0];
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [found] } }),
      });
      return;
    }

    route.fallback();
  };

  // Two-route registration (guide's own gotcha): a bare `word**` glob does NOT cross a
  // `/` boundary, so /action/{id}/... would silently fall through to the generic
  // catch-all without this explicit sub-path route.
  await page.route(`**/sws/neo/${SPEC}/${ENTITY_PATH}/**`, handler);
  await page.route(`**/sws/neo/${SPEC}/${ENTITY_PATH}**`, handler);
}

test.describe('Matched Purchase Invoices — bulk post/unpost (neoAction mode)', () => {
  let actionRequests;

  test.beforeEach(async ({ page }) => {
    actionRequests = [];
    await login(page);
    await installMatchedInvoiceMock(page, actionRequests);
    await page.goto(`/${SPEC}`);
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  });

  test('selecting 2 rows shows the floating bar, the dropdown offers post AND unpost, and confirming "post" only sends it for the row that is not already posted', async ({ page }) => {
    const row1 = page.getByTestId(`row-${ROWS[0].id}`);
    const row2 = page.getByTestId(`row-${ROWS[1].id}`);
    await expect(row1).toBeVisible();
    await expect(row2).toBeVisible();

    // force: true — the native input is visually `sr-only`; a sibling styled
    // `<div>` renders the visible box and intercepts pointer events on top of it.
    await row1.getByRole('checkbox').click({ force: true });
    await row2.getByRole('checkbox').click({ force: true });

    // ETP-5302 — floating toolbar's bulk-action button: labelKey="process" →
    // "Procesar" (es_ES). It used to be labelKey="confirmBulk" → "Confirmar";
    // "Confirmar" is now the label of the DR→CO dropdown option instead (which
    // this window never offers — its actions are post/unpost), so matching on
    // /confirmar/ here would no longer find the button at all.
    const processBtn = page.getByRole('button', { name: /^(procesar|process)$/i });
    await expect(processBtn).toBeVisible();
    await processBtn.click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    // Mixed posted values (row-001 not posted, row-002 posted) ⇒ both actions offered.
    // Anchored regexes ('^...$') — "Contabilizar" is otherwise a substring match
    // of "Descontabilizar" and Playwright's accessible-name regex is unanchored
    // by default, so an un-anchored pattern here resolves both options at once.
    const trigger = dialog.getByRole('combobox');
    await trigger.click();
    await expect(page.getByRole('option', { name: /^(contabilizar|post)$/i })).toBeVisible();
    await expect(page.getByRole('option', { name: /^(descontabilizar|unpost)$/i })).toBeVisible();
    // Close the listbox back onto the default selection ('post', pushed first by
    // buildPostActions whenever any row is not posted) without changing it.
    await page.getByRole('option', { name: /^(contabilizar|post)$/i }).click();

    // ETP-5302 — the shared modal's confirm button is "Aceptar"/"Accept" (labelKey
    // 'accept'). It used to be 'done' → "Completado" in es_ES, which reads as the
    // document STATUS of the same name on a dialog that runs document actions.
    await dialog.getByRole('button', { name: /^(aceptar|accept)$/i }).click();

    // rowFilter pre-blocks mi-002 for 'post' — it is already posted ('Y') — so only
    // mi-001 (state 'T', not posted) is actually sent. Sending 'post' again on an
    // already-posted row would hit the backend with a confusing accounting error instead
    // of this clear, immediate per-row message (see MatchedInvoiceBulkActions' rowFilter).
    await expect.poll(() => actionRequests.length).toBe(1);
    const byId = Object.fromEntries(actionRequests.map((r) => [r.id, r.action]));
    expect(byId['mi-001']).toBe('post');
    expect(byId['mi-002']).toBeUndefined();

    // The shared modal keeps the pre-blocked row separate from a real API failure
    // (ETP-5209): mi-002 was blocked by rowFilter BEFORE any API call, so it lands in
    // `omitted`, not `failed` — nothing actually errored (1 ok, 1 omitted, 0 failed).
    //
    // Assert the toast the user actually sees. This used to read the result out of
    // sessionStorage instead, because `handleDone` persisted it and reloaded the whole
    // page, and asserting the post-reload toast raced the reload plus sonner's
    // auto-dismiss. ETP-5302 removed that reload: whenever ListView's `bulkActions`
    // slot supplies a `refresh` (always, in the real app) the toast is shown in place,
    // immediately and stably — so do NOT reinstate the sessionStorage workaround.
    //
    // The exact 3-number message is what keeps omitted ≠ failed guarded: counting the
    // pre-blocked row as a failure renders the 2-number `processExecuted` instead
    // ("… y 1 registros fallidos."), and counting it as processed renders that same
    // 2-number message as a *success* toast — both fail this assertion.
    // mi-002 being the omitted one is already proven above: it is the only selected row
    // for which no action request was ever sent.
    const bulkToast = page.locator('[data-sonner-toast]').first();
    await expect(bulkToast).toBeVisible({ timeout: 10_000 });
    await expect(bulkToast).toContainText(
      t('processExecutedWithOmitted', { ok: 1, omitted: 1, failed: 0 }),
    );
    // richColors variant: 1 ok + 1 omitted + 0 failed is a partial outcome ⇒ warning,
    // never success (all processed) and never error (nothing processed).
    await expect(bulkToast).toHaveAttribute('data-type', 'warning');
  });
});
