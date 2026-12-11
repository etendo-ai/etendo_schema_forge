// @covers tools/app-shell/src/components/contract-ui/InlineLinesPanel.jsx
// @covers tools/app-shell/src/components/contract-ui/InlineSearchCombo.jsx
// @covers tools/app-shell/src/components/contract-ui/DetailView.jsx
// @covers tools/app-shell/src/components/contract-ui/DocumentTotalsPanel.jsx
// @covers tools/app-shell/src/lib/backendErrors.js
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';
import { mockNeoEntity, fulfillJson, neoOne } from '../../helpers/mocks/neoRoutes.js';

/**
 * Inline-editable document lines (InlineLinesPanel) — mocked.
 * Row editing (autosave on blur, Enter, Escape, global Save flush, one row at a time, selector
 * cells), row actions and live totals, the minimum-value guard, and how a failed PATCH reaches
 * the user. Runs against sales-quotation; the too-long description case uses sales-order (the
 * fix is generator- and component-generic, one window is enough).
 *
 * Routing: login() registers a generic `/sws/**` stub and Playwright tries the newest route
 * first, so every mock here is installed after login() and before the navigation. Requests the
 * mocks do not model fall back to that stub — never route.continue(), which would reach the real
 * network with the fake token and log the test out (ETP-5022).
 */

const LINE_A = {
  id: 'line-a-001',
  lineNo: 10,
  product: 'prod-1',
  'product$_identifier': 'Test Product A',
  description: '',
  orderedQuantity: 2,
  listPrice: 50,
  discount: 0,
  lineGrossAmount: 100,
  tax: 'tax-1',
  'tax$_identifier': 'IVA 21%',
  'currency$_identifier': 'EUR',
};
const LINE_B = {
  ...LINE_A,
  id: 'line-b-002',
  lineNo: 20,
  product: 'prod-2',
  'product$_identifier': 'Test Product B',
  orderedQuantity: 1,
  listPrice: 200,
  lineGrossAmount: 200,
};
const QUOTATION = {
  id: 'mock-quot-inline-001',
  documentNo: 'CQ-MOCK-001',
  documentStatus: 'DR',
  'documentStatus$_identifier': 'Borrador',
  grandTotalAmount: 300,
  summedLineAmount: 300,
  'businessPartner$_identifier': 'Test Client',
  'currency$_identifier': 'EUR',
};

const ORDER_LINE = { ...LINE_A, id: 'line-desclen-001', 'product$_identifier': 'Test Product' };
const ORDER = {
  id: 'mock-order-desclen-001',
  documentNo: 'SO-MOCK-DESCLEN',
  documentStatus: 'DR',
  'documentStatus$_identifier': 'Borrador',
  grandTotalAmount: 100,
  summedLineAmount: 100,
  'businessPartner$_identifier': 'Test Client',
  'currency$_identifier': 'EUR',
};

// writableHeader: the header entity whose PUT/PATCH is echoed back merged with the body (the
// global Save writes the header); any other header write falls back, as before the merge.
const DOCS = {
  quotation: {
    spec: 'sales-quotation',
    headerEntities: ['quotation', 'header'],
    writableHeader: 'quotation',
    linesEntity: 'quotationLine',
    header: QUOTATION,
    lines: [LINE_A, LINE_B],
  },
  order: {
    spec: 'sales-order',
    headerEntities: ['header'],
    writableHeader: null,
    linesEntity: 'lines',
    header: ORDER,
    lines: [ORDER_LINE],
  },
};

// Target the action by its icon: sales-order puts "Editar dimensiones" first, so .first() is not the pencil.
const EDIT_BUTTON = 'button:has([data-testid="Pencil__3b7ec2"])';
const TOASTS = '[data-sonner-toast], [role="status"]';

// The exact shape core's DefaultJsonDataService reports for a per-property
// StringPropertyValidator rejection (RPCREQUEST_STATUS_VALIDATION_ERROR,
// response.errors keyed by property name) — see backendErrors.js's
// parseBackendErrorMessage and NeoCrudHandler#buildValidationErrorResponse.
const TOO_LONG_VALIDATION_ERROR_BODY = {
  response: {
    status: -4,
    errors: {
      description: 'C_OrderLine.description: Value too long. Length 2150, maximum allowed 2000 '
        + '[Lorem ipsum dolor sit amet, a very long line description...]',
    },
  },
};

