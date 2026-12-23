// @covers tools/app-shell/src/pages/OnboardingPage.jsx
/**
 * The onboarding register flow (ETP-4798 email wall included), shared by onboarding-register.integration.spec.js
 * and any spec that needs a brand-new, fully provisioned tenant of its own (custom-fields isolation, for one).
 * Moved verbatim from onboarding-register.integration.spec.js.
 */
import { expect, request as apiRequest } from '@playwright/test';
import { apiAuthHeaders } from './auth.js';
import { waitForEmail, loginTokenFromEmail } from './email-sink.js';

const SLOW_MS = Number(process.env.E2E_SLOW_MS || 0);

async function slow(page) {
  if (SLOW_MS > 0) await page.waitForTimeout(SLOW_MS);
}

// The onboarding entry point now lands on LOGIN by default; switch to the
// register form before interacting with the registration fields.
export async function goToRegister(page) {
  await page.goto('/onboarding');
  await page.getByTestId('action-switch-to-register').click();
  await expect(page.locator('#reg-name')).toBeVisible({ timeout: 10_000 });
}

const EMAIL_SINK_URL = process.env.E2E_EMAIL_SINK_URL || 'http://127.0.0.1:8025';

export async function emailSinkIsReachable(request) {
  try {
    const response = await request.get(`${EMAIL_SINK_URL}/health`, { timeout: 2_000 });
    return response.ok();
  } catch {
    return false;
  }
}

/** Resolves to true when registration stopped at the wall, false when it went straight to step 1. */
export async function registrationStoppedAtWall(page) {
  const wall = page.getByTestId('verify-email-step');
  const profile = page.getByText(/vamos a dejar todo listo/i);
  await expect(wall.or(profile).first()).toBeVisible({ timeout: 15_000 });
  return wall.isVisible();
}

/**
 * ETP-4798 — clears the confirm-your-email wall that now sits between registration and step 1.
 *
 * Waits for whichever screen actually appears, because BOTH are correct depending on the
 * environment. The backend only leaves a confirmation pending when the welcome mail was accepted
 * for delivery; with no email sink (or no provider) it drops the token and leaves the account
 * ungated, and registration lands on the profile step exactly as it did before this feature. So
 * the wall is asserted when it is there and skipped when it is not — this mirrors the backend's
 * own fail-open rather than papering over it.
 *
 * When the wall IS shown, this confirms the address the way a user would: it reads the link out of
 * the real welcome mail in the sink, opens it and clicks to sign in. That keeps the gate under
 * test instead of disabling it for the E2E run.
 *
 * Resolves to true when an address was confirmed here. ETP-6778: the first confirmation revokes
 * every earlier session of the account and drops the password set at registration; the login link
 * opens a new session, a caller that needs the password has to set it again.
 */
export async function passEmailConfirmationWall(page, request, email) {
  if (!(await registrationStoppedAtWall(page))) {
    return false;
  }

  if (!(await emailSinkIsReachable(request))) {
    throw new Error(
      'Registration stopped at the ETP-4798 confirm-your-email wall, and there is no email sink at '
      + `${EMAIL_SINK_URL} to read the confirmation link from. This environment needs one of:\n`
      + '  - point etendo.go.email.provider.baseUrl at the local sink and run with '
      + 'E2E_EMAIL_SINK=1 (keeps the gate under test), or\n'
      + '  - set etendo.go.email.provider.enabled=false, so the backend cannot deliver the mail, '
      + 'drops the token and leaves the account ungated (skips the gate).\n'
      + 'See docs/e2e-testing-guide.md.',
    );
  }

  const message = await waitForEmail(request, {
    recipient: email,
    template: 'custom',
    baseURL: EMAIL_SINK_URL,
  });
  // Straight to the app's own route with the token. The login-link step waits for a click before
  // spending it (mail scanners open URLs); the click confirms the address, signs in and drops
  // into onboarding.
  await page.goto(`/onboarding?loginToken=${encodeURIComponent(loginTokenFromEmail(message))}`);
  await page.getByTestId('login-link-enter').click();
  return true;
}

/**
 * ETP-6778 — confirming the address dropped the password set at registration, and downstream specs
 * sign in with it. Sets it again (the account has none, so no currentPassword is asked) and proves
 * it signs in, from an anonymous context so the page's cookies are left alone.
 *
 * Call it once provisioning is over: change-password rotates the session, so the SPA on `page` is
 * left holding a stale CSRF token until it is reloaded.
 */
async function restorePassword(page, { userEmail, userPassword }) {
  const changed = await page.request.post('/sws/go/change-password', {
    data: { newPassword: userPassword },
    headers: await apiAuthHeaders(page),
  });
  if (!changed.ok()) {
    throw new Error(`Setting the password again failed: HTTP ${changed.status()} ${await changed.text()}`);
  }

  const anonymous = await apiRequest.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const signIn = await anonymous.post('/sws/go/login', { data: { email: userEmail, password: userPassword } });
    if (!signIn.ok()) {
      throw new Error(`Sign-in with the restored password failed: HTTP ${signIn.status()} ${await signIn.text()}`);
    }
  } finally {
    await anonymous.dispose();
  }
}

/**
 * Registers `userEmail` through the real onboarding UI (register, confirm the email, profile as "Autónomo",
 * provision) and waits for the dashboard. The page must start anonymous. Answers nothing; throws on failure.
 */
