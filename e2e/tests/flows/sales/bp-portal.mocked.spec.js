// @covers tools/app-shell/src/pages/PortalPage.jsx
// @covers tools/app-shell/src/pages/portal/PortalDocumentListView.jsx
// @covers tools/app-shell/src/pages/portal/PortalDocumentDetailView.jsx
// @covers tools/app-shell/src/lib/portal/portalApi.js
// @covers tools/app-shell/src/pages/portal/PortalHomeView.jsx
// @covers tools/app-shell/src/pages/portal/PortalDecisionActions.jsx
// @covers tools/app-shell/src/pages/PortalDecisionPage.jsx
// @covers tools/app-shell/src/lib/portal/portalLinkSession.js
// @covers tools/app-shell/src/lib/portal/scrubPortalUrl.boot.js
// @covers tools/app-shell/src/pages/portal/PortalListDesktop.jsx
// @covers tools/app-shell/src/pages/portal/PortalDetailPanel.jsx
// @covers tools/app-shell/src/pages/portal/PortalListMobile.jsx
// @covers tools/app-shell/src/pages/portal/PortalShell.jsx
import { test, expect } from '../../helpers/test.js';

/**
 * Customer portal (mocked) — the two journeys a Business Partner takes from a sales document email.
 *
 * A. A valid link opens the document it was sent with; from there the customer goes to the list,
 *    filters it by status group (a tab) and date, opens another document and downloads its PDF.
 * B. An expired link renews itself: exactly one POST /renew, then the "new link sent" message.
 * C. A pending quotation is rejected (with a reason) or accepted: the request only emails a
 *    confirmation; the email's landing (`/portal/{clientId}/decision/{token}`) confirms it and opens
 *    the portal on the quotation, with no notice.
 * D. The landing's confirmation is lost on the way back: its one automatic resend answers "already
 *    applied", and the customer reads that instead of the failure card.
 * E. On a phone (redesign 2026-11-25): a quotation card's options open the decision popup, the
 *    funnel opens the type / status / date filters, and "Más" holds the language switch.
 *
 * No journey may reach a marketing or telemetry host (Google Tag Manager, HubSpot, Datadog,
 * Mixpanel): the portal is a public page for someone else's customers. Those requests are aborted
 * and recorded, and every journey asserts there were none. In a bundle with no provider
 * configuration that is also true of the app, so the check guards against a portal page that loads
 * a tracker on its own (a hardcoded script, an SDK started without configuration); the per-route
 * gate itself is unit-tested (gtm.vitest.js, observability-browser.test.js).
 *
 * The portal is a public page: no `login()`, no session. Every `/sws/portal/*` route is mocked here
 * and answers 401 unless the request carries the token in the `X-Portal-Token` header, so a request
 * that lost the header shows up as the dead-link page instead of passing silently. Any other
 * `/sws/**` call (shared configuration the shell may read) gets an empty 200.
 *
 * Links are `/portal/{clientId}/{token}` (QA CP-43): the boot scrub (main.jsx's first import) moves
 * the token into sessionStorage and rewrites the URL to `/portal/{clientId}` before any script can
 * read `location`. This is the only suite where that scrub runs for real (a full page load), so every
 * journey asserts the address bar never keeps the token. Requests name the tenant in
 * `X-Portal-Client`.
 *
 * It lives under `flows/sales/` because every spec belongs to a cell (`e2e/support/test-cell.mjs`)
 * and the portal shows sales documents.
 */

const TOKEN = 'tok-e2e-portal-0123456789abcdef';
/** The tenant (AD_Client_ID) the link names before its token. */
const CLIENT = '0123456789ABCDEF0123456789ABCDEF';

const INVOICES = [
  {
    kind: 'INVOICE', id: 'inv-1', documentNo: 'FV/0001', date: '2026-08-01', dueDate: '2026-08-31',
    documentStatus: 'CO', currency: 'EUR', taxBase: 826.45, grandTotal: 1000, outstandingAmount: 0,
  },
  {
    kind: 'INVOICE', id: 'inv-2', documentNo: 'FV/0002', date: '2026-08-02', dueDate: '2026-09-30',
    documentStatus: 'CO', currency: 'EUR', taxBase: 413.22, grandTotal: 500, outstandingAmount: 500,
  },
];

/** The kind's all-time figure on the home tile: deliberately NOT the list's totalCount. */
const INVOICE_TILE_COUNT = 40;
/** The backend's totals of the whole filtered set, which the totals row shows (not a sum of rows). */
const LIST_TOTALS = [{ currency: 'EUR', taxBase: 1239.67, grandTotal: 1500 }];

