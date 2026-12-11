// @covers tools/app-shell/src/layout/AppLayout.jsx
// @covers tools/app-shell/src/components/layout/SideMenu/SideMenu.jsx
// @covers tools/app-shell/src/components/layout/TopBar/TopBar.jsx
// @covers tools/app-shell/src/pages/DashboardPage.jsx
// @covers tools/app-shell/src/components/contract-ui/ListView.jsx
// @covers tools/app-shell/src/components/contract-ui/DataTable.jsx
// @covers tools/app-shell/src/components/contract-ui/DataTableMobileCards.jsx
// @covers tools/app-shell/src/windows/custom/shared/GenericPreviewModal.jsx
// @covers tools/app-shell/src/components/contract-ui/LinesBottomSection.jsx
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';
import { captureScreenshots } from '../../helpers/captureScreenshot.js';

/**
 * Phone geometry (390×844) of the app shell, Home, lists and the record preview/detail — and the
 * same routes at 1280×720 to prove the desktop layout did not move. jsdom has no layout, so this
 * is the only guard of the real geometry (the unit suites pin the classes and props).
 *
 * Mobile = viewport < 768 px. Every step asserts that the page never scrolls horizontally and that
 * no visible control sits past the right edge of the screen.
 *
 * Mock mode renders in `es_ES`. Run against plain `make dev`, not `make dev-mock` (it feeds the
 * lists through `page.route()`).
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 720 };
const SETTLE_MS = 300;
const EDGE_TOLERANCE_PX = 1;

const INVOICES = ['001', '002', '003'].map((n, i) => ({
  id: `row-${n}`,
  documentNo: `DOC-${n}`,
  documentStatus: ['DR', 'CO', 'CO'][i],
  'documentStatus$_identifier': ['Borrador', 'Completado', 'Completado'][i],
  businessPartner: `bp-${n}`,
  'businessPartner$_identifier': ['Acme Industrial S.L.', 'Globex Corporation', 'Initech'][i],
  invoiceDate: `2026-0${i + 1}-15`,
  grandTotalAmount: 1234.5 * (i + 1),
  outstandingAmount: 100 * i,
  'currency$_identifier': 'EUR',
}));

const CONTACTS = ['001', '002'].map((n) => ({
  id: `contact-${n}`,
  name: `Contacto de prueba con un nombre largo ${n}`,
  searchKey: `CT-${n}`,
  firstName: 'Ana',
  lastName: `Garcia ${n}`,
  email: `ana.${n}@example.test`,
}));

/** List + detail mock for one spec. Runs AFTER login() (routes match in reverse order). */
async function installListMock(page, slug, entity, rows) {
  const handler = async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const sub = url.pathname.match(new RegExp(`/${entity}/([^/?]+)`));
    if (req.method() !== 'GET') {
      await route.fallback();
      return;
    }
    if (sub) {
      const found = rows.find((r) => r.id === sub[1]) ?? rows[0];
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ response: { data: [found] } }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: rows, totalRows: rows.length } }),
    });
  };
  await page.route(`**/sws/neo/${slug}/${entity}/**`, handler);
  await page.route(`**/sws/neo/${slug}/${entity}**`, handler);
}

async function open(page, path, viewport, { slug, entity, rows } = {}) {
  await login(page);
  if (slug) await installListMock(page, slug, entity, rows);
  await page.addInitScript(() => {
    try { localStorage.setItem('sidebar-expanded', 'true'); } catch { /* noop */ }
  });
  await page.setViewportSize(viewport);
  await page.goto(path);
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await settle(page);
}

async function settle(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(SETTLE_MS);
}

/** The page must not scroll sideways, and no visible control may sit past the right edge. */
async function expectNoHorizontalOverflow(page, viewport) {
  const result = await page.evaluate(() => {
    const width = window.innerWidth;
    const offenders = [];
    for (const el of document.querySelectorAll('button, a[href], input, [role="button"]')) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (getComputedStyle(el).visibility === 'hidden') continue;
      // Off-canvas drawer content is intentionally parked left of the screen, and a control that
      // lives inside one of the app's own scroll containers is reachable by scrolling it.
      if (el.closest('[data-testid="sidebar-drawer"][aria-hidden="true"]')) continue;
      if (el.closest('.overflow-x-auto, .overflow-auto, [data-scroll-container]')) continue;
      if (box.right > width + 1) offenders.push(`${el.getAttribute('data-testid') || el.tagName}:${Math.round(box.right)}`);
    }
    return { scrollWidth: document.documentElement.scrollWidth, width, offenders };
  });
  expect(result.scrollWidth, 'page scrolls horizontally').toBeLessThanOrEqual(viewport.width + EDGE_TOLERANCE_PX);
  expect(result.offenders, 'controls past the right edge').toEqual([]);
}

