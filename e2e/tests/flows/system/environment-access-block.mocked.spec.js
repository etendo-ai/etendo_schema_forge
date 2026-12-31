// @covers tools/app-shell/src/App.jsx
// @covers tools/app-shell/src/lib/environmentAccessGate.js
// @covers tools/app-shell/src/layout/AppLayout.jsx
// @covers tools/app-shell/src/components/upgrade/TrialExpiredScreen.jsx
// @covers tools/app-shell/src/hooks/useRoleMenu.js
// @covers tools/app-shell/src/lib/menuTree.js
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';
import { installPlansMock, PRODUCTIVE_PLAN } from '../../helpers/plan-catalog-mock.js';

/**
 * Environment commercial access block — `BlockedAccessScreen` (ETP-5443 follow-up, ETP-5047).
 *
 * The shared `EnvironmentAccessGuard` (com.etendoerp.go), reached for NEO through the bind step
 * of `EnvironmentRequestAuthenticator`, answers every NEO request with HTTP 402 once an
 * environment's commercial access is cut off (demo trial expired / subscription payment grace
 * elapsed). Since ETP-5047 the body is the structured
 * `EnvironmentAccessGuard.Denial.errorBody`:
 *
 *   { error: { message: "Environment access is not available: <DECISION>", status: 402,
 *              code: "ENVIRONMENT_ACCESS_DENIED", decision: "<DECISION>" } }
 *
 * A pre-ETP-5047 backend sends only `{ error: { message } }`. `lib/environmentAccessGate.js`
 * (`readEnvironmentAccessDecision`) reads the structured `error.decision` first whenever
 * `error.code === "ENVIRONMENT_ACCESS_DENIED"`, and falls back to parsing the message prefix
 * otherwise. It detects this from the `/sws/neo/windowaccessmap` call `fetchWindowAccess()`
 * (App.jsx) makes on every session bootstrap, and `AppLayoutAccessGate` (layout/AppLayout.jsx)
 * renders `BlockedAccessScreen` instead of the normal sidebar/Outlet whenever a BLOCKING
 * decision (`DEMO_TRIAL_EXPIRED` or `SUBSCRIPTION_REQUIRED`) is recorded — except on `/account`,
 * `/companies` and `/upgrade`, which stay reachable because they resolve through the account's own
 * platform token, independent of the blocked tenant session. `/companies` (with this company's
 * subscription unfolded) and `/upgrade` are where the screen's own CTA sends the user.
 *
 * Coverage:
 *   - every blocking decision x every body shape (structured = current backend, message-only =
 *     backward-compat fallback for a pre-ETP-5047 backend);
 *   - precedence: when the structured `decision` and the message disagree, the structured
 *     `decision` wins (mirrors the precedence case in `environmentAccessGate.vitest.js`).
 *
 * GT-69 — `DEMO_TRIAL_EXPIRED` no longer shows a single "Upgrade plan" button: it shows the plan
 * catalog itself (`TrialExpiredScreen`), and choosing a plan opens /upgrade on the add-ons step
 * with that plan chosen (`/upgrade?plan=<key>`).
 *
 * `login()`'s mocked-mode `window.fetch` monkey-patch (see auth.js) always answers
 * `/sws/neo/windowaccessmap` with full access via a Proxy, so simulating the 402 here needs a
 * SECOND `window.fetch` override registered (via `page.addInitScript`) AFTER `login()`'s own —
 * init scripts run in registration order at each navigation, so the later one wraps the
 * earlier one and can short-circuit the one URL it cares about before delegating everything
 * else down the chain. `addInitScript` only affects FUTURE navigations, so a `page.reload()`
 * is required for it to take effect (see `installEnvironmentAccessBlock` below).
 */

const ENVIRONMENT_ACCESS_PREFIX = 'Environment access is not available: ';
const BLOCKED_SCREEN_TESTID = 'BlockedAccessScreen__488148';
const TRIAL_EXPIRED_SCREEN_TESTID = 'trial-expired-screen';

/** Current backend (ETP-5047): `EnvironmentAccessGuard.Denial.errorBody`. */
function structuredDenialBody(decision, { message } = {}) {
  return {
    error: {
      message: message ?? `${ENVIRONMENT_ACCESS_PREFIX}${decision}`,
      status: 402,
      code: 'ENVIRONMENT_ACCESS_DENIED',
      decision,
    },
  };
}

/** Pre-ETP-5047 backend: the decision is only recoverable from the message prefix. */
function messageOnlyDenialBody(decision) {
  return { error: { message: `${ENVIRONMENT_ACCESS_PREFIX}${decision}` } };
}