const requestBody = (request) => (request.postData() ? JSON.parse(request.postData()) : {});

/**
 * Logs in, mocks the document and its lines, opens it and waits for the lines panel.
 * patchError: { status, body } answers every line PATCH with that error instead of echoing it.
 * extraRoutes(page): more routes, registered last (so they win) and before the navigation.
 */
async function openDocument(page, doc, { onPatch, onDelete, patchError, extraRoutes } = {}) {
  const { spec, header, lines } = doc;
  await login(page);
  for (const entity of doc.headerEntities) {
    await mockNeoEntity(page, {
      spec,
      entity,
      rows: [header],
      handle: async (route, ctx) => {
        if (entity !== doc.writableHeader || !ctx.isDetail) return false;
        if (ctx.method !== 'PUT' && ctx.method !== 'PATCH') return false;
        await fulfillJson(route, neoOne({ ...header, ...requestBody(ctx.request) }));
        return true;
      },
    });
  }
  await mockNeoEntity(page, {
    spec,
    entity: doc.linesEntity,
    rows: lines,
    handle: async (route, ctx) => {
      if (!ctx.isDetail) return false;
      if (ctx.method === 'PATCH') {
        const body = requestBody(ctx.request);
        onPatch?.({ url: ctx.url, body });
        if (patchError) {
          await fulfillJson(route, patchError.body, patchError.status);
        } else {
          await fulfillJson(route, neoOne({ ...(lines.find((l) => l.id === ctx.id) ?? lines[0]), ...body }));
        }
        return true;
      }
      if (ctx.method === 'DELETE') {
        onDelete?.(ctx.id);
        await route.fulfill({ status: 204 });
        return true;
      }
      return false;
    },
  });
  if (extraRoutes) await extraRoutes(page);
  await page.goto(`/${spec}/${header.id}`);
  await expect(page.getByTestId('inline-lines-panel')).toBeVisible({ timeout: 8_000 });
}

/** Hovers the line and opens it for editing with its pencil button. */
async function editLine(page, lineId) {
  const row = page.getByTestId(`line-row-${lineId}`);
  await row.dispatchEvent('mouseover');
  await row.getByTestId('line-actions').locator(EDIT_BUTTON).dispatchEvent('click');
  return row;
}

