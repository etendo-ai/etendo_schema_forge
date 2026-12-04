// @covers tools/app-shell/src/pages/AccountSettingsPage.jsx
// @covers tools/app-shell/src/components/account/SecuritySection.jsx
// @covers tools/app-shell/src/components/account/SubscriptionSection.jsx
// @covers tools/app-shell/src/pages/ReportViewerPage.jsx
// @covers tools/app-shell/src/pages/UpgradePage.jsx
// @covers tools/app-shell/src/lib/upgrade/api.js
// @covers tools/app-shell/src/components/UserAvatarButton.jsx
import { test, expect } from '../../helpers/test.js';
import { login, declareCookieSession, MOCK_ORG_ID } from '../../helpers/auth.js';
import { installPlansMock, PRODUCTIVE_PLAN } from '../../helpers/plan-catalog-mock.js';

/**
 * The cookie session scheme and everything around the session lifecycle (ETP-5455, ETP-5550).
 *
 * Three scenarios, each with its own describe:
 *
 *  1. Cookie session writes carry the CSRF proof and no bearer (ETP-5455, test plan M-03 / M-06).
 *     `declareCookieSession()` makes `GET /sws/go/session` answer with a `csrfToken`, so the SPA runs
 *     in `mode: 'cookie'` for real. No legacy key is seeded: the specs prove the requests work with
 *     none present, not merely that they tolerate one.
 *  2. `/account` with an expired session (ETP-5455, test plan M-04). Runs on `login()`'s default,
 *     which is the bearer scheme.
 *  3. A session rotated in another tab (ETP-5550), with two tabs sharing one in-memory session server.
 *
 * Every route below is installed after `login()`, on top of the generic `/sws/**` stub it seeds;
 * Playwright tries routes in reverse registration order, so these win.
 */

// ── Shared helpers ──────────────────────────────────────────────────────────────────────────────

/** A `route.fulfill` answer with a JSON body (an undefined body is an empty one). */
const answer = (status, body) => ({
  status, contentType: 'application/json', body: body === undefined ? '' : JSON.stringify(body),
});

const json = (route, status, body) => route.fulfill(answer(status, body));

const UNAUTHORIZED = answer(401, { error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } });

/** Answers GET on `urlGlob` with `fulfillAnswer`; any other method falls through to the next route. */
async function mockGet(page, urlGlob, fulfillAnswer) {
  await page.route(urlGlob, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill(fulfillAnswer);
  });
}

/** Records every POST to `urlGlob` (headers + body) and answers it with `body`. */
async function recordPosts(page, urlGlob, body) {
  const requests = [];
  await page.route(urlGlob, async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    requests.push({ headers: request.headers(), body: request.postDataJSON() });
    return json(route, 200, body);
  });
  return requests;
}

/** Opens `/account`; the cookie scenario also waits for the security section to be drawn. */
async function gotoAccount(page, { waitForSecuritySection = false } = {}) {
  await page.goto('/account');
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  if (waitForSecuritySection) {
    await expect(page.getByTestId('account-security-section')).toBeVisible({ timeout: 10_000 });
  }
}

// ── 1. Cookie session writes carry the CSRF proof and no bearer ─────────────────────────────────

const SESSION_CSRF = 'e2e-cookie-csrf-token'; // declareCookieSession()'s default
const LEGACY_KEYS = ['sf_auth_token', 'sf_platform_token', 'sf_auth_user', 'sf_auth_client_id'];

async function readLegacyKeys(page) {
  return page.evaluate((keys) => keys.map((k) => localStorage.getItem(k)), LEGACY_KEYS);
}

