import { test, expect } from '../../helpers/test.js';
import { readFileSync } from 'node:fs';
import { login } from '../../helpers/auth.js';
import { t } from '../../helpers/i18n.js';
import { chooseReportOption } from '../../helpers/selectors.js';

// @covers tools/app-shell/src/components/reports/dynamic/DynamicStockView.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicStockPanel.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicStockTable.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicStockKpis.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicStockDrillPanel.jsx
// @covers tools/app-shell/src/components/reports/dynamic/stockReport.js
// @covers tools/app-shell/src/pages/ReportViewerPage.jsx

/**
 * Inventory Stock report, interactive view (ETP-6417, flag `dynamic-stock-report`, mocked).
 *
 * Pins what only shows end to end: the grouped table and the KPI strip render and answer to the panel
 * (date shortcut, "Nivel", "Mostrar", the comparison), the comparison headers, the panel that folds by itself when a
 * comparison is turned on, at any width and with any measure, the URL that restores every selection, the exports that carry what the screen shows,
 * and the drill from a product's units to its movements and to the source document. With the flag off the
 * old viewer still opens and runs the report.
 *
 * The flag is fixed when Vite starts (`VITE_FEATURE_FLAGS`, no runtime override), so the flag-on tests
 * skip themselves unless the server was started with it, as in `dynamic-profit-loss.mocked.spec.js`:
 *
 *   npx vite --port 3105        # flag off (default): only the flag-off test runs
 *   VITE_FEATURE_FLAGS='{"dynamic-stock-report":true}' npx vite --port 3105
 *   E2E_USE_MOCK=1 BASE_URL=http://localhost:3105 E2E_DYNAMIC_STOCK_REPORT_FLAG=on \
 *     npx playwright test tests/flows/inventory/dynamic-stock-report.mocked.spec.js --project=mocked
 *
 * The catalog entry is built from the real contract (as the dev server's `listReports()` does: the
 * pre-push preview build serves no `/api/reports`). `login()` already grants `inventory-stock-report`.
 * Routes are installed AFTER `login()` so they beat its generic `/sws/**` stub.
 */

const FLAG_ON = process.env.E2E_DYNAMIC_STOCK_REPORT_FLAG === 'on';
const SKIP_REASON = 'needs VITE_FEATURE_FLAGS={"dynamic-stock-report":true} and E2E_DYNAMIC_STOCK_REPORT_FLAG=on';
const REPORT_ID = 'inventory-stock-report';
const REPORT = `/report-viewer?report=${REPORT_ID}`;
const LOCALE = (process.env.LOCALE || 'es_ES').replace('_', '-');

// 29 February of a leap year that is already past: the stock date is never in the future.
const LEAP_DAY = '2024-02-29';

const CONTRACT = JSON.parse(readFileSync(new URL('../../../../artifacts/inventory-stock-report/report-contract.json', import.meta.url), 'utf8'));
const MANIFEST = [{
  id: CONTRACT.reportId,
  title: CONTRACT.title,
  type: CONTRACT.type,
  tree: CONTRACT.tree,
  category: CONTRACT.category || 'other',
  orientation: CONTRACT.orientation,
  outputs: CONTRACT.outputs,
  parameters: CONTRACT.parameters || [],
  sections: CONTRACT.sections || [],
  // The catalog serves the contract's `layout` (autoCollapseOn: the comparison folds the panel, CP-21).
  ...(CONTRACT.layout !== undefined ? { layout: CONTRACT.layout } : {}),
}];

const fmtDate = (day) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric' });
};
const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// --- the engine's answer to a `tree: 'groups'` query -------------------------------------------------
// `same`: the figure did not change since the compared date (Var. and Var. % both read "—").
const figs = (qty, value, compared, same = false) => {
  const dq = same ? 0 : 2;
  const dv = same ? 0 : 20;
  return {
    qty,
    value,
    qty_ref: compared ? qty + dq : null,
    value_ref: compared ? value + dv : null,
    qtyVariation: compared ? -dq : null,
    qtyVariationPct: compared ? (-dq / (qty + dq)) * 100 : null,
    valueVariation: compared ? -dv : null,
    valueVariationPct: compared ? (-dv / (value + dv)) * 100 : null,
    soldOut: false,
  };
};
// `uom` of a group: the unit all its items share, null when they mix several (core's report-groups.js): its quantity then means nothing.
const group = (id, name, qty, value, childCount, compared, uom) => ({
  type: 'group', node_id: `warehouse:${id}`, id, name, level: 0, groupType: 'warehouse', parentId: null, childCount, itemCount: childCount, uom, ...figs(qty, value, compared),
});
const item = (wh, whName, id, value, name, qty, amount, compared, uom = 'Ud', { cost, same } = {}) => ({
  type: 'item', node_id: `warehouse:${wh}|item:${wh}:${id}`, level: 1, parentId: `warehouse:${wh}`, warehouse_id: wh, warehouse_name: whName,
  product_id: id, product_value: value, product_name: name, name, uom, unit_cost: cost !== undefined ? cost : (qty ? amount / qty : 0), ...figs(qty, amount, compared, same),
});