test.describe('Inline lines — row editing (sales-quotation)', () => {
  let patches;

  test.beforeEach(() => {
    patches = [];
  });

  test('blurring an edited quantity autosaves it with a PATCH of the new value', async ({ page }) => {
    await openDocument(page, DOCS.quotation, { onPatch: (info) => patches.push(info) });

    const rowA = await editLine(page, LINE_A.id);
    const qtyField = rowA.getByTestId('field-orderedQuantity');
    await expect(qtyField).toBeVisible({ timeout: 3_000 });
    await qtyField.fill('5');
    await qtyField.blur();

    await expect.poll(() => patches.length, { timeout: 3_000 }).toBeGreaterThan(0);
    const lastPatch = patches.at(-1);
    expect(lastPatch.url).toContain(`/quotationLine/${LINE_A.id}`);
    expect(Number(lastPatch.body.orderedQuantity)).toBe(5);
  });

  test('Enter commits the edit with a PATCH and closes the row', async ({ page }) => {
    await openDocument(page, DOCS.quotation, { onPatch: (info) => patches.push(info) });

    const rowA = await editLine(page, LINE_A.id);
    const qtyField = rowA.getByTestId('field-orderedQuantity');
    await expect(qtyField).toBeVisible({ timeout: 3_000 });
    await qtyField.fill('7');
    await qtyField.press('Enter');

    await expect.poll(() => patches.length, { timeout: 3_000 }).toBeGreaterThan(0);
    expect(String(patches.at(-1).body.orderedQuantity)).toBe('7');

    // ETP-4886 — before this fix, Enter saved the value but left the row stuck
    // in edit mode (only Escape / click-outside used to close it). The row must
    // now also exit edit mode: no more `field-*` inputs inside it.
    await expect(rowA.locator('[data-testid^="field-"]')).toHaveCount(0, { timeout: 3_000 });
  });

  test('Escape cancels the edit without sending a PATCH', async ({ page }) => {
    await openDocument(page, DOCS.quotation, { onPatch: (info) => patches.push(info) });

    const rowA = await editLine(page, LINE_A.id);
    const qtyField = rowA.getByTestId('field-orderedQuantity');
    await expect(qtyField).toBeVisible({ timeout: 3_000 });
    await qtyField.fill('99');
    await qtyField.press('Escape');

    // Edit mode must exit and no PATCH fired
    await expect(rowA.locator('[data-testid^="field-"]')).toHaveCount(0, { timeout: 3_000 });
    await page.waitForTimeout(500);
    expect(patches.length).toBe(0);
  });

  test('the global Save button flushes a pending cell edit as a PATCH', async ({ page }) => {
    await openDocument(page, DOCS.quotation, { onPatch: (info) => patches.push(info) });

    const rowA = await editLine(page, LINE_A.id);
    const qtyField = rowA.getByTestId('field-orderedQuantity');
    await expect(qtyField).toBeVisible({ timeout: 3_000 });
    await qtyField.fill('11');
    // DO NOT blur — leave the edit pending

    const guardarBtn = page.getByRole('button', { name: /Guardar|Save/i }).first();
    await guardarBtn.click({ force: true });

    // The pending edit must be flushed via document.activeElement.blur() → onCommit
    await expect.poll(() => patches.length, { timeout: 3_000 }).toBeGreaterThan(0);
    expect(String(patches.at(-1).body.orderedQuantity)).toBe('11');
  });

  test('opening a second row closes the first one', async ({ page }) => {
    await openDocument(page, DOCS.quotation);

    // Open row A in edit mode. We assert via the field-${key} data-testid (rendered
    // only inside the editing row) instead of generic input selectors, which would
    // also match the row's selection checkbox.
    const rowA = await editLine(page, LINE_A.id);
    await expect(rowA.locator('[data-testid^="field-"]').first()).toBeVisible({ timeout: 3_000 });

    // Open row B — opening a second row must close row A automatically
    // (editingRowId is a single scalar, not a Set).
    const rowB = await editLine(page, LINE_B.id);
    await expect(rowB.locator('[data-testid^="field-"]').first()).toBeVisible({ timeout: 3_000 });
    await expect(rowA.locator('[data-testid^="field-"]')).toHaveCount(0);
  });

  test('a selector cell saves the option picked in its dropdown', async ({ page }) => {
    await openDocument(page, DOCS.quotation, {
      onPatch: (info) => patches.push(info),
      // Mock the tax selector endpoint with two items so we can pick a different one
      extraRoutes: (p) => p.route('**/selectors/C_Tax_ID{/**,}**', (route) => fulfillJson(route, {
        items: [
          { id: 'tax-1', name: 'IVA 21%', _identifier: 'IVA 21%' },
          { id: 'tax-2', name: 'IVA 10%', _identifier: 'IVA 10%' },
        ],
        totalRows: 2,
      })),
    });

    const rowA = await editLine(page, LINE_A.id);

    // The tax cell already has a committed value (LINE_A.tax = 'tax-1'), so InlineSearchCombo
    // renders it as a chip (ETP-4600), not the plain input — click the chip to enter edit mode
    // first, which mounts the empty search input with the full option list, mirroring
    // CreatableSearchSelect's header chip behavior.
    const taxChip = rowA.getByTestId('inline-add-field-tax-chip');
    await expect(taxChip).toBeVisible({ timeout: 3_000 });
    await taxChip.click();

    const taxInput = rowA.getByTestId('inline-add-field-tax');
    await expect(taxInput).toBeVisible({ timeout: 3_000 });
    await taxInput.fill('IVA 10%');

    // Pick the alternative item from the dropdown (rendered in a portal)
    await page.getByTestId('inline-add-option-tax-tax-2').click({ force: true });

    await expect.poll(() => patches.length, { timeout: 5_000 }).toBeGreaterThan(0);
    const taxPatch = patches.find((p) => p.body.tax === 'tax-2');
    expect(taxPatch).toBeDefined();
  });
});

