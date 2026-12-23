import { test, expect } from '../../helpers/test.js';
import { readFileSync } from 'node:fs';
import { login } from '../../helpers/auth.js';
import { t } from '../../helpers/i18n.js';
import { chooseReportOption } from '../../helpers/selectors.js';

// @covers tools/app-shell/src/components/reports/dynamic/DynamicJournalView.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicReportPanel.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicDrillPanel.jsx
// @covers tools/app-shell/src/components/reports/dynamic/reportUrlState.js
// @covers tools/app-shell/src/pages/ReportViewerPage.jsx

/**
 * Journal Entries, interactive view (ETP-6513, flag `dynamic-reports`, mocked).
 *
 * Considered extending dynamic-profit-loss.mocked.spec.js: it drives the account tree (rows, folding,
 * ledger-first drill), while the Journal is an entry list with its own panel filters and an entry-first
 * drill, so it gets its own spec.
 *
 * Pins what only shows end to end: the list loads on its own, an entry opens and closes on screen
 * (no request), the month grouping adds bands, the type filter narrows the loaded rows without a request and
 * lives in the URL (a reload sends it to the server), and an entry number drills to the entry's lines. The flag is fixed when Vite starts, so the
 * flag-on tests skip themselves unless the server has it (see dynamic-profit-loss.mocked.spec.js):
 *
 *   VITE_FEATURE_FLAGS='{"dynamic-reports":true}' npx vite --port 3105
 *   E2E_USE_MOCK=1 BASE_URL=http://localhost:3105 E2E_DYNAMIC_REPORTS_FLAG=on \
 *     npx playwright test tests/flows/accounting/dynamic-journal-entries.mocked.spec.js --project=mocked
 */

const FLAG_ON = process.env.E2E_DYNAMIC_REPORTS_FLAG === 'on';
const REPORT = '/report-viewer?report=report-journal-entries';
const SKIP_MSG = 'needs VITE_FEATURE_FLAGS={"dynamic-reports":true} and E2E_DYNAMIC_REPORTS_FLAG=on';

const line = (group, day, no, dr, cr, account, extra = {}) => ({
  fact_acct_group_id: group, dateacct: day, entry_no: no, docbasetype: 'ARI', isreturn: 'N', document_type: 'AR Invoice',
  documentno: `F-${no}`, entry_family: 'invoice', bpname: 'Acme', entry_description: '', account_id: `A${account[0]}`,
  account_no: account[0], account_name: account[1], amtacctdr: dr, amtacctcr: cr, entry_balanced: true, entry_partial: false, ...extra,
});
const ROWS = [
  line('G1', '2026-01-10', 1, 100, 0, ['430', 'Clientes']),
  line('G1', '2026-01-10', 1, 0, 100, ['700', 'Ventas']),
  line('G2', '2026-02-05', 2, 50, 0, ['572', 'Bancos'], { entry_family: 'payment', docbasetype: 'APP', document_type: 'AP Payment', bpname: 'Beta' }),
  line('G2', '2026-02-05', 2, 0, 50, ['400', 'Proveedores'], { entry_family: 'payment', docbasetype: 'APP', bpname: 'Beta' }),
];
const ENTRY = {
  kind: 'rows',
  rows: [
    { document_type: 'Factura', account_id: 'A430', account_no: '430', account_name: 'Clientes', amtacctdr: 100, amtacctcr: 0, doc_window: 'sales-invoice', doc_record_id: 'INV1', doc_query_key: '', doc_query_value: '' },
    { document_type: 'Factura', account_id: 'A700', account_no: '700', account_name: 'Ventas', amtacctdr: 0, amtacctcr: 100, doc_window: 'sales-invoice', doc_record_id: 'INV1', doc_query_key: '', doc_query_value: '' },
  ],
};

const CONTRACT = JSON.parse(readFileSync(new URL('../../../../artifacts/report-journal-entries/report-contract.json', import.meta.url), 'utf8'));
const MANIFEST = [{
  id: CONTRACT.reportId,
  title: CONTRACT.title,
  type: CONTRACT.type,
  category: CONTRACT.category || 'other',
  orientation: CONTRACT.orientation,
  outputs: CONTRACT.outputs,
  body: CONTRACT.body,
  parameters: CONTRACT.parameters || [],
  sections: CONTRACT.sections || [],
}];

