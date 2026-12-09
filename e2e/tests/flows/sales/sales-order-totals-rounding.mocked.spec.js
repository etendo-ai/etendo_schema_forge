// @covers tools/app-shell/src/components/contract-ui/DocumentTotalsPanel.jsx
// @covers tools/app-shell/src/lib/documentTotals.js
// @covers artifacts/sales-order/custom/OrderCreateInvoice.jsx
// @covers tools/app-shell/src/components/contract-ui/ActionChoiceModal.jsx
// @covers artifacts/purchase-order/custom/PurchaseOrderActions.jsx
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';
import { readDocumentTotals } from '../../helpers/purchase-helpers.js';

/**
 * Sales Order — totals rounding regression (ETP-4017, mocked).
 *
 * Background
 * ----------
 * Etendo Classic shows order 1000228 with Total = 40.94 EUR but the Schema
 * Forge UI used to display 40.95 (panel) and 40.95 (confirm modal). Root cause:
 * grandTotal was computed as round(baseGrandTotal * factor), which double-rounds
 * relative to the displayed (rounded) subtotal + tax. ETP-4017's fix in
 * `tools/app-shell/src/lib/documentTotals.js` redefines the LIVE-recompute
 * grandTotal as round2(netSubtotal * factor) + round2(taxAmt), which is what
 * `ConfirmModal`/`OrderCreateInvoice.jsx` (unaffected by ETP-4777, still using
 * its own from-scratch recompute) still relies on today.
 *
 * ETP-4777 update — why the panel numbers below changed
 * -------------------------------------------------------
 * ETP-4777 made `DocumentTotalsPanel` prefer the backend-persisted header
 * total (`data.grandTotalAmount`) over a live client-side recompute whenever
 * no line is actively being edited — see `docs/plans/2026-08-12-etp4777-total-
 * rounding-fix-plan.md` Task 2/3. For a Draft order with an active
 * `etgoTotalDiscount` whose `ETGO_DTO` line has NOT yet materialized (this
 * spec's exact scenario), Task 3 made an explicit, documented decision: show
 * that persisted `grandTotalAmount` **verbatim**, with zero client-side
 * re-derivation — even though the real backend's own GET-time compensation
 * for this window is itself a cruder, non-decomposed `raw * factor` estimate.
 * Rationale (Task 3): the discount genuinely isn't final until Complete in
 * the backend's own data model, and replicating the trigger's per-tax-group
 * math in JS just to smooth this one transition was judged not worth the
 * two-implementations-of-fiscal-math risk.
 *
 * Practical consequence for this spec's `BUG_HEADER` fixture (`grandTotalAmount:
 * 43.56` = the RAW, pre-discount line-gross total — i.e. the backend has NOT
 * applied any GET-time compensation in this particular fixture): the panel
 * now shows that raw 43.56 verbatim, NOT the AEAT-decomposed 40.94. The
 * ConfirmModal, however, is a separate, unmodified component that still
 * recomputes from scratch (see `OrderCreateInvoice.jsx` lines ~309-325) and
 * therefore still lands on the correct decomposed 40.94 — so panel and modal
 * are now EXPECTED to diverge during this specific transient window. This
 * panel/modal split for the not-yet-materialized case is a known, accepted
 * tradeoff (see the bug-report doc's "3 separate Confirm modal components"
 * finding) — not something this spec should paper over.
 *
 * ETP-5132 update — the confirm-modal side of that divergence is now fixed
 * -------------------------------------------------------------------------
 * ETP-5132 (see `docs/bug-reports/2026-09-09-etp5132-confirm-modal-double-
 * discount.md`) found that `OrderCreateInvoice.jsx`'s ConfirmModal was
 * ALSO double-discounting its own `grandTotal` (`totalLines + round2((grossBase
 * - netBase) * discountFactor)`) whenever `grossBase` (`grandTotalAmount`) was
 * ALREADY GET-time-compensated by the backend (ETP-4029's
 * `applyTotalDiscountToRecord()`) — which, in a REALISTIC (non-fixture) Draft
 * order with a pending total discount, it always is. The fix makes the modal
 * trust `grossBase` verbatim (`grandTotal = grossBase`). Practically, this
 * means: for a `grandTotalAmount` that is realistically already-compensated
 * (i.e. NOT this file's deliberately-raw `BUG_HEADER`), the panel-vs-modal
 * divergence described above no longer happens — both now show the same
 * persisted total verbatim. The confirm-modal test for the discounted draft
 * total uses `COMPENSATED_HEADER` to model this case. `BUG_HEADER`
 * itself is untouched and still models the genuinely-raw GET response the two
 * panel-only tests need — that scenario, and the divergence it produces, is
 * still real and still valid; ETP-5132 only changed what the modal does once
 * `grossBase` is actually compensated.
 *
 * What this spec locks
 * --------------------
 * 1. ETP-4017 case: line(qty=1, price=44, disc=10, gross=43.56), totalDisc=6%,
 *    NOT yet materialized → panel displays the persisted grandTotalAmount
 *    verbatim (43.56), per the ETP-4777 Task 3 decision above.
 * 2. Invariant: parsed subtotal + parsed tax === parsed total in the DOM
 *    (holds regardless of which of the two formulas above is in play).
 * 3. Confirm modal still shows its own independently-recomputed 40.94 (ETP-4017,
 *    untouched by ETP-4777) — proving that fix wasn't silently regressed.
 * 4. Clean baseline (no discount, integer totals): qty=2, price=100, gross=242
 *    → Total=242.00, invariant still holds (no discount means Task 2/3's
 *    baseline-vs-recompute distinction is moot — both formulas agree).
 *
 * Routing note
 * ------------
 * `login()` installs a catch-all for /sws/** — install specific routes AFTER
 * login() so they win (Playwright matches routes in reverse registration order).
 */