test.describe('Cookie session — requests carry the CSRF proof and no bearer', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
    await declareCookieSession(page);
  });

  /**
   * Both writes on `/account` used to be broken under the cookie session, each in its own way, while
   * the GET that draws the page kept working (the browser attaches the `__Host-` cookie by itself and
   * reads need no proof of intent):
   *
   *  - change password handed `localStorage['sf_platform_token']` to the core client as its CSRF
   *    argument. Nothing writes that key since ADR-0001, so the POST went out with no `X-Go-CSRF` and
   *    the backend refused it with 403.
   *  - removing a sign-in method was authenticated bearer-only on the backend, so the cookie session
   *    got a 401 (fixed server-side in the same ticket; this spec pins the client half).
   */
  test.describe('account settings writes', () => {
    test.beforeEach(async ({ page }) => {
      await mockGet(page, '**/sws/go/me', answer(200, {
        authMethods: {
          password: { enabled: true },
          identities: [{ provider: 'google', email: 'admin@e2e.test' }],
          removable: ['password', 'google'],
        },
      }));
      await mockGet(page, '**/sws/go/billing/subscription', answer(200, { hasSubscription: false }));
    });

    test('changing the password sends the session CSRF proof and no Authorization', async ({ page }) => {
      const requests = await recordPosts(page, '**/sws/go/change-password', { status: 'ok' });
      await gotoAccount(page, { waitForSecuritySection: true });
      expect(await readLegacyKeys(page)).toEqual(LEGACY_KEYS.map(() => null));

      await page.getByTestId('auth-method-change-password').click();
      await expect(page.getByTestId('change-password-dialog')).toBeVisible();
      await page.locator('#change-current-password').fill('Current-Pass-1');
      await page.locator('#change-new-password').fill('New-Pass-12345');
      await page.locator('#change-confirm-password').fill('New-Pass-12345');
      await page.getByTestId('change-password-submit').click();

      await expect.poll(() => requests.length, { timeout: 10_000 }).toBe(1);
      expect(requests[0].headers['x-go-csrf']).toBe(SESSION_CSRF);
      expect(requests[0].headers.authorization).toBeUndefined();
      expect(requests[0].body).toMatchObject({
        currentPassword: 'Current-Pass-1',
        newPassword: 'New-Pass-12345',
      });
    });

    test('removing a sign-in method sends the session CSRF proof and no Authorization', async ({ page }) => {
      const requests = await recordPosts(page, '**/sws/go/auth-methods/remove', {
        authMethods: { password: { enabled: true }, identities: [], removable: [] },
      });
      await gotoAccount(page, { waitForSecuritySection: true });

      await page.getByTestId('auth-method-remove-google').click();
      await expect(page.getByTestId('auth-method-remove-confirm')).toBeVisible();
      await page.getByTestId('auth-method-remove-confirm-yes').click();

      await expect.poll(() => requests.length, { timeout: 10_000 }).toBe(1);
      expect(requests[0].headers['x-go-csrf']).toBe(SESSION_CSRF);
      expect(requests[0].headers.authorization).toBeUndefined();
      expect(requests[0].body).toEqual({ method: 'google' });
      // The screen redraws from the methods the server returned, and nothing was logged out.
      await expect(page.getByTestId('auth-method-row-google')).toHaveCount(0);
      await expect(page).toHaveURL(/\/account/);
      expect(await readLegacyKeys(page)).toEqual(LEGACY_KEYS.map(() => null));
    });
  });

  /**
   * `/sws/report-selectors/*` was authenticated bearer-only on the backend, so under the cookie
   * session every selector answered 401 and `apiFetch` routed that 401 to the logout choke point:
   * opening a report with a selector parameter signed the user out. The backend half is fixed and
   * covered by the backend suite and the smoke script; this pins the client half of the contract —
   * the selector request carries no bearer (the `__Host-` cookie travels on its own) and a report
   * with an auto-defaulted selector opens without leaving the page.
   *
   * The report is a synthetic, non-catalog one, so the per-report access filter lets it through
   * without mocking a grant, and its only parameter is an `autoDefault` selector: opening it fires
   * the selector request with no click.
   */
  test.describe('report selectors', () => {
    const REPORT_ID = 'e2e-cookie-selector-report';

    const REPORT_MANIFEST = [
      {
        id: REPORT_ID,
        category: 'finance',
        type: 'listing',
        orientation: 'portrait',
        outputs: ['pdf'],
        title: { en_US: 'Cookie selector report', es_ES: 'Informe con selector en cookie' },
        parameters: [
          {
            name: 'currencyId',
            label: { en_US: 'Currency', es_ES: 'Moneda' },
            type: 'search',
            selector: 'currency',
            inputStyle: 'popup-single',
            required: true,
            autoDefault: true,
          },
        ],
      },
    ];

    async function installReportMocks(page) {
      await mockGet(page, '**/api/reports', answer(200, REPORT_MANIFEST));
      await page.route('**/api/reports/*/render', (route) => route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<html><body><!-- 0 records --></body></html>',
      }));

      const selectorRequests = [];
      await page.route('**/sws/report-selectors/**', (route) => {
        selectorRequests.push({ url: route.request().url(), headers: route.request().headers() });
        return json(route, 200, [{ id: 'EUR-ID', name: 'EUR' }]);
      });
      return selectorRequests;
    }

    test('an auto-defaulted selector is requested with no bearer and the user stays signed in',
      async ({ page }) => {
        const selectorRequests = await installReportMocks(page);

        await page.goto(`/report-viewer?report=${REPORT_ID}`);
        await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});

        await expect.poll(() => selectorRequests.length, { timeout: 10_000 }).toBeGreaterThan(0);
        const currency = selectorRequests.find((r) => r.url.includes('/sws/report-selectors/currency'));
        expect(currency, 'the currency selector was requested').toBeTruthy();
        expect(currency.headers.authorization).toBeUndefined();

        await expect(page).toHaveURL(/report-viewer/);
        await expect(page.locator('#login-email')).toHaveCount(0);
        expect(await page.evaluate(() => localStorage.getItem('sf_auth_token'))).toBeNull();
      });
  });
});

