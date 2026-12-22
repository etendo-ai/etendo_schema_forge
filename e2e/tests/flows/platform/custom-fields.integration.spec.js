// @covers tools/app-shell/src/pages/CustomFieldsSettingsPage.jsx
// @covers tools/app-shell/src/pages/custom-fields/CustomFieldDialog.jsx
// @covers tools/app-shell/src/components/custom-fields/CustomFieldsTab.jsx
// @covers tools/app-shell/src/components/custom-fields/customFieldColumns.js
// @covers tools/app-shell/src/windows/custom/financial-account/DetailTabs.jsx
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';
import { loadCredentials } from '../../helpers/purchase-helpers.js';
import { ensureCashAccountFixture } from '../../helpers/financial-account-helpers.js';
import {
  API_ONLY_TARGETS, CF_DATE, readCustomFieldGrid, settingsWindowSpecs, withSalesOrderCompletionLock, CUSTOM_FIELDS_TAG, confirmSalesOrder, createDraftSalesOrderWithLine, customFieldTargets, deleteRecord,
  customFieldControl, deleteFilterPreset, ensureCustomField, ensureCustomFieldSet, ensureEditableRecord, fillCustomField, firstRows, isCustomFieldsOn, listDefinitions,
  openCustomFieldsTab, readRecordCustomFields, removeCustomField, removeCustomFieldsByPrefix, saveCustomFieldsTab,
  writeRecordCustomFields,
} from '../../helpers/custom-fields-helpers.js';

/**
 * Custom fields (KR3.2) end to end, as an administrator with the `custom-fields` flag on: Settings creates the four
 * types, a contact and a draft sales order fill and keep them, a completed order shows them read-only, the list shows
 * them as columns that filter (AND, OR) and sort, and every one of the 28 target windows saves a value.
 *
 * Live backend. Skips itself when the flag is off for the account (the flag-off contract is
 * custom-fields-negative.integration.spec.js). Every definition it needs is seeded here (`e2e_` codes) and
 * deactivated or deleted at the end. Manual script: docs/generated-custom-windows/custom-fields.md → Verification.
 */
const RUN = process.env.E2E_USE_MOCK === '0' || Boolean(process.env.BASE_URL);

/** The admin of the tenant under test: E2E_USER/E2E_PASSWORD, else the onboarding credentials file. */
function adminLogin(page) {
  if (process.env.E2E_USER && process.env.E2E_PASSWORD) return login(page);
  const creds = loadCredentials();
  return login(page, creds ? { user: creds.email, password: creds.password } : {});
}

async function loginWithFlag(page) {
  await adminLogin(page);
  test.skip(!(await isCustomFieldsOn(page)), 'the custom-fields flag is off for this account');
}

/** Opens a record's detail; `openCustomFieldsTab` waits for its tabs. */
async function openRecord(page, spec, id) {
  await page.goto(`/${spec}/${id}`);
}

/** The value inputs of the four types, asserted against what the API stores. */
function expectStoredValues(values, set, { text, number, listKey }) {
  expect(values[set.T.id]).toBe(text);
  expect(Number(values[set.N.id])).toBe(number);
  expect(String(values[set.D.id]).slice(0, 10)).toBe(CF_DATE.iso);
  expect(values[set.L.id]).toBe(listKey);
}

async function fillAllTypes(page, panel, set, { text, number, listLabel }) {
  await fillCustomField(page, panel, set.T, text);
  await fillCustomField(page, panel, set.N, number);
  await fillCustomField(page, panel, set.D, CF_DATE);
  await fillCustomField(page, panel, set.L, listLabel);
}