function detail(invoice) {
  return {
    ...invoice,
    customer: { name: 'Cliente Uno' },
    lines: [{ product: 'Tornillo', productCode: 'TOR-1', quantity: 2, unitPrice: 50, tax: 'IVA 21%', amount: 100 }],
    taxes: [{ tax: 'IVA 21%', taxableAmount: invoice.taxBase, taxAmount: invoice.grandTotal - invoice.taxBase }],
    installments: [],
    related: [],
    hasPdf: true,
  };
}

/** FV/0001 relates to FV/0002, still owed: its related row must read the DOCUMENT status. */
const RELATED_OF = {
  'inv-1': [{ kind: 'INVOICE', id: 'inv-2', documentNo: 'FV/0002', date: '2026-08-02', documentStatus: 'CO', grandTotal: 500, outstandingAmount: 500 }],
};

/** A quotation the customer can still answer, Aceptar included (PORTAL_ACCEPT_ENABLED is on). */
const QUOTATION = {
  ...detail({
    kind: 'QUOTATION', id: 'q-1', documentNo: 'PR/0001', date: '2026-08-01', documentStatus: 'UE',
    currency: 'EUR', taxBase: 100, grandTotal: 121,
  }),
  hasPdf: false,
  // Both gates (QA CP-49): the decision's and the row's own — emailed to this link's address.
  canDecide: true,
  decision: { canDecide: true, acceptAvailable: true, confirmationRecipients: ['compras@cliente.es'] },
};

const DECISION_TOKEN = 'dec-e2e-0123456789abcdef';

/** A quotation as a list row carries it: its own `canDecide`, no decision block. */
const QUOTATION_ROW = {
  kind: 'QUOTATION', id: 'q-1', documentNo: 'PR/0001', date: '2026-08-01', validUntil: '2999-01-10',
  documentStatus: 'UE', currency: 'EUR', taxBase: 100, grandTotal: 121, canDecide: true,
};

/** Marketing and telemetry hosts the portal must never reach. */
const TRACKING_HOSTS = [
  /(^|\.)googletagmanager\.com$/,
  /(^|\.)google-analytics\.com$/,
  /(^|\.)hubspot\.com$/,
  /(^|\.)hs-scripts\.com$/,
  /(^|\.)hs-analytics\.net$/,
  /(^|[.-])datadoghq\.(eu|com)$/,
  /(^|\.)mixpanel\.com$/,
  /(^|\.)mxpnl\.com$/,
];

const json = (route, body, status = 200) => route.fulfill({
  status, contentType: 'application/json', body: JSON.stringify(body),
});

/**
 * Mocks the whole portal API. `me` is what `/me` answers. Returns the recorded portal requests.
 *
 * Two routes, not one brace pattern (see the e2e guide's glob gotcha): `/sws/portal/**` covers every
 * sub-path, and the catch-all `/sws/**` is registered first so the portal route wins (LIFO).
 */