const BODY_SHAPES = [
  { label: 'structured ETP-5047 body (current backend)', build: structuredDenialBody },
  { label: 'message-only body (backward-compat fallback, pre-ETP-5047 backend)', build: messageOnlyDenialBody },
];

/**
 * What each blocking decision must render. Titles are matched bilingually (the mocked locale
 * defaults to es_ES) so the assertion proves the decision-specific copy, not just "some" screen.
 * `screenTestId` / `ctaPath` / `landingTestId` are language-independent and pin which decision
 * was recorded.
 */
const DECISIONS = {
  SUBSCRIPTION_REQUIRED: {
    title: /access suspended for non-payment|acceso suspendido por falta de pago/i,
    screenTestId: BLOCKED_SCREEN_TESTID,
    // "Mis empresas" with the blocked company's subscription unfolded (ETP-6731).
    ctaPath: '/companies\\?subscription=e2e-mock-client&from=blocked_screen',
    landingTestId: 'MyCompaniesPage',
  },
  DEMO_TRIAL_EXPIRED: {
    title: /your trial has ended\. choose your plan|tu prueba (ha terminado|terminó)\. (elige|elegí) tu plan/i,
    screenTestId: TRIAL_EXPIRED_SCREEN_TESTID,
    // The CTA is a plan card: the checkout opens with that plan, past the Plan step.
    cta: page => page.getByTestId(`upgrade-plan-card-${PRODUCTIVE_PLAN.planKey}`).getByTestId('upgrade-plan-select'),
    ctaPath: `/upgrade\\?plan=${PRODUCTIVE_PLAN.planKey}`,
    // Which step it opens on depends on the account's environments (UpgradePage.vitest.jsx pins
    // that); here it is enough that the checkout renders past the gate.
    landingTestId: 'upgrade-page-shell',
  },
};

async function installEnvironmentAccessBlock(page, denialBody) {
  await page.addInitScript((injectedBody) => {
    const previousFetch = window.fetch;
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input?.url;
      if (url && url.includes('/sws/neo/windowaccessmap')) {
        return Promise.resolve(new Response(JSON.stringify(injectedBody), {
          status: 402,
          headers: { 'Content-Type': 'application/json' },
        }));
      }
      return previousFetch(input, init);
    };
  }, denialBody);
  await page.reload();
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
}

async function installAccountMock(page) {
  const meHandler = async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ authMethods: { password: { enabled: true }, identities: [], removable: [] } }),
    });
  };
  // Two routes, not a `{/**,}` brace pattern — see the e2e-testing-guide route-glob gotcha.
  await page.route('**/sws/go/me/**', meHandler);
  await page.route('**/sws/go/me**', meHandler);
  await page.route('**/sws/go/billing/subscription', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ hasSubscription: false }),
    });
  });
}

/**
 * Asserts the blocked screen shows `decision`'s copy, that its CTA leads to that decision's
 * exempt route, and that the block does not follow the user there.
 */
async function expectBlockedScreenFor(page, decision) {
  const expected = DECISIONS[decision];

  await expect(page.getByTestId(expected.screenTestId)).toBeVisible();
  await expect(page.getByTestId('blocked-access-title')).toHaveText(expected.title);
  await expect(page.getByTestId('blocked-access-message')).toBeVisible();

  await (expected.cta ? expected.cta(page) : page.getByTestId('blocked-access-cta')).click();
  await expect(page).toHaveURL(new RegExp(`${expected.ctaPath}$`));

  // The CTA's target is exempt from the gate — the block must not follow the user there.
  await expect(page.getByTestId(expected.screenTestId)).toHaveCount(0);
  await expect(page.getByTestId(expected.landingTestId)).toBeVisible({ timeout: 10_000 });
}

for (const shape of BODY_SHAPES) {
  test.describe(`Environment access block — BlockedAccessScreen — ${shape.label}`, () => {
    test.beforeEach(async ({ page }) => {
      await login(page);
      await installAccountMock(page);
      await installPlansMock(page);
    });

    test('SUBSCRIPTION_REQUIRED shows the blocked screen with a CTA to Mis empresas, and Mis empresas still renders', async ({ page }) => {
      await installEnvironmentAccessBlock(page, shape.build('SUBSCRIPTION_REQUIRED'));
      await expectBlockedScreenFor(page, 'SUBSCRIPTION_REQUIRED');
    });

    test('DEMO_TRIAL_EXPIRED shows the plans, and a chosen plan opens /upgrade past the Plan step', async ({ page }) => {
      await installEnvironmentAccessBlock(page, shape.build('DEMO_TRIAL_EXPIRED'));
      await expectBlockedScreenFor(page, 'DEMO_TRIAL_EXPIRED');
    });
  });
}