// ── 2. /account with an expired session ─────────────────────────────────────────────────────────

/**
 * A 401 on the page used to be drawn as a load failure: "your sign-in methods could not be loaded"
 * with a Retry that can never succeed, and "we couldn't load your subscription". Nothing was down —
 * the session was — and the one action that helps, signing in again, was offered nowhere.
 *
 * The case that matters most in practice is billing's: it accepts only a platform credential
 * (ETP-5455 decision 1), so a legacy bearer session reads `/me` and is refused by billing. That is
 * why this describe runs on `login()`'s default, which is the bearer scheme (no cookie session).
 */
test.describe('/account with an expired session', () => {
  const ACCOUNT_OK = answer(200, {
    authMethods: { password: { enabled: true }, identities: [], removable: [] },
  });

  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('a 401 on the account read shows ONE session-expired state, with no error toast or Retry',
    async ({ page }) => {
      await mockGet(page, '**/sws/go/me', UNAUTHORIZED);
      await mockGet(page, '**/sws/go/billing/subscription', UNAUTHORIZED);
      await gotoAccount(page);

      await expect(page.getByTestId('account-settings-session-expired')).toHaveCount(1);
      await expect(page.getByTestId('account-settings-session-expired')).toBeVisible();
      await expect(page.getByTestId('account-settings-sign-in-again')).toBeVisible();
      await expect(page.getByTestId('account-settings-load-error')).toHaveCount(0);
      await expect(page.getByTestId('account-settings-retry')).toHaveCount(0);
      await expect(page.getByTestId('SubscriptionSection__unavailable')).toHaveCount(0);
      await expect(page.locator('[data-sonner-toast][data-type="error"]')).toHaveCount(0);
      // Never signed out automatically: the user reads why first.
      await expect(page).toHaveURL(/\/account/);
    });

  test('billing refusing a session /me accepts shows the same state', async ({ page }) => {
    await mockGet(page, '**/sws/go/me', ACCOUNT_OK);
    await mockGet(page, '**/sws/go/billing/subscription', UNAUTHORIZED);
    await gotoAccount(page);

    await expect(page.getByTestId('account-settings-session-expired')).toBeVisible();
    await expect(page.getByTestId('SubscriptionSection__unavailable')).toHaveCount(0);
    await expect(page.getByTestId('account-security-section')).toHaveCount(0);
  });

  test('a server failure keeps the generic error and Retry, not the session-expired state',
    async ({ page }) => {
      await mockGet(page, '**/sws/go/me', answer(500, { error: { code: 'INTERNAL_ERROR', message: 'boom' } }));
      await mockGet(page, '**/sws/go/billing/subscription', answer(200, { hasSubscription: false }));
      await gotoAccount(page);

      await expect(page.getByTestId('account-settings-load-error')).toBeVisible();
      await expect(page.getByTestId('account-settings-retry')).toBeVisible();
      await expect(page.getByTestId('account-settings-session-expired')).toHaveCount(0);
      // ETP-5443 REVIEW N5: an outage of one section never hides the other.
      await expect(page.getByTestId('SubscriptionSection__none')).toBeVisible();
    });

  test('Sign in again takes the user to the login view', async ({ page }) => {
    await mockGet(page, '**/sws/go/me', UNAUTHORIZED);
    await mockGet(page, '**/sws/go/billing/subscription', UNAUTHORIZED);
    await gotoAccount(page);
    await expect(page.getByTestId('account-settings-sign-in-again')).toBeVisible();

    // The session is dead server-side, which is what a 401 means: once the shell asks again, it
    // must be told nobody is signed in, or it would restore the session and bounce back.
    await page.route('**/sws/go/session', (route) => route.fulfill(UNAUTHORIZED));
    await page.getByTestId('account-settings-sign-in-again').click();

    await expect(page.locator('#login-email')).toBeVisible({ timeout: 10_000 });
    await expect(page).not.toHaveURL(/\/account/);
  });
});

