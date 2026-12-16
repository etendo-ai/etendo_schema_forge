// @covers tools/app-shell/src/components/contract-ui/ListToolbarLinks.jsx
// @covers tools/app-shell/src/lib/listToolbarLinks.js
// @covers tools/app-shell/src/components/contract-ui/ListView.jsx
// @covers tools/app-shell/src/windows/custom/purchase-invoice/index.jsx
// New file justification: purchase-invoice-batuz-column.mocked.spec.js owns the list's fiscal column and its
// subset tabs; this spec owns the toolbar shortcut to the Invoice Inbox, which needs its own capability
// stubs (the link is gated by the `invoiceInbox` capability and the inbox window access).
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';

/**
 * Purchase Invoice LIST — "Bandeja de facturas" toolbar link, mocked.
 *
 * `window.listViewOptions.toolbarLinks` (decisions.json) draws an outlined button just left of the New
 * button group. Its route, capability and window access all come from the `invoice-inbox` menu.json entry, so
 * the button is shown only to a user who could open the inbox from the sidebar. Routes and the capability
 * stub are installed AFTER login() so they win over its generic stubs.
 */

const SPEC = 'purchase-invoice';
const LINK_TESTID = 'purchase-invoice-go-to-inbox';
// AD window of the `invoice-inbox` menu.json entry.
const INBOX_WINDOW_ID = '81AC659E93504927B459E0CAE80CE923';

const ROWS = [
  {
    id: 'inv-001',
    documentNo: 'FAC-001',
    orderReference: 'FAC-001',
    documentStatus: 'CO',
    'documentStatus$_identifier': 'Completado',
    'businessPartner$_identifier': 'Vendor A',
    grandTotalAmount: 1000,
    invoiceDate: '2026-01-10',
  },
];

async function installMocks(page) {
  await page.route(`**/sws/neo/${SPEC}/header**`, async (route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.fallback();
    const detail = req.url().match(/\/header\/([^/?]+)/);
    const data = detail ? ROWS.filter((r) => r.id === detail[1]) : ROWS;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data, totalRows: data.length } }),
    });
  });
  // The destination page: an empty inbox is enough to prove the navigation landed.
  await page.route('**/sws/neo/invoice-inbox/**', async (route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: [], totalRows: 0 } }),
    });
  });
}

/**
 * Re-stubs the window-access map with `capabilities` exactly as given (so `invoiceInbox` can be absent),
 * keeping full access to every window. Call after login() and BEFORE page.goto: this init script runs after
 * login's, so its window.fetch wrapper answers first.
 */
async function stubCapabilities(page, capabilities) {
  await page.addInitScript((caps) => {
    const previousFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input?.url;
      if (url && url.includes('/sws/neo/windowaccessmap')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({
            windowAccess: new Proxy({}, { get: () => 'full' }),
            capabilities: caps,
          }),
        });
      }
      return previousFetch(input, init);
    };
  }, capabilities);
}

async function openList(page) {
  await page.goto(`/${SPEC}`);
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
}

test.describe('Purchase Invoice list — Invoice Inbox toolbar link', () => {
  test('is visible, left of the New button group, with its label and tooltip', async ({ page }) => {
    await login(page);
    await installMocks(page);
    await openList(page);

    const link = page.getByTestId(LINK_TESTID);
    await expect(link).toBeVisible();
    await expect(link).toHaveText('Bandeja de facturas');
    await expect(link).toHaveAttribute('title', /Ir a la bandeja/);
    await expect(page.getByTestId(`${LINK_TESTID}-icon`)).toBeVisible();

    const newGroup = page.getByTestId('action-new-group');
    await expect(newGroup).toBeVisible();
    const linkBox = await link.boundingBox();
    const newBox = await newGroup.boundingBox();
    expect(linkBox.x + linkBox.width).toBeLessThanOrEqual(newBox.x + 1);
    // Same toolbar row: the vertical centres line up.
    expect(Math.abs((linkBox.y + linkBox.height / 2) - (newBox.y + newBox.height / 2))).toBeLessThanOrEqual(2);
  });

  test('clicking it lands on the Invoice Inbox', async ({ page }) => {
    await login(page);
    await installMocks(page);
    await openList(page);

    await page.getByTestId(LINK_TESTID).click();
    await expect(page).toHaveURL(/\/invoice-inbox$/);
    await expect(page.getByTestId('invoice-inbox-page')).toBeVisible();
    await expect(page.getByTestId(LINK_TESTID)).toHaveCount(0);
  });

  test('is not rendered when the invoiceInbox capability is absent, while the New button stays', async ({ page }) => {
    await login(page);
    await stubCapabilities(page, {});
    await installMocks(page);
    await openList(page);

    await expect(page.getByTestId('action-new-group')).toBeVisible();
    await expect(page.getByTestId(LINK_TESTID)).toHaveCount(0);
  });

  test('is not rendered when the invoiceInbox capability is explicitly off', async ({ page }) => {
    await login(page);
    await stubCapabilities(page, { invoiceInbox: false });
    await installMocks(page);
    await openList(page);

    await expect(page.getByTestId('action-new-group')).toBeVisible();
    await expect(page.getByTestId(LINK_TESTID)).toHaveCount(0);
  });

  test('is not rendered when the role has no access to the Invoice Inbox window, even with the capability on', async ({ page }) => {
    await login(page, { windowAccessOverrides: { [INBOX_WINDOW_ID]: 'none' } });
    await installMocks(page);
    await openList(page);

    await expect(page.getByTestId('action-new-group')).toBeVisible();
    await expect(page.getByTestId(LINK_TESTID)).toHaveCount(0);
  });
});