function stockAnswer(params) {
  const compared = Boolean(params.compareDate);
  const zero = params.includeZeroStock === 'true';
  const rows = [
    // Almacén 1 mixes units (Silla: Ud) and kg (Mesa): its 10 is not a quantity, it shows "—". Almacén 2 is units only.
    group('W1', 'Almacén 1', 10, 160, 2, compared, null),
    item('W1', 'Almacén 1', 'P1', 'SK-1', 'Silla', 7, 70, compared),
    item('W1', 'Almacén 1', 'P2', 'SK-2', 'Mesa', 3, 90, compared, 'Kg'),
    group('W2', 'Almacén 2', 4, 40, zero ? 2 : 1, compared, 'Ud'),
    item('W2', 'Almacén 2', 'P3', 'SK-3', 'Lámpara', 4, 40, compared, 'Ud', { same: true }),
    ...(zero ? [item('W2', 'Almacén 2', 'P4', 'SK-4', 'Taburete', 0, 0, compared, 'Ud', { cost: 12.5 })] : []),
  ];
  const sort = params.sortBy;
  return {
    kind: 'tree', shape: 'groups', groupBy: params.groupBy, thenBy: params.thenBy, compare: compared, sortBy: sort, rows,
    totals: { ...figs(14, 200, compared), uom: null },
    kpis: {
      stockValue: 200.5, units: 14, stockValueRef: compared ? 220.25 : null, unitsRef: compared ? 18 : null,
      productCount: 4, productsWithStock: 3, productsWithStockRef: compared ? 3 : null, productsWithoutStock: 1, productsWithoutStockRef: compared ? 2 : null, currency: 'EUR',
    },
  };
}

// Oldest first, as the SQL answers: the table shows the newest first. Closing stock is 7 = the units of "Silla".
const MOVEMENTS = {
  kind: 'rows',
  rows: [
    { transaction_id: 'T1', movement_date: '2024-01-10', doc_type_name: 'Albarán de entrada', doc_kind: 'goods-receipt', document_no: 'GR-1', bpartner_name: 'Proveedor', warehouse_name: 'Almacén 1', qty_in: 10, qty_out: 0, running_qty: 10, qty: 10, unit_cost: 10, source_table: 'M_InOut', source_doc_id: 'DOC1' },
    { transaction_id: 'T2', movement_date: '2024-02-01', doc_type_name: 'Albarán de salida', doc_kind: 'goods-shipment', document_no: 'GS-1', bpartner_name: 'Cliente', warehouse_name: 'Almacén 1', qty_in: 0, qty_out: 4, running_qty: 6, qty: -4, unit_cost: 10, source_table: 'M_InOut', source_doc_id: 'DOC2' },
    { transaction_id: 'T3', movement_date: '2024-02-20', doc_type_name: 'Albarán de entrada', doc_kind: 'goods-receipt', document_no: 'GR-2', bpartner_name: 'Proveedor', warehouse_name: 'Almacén 1', qty_in: 1, qty_out: 0, running_qty: 7, qty: 1, unit_cost: 10, source_table: 'M_InOut', source_doc_id: 'DOC3' },
  ],
  openingRows: [{ opening_qty: 0 }],
};
const docLine = (lineNo, productId, value, name, qty, cost) => ({
  doc_kind: 'M_InOut', doc_type_name: 'Albarán de entrada', document_no: 'GR-2', document_date: '2024-02-20', status_name: 'Completado', is_sales: false,
  bpartner_name: 'Proveedor', warehouse_name: 'Almacén 1', line_no: lineNo, product_id: productId, product_value: value, product_name: name, qty, unit_cost: cost,
  invoice_no: 'FC-7', invoice_doctype: 'Factura de compra', has_accounting: true,
});
const DOCUMENT = { kind: 'rows', rows: [docLine(10, 'P1', 'SK-1', 'Silla', 1, 10), docLine(20, 'P2', 'SK-2', 'Mesa', 2, 30)] };

const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function installMocks(page) {
  const seen = { stock: [], movements: [], document: [], render: [] };
  const year = new Date().getFullYear();
  // Playwright tries the last registered route first: the catch-all goes before the specific ones.
  await page.route('**/api/reports', (route) => (route.request().method() === 'GET' ? route.fulfill(json(MANIFEST)) : route.fallback()));
  await page.route('**/sws/report-selectors/**', (route) => route.fulfill(json({ items: [] })));
  await page.route('**/sws/report-selectors/warehouse**', (route) => route.fulfill(json({ items: [{ id: 'W1', name: 'Almacén 1' }] })));
  await page.route('**/sws/report-selectors/year**', (route) => route.fulfill(json({
    items: [{ id: 'Y1', name: String(year), startDate: `${year}-01-01`, endDate: `${year}-12-31` }],
  })));
  await page.route('**/api/reports/*/query', (route) => {
    const id = route.request().url().split('/api/reports/')[1].split('/')[0];
    const { params } = route.request().postDataJSON();
    if (id === 'inventory-stock-movements') { seen.movements.push(params); return route.fulfill(json(MOVEMENTS)); }
    if (id === 'inventory-stock-document') { seen.document.push(params); return route.fulfill(json(DOCUMENT)); }
    seen.stock.push(params);
    return route.fulfill(json(stockAnswer(params)));
  });
  await page.route('**/api/reports/*/render', (route) => {
    seen.render.push({ url: route.request().url(), body: route.request().postDataJSON() });
    return route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4' });
  });
  return seen;
}

