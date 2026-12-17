// @covers tools/app-shell/src/pages/CustomFieldsSettingsPage.jsx
// @covers tools/app-shell/src/components/custom-fields/CustomFieldsTab.jsx
// @covers tools/app-shell/src/components/custom-fields/customFieldColumns.js
// @covers tools/app-shell/src/lib/capabilityVisibility.js
// @covers tools/app-shell/src/windows/custom/financial-account/DetailTabs.jsx
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect } from '../../helpers/test.js';
import { apiAuthHeaders, login } from '../../helpers/auth.js';
import { loadCredentials } from '../../helpers/purchase-helpers.js';
import {
  CUSTOM_FIELDS_TAB, CUSTOM_FIELDS_TAG, customFieldsFlagState, customFieldTargets, ensureCustomField, firstRows,
  listDefinitions, removeCustomField, writeRecordCustomFields,
} from '../../helpers/custom-fields-helpers.js';
import { createInvitedUser, invitedUserPrecondition, removeInvitedUser } from '../../helpers/invited-user-helpers.js';
import { registerTenantThroughOnboarding } from '../../helpers/onboarding-helpers.js';

/**
 * What custom fields must NOT allow (KR3.2): a non-admin cannot manage them, an unsupported type is refused, another
 * client sees nothing of this one, and with the flag off nothing of the feature shows and the backend answers 403.
 *
 * Live backend. The flag-on blocks skip when the flag is off for the admin and the flag-off block skips when it is on,
 * so one run covers whichever environment it points at (CI runs it once per flag state). The non-admin and client-B
 * cases need the local email sink (E2E_EMAIL_SINK=1): the non-admin accepts a real invitation, and client B is a
 * tenant registered through the onboarding flow (or `.auth-credentials-2.json`, the second account CI's onboarding
 * setup already registered, when it still logs in).
 */
const RUN = process.env.E2E_USE_MOCK === '0' || Boolean(process.env.BASE_URL);
const DEFINITIONS = '/sws/neo/attribute-definition/attributeDefinition';

function adminLogin(page) {
  if (process.env.E2E_USER && process.env.E2E_PASSWORD) return login(page);
  const creds = loadCredentials();
  return login(page, creds ? { user: creds.email, password: creds.password } : {});
}

/** Every request the page sends to the Settings spec. */
function watchDefinitionRequests(page) {
  const hits = [];
  page.on('request', (request) => { if (request.url().includes('/attribute-definition/')) hits.push(request.url()); });
  return hits;
}

async function neoGet(page, path) {
  const res = await page.request.get(path, { headers: await apiAuthHeaders(page) });
  return { status: res.status(), body: await res.json().catch(() => null) };
}

/** The Settings menu entry, the "not available" card and no request to the Settings spec. */
async function expectNoSettingsAccess(page) {
  const hits = watchDefinitionRequests(page);
  await expect(page.getByTestId('menu-item-roles').or(page.getByTestId('menu-item-contacts')).first()).toBeAttached({ timeout: 30_000 });
  await expect(page.getByTestId('menu-item-custom-fields')).toHaveCount(0);
  await page.goto('/custom-fields');
  await expect(page.getByTestId('CustomFieldsSettingsPage__noAccess')).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  expect(hits).toEqual([]);
}

/** Credentials of a second client: CI's second onboarded account when it still logs in, else a new tenant. */
async function secondClientCredentials(browser) {
  try {
    const creds = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../.auth-credentials-2.json'), 'utf8'));
    const context = await browser.newContext({ baseURL: process.env.BASE_URL });
    const ok = (await context.request.post('/sws/go/login', { data: { email: creds.email, password: creds.password } })).ok();
    await context.close();
    if (ok) return { user: creds.email, password: creds.password };
  } catch { /* no file: register one */ }
  const suffix = Date.now().toString(36);
  const account = { userName: `E2E CF Client B ${suffix}`, userEmail: `e2e-cf-b-${suffix}@test-onboarding.com`, userPassword: `E2e-${suffix}-Pass!99` };
  const context = await browser.newContext({ baseURL: process.env.BASE_URL });
  try {
    await registerTenantThroughOnboarding(await context.newPage(), context.request, account);
  } finally {
    await context.close();
  }
  return { user: account.userEmail, password: account.userPassword };
}