async function installPortalMock(page, { me, confirmAnswer = null, loseFirstConfirm = false }) {
  const requests = [];
  requests.tracking = [];
  await page.route((url) => TRACKING_HOSTS.some((host) => host.test(url.hostname)), async (route) => {
    requests.tracking.push(new URL(route.request().url()).hostname);
    await route.abort();
  });
  await page.route('**/sws/**', (route) => json(route, {}));
  await page.route('**/sws/portal/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^.*\/sws\/portal/, '');
    // The confirmation landing carries the decision token in its own header, never the portal one.
    if (path === '/decisions/confirm' && request.method() === 'POST') {
      requests.decisionConfirms = (requests.decisionConfirms ?? 0) + 1;
      requests.decisionClients = [...(requests.decisionClients ?? []), request.headers()['x-portal-client']];
      if (loseFirstConfirm && requests.decisionConfirms === 1) return route.abort('connectionreset');
      return request.headers()['x-portal-decision-token'] === DECISION_TOKEN
        ? json(route, confirmAnswer) : json(route, {}, 401);
    }
    requests.push({
      method: request.method(), path, url: request.url(),
      token: request.headers()['x-portal-token'], client: request.headers()['x-portal-client'],
    });

    if (request.headers()['x-portal-token'] !== TOKEN) return json(route, {}, 401);

    if (path === '/me') return json(route, me);
    if (path === '/renew' && request.method() === 'POST') return json(route, { state: 'renewed', renewal: 'sent' });
    if (path === '/home') {
      return json(route, {
        balances: [{ currency: 'EUR', outstanding: 500, pendingCount: 1, overdue: 0, overdueCount: 0 }],
        tiles: { INVOICE: { count: INVOICE_TILE_COUNT } },
        recent: INVOICES,
      });
    }
    if (path === '/quotations/q-1/decision' && request.method() === 'POST') {
      requests.decisionBodies = [...(requests.decisionBodies ?? []), request.postDataJSON()];
      return json(route, { state: 'sent', email: 'compras@cliente.es' });
    }
    if (path === '/documents/quotation/q-1') return json(route, QUOTATION);
    if (path === '/documents' && url.searchParams.get('type') === 'quotation') {
      return json(route, { documents: [QUOTATION_ROW], totalCount: 1, statuses: ['UE'] });
    }
    if (path === '/documents') {
      return json(route, { documents: INVOICES, totalCount: INVOICES.length, statuses: ['CO', 'CL'], totals: LIST_TOTALS });
    }
    const pdf = path.match(/^\/documents\/invoice\/([^/]+)\/pdf$/);
    if (pdf) {
      return route.fulfill({ status: 200, contentType: 'application/pdf', body: Buffer.from('%PDF-1.4\n%%EOF\n') });
    }
    const document = path.match(/^\/documents\/invoice\/([^/]+)$/);
    const found = document && INVOICES.find((invoice) => invoice.id === decodeURIComponent(document[1]));
    if (found) return json(route, { ...detail(found), related: RELATED_OF[found.id] ?? [] });
    // Anything else, the logo included (`hasLogo: false`), is not there.
    return json(route, {}, 404);
  });
  return requests;
}

/**
 * Every portal request carried the token header and the tenant, and none put the token in its URL
 * (plan §5.4, CP-43).
 */
function expectTokenOnlyInHeader(requests) {
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.tracking, 'a portal page reached a tracking host').toEqual([]);
  for (const request of requests) {
    expect(request.token, `${request.method} ${request.path} without X-Portal-Token`).toBe(TOKEN);
    expect(request.client, `${request.method} ${request.path} without X-Portal-Client`).toBe(CLIENT);
    expect(request.url).not.toContain(TOKEN);
  }
}

/** CP-43: the address bar keeps no token, and the page sends no off-origin referrer. */
async function expectTokenOutOfAddressBar(page, expectedPath) {
  await expect.poll(() => new URL(page.url()).pathname).toBe(expectedPath);
  expect(page.url()).not.toContain(TOKEN);
  expect(page.url()).not.toContain(DECISION_TOKEN);
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'same-origin');
}