async function evidence(page, testInfo, name) {
  if (!captureScreenshots) return;
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

const box = async (locator) => {
  const b = await locator.boundingBox();
  expect(b, 'element has a box').not.toBeNull();
  return b;
};

test.describe('Phone (390×844)', () => {
  test('M1 shell: no rail, a hamburger opens the drawer, search fits', async ({ page }, testInfo) => {
    await open(page, '/dashboard', PHONE);

    const drawer = page.getByTestId('sidebar-drawer');
    const drawerBox = await box(drawer);
    expect(drawerBox.x + drawerBox.width, 'closed drawer is off screen').toBeLessThanOrEqual(0);
    expect((await box(page.locator('main#main-content'))).x).toBeLessThanOrEqual(8);

    const search = await box(page.getByTestId('global-search-trigger'));
    expect(search.x).toBeGreaterThanOrEqual(0);
    expect(search.x + search.width).toBeLessThanOrEqual(PHONE.width);
    await expectNoHorizontalOverflow(page, PHONE);
    await evidence(page, testInfo, 'm1-shell-closed');

    await page.getByTestId('topbar-open-navigation').click();
    await expect(page.getByTestId('sidebar-drawer-backdrop')).toBeVisible();
    await page.waitForTimeout(350); // slide-in transition (200ms)
    const open240 = await box(drawer);
    expect(open240.x).toBeGreaterThanOrEqual(-1);
    expect(Math.round(open240.width)).toBe(240);
    await evidence(page, testInfo, 'm1-drawer-open');

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('sidebar-drawer-backdrop')).toHaveCount(0);

    await page.getByTestId('topbar-open-navigation').click();
    await page.locator('[data-testid="sidebar-drawer"] a[href]').first().click();
    await expect(page.getByTestId('sidebar-drawer-backdrop')).toHaveCount(0);
  });

  test('M2 Home: widgets stack in one full-width column', async ({ page }, testInfo) => {
    await open(page, '/dashboard', PHONE);
    const widgets = page.locator('.dashboard-scroll > div > div');
    const count = await widgets.count();
    expect(count).toBeGreaterThan(1);
    for (let i = 0; i < count; i += 1) {
      const b = await box(widgets.nth(i));
      expect(b.width, `widget ${i} width`).toBeGreaterThanOrEqual(340);
      expect(b.x + b.width).toBeLessThanOrEqual(PHONE.width + EDGE_TOLERANCE_PX);
    }
    // The greeting headline (a truncating <h1> in the fixed header, outside `.dashboard-scroll`)
    // is not clipped, and its row stays inside the viewport.
    const headline = page.getByTestId('dashboard-greeting-headline');
    await expect(headline).toBeVisible();
    const fits = await headline.evaluate((el) => el.scrollWidth <= el.clientWidth);
    expect(fits, 'greeting headline is not clipped').toBe(true);
    const row = await box(headline.locator('xpath=ancestor::div[contains(@class,"justify-between")][1]'));
    expect(row.x + row.width).toBeLessThanOrEqual(PHONE.width + EDGE_TOLERANCE_PX);
    await expectNoHorizontalOverflow(page, PHONE);
    await evidence(page, testInfo, 'm2-home');
  });

  test('M3 invoices list: cards with number, contact, amount and status — not the table', async ({ page }, testInfo) => {
    await open(page, '/sales-invoice', PHONE, { slug: 'sales-invoice', entity: 'header', rows: INVOICES });
    await expect(page.getByTestId('mobile-card-list')).toBeVisible();
    await expect(page.locator('table:visible')).toHaveCount(0);
    const card = page.getByTestId('row-card-row-001');
    await expect(card.getByTestId('card-title')).toContainText('DOC-001');
    await expect(card.getByTestId('card-subtitle')).toContainText('Acme Industrial');
    await expect(card.getByTestId('card-amount')).toContainText('1');
    await expect(card.getByTestId('card-status')).toBeVisible();
    await expectNoHorizontalOverflow(page, PHONE);
    await evidence(page, testInfo, 'm3-invoice-list');
  });

  test('M4 tapping a card opens the preview full screen, with the document as a tab', async ({ page }, testInfo) => {
    await open(page, '/sales-invoice', PHONE, { slug: 'sales-invoice', entity: 'header', rows: INVOICES });
    await page.getByTestId('row-card-row-002').click();
    const modal = page.getByTestId('generic-preview-modal');
    await expect(modal).toBeVisible();
    await expect(page).toHaveURL(/\/sales-invoice$/);
    await page.waitForTimeout(400); // slide-in animation
    const b = await box(modal);
    expect(Math.round(b.width), 'preview was 82px wide before the fix').toBeGreaterThanOrEqual(PHONE.width - 1);
    expect(Math.round(b.x)).toBeLessThanOrEqual(1);
    await expect(modal.getByRole('button', { name: 'Documento' })).toBeVisible();
    await expectNoHorizontalOverflow(page, PHONE);
    await evidence(page, testInfo, 'm4-invoice-preview');
  });

  test('M4b invoice record page: totals do not overlap Docs/Notes and nothing leaves the screen', async ({ page }, testInfo) => {
    await open(page, '/sales-invoice/row-002', PHONE, { slug: 'sales-invoice', entity: 'header', rows: INVOICES });
    await expect(page.getByTestId('lines-bottom-totals-column')).toBeVisible({ timeout: 15_000 });
    const totals = await box(page.getByTestId('lines-bottom-totals-column'));
    for (const id of ['lines-bottom-docs-row', 'lines-bottom-notes-row']) {
      const other = page.getByTestId(id);
      if (await other.count() === 0) continue;
      const o = await box(other);
      const disjoint = totals.y >= o.y + o.height - 1 || o.y >= totals.y + totals.height - 1;
      expect(disjoint, `${id} overlaps the totals column`).toBe(true);
    }
    expect(totals.x + totals.width).toBeLessThanOrEqual(PHONE.width + EDGE_TOLERANCE_PX);
    await expectNoHorizontalOverflow(page, PHONE);
    await evidence(page, testInfo, 'm4b-invoice-record');
  });

  test('M5 contacts list: cards, and the create button stays on screen', async ({ page }, testInfo) => {
    await open(page, '/contacts', PHONE, { slug: 'contacts', entity: 'businessPartner', rows: CONTACTS });
    await expect(page.getByTestId('mobile-card-list')).toBeVisible();
    await expect(page.locator('table:visible')).toHaveCount(0);
    const create = await box(page.getByTestId('action-new-group'));
    expect(create.x).toBeGreaterThanOrEqual(0);
    expect(create.x + create.width, 'Nuevo contacto was cut at 410px before the fix').toBeLessThanOrEqual(PHONE.width + EDGE_TOLERANCE_PX);
    await expectNoHorizontalOverflow(page, PHONE);
    await evidence(page, testInfo, 'm5-contacts-list');
  });
});

