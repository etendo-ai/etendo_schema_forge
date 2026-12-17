// @covers tools/app-shell/src/components/custom-fields/CustomFieldsTab.jsx
// @covers tools/app-shell/src/pages/custom-fields/customFieldsApi.js
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';
import { loadCredentials } from '../../helpers/purchase-helpers.js';
import {
  CUSTOM_FIELDS_TAG, confirmSalesOrder, createDraftSalesOrderWithLine, customFieldTargets, ensureCustomField, fillCustomField,
  isCustomFieldsOn, listDefinitions, openCustomFieldsTab, readRecordCustomFields, removeCustomField, saveCustomFieldsTab,
  withSalesOrderCompletionLock,
} from '../../helpers/custom-fields-helpers.js';

/**
 * A mandatory custom field is validated on the server (ETP-6693): completing a sales order without it is refused and
 * the refusal reaches the user; once filled, the order completes.
 *
 * Isolated on purpose: while it is active, a mandatory field on Sales Order refuses EVERY completion of the window,
 * so the definition lives only inside this test and is cleared (not mandatory) and deactivated or deleted in
 * `finally`, whatever happens.
 */
const RUN = process.env.E2E_USE_MOCK === '0' || Boolean(process.env.BASE_URL);
const CODE = 'e2e_mandatory_so';

function adminLogin(page) {
  if (process.env.E2E_USER && process.env.E2E_PASSWORD) return login(page);
  const creds = loadCredentials();
  return login(page, creds ? { user: creds.email, password: creds.password } : {});
}

test.describe('Custom fields — mandatory field on completion', { tag: CUSTOM_FIELDS_TAG }, () => {
  test.skip(!RUN, 'live backend only: set E2E_USE_MOCK=0 (or BASE_URL)');
  test.describe.configure({ mode: 'serial', timeout: 240_000 });

  // The `finally` below cannot run on a timeout (Playwright tears the page down first): this one always can.
  test.afterAll(async ({ browser }) => {
    const page = await browser.newPage();
    try {
      await adminLogin(page);
      if (await isCustomFieldsOn(page)) {
        await withSalesOrderCompletionLock(async () => {
          for (const row of await listDefinitions(page)) if (row.searchKey === CODE) await removeCustomField(page, row);
        });
      }
    } finally {
      await page.close();
    }
  });

  test('completing without the mandatory value is refused, and filling it lets the order complete', async ({ page }) => {
    await adminLogin(page);
    test.skip(!(await isCustomFieldsOn(page)), 'the custom-fields flag is off for this account');
    const target = (await customFieldTargets(page)).find((row) => row.spec === 'sales-order');
    let definition = null;
    // Held until the definition is gone: no other spec completes a sales order while it binds.
    await withSalesOrderCompletionLock(async () => { try {
      const draft = await createDraftSalesOrderWithLine(page);
      test.skip(Boolean(draft.skipReason), draft.skipReason);
      definition = await ensureCustomField(page, {
        spec: 'sales-order', code: CODE, name: `E2E Mandatory ${Date.now().toString(36)}`, dataType: 'T', mandatory: true,
      });
      expect(definition.mandatory).toBe(true);

      await page.goto(`/sales-order/${draft.id}`);
      const refusal = page.waitForResponse((res) => res.request().method() === 'POST'
        && res.url().includes(`/sales-order/header/${draft.id}`) && res.status() === 422, { timeout: 60_000 });
      await confirmSalesOrder(page);
      const refused = await refusal;
      expect(JSON.stringify(await refused.json())).toContain('ETGO_CustomFieldMandatoryMissing');
      // The server's sentence names the missing field, and the user sees it.
      await expect(page.getByText(definition.name).filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
      expect((await readRecordCustomFields(page, target, draft.id)).row.documentStatus).toBe('DR');

      await page.goto(`/sales-order/${draft.id}`);
      const panel = await openCustomFieldsTab(page);
      await fillCustomField(page, panel, definition, 'mandatory-filled');
      expect((await saveCustomFieldsTab(page, panel)).status()).toBe(200);

      // Emptying it again on the draft is refused by the server too, and the tab names the field.
      await fillCustomField(page, panel, definition, '');
      const cleared = await saveCustomFieldsTab(page, panel);
      expect(cleared.status()).toBe(422);
      const clearedBody = await cleared.json();
      expect(clearedBody.error).toEqual(expect.objectContaining({ messageKeys: ['ETGO_CustomFieldMandatory'], field: definition.id }));
      // The field's label is on screen anyway: what must show is the server's own sentence, which names the field.
      const message = clearedBody.error?.message ?? '';
      expect(message).toContain(definition.name);
      await expect(page.getByText(message, { exact: false }).filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
      expect((await readRecordCustomFields(page, target, draft.id)).values[definition.id]).toBe('mandatory-filled');

      await page.goto(`/sales-order/${draft.id}`);
      await confirmSalesOrder(page);
      await expect(page.getByTestId('document-status-pill').first()).toHaveAttribute('data-status', 'CO', { timeout: 60_000 });
      expect((await readRecordCustomFields(page, target, draft.id)).values[definition.id]).toBe('mandatory-filled');
    } finally {
      // Never leave it binding, even when the test failed half way: clears mandatory, then deletes the definition
      // or deactivates it (it has a value by now). Found by code, so a failure inside ensureCustomField is covered.
      for (const row of await listDefinitions(page)) {
        if (row.searchKey === CODE || row.id === definition?.id) await removeCustomField(page, row);
      }
    } });
  });
});