test.describe('Customer portal — mocked', () => {
  test('A: entry document, list, status and date filter, another document, PDF', async ({ page }) => {
    const requests = await installPortalMock(page, {
      me: {
        state: 'valid', businessPartnerName: 'Cliente Uno', tenantName: 'Acme SA', hasLogo: false,
        clientId: CLIENT, entryDocument: { kind: 'INVOICE', id: 'inv-1' },
      },
    });

    await page.goto(`/portal/${CLIENT}/${TOKEN}`);

    // The link opens the document it was sent with, from a URL that no longer holds the token.
    await expect(page.getByTestId('portal-document-detail')).toBeVisible();
    await expect(page.getByTestId('portal-panel-title')).toContainText('FV/0001');
    await expectTokenOutOfAddressBar(page, `/portal/${CLIENT}`);

    // Its related invoice reads its DOCUMENT status, never a payment state (QA 24/11 d).
    const related = page.getByTestId('portal-related-item').filter({ hasText: 'FV/0002' });
    await expect(related.getByTestId('portal-document-status')).toHaveAttribute('data-status', 'CO');
    await expect(related.getByTestId('portal-payment-status')).toHaveCount(0);

    // Back to that kind's list.
    await page.getByTestId('portal-panel-close').click();
    const list = page.getByTestId('portal-document-list');
    await expect(list.locator('[data-kind="INVOICE"]')).toBeVisible();
    await expect(page.getByTestId('portal-document-row')).toHaveCount(INVOICES.length);
    // The header counts the set shown (totalCount), not the home tile's all-time figure (QA 24/11 f).
    await expect(page.getByTestId('portal-view-header').getByTestId('portal-view-count'))
      .toHaveText(String(INVOICES.length));
    // The totals row is the backend's total of the whole filtered set, not the sum of loaded rows.
    await expect(page.getByTestId('portal-document-totals')).toHaveCount(1);
    await expect(page.getByTestId('portal-document-totals')).toContainText(/1[.\s\u00a0]?500,00/);
    const initial = requests.filter((request) => request.path === '/documents').at(-1);
    const initialFrom = new URL(initial.url).searchParams.get('dateFrom');
    // A plain list opens on the rolling last month (D-2).
    expect(initialFrom).toBeTruthy();

    // Status filter: the tab's customer-facing group goes to the backend, and to the URL. «Pendiente»
    // is a state tab, so it lists the whole history: no date range (QA pass 2, CP-18b).
    const byGroup = page.waitForRequest((request) => {
      if (!request.url().includes('/sws/portal/documents?')) return false;
      const params = new URL(request.url()).searchParams;
      return params.get('group') === 'pending' && !params.get('dateFrom') && !params.get('dateTo');
    });
    await page.getByTestId('portal-status-tab-pending').click();
    await byGroup;
    await expect(page.getByTestId('portal-status-tab-pending')).toHaveAttribute('aria-selected', 'true');
    expect(new URL(page.url()).searchParams.get('group')).toBe('pending');

    // Date filter: a preset narrows the all-time state tab, and the group stays applied.
    const byDate = page.waitForRequest((request) => {
      if (!request.url().includes('/sws/portal/documents?')) return false;
      const params = new URL(request.url()).searchParams;
      return params.get('group') === 'pending' && Boolean(params.get('dateFrom')) && params.get('dateFrom') !== initialFrom;
    });
    await list.getByTestId('portal-date-range').click();
    await page.getByRole('button', { name: /últimos 12 meses|last 12 months/i }).click();
    await byDate;

    // Another document.
    await page.getByTestId('portal-document-row').filter({ hasText: 'FV/0002' })
      .getByTestId('portal-document-open').click();
    await expect(page.getByTestId('portal-panel-title')).toContainText('FV/0002');

    // Its PDF, fetched with the document, saved under a path-safe name.
    await expect(page.getByTestId('portal-download-pdf')).toBeEnabled();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('portal-download-pdf').click(),
    ]);
    expect(download.suggestedFilename()).toBe('FV-0002.pdf');
    expect(requests.some((request) => request.path === '/documents/invoice/inv-2/pdf')).toBe(true);

    await expect(page.getByTestId('portal-invalid-link')).toHaveCount(0);
    expect(page.url()).not.toContain(TOKEN);
    expectTokenOnlyInHeader(requests);
  });

  test('B: an expired link sends exactly one renewal and says a new link was sent', async ({ page }) => {
    const requests = await installPortalMock(page, {
      me: { state: 'expired', businessPartnerName: 'Cliente Uno', tenantName: 'Acme SA', hasLogo: false, clientId: CLIENT },
    });

    await page.goto(`/portal/${CLIENT}/${TOKEN}`);

    await expect(page.getByTestId('portal-renewed')).toBeVisible();
    await expectTokenOutOfAddressBar(page, `/portal/${CLIENT}`);
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});

    const renewals = requests.filter((request) => request.path === '/renew');
    expect(renewals).toHaveLength(1);
    expect(renewals[0].method).toBe('POST');
    // An expired link reads no documents.
    expect(requests.some((request) => request.path === '/home' || request.path.startsWith('/documents'))).toBe(false);
    expectTokenOnlyInHeader(requests);
  });

  for (const { decision, answer, expectedBody } of [
    {
      decision: 'Rechazar, with a reason',
      answer: async (page) => {
        await page.getByTestId('portal-decision-panel').getByTestId('portal-decision-reject').click();
        const modal = page.getByTestId('portal-reject-modal');
        await modal.getByTestId('portal-reject-reason-other').check();
        await modal.getByTestId('portal-reject-other-text').fill('Ya no lo necesitamos');
        // Reasons → "Confirma tu decisión por correo" → Enviar solicitud sends.
        await modal.getByTestId('portal-reject-continue').click();
        await page.getByTestId('portal-reject-confirm-modal').getByTestId('portal-reject-submit').click();
        await page.getByTestId('portal-check-email-ok').click();
      },
      expectedBody: { decision: 'REJECT', reasonCode: 'OTHER', reasonText: 'Ya no lo necesitamos' },
    },
    {
      decision: 'Aceptar',
      answer: async (page) => {
        await page.getByTestId('portal-decision-panel').getByTestId('portal-decision-accept').click();
        // "¿Deseas aceptar este presupuesto?" → Continuar sends.
        await page.getByTestId('portal-accept-continue').click();
        await page.getByTestId('portal-check-email-ok').click();
      },
      expectedBody: { decision: 'ACCEPT' },
    },
  ]) {
    test(`C: ${decision} emails a confirmation, whose landing confirms and leads to the quotation`, async ({ page }) => {
      const requests = await installPortalMock(page, {
        me: {
          state: 'valid', businessPartnerName: 'Cliente Uno', tenantName: 'Acme SA', hasLogo: false,
          clientId: CLIENT, entryDocument: { kind: 'QUOTATION', id: 'q-1' },
        },
        confirmAnswer: {
          state: 'confirmed', appliedNow: true, documentNo: 'PR/0001', tenantName: 'Acme SA',
          ...expectedBody, portalToken: TOKEN, quotationId: 'q-1', clientId: CLIENT,
        },
      });

      // In the portal: the request applies nothing, it says where the confirmation email went.
      await page.goto(`/portal/${CLIENT}/${TOKEN}`);
      await expect(page.getByTestId('portal-panel-title')).toContainText('PR/0001');
      await answer(page);
      await expect(page.getByTestId('portal-decision-sent')).toContainText('compras@cliente.es');
      expect(requests.decisionBodies).toEqual([expectedBody]);

      // The email's button: the landing confirms once and shows the result; "Portal de clientes"
      // opens the quotation, with no notice (the Figma has none).
      await page.goto(`/portal/${CLIENT}/decision/${DECISION_TOKEN}`);
      await expect(page.getByTestId('portal-decision-applied')).toBeVisible();
      await expectTokenOutOfAddressBar(page, `/portal/${CLIENT}/decision`);
      expect(requests.decisionClients).toEqual([CLIENT]);
      await page.getByTestId('portal-decision-enter').click();
      expect(requests.decisionConfirms).toBe(1);
      // The fresh portal token is remembered for the tab; the URL names only the tenant.
      await expect.poll(() => new URL(page.url()).pathname).toBe(`/portal/${CLIENT}`);
      const landed = new URL(page.url());
      expect(Object.fromEntries(landed.searchParams)).toEqual({ view: 'doc', kind: 'QUOTATION', id: 'q-1' });
      await expect(page.getByTestId('portal-panel-title')).toContainText('PR/0001');
      // "With no notice": the one notice the portal shows on arrival is the gone-entry one.
      await expect(page.getByTestId('portal-entry-unavailable')).toHaveCount(0);
      expect(requests.decisionConfirms).toBe(1);
      expectTokenOnlyInHeader(requests);
    });
  }

  test('D: a confirmation lost on the way back is resent once and reads as already applied', async ({ page }) => {
    const requests = await installPortalMock(page, {
      me: { state: 'valid', businessPartnerName: 'Cliente Uno', tenantName: 'Acme SA', hasLogo: false, clientId: CLIENT },
      loseFirstConfirm: true,
      confirmAnswer: {
        state: 'confirmed', appliedNow: false, decision: 'REJECT', documentNo: 'PR/0001', tenantName: 'Acme SA',
      },
    });

    await page.goto(`/portal/${CLIENT}/decision/${DECISION_TOKEN}`);

    await expect(page.getByTestId('portal-decision-confirmed')).toBeVisible();
    await expectTokenOutOfAddressBar(page, `/portal/${CLIENT}/decision`);
    await expect(page.getByTestId('portal-decision-summary-number')).toContainText('PR/0001');
    await expect(page.getByTestId('portal-decision-failed')).toHaveCount(0);
    await expect(page.getByTestId('portal-decision-applied')).toHaveCount(0);
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    expect(requests.decisionConfirms).toBe(2);
    // The resend answered: the read-only view, the last resort, was never needed.
    expect(requests.some((request) => request.path === '/decisions/view')).toBe(false);
    expect(requests.tracking).toEqual([]);
  });

  test('E: on a phone, card options, the filter funnel and the language in "Más"', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const requests = await installPortalMock(page, {
      me: { state: 'valid', businessPartnerName: 'Cliente Uno', tenantName: 'Acme SA', hasLogo: false, clientId: CLIENT },
    });

    await page.goto(`/portal/${CLIENT}/${TOKEN}`);
    await expect(page.getByTestId('portal-pending-hero')).toBeVisible();
    await expect(page.getByTestId('portal-mobile-tenant-name')).toHaveText('Acme SA');
    await expectTokenOutOfAddressBar(page, `/portal/${CLIENT}`);

    // A quotation card's ⋮ offers only "Descargar PDF" (user decision 2026-12-03); the decision is
    // taken from the detail: the card opens it, and its fixed bottom bar opens the accept popup.
    await page.getByTestId('portal-bottom-nav-quotation').click();
    const card = page.getByTestId('portal-document-card').filter({ hasText: 'PR/0001' });
    await expect(card).toBeVisible();
    await card.getByTestId('portal-card-menu').click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem')).toHaveCount(1);
    await expect(menu.getByTestId('portal-card-menu-pdf')).toBeVisible();
    await page.keyboard.press('Escape');
    await card.getByTestId('portal-document-card-open').click();
    const bar = page.getByTestId('portal-decision-bar');
    await expect(bar).toBeVisible();
    await bar.getByTestId('portal-decision-accept').click();
    const accept = page.getByTestId('portal-accept-modal');
    await expect(accept).toBeVisible();
    await expect(accept).toContainText('compras@cliente.es');
    expect(requests.some((request) => request.path === '/documents/quotation/q-1')).toBe(true);
    await accept.getByTestId('portal-accept-cancel').click();
    await expect(accept).toHaveCount(0);
    expect(requests.decisionBodies).toBeUndefined();
    // Back to the list: the fixed decision bar covers the bottom navigation while it is shown.
    await page.getByTestId('portal-back-mobile').click();
    await expect(bar).toHaveCount(0);

    // The funnel: document type and date range, as on desktop — the app toolbar's selector button
    // and the range picker's compact layout, none of it wider than the phone (ETP-6209).
    await page.getByTestId('portal-bottom-nav-invoice').click();
    await expect(page.getByTestId('portal-document-card')).toHaveCount(INVOICES.length);
    await page.getByTestId('portal-list-filters-mobile').click();
    const filters = page.getByTestId('portal-list-filters-mobile-panel');
    await expect(filters.getByTestId('portal-list-filters-mobile-range')).toBeVisible();
    const viewport = page.viewportSize();
    const panelBox = await filters.boundingBox();
    expect(panelBox.x).toBeGreaterThanOrEqual(0);
    expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(viewport.width);
    expect(await filters.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const bySubtype = page.waitForRequest((request) => request.url().includes('/sws/portal/documents?')
      && new URL(request.url()).searchParams.get('subtype') === 'creditNote');
    await filters.getByTestId('portal-filter-type-mobile').click();
    await page.getByTestId('portal-list-subtype-creditnote-mobile').click();
    await bySubtype;
    await expect(filters.getByTestId('portal-filter-type-mobile')).toHaveClass(/border-primary\/40/);
    // No status selector in the funnel: the status tabs under the search filter it.
    await expect(filters.getByTestId('portal-filter-status-mobile')).toHaveCount(0);
    await page.keyboard.press('Escape');
    const byGroup = page.waitForRequest((request) => request.url().includes('/sws/portal/documents?')
      && new URL(request.url()).searchParams.get('group') === 'pending');
    await page.getByTestId('portal-status-tab-pending-mobile').click();
    await byGroup;
    await expect(page.getByTestId('portal-status-tab-pending-mobile')).toHaveAttribute('aria-selected', 'true');

    // "Más" bottom sheet → the account card → "Idioma" → pick → "Aplicar idioma". Spanish first, so
    // the switch to English is a real change whatever language the browser starts in.
    const more = page.getByTestId('portal-bottom-nav-more');
    const sheet = page.getByTestId('portal-more-menu');
    const chooseLanguage = async (short) => {
      if (!(await sheet.isVisible())) await more.click();
      await sheet.getByTestId('portal-more-language').click();
      await sheet.getByTestId(`portal-language-${short}`).click();
      const apply = sheet.getByTestId('portal-language-apply');
      // Already the active language: nothing to apply, close the sheet.
      if (await apply.isEnabled()) await apply.click();
      await page.keyboard.press('Escape');
    };
    await more.click();
    await expect(sheet.getByTestId('portal-more-user')).toContainText('Cliente Uno');
    await chooseLanguage('es');
    await expect(page.getByTestId('portal-bottom-nav-home')).toContainText('Inicio');
    await chooseLanguage('en');
    await expect(page.getByTestId('portal-bottom-nav-home')).toContainText('Home');

    await expect(page.getByTestId('portal-invalid-link')).toHaveCount(0);
    expectTokenOnlyInHeader(requests);
  });
});