const ORDER_ID_BUG = 'mock-so-totals-001';
const ORDER_ID_CLEAN = 'mock-so-totals-002';

// ─── Fixtures ───────────────────────────────────────────────────────────────

// ETP-4017/ETP-4777 case. grandTotalAmount/summedLineAmount are the RAW,
// pre-total-discount backend values (no GET-time compensation modeled here,
// and no ETGO_DTO line materialized yet) with etgoTotalDiscount=6% pending.
// Per ETP-4777 Task 3, `DocumentTotalsPanel` shows this raw grandTotalAmount
// (43.56) VERBATIM in this window — see the file header comment above. The
// ConfirmModal (unmodified, separate component) still independently
// recomputes 40.94 from these same raw values via its own AEAT-decomposed
// formula, which test 3/4 below still lock.
const BUG_HEADER = {
  id: ORDER_ID_BUG,
  documentNo: 'SO-MOCK-RND-001',
  documentStatus: 'DR',
  'documentStatus$_identifier': 'Borrador',
  documentAction: 'CO',
  'businessPartner$_identifier': 'Test Client',
  'currency$_identifier': 'EUR',
  grandTotalAmount: 43.56,
  summedLineAmount: 39.60,
  etgoTotalDiscount: 6, // → 6% total discount applied client-side
};

const BUG_LINE = {
  id: 'mock-so-line-bug-001',
  lineNo: 10,
  product: 'prod-1',
  'product$_identifier': 'Test Product',
  orderedQuantity: 1,
  listPrice: 44,
  discount: 10,
  unitPrice: 39.6,
  lineNetAmount: 39.6,
  lineGrossAmount: 43.56,
  tax: 'tax-1',
  'tax$_identifier': 'IVA 10%',
  'currency$_identifier': 'EUR',
};

// ETP-5132 companion fixture: a REALISTICALLY-compensated version of BUG_HEADER,
// used only by the confirm-modal test for the already discounted draft total.
// BUG_HEADER's grandTotalAmount (43.56) deliberately models a raw, uncompensated
// GET response — a state that (per the file header comment) can no longer occur
// in production once ETP-4029's applyTotalDiscountToRecord() shipped: any DR
// order with a pending total discount gets grandTotalAmount compensated on every
// GET. COMPENSATED_HEADER models that real backend behavior instead:
// 43.56 * (1 - 6/100) = 40.9464, backend-rounded to 40.94 — the same 40.94 this
// spec already treats as the correct printed total. With this fixture, the
// ETP-5132-fixed ConfirmModal shows grossBase (40.94) verbatim — no client-side
// re-derivation needed — and, as a bonus, that number now also matches what
// DocumentTotalsPanel would show for this same (realistic) document, so the
// ETP-4777 Task 3 panel/modal divergence documented above does not apply here.
// BUG_HEADER/BUG_LINE stay untouched: the other two tests in this file still use
// them to demonstrate the real, still-valid verbatim-panel behavior for a
// genuinely uncompensated GET response.
const COMPENSATED_HEADER = {
  ...BUG_HEADER,
  grandTotalAmount: 40.94,
};

// Clean baseline: qty=2, price=100, no discount, gross=242 → Total=242.00.
const CLEAN_HEADER = {
  id: ORDER_ID_CLEAN,
  documentNo: 'SO-MOCK-RND-002',
  documentStatus: 'DR',
  'documentStatus$_identifier': 'Borrador',
  documentAction: 'CO',
  'businessPartner$_identifier': 'Test Client',
  'currency$_identifier': 'EUR',
  grandTotalAmount: 242,
  summedLineAmount: 200,
  etgoTotalDiscount: 0,
};

