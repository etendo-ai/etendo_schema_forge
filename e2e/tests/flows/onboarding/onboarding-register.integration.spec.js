// @covers tools/app-shell/src/pages/OnboardingPage.jsx
import { test, expect } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  goToRegister, passEmailConfirmationWall, registerTenantThroughOnboarding, registrationStoppedAtWall,
} from '../../helpers/onboarding-helpers.js';

/**
 * Onboarding — Real integration E2E: register a new user, complete profile,
 * select "Autónomo" business type, and verify the greeting.
 *
 * Requires a running Etendo GO backend (localhost:3100 by default).
 * Skipped unless E2E_ONBOARDING_INTEGRATION=1 is set.
 *
 * Each run creates a unique user (random suffix) so the test is repeatable.
 */

const RUN_INTEGRATION = process.env.E2E_ONBOARDING_INTEGRATION === '1';
const SLOW_MS = Number(process.env.E2E_SLOW_MS || 0);

function loadOnboardingAccountCount() {
  const configuredPath = process.env.E2E_ONBOARDING_ACCOUNTS_FILE
    || resolve(import.meta.dirname, '../../../onboarding-accounts.json');
  let configuredValue = 1;

  try {
    configuredValue = JSON.parse(readFileSync(configuredPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const count = Number(process.env.E2E_ONBOARDING_ACCOUNT_COUNT
    || (typeof configuredValue === 'number' ? configuredValue : configuredValue?.count)
    || 1);
  if (!Number.isInteger(count) || count < 1 || count > 10) {
    throw new Error(`E2E onboarding account count must be an integer between 1 and 10, got: ${count}`);
  }
  return count;
}

const ONBOARDING_ACCOUNT_COUNT = loadOnboardingAccountCount();

function uniqueSuffix() {
  return randomBytes(4).toString('hex');
}

async function slow(page) {
  if (SLOW_MS > 0) await page.waitForTimeout(SLOW_MS);
}


test.describe('Onboarding — Register new user (integration)', () => {
  test.describe.configure({ timeout: 300_000 });

  test.skip(
    !RUN_INTEGRATION,
    'Set E2E_ONBOARDING_INTEGRATION=1 to run this live onboarding integration test.',
  );

  test('registers new users from the configured account count', async ({ page, context, request }) => {
    for (let accountNumber = 1; accountNumber <= ONBOARDING_ACCOUNT_COUNT; accountNumber += 1) {
    const suffix = uniqueSuffix();
    const userName = `E2E User ${accountNumber} ${suffix}`;
    const userEmail = `e2e-${suffix}@test-onboarding.com`;
    const userPassword = `E2e-${suffix}-Pass!99`;

    await registerTenantThroughOnboarding(page, request, { userName, userEmail, userPassword });


    // Keep the first account in the legacy location for downstream integration tests.
    // Numbered files make every generated admin available to cross-client E2E setup.
    const credentials = { email: userEmail, password: userPassword };
    const credentialsDir = resolve(import.meta.dirname, '../../..');
    writeFileSync(
      resolve(credentialsDir, `.auth-credentials-${accountNumber}.json`),
      JSON.stringify(credentials, null, 2),
    );
    if (accountNumber === 1) {
      writeFileSync(
        resolve(credentialsDir, '.auth-credentials.json'),
        JSON.stringify(credentials, null, 2),
      );
    }

    if (accountNumber < ONBOARDING_ACCOUNT_COUNT) {
      // Each iteration must start as an anonymous visitor so the same
      // onboarding flow provisions an independent account and tenant.
      await context.clearCookies();
      await page.evaluate(() => localStorage.clear());
    }
    }
  });

  // ═════════════════════════════════════════════════════════════════════════
  // CORNER CASE 1: Duplicate email — register the same email twice
  // ═════════════════════════════════════════════════════════════════════════

  test('shows error when registering with an already used email', async ({ page, context }) => {
    const suffix = uniqueSuffix();
    const email = `e2e-dup-${suffix}@test-onboarding.com`;

    // First registration — should succeed
    await goToRegister(page);
    await page.locator('#reg-name').fill('Dup User');
    await page.locator('#reg-email').fill(email);
    await page.getByTestId('sector-select').selectOption('servicios');
    await page.getByTestId('country-select').selectOption('ES');
    await page.getByTestId('action-register-submit').click();
    // ETP-4798: this test is about the SECOND registration being refused, so it only needs the
    // first one to have gone through. Either landing screen proves that, and accepting both keeps
    // it from needing a mail round-trip it has no use for.
    await registrationStoppedAtWall(page);
    await slow(page);

    // Clear session so we land on the register form again
    await context.clearCookies();
    await page.evaluate(() => localStorage.clear());

    // Second registration — same email, fresh session
    await goToRegister(page);
    await page.locator('#reg-name').fill('Dup User Again');
    await page.locator('#reg-email').fill(email);
    await page.getByTestId('sector-select').selectOption('servicios');
    await page.getByTestId('country-select').selectOption('ES');
    await slow(page);
    await page.getByTestId('action-register-submit').click();

    // Should show an error (email already registered)
    const errorBox = page.locator('.border-rose-200');
    await expect(errorBox).toBeVisible({ timeout: 10_000 });
    await expect(errorBox).toContainText(/ya está registrado|already registered/i);
    await slow(page);

    // Should stay on the register page
    await expect(page.getByRole('heading', { name: /crea tu cuenta gratis/i })).toBeVisible();
  });

  // ═════════════════════════════════════════════════════════════════════════
  // CORNER CASE 5: Provisioning failure — backend error during environment creation
  // ═════════════════════════════════════════════════════════════════════════

  test('shows error and stays on onboarding when provisioning fails', async ({ page, request }) => {
    const suffix = uniqueSuffix();
    const userName = `E2E ProvFail ${suffix}`;
    const userEmail = `e2e-provfail-${suffix}@test-onboarding.com`;

    // Register a real user against the backend
    await goToRegister(page);
    await expect(page.getByRole('heading', { name: /crea tu cuenta gratis/i })).toBeVisible();

    await page.locator('#reg-name').fill(userName);
    await page.locator('#reg-email').fill(userEmail);
    await page.getByTestId('sector-select').selectOption('servicios');
    await page.getByTestId('country-select').selectOption('ES');
    await page.getByTestId('action-register-submit').click();

    await passEmailConfirmationWall(page, request, userEmail);

    await expect(page.getByText(/vamos a dejar todo listo/i)).toBeVisible({ timeout: 15_000 });

    // Complete profile step
    await page.getByText(/autónomo|autonomo/i).first().click();
    const continueBtn = page.getByRole('button', { name: /continuar|continue/i });
    await expect(continueBtn).toBeEnabled();
    await continueBtn.click();

    // Reach the company step. Nothing to fill: the Autónomo (freelancer) flow
    // hides both the Tax ID (core 0.3.8 / ETP-4445) and the company name field
    // — clientName is derived from the profile step's fullName — so the step's
    // heading is the stable anchor for "this step rendered".
    await expect(page.getByText(/datos para empezar a facturar/i)).toBeVisible({ timeout: 10_000 });

    // Intercept ONLY the onboarding POST to simulate a provisioning failure.
    // The user was registered with real backend — this tests error handling
    // with a real session but a failed provisioning.
    await page.route('**/sws/go/onboarding', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/x-ndjson',
        body: [
          JSON.stringify({ type: 'progress', step: 'setup', status: 'done', ms: 100 }),
          JSON.stringify({ type: 'progress', step: 'client', status: 'done', ms: 200 }),
          JSON.stringify({ type: 'progress', step: 'organization', status: 'error', ms: 300, error: 'Simulated provisioning failure' }),
          JSON.stringify({ type: 'result', success: false, error: 'Environment creation failed' }),
          '',
        ].join('\n'),
      });
    });

    // Click "Empezar" — provisioning will fail via intercepted route
    const startBtn = page.getByRole('button', { name: /empezar|start/i });
    await startBtn.scrollIntoViewIfNeeded();
    await expect(startBtn).toBeEnabled({ timeout: 10_000 });
    await startBtn.click();

    // Should NOT redirect to dashboard — wait long enough for a redirect to happen
    await page.waitForTimeout(5_000);
    await expect(page).not.toHaveURL(/dashboard/, { timeout: 10_000 });

    // The user should still be somewhere in onboarding, OR see an error.
    // After a provisioning failure the app may stay on /onboarding, show an
    // intermediate error screen, or redirect to a loading/error route — any of
    // those is acceptable as long as the user did NOT land on the dashboard.
    const url = page.url();
    const notOnDashboard = !url.includes('/dashboard');
    const errorVisible = await page.getByText(/error|fallo|failed|no se pudo/i).first()
      .isVisible({ timeout: 5_000 }).catch(() => false);
    const onOnboarding = url.includes('/onboarding');
    // The heading, not #clientName: the freelancer company step never renders a
    // company-name input, so that locator would always report false here.
    const formVisible = await page.getByText(/datos para empezar a facturar/i)
      .isVisible({ timeout: 3_000 }).catch(() => false);

    // Success: not on dashboard AND (error shown OR still on onboarding form)
    expect(notOnDashboard && (errorVisible || onOnboarding || formVisible)).toBe(true);
  });
});