test.describe('Desktop (1280×720) is unchanged', () => {
  test('D1 rail, table and side preview keep their desktop geometry', async ({ page }, testInfo) => {
    await open(page, '/sales-invoice', DESKTOP, { slug: 'sales-invoice', entity: 'header', rows: INVOICES });
    await expect(page.getByTestId('topbar-open-navigation')).toHaveCount(0);
    await expect(page.getByTestId('sidebar-drawer')).toHaveCount(0);
    await expect(page.getByTestId('mobile-card-list')).toHaveCount(0);
    await expect(page.locator('table:visible').first()).toBeVisible();
    expect(Math.round((await box(page.locator('nav').first())).width)).toBe(240);
    expect(Math.round((await box(page.locator('main#main-content'))).x)).toBeGreaterThanOrEqual(240);
    await evidence(page, testInfo, 'd1-desktop-list');

    await page.locator('tbody tr').filter({ hasText: 'DOC-002' }).first().click();
    const modal = page.getByTestId('generic-preview-modal');
    await expect(modal).toBeVisible();
    await page.waitForTimeout(400);
    const b = await box(modal);
    expect(Math.round(b.width)).toBe(Math.min(DESKTOP.width - 308, 1400));
    await expect(modal.getByRole('button', { name: 'Documento' })).toHaveCount(0);
    await evidence(page, testInfo, 'd1-desktop-preview');
  });

  test('D1 home keeps its rows', async ({ page }) => {
    await open(page, '/dashboard', DESKTOP);
    const rows = page.locator('.dashboard-scroll > div');
    const first = await box(rows.first().locator('> div').first());
    const second = await box(rows.first().locator('> div').nth(1));
    expect(Math.abs(first.y - second.y), 'first row widgets side by side').toBeLessThanOrEqual(2);
  });
});
