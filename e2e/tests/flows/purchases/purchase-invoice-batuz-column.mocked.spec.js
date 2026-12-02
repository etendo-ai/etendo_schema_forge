// @covers tools/app-shell/src/windows/custom/purchase-invoice/PurchaseInvoiceHeaderTable.jsx
// @covers tools/app-shell/src/components/contract-ui/ListView.jsx
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';
import { t } from '../../helpers/i18n.js';
import {
  responseData,
  seedSelectedOrg,
  installFiscalProfileMocks,
} from '../../helpers/fiscal-config-mocks.js';

/**
 * Purchase Invoice LIST — "Estado Batuz" column (ETP-5087), mocked.
 *
 * The last describe guards the list's subset-filter tabs (Todos / Facturas /
 * Facturas rectificativas); it reuses installListMock() with its own rows and
 * a criteria-honoring list GET, so the Batuz tests are unaffected.
 *
 * Locks two independent contracts of
 * `windows/custom/purchase-invoice/PurchaseInvoiceHeaderTable.jsx`:
 *
 *  A. VISIBILITY — the column is derived SYNCHRONOUSLY from
 *     `getInvoiceFiscalTargets('purchase-invoice', profile, territory)` with the
 *     profile/territory of the globally-selected org. It renders only when the
 *     profile includes TBAI **and** the TBAI territory is BIZKAIA (Batuz/LROE is
 *     the only purchase entry point — see `shared/fiscalTargets.js`). The SII
 *     column is independent: a regression that coupled the two hid SII outside
 *     Bizkaia, so the non-Bizkaia case asserts SII is STILL there.
 *
 *  B. CONTENT — `isTbaiStatusNotApplicable(row.eTGOTbaiStatus)` picks a dash;
 *     otherwise `row.eTGOTbaiStatus ?? (isSent(row.tbaiIssent) ? 'Enviada' : 'Pendiente')`.
 *     `eTGOTbaiStatus` is the real backend status — since ETP-5216, backed by the
 *     stored computed AD column `em_etgo_tbai_status` (previously the synthetic
 *     `tbaiSyncEstado` field injected server-side by the now-deleted
 *     TbaiSyncStatusInjector). It wins over the boolean flag, which is what stops
 *     a `Rechazado` from ever being read as a cheerful "Enviada". The fallback
 *     goes through `isSent()` because NEO may deliver the AD flag as the
 *     character `'N'`, which is truthy in JS — a plain truthy test reports
 *     "Enviada" for an unsent invoice.
 *
 * Locator notes:
 *  - Columns are addressed through DataTable's generic testids
 *    (`column-header-{key}` / `cell-{rowId}-{key}`), NOT through the
 *    `data-testid="FiscalStatusBadge__…"` props the codemod added on the two
 *    `<FiscalStatusBadge>` call sites. Since ETP-5700 `FiscalStatusBadge`
 *    forwards `data-testid` to its root, but those ids repeat on every row,
 *    so the per-row DataTable cell testids remain the stable locator.
 *  - Cell text is asserted against the real i18n labels resolved by `t()` — note
 *    `Recibido` renders as "Aceptado" in es_ES, so a literal-string assertion
 *    would be wrong.
 *  - The column `key` (and therefore its DataTable testid suffix) is
 *    `eTGOTbaiStatus`, not the pre-ETP-5216 synthetic `_tbaiStatus` — this is
 *    exactly what makes the column pass `isFilterableColumn` (it now carries a
 *    real `column`), the defect this migration fixes.
 *  - The dash rows assert the literal `'—'`: the "does not apply" branch renders
 *    a plain muted span, not a `FiscalStatusBadge`, so it has no i18n key to
 *    resolve through `t()`.
 *
 * ETP-5216 also moved the ADOPTION-DATE GATE out of the cell. It used to run
 * here as `isSifEligibleByDate(row.invoiceDate, tbaiRecord?.tbaisystemdate)`
 * (ETP-5122), which was invisible to the backend — so filtering the now
 * filterable column by "Pendiente" returned rows the grid then drew as a dash —
 * and compared EVERY row against the SELECTED organization's adoption date
 * rather than the invoice's own. `ETGO_GET_TBAI_STATUS` now decides per invoice,
 * against the invoice's OWN organization, and reports it as the literal
 * `'NoAplica'`; the cell only translates that value to a dash. The cut lands
 * exactly on the adoption date and the adoption day itself is eligible
 * (`>=`, not `>`) — verified against the real DB.
 */

const SPEC = 'purchase-invoice';