const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function installMocks(page) {
  const queries = [];
  const year = new Date().getFullYear();
  // Playwright tries the last registered route first: the catch-all goes before the specific ones.
  await page.route('**/api/reports', (route) => (route.request().method() === 'GET' ? route.fulfill(json(MANIFEST)) : route.fallback()));
  await page.route('**/sws/report-selectors/**', (route) => route.fulfill(json({ items: [] })));
  await page.route('**/sws/report-selectors/acctschema**', (route) => route.fulfill(json({ items: [{ id: 'AS1', name: 'Spain GAAP' }] })));
  await page.route('**/sws/report-selectors/year**', (route) => route.fulfill(json({
    items: [{ id: 'Y1', name: String(year), startDate: `${year}-01-01`, endDate: `${year}-12-31` }],
  })));
  await page.route('**/api/reports/report-journal-entries/query', (route) => {
    const { params } = route.request().postDataJSON();
    if (params.factAcctGroupId) return route.fulfill(json(ENTRY));
    queries.push(params);
    return route.fulfill(json({ kind: 'rows', rows: ROWS }));
  });
  return queries;
}

test.describe('Journal Entries — interactive view (ETP-6513)', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('flag off: the old viewer opens', async ({ page }) => {
    test.skip(FLAG_ON, 'server started with dynamic-reports on');
    await installMocks(page);
    await page.goto(REPORT);
    await expect(page.getByTestId('action-cancel')).toBeVisible();
    await expect(page.getByTestId('DynamicJournalView__table')).toHaveCount(0);
  });

  test('lists the entries on its own, opens and closes one on screen and groups by month', async ({ page }) => {
    test.skip(!FLAG_ON, SKIP_MSG);
    const queries = await installMocks(page);
    await page.goto(REPORT);

    const entries = page.getByTestId('DynamicJournalView__entry');
    await expect(entries).toHaveCount(2);
    expect(queries[0]).toMatchObject({ acctSchemaId: 'AS1' });
    await expect(page.getByTestId('DynamicJournalView__totalDebit')).toContainText('150');

    // Folding, searching and grouping are local: no new request.
    const sent = queries.length;
    await page.getByTestId('DynamicJournalView__toggle').first().click();
    await expect(page.getByTestId('DynamicJournalView__line')).toHaveCount(2);
    await page.getByTestId('DynamicJournalView__toggle').first().click();
    await expect(page.getByTestId('DynamicJournalView__line')).toHaveCount(0);

    await expect(page.getByTestId('DynamicJournalView__group')).toHaveCount(0);
    await chooseReportOption(page, 'DynamicReportPanel__groupBy', 'month');
    await expect(page.getByTestId('DynamicJournalView__group')).toHaveCount(2);
    await expect(page.getByTestId('DynamicReportView__chip-groupBy')).toContainText(t('journalGroupMonth'));

    await page.getByTestId('DynamicJournalView__search').fill('beta');
    await expect(entries).toHaveCount(1);
    expect(queries).toHaveLength(sent);
  });

  test('the type filter narrows on screen, is kept in the URL and survives a reload', async ({ page }) => {
    test.skip(!FLAG_ON, SKIP_MSG);
    const queries = await installMocks(page);
    await page.goto(REPORT);
    await expect(page.getByTestId('DynamicJournalView__entry')).toHaveCount(2);

    const sent = queries.length;
    await page.getByTestId('DynamicReportPanel__list-entryFamily-invoice').check();
    await expect(page.getByTestId('DynamicJournalView__entry')).toHaveCount(1);
    await expect.poll(() => new URL(page.url()).searchParams.get('entryFamily')).toBe('invoice');
    expect(queries).toHaveLength(sent);

    await page.reload();
    await expect(page.getByTestId('DynamicReportPanel__list-entryFamily-invoice')).toBeChecked();
    await expect.poll(() => queries.at(-1)?.entryFamily).toBe('invoice');
  });

  test('an entry number drills to the entry, whose line opens the document', async ({ page, context }) => {
    test.skip(!FLAG_ON, SKIP_MSG);
    await installMocks(page);
    await page.goto(REPORT);

    await page.getByTestId('DynamicJournalView__openEntry').first().click();
    const panel = page.getByTestId('DynamicDrillPanel');
    await expect(panel.getByTestId('DynamicDrillPanel__entryRow')).toHaveCount(2);
    await expect(panel.getByTestId('DynamicDrillPanel__crumb-entry')).toBeVisible();

    const [tab] = await Promise.all([
      context.waitForEvent('page'),
      panel.getByTestId('DynamicDrillPanel__openDocument').click(),
    ]);
    expect(tab.url()).toContain('INV1');
    await tab.close();
  });
});
