// @covers tools/app-shell/src/pages/UpgradePage.jsx
// @covers tools/app-shell/src/lib/upgrade/api.js
import { test, expect } from '../../helpers/test.js';
import { login, declareCookieSession } from '../../helpers/auth.js';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
// The upgrade submit stays disabled without a plan catalog (ETP-5046) — see the helper.
import { installPlansMock, PRODUCTIVE_PLAN } from '../../helpers/plan-catalog-mock.js';

/**
 * Tenant upgrade (`/upgrade`) under both session schemes.
 *
 * `sessionCredentials`'s `credentialMode` defaults to `auto`: it resolves to `cookie` when
 * `GET /sws/go/session` answers with a `csrfToken`, and to `bearer` when it does not. `login()`'s
 * mocked session omits `csrfToken` (bearer, the shipped default of the mocked suite);
 * `declareCookieSession()` (see `../helpers/auth.js`) layers one on top.
 *
 * - Cookie scheme (the checkout and plan-chooser describes): every write goes through `apiFetch`,
 *   which puts the CSRF proof in `X-Go-CSRF`, never in `Authorization`. These tests do not seed
 *   `sf_platform_token`: under the cookie contract nothing reads that key, so the path must work
 *   with no legacy key present at all.
 * - Bearer scheme (the last describe, no `declareCookieSession()`): an account with no tenants
 *   is offered free onboarding, with a leftover legacy `sf_platform_token` in the browser.
 */

const CURRENT_ENV = {
  clientId: 'e2e-mock-client', // matches declareCookieSession()'s `environment.clientId`
  clientName: 'Acme Trial',
  adminUserId: 'user-1',
  adminUserName: 'admin',
  plan: 'free',
};

const PROVISIONING_STEPS = ['setup', 'client', 'organization', 'dataset', 'sequences', 'finalize'];

/** Builds the NDJSON body the onboarding endpoint streams back. */
function ndjsonBody() {
  const lines = [];
  for (const step of PROVISIONING_STEPS) {
    lines.push(JSON.stringify({ type: 'progress', step, status: 'in_progress' }));
    lines.push(JSON.stringify({ type: 'progress', step, status: 'done', ms: 10 }));
  }
  lines.push(JSON.stringify({ type: 'result', success: true, clientName: 'Acme Productive' }));
  return `${lines.join('\n')}\n`;
}

/**
 * Seeds a LEGACY key, on purpose, and expects it to change nothing.
 *
 * It used to be the account-level token `getPlatformToken()` read and handed to
 * `buildAuthHeaders`, which puts whatever it receives into `X-Go-CSRF`. ETP-4576 —
 * `purgeLegacyAuthStorage` deletes this key, so the value was always null and both checkout
 * POSTs went out with no proof of intent while the environments GET beside them kept working
 * (the browser attaches the session cookie itself and a read needs no proof). Both readers are
 * gone: the whole flow authenticates with the `__Host-` session `login()` establishes, and
 * `apiFetch` adds the proof on the writes. The seed stays so this file also covers the upgrade
 * running against a browser that still has an entry left over from an older release.
 */
async function seedPlatformToken(page) {
  await page.addInitScript(() => {
    localStorage.setItem('sf_platform_token', 'e2e-platform-token');
  });
}

/** Mocks the onboarding endpoint and records every request body, to assert that nothing was sent. */
async function installOnboardingMock(page) {
  const requests = [];
  await page.route('**/sws/go/onboarding{/**,}**', async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();

    requests.push(JSON.parse(request.postData() || '{}'));

    return route.fulfill({
      status: 200,
      contentType: 'application/x-ndjson',
      body: ndjsonBody(),
    });
  });
  return requests;
}

async function installEnvironmentsMock(page, environments) {
  await page.route('**/sws/go/environments{/**,}**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ environments }),
    });
  });
}