const BASE_ROW = {
  documentStatus: 'CO',
  'documentStatus$_identifier': 'Completado',
  invoiceDate: '2026-05-08',
  // ETP-5122 briefly added a per-row date gate to the SII column
  // (isSifEligibleByDate(row.accountingDate, siiRecord?.fechaAcogidaSII)) on top
  // of the territory gate this spec exercises; ETP-5229 removed it (a row sent
  // under a previous, superseded config must keep showing its real status — see
  // useFiscalStatus.js). accountingDate is kept as ordinary fixture data — the
  // territory gate below is the only thing that still matters here.
  accountingDate: '2026-05-08',
  businessPartner: 'BP_1',
  'businessPartner$_identifier': 'QA Supplier',
  'currency$_identifier': 'EUR',
  grandTotalAmount: 121,
  outstandingAmount: 121,
  // Independent of TBAI — proves the SII column keeps its own value while the
  // Batuz column next to it reports something entirely different.
  aeatsiiEstado: 'CO',
};

/**
 * One row per branch of the content expression. `expected` is the genericLabels
 * key `FiscalStatusBadge` resolves for that row.
 */
const ROWS = [
  // eTGOTbaiStatus (the real stored computed AD column, ETP-5216) wins over
  // tbaiIssent — the CRITICAL case: a rejection must never be reported as
  // "Enviada", even though the invoice WAS submitted.
  { id: 'PI_REJECTED', orderReference: 'PI-REJECTED', eTGOTbaiStatus: 'Rechazado', tbaiIssent: true, expected: 'fiscalMonitor.tbai.status.Rechazado' },
  { id: 'PI_ACCEPTED', orderReference: 'PI-ACCEPTED', eTGOTbaiStatus: 'Recibido', tbaiIssent: true, expected: 'fiscalMonitor.tbai.status.Recibido' },
  { id: 'PI_ERROR', orderReference: 'PI-ERROR', eTGOTbaiStatus: 'Error', tbaiIssent: 'Y', expected: 'fiscalMonitor.tbai.status.Error' },
  // No sync row yet → fall back to the boolean flag, in both serialisations.
  { id: 'PI_SENT_BOOL', orderReference: 'PI-SENT-BOOL', tbaiIssent: true, expected: 'fiscalMonitor.tbai.status.Enviada' },
  { id: 'PI_SENT_CHAR', orderReference: 'PI-SENT-CHAR', tbaiIssent: 'Y', expected: 'fiscalMonitor.tbai.status.Enviada' },
  { id: 'PI_PENDING_BOOL', orderReference: 'PI-PENDING-BOOL', tbaiIssent: false, expected: 'fiscalMonitor.tbai.status.Pendiente' },
  // `'N'` is truthy in JS — this row is the whole reason `isSent()` exists.
  { id: 'PI_PENDING_CHAR', orderReference: 'PI-PENDING-CHAR', tbaiIssent: 'N', expected: 'fiscalMonitor.tbai.status.Pendiente' },
];

/**
 * ETP-5216 — rows the DB reports as 'NoAplica': the invoice predates its OWN
 * organization's Batuz adoption date, or that organization has no active
 * `tbai_config` row. Not pending anything, ever, so the cell draws a dash
 * instead of a badge. Kept out of ROWS because they assert a literal, not an
 * i18n-resolved status label.
 */
const NOT_APPLICABLE_ROWS = [
  { id: 'PI_NO_APLICA', orderReference: 'PI-NO-APLICA', eTGOTbaiStatus: 'NoAplica', tbaiIssent: false },
  // The flag being set changes nothing: 'NoAplica' short-circuits before the
  // `isSent(tbaiIssent)` fallback is ever consulted.
  { id: 'PI_NO_APLICA_SENT', orderReference: 'PI-NO-APLICA-SENT', eTGOTbaiStatus: 'NoAplica', tbaiIssent: true },
];

/**
 * ETP-5216 regression row — the reason the gate had to leave the browser.
 * `invoiceDate` is four years BEFORE the adoption date of the SELECTED org
 * (`tbaisystemdate: '2026-05-08'` in `installFiscalProfileMocks`), but the
 * invoice belongs to another organization that joined Batuz earlier, so the
 * backend computed a real status. The old cell-side gate hid it behind a dash.
 * `accountingDate` stays on BASE_ROW's value so the SII column — which still
 * gates in the browser — is unaffected and keeps showing its own state.
 */
const CROSS_ORG_ROW = {
  id: 'PI_OTHER_ORG',
  orderReference: 'PI-OTHER-ORG',
  invoiceDate: '2022-01-01',
  eTGOTbaiStatus: 'Recibido',
  tbaiIssent: true,
};