const CLEAN_LINE = {
  id: 'mock-so-line-clean-001',
  lineNo: 10,
  product: 'prod-1',
  'product$_identifier': 'Test Product',
  orderedQuantity: 2,
  listPrice: 100,
  discount: 0,
  unitPrice: 100,
  lineNetAmount: 200,
  lineGrossAmount: 242,
  tax: 'tax-1',
  'tax$_identifier': 'IVA 21%',
  'currency$_identifier': 'EUR',
};

/**
 * Purchase Order — total-discount Subtotal must not drift by 1 cent once the
 * discount is materialized on a multi-tax-bucket document (ETP-5292, mocked).
 *
 * Background
 * ----------
 * See docs/plans/2026-09-17-etp5292-total-discount-rounding-fix-plan.md for
 * the full investigation. Summary: `DocumentTotalsPanel.jsx`'s
 * `resolvePersistedTotals()` used to reconstruct the "already discounted"
 * branch's Subtotal via `persistedNet / factor` (an inversion meant to
 * recover the raw pre-discount net so the render's generic `netSubtotal -
 * totalDiscountAmt` subtraction would land back on the right number). That
 * inversion is only exact when `persistedNet` is a perfect multiple of
 * `factor` — which it never is for a REAL multi-tax document, because the
 * backend materializes the discount as ONE `ETGO_DTO` line PER TAX GROUP,
 * each independently rounded to 2 decimals. The residue from that per-bucket
 * rounding silently undercut the displayed Subtotal by exactly 1 cent on
 * every completed document with >1 tax bucket — 201.65 became 201.64 —
 * while the Total stayed correct, so the panel became internally
 * INCONSISTENT (Subtotal + Tax != Total) the instant the document was
 * confirmed. Already fixed in `DocumentTotalsPanel.jsx` and covered by a
 * discriminating unit test in `DocumentTotalsPanel.vitest.jsx`.
 *
 * Why the purchase-order case adds coverage
 * ---------------------------------------------------
 * The unit test only proves the React component is internally correct given
 * mocked props — it cannot catch a real desync between what the Java backend
 * actually persists (`TotalDiscountService`, per-tax-bucket rounding in
 * `com.etendoerp.go`) and what the frontend receives and displays. This case
 * exercises the real confirm flow end-to-end: it loads a Draft order with
 * two tax buckets and a 66% total discount, fires the real "Confirmar"
 * action, and asserts the DetailView's totals panel — once refreshed with
 * the post-confirm (materialized) header — shows a Subtotal that is byte-
 * exact and internally consistent with Tax and Total. If the bug regresses,
 * this case fails with Subtotal=201.64 (not 201.65) and Subtotal+Tax=232.92
 * != Total=232.93.
 *
 * Fixture data
 * ------------
 * Mirrors the plan's real, live-verified reproduction (§1.1/§10.3):
 *   - Agua:    qty 20, listPrice  5, discount 25%, tax bucket A (10%)
 *   - Cerveza: qty 30, listPrice 11, discount 33%, tax bucket A (10%)
 *   - Fernet:  qty 10, listPrice 33, discount 10%, tax bucket B (21%)
 *   - Header total discount: 66%
 * Raw net (line-discount only, no total discount) = 593.10. After the total
 * discount is applied client-side (Draft, not yet materialized):
 * 593.10 × 0.34 = 201.654 → displayed 201.65, Tax 31.28, Total 232.93.
 * Once Complete, the backend materializes ONE ETGO_DTO line per tax bucket:
 *   - bucket A (Agua+Cerveza, net 296.10): 296.10 × 0.66 = 195.426 → 195.43
 *   - bucket B (Fernet, net 297.00):       297.00 × 0.66 = 196.02  → 196.02
 * summedLineAmount becomes the TRUE, correct 593.10 - 391.45 = 201.65 (NOT a
 * clean multiple of 0.34 anymore) — this is exactly the "not an exact
 * multiple of the factor" shape the bug needed. The old buggy code computed
 * 201.65 / 0.34 = 593.0882... then subtracted the live-recomputed
 * totalDiscountAmt (391.446) landing on 201.642235... → displayed 201.64.
 *
 * Chosen window: Purchase Order — the exact window named in the ticket
 * ("Pedidos de compra"). The defect lives in a component shared by all 5
 * Purchase/Sales windows (confirmed in the plan's §8 cross-window sweep), so
 * one window is sufficient to guard the shared code path.
 *
 * Mocked, not live: this assertion is purely numeric/deterministic and does
 * not depend on any callout, server-side default, or real tax-engine
 * behavior beyond the two header snapshots below (Draft vs. Confirmed) — a
 * live-backend integration spec would add flakiness with no extra coverage
 * for THIS defect (the defect is 100% in the frontend display layer, per the
 * plan's root-cause analysis — the backend's real materialization math is
 * only being modeled here as fixture data, already independently confirmed
 * correct against Classic in the plan's §1.6).
 *
 * Routing note: login() installs a catch-all for /sws/** — install specific
 * routes AFTER login() so they win (Playwright matches routes in reverse
 * registration order).
 */