test.describe('Custom fields — admin, flag on', { tag: CUSTOM_FIELDS_TAG }, () => {
  test.skip(!RUN, 'live backend only: set E2E_USE_MOCK=0 (or BASE_URL)');
  test.describe.configure({ timeout: 240_000 });

  test.afterAll(async ({ browser }) => {
    if (!RUN) return;
    const page = await browser.newPage();
    try {
      await adminLogin(page);
      if (await isCustomFieldsOn(page)) {
        for (const prefix of ['e2e_contacts_', 'e2e_so_']) await removeCustomFieldsByPrefix(page, prefix);
      }
    } finally {
      await page.close();
    }
  });

  test('Settings offers only the windows that show custom fields, not the 3 without a record tab', async ({ page }) => {
    await loginWithFlag(page);
    const expected = settingsWindowSpecs(await customFieldTargets(page));
    for (const spec of API_ONLY_TARGETS) expect(expected, 'contracts of windows without a tab').not.toContain(spec);
    // A field the backend still accepts on a hidden window must not surface that window, nor break the page.
    const hidden = await ensureCustomField(page, { spec: 'payment-term', code: 'e2e_hidden_payment_term', name: 'E2E Hidden', dataType: 'T' });
    try {
      await page.goto('/custom-fields');
      const windows = page.getByTestId('CustomFieldsSettingsPage__windows').locator('[data-testid^="CustomFieldsSettingsPage__window-"]');
      await expect(windows.first()).toBeVisible({ timeout: 30_000 });
      await expect(windows).toHaveCount(expected.length);
      const shown = await windows.evaluateAll((els) => els.map((el) => el.dataset.testid.replace('CustomFieldsSettingsPage__window-', '')));
      expect(shown.sort()).toEqual([...expected].sort());
      await expect(page.getByTestId('CustomFieldsSettingsPage__error')).toHaveCount(0);
      await page.getByTestId('CustomFieldsSettingsPage__window-contacts').click();
      await expect(page.getByTestId('CustomFieldsSettingsPage__fields')
        .or(page.getByTestId('CustomFieldsSettingsPage__empty')).first()).toBeVisible({ timeout: 20_000 });
    } finally {
      await removeCustomField(page, hidden);
    }
  });

  test('Settings creates a text, a number, a date and a list field', async ({ page }) => {
    await loginWithFlag(page);
    const prefix = 'E2E UI ';
    const leftovers = (await listDefinitions(page)).filter((row) => row.name?.startsWith(prefix));
    for (const row of leftovers) await removeCustomField(page, row);

    const stamp = Date.now().toString(36);
    const names = { T: `${prefix}Text ${stamp}`, N: `${prefix}Number ${stamp}`, D: `${prefix}Date ${stamp}`, L: `${prefix}List ${stamp}` };
    try {
      await page.goto('/custom-fields');
      await page.getByTestId('CustomFieldsSettingsPage__window-business-partner-category').click();
      for (const [type, name] of Object.entries(names)) {
        // An empty window offers only its empty-state button; one with fields, the header's.
        const create = page.getByTestId('CustomFieldsSettingsPage__create')
          .or(page.getByTestId('CustomFieldsSettingsPage__createFirst')).first();
        await expect(create).toBeEnabled({ timeout: 20_000 });
        await create.click();
        const dialog = page.getByTestId('CustomFieldDialog');
        await expect(dialog).toBeVisible();
        await dialog.getByTestId('CustomFieldDialog__name').fill(name);
        await dialog.getByTestId(`CustomFieldDialog__type-${type}`).click();
        if (type === 'L') {
          for (const [index, label] of ['Uno', 'Dos', 'Tres'].entries()) {
            if (index > 0 || await dialog.getByTestId('CustomFieldDialog__option').count() === 0) {
              await dialog.getByTestId('CustomFieldDialog__addOption').click();
            }
            await dialog.getByTestId('CustomFieldDialog__option').nth(index).fill(label);
          }
        }
        await dialog.getByTestId('CustomFieldDialog__submit').click();
        await expect(dialog).toHaveCount(0, { timeout: 20_000 });
        await expect(page.getByTestId('CustomFieldsSettingsPage__field').filter({ hasText: name })).toBeVisible({ timeout: 20_000 });
      }

      const stored = (await listDefinitions(page)).filter((row) => row.name?.startsWith(prefix) && row.name.endsWith(stamp));
      expect(Object.fromEntries(stored.map((row) => [row.dataType, row.name]))).toEqual(names);
      expect(stored.every((row) => row.active && !row.mandatory && row['spec$_identifier'] === 'business-partner-category')).toBe(true);
    } finally {
      for (const row of (await listDefinitions(page)).filter((r) => r.name?.startsWith(prefix))) await removeCustomField(page, row);
    }
  });

  test('a contact keeps a value of each type after a reload', async ({ page }) => {
    await loginWithFlag(page);
    const targets = await customFieldTargets(page);
    const contacts = targets.find((row) => row.spec === 'contacts');
    const set = await ensureCustomFieldSet(page, 'contacts', 'contacts');
    const record = await ensureEditableRecord(page, contacts, targets);
    test.skip(Boolean(record.skipReason), record.skipReason);

    const text = `e2e-contact-${Date.now()}`;
    await openRecord(page, 'contacts', record.id);
    const panel = await openCustomFieldsTab(page);
    await fillAllTypes(page, panel, set, { text, number: 42, listLabel: 'Beta' });
    const response = await saveCustomFieldsTab(page, panel);
    expect(response.status()).toBe(200);
    await expect(panel.getByTestId('custom-fields-save')).toHaveCount(0);

    await page.reload();
    const reloaded = await openCustomFieldsTab(page);
    await expect(reloaded.getByTestId(`field-${set.T.id}`)).toHaveValue(text);
    await expect(customFieldControl(reloaded, set.L)).toContainText('Beta');
    expectStoredValues((await readRecordCustomFields(page, contacts, record.id)).values, set, { text, number: 42, listKey: 'BETA' });
  });

  test('a draft sales order keeps its values and locks them once completed', async ({ page }) => {
    await loginWithFlag(page);
    const target = (await customFieldTargets(page)).find((row) => row.spec === 'sales-order');
    const set = await ensureCustomFieldSet(page, 'sales-order', 'so');
    const draft = await createDraftSalesOrderWithLine(page);
    test.skip(Boolean(draft.skipReason), draft.skipReason);

    const text = `e2e-order-${Date.now()}`;
    await openRecord(page, 'sales-order', draft.id);
    const panel = await openCustomFieldsTab(page);
    await expect(panel.getByTestId('custom-fields-locked-hint')).toHaveCount(0);
    await fillAllTypes(page, panel, set, { text, number: 7, listLabel: 'Gamma' });
    expect((await saveCustomFieldsTab(page, panel)).status()).toBe(200);
    await expect(panel.getByTestId('custom-fields-save')).toHaveCount(0);
    expectStoredValues((await readRecordCustomFields(page, target, draft.id)).values, set, { text, number: 7, listKey: 'GAMMA' });

    await withSalesOrderCompletionLock(async () => {
      await confirmSalesOrder(page);
      await expect(page.getByTestId('document-status-pill').first()).toHaveAttribute('data-status', 'CO', { timeout: 60_000 });
    });

    await openRecord(page, 'sales-order', draft.id);
    const locked = await openCustomFieldsTab(page);
    await expect(locked.getByTestId('custom-fields-locked-hint')).toBeVisible();
    await expect(locked.getByTestId(`field-${set.T.id}`)).toHaveValue(text);
    await expect(locked.getByTestId(`field-${set.T.id}`)).not.toBeEditable();
    await expect(locked.getByTestId('custom-fields-save')).toHaveCount(0);
    // The server holds the same line: a direct write to the completed order is refused and changes nothing.
    const refused = await writeRecordCustomFields(page, target, draft.id, { [set.T.id]: 'after-completion' });
    expect(refused.status).toBe(422);
    expect((await readRecordCustomFields(page, target, draft.id)).values[set.T.id]).toBe(text);
  });

  test('a bank and a cash financial account show the tab and keep a value after a reload', async ({ page }) => {
    await loginWithFlag(page);
    const target = (await customFieldTargets(page)).find((row) => row.spec === 'financial-account');
    const definition = await ensureCustomField(page, { spec: 'financial-account', code: 'e2e_fa_t', name: 'E2E Account note', dataType: 'T' });
    try {
      // The shared cash fixture (type C) guarantees a cash account; a bank one is used when the tenant has it.
      const cash = await ensureCashAccountFixture(page);
      const rows = await firstRows(page, target.url, 50);
      const bank = rows.find((row) => row.type === 'B');
      const accounts = [{ kind: 'cash', id: cash.id }, ...(bank ? [{ kind: 'bank', id: bank.id }] : [])];
      if (!bank) test.info().annotations.push({ type: 'coverage', description: 'no bank account in the tenant: cash only' });
      for (const account of accounts) {
        const value = `e2e-${account.kind}-${Date.now()}`;
        await openRecord(page, 'financial-account', account.id);
        const panel = await openCustomFieldsTab(page);
        await fillCustomField(page, panel, definition, value);
        expect((await saveCustomFieldsTab(page, panel)).status(), account.kind).toBe(200);
        await page.reload();
        await expect((await openCustomFieldsTab(page)).getByTestId(`field-${definition.id}`), account.kind).toHaveValue(value);
        expect((await readRecordCustomFields(page, target, account.id)).values[definition.id]).toBe(value);
      }
    } finally {
      await removeCustomField(page, definition);
    }
  });

  // Beyond sales-order: a window locked by PROCESSED (payment-in) and a purchase document locked by its status.
  for (const spec of ['payment-in', 'purchase-order']) {
    test(`a processed ${spec} shows its custom fields read-only and refuses a write`, async ({ page }) => {
      await loginWithFlag(page);
      const target = (await customFieldTargets(page)).find((row) => row.spec === spec);
      const processed = (await firstRows(page, target.url, 50)).find((row) => row.processed === true);
      test.skip(!processed, `no processed ${spec} in this tenant`);
      const code = `e2e_lock_${spec.replaceAll('-', '_')}`;
      const definition = await ensureCustomField(page, { spec, code, name: 'E2E Lock', dataType: 'T' });
      try {
        expect((await readRecordCustomFields(page, target, processed.id)).editable).toBe(false);
        const refused = await writeRecordCustomFields(page, target, processed.id, { [definition.id]: 'after-processing' });
        expect(refused.status, JSON.stringify(refused.body).slice(0, 200)).toBe(422);
        expect((await readRecordCustomFields(page, target, processed.id)).values[definition.id] ?? null).toBeNull();

        await openRecord(page, spec, processed.id);
        const panel = await openCustomFieldsTab(page);
        await expect(panel.getByTestId('custom-fields-locked-hint')).toBeVisible();
        await expect(panel.getByTestId(`field-${definition.id}`)).not.toBeEditable();
        await expect(panel.getByTestId('custom-fields-save')).toHaveCount(0);
      } finally {
        await removeCustomField(page, definition);
      }
    });
  }

  test('the grid filters by a date and a list column and sorts by the date', async ({ page }) => {
    await loginWithFlag(page);
    const contacts = (await customFieldTargets(page)).find((row) => row.spec === 'contacts');
    const set = await ensureCustomFieldSet(page, 'contacts', 'contacts');
    const rows = (await firstRows(page, contacts.url, 3)).slice(0, 3);
    test.skip(rows.length < 3, 'needs three contacts');
    const marker = `e2e-dl-${Date.now().toString(36)}`;
    const seeded = rows.map((row, index) => ({
      id: row.id, date: ['2026-01-10', '2026-02-10', '2026-03-10'][index], list: ['ALPHA', 'BETA', 'BETA'][index],
    }));
    for (const row of seeded) {
      const res = await writeRecordCustomFields(page, contacts, row.id, {
        [set.T.id]: `${marker}-${row.id}`, [set.D.id]: row.date, [set.L.id]: row.list,
      });
      expect(res.status, JSON.stringify(res.body).slice(0, 200)).toBe(200);
    }
    // The marker keeps other contacts' values out; date and list then narrow the three seeded rows.
    const mine = { definitionId: set.T.id, operator: 'iContains', value: marker };
    const [a, b, c] = seeded.map((row) => row.id);
    const read = (filters, sort = {}) => readCustomFieldGrid(page, contacts, { filters: [mine, ...filters], ...sort });

    expect((await read([{ definitionId: set.D.id, operator: 'greaterThan', value: '2026-01-31' }])).sort()).toEqual([b, c].sort());
    expect(await read([{ definitionId: set.L.id, operator: 'equals', value: 'ALPHA' }])).toEqual([a]);
    expect((await read([
      { definitionId: set.D.id, operator: 'lessThan', value: '2026-03-01' },
      { definitionId: set.L.id, operator: 'equals', value: 'BETA' },
    ]))).toEqual([b]);
    expect(await read([], { sortDef: set.D.id, sortDir: 'asc' })).toEqual([a, b, c]);
    expect(await read([], { sortDef: set.D.id, sortDir: 'desc' })).toEqual([c, b, a]);
  });

  test('the list shows custom columns that filter with AND and OR and sort both ways', async ({ page }) => {
    test.skip(process.env.E2E_GRID_COLUMN_VIEWS_FLAG === 'off', 'grid-column-views is off for this build');
    await loginWithFlag(page);
    const targets = await customFieldTargets(page);
    const contacts = targets.find((row) => row.spec === 'contacts');
    const set = await ensureCustomFieldSet(page, 'contacts', 'contacts');
    const rows = (await firstRows(page, contacts.url, 3)).slice(0, 3);
    test.skip(rows.length < 3, 'needs three contacts');
    const run = Date.now().toString(36);
    const seeded = rows.map((row, index) => ({ id: row.id, number: (index + 1) * 10, text: `e2e-grid-${run}-${'abc'[index]}` }));
    for (const row of seeded) {
      const res = await writeRecordCustomFields(page, contacts, row.id, { [set.T.id]: row.text, [set.N.id]: row.number });
      expect(res.status, JSON.stringify(res.body).slice(0, 200)).toBe(200);
    }

    // The custom columns join the chooser once the list's `attrGrid=true` answer is in.
    const gridLoaded = page.waitForResponse((res) => res.url().includes('/contacts/businessPartner') && res.url().includes('attrGrid=true'), { timeout: 45_000 }).catch(() => null);
    await page.goto('/contacts');
    await gridLoaded;
    const trigger = page.getByTestId('grid-view-columns-trigger');
    const hasViews = await trigger.waitFor({ timeout: 30_000 }).then(() => true, () => false);
    test.skip(!hasViews, 'the list has no column chooser (grid-column-views is off in this SPA build)');
    await expect(trigger).toBeEnabled({ timeout: 15_000 });
    for (const def of [set.T, set.N]) {
      if (await page.getByTestId(`column-header-cf:${def.id}`).count() > 0) continue; // a saved view already shows it
      await trigger.click(); // picking a column closes the menu, so it is opened once per column
      const toggle = page.getByTestId(`grid-view-column-cf:${def.id}`);
      await expect(toggle).toBeVisible({ timeout: 10_000 });
      await toggle.click();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId(`column-header-cf:${def.id}`)).toBeVisible({ timeout: 15_000 });
    }
    await expect(page.getByTestId(`column-header-cf:${set.N.id}`)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId(`cell-${seeded[0].id}-cf:${set.T.id}`)).toHaveText(seeded[0].text);

    // Filter: number > 15 AND text contains the run's marker → the 20 and 30 rows, not the 10 one.
    await page.getByTestId('filter-advanced').click();
    const pickRow = async (index, fieldName, operator, value) => {
      const row = page.getByTestId(`advanced-filter-row-${index}`);
      await row.getByTestId('advanced-filter-field').click();
      await page.getByRole('option', { name: fieldName, exact: true }).click(); // `exact` is ignored for a pattern
      await row.getByTestId('advanced-filter-operator').click();
      await page.getByRole('option', { name: operator }).first().click();
      await row.locator('input').last().fill(value);
    };
    await pickRow(0, set.N.name, /^(Mayor que|Greater than)$/, '15');
    await page.getByRole('button', { name: /^(Añadir condición|Add condition)$/ }).click();
    await pickRow(1, set.T.name, /^(Contiene|Contains)$/, `e2e-grid-${run}`);
    const filtered = page.waitForRequest((req) => req.url().includes('/sws/neo/contacts/businessPartner') && req.url().includes('attrFilters='));
    await page.getByTestId('advanced-filter-apply').click();
    const filters = JSON.parse(new URL((await filtered).url()).searchParams.get('attrFilters'));
    expect(filters).toEqual(expect.arrayContaining([
      expect.objectContaining({ definitionId: set.N.id, operator: 'greaterThan' }),
      expect.objectContaining({ definitionId: set.T.id, operator: 'iContains' }),
    ]));
    await expect(page.getByTestId(`row-${seeded[1].id}`)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId(`row-${seeded[2].id}`)).toBeVisible();
    await expect(page.getByTestId(`row-${seeded[0].id}`)).toHaveCount(0);
    const orderOf = () => page.locator('tbody tr[data-testid^="row-"]').evaluateAll((els) => els.map((el) => el.dataset.testid.slice(4)));
    await expect.poll(async () => (await orderOf()).sort()).toEqual([seeded[1].id, seeded[2].id].sort());

    // Sort the two filtered rows by each custom column, both directions.
    for (const def of [set.N, set.T]) {
      const header = page.getByTestId(`column-header-cf:${def.id}`).locator('button').first();
      for (const [dir, expected] of [['asc', [seeded[1].id, seeded[2].id]], ['desc', [seeded[2].id, seeded[1].id]]]) {
        const sorted = page.waitForRequest((req) => req.url().includes(`attrSortDef=${def.id}`) && req.url().includes(`attrSortDir=${dir}`));
        await header.click();
        await sorted;
        await expect.poll(orderOf, { timeout: 15_000 }).toEqual(expected);
      }
    }

    await test.step('OR of a native and a custom condition filters the rows and survives as a preset', async () => {
      // seeded[0] matches by name only, seeded[2] by the custom text only, seeded[1] by neither.
      expect(rows[1].name, 'the native condition must tell the first two contacts apart').not.toBe(rows[0].name);
      const preset = `E2E OR ${run}`;
      const expectOrResult = async (request) => {
        const params = new URL((await request).url()).searchParams;
        expect(params.has('attrFilters')).toBe(false);
        expect(params.get('criteria')).toContain(`"definitionId":"${set.T.id}"`);
        await expect(page.getByTestId(`row-${seeded[0].id}`)).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId(`row-${seeded[2].id}`)).toBeVisible();
        await expect(page.getByTestId(`row-${seeded[1].id}`)).toHaveCount(0);
      };
      const orRequest = () => page.waitForRequest((req) => req.url().includes('/sws/neo/contacts/businessPartner')
        && (new URL(req.url()).searchParams.get('criteria') ?? '').includes('attrFilter'));

      try {
        await page.getByTestId('filter-advanced').click();
        await page.getByTestId('advanced-filter-clear').click();
        await pickRow(0, /^(Razón Social|Legal Name)$/, /^(Es|Is)$/, rows[0].name);
        await page.getByRole('button', { name: /^(Añadir condición|Add condition)$/ }).click();
        await page.getByTestId('advanced-filter-row-1').getByTestId('SelectTrigger__4eedf1').click();
        await page.getByRole('option', { name: /^(O|Or)$/ }).click();
        await pickRow(1, set.T.name, /^(Contiene|Contains)$/, `e2e-grid-${run}-c`);
        const applied = orRequest();
        await page.getByTestId('advanced-filter-apply').click();
        await expectOrResult(applied);

        await page.getByTestId('filter-advanced').click();
        await page.getByTestId('advanced-filter-presets-menu').click();
        await page.getByTestId('advanced-filter-save-preset').click();
        await page.getByTestId('preset-name-input').fill(preset);
        const saved = page.waitForResponse((res) => res.url().includes('/sws/neo/filters/contacts/') && res.request().method() === 'PUT');
        await page.getByTestId('preset-save-confirm').click();
        expect((await saved).ok()).toBe(true);

        await page.getByTestId('advanced-filter-clear').click();
        await expect(page.getByTestId(`row-${seeded[1].id}`)).toBeVisible({ timeout: 20_000 });
        const reapplied = orRequest();
        await page.getByTestId('advanced-filter-presets-menu').click();
        await page.getByRole('menuitem', { name: preset }).click();
        await expectOrResult(reapplied);
      } finally {
        await deleteFilterPreset(page, 'contacts', preset);
      }
    });
  });
});