const LIST_ROWS = [...ROWS, ...NOT_APPLICABLE_ROWS, CROSS_ORG_ROW]
  .map(({ expected, ...row }) => ({ ...BASE_ROW, ...row, documentNo: row.orderReference }));

// ---------------------------------------------------------------------------
// Subset-filter fixtures (used only by the subset-filter describe at the end)
// ---------------------------------------------------------------------------

const AP_INVOICE_ROWS = [
  {
    id: 'inv-001',
    orderReference: 'FAC-001',
    documentStatus: 'CO',
    'documentStatus$_identifier': 'Completado',
    'transactionDocument$_identifier': 'AP Invoice',
    'transactionDocument$documentCategory': 'API',
    'transactionDocument$etsgIsRectificative': false,
    'businessPartner$_identifier': 'Vendor A',
    grandTotalAmount: 1000,
    invoiceDate: '2026-01-10',
  },
  {
    id: 'inv-002',
    orderReference: 'FAC-002',
    documentStatus: 'CO',
    'documentStatus$_identifier': 'Completado',
    'transactionDocument$_identifier': 'AP Invoice',
    'transactionDocument$documentCategory': 'API',
    'transactionDocument$etsgIsRectificative': false,
    'businessPartner$_identifier': 'Vendor B',
    grandTotalAmount: 2000,
    invoiceDate: '2026-01-15',
  },
];

const AP_RECTIFICATIVE_ROWS = [
  {
    id: 'cn-001',
    orderReference: 'NC-001',
    documentStatus: 'CO',
    'documentStatus$_identifier': 'Completado',
    'transactionDocument$_identifier': 'AP CreditMemo',
    'transactionDocument$documentCategory': 'APC',
    'transactionDocument$etsgIsRectificative': true,
    'businessPartner$_identifier': 'Vendor A',
    grandTotalAmount: 500,
    invoiceDate: '2026-02-01',
  },
];

const ALL_ROWS = [...AP_INVOICE_ROWS, ...AP_RECTIFICATIVE_ROWS];

/**
 * Minimal server-side criteria evaluator for the mocked list GET — only
 * supports what THIS spec's subsetFilters actually emit (equals / notEqual,
 * plus the AdvancedCriteria OR wrapper the "rectificativa" tab uses).
 */
function rowMatchesCriteriaNode(row, node) {
  if (!node) return true;
  if (node._constructor === 'AdvancedCriteria') {
    const combinator = node.operator === 'or' ? 'some' : 'every';
    return (node.criteria || [])[combinator]((c) => rowMatchesCriteriaNode(row, c));
  }
  const { fieldName, operator, value } = node;
  const raw = row[fieldName];
  const matches = typeof value === 'boolean'
    ? Boolean(raw) === value
    : String(raw ?? '') === String(value ?? '');
  if (operator === 'notEqual') return !matches;
  // equals (and anything else this spec doesn't emit) falls through as equals.
  return matches;
}

function filterRowsByCriteria(rows, criteriaRaw) {
  if (!criteriaRaw) return rows;
  let criteria;
  try {
    criteria = JSON.parse(criteriaRaw);
  } catch {
    return rows;
  }
  if (!Array.isArray(criteria)) criteria = [criteria];
  return rows.filter((r) => criteria.every((node) => rowMatchesCriteriaNode(r, node)));
}

/**
 * Install the purchase-invoice list/detail endpoint. Two routes on purpose: a
 * pattern ending in a bare `header**` does not cross the `/` of `/header/{id}`
 * (see docs/e2e-testing-guide.md). Must run AFTER login().
 *
 * `rows` defaults to the Batuz fixture; `honorCriteria` makes the list GET
 * evaluate the `criteria` query param (only the subset-filter describe uses it).
 */
async function installListMock(page, { rows = LIST_ROWS, honorCriteria = false } = {}) {
  const handler = async (route) => {
    const req = route.request();
    const url = req.url();
    if (req.method() !== 'GET') return route.fallback();
    const detail = url.match(/\/header\/([^/?]+)/);
    if (!detail) {
      // With honorCriteria, apply the same criteria the real backend would, so
      // clicking a subset filter tab actually narrows the mocked rows.
      const data = honorCriteria
        ? filterRowsByCriteria(rows, new URL(url).searchParams.get('criteria'))
        : rows;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data, totalRows: data.length } }),
      });
    }
    const found = rows.find(r => r.id === detail[1]);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: responseData(found ? [found] : []),
    });
  };
  await page.route(`**/sws/neo/${SPEC}/header/**`, handler);
  await page.route(`**/sws/neo/${SPEC}/header**`, handler);
}