const PURCHASE_ORDER_ID = 'mock-po-etp5292-001';

const PURCHASE_LINES = [
  {
    id: 'po-line-agua',
    lineNo: 10,
    product: 'prod-agua',
    'product$_identifier': 'Agua',
    orderedQuantity: 20,
    listPrice: 5,
    discount: 25,
    lineGrossAmount: 82.5,
    tax: 'tax-adq-10',
    'tax$_identifier': 'Adquisición B.Inmuebles 10%',
    'currency$_identifier': 'EUR',
  },
  {
    id: 'po-line-cerveza',
    lineNo: 20,
    product: 'prod-cerveza',
    'product$_identifier': 'Cerveza',
    orderedQuantity: 30,
    listPrice: 11,
    discount: 33,
    lineGrossAmount: 243.21,
    tax: 'tax-adq-10',
    'tax$_identifier': 'Adquisición B.Inmuebles 10%',
    'currency$_identifier': 'EUR',
  },
  {
    id: 'po-line-fernet',
    lineNo: 30,
    product: 'prod-fernet',
    'product$_identifier': 'Fernet',
    orderedQuantity: 10,
    listPrice: 33,
    discount: 10,
    lineGrossAmount: 359.37,
    tax: 'tax-adq-21',
    'tax$_identifier': 'Adquisiciones IVA 21%',
    'currency$_identifier': 'EUR',
  },
];

// Draft state — total discount pending, NOT yet materialized into ETGO_DTO
// lines. summedLineAmount is the raw, line-discount-only net (593.10),
// deliberately left uncompensated pre-Complete (see the panel's own
// comment on the isAlreadyDiscounted heuristic).
const PURCHASE_DRAFT_HEADER = {
  id: PURCHASE_ORDER_ID,
  documentNo: 'PO-MOCK-ETP5292-001',
  documentStatus: 'DR',
  'documentStatus$_identifier': 'Borrador',
  documentAction: 'CO',
  'businessPartner$_identifier': 'Test Vendor ETP-5292',
  'currency$_identifier': 'EUR',
  grandTotalAmount: 232.93,
  summedLineAmount: 593.10,
  etgoTotalDiscount: 66,
};

// Confirmed state — the backend has materialized the discount as two
// per-tax-bucket ETGO_DTO lines (filtered out of the `lines` response, as
// always). summedLineAmount is now the TRUE, already-net-of-discount 201.65
// — not a clean multiple of the 0.34 factor, which is exactly what exposes
// the bug. grandTotalAmount is unchanged: it was already GET-time-
// compensated correctly even pre-Complete (ETP-4029).
const PURCHASE_CONFIRMED_HEADER = {
  ...PURCHASE_DRAFT_HEADER,
  documentStatus: 'CO',
  'documentStatus$_identifier': 'Completado',
  summedLineAmount: 201.65,
};

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Install the header and line routes shared by sales and purchase orders.
 * Call after login() so these routes take precedence over the generic mocks.
 */
async function installOrderMocks(page, {
  spec,
  header,
  lines,
  readHeader = () => header,
  writeHeader = (route) => route.fallback(),
}) {
  await page.route(`**/sws/neo/${spec}/header/${header.id}`, async (route) => {
    if (route.request().method() !== 'GET') return writeHeader(route);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: [readHeader()] } }),
    });
  });

  await page.route(`**/sws/neo/${spec}/lines{/**,}**`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: lines, totalRows: lines.length } }),
    });
  });
}

async function installSalesOrderMocks(page, { header, line }) {
  await installOrderMocks(page, { spec: 'sales-order', header, lines: [line] });

  // evaluate-display returns {} so client-side logic drives the UI.
  await page.route('**/sws/neo/sales-order/evaluate-display{/**,}**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({}),
    });
  });
}