/**
 * Mocks `POST /sws/go/billing/purchases` and records the request headers alongside the body,
 * so a test can assert the CSRF/Authorization contract directly instead of inferring it.
 */
async function installPurchaseMock(page, { status = 201 } = {}) {
  const requests = [];
  const requestId = 'purchase-request-1';

  await page.route('**/sws/go/billing/purchases', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    requests.push({
      body: JSON.parse(route.request().postData() || '{}'),
      headers: route.request().headers(),
    });
    if (status !== 201) {
      return route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Checkout unavailable' }),
      });
    }
    return route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify({
        requestId,
        checkoutUrl: new URL('/__mock-checkout__', route.request().url()).toString(),
      }),
    });
  });

  // `window.location.assign(session.checkoutUrl)` is a real top-level navigation, not a fetch —
  // the target must itself be routable for the test to observe where the browser landed (same
  // pattern as subscription-lifecycle.mocked.spec.js's Stripe portal stub).
  await page.route('**/__mock-checkout__**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><body>Mock Stripe Checkout</body></html>',
    });
  });

  return requests;
}

async function gotoUpgrade(page) {
  await page.goto('/upgrade');
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
}

/** Plan -> Addons -> Payment, filling the tenant name at the end (see UpgradePage.jsx). */
async function reachPaymentStep(page, tenantName) {
  await page.getByTestId('upgrade-plan-select').click();
  await page.getByTestId('upgrade-addons-continue').click();
  await expect(page.getByTestId('upgrade-checkout')).toBeVisible();
  if (tenantName !== undefined) {
    await page.getByTestId('upgrade-tenant-name-input').fill(tenantName);
  }
}