// ── 3. A session rotated in another tab ─────────────────────────────────────────────────────────

/**
 * Two tabs, one browser session (ETP-5550).
 *
 * The `__Host-` session cookie belongs to the whole browser, but the CSRF proof lives in memory
 * per tab and is only loaded when the tab boots. When one tab rotates the session (entering an
 * environment, changing the password, logging in again), every other tab kept sending the proof
 * of the revoked session, and every write answered 403 "CSRF validation failed" until F5. A logout
 * from such a tab answered 403 as well and left the session alive on the server.
 *
 * Both tabs share one in-memory session "server" living in the test process, so a rotation is seen
 * by the two of them exactly as the backend would show it: GET /sws/go/session answers the live
 * proof, and any unsafe request carrying another one is refused with the backend's real message.
 * The rotation itself is applied to that server directly — which tab triggered it is not what is
 * under test; what the OTHER tab does afterwards is.
 */
const FIRST_PROOF = 'e2e-csrf-before-rotation';
const ROTATED_PROOF = 'e2e-csrf-after-rotation';
const STALE_PROOF_REFUSAL = { error: { message: 'CSRF validation failed', status: 403 } };

function createSessionServer() {
  return {
    csrf: FIRST_PROOF,
    clientId: 'e2e-mock-client',
    revoked: false,
    revokes: [],
    purchases: [],
    purchasedPlanKeys: [],
    environmentEntries: 0,
  };
}

/** Another tab rotated the session: the old proof is revoked from now on. */
function rotate(server, { clientId = server.clientId } = {}) {
  server.csrf = ROTATED_PROOF;
  server.clientId = clientId;
}

function sessionPayload(server) {
  return {
    // ETP-5675 — the id is what lets a stale-proof revoke retry: it is only retried while the
    // live session is still this account's.
    account: { id: 'e2e-mock-account', name: 'admin', email: 'admin@e2e.test' },
    environment: { clientId: server.clientId, roleId: 'e2e-mock-role', orgId: MOCK_ORG_ID },
    roleList: [{
      id: 'e2e-mock-role',
      name: 'Administrator',
      orgList: [{ id: MOCK_ORG_ID, name: 'E2E Org' }],
    }],
    csrfToken: server.csrf,
  };
}

/** Routes this tab's session and write endpoints to the shared server. */
async function installSessionServer(page, server) {
  // Registered after login(), so these win over its `**/sws/**` catch-all (Playwright is LIFO).
  await page.route('**/sws/go/session', async (route) => {
    const request = route.request();
    if (request.method() === 'GET') {
      return server.revoked ? json(route, 401, { error: { message: 'Invalid or expired session' } })
        : json(route, 200, sessionPayload(server));
    }
    if (request.method() === 'DELETE') {
      const proof = request.headers()['x-go-csrf'];
      server.revokes.push(proof);
      if (proof !== server.csrf) return json(route, 403, STALE_PROOF_REFUSAL);
      server.revoked = true;
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fallback();
  });
  await page.route('**/sws/go/session/environment', async (route) => {
    server.environmentEntries += 1;
    return json(route, 200, { status: 'success', ...sessionPayload(server) });
  });
  await page.route('**/sws/go/environments{/**,}**', (route) => json(route, 200, {
    environments: [{
      clientId: 'e2e-mock-client', clientName: 'Acme Trial', adminUserId: 'user-1',
      adminUserName: 'admin', plan: 'free',
    }],
  }));
  await page.route('**/sws/go/billing/purchases', async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    const proof = request.headers()['x-go-csrf'];
    server.purchases.push(proof);
    server.purchasedPlanKeys.push(request.postDataJSON()?.planKey);
    if (proof !== server.csrf) return json(route, 403, STALE_PROOF_REFUSAL);
    return json(route, 201, {
      requestId: 'purchase-request-1',
      checkoutUrl: new URL('/__mock-checkout__', request.url()).toString(),
    });
  });
  await page.route('**/__mock-checkout__**', (route) => route.fulfill({
    status: 200, contentType: 'text/html', body: '<!doctype html><html><body>Mock checkout</body></html>',
  }));
}