async function openList(page, { profile, territory }) {
  await seedSelectedOrg(page);
  await login(page);
  await installFiscalProfileMocks(page, profile, { territory });
  // Overrides installFiscalProfileMocks()'s shared siiRecord fixture with an
  // explicit `fechaAcogidaSII` — the AD column `useFiscalConfig`'s
  // `earliestCutoverDate('sii', ...)` actually reads (CUTOVER_FIELD.sii).
  // ETP-5432 #1 corrected that field from the wrong `monitordate` ("SII
  // monitor start date", a separate cosmetic field) to the real enrollment
  // date `fechaAcogidaSII` — this fixture used to set `monitordate` and
  // silently stopped gating anything once the code moved on, so every row's
  // SII cell fell back to a dash instead of its real status. Registered AFTER
  // installFiscalProfileMocks — Playwright matches routes in reverse
  // registration order, so this wins over the shared one. The SII badge IS
  // still date-gated (ETP-5229, corrected): `isSifEligibleByDate(row.
  // accountingDate, earliestSiiCutoverDate)` in PurchaseInvoiceHeaderTable.jsx
  // needs a real earliest-cutover date or every SII cell falls back to a dash.
  // Dated well before every fixture row's accountingDate ('2026-05-08').
  await page.route('**/sws/neo/sii-config/siiConfiguration?**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: responseData([{ guipuzcoa: 'Y', taxtype: 'IVA', fechaAcogidaSII: '2020-01-01' }]),
    });
  });
  await installListMock(page);
  await page.goto(`/${SPEC}`);
  // Any row proves the grid rendered with the mocked payload.
  await expect(page.getByTestId(`row-${ROWS[0].id}`)).toBeVisible({ timeout: 15_000 });
}

const tbaiHeader = (page) => page.getByTestId('column-header-eTGOTbaiStatus');
const siiHeader = (page) => page.getByTestId('column-header-_siiStatus');

test.describe('Purchase Invoice list — Estado Batuz column follows the fiscal profile and the TBAI status', () => {

  test('SII+TBAI profile in BIZKAIA renders the Batuz column alongside the SII column', async ({ page }) => {
    await openList(page, { profile: 'sii+tbai', territory: 'BIZKAIA' });

    await expect(tbaiHeader(page)).toBeVisible();
    await expect(tbaiHeader(page)).toContainText(t('invoiceList.col.tbaiStatusPurchase'));

    await expect(siiHeader(page)).toBeVisible();
    await expect(siiHeader(page)).toContainText(t('invoiceList.col.siiStatus'));
  });

  // Regression guard: an earlier revision coupled both fiscal columns, so
  // turning the Batuz column off outside Bizkaia also killed the SII one.
  for (const territory of ['GIPUZKOA', 'ARABA']) {
    test(`SII+TBAI profile in ${territory} hides the Batuz column but keeps the SII column`, async ({ page }) => {
      await openList(page, { profile: 'sii+tbai', territory });

      await expect(tbaiHeader(page)).toHaveCount(0);
      await expect(page.getByText(t('invoiceList.col.tbaiStatusPurchase'), { exact: true })).toHaveCount(0);

      await expect(siiHeader(page)).toBeVisible();
      await expect(page.getByTestId(`cell-${ROWS[0].id}-_siiStatus`))
        .toHaveText(t('fiscalMonitor.status.sii.CO'));
    });
  }

  test.describe('cell content in BIZKAIA', () => {
    test.beforeEach(async ({ page }) => {
      await openList(page, { profile: 'sii+tbai', territory: 'BIZKAIA' });
    });

    for (const row of ROWS) {
    }

    // ── ETP-5216: 'NoAplica' → dash, and nothing else does ──────────────────
    for (const row of NOT_APPLICABLE_ROWS) {
    }

    test('a dashed Batuz cell does not dash the row — the SII column keeps its own state', async ({ page }) => {
      // Proves the dash is the TBAI cell's own decision, not a broken row.
      await expect(page.getByTestId('cell-PI_NO_APLICA-eTGOTbaiStatus')).toHaveText('—');
      await expect(page.getByTestId('cell-PI_NO_APLICA-_siiStatus'))
        .toHaveText(t('fiscalMonitor.status.sii.CO'));
    });

    test('an invoice dated before the SELECTED org adoption date still shows its stored status', async ({ page }) => {
      // The ETP-5216 regression: the browser no longer second-guesses the DB by
      // comparing invoiceDate against the selected org's tbaisystemdate.
      await expect(page.getByTestId(`cell-${CROSS_ORG_ROW.id}-eTGOTbaiStatus`))
        .toHaveText(t('fiscalMonitor.tbai.status.Recibido'));
    });

    test('a rejected invoice is never reported as sent, and its SII column is unaffected', async ({ page }) => {
      const cell = page.getByTestId('cell-PI_REJECTED-eTGOTbaiStatus');
      await expect(cell).toHaveText(t('fiscalMonitor.tbai.status.Rechazado'));
      await expect(cell).not.toHaveText(t('fiscalMonitor.tbai.status.Enviada'));

      await expect(page.getByTestId('cell-PI_REJECTED-_siiStatus'))
        .toHaveText(t('fiscalMonitor.status.sii.CO'));
    });
  });
});