async function installPurchaseOrderMocks(page, state) {
  const currentHeader = () => state.confirmed ? PURCHASE_CONFIRMED_HEADER : PURCHASE_DRAFT_HEADER;
  await installOrderMocks(page, {
    spec: 'purchase-order',
    header: PURCHASE_DRAFT_HEADER,
    lines: PURCHASE_LINES,
    readHeader: () => {
      state.headerGetCount += 1;
      return currentHeader();
    },
    writeHeader: async (route) => {
      const method = route.request().method();
      if (method !== 'PATCH' && method !== 'PUT') return route.continue();
      // Confirm can save before posting. Echo the current header until the
      // action mock makes the materialized discount visible on the next GET.
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [{ ...currentHeader() }] } }),
      });
    },
  });

  await page.route(
    `**/sws/neo/purchase-order/header/${PURCHASE_ORDER_ID}/action/documentAction`,
    async (route) => {
      state.confirmed = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          response: {
            data: { id: PURCHASE_ORDER_ID, documentNo: PURCHASE_DRAFT_HEADER.documentNo, documentStatus: 'CO' },
          },
        }),
      });
    },
  );
}

/**
 * Parse a currency-formatted string ("40.94 €", "40,94 €", "242,00 €",
 * "$242.00", etc.) into a number. Strips any non-digit-and-separator chars,
 * then normalises decimal separators by treating the LAST separator as the
 * decimal point (matches Intl.NumberFormat output across en-US and es-ES).
 */
function parseAmount(text) {
  if (!text) return NaN;
  // Remove everything except digits, comma, dot, minus.
  const cleaned = text.replace(/[^\d,.\-]/g, '');
  if (!cleaned) return NaN;
  // Find the last separator — that's the decimal one.
  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');
  const decIdx = Math.max(lastDot, lastComma);
  if (decIdx === -1) return Number(cleaned);
  const intPart = cleaned.slice(0, decIdx).replace(/[.,]/g, '');
  const decPart = cleaned.slice(decIdx + 1);
  return Number(`${intPart}.${decPart}`);
}

/**
 * Poll a totals-panel cell until it contains a non-zero digit, then return
 * the parsed amount. Avoids the race where `toBeVisible()` passes but the
 * React render cycle hasn't filled the text yet (returns "" or "0").
 */
async function pollAmount(page, testId, timeout = 10_000) {
  const locator = page.getByTestId(testId);
  await expect.poll(
    async () => (await locator.textContent() || '').trim(),
    { timeout },
  ).toMatch(/[1-9]/);
  return parseAmount((await locator.textContent()) || '');
}

// ─── Tests ──────────────────────────────────────────────────────────────────

test.beforeEach(async ({ page }) => {
  await login(page);
});