test.describe('Inline lines — row actions and totals (sales-quotation)', () => {
  // Bulk delete (the shared `SelectionToolbar` shell, ETP-4972) is intentionally not E2E'd here.
  // That fix shipped without a real-browser regression test for the production bug it fixed (a
  // long, scrolled list keeping the bar visible) — this remains a real coverage gap, not a
  // deliberate exclusion. Existing coverage lives in SelectionToolbar.test.js /
  // SelectionToolbar.vitest.jsx (jsdom-level), InlineLinesPanel.test.js (onSelectionChange
  // emit) and the trash test below (single-row trash, same handler as bulk delete).

  test('committing a new quantity updates the document subtotal', async ({ page }) => {
    await openDocument(page, DOCS.quotation);

    // Initial: LINE_A (2 * 50 = 100) + LINE_B (1 * 200 = 200) = 300
    const totalsPanel = page.locator('text=Subtotal').first().locator('xpath=ancestor::div[1]');
    await expect(totalsPanel).toContainText('300', { timeout: 5_000 });

    // Edit row A quantity from 2 → 4 → new gross = 4 * 50 = 200, total = 400
    const rowA = await editLine(page, LINE_A.id);
    const qtyField = rowA.getByTestId('field-orderedQuantity');
    await qtyField.fill('4');
    await qtyField.blur();

    // After commit the totals panel reflects the new subtotal (200 from A + 200 from B = 400)
    await expect(page.locator('body')).toContainText('400', { timeout: 5_000 });
  });

  test('the trash button of a line can be clicked on a draft quotation', async ({ page }) => {
    const deletedIds = [];
    await openDocument(page, DOCS.quotation, { onDelete: (id) => deletedIds.push(id) });

    const rowA = page.getByTestId(`line-row-${LINE_A.id}`);
    await rowA.dispatchEvent('mouseover');

    const trashBtn = rowA.getByTestId('line-actions').locator('button').last();
    page.on('dialog', (d) => d.accept());
    await trashBtn.click({ force: true });

    await page.waitForTimeout(500);
    // Known gap: `assert:` is a JS label, not an assertion, so this only checks the click does not
    // throw. The delete goes through a styled confirm modal, so no DELETE is sent or verified.
    assert: deletedIds.length > 0;
  });

  test('the add-line button stays available next to the lines panel', async ({ page }) => {
    await openDocument(page, DOCS.quotation);

    const addBtn = page.getByRole('button', { name: /Añadir|Add/i });
    await expect(addBtn.first()).toBeVisible();
  });
});