test.describe('Environment access block — structured decision precedence', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
    await installAccountMock(page);
    await installPlansMock(page);
  });

  // Two writers record the decision: core `apiFetch`'s `observeEnvironmentAccessResponse`
  // (message-first) and App's `fetchWindowAccess` (decision-first), so this outcome holds by
  // write order. On a real backend the guard writes the same decision to both fields.
  // Follow-up: move `readEnvironmentAccessDecision` into app-shell-core.
  test('the structured decision wins over a message naming a different decision', async ({ page }) => {
    await installEnvironmentAccessBlock(page, structuredDenialBody('DEMO_TRIAL_EXPIRED', {
      message: `${ENVIRONMENT_ACCESS_PREFIX}SUBSCRIPTION_REQUIRED`,
    }));

    // Had the message been read, the title would say "non-payment" and the CTA would go to /companies.
    await expect(page.getByTestId(TRIAL_EXPIRED_SCREEN_TESTID)).toBeVisible();
    await expect(page.getByTestId('blocked-access-title'))
      .not.toHaveText(DECISIONS.SUBSCRIPTION_REQUIRED.title);
    await expectBlockedScreenFor(page, 'DEMO_TRIAL_EXPIRED');
  });
});

/**
 * No-access blocking screen.
 *
 * A user whose role (or lack of one) grants zero
 * window/process access must see a blocking "no access" screen instead of
 * any menu or window content. AppLayout.jsx renders `NoAccessScreen` in
 * place of the sidebar/topbar/Outlet whenever `useRoleMenu()` resolves to a
 * confirmed, real empty `Set` — i.e. SFListMenu answered with an empty tree,
 * not still loading (`undefined`) and not the fail-open `null` case.
 *
 * Intercepts `/sws/neo/listmenu` (see menuTree.js and auth.js) with
 * an empty tree, so `collectAllowedIds()` resolves to `new Set()` and the
 * guard in AppLayout.jsx fires.
 */

async function installEmptyMenuTreeMock(page) {
  // Registered AFTER login() — login()'s own generic /sws/** catch-all
  // explicitly aborts /sws/neo/listmenu (to reproduce the real "webhook
  // unreachable" fail-open fallback that most other suites rely on), and
  // Playwright matches routes in reverse registration order, so this route
  // must be registered later to win over that abort. See the page.reload()
  // below for why the initial useRoleMenu() fetch (fired during login()'s own
  // page.goto('/dashboard'), before this route exists) needs a fresh
  // navigation to actually observe this mock.
  await page.route('**/sws/neo/listmenu{/**,}**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ tree: [], count: 0 }),
    });
  });
}

test.describe('No-access blocking screen', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
    await installEmptyMenuTreeMock(page);
    // useRoleMenu()'s effect only depends on `isAuthenticated`, so it already
    // fired (and was aborted by login()'s generic /sws/** catch-all) during
    // login()'s own navigation. Reload to force a fresh mount/fetch that this
    // now-registered, higher-priority route is active for.
    //
    // Wait for the actual mocked response, not just `networkidle` — proves
    // the post-reload useRoleMenu() fetch really landed on our route and got
    // the empty-tree body, instead of assuming it from an idle heuristic. If
    // this ever times out, the failure points straight at the route/reload
    // wiring instead of surfacing later as a confusing "NoAccessScreen not
    // found" (the guard needs a resolved, real empty Set — see AppLayout.jsx —
    // so any request that errors/aborts here falls into useRoleMenu()'s
    // fail-open `null` branch and never renders the blocking screen at all).
    const listMenuResponse = page.waitForResponse(
      (res) => res.url().includes('/sws/neo/listmenu') && res.status() === 200,
      { timeout: 10_000 },
    );
    await page.reload();
    await listMenuResponse;
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  });

  test('blocks direct navigation to a known window route', async ({ page }) => {
    await page.goto('/sales-order');
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});

    // The guard lives in AppLayout, above the route Outlet, so navigating
    // straight to a window URL still renders the blocking screen instead of
    // the window's list view.
    await expect(page.getByTestId('NoAccessScreen__488148')).toBeVisible();
    await expect(page.getByTestId('list-view')).toHaveCount(0);
  });
});