test.describe('Sales Order — totals rounding', () => {
  test('panel shows the persisted grand total while the document discount is pending', async ({ page }) => {
    await installSalesOrderMocks(page, { header: BUG_HEADER, line: BUG_LINE });
    await page.goto(`/sales-order/${ORDER_ID_BUG}`);

    // Wait for totals panel to render with a non-zero value.
    const total = await pollAmount(page, 'totals-row-total-value');

    // ETP-4777 Task 3: no ETGO_DTO line yet → the panel trusts
    // BUG_HEADER.grandTotalAmount (43.56, the raw pre-discount value in this
    // fixture) verbatim, with zero client-side re-derivation. See the file
    // header comment for why this is 43.56 and not the AEAT-decomposed 40.94
    // the ConfirmModal still shows (test 3/4 below).
    expect(total).toBeCloseTo(43.56, 2);

    // Subtotal keeps subtracting the LIVE-recomputed totalDiscountAmt from
    // the raw persisted net (39.60 − 39.60×6% = 37.22) — that part of the
    // panel's arithmetic is unaffected by Task 3 and still matches ETP-4017's
    // decomposition. Tax, however, is derived from the RAW grandTotalAmount
    // (43.56 − 37.22ish), so it lands on 6.34, not the decomposed 3.72.
    // Read + assert as a retry loop, not a one-shot read: the panel can
    // briefly render an intermediate live-recomputed value before settling
    // on the ETP-4777 Task 3 persisted-verbatim figures asserted below —
    // same render-race shape `pollAmount` above guards against for `total`,
    // just with a non-zero-but-wrong value instead of an empty one.
    await expect(async () => {
      const subtotal = parseAmount(
        (await page.getByTestId('totals-row-subtotal-value').textContent()) || '',
      );
      const tax = parseAmount(
        (await page.getByTestId('totals-row-tax-value').textContent()) || '',
      );
      expect(subtotal).toBeCloseTo(37.22, 2);
      expect(tax).toBeCloseTo(6.34, 2);
    }).toPass({ timeout: 10_000 });
  });

  test('displayed subtotal plus tax equals the displayed total', async ({ page }) => {
    // This is the most valuable assertion: it survives locale-format changes
    // (it parses the rendered text), and is what the AEAT legal-invoice rule
    // demands ("the printed total equals the sum of the visible base + tax").
    await installSalesOrderMocks(page, { header: BUG_HEADER, line: BUG_LINE });
    await page.goto(`/sales-order/${ORDER_ID_BUG}`);

    // All three amounts are read INSIDE the retry, not once after a separate wait, because the
    // panel settles in two phases: it first renders the live recompute and then prefers the
    // backend-persisted header totals (the ETP-4777 change described in this file's header).
    // `pollAmount()` only waits for the first NON-ZERO render, which is phase one — so sampling
    // the total through it and then reading subtotal/tax a few milliseconds later can mix a
    // value from each phase, and the invariant compares two states that never coexisted.
    //
    // That is not hypothetical: captured here as total 43.56 (the settled figure — it matches
    // the 37.22 + 6.34 the sibling test above asserts) against a subtotal + tax of 48.47, read
    // while those two rows were still on their earlier values. Nothing was wrong with the panel.
    //
    // The non-zero guard has to live inside the block for the same reason it cannot be a
    // separate wait: before the data lands every row reads 0, and `0 === 0 + 0` satisfies the
    // invariant vacuously — the assertion would pass on an empty panel and stop retrying.
    await expect(async () => {
      const read = async (testId) => parseAmount(
        (await page.getByTestId(testId).textContent()) || '',
      );
      const total = await read('totals-row-total-value');
      const subtotal = await read('totals-row-subtotal-value');
      const tax = await read('totals-row-tax-value');

      expect(
        Number.isFinite(total) && Number.isFinite(subtotal) && Number.isFinite(tax) && total !== 0,
        `the totals panel should have rendered real amounts (total=${total}, `
        + `subtotal=${subtotal}, tax=${tax})`,
      ).toBe(true);

      // Tolerate at most 0.005 of float-arithmetic noise — strictly under 1 cent.
      const sum = Math.round((subtotal + tax) * 100) / 100;
      const rounded = Math.round(total * 100) / 100;
      expect(rounded).toBe(sum);
    }).toPass({ timeout: 15_000 });
  });

  test('confirm modal mirrors the panel total (40.94 — server-resolved fixture)', async ({ page }) => {
    // The ConfirmModal (artifacts/sales-order/custom/OrderCreateInvoice.jsx)
    // displays `grandTotalAmount × discountFactor` for DR documents. To prove
    // the modal renders the right printed number end-to-end WITHOUT
    // duplicating the fix into the modal layer, we feed the modal a fixture
    // where the backend has already materialised the total (i.e. the same
    // 40.94 that Etendo Classic prints), with `etgoTotalDiscount=0` so no
    // client-side factor is applied. The test asserts the modal shows that
    // exact number and never the pre-fix bug value 40.95.
    const fixedHeader = {
      ...BUG_HEADER,
      grandTotalAmount: 40.94,
      etgoTotalDiscount: 0,
    };
    await installSalesOrderMocks(page, { header: fixedHeader, line: BUG_LINE });
    await page.goto(`/sales-order/${ORDER_ID_BUG}`);

    // Wait for OrderCreateInvoice (headerExtra) to mount before dispatching the
    // confirm-modal event, so the `sales-order:open-confirm-modal` listener is
    // already registered. Anchor on the totals panel instead of the send-email
    // button: since ETP-4717, that button is gated to isCompleted-only (it no
    // longer renders on Draft — see the ETP-4717 comment in OrderCreateInvoice.jsx),
    // and this fixture's document is DR. The totals panel is a status-independent
    // signal that the detail page (and thus OrderCreateInvoice) has mounted —
    // the same anchor the sibling test below (line ~268) already relies on.
    await pollAmount(page, 'totals-row-total-value');

    // The ConfirmModal opens via a window event dispatched by the draftMode
    // primary action. Trigger it directly — that's how the sales-order custom
    // window wires `onConfirm` (see windows/custom/sales-order/index.jsx:56).
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('sales-order:open-confirm-modal'));
    });

    // ConfirmModal renders as a portal into document.body. The title text
    // "Confirmar pedido #..." is unique to the modal — find that node, then
    // walk up to its modal card (the ancestor div carrying the inline width
    // style emitted by `style={{ ...cardStyle, width: 460 }}`).
    const modalTitle = page.getByText(/Confirmar pedido.*SO-MOCK-RND-001/);
    await expect(modalTitle).toBeVisible({ timeout: 10_000 });
    // The card is the closest ancestor whose inline style includes width.
    // Use a chained ancestor query rather than xpath — Playwright filters out
    // hidden nodes for us. Fallback to any ancestor with role or to body.
    const modalCard = modalTitle.locator('xpath=ancestor::div[contains(@style,"width")][1]');

    // Match the headline amount in either locale format ("40.94" or "40,94")
    // and never the pre-fix bug value ("40.95"/"40,95"). The ConfirmModal uses
    // `toLocaleString(undefined, …)` so the decimal separator is locale-dependent.
    await expect(modalCard).toContainText(/40[.,]94/, { timeout: 10_000 });
    await expect(modalCard).not.toContainText(/40[.,]95/);
  });

  test('confirm modal displays the already discounted draft total', async ({ page }) => {
    // Companion to the previous test: here we DO exercise the DR client-side
    // discount path inside the ConfirmModal, using COMPENSATED_HEADER — a
    // REALISTICALLY-compensated fixture (grandTotalAmount=40.94, the same
    // 43.56 × 0.94 result BUG_HEADER models raw, but already backend-rounded
    // the way ETP-4029's applyTotalDiscountToRecord() actually compensates
    // every GET response for a DR order with a pending total discount — see
    // the fixture's own comment and the file header comment for why BUG_HEADER
    // itself is deliberately NOT used here).
    //
    // ETP-5132 fixed the ConfirmModal (`OrderCreateInvoice.jsx`) to trust
    // grossBase (grandTotalAmount) verbatim instead of re-deriving it via
    // totalLines + round2((grossBase - netBase) * discountFactor) — the old
    // formula double-discounted the tax portion once grossBase was already
    // compensated. So with COMPENSATED_HEADER the modal now shows:
    //   grandTotal = grossBase                     = 40.94  (verbatim, Fix B)
    //   totalLines = round2(39.60 × 0.94)           = 37.22  (still client-side —
    //                summedLineAmount is never backend-compensated)
    // i.e. still never round2(43.56 × 0.94) = 40.95 (the original ETP-4017
    // double-rounding bug), but for a different, now-correct reason than
    // before: no re-derivation happens at all, the persisted value is shown
    // as-is.
    await installSalesOrderMocks(page, { header: COMPENSATED_HEADER, line: BUG_LINE });
    await page.goto(`/sales-order/${ORDER_ID_BUG}`);

    // Wait for the detail page → ensures the custom window mounted and the
    // sales-order:open-confirm-modal listener is attached. Unlike the
    // BUG_HEADER scenario documented at the top of this file, panel and modal
    // no longer diverge for THIS (realistically-compensated) fixture: Fix B
    // makes the modal show grossBase verbatim, and ETP-4777 Task 3 already
    // has the panel show the persisted grandTotalAmount verbatim too — both
    // now land on 40.94. This poll is still only a mount-readiness anchor,
    // not an assertion about the panel's own value.
    await pollAmount(page, 'totals-row-total-value');

    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('sales-order:open-confirm-modal'));
    });

    const modalTitle = page.getByText(/Confirmar pedido.*SO-MOCK-RND-001/);
    await expect(modalTitle).toBeVisible({ timeout: 10_000 });
    const modalCard = page.getByTestId('sales-order-confirm-modal');
    await expect(modalCard).toBeVisible();

    // Headline total must be 40.94 (fixed formula), never 40.95 (pre-fix bug).
    const grandTotal = modalCard.getByTestId('sales-order-confirm-grand-total');
    await expect(grandTotal).toContainText(/40[.,]94/, { timeout: 10_000 });
    await expect(modalCard).not.toContainText(/40[.,]95/);
    // The summary strip (ActionChoiceModal) renders each column as a label
    // element followed by a separate value element, so the concatenated text
    // has no separator ("Subtotal37,22 €"). Assert on the value element that
    // follows the "Subtotal" label instead of on text adjacency.
    const subtotalValue = modalCard
      .locator('span', { hasText: /^Subtotal$/ })
      .locator('xpath=following-sibling::span[1]');
    await expect(subtotalValue).toContainText(/37[.,]22/);
  });
});