test.describe('Custom fields — refusals with the flag on', { tag: CUSTOM_FIELDS_TAG }, () => {
  test.skip(!RUN, 'live backend only: set E2E_USE_MOCK=0 (or BASE_URL)');
  test.describe.configure({ timeout: 420_000 });

  test.beforeEach(async ({ page }) => {
    await adminLogin(page);
    test.skip((await customFieldsFlagState(page)) !== 'on', 'the custom-fields flag is off for this account');
  });

  test('an unsupported type is refused and nothing is stored', async ({ page }) => {
    const contacts = (await customFieldTargets(page)).find((row) => row.spec === 'contacts');
    const headers = { ...(await apiAuthHeaders(page)), 'Content-Type': 'application/json' };
    for (const dataType of ['X', 'R']) {
      const code = `e2e_invalid_${dataType.toLowerCase()}_${Date.now().toString(36)}`;
      const res = await page.request.post(DEFINITIONS, {
        headers, data: JSON.stringify({ searchKey: code, name: `E2E invalid ${dataType}`, spec: contacts.specId, dataType, sequenceNumber: 10 }),
      });
      expect(res.status(), `dataType ${dataType}`).toBe(422);
      expect((await res.json()).error?.messageKeys).toEqual(['ETGO_CustomFieldUnsupportedType']);
      expect((await listDefinitions(page)).some((row) => row.searchKey === code)).toBe(false);
    }
  });

  test('a non-admin role has no menu entry, no Settings page and a 403 from the backend', async ({ page, browser }) => {
    const skipReason = await invitedUserPrecondition(page.request);
    test.skip(Boolean(skipReason), skipReason);
    const password = `E2e-${Date.now().toString(36)}-Pass!99`;
    const invited = await createInvitedUser(page, browser, { label: 'cf-nonadmin', password });
    const context = await browser.newContext({ baseURL: process.env.BASE_URL });
    try {
      const member = await context.newPage();
      await login(member, { user: invited.email, password });
      await expectNoSettingsAccess(member);
      const res = await neoGet(member, `${DEFINITIONS}?attributeTargets=true`);
      expect(res.status).toBe(403);
      expect(res.body?.error?.code).not.toBe('feature_disabled');
    } finally {
      await context.close();
      await removeInvitedUser(page, invited.userId);
    }
  });

  test('another client sees none of these fields and reaches none of them by id', async ({ page, browser }) => {
    const skipReason = await invitedUserPrecondition(page.request);
    test.skip(Boolean(skipReason), skipReason);
    const targets = await customFieldTargets(page);
    const contacts = targets.find((row) => row.spec === 'contacts');
    const [record] = await firstRows(page, contacts.url, 1);
    test.skip(!record, 'needs one contact');
    const definition = await ensureCustomField(page, { spec: 'contacts', code: 'e2e_isolation_t', name: 'E2E Isolation', dataType: 'T' });
    try {
      expect((await writeRecordCustomFields(page, contacts, record.id, { [definition.id]: `e2e-iso-${Date.now()}` })).status).toBe(200);
      const grid = await neoGet(page, `${contacts.url}?_startRow=0&_endRow=50&attrGrid=true&criteria=${encodeURIComponent(JSON.stringify({ fieldName: 'id', operator: 'equals', value: record.id }))}`);
      const valueId = grid.body?.response?.data?.find((row) => row.id === record.id)?._attributes?.[definition.id]?.id;
      expect(valueId, 'the value row id from the attrGrid read').toEqual(expect.any(String));
      const ownCodes = (await listDefinitions(page)).map((row) => row.searchKey);

      const credentials = await secondClientCredentials(browser);
      const context = await browser.newContext({ baseURL: process.env.BASE_URL });
      try {
        const other = await context.newPage();
        await login(other, credentials);
        test.skip((await customFieldsFlagState(other)) !== 'on', 'the custom-fields flag is off for client B');
        const theirs = await listDefinitions(other);
        expect(theirs.filter((row) => ownCodes.includes(row.searchKey) && row.id === definition.id)).toEqual([]);
        expect(theirs.map((row) => row.id)).not.toContain(definition.id);
        // NEO answers a GET by an id the session cannot read exactly as one by an id that does not exist: 200 with no
        // rows. So "unreachable" is: no row comes back.
        const unreachable = async (path) => {
          const res = await neoGet(other, path);
          expect(res.status, path).toBe(200);
          expect(res.body?.response?.data, path).toEqual([]);
        };
        await unreachable(`${DEFINITIONS}/${definition.id}`);
        const patch = await other.request.fetch(`/sws/neo/attribute-definition/attributeValue/${valueId}`, {
          method: 'PATCH',
          headers: { ...(await apiAuthHeaders(other)), 'Content-Type': 'application/json' },
          data: JSON.stringify({ textValue: 'from-client-b' }),
        });
        expect(patch.status()).toBe(404);
        // The record itself is not reachable through B's window either.
        await unreachable(`${contacts.url}/${record.id}?attrValues=true`);
      } finally {
        await context.close();
      }
    } finally {
      await removeCustomField(page, definition);
    }
  });
});