/** Boots a tab on the shared session: login() mocks, then a reload so the restore reads it. */
async function openTab(page, server, path = '/dashboard') {
  await login(page);
  await installSessionServer(page, server);
  // The upgrade submit stays disabled until the plan catalog loads (ETP-5046); without this the
  // login() catch-all answers an empty catalog and the write under test is never sent.
  await installPlansMock(page);
  await page.goto(path);
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
}

/** Plan → Addons → Payment on /upgrade, ready to submit (see UpgradePage.jsx). */
async function reachPaymentStep(page) {
  await page.getByTestId('upgrade-plan-select').click();
  await page.getByTestId('upgrade-addons-continue').click();
  await expect(page.getByTestId('upgrade-checkout')).toBeVisible();
  // The single catalog plan is auto-selected on the Plan step and summarized here; the submit is
  // enabled from here on.
  await expect(page.getByTestId('upgrade-plan-summary')).toBeVisible();
  await page.getByTestId('upgrade-tenant-name-input').fill('Acme Productive');
}

test.describe('A session rotated in another tab', () => {
  test('the stale tab re-reads the live proof and its write goes through, without F5', async ({ page, context }) => {
    const server = createSessionServer();
    const stale = page;
    await openTab(stale, server, '/upgrade');
    await reachPaymentStep(stale);
    const other = await context.newPage();
    await openTab(other, server);

    rotate(server);
    await stale.getByTestId('upgrade-submit').click();

    await expect(stale).toHaveURL(/__mock-checkout__/, { timeout: 10_000 });
    expect(server.purchases).toEqual([FIRST_PROOF, ROTATED_PROOF]);
    // The resend is the same write, only with the live proof: the plan key travels again.
    expect(server.purchasedPlanKeys).toEqual([PRODUCTIVE_PLAN.planKey, PRODUCTIVE_PLAN.planKey]);
  });

  test('the stale tab does not adopt the proof once the session moved to another company', async ({ page, context }) => {
    const server = createSessionServer();
    const stale = page;
    await openTab(stale, server, '/upgrade');
    await reachPaymentStep(stale);
    const other = await context.newPage();
    await openTab(other, server);

    rotate(server, { clientId: 'e2e-another-company' });
    await stale.getByTestId('upgrade-submit').click();

    // A record prepared for one company must not be written into the one the other tab entered.
    // The error is shown only once apiFetch has settled, so no resend can still be on its way.
    await expect(stale.getByTestId('upgrade-error')).toBeVisible({ timeout: 10_000 });
    expect(server.purchases).toEqual([FIRST_PROOF]);
    await expect(stale).toHaveURL(/\/upgrade/);
  });

  test('logging out from the stale tab revokes the session and does not enter it again', async ({ page, context }) => {
    const server = createSessionServer();
    const stale = page;
    await openTab(stale, server);
    const other = await context.newPage();
    await openTab(other, server);
    const entriesBeforeLogout = server.environmentEntries;

    rotate(server);
    // The trigger renders twice (compact topbar and expanded sidebar footer); use the visible one.
    await stale.locator('[data-testid="topbar-user-menu"]:visible').first().click();
    await stale.getByTestId('user-menu-logout').click();

    await expect(stale.locator('#login-email')).toBeVisible({ timeout: 10_000 });
    // ETP-5675 — whether the stale proof is sent at all is a race: bringing the tab to the front
    // re-reads the session (still this account's) and may refresh the proof before the click.
    // So exactly one of two traces: the live proof alone, or one stale attempt and its single retry.
    expect([[ROTATED_PROOF], [FIRST_PROOF, ROTATED_PROOF]]).toContainEqual(server.revokes);
    expect(server.revoked).toBe(true);
    // The onboarding on /login read the session only after the revoke settled.
    expect(server.environmentEntries).toBe(entriesBeforeLogout);
  });
});
