// @covers tools/app-shell/src/components/custom-fields/CustomFieldsTab.jsx
// @covers tools/app-shell/src/components/custom-fields/customFieldsRecord.js
import { test, expect } from '../../helpers/test.js';
import { apiAuthHeaders, login } from '../../helpers/auth.js';

/**
 * Custom fields tab as a MANUAL role — a role with access to the record's window but not to
 * Settings › Custom fields. The tab reads and writes through the record's own window
 * (`/<spec>/<entity>/<id>?attrValues=true`), so it must work without the `attribute-definition` spec.
 *
 * Live backend, gated: the manual role is environment data, not something this spec can provision.
 * The tenant must already have an active text custom field for Contacts and for Sales Order, the
 * user's role must reach both windows (read/write) and NOT the Settings window, and at least one
 * completed sales order must exist.
 *
 *   E2E_USE_MOCK=0 BASE_URL=http://localhost:3102 \
 *   E2E_MANUAL_ROLE_USER=<user> E2E_MANUAL_ROLE_PASSWORD=<password> \
 *   npx playwright test tests/flows/sales/custom-fields-manual-role.integration.spec.js --project=integration
 */
const MANUAL_USER = process.env.E2E_MANUAL_ROLE_USER;
const MANUAL_PASSWORD = process.env.E2E_MANUAL_ROLE_PASSWORD;
const RUN = process.env.E2E_USE_MOCK === '0' && Boolean(MANUAL_USER && MANUAL_PASSWORD);

const CUSTOM_FIELDS_TAB = 'tab-custom:customFields';
const CUSTOM_FIELDS_MORE_ITEM = 'detail-tab-more-item-custom:customFields';

/** Opens the Custom fields tab of the record on screen and returns its panel. */
async function openCustomFieldsTab(page) {
  // A record with many tabs (Contacts) folds the last ones into the strip's "More" menu.
  const strip = page.getByTestId('detail-tab-strip');
  await expect(strip).toBeVisible({ timeout: 20_000 });
  const tab = strip.getByTestId(CUSTOM_FIELDS_TAB);
  const more = strip.getByTestId('detail-tab-more');
  await expect(tab.or(more).first()).toBeVisible({ timeout: 20_000 });
  if (await tab.count() > 0) {
    await tab.click();
  } else {
    await more.click();
    await page.getByTestId(CUSTOM_FIELDS_MORE_ITEM).click();
  }
  const panel = page.getByTestId('custom-fields-tab-panel');
  await expect(panel).toBeVisible({ timeout: 20_000 });
  return panel;
}

/** Every request to the Settings spec, which a manual role cannot reach. */
function watchSettingsSpec(page) {
  const hits = [];
  page.on('request', (request) => {
    if (request.url().includes('/attribute-definition/')) hits.push(request.url());
  });
  return hits;
}

test.describe('Custom fields tab — manual role', () => {
  test.skip(!RUN, 'Set E2E_USE_MOCK=0, E2E_MANUAL_ROLE_USER and E2E_MANUAL_ROLE_PASSWORD');
  test.setTimeout(180_000);

  test.beforeEach(async ({ page }) => {
    await login(page, { user: MANUAL_USER, password: MANUAL_PASSWORD });
  });

  test('a contact value is saved through the window and survives a reload', async ({ page }) => {
    const settingsHits = watchSettingsSpec(page);
    await page.goto('/contacts');
    const firstRow = page.locator('tbody tr').first();
    await expect(firstRow).toBeVisible({ timeout: 30_000 });
    await firstRow.click();
    await page.waitForURL(/\/contacts\/[^/?]+/, { timeout: 20_000 });

    const panel = await openCustomFieldsTab(page);
    const input = panel.locator('input[type="text"], input:not([type]), textarea').first();
    await expect(input).toBeEditable();
    const value = `manual-${Date.now()}`;
    await input.fill(value);

    const saved = page.waitForResponse((res) => res.request().method() === 'PATCH'
      && res.url().includes('attrValues=true'));
    await panel.getByTestId('custom-fields-save').click();
    const response = await saved;
    expect(response.status()).toBe(200);
    expect(new URL(response.url()).pathname).toMatch(/\/sws\/neo\/contacts\//);
    await expect(panel.getByTestId('custom-fields-save')).toHaveCount(0);

    await page.reload();
    const reloaded = await openCustomFieldsTab(page);
    await expect(reloaded.locator('input[type="text"], input:not([type]), textarea').first()).toHaveValue(value);
    expect(settingsHits).toEqual([]);
  });

  test('a completed sales order shows the values read-only with the locked hint', async ({ page }) => {
    const settingsHits = watchSettingsSpec(page);
    await page.goto('/sales-order');
    const res = await page.request.get('/sws/neo/sales-order/header?_startRow=0&_endRow=100', {
      headers: await apiAuthHeaders(page),
    });
    expect(res.ok()).toBe(true);
    const rows = (await res.json())?.response?.data ?? [];
    const completed = rows.find((row) => row.documentStatus === 'CO');
    test.skip(!completed, 'No completed sales order visible to the manual role');

    await page.goto(`/sales-order/${completed.id}`);
    const panel = await openCustomFieldsTab(page);
    await expect(panel.getByTestId('custom-fields-locked-hint')).toBeVisible();
    const input = panel.locator('input[type="text"], input:not([type]), textarea').first();
    await expect(input).not.toBeEditable();
    await expect(panel.getByTestId('custom-fields-save')).toHaveCount(0);
    expect(settingsHits).toEqual([]);
  });
});