test.describe('Tenant upgrade — cookie session scheme', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
    await declareCookieSession(page);
    await installPlansMock(page);
  });

  test('submitting sends the purchase with X-Go-CSRF and no Authorization, then follows checkoutUrl', async ({ page }) => {
    await installEnvironmentsMock(page, [CURRENT_ENV]);
    const requests = await installPurchaseMock(page);
    await gotoUpgrade(page);

    await reachPaymentStep(page, 'Acme Productive');
    await page.getByTestId('upgrade-submit').click();

    await expect(page).toHaveURL(/__mock-checkout__/, { timeout: 10_000 });

    expect(requests).toHaveLength(1);
    expect(requests[0].body).toMatchObject({
      action: 'productive-tenant',
      upgradeAction: 'create-productive',
      // The auto-selected catalog key — a plan, never a price (ETP-5046).
      planKey: PRODUCTIVE_PLAN.planKey,
      clientName: 'Acme Productive',
      dataTransfer: { products: true, contacts: true },
    });
    expect(JSON.stringify(requests[0].body)).not.toMatch(/priceId/i);
    // The whole point of the cookie scheme: the write proof travels in X-Go-CSRF, and there is
    // no bearer token to put in Authorization at all (sessionCredentials.js's `authHeaders()`).
    expect(requests[0].headers['x-go-csrf']).toBe('e2e-cookie-csrf-token');
    expect(requests[0].headers.authorization).toBeUndefined();
  });

  test('the addon choice reaches the purchase even when both checkboxes are cleared', async ({ page }) => {
    await installEnvironmentsMock(page, [CURRENT_ENV]);
    const requests = await installPurchaseMock(page);
    await gotoUpgrade(page);

    await page.getByTestId('upgrade-plan-select').click();
    await page.getByTestId('upgrade-data-transfer-products').uncheck();
    await page.getByTestId('upgrade-data-transfer-contacts').uncheck();
    await page.getByTestId('upgrade-addons-continue').click();
    await page.getByTestId('upgrade-tenant-name-input').fill('Acme Productive');
    await page.getByTestId('upgrade-submit').click();

    await expect(page).toHaveURL(/__mock-checkout__/, { timeout: 10_000 });
    expect(requests).toHaveLength(1);
    expect(requests[0].body.dataTransfer).toEqual({ products: false, contacts: false });
    expect(requests[0].body.planKey).toBe(PRODUCTIVE_PLAN.planKey);
  });

  test('a different pending plan requires explicit replacement before the selected monthly checkout opens', async ({ page }) => {
    await installEnvironmentsMock(page, [CURRENT_ENV]);
    await installPlansMock(page, [{ ...PRODUCTIVE_PLAN, freeTrialDays: 30 }]);
    const requests = [];
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/sws/go/billing/purchases', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      requests.push(JSON.parse(route.request().postData() || '{}'));
      return route.fulfill({
        status: requests.length === 1 ? 409 : 201,
        contentType: 'application/json',
        body: JSON.stringify(requests.length === 1 ? {
          purchaseId: 'pending-annual', status: 'CREATED', replacementAllowed: true,
          error: { code: 'PURCHASE_SELECTION_CHANGED', message: 'Confirm replacement.' },
        } : {
          requestId: 'replacement-monthly',
          checkoutUrl: new URL('/__mock-replacement-checkout__', route.request().url()).toString(),
        }),
      });
    });
    await page.route('**/__mock-replacement-checkout__', route => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html><body><h1>Mock monthly checkout</h1><p>49 EUR monthly. Second month free.</p></body></html>',
    }));
    await gotoUpgrade(page);
    await reachPaymentStep(page, 'Acme Productive');
    await expect(page.getByTestId('upgrade-monthly-promotion')).toBeVisible();
    await page.getByTestId('upgrade-submit').click();
    await expect(page.getByTestId('upgrade-replace-purchase')).toBeVisible();
    await expect(page).toHaveURL(/\/upgrade$/);
    expect(requests).toHaveLength(1);
    expect(requests[0].planKey).toBe(PRODUCTIVE_PLAN.planKey);
    expect(requests[0].replacePurchaseId).toBeUndefined();
    if (process.env.E2E_CAPTURE_SCREENSHOTS === '1') {
      const directory = resolve(import.meta.dirname, '../../../../artifacts/delivery-evidence/ETP-6216');
      await mkdir(directory, { recursive: true });
      await page.getByTestId('upgrade-checkout').screenshot({
        path: resolve(directory, 'ETP-6216-confirm-pending-replacement.png'),
      });
    }
    await page.getByTestId('upgrade-replace-purchase').click();
    await expect(page).toHaveURL(/__mock-replacement-checkout__/);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toMatchObject({
      planKey: PRODUCTIVE_PLAN.planKey, clientName: 'Acme Productive',
      replacePurchaseId: 'pending-annual',
    });
    expect(errors).toEqual([]);
  });
});

/**
 * The Plan step as a chooser (ETP-5049): with several catalog plans there is no default, the user
 * picks a card, the next two steps summarize that plan read-only, and the purchase carries its KEY
 * — never a price. Registered after the single-plan catalog of the beforeEach above, so this one
 * wins (Playwright resolves routes LIFO).
 */