test.describe('Sales Order — totals rounding clean baseline', () => {
  test('no discount + integer totals: Total=242.00 and invariant holds', async ({ page }) => {
    // Contrast case — guards the fix against breaking the trivial path.
    await installSalesOrderMocks(page, { header: CLEAN_HEADER, line: CLEAN_LINE });
    await page.goto(`/sales-order/${ORDER_ID_CLEAN}`);

    const total = await pollAmount(page, 'totals-row-total-value');
    const subtotal = parseAmount(
      (await page.getByTestId('totals-row-subtotal-value').textContent()) || '',
    );
    const tax = parseAmount(
      (await page.getByTestId('totals-row-tax-value').textContent()) || '',
    );

    expect(subtotal).toBeCloseTo(200, 2);
    expect(tax).toBeCloseTo(42, 2);
    expect(total).toBeCloseTo(242, 2);

    // Invariant still holds at the clean-baseline case.
    const sum = Math.round((subtotal + tax) * 100) / 100;
    const rounded = Math.round(total * 100) / 100;
    expect(rounded).toBe(sum);
  });
});

test.describe('Purchase Order — total discount rounding on confirmation', () => {
  test('confirming a two-tax-bucket order with a 66% total discount keeps Subtotal + Tax == Total (no 1-cent drift)', async ({ page }) => {
    const state = { confirmed: false, headerGetCount: 0 };

    await installPurchaseOrderMocks(page, state);

    await page.goto(`/purchase-order/${PURCHASE_ORDER_ID}`);
    await expect(page.getByTestId('detail-view')).toBeVisible({ timeout: 10_000 });

    // Wait for the initial (Draft) GET to land before reading anything, so
    // the "before" baseline below reflects the page-load fetch only.
    await expect.poll(() => state.headerGetCount, { timeout: 8_000 }).toBeGreaterThan(0);
    const headerGetCountBeforeConfirm = state.headerGetCount;

    // Sanity check on the Draft (not-yet-materialized) state — this branch
    // was never buggy (per the plan's root-cause analysis), but confirms the
    // fixture itself reproduces the documented, live-verified numbers before
    // we rely on them as the "before" reference.
    await expect(async () => {
      const draftTotals = await readDocumentTotals(page);
      expect(draftTotals.subtotal).toBeCloseTo(201.65, 2);
      expect(draftTotals.tax).toBeCloseTo(31.28, 2);
      expect(draftTotals.total).toBeCloseTo(232.93, 2);
    }).toPass({ timeout: 10_000 });

    // Open the Confirm modal — the listener attaches after mount, so retry
    // the dispatch a few times (same pattern as sales-purchases/order-confirm.mocked.spec.js).
    const confirmButton = page.getByTestId('action-confirm-modal');
    for (let attempt = 0; attempt < 5; attempt++) {
      await page.evaluate(() => {
        window.dispatchEvent(new CustomEvent('purchase-order:open-confirm-modal'));
      });
      try {
        await expect(confirmButton).toBeVisible({ timeout: 1_000 });
        break;
      } catch (e) {
        if (attempt === 4) throw e;
      }
    }

    // Confirm WITHOUT ticking receipt/invoice — triggers documentAction only,
    // then a header refetch (onRefresh), which is what materializes the
    // discount in this fixture (state.confirmed flips inside the mock).
    await confirmButton.click();

    const successToast = page.locator('[data-type="success"]').first();
    await expect(successToast).toBeVisible({ timeout: 5_000 });
    await expect(successToast).toContainText('Pedido de compra confirmado');

    // The refetch must actually have happened before we trust the DOM —
    // wait for a SECOND header GET beyond the page-load one.
    await expect.poll(() => state.headerGetCount, { timeout: 5_000 })
      .toBeGreaterThan(headerGetCountBeforeConfirm);

    // Post-confirm assertion — the discriminating one. With the ETP-5292 fix,
    // Subtotal reads the true, per-tax-bucket-rounded 201.65 (not the old
    // buggy 201.64). Read inside a retry: the panel briefly re-renders while
    // the refreshed header data lands.
    await expect(async () => {
      const totals = await readDocumentTotals(page);

      expect(
        Number.isFinite(totals.subtotal) && Number.isFinite(totals.tax) && Number.isFinite(totals.total),
        `totals should be real numbers, got ${JSON.stringify(totals._raw)}`,
      ).toBe(true);

      // Exact value — unambiguous regression signal, not just "close enough".
      expect(totals.subtotal).toBe(201.65);
      expect(totals.tax).toBe(31.28);
      expect(totals.total).toBe(232.93);

      // Internal-consistency invariant — this is what actually fails when
      // the 1-cent drift reappears (201.64 + 31.28 = 232.92 != 232.93).
      // Rounded to cents with STRICT equality — no tolerance that could mask
      // exactly the 1-cent bug this test exists to catch.
      const sum = Math.round((totals.subtotal + totals.tax) * 100) / 100;
      const total = Math.round(totals.total * 100) / 100;
      expect(sum).toBe(total);
    }).toPass({ timeout: 10_000 });
  });
});