export async function registerTenantThroughOnboarding(page, request, { userName, userEmail, userPassword }) {
  // ═══════════════════════════════════════════════════════════════════════
  // STEP 1: Navigate to onboarding and fill registration form
  // ═══════════════════════════════════════════════════════════════════════

  // ETP-6081: the form asks for no password, but the integration specs downstream sign in with
  // these credentials. The register API still takes an optional password, so it is added to the
  // request the form sends. The account keeps it only when no confirmation wall is shown;
  // otherwise confirming drops it (ETP-6778) and it is set again after provisioning.
  await page.unroute('**/sws/go/session/register');
  await page.route('**/sws/go/session/register', async (route) => {
    const sent = JSON.parse(route.request().postData() || '{}');
    await route.continue({ postData: JSON.stringify({ ...sent, password: userPassword }) });
  });
  await goToRegister(page);
  await expect(page.getByRole('heading', { name: /crea tu cuenta gratis/i })).toBeVisible();

  await page.locator('#reg-name').fill(userName);
  await slow(page);
  await page.locator('#reg-email').fill(userEmail);
  await page.getByTestId('sector-select').selectOption('servicios');
  await page.getByTestId('country-select').selectOption('ES');
  await slow(page);

  // ═══════════════════════════════════════════════════════════════════════
  // STEP 2: Click "Crear cuenta"
  // ═══════════════════════════════════════════════════════════════════════

  await page.getByTestId('action-register-submit').click();
  await slow(page);

  // ═══════════════════════════════════════════════════════════════════════
  // STEP 2b: Confirm the email address (ETP-4798), when the wall is shown
  // ═══════════════════════════════════════════════════════════════════════

  const confirmedByLink = await passEmailConfirmationWall(page, request, userEmail);

  // ═══════════════════════════════════════════════════════════════════════
  // STEP 3: Profile step — verify greeting contains the user name
  // ═══════════════════════════════════════════════════════════════════════

  await expect(page.getByText(/vamos a dejar todo listo/i)).toBeVisible({ timeout: 15_000 });

  // The greeting should include the user's first name (first word of userName)
  const firstName = userName.split(' ')[0];
  await expect(page.getByRole('heading', { name: new RegExp(`Hola ${firstName}`, 'i') })).toBeVisible();

  // Full name should be pre-filled
  const fullNameInput = page.locator('#fullName');
  await expect(fullNameInput).toHaveValue(userName);

  // ═══════════════════════════════════════════════════════════════════════
  // STEP 4: Select "Autónomo" business type
  // ═══════════════════════════════════════════════════════════════════════

  await page.getByText(/autónomo|autonomo/i).first().click();
  await slow(page);

  // ═══════════════════════════════════════════════════════════════════════
  // STEP 5: Click "Continuar"
  // ═══════════════════════════════════════════════════════════════════════

  const continueBtn = page.getByRole('button', { name: /continuar|continue/i });
  await expect(continueBtn).toBeEnabled();
  await continueBtn.click();
  await slow(page);

  // ═══════════════════════════════════════════════════════════════════════
  // STEP 6: Company step — click "Empezar"
  // The Autónomo (freelancer) business type selected in STEP 4 leaves this
  // step with only the optional Dirección field: CompanyStep hides
  // BOTH the company Tax ID (core 0.3.8 / ETP-4445) and the company name —
  // a freelancer invoices under their own identity, so `clientName` is
  // derived from the profile step's `fullName` instead of being asked again.
  // Nothing needs filling here; "Empezar" is already enabled because
  // isCompanyStepValid only requires clientName, which the derivation fills.
  // The business sector was chosen at sign-up, so it is not asked again (ETP-6082).
  // ═══════════════════════════════════════════════════════════════════════

  await expect(page.getByText(/datos para empezar a facturar/i)).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#sector')).toHaveCount(0);
  // Guard the derivation: the company-name input must NOT be asked of a
  // freelancer. If this ever renders again, the flow regressed.
  await expect(page.locator('#clientName')).toHaveCount(0);
  await slow(page);

  // Start capturing console logs and network before clicking "Empezar"
  const consoleLogs = [];
  const networkLog = [];
  page.on('console', msg => consoleLogs.push(`[${msg.type()}] ${msg.text()}`));
  page.on('response', resp => {
    const url = resp.url();
    if (url.includes('/sws/')) {
      networkLog.push(`${resp.status()} ${resp.request().method()} ${url}`);
    }
  });

  const startBtn = page.getByRole('button', { name: /empezar|start/i });
  await startBtn.scrollIntoViewIfNeeded();
  await expect(startBtn).toBeEnabled({ timeout: 10_000 });
  await startBtn.click();
  await slow(page);

  // ═══════════════════════════════════════════════════════════════════════
  // STEP 7: Provisioning completes — "Tu cuenta ya está en marcha"
  // ═══════════════════════════════════════════════════════════════════════

  // Wait for the success message that confirms provisioning finished at 100%
  const provisioningOk = await expect(
    page.getByText(/tu cuenta ya est[aá] en marcha|your account is ready/i)
  ).toBeVisible({ timeout: 240_000 }).then(() => true).catch(() => false);

  if (!provisioningOk) {
    // Dump diagnostics so we can see why provisioning got stuck in CI
    console.log('=== PROVISIONING FAILED — DIAGNOSTICS ===');
    console.log('Current URL:', page.url());
    console.log('--- Console logs ---');
    consoleLogs.forEach(l => console.log(l));
    console.log('--- Network log (/sws/) ---');
    networkLog.forEach(l => console.log(l));
    console.log('--- Page text snapshot ---');
    console.log(await page.locator('body').innerText().catch(() => '<could not read>'));
    console.log('=== END DIAGNOSTICS ===');

    // Fail with a clear message
    expect(provisioningOk, 'Provisioning did not complete — see diagnostics above').toBe(true);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // STEP 8: Redirect to dashboard
  // ═══════════════════════════════════════════════════════════════════════

  await page.waitForURL('**/dashboard', { timeout: 60_000 });
  await expect(page).toHaveURL(/dashboard/);

  if (confirmedByLink) await restorePassword(page, { userEmail, userPassword });
}