test.describe('Custom fields — flag off', { tag: CUSTOM_FIELDS_TAG }, () => {
  test.skip(!RUN, 'live backend only: set E2E_USE_MOCK=0 (or BASE_URL)');
  test.describe.configure({ timeout: 180_000 });

  test.beforeEach(async ({ page }) => {
    await adminLogin(page);
    test.skip((await customFieldsFlagState(page)) !== 'off', 'the custom-fields flag is on for this account');
  });

  test('no menu entry and the Settings page is not available', async ({ page }) => {
    await expectNoSettingsAccess(page);
  });

  test('a record has no Custom fields tab and the list no custom columns', async ({ page }) => {
    const hits = watchDefinitionRequests(page);
    const attrGrid = [];
    page.on('request', (request) => { if (request.url().includes('attrGrid=')) attrGrid.push(request.url()); });
    const [contact] = await firstRows(page, '/sws/neo/contacts/businessPartner', 1);
    test.skip(!contact, 'needs one contact');
    await page.goto(`/contacts/${contact.id}`);
    const strip = page.getByTestId('detail-tab-strip');
    await expect(strip).toBeVisible({ timeout: 45_000 });
    await expect(strip.getByTestId(CUSTOM_FIELDS_TAB)).toHaveCount(0);
    const more = strip.getByTestId('detail-tab-more');
    if (await more.count() > 0) {
      await more.click();
      await expect(page.getByTestId('detail-tab-more-item-custom:customFields')).toHaveCount(0);
      await page.keyboard.press('Escape');
    }
    // The financial account's own detail (a custom strip) has no tab either.
    const [account] = await firstRows(page, '/sws/neo/financial-account/account', 1);
    if (account) {
      await page.goto(`/financial-account/${account.id}`);
      await expect(page.getByTestId('detail-tab-movements')).toBeVisible({ timeout: 45_000 });
      await expect(page.getByTestId(CUSTOM_FIELDS_TAB)).toHaveCount(0);
    }
    await page.goto('/contacts');
    await expect(page.locator('tbody tr').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-testid^="column-header-cf:"]')).toHaveCount(0);
    const chooser = page.getByTestId('grid-view-columns-trigger');
    if (await chooser.count() > 0) {
      await chooser.click();
      await expect(page.locator('[data-testid^="grid-view-column-cf:"]')).toHaveCount(0);
      await page.keyboard.press('Escape');
    }
    expect(attrGrid).toEqual([]);
    expect(hits).toEqual([]);
  });

  test('the backend answers 403 feature_disabled to Settings and to the grid', async ({ page }) => {
    for (const path of [`${DEFINITIONS}?attributeTargets=true`, DEFINITIONS, '/sws/neo/contacts/businessPartner?_startRow=0&_endRow=1&attrGrid=true']) {
      const res = await neoGet(page, path);
      expect(res.status, path).toBe(403);
      expect(res.body?.error?.code, path).toBe('feature_disabled');
    }
  });
});
