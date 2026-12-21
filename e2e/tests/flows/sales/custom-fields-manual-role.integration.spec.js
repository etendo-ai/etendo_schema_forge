// @covers tools/app-shell/src/components/custom-fields/CustomFieldsTab.jsx
// @covers tools/app-shell/src/components/custom-fields/customFieldsRecord.js
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';
import { loadCredentials } from '../../helpers/purchase-helpers.js';
import {
  CUSTOM_FIELDS_TAG, completeSalesOrder, createDraftSalesOrderWithLine, customFieldTargets, ensureCustomField,
  ensureEditableRecord, isCustomFieldsOn, openCustomFieldsTab, removeCustomField,
} from '../../helpers/custom-fields-helpers.js';
import { createInvitedUser, invitedUserPrecondition, removeInvitedUser } from '../../helpers/invited-user-helpers.js';

/**
 * Custom fields tab as a MANUAL role — a role with access to the record's window but not to
 * Settings › Custom fields. The tab reads and writes through the record's own window
 * (`/<spec>/<entity>/<id>?attrValues=true`), so it must work without the `attribute-definition` spec.
 *
 * Self-contained: as the tenant admin, `beforeAll` seeds a text custom field on Contacts and on Sales Order, an
 * editable contact and a completed sales order, and invites a user whose role is the Sales template role (it reaches
 * Contacts and Sales Order and not Settings); `afterAll` deactivates the user and removes the fields. Needs the
 * local email sink (E2E_EMAIL_SINK=1) for the invitation; without it the spec skips.
 */
const RUN = process.env.E2E_USE_MOCK === '0' || Boolean(process.env.BASE_URL);

function adminLogin(page) {
  if (process.env.E2E_USER && process.env.E2E_PASSWORD) return login(page);
  const creds = loadCredentials();
  return login(page, creds ? { user: creds.email, password: creds.password } : {});
}

/** Every request to the Settings spec, which a manual role cannot reach. */
function watchSettingsSpec(page) {
  const hits = [];
  page.on('request', (request) => {
    if (request.url().includes('/attribute-definition/')) hits.push(request.url());
  });
  return hits;
}

test.describe('Custom fields tab — manual role', { tag: CUSTOM_FIELDS_TAG }, () => {
  test.skip(!RUN, 'live backend only: set E2E_USE_MOCK=0 (or BASE_URL)');
  test.describe.configure({ mode: 'serial', timeout: 240_000 });

  let admin;
  let fixture = null;
  let skipReason = null;
  const seededFields = [];

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    admin = await browser.newPage({ baseURL: process.env.BASE_URL });
    await adminLogin(admin);
    if (!(await isCustomFieldsOn(admin))) { skipReason = 'the custom-fields flag is off for this account'; return; }
    skipReason = await invitedUserPrecondition(admin.request);
    if (skipReason) return;
    const targets = await customFieldTargets(admin);
    const contactField = await ensureCustomField(admin, { spec: 'contacts', code: 'e2e_manual_contacts_t', name: 'E2E Manual', dataType: 'T' });
    seededFields.push(contactField);
    const orderField = await ensureCustomField(admin, { spec: 'sales-order', code: 'e2e_manual_so_t', name: 'E2E Manual', dataType: 'T' });
    seededFields.push(orderField);
    const contact = await ensureEditableRecord(admin, targets.find((row) => row.spec === 'contacts'), targets, 'manual');
    const order = await createDraftSalesOrderWithLine(admin);
    skipReason = contact.skipReason ?? order.skipReason ?? null;
    if (skipReason) return;
    await completeSalesOrder(admin, order.id);
    const password = `E2e-${Date.now().toString(36)}-Pass!99`;
    const user = await createInvitedUser(admin, browser, { label: 'cf-manual', password });
    fixture = { contactField, orderField, contactId: contact.id, orderId: order.id, user };
  });

  test.afterAll(async () => {
    if (!admin) return;
    try {
      if (fixture) await removeInvitedUser(admin, fixture.user.userId);
      for (const field of seededFields) await removeCustomField(admin, field);
    } finally {
      await admin.close();
    }
  });

  test.beforeEach(async ({ page }) => {
    test.skip(Boolean(skipReason), skipReason ?? '');
    await login(page, { user: fixture.user.email, password: fixture.user.password });
  });

  test('a contact value is saved through the window and survives a reload', async ({ page }) => {
    const settingsHits = watchSettingsSpec(page);
    await page.goto(`/contacts/${fixture.contactId}`);
    const panel = await openCustomFieldsTab(page);
    const input = panel.getByTestId(`field-${fixture.contactField.id}`);
    await expect(input).toBeEditable();
    const value = `manual-${Date.now()}`;
    await input.fill(value);

    const saved = page.waitForResponse((res) => res.request().method() === 'PATCH'
      && res.url().includes('attrValues=true'));
    await panel.getByTestId('custom-fields-save').click();
    const response = await saved;
    expect(response.status()).toBe(200);
    expect(new URL(response.url()).pathname).toMatch(/\/sws\/neo\/contacts\//);
    await expect(panel.getByTestId('custom-fields-save')).toHaveCount(0);

    await page.reload();
    const reloaded = await openCustomFieldsTab(page);
    await expect(reloaded.getByTestId(`field-${fixture.contactField.id}`)).toHaveValue(value);
    expect(settingsHits).toEqual([]);
  });

  test('a completed sales order shows the values read-only with the locked hint', async ({ page }) => {
    const settingsHits = watchSettingsSpec(page);
    await page.goto(`/sales-order/${fixture.orderId}`);
    const panel = await openCustomFieldsTab(page);
    await expect(panel.getByTestId('custom-fields-locked-hint')).toBeVisible();
    await expect(panel.getByTestId(`field-${fixture.orderField.id}`)).not.toBeEditable();
    await expect(panel.getByTestId('custom-fields-save')).toHaveCount(0);
    expect(settingsHits).toEqual([]);
  });
});