test.describe('Tenant upgrade — choosing among several catalog plans', () => {
  const YEARLY_PLAN = {
    planKey: 'productive-yearly',
    name: 'Productive annual',
    description: 'Twelve months up front',
    displayPrice: '490.00',
    currency: 'EUR',
    billingInterval: 'year',
  };
  const PLUS_PLAN = {
    planKey: 'productive-plus',
    name: 'Productive Plus',
    description: 'More users and storage',
    displayPrice: '99.00',
    currency: 'EUR',
    billingInterval: 'month',
  };
  const CATALOG = [PRODUCTIVE_PLAN, YEARLY_PLAN, PLUS_PLAN];

  test.beforeEach(async ({ page }) => {
    await login(page);
    await declareCookieSession(page);
    await installPlansMock(page, CATALOG);
  });

  test('shows one card per plan, none preselected, and buys the chosen key', async ({ page }) => {
    await installEnvironmentsMock(page, [CURRENT_ENV]);
    const requests = await installPurchaseMock(page);
    await gotoUpgrade(page);

    const catalog = page.getByTestId('upgrade-plan-catalog');
    await expect(catalog).toBeVisible();
    // The Monthly/Yearly toggle shows one billing interval at a time, monthly first.
    for (const interval of ['month', 'year']) {
      await page.getByTestId(`upgrade-plan-interval-${interval}`).click();
      const shown = CATALOG.filter(plan => plan.billingInterval === interval);
      await expect(catalog.locator('[data-testid^="upgrade-plan-card-"]')).toHaveCount(shown.length);
      for (const plan of shown) {
        const card = page.getByTestId(`upgrade-plan-card-${plan.planKey}`);
        await expect(card.getByTestId('upgrade-plan-name')).toHaveText(plan.name);
        await expect(card).toHaveAttribute('data-selected', 'false');
      }
    }
    await expect(page.getByTestId('upgrade-plan-selected-badge')).toHaveCount(0);

    await page.getByTestId(`upgrade-plan-card-${YEARLY_PLAN.planKey}`).getByTestId('upgrade-plan-select').click();
    await expect(page.getByTestId('upgrade-checkout-summary-plan')).toHaveText(YEARLY_PLAN.name);
    await expect(page.getByTestId('upgrade-checkout-summary-price')).toContainText('490');

    // Back on the Plan step, the toggle opens on the chosen plan's interval and its card carries
    // the selection.
    await page.getByTestId('upgrade-checkout-step-plan').click();
    await expect(page.getByTestId('upgrade-plan-interval-year')).toHaveAttribute('aria-checked', 'true');
    const chosen = page.getByTestId(`upgrade-plan-card-${YEARLY_PLAN.planKey}`);
    await expect(chosen).toHaveAttribute('data-selected', 'true');
    await expect(chosen.getByTestId('upgrade-plan-select')).toHaveAttribute('aria-pressed', 'true');
    await expect(chosen.getByTestId('upgrade-plan-selected-badge')).toBeVisible();
    await page.getByTestId('upgrade-checkout-step-addons').click();

    await page.getByTestId('upgrade-addons-continue').click();
    await expect(page.getByTestId('upgrade-plan-summary-name')).toHaveText(YEARLY_PLAN.name);
    await expect(page.getByTestId('upgrade-plan-catalog')).toHaveCount(0);
    await page.getByTestId('upgrade-tenant-name-input').fill('Acme Productive');
    await page.getByTestId('upgrade-submit').click();

    await expect(page).toHaveURL(/__mock-checkout__/, { timeout: 10_000 });
    expect(requests).toHaveLength(1);
    expect(requests[0].body.planKey).toBe(YEARLY_PLAN.planKey);
    expect(JSON.stringify(requests[0].body)).not.toMatch(/priceId|displayPrice|490/i);
  });
});

/**
 * Bearer session: no `declareCookieSession()` here, so `login()`'s `GET /sws/go/session` has no
 * `csrfToken` and the page runs in `mode: 'bearer'`. An account with no tenants must be sent to
 * free onboarding, never to a checkout.
 */
test.describe('Tenant upgrade — an account with no tenants yet', () => {
  test.beforeEach(async ({ page }) => {
    await seedPlatformToken(page);
    await login(page);
    await installEnvironmentsMock(page, []);
  });

  test('offers free onboarding instead of a checkout', async ({ page }) => {
    const requests = await installOnboardingMock(page);
    await gotoUpgrade(page);

    await expect(page.getByTestId('upgrade-first-tenant-free')).toBeVisible();
    await expect(page.getByTestId('upgrade-checkout')).toHaveCount(0);

    await page.getByTestId('upgrade-first-tenant-free-continue').click();
    await expect(page).toHaveURL(/\/onboarding$/);
    expect(requests).toHaveLength(0);
  });
});
