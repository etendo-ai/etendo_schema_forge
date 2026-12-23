import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { login } from './auth.js';
import { waitForDetailReady } from './purchase-helpers.js';

// Fresh documents and grid exports must render through the authenticated app API.
export const PDF_MAGIC = '%PDF-';

export function loadOnboardingCredentials() {
  try {
    return JSON.parse(readFileSync(resolve(import.meta.dirname, '../../.auth-credentials.json'), 'utf8'));
  } catch {
    return null;
  }
}

export async function loginForPrintables(page) {
  const creds = loadOnboardingCredentials();

  await test.step('Login', async () => {
    await login(page, {
      user: creds?.email || process.env.E2E_USER,
      password: creds?.password || process.env.E2E_PASSWORD,
    });
  });
}

/** Fail on missing report infrastructure, browser template submission or a missing CSRF proof. */
export async function waitForPrintablePdf(page, kind) {
  const response = await page.waitForResponse((res) => {
    const request = res.request();
    if (new URL(res.url()).pathname !== '/api/reports/printables' || request.method() !== 'POST') return false;
    const body = request.postDataJSON();
    return body.kind === kind && body.format === 'pdf';
  }, { timeout: 60_000 });
  expect(response.status(), `Authenticated ${kind} rendering failed`).toBe(200);
  expect(response.headers()['content-type']).toMatch(/^application\/pdf\b/);
  const request = response.request();
  expect(Boolean(await request.headerValue('x-go-csrf')), 'Missing report CSRF proof').toBe(true);
  const allowed = kind === 'document'
    ? ['kind', 'format', 'spec', 'recordIds', 'settings', 'locale', 'showExchangeRate']
    : ['kind', 'format', 'spec', 'columns', 'rows', 'meta', 'settings', 'locale'];
  const keys = Object.keys(request.postDataJSON());
  expect(keys.filter(key => !allowed.includes(key))).toEqual([]);
}

/**
 * Reload until the document reports a completed status.
 *
 * Confirming fires several POSTs to /sws/neo/ and the status is not necessarily
 * committed by the time the one we awaited resolves, so a single reload-then-
 * assert is racy (it flaked on the invoice stage, reading "Borrador" for 15s).
 * Retrying the whole navigate-and-check makes it wait for the real state change
 * instead of for a request that may not have been the confirm.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} label document under test, used in failure messages
 */
export async function waitUntilCompleted(page, label) {
  await expect(async () => {
    await page.goto(page.url(), { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await waitForDetailReady(page);
    await expect(page.getByTestId('document-status-pill').first())
      .toContainText(/completado|registrado|booked|completed/i, { timeout: 5_000 });
  }, `${label} should reach a completed status after confirming`).toPass({ timeout: 90_000 });
}

/**
 * Open the detail print drawer, download, and assert the bytes are a real PDF.
 *
 * The printer button is icon-only, so its accessible name comes from its title.
 * It only renders once the document reached the status its `hidePrintWhen`
 * allows — a "button not found" here means the document is not printable yet,
 * not that the page needed more time.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} label document under test, used in failure messages
 * @returns {Promise<number>} size of the downloaded PDF in bytes
 */
export async function downloadAndAssertPdf(page, label) {
  await Promise.all([
    waitForPrintablePdf(page, 'document'),
    page.getByRole('button', { name: /^(imprimir|print)$/i }).click(),
  ]);

  // Opening the drawer renders the document. Download saves the returned blob.
  const downloadBtn = page.getByRole('button', { name: /^(descargar|download)$/i });
  await expect(downloadBtn, `${label}: print drawer should expose a Download button`)
    .toBeVisible({ timeout: 30_000 });
  await expect(downloadBtn).toBeEnabled({ timeout: 60_000 });

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    downloadBtn.click(),
  ]);

  const path = await download.path();
  expect(path, `${label}: Playwright should have persisted the downloaded file`).toBeTruthy();
  const bytes = readFileSync(path);

  // Assert the CONTENT, not merely that a download event fired: a 0-byte file or
  // an HTML error page would satisfy the event and hide a broken render.
  expect(
    bytes.subarray(0, PDF_MAGIC.length).toString('latin1'),
    `${label}: downloaded ${download.suggestedFilename()} should start with the PDF magic bytes`,
  ).toBe(PDF_MAGIC);
  expect(
    bytes.length,
    `${label}: a rendered document should be more than a stub PDF`,
  ).toBeGreaterThan(1000);

  // Leave the drawer closed so the next stage can navigate freely.
  await page.keyboard.press('Escape');
  return bytes.length;
}
