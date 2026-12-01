// @covers tools/app-shell/src/windows/custom/conversion-rates/CurrencyConversionRoute.jsx
// @covers tools/app-shell/src/windows/custom/conversion-rates/LegacyConversionRatesWindow.jsx
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';

/**
 * Currency conversion behind the per-account flag `currency-conversion-v2` (ETP-6365, mocked).
 *
 * The flag is evaluated by the backend only; the SPA reads its answer, the capability
 * `currencyConversionV2` of the window-access map. So both states run in the same default run, no
 * VITE_FEATURE_FLAGS needed: login() grants every capability (flag ON), and `installFlagOff()`
 * re-stubs the map with that one capability false (flag OFF).
 *
 *  - ON: the redesigned page ("Conversión de divisas", with "Nueva divisa") is served on
 *    /conversion-rates and listed under Settings; the legacy Finance entry is hidden.
 *  - OFF: the same route serves the frozen pre-task window, titled with the old name, read-only:
 *    no "Nuevo", and a row opens a read-only form without "Eliminar". The menu shows the Finance
 *    entry and hides the Settings one.
 *
 *   cd e2e && E2E_USE_MOCK=1 npx playwright test tests/flows/finance/conversion-rates-flag.mocked.spec.js --project=mocked
 *
 * Retirement: when the flag is removed (ship branch), drop the OFF describe and keep the ON one
 * without installFlagOff, or delete this file with the legacy window.
 */

const SPEC = 'conversion-rates';

const RATE = {
  id: 'rate-e2e-1',
  currency: '100',
  'currency$_identifier': 'USD',
  toCurrency: '102',
  'toCurrency$_identifier': 'EUR',
  validFromDate: '2026-11-01',
  validToDate: '2026-12-31',
  multipleRateBy: 0.92,
  divideRateBy: 1.086957,
  sMFCRSynced: true,
};

/** Re-stub the window-access map with `currencyConversionV2` false; call after login(). */
async function installFlagOff(page) {
  await page.addInitScript(() => {
    const loginFetch = window.fetch.bind(window);
    const windowAccess = new Proxy({}, { get: () => 'full' });
    const capabilities = new Proxy({}, { get: (_t, key) => key !== 'currencyConversionV2' });
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input?.url;
      if (url && url.includes('/sws/neo/windowaccessmap')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ windowAccess, capabilities }),
        });
      }
      return loginFetch(input, init);
    };
  });
}

/** Both pages read /sws/neo/conversion-rates: the history/list (GET) and the page's read actions. */
async function installRatesMock(page) {
  const json = (route, body) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
  await page.route(`**/sws/neo/${SPEC}/**`, async (route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    if (req.method() === 'POST') {
      const action = pathname.split('/action/')[1];
      if (action === 'serverClock') return json(route, { response: { data: { now: null, timeZone: 'Europe/Madrid' } } });
      if (action === 'currentRates' || action === 'manualCurrencyOptions') return json(route, { response: { data: [] } });
      return route.fallback();
    }
    if (pathname.includes('/selectors/')) return json(route, { response: { data: [], totalRows: 0 } });
    if (pathname.endsWith(`/conversionRate/${RATE.id}`)) return json(route, { response: { data: [RATE] } });
    return json(route, { response: { data: [RATE], totalRows: 1 } });
  });
}

async function expandSidebar(page) {
  const expandBtn = page.getByRole('button', { name: /Expand menu|Expandir menú/i });
  if (await expandBtn.isVisible({ timeout: 2_000 }).catch(() => false)) {
    await expandBtn.click();
  }
}

test.describe('currency-conversion-v2 ON — redesigned page', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
    await installRatesMock(page);
  });

  test('/conversion-rates serves the redesigned page and the menu lists only the Settings entry', async ({ page }) => {
    await page.goto(`/${SPEC}`);
    await expect(page.getByTestId('convrate-page')).toBeVisible();
    await expect(page.getByTestId('convrate-new-currency')).toBeVisible();
    await expect(page.getByTestId('list-view')).toHaveCount(0);

    await expandSidebar(page);
    await expect(page.getByTestId('menu-item-conversion-rates')).toHaveCount(1);
    await expect(page.getByTestId('menu-item-conversion-rates-legacy')).toHaveCount(0);
  });
});

test.describe('currency-conversion-v2 OFF — legacy read-only window', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
    await installFlagOff(page);
    await installRatesMock(page);
  });

  test('/conversion-rates serves the legacy list under the old name, without "Nuevo", and the menu lists only the Finance entry', async ({ page }) => {
    await page.goto(`/${SPEC}`);
    await expect(page.getByTestId(`row-${RATE.id}`)).toBeVisible();
    await expect(page.getByTestId('convrate-page')).toHaveCount(0);
    await expect(page.getByTestId('topbar-title-block')).toContainText(/Rangos de conversión|Conversion Rates/);
    await expect(page.getByTestId('action-new')).toHaveCount(0);

    await expandSidebar(page);
    await expect(page.getByTestId('menu-item-conversion-rates-legacy')).toHaveCount(1);
    await expect(page.getByTestId('menu-item-conversion-rates')).toHaveCount(0);
  });

  test('a row opens a read-only form without "Eliminar"', async ({ page }) => {
    await page.goto(`/${SPEC}`);
    await page.getByTestId(`row-${RATE.id}`).click();
    const detail = page.getByTestId('detail-view');
    const currency = detail.locator('input[name="currency"]');
    await expect(currency).toHaveValue('USD');
    await expect(currency).toBeDisabled();
    await expect(detail.locator('input[name="toCurrency"]')).toBeDisabled();
    await expect(detail.getByTestId('field-validFromDate')).toBeDisabled();
    await expect(page.getByTestId('action-delete')).toHaveCount(0);
  });
});