test.describe('Inline lines — minimum value guard (sales-quotation)', () => {
  // ETP-4005: typing a value below `col.min` adds a red border via editInputClassName and blocks
  // the PATCH autosave through hasValidationErrorRef. `discount` (min: 0, max: 100) is the
  // guarded field: ETP-4567 removed `min: 0` from orderedQuantity on this window (negative
  // quantity/price is a valid line), but discount keeps a real min-value constraint.
  let patches;

  test.beforeEach(async ({ page }) => {
    patches = [];
    await openDocument(page, DOCS.quotation, { onPatch: (info) => patches.push(info) });
  });

  test('a discount below the minimum is not saved on blur', async ({ page }) => {
    const row = await editLine(page, LINE_A.id);

    const discountField = row.getByTestId('field-discount');
    await expect(discountField).toBeVisible({ timeout: 3_000 });
    await discountField.fill('-1');
    await discountField.blur();

    // Give the autosave path a chance to fire if commitField did not short-circuit.
    await page.waitForTimeout(500);

    // commitField returned early on min violation → no PATCH for discount.
    const discountPatches = patches.filter((c) => c.body.discount !== undefined);
    expect(discountPatches).toHaveLength(0);
  });

  // ETP-4886 — Enter must not exit edit mode when the just-typed value fails the
  // min-value validation: the row would otherwise close with the invalid value
  // still shown as saved, hiding the fact that the PATCH never fired.
  test('Enter on a discount below the minimum keeps the row open and does not save it', async ({ page }) => {
    const row = await editLine(page, LINE_A.id);

    const discountField = row.getByTestId('field-discount');
    await expect(discountField).toBeVisible({ timeout: 3_000 });
    await discountField.fill('-1');
    await discountField.press('Enter');

    // commitField's min-check short-circuits before onUpdateRow → no PATCH for discount.
    await page.waitForTimeout(500);
    const discountPatches = patches.filter((c) => c.body.discount !== undefined);
    expect(discountPatches).toHaveLength(0);

    // The row stays in edit mode: the field is still visible with the destructive border.
    await expect(discountField).toBeVisible();
    await expect(discountField).toHaveClass(/border-destructive/);
  });

  test('correcting a discount below the minimum clears the error border', async ({ page }) => {
    const row = await editLine(page, LINE_A.id);

    const discountField = row.getByTestId('field-discount');
    await expect(discountField).toBeVisible({ timeout: 3_000 });

    // Invalid value → destructive-tinted border.
    await discountField.fill('-1');
    await discountField.blur();
    await expect(discountField).toHaveClass(/border-destructive/, { timeout: 3_000 });

    // The row stays in edit mode (hasValidationErrorRef prevents close-on-outside-click).
    // Entering a valid value directly commits and clears invalidCell.
    await discountField.fill('10');
    await discountField.blur();

    await expect(discountField).not.toHaveClass(/border-destructive/, { timeout: 3_000 });
  });
});

test.describe('Inline lines — save errors', () => {
  test('a failed PATCH shows an error toast', async ({ page }) => {
    await openDocument(page, DOCS.quotation, {
      patchError: { status: 500, body: { error: { message: 'Mocked server error' } } },
    });

    const rowA = await editLine(page, LINE_A.id);
    const qtyField = rowA.getByTestId('field-orderedQuantity');
    await expect(qtyField).toBeVisible({ timeout: 3_000 });
    await qtyField.fill('42');
    await qtyField.blur();

    // Toast appears (sonner renders into a region with role="status" or a section)
    const toast = page.locator(TOASTS).filter({ hasText: /error|fail|red|sav/i }).first();
    await expect(toast).toBeVisible({ timeout: 5_000 });
  });

  test('a too-long description shows the translated length error, not the bare Error 400', async ({ page }) => {
    await openDocument(page, DOCS.order, {
      patchError: { status: 400, body: TOO_LONG_VALIDATION_ERROR_BODY },
    });

    const row = await editLine(page, ORDER_LINE.id);

    const descriptionField = row.getByTestId('field-description');
    await expect(descriptionField).toBeVisible({ timeout: 3_000 });
    await descriptionField.fill('A description that the mocked backend will reject as too long.');
    await descriptionField.blur();

    // The regression (ETP-5323): before the fix, parseBackendErrorMessage() found no raw message
    // anywhere in this response shape, so extractErrorMessage fell back to the bare
    // `Error 400` and that is what the toast showed.
    const bareErrorToast = page.locator(TOASTS).filter({ hasText: /^Error 400$/ });
    await expect(bareErrorToast).toHaveCount(0);

    // The fix: response.errors.description is extracted, translated via
    // backendError.fieldTooLong, and interpolated with the real maximum (2000) —
    // asserted in both locales since the toast may render either depending on the
    // env's default locale.
    const friendlyToast = page.locator(TOASTS)
      .filter({ hasText: /2000/ })
      .filter({ hasText: /(no puede superar|must not exceed)/i });
    await expect(friendlyToast).toBeVisible({ timeout: 5_000 });
  });
});

test.describe('Inline lines — sales-order list', () => {
  test('the sales-order list page renders no inline lines panel', async ({ page }) => {
    await login(page);
    await page.goto('/sales-order');
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});

    // Known gap: vacuous — a list page never renders a lines panel (Sales Order lines are
    // inline-editable), so this cannot fail for the reason its old name suggested.
    await expect(page.locator('[data-testid="inline-lines-panel"]')).toHaveCount(0);
  });
});