/**
 * One window each: the tab appears on an editable record and a text value saves and survives a reload. The three
 * windows without a tab (API_ONLY_TARGETS) save and re-read through the record's window API instead.
 */
const TARGET_SPECS = [
  'contacts', 'product', 'business-partner-category', 'product-category', 'price-list', 'warehouse',
  'sales-quotation', 'sales-order', 'goods-shipment', 'return-material-receipt', 'sales-invoice', 'return-from-customer',
  'purchase-order', 'goods-receipt', 'return-to-vendor-shipment', 'purchase-invoice', 'return-to-vendor',
  'goods-movements', 'internal-consumption', 'physical-inventory', 'payment-in', 'payment-out', 'financial-account',
  'payment-term', 'assets', 'service-project', 'asset-group', 'cost-center',
];

test.describe('Custom fields — every target window', { tag: CUSTOM_FIELDS_TAG }, () => {
  test.skip(!RUN, 'live backend only: set E2E_USE_MOCK=0 (or BASE_URL)');
  test.describe.configure({ timeout: 180_000 });

  test('the backend offers exactly these 28 windows', async ({ page }) => {
    await loginWithFlag(page);
    expect((await customFieldTargets(page)).map((row) => row.spec).sort()).toEqual([...TARGET_SPECS].sort());
  });

  // financial-account: its custom detail got the Custom fields tab in this branch (ETP-6592, DetailTabs.jsx); before
  // that fix its case fails on `openCustomFieldsTab`, which is the gap it guards.
  for (const spec of TARGET_SPECS) {
    test(`${spec}: a text value saves and reloads`, async ({ page }) => {
      await loginWithFlag(page);
      const targets = await customFieldTargets(page);
      const target = targets.find((row) => row.spec === spec);
      expect(target, `${spec} is a custom-field target`).toBeTruthy();
      const definition = await ensureCustomField(page, { spec, code: `e2e_smoke_${spec.replaceAll('-', '_')}`, name: 'E2E Smoke', dataType: 'T' });
      const record = await ensureEditableRecord(page, target, targets, 'smoke');
      try {
        test.skip(Boolean(record.skipReason), record.skipReason);
        const value = `e2e-smoke-${Date.now()}`;
        if (API_ONLY_TARGETS.includes(spec)) {
          test.info().annotations.push({ type: 'coverage', description: 'API only: the window has no Custom fields tab' });
          const res = await writeRecordCustomFields(page, target, record.id, { [definition.id]: value });
          expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
        } else {
          await openRecord(page, spec, record.id);
          const panel = await openCustomFieldsTab(page);
          await fillCustomField(page, panel, definition, value);
          expect((await saveCustomFieldsTab(page, panel)).status()).toBe(200);
          await page.reload();
          await expect((await openCustomFieldsTab(page)).getByTestId(`field-${definition.id}`)).toHaveValue(value);
        }
        expect((await readRecordCustomFields(page, target, record.id)).values[definition.id]).toBe(value);
      } finally {
        if (record.created) await deleteRecord(page, target, record.id);
        await removeCustomField(page, definition);
      }
    });
  }
});