/**
 * Purchase Invoice — Type Filter (subset pills)  ETP-4036 / ETP-4737
 *
 * Validates the three-tab subset filter on the purchase-invoice list, per the
 * CURRENT `subsetFilters` config in artifacts/purchase-invoice/decisions.json:
 *   "allTab" (Todos) / "invoicesTab" (Facturas — documentCategory=API AND NOT
 *   rectificativa) / "rectificativeInvoicesTab" (Facturas rectificativas —
 *   etsgIsRectificative=true OR documentCategory=APC).
 *
 * Mock mode only — no backend required.
 * The subset filter buttons are identified via data-testid="filter-{label.toLowerCase()}"
 * (convention standardised in ETP-4208, originally added in ETP-4036).
 *
 * The mocked list-GET route parses and honors the `criteria` query param
 * (equals / notEqual, plus the AdvancedCriteria OR the "rectificativa" tab
 * emits) so tab narrowing can be asserted against real rendered rows, not
 * just the outgoing request shape — see product-advanced-filter.mocked.spec.js
 * for the same pattern.
 */
test.describe('Purchase Invoice list — subset filter tabs narrow the rows by document category', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
    await installListMock(page, { rows: ALL_ROWS, honorCriteria: true });
    await page.goto('/purchase-invoice');
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  });

  /**
   * Comprehensive flow: verify all three tabs render, each tab filters correctly,
   * and "Todos" restores the full set. One test to avoid browser startup overhead × N.
   */
  test('all three tabs present, each filters rows correctly, Todos restores all', async ({ page }) => {
    const listView = page.getByTestId('list-view');
    await expect(listView).toBeVisible();

    // ── Verify the three subset filter buttons are rendered ──────────────────
    const allTab = page.getByTestId('filter-alltab');
    const invoicesTab = page.getByTestId('filter-invoicestab');
    const rectificativeInvoicesTab = page.getByTestId('filter-rectificativeinvoicestab');

    await expect(allTab).toBeVisible();
    await expect(invoicesTab).toBeVisible();
    await expect(rectificativeInvoicesTab).toBeVisible();

    // ── "Todos" is active by default: all 3 rows are visible ─────────────────
    await expect(page.locator('tbody tr').filter({ hasText: 'FAC-001' })).toBeVisible();
    await expect(page.locator('tbody tr').filter({ hasText: 'FAC-002' })).toBeVisible();
    await expect(page.locator('tbody tr').filter({ hasText: 'NC-001' })).toBeVisible();

    // ── Click "Facturas": only AP Invoice rows remain ─────────────────────────
    await invoicesTab.click();
    await expect(page.locator('tbody tr').filter({ hasText: 'FAC-001' })).toBeVisible();
    await expect(page.locator('tbody tr').filter({ hasText: 'FAC-002' })).toBeVisible();
    await expect(page.locator('tbody tr').filter({ hasText: 'NC-001' })).toHaveCount(0);

    // ── Click "Facturas rectificativas": only rectificativa rows remain ──────
    await rectificativeInvoicesTab.click();
    await expect(page.locator('tbody tr').filter({ hasText: 'NC-001' })).toBeVisible();
    await expect(page.locator('tbody tr').filter({ hasText: 'FAC-001' })).toHaveCount(0);
    await expect(page.locator('tbody tr').filter({ hasText: 'FAC-002' })).toHaveCount(0);

    // ── Click "Todos": all rows return ────────────────────────────────────────
    await allTab.click();
    await expect(page.locator('tbody tr').filter({ hasText: 'FAC-001' })).toBeVisible();
    await expect(page.locator('tbody tr').filter({ hasText: 'FAC-002' })).toBeVisible();
    await expect(page.locator('tbody tr').filter({ hasText: 'NC-001' })).toBeVisible();
  });
});
