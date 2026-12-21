// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxEmailSettings.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/index.jsx
import { test, expect } from '../../helpers/test.js';
import { login, MOCK_ORG_ID } from '../../helpers/auth.js';

test('Invoice Inbox retries an unavailable alias and opens receipt history for the active organization', async ({ page }) => {
  const settings = {
    orgId: MOCK_ORG_ID, orgName: 'GOOrg', suggestedLocalPart: 'goorg',
    enabled: false, deliveryReady: false, senders: [], domain: 'inbox.example.org',
    address: null, history: [], hasMore: false,
  };
  const updates = [];
  const receipt = {
    id: 'receipt1', sender: 'supplier@example.org', state: 'DELIVERED',
    receivedAt: '2026-12-17T13:20:19Z',
    attachments: [{ part: '1.2', fileName: 'invoice-1042.pdf', documentId: 'doc1' }],
  };
  await login(page);
  await page.route('**/invoice-inbox/header*', (route) =>
    route.fulfill({ json: { response: { data: [], totalRows: 0 } } }));
  await page.route('**/invoice-mail-settings*', async (route) => {
    const request = route.request();
    const params = new URL(request.url()).searchParams;
    if (request.method() === 'PUT') {
      const body = request.postDataJSON();
      updates.push({ org: params.get('orgId'), ...body });
      if (body.localPart === 'taken') return route.fulfill({ status: 409, json: { code: 'alias_taken' } });
      settings.enabled = body.enabled;
      settings.address = body.localPart + '@' + settings.domain;
    }
    if (request.method() === 'GET' && params.has('orgId')) return route.fulfill({ status: 400 });
    if (request.method() === 'PUT' || params.get('historyOffset') === '0') {
      return route.fulfill({ json: { ...settings, history: [receipt] } });
    }
    return route.fulfill({ json: settings });
  });

  await page.getByTestId('menu-group-purchases').hover();
  await page.getByTestId('menu-item-invoice-inbox').click();
  await page.mouse.move(900, 700);
  const card = page.getByTestId('invoice-inbox-email-card');
  await expect(card).toContainText(settings.orgName, { timeout: 15000 });
  await card.getByRole('button', { name: /configur|settings/i }).click();
  const dialog = page.getByRole('dialog');
  const alias = dialog.locator('input:not([type=checkbox])');
  await expect(alias).toHaveValue(settings.suggestedLocalPart);
  await expect(dialog.getByText(settings.orgName, { exact: true })).toBeVisible();
  await dialog.getByRole('checkbox').check();
  await expect(dialog.getByRole('combobox')).toHaveCount(0);
  await alias.fill('taken');
  const submit = dialog.locator('button[type=submit]');
  await submit.click();
  await expect(dialog.getByRole('alert')).toHaveText(/ya está en uso|already in use/i);
  await expect(alias).toHaveValue('taken');
  await expect(dialog.getByRole('button', { name: /goorg|sugerencia|suggestion/i })).toHaveCount(0);
  await alias.fill('purchases');
  await submit.click();
  await expect(dialog).toBeHidden();
  await expect(card).toContainText('purchases@inbox.example.org');
  expect(updates).toEqual(['taken', 'purchases'].map((localPart) => ({
    org: MOCK_ORG_ID, localPart, enabled: true, senders: [],
  })));
  await card.getByRole('button', { name: /histor/i }).click();
  const history = page.getByTestId('invoice-mail-history');
  await expect(page).toHaveURL(/\/invoice-mail-history(?:[?#]|$)/);
  await expect(history).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(page.getByText(receipt.sender)).toBeVisible();
  await expect(page.getByText(/invoice-1042.pdf/)).toBeVisible();
  await expect(page.getByRole('main').getByText(settings.orgName, { exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByRole('combobox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /volver a la bandeja|back to invoice inbox/i })).toHaveCount(0);
  await expect(page.getByText(/^(Historial de correo|Email history)$/i)).toHaveCount(1);
  await expect(history.getByRole('table')).toContainText(receipt.sender);
  await page.getByTestId('menu-group-purchases').hover();
  await page.getByTestId('menu-item-invoice-inbox').click();
  await page.mouse.move(900, 700);
  await expect(card).toContainText('purchases@inbox.example.org');

  await page.getByTestId('menu-group-settings').hover();
  await page.getByTestId('menu-item-invoice-mail-history').click();
  await page.mouse.move(900, 700);
  await expect(page).toHaveURL(/\/invoice-mail-history(?:[?#]|$)/);
  await expect(history.getByText(receipt.sender)).toBeVisible();
  await expect(page.getByTestId('menu-item-invoice-mail-history')).toHaveCount(0);
  await history.getByRole('button', { name: /configur|settings/i }).click();
  await expect(alias).toHaveValue('purchases');
  await alias.fill('accounts');
  await submit.click();
  await expect(dialog).toBeHidden();
  expect(updates.at(-1)).toEqual({
    org: MOCK_ORG_ID, localPart: 'accounts', enabled: true, senders: [],
  });
  await expect(history.getByText(receipt.sender)).toBeVisible();
});