const rows = (page) => page.getByTestId('DynamicStockTable__row');
const last = (list) => list.at(-1);

async function open(page, search = '') {
  const seen = await installMocks(page);
  await page.goto(`${REPORT}${search}`);
  await expect(rows(page).first()).toBeVisible();
  return seen;
}

test.describe('Inventory Stock report — interactive view (ETP-6417)', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('flag off: the old viewer opens and still runs the report, with its exports enabled', async ({ page }) => {
    test.skip(FLAG_ON, 'server started with dynamic-stock-report on');
    const seen = await installMocks(page);
    await page.goto(REPORT);
    await expect(page.getByTestId('action-cancel')).toBeVisible();
    await expect(page.getByTestId('DynamicReportView')).toHaveCount(0);
    await expect(page.getByRole('button', { name: t('runReport') })).toBeEnabled();
    for (const name of ['PDF', 'Excel', 'CSV']) await expect(page.getByRole('button', { name, exact: true })).toBeEnabled();
    await page.getByRole('button', { name: t('runReport') }).click();
    await expect.poll(() => seen.render.length).toBeGreaterThan(0);
    expect(seen.render[0].url).toContain(`/api/reports/${REPORT_ID}/render`);
  });

  test.describe('flag on', () => {
    test.beforeEach(async ({ page }) => {
      test.skip(!FLAG_ON, SKIP_REASON);
      // A wide viewport on purpose: turning a comparison on folds the panel at any width (CP-21), this one included.
      await page.setViewportSize({ width: 1440, height: 900 });
    });

    test('opens grouped with its KPIs; a date shortcut sends a new query; Nivel folds and unfolds without one', async ({ page }) => {
      const seen = await open(page);
      await expect(page.getByTestId('DynamicReportView')).toBeVisible();
      await expect(page.getByTestId('DynamicStockKpis')).toBeVisible();
      // Three cards: no "Unidades" one, the stock mixes units of measure (CP-26).
      await expect(page.getByTestId('DynamicStockKpis__units')).toHaveCount(0);
      await expect(page.getByTestId('DynamicStockKpis').locator('> *')).toHaveCount(3);
      // The stock value keeps its cents (200,50 €, never "201 €").
      await expect(page.getByTestId('DynamicStockKpis__stockValueValue')).toContainText(/200[.,]50/);
      await expect(page.getByTestId('DynamicStockTable__totals')).toBeVisible();
      expect(seen.stock[0]).toMatchObject({ groupBy: 'warehouse', thenBy: 'none', compareDate: '', includeZeroStock: 'false' });
      // Two group-level options on load: the groups open down to their items.
      await expect(rows(page)).toHaveCount(5);
      await expect(page.getByTestId('DynamicStockPanel__level-2')).toHaveAttribute('aria-pressed', 'true');

      const sent = seen.stock.length;
      await page.getByTestId('DynamicStockPanel__level-1').click();
      await expect(rows(page)).toHaveCount(2);
      await expect(page.getByTestId('DynamicStockPanel__level-1')).toHaveAttribute('aria-pressed', 'true');
      await page.getByTestId('DynamicStockPanel__level-2').click();
      await expect(rows(page)).toHaveCount(5);
      await page.waitForTimeout(600); // longer than the query debounce
      expect(seen.stock).toHaveLength(sent); // folding is local

      const now = new Date();
      const lastMonthEnd = isoOf(new Date(now.getFullYear(), now.getMonth(), 0));
      await page.getByTestId('DynamicReportPanel__shortcut-lastMonthEnd').click();
      await expect.poll(() => last(seen.stock).dateTo).toBe(lastMonthEnd);
      await expect(page.getByTestId('DynamicReportPanel__shortcut-lastMonthEnd')).toHaveAttribute('aria-pressed', 'true');
    });

    test('Mostrar moves the sort to the measure that stays visible', async ({ page }) => {
      const seen = await open(page);
      const th = (field) => page.locator(`th:has([data-testid="DynamicStockTable__sort-${field}"])`);
      await page.getByTestId('DynamicStockTable__sort-qty').click();
      await expect.poll(() => last(seen.stock)).toMatchObject({ sortBy: 'qty', sortDir: 'desc' });
      await expect(th('qty')).toHaveAttribute('aria-sort', 'descending');

      await chooseReportOption(page, 'DynamicReportPanel__measure', 'value');
      await expect.poll(() => last(seen.stock)).toMatchObject({ sortBy: 'value', sortDir: 'desc' });
      await expect(th('value')).toHaveAttribute('aria-sort', 'descending');
      await expect(page.getByTestId('DynamicStockTable__sort-qty')).toHaveCount(0);

      await chooseReportOption(page, 'DynamicReportPanel__measure', 'units');
      await expect.poll(() => last(seen.stock)).toMatchObject({ sortBy: 'qty' });
      await expect(th('qty')).toHaveAttribute('aria-sort', 'descending');
    });

    test('"Misma fecha año anterior" on 29 February resolves to 28 February of the previous year', async ({ page }) => {
      const seen = await open(page, `&dateTo=${LEAP_DAY}`);
      expect(seen.stock[0].dateTo).toBe(LEAP_DAY);
      await chooseReportOption(page, 'DynamicReportPanel__compare', 'same-last-year');
      await expect.poll(() => last(seen.stock).compareDate).toBe('2023-02-28');
      await expect(page.getByTestId('DynamicReportView__chip-compare')).toContainText(fmtDate('2023-02-28'));
      await expect(page.getByTestId('DynamicStockTable__units-cur')).toHaveText(fmtDate(LEAP_DAY));
      await expect(page.getByTestId('DynamicStockTable__units-ref')).toHaveText(fmtDate('2023-02-28'));
      await expect(page.getByTestId('DynamicStockKpis__stockValueRef')).toContainText(fmtDate('2023-02-28'));
    });

    test('comparison headers per measure; the cost column shows at both dates while comparing', async ({ page }) => {
      await open(page, `&dateTo=${LEAP_DAY}`);
      await expect(page.getByTestId('DynamicStockTable__avgCostHead')).toHaveCount(1); // both measures, no comparison: a single cost column
      await chooseReportOption(page, 'DynamicReportPanel__compare', 'previous-month');
      await expect(page.getByTestId('DynamicStockTable__units-ref')).toBeVisible();
      await expect(page.getByTestId('DynamicStockTable__avgCostHead')).toHaveCount(1); // one cost header over a column per date
      await expect(page.getByTestId('DynamicStockTable__cost-cur')).toBeVisible();
      await expect(page.getByTestId('DynamicStockTable__cost-ref')).toBeVisible();
      // All three KPI cards compare, "Productos sin stock" too (CP-22): 1 now against 2 then.
      await expect(page.getByTestId('DynamicStockKpis__withoutStockRef')).toContainText(fmtDate('2024-01-31'));
      await expect(page.getByTestId('DynamicStockKpis__withoutStockDelta')).toContainText('1');
      await expect(page.getByTestId('DynamicStockKpis__stockValueRef')).toContainText(/220[.,]25/);
      await expect(page.getByTestId('DynamicStockKpis__stockValueDelta')).toContainText(/19[.,]75/);
      // A row with no change says "—" in Var. and in Var. %; one that changed keeps its figure (Lámpara did not change, Silla did).
      const lampara = rows(page).filter({ has: page.getByTestId('DynamicStockTable__name').getByText('Lámpara', { exact: true }) });
      await expect(lampara.getByTestId('DynamicStockTable__valueVariation')).toHaveText('—');
      await expect(lampara.getByTestId('DynamicStockTable__valueVariationPct')).toHaveText('—');
      const silla = rows(page).filter({ has: page.getByTestId('DynamicStockTable__name').getByText('Silla', { exact: true }) });
      await expect(silla.getByTestId('DynamicStockTable__valueVariationPct')).toContainText('▼');

      // Cantidad, unidad y valor: the quantity has date, compared date and Var. (and its unit after it); value adds Var. € and Var. %
      await expect(page.getByTestId('DynamicStockTable__units-var')).toHaveText(t('stockReportVariation'));
      await expect(page.getByTestId('DynamicStockTable__units-pct')).toHaveCount(0);
      await expect(page.getByTestId('DynamicStockTable__value-cur')).toHaveText(fmtDate(LEAP_DAY));
      await expect(page.getByTestId('DynamicStockTable__value-ref')).toHaveText(fmtDate('2024-01-31'));
      await expect(page.getByTestId('DynamicStockTable__value-var')).toHaveText(t('stockReportVariationValue', { symbol: '€' }));
      await expect(page.getByTestId('DynamicStockTable__value-pct')).toHaveText(t('stockReportVariationPct'));
      await expect(page.locator('th:has([data-testid="DynamicStockTable__sort-value"])')).toContainText(t('stockReportValueCurrency', { symbol: '€' }));

      // Turning the comparison on folded the panel (CP-21): open it again to change the measure.
      await page.getByTestId('DynamicReportPanel__expand').click();

      // Only units: its Var. % column comes back, the value columns go.
      await chooseReportOption(page, 'DynamicReportPanel__measure', 'units');
      await expect(page.getByTestId('DynamicStockTable__units-pct')).toHaveText(t('stockReportVariationPct'));
      await expect(page.getByTestId('DynamicStockTable__value-cur')).toHaveCount(0);
      await expect(page.getByTestId('DynamicStockTable__unitsVariationPct').first()).toBeVisible();

      // Only value: the units columns go.
      await chooseReportOption(page, 'DynamicReportPanel__measure', 'value');
      await expect(page.getByTestId('DynamicStockTable__units-cur')).toHaveCount(0);
      await expect(page.getByTestId('DynamicStockTable__value-pct')).toBeVisible();
    });

    test('turning a comparison on folds the panel with a toast, at any width and with any measure, for the session only', async ({ page }) => {
      // Wide, with both measures (the 1440 case that used to stay open).
      await open(page);
      await chooseReportOption(page, 'DynamicReportPanel__compare', 'previous-month');
      await expect(page.getByTestId('DynamicStockTable__units-ref')).toBeVisible();
      await expect(page.getByTestId('DynamicReportPanel__strip')).toBeVisible();
      await expect(page.getByText(t('stockReportPanelFolded'))).toBeVisible();
      await expect(page.getByTestId('DynamicReportPanel__expand')).toHaveAttribute('aria-expanded', 'false');
      // Session only: the automatic fold stored nothing. Checked here, before the user's own click below: a manual toggle
      // is the user's choice and does persist (useReportLayout `autoCollapse` passes `persist: false`, `togglePanel` by hand does not).
      const saved = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('etendo.reports.panel.collapsed:')));
      expect(saved).toHaveLength(0);

      // Open again: another comparison mode does not fold it a second time (the comparison was already on).
      await page.getByTestId('DynamicReportPanel__expand').click();
      await chooseReportOption(page, 'DynamicReportPanel__compare', 'same-last-year');
      await expect(page.getByTestId('DynamicReportPanel__strip')).toHaveCount(0);

      // Turned off and on again, with a single measure and a narrow viewport: it folds too.
      await chooseReportOption(page, 'DynamicReportPanel__compare', '');
      await page.setViewportSize({ width: 1024, height: 900 });
      await chooseReportOption(page, 'DynamicReportPanel__measure', 'units');
      await chooseReportOption(page, 'DynamicReportPanel__compare', 'previous-month');
      await expect(page.getByTestId('DynamicReportPanel__strip')).toBeVisible();

    });

    // One page load per test: the app shell takes seconds to boot, four loads in one test crowd the 60 s budget.
    for (const cmp of ['previous-month', 'same-last-year', 'custom&compareDate=2026-10-01']) {
      test(`opening the page with compare=${cmp.split('&')[0]} in the URL folds the panel (no overflow) and saves nothing`, async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 900 });
        await open(page, `&compare=${cmp}`);
        await expect(page.getByTestId('DynamicStockTable__units-ref')).toBeVisible();
        await expect(page.getByTestId('DynamicReportPanel__strip')).toBeVisible();
        const saved = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('etendo.reports.panel.collapsed:')));
        expect(saved).toHaveLength(0);
        // The user can reopen it from the sidebar.
        await page.getByTestId('DynamicReportPanel__expand').click();
        await expect(page.getByTestId('DynamicReportPanel__strip')).toHaveCount(0);
      });
    }

    test('opening the page without a comparison in the URL leaves the panel open', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await open(page);
      await expect(page.getByTestId('DynamicReportPanel__strip')).toHaveCount(0);
    });

    test('a reload keeps the date, the filters, the grouping, the measure and the comparison', async ({ page }) => {
      const seen = await open(page, `&dateTo=${LEAP_DAY}&M_Warehouse_ID=W1`);
      await expect(page.getByTestId('DynamicReportView__chip-M_Warehouse_ID')).toContainText('Almacén 1');
      await chooseReportOption(page, 'DynamicReportPanel__groupBy', 'category');
      await chooseReportOption(page, 'DynamicReportPanel__thenBy', 'warehouse');
      await chooseReportOption(page, 'DynamicReportPanel__measure', 'units');
      await chooseReportOption(page, 'DynamicReportPanel__compare', 'same-last-year');
      await expect.poll(() => last(seen.stock)).toMatchObject({
        dateTo: LEAP_DAY, compareDate: '2023-02-28', groupBy: 'category', thenBy: 'warehouse', M_Warehouse_ID: 'W1',
      });
      await expect(page).toHaveURL(/dateTo=2024-02-29/);
      await expect(page).toHaveURL(/groupBy=category/);
      await expect(page).toHaveURL(/thenBy=warehouse/);
      await expect(page).toHaveURL(/measure=units/);
      await expect(page).toHaveURL(/compare=same-last-year/);
      await expect(page).toHaveURL(/M_Warehouse_ID=W1/);

      const before = last(seen.stock);
      seen.stock.length = 0;
      await page.reload();
      await expect(rows(page).first()).toBeVisible();
      expect(seen.stock[0]).toEqual(before);
      // The comparison in the URL folds the panel on load: reopen it to read the controls.
      await page.getByTestId('DynamicReportPanel__expand').click();
      await expect(page.getByTestId('DynamicReportPanel__groupBy')).toHaveAttribute('data-value', 'category');
      await expect(page.getByTestId('DynamicReportPanel__thenBy')).toHaveAttribute('data-value', 'warehouse');
      await expect(page.getByTestId('DynamicReportPanel__measure')).toHaveAttribute('data-value', 'units');
      await expect(page.getByTestId('DynamicReportPanel__compare')).toHaveAttribute('data-value', 'same-last-year');
      await expect(page.getByTestId('DynamicReportView__chip-M_Warehouse_ID')).toContainText('Almacén 1');
    });

    test('the exports send the current date, filters, grouping, measure, comparison and the open and visible nodes', async ({ page }) => {
      const seen = await open(page, `&dateTo=${LEAP_DAY}&M_Warehouse_ID=W1&measure=units`);
      await chooseReportOption(page, 'DynamicReportPanel__compare', 'same-last-year');
      await expect(page.getByTestId('DynamicStockTable__units-ref')).toBeVisible();

      await page.getByTestId('DynamicReportView__export-pdf').click();
      await expect.poll(() => seen.render.length).toBe(1);
      expect(seen.render[0].url).toContain(`/api/reports/${REPORT_ID}/render`);
      expect(seen.render[0].body).toMatchObject({ format: 'pdf' });
      expect(seen.render[0].body.params).toMatchObject({
        dateTo: LEAP_DAY, compareDate: '2023-02-28', groupBy: 'warehouse', thenBy: 'none', measure: 'units', M_Warehouse_ID: 'W1',
        // Both warehouses are open (the level the table opened on) and every row is on screen.
        expandedNodeIds: 'warehouse:W1,warehouse:W2',
        visibleNodeIds: 'warehouse:W1,warehouse:W1|item:W1:P1,warehouse:W1|item:W1:P2,warehouse:W2,warehouse:W2|item:W2:P3',
      });

      // Folded to the groups: nothing open, only the two group rows (the comparison folded the panel: open it to reach "Nivel").
      await page.getByTestId('DynamicReportPanel__expand').click();
      await page.getByTestId('DynamicStockPanel__level-1').click();
      await expect(rows(page)).toHaveCount(2);
      await page.getByTestId('DynamicReportView__export-xlsx').click();
      await expect.poll(() => seen.render.length).toBe(2);
      expect(seen.render[1].body).toMatchObject({ format: 'xlsx' });
      expect(seen.render[1].body.params).toMatchObject({ expandedNodeIds: 'none', visibleNodeIds: 'warehouse:W1,warehouse:W2', measure: 'units' });

      await page.getByTestId('DynamicReportView__export-csv').click();
      await expect.poll(() => seen.render.length).toBe(3);
      expect(seen.render[2].body).toMatchObject({ format: 'csv' });
    });

    test('the units of a product open its movements newest first; a movement opens its document', async ({ page }) => {
      const seen = await open(page, `&dateTo=${LEAP_DAY}`);
      const silla = page.locator('[data-testid="DynamicStockTable__row"][data-node-id="warehouse:W1|item:W1:P1"]');
      await silla.getByTestId('DynamicStockTable__unitsDrill').click();

      const panel = page.getByTestId('DynamicStockDrillPanel');
      await expect(panel.getByTestId('DynamicStockDrill__row')).toHaveCount(3);
      expect(last(seen.movements)).toMatchObject({ M_Product_ID: 'P1', M_Warehouse_ID: 'W1', dateFrom: '2024-01-01', dateTo: LEAP_DAY });
      await expect(panel.getByTestId('DynamicStockDrill__title')).toContainText('Silla');
      // Newest first.
      await expect(panel.getByTestId('DynamicStockDrill__row').first()).toContainText('GR-2');
      await expect(panel.getByTestId('DynamicStockDrill__row').last()).toContainText('GR-1');
      // "Stock al …", + and − summary, and the closing stock that matches the figure clicked.
      await expect(panel.getByText(t('stockReportStockAt', { date: fmtDate('2023-12-31') }))).toBeVisible();
      await expect(panel.getByText(t('stockReportStockAt', { date: fmtDate(LEAP_DAY) }))).toBeVisible();
      await expect(panel.getByTestId('DynamicStockDrill__ins')).toHaveText('+11');
      await expect(panel.getByTestId('DynamicStockDrill__outs')).toHaveText('−4');
      await expect(panel.getByTestId('DynamicStockDrill__closing')).toHaveText('7');
      await expect(panel.getByTestId('DynamicStockDrill__closingCheck')).toHaveText(t('stockReportClosingMatches', { closing: '7', clicked: '7' }));
      // Footer.
      await expect(panel.getByTestId('DynamicStockDrill__count')).toContainText(t('stockReportMovementsCountMany', { count: '3' }));
      // With the direction filter on the footer counts what is shown, out of all: "2 de 3 movimientos".
      const direction = panel.getByTestId('product-movements-direction');
      await direction.getByRole('button', { name: t('productMovementsIn') }).click();
      await expect(panel.getByTestId('DynamicStockDrill__row')).toHaveCount(2);
      await expect(panel.getByTestId('DynamicStockDrill__count')).toContainText(t('stockReportMovementsCountFiltered', { shown: '2', count: '3' }));
      await direction.getByRole('button', { name: t('all') }).click();
      await expect(panel.getByTestId('DynamicStockDrill__count')).toContainText(t('stockReportMovementsCountMany', { count: '3' }));

      // A row opens the whole document: every line, the total, the status and what is related.
      await panel.getByTestId('DynamicStockDrill__row').first().click();
      await expect(panel.getByTestId('DynamicStockDrill__sourceDocument')).toBeVisible();
      expect(last(seen.document)).toMatchObject({ sourceTable: 'M_InOut', docId: 'DOC3' });
      await expect(panel.getByTestId('DynamicStockDrill__docLine')).toHaveCount(2);
      await expect(panel.getByTestId('DynamicStockDrill__docTotal')).toContainText(t('stockReportTotal'));
      await expect(panel.getByTestId('DynamicStockDrill__docStatus')).toHaveText('Completado');
      await expect(panel.getByTestId('DynamicStockDrill__docTitle')).toContainText('GR-2');
      await expect(panel.getByTestId('DynamicStockDrill__related')).toContainText(t('stockReportRelated'));
      await expect(panel.getByTestId('DynamicStockDrill__related')).toContainText('FC-7');
      await expect(panel.getByTestId('DynamicStockDrill__related')).toContainText(t('stockReportAccountingEntry'));

      // The product crumb goes back to the movements.
      await panel.getByTestId('DynamicStockDrill__crumb-product').click();
      await expect(panel.getByTestId('DynamicStockDrill__row')).toHaveCount(3);
    });

    // CP-26: the quantity is never summed across units of measure; every product shows its unit.
    test('the quantity column is "Cantidad" with each product\'s unit; a group that mixes units shows "—" and its value still sums', async ({ page }) => {
      await open(page);
      await expect(page.locator('th:has([data-testid="DynamicStockTable__sort-qty"])')).toContainText(t('stockReportQuantity'));
      await expect(page.getByTestId('DynamicStockTable__uomHead')).toHaveText(t('stockReportUom'));
      const row = (name) => rows(page).filter({ has: page.getByTestId('DynamicStockTable__name').getByText(name, { exact: true }) });
      await expect(row('Silla').getByTestId('DynamicStockTable__uom')).toHaveText('Ud');
      await expect(row('Mesa').getByTestId('DynamicStockTable__uom')).toHaveText('Kg');
      // Almacén 1 holds 7 Ud + 3 Kg: "—" instead of 10, no unit; 160 € is still its value.
      await expect(row('Almacén 1').getByTestId('DynamicStockTable__unitsMixed')).toHaveText('—');
      await expect(row('Almacén 1').getByTestId('DynamicStockTable__uom')).toHaveText('');
      await expect(row('Almacén 1')).toContainText('160');
      // Almacén 2 is units only: its quantity and unit show.
      await expect(row('Almacén 2').getByTestId('DynamicStockTable__unitsDrill').or(row('Almacén 2').locator('td').nth(1))).toContainText('4');
      await expect(row('Almacén 2').getByTestId('DynamicStockTable__uom')).toHaveText('Ud');
      // The total mixes them too.
      await expect(page.getByTestId('DynamicStockTable__totals').getByTestId('DynamicStockTable__unitsMixed')).toHaveText('—');
      await expect(page.getByTestId('DynamicStockTable__totals')).toContainText('200');

      // "Mostrar": the same three values, now worded Cantidad, unidad y valor / Cantidad y unidad / Valor.
      await chooseReportOption(page, 'DynamicReportPanel__measure', 'units');
      await expect(page.getByTestId('DynamicStockTable__uomHead')).toBeVisible();
      await chooseReportOption(page, 'DynamicReportPanel__measure', 'value');
      await expect(page.getByTestId('DynamicStockTable__uomHead')).toHaveCount(0);
      await expect(page.getByTestId('DynamicStockTable__uom')).toHaveCount(0);
    });

    test('with a comparison a mixed group has "—" for the quantity, its compared figure and its change', async ({ page }) => {
      await open(page, `&dateTo=${LEAP_DAY}`);
      await chooseReportOption(page, 'DynamicReportPanel__compare', 'previous-month');
      const w1 = rows(page).filter({ has: page.getByTestId('DynamicStockTable__name').getByText('Almacén 1', { exact: true }) });
      await expect(w1.getByTestId('DynamicStockTable__unitsMixed')).toHaveText('—');
      await expect(w1.getByTestId('DynamicStockTable__unitsRef')).toHaveText('—');
      await expect(w1.getByTestId('DynamicStockTable__unitsVariation')).toHaveText('—');
      await expect(w1.getByTestId('DynamicStockTable__valueVariation')).not.toHaveText('—');
    });

    test('"Productos sin stock" offers to include them, and turns "Incluir productos sin stock" on', async ({ page }) => {
      const seen = await open(page);
      await expect(page.getByTestId('DynamicStockKpis__withoutStockValue')).toHaveText('1');
      await expect(page.getByTestId('DynamicReportPanel__toggle-includeZeroStock')).not.toBeChecked();
      await expect(rows(page)).toHaveCount(5);
      await page.getByTestId('DynamicStockKpis__showZero').click();
      await expect.poll(() => last(seen.stock).includeZeroStock).toBe('true');
      await expect(page.getByTestId('DynamicReportPanel__toggle-includeZeroStock')).toBeChecked();
      await expect(rows(page)).toHaveCount(6);
      await expect(page.getByTestId('DynamicStockTable__noStock')).toHaveText(t('stockReportNoStock'));
      // CP-27: the column is "Coste" and a product with no stock still shows its cost (12,50), its value 0, and a group none.
      await expect(page.getByTestId('DynamicStockTable__avgCostHead')).toHaveText(t('stockReportCost'));
      const taburete = rows(page).filter({ has: page.getByTestId('DynamicStockTable__name').getByText('Taburete', { exact: true }) });
      await expect(taburete.getByTestId('DynamicStockTable__avgCost')).toContainText(/12[.,]50/);
      await expect(rows(page).filter({ has: page.getByTestId('DynamicStockTable__name').getByText('Almacén 2', { exact: true }) }).getByTestId('DynamicStockTable__avgCost')).toHaveText('');
      await expect(page.getByTestId('DynamicStockKpis__showZero')).toHaveCount(0);

      // ETP-6942: real text widths, so only a browser shows it.
      await test.step('long names, codes and tags fit a narrow box; with a comparison the table scrolls and Concepto stays in view', async () => {
        const LONG = 'Estantería modular de acero galvanizado con cinco baldas regulables';
        await page.route(`**/api/reports/${REPORT_ID}/query`, (route) => {
          const { params } = route.request().postDataJSON();
          const compared = Boolean(params.compareDate);
          return route.fulfill(json({
            ...stockAnswer(params),
            rows: [
              group('W1', 'Almacén central de distribución y logística de la zona norte', 1234567, 98765432.1, 2, compared, 'Ud'),
              item('W1', 'Almacén 1', 'P1', 'REF-2024-ESTANTERIA-GALV-000123', LONG, 1234567, 98765432.1, compared),
              { ...item('W1', 'Almacén 1', 'P2', 'REF-2024-ESTANTERIA-GALV-000124', `${LONG} (repuesto)`, 0, 0, compared, 'Ud', { cost: 1234.5 }), soldOut: compared },
            ],
          }));
        });
        await page.setViewportSize({ width: 1024, height: 900 });
        await page.getByTestId('DynamicReportPanel__shortcut-lastMonthEnd').click(); // asks for the long rows
        await expect(rows(page)).toHaveCount(3);
        await expect(page.getByTestId('DynamicStockTable__noStock')).toBeVisible();
        const box = page.getByTestId('DynamicReportTable__scroll');
        const overflow = () => box.evaluate((el) => el.scrollWidth - el.clientWidth);
        await expect(page.getByTestId('DynamicReportPanel__strip')).toHaveCount(0); // the panel is open: the narrowest box
        expect(await overflow()).toBeLessThanOrEqual(1);

        await chooseReportOption(page, 'DynamicReportPanel__compare', 'previous-month');
        await expect(page.getByTestId('DynamicStockTable__soldOut')).toBeVisible();
        await expect(page.getByTestId('DynamicReportPanel__strip')).toBeVisible();
        await expect.poll(overflow).toBeGreaterThan(1);
        const scrolled = await box.evaluate((el) => {
          el.scrollLeft = el.scrollWidth;
          const left = (node) => node.getBoundingClientRect().left - el.getBoundingClientRect().left;
          const [concept, figure] = el.querySelector('tbody tr').children;
          return { scrollLeft: el.scrollLeft, concept: left(concept), figure: left(figure) };
        });
        expect(scrolled.scrollLeft).toBeGreaterThan(1);
        expect(Math.abs(scrolled.concept)).toBeLessThanOrEqual(1);
        expect(scrolled.figure).toBeLessThan(await rows(page).first().locator('td').first().evaluate((el) => el.offsetWidth)); // the figures moved under it
      });
    });

    // ETP-6711: products that never had a movement. The resize handle of the drill panels (role="separator") is not covered here:
    // it comes from core's resizable sheet, which this bundle only has once the core version with it is published.
    test('a product with no stock history is tagged, has no drill and no figures, its group says why, and the picker lists the stockable products', async ({ page }) => {
      const NOTE = 'Nunca tuvieron entradas ni salidas en ningún almacén';
      await installMocks(page);
      await page.route('**/api/reports/inventory-stock-report/query', (route) => route.fulfill(json({
        ...stockAnswer({ groupBy: 'warehouse', thenBy: 'none' }),
        rows: [
          group('W1', 'Almacén 1', 7, 70, 1, false, 'Ud'),
          item('W1', 'Almacén 1', 'P1', 'SK-1', 'Silla', 7, 70, false),
          { ...group('__no_history__', 'Sin historial de stock', 0, 0, 1, false, 'Ud'), value: null, noHistory: true, note: NOTE },
          { ...item('__no_history__', '', 'P9', 'SK-9', 'Sofá', 0, 0, false, 'Ud'), warehouse_id: '', warehouse_name: '', value: null, unit_cost: null, noHistory: true },
        ],
        kpis: { ...stockAnswer({}).kpis, productCount: 2, productsWithStock: 1, productsWithoutStock: 1, productsNoHistory: 1 },
      })));
      const selectorUrls = [];
      page.on('request', (req) => { if (req.url().includes('/sws/report-selectors/')) selectorUrls.push(req.url()); });
      await page.goto(`${REPORT}&M_Product_ID=P9`);
      await expect(rows(page).first()).toBeVisible();

      const sofa = rows(page).filter({ has: page.getByTestId('DynamicStockTable__name').getByText('Sofá', { exact: true }) });
      await expect(sofa.getByTestId('DynamicStockTable__noHistory')).toHaveText(t('stockReportNoHistory'));
      await expect(page.getByTestId('DynamicStockTable__noStock')).toHaveCount(0);
      await expect(page.getByTestId('DynamicStockTable__note')).toHaveText(NOTE);
      await expect(sofa.getByTestId('DynamicStockTable__unitsDrill')).toHaveCount(0);
      await expect(sofa.locator('td').last()).toHaveText('—'); // the value: the last column, without a test id of its own
      await expect(sofa.getByTestId('DynamicStockTable__avgCost')).toHaveText('—');
      await expect(page.getByTestId('DynamicStockKpis__noHistory')).toBeVisible();
      // The picked product resolves its name through the stockable selector, never the contract's `product` one.
      await expect.poll(() => selectorUrls.some((u) => u.includes('/report-selectors/product-stockable?ids=P9'))).toBe(true);
      expect(selectorUrls.filter((u) => /\/report-selectors\/product(-all)?\?/.test(u))).toEqual([]);
    });
  });
});
