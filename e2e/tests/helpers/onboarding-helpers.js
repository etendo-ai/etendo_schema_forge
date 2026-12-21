// @covers tools/app-shell/src/pages/OnboardingPage.jsx
/**
 * The onboarding register flow (ETP-4798 email wall included), shared by onboarding-register.integration.spec.js
 * and any spec that needs a brand-new, fully provisioned tenant of its own (custom-fields isolation, for one).
 * Moved verbatim from onboarding-register.integration.spec.js.
 */
import { expect } from '@playwright/test';
import { waitForEmail, verificationTokenFromEmail } from './email-sink.js';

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
 * the real welcome mail in the sink and follows it. That keeps the gate under test instead of
 * disabling it for the E2E run.
 */
export async function emailSinkIsReachable(request) {
  try {
    const response = await request.get(`${EMAIL_SINK_URL}/health`, { timeout: 2_000 });
    return response.ok();
  } catch {
    return false;
  }
}

/**
 * Resolves to true when registration stopped at the wall or at "check your inbox", false when it
 * went straight to step 1. ETP-6782: registering opens no session any more, so the real backend
 * answers "check your inbox" and the way in is the link of the welcome mail.
 */
export async function registrationStoppedAtWall(page) {
  const wall = page.getByTestId('verify-email-step');
  const checkEmail = page.getByTestId('register-check-email');
  const profile = page.getByText(/vamos a dejar todo listo/i);
  await expect(wall.or(checkEmail).or(profile).first()).toBeVisible({ timeout: 15_000 });
  return (await wall.isVisible()) || (await checkEmail.isVisible());
}

export async function passEmailConfirmationWall(page, request, email) {
  if (!(await registrationStoppedAtWall(page))) {
    return;
  }

  if (!(await emailSinkIsReachable(request))) {
    throw new Error(
      'Registration stopped at "check your inbox", and there is no email sink at '
      + `${EMAIL_SINK_URL} to read the login link from. Since ETP-6782 registering opens no session, `
      + 'so the real-backend flow needs the sink: point etendo.go.email.provider.baseUrl at the local '
      + 'sink and run with E2E_EMAIL_SINK=1.\n'
      + 'See docs/e2e-testing-guide.md.',
    );
  }

  const message = await waitForEmail(request, {
    recipient: email,
    template: 'custom',
    baseURL: EMAIL_SINK_URL,
  });
  // Straight to the app's own route with the token: the flow reads it off the query string,
  // confirms it, strips it from the address bar and drops into onboarding. ETP-6782: it is the
  // one-time login link, because registering opens no session and this link is what signs in.
  await page.goto(`/onboarding?loginToken=${encodeURIComponent(verificationTokenFromEmail(message))}`);
  // The link screen spends the token only on a click (ETP-5847), never on load.
  await expect(page.getByTestId('login-link-step')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('login-link-enter').click();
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
  // the credentials written below. The register API still takes an optional password, so it is
  // added to the request the form sends: the account is created through the real UI and backend,
  // and keeps a password to sign in with.
  // follow-up: Move the mocked onboarding e2e flows to the check-your-inbox register contract
  // (the onboarding*.mocked.spec.js flows still mock the register answer of before ETP-6782).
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

  await passEmailConfirmationWall(page, request, userEmail);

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
}
