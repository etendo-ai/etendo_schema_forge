import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';

// @covers artifacts/chart-of-accounts/custom/AccountCodeField.jsx
// @covers artifacts/chart-of-accounts/custom/AccountTreeView.jsx
// @covers artifacts/chart-of-accounts/custom/ChartOfAccountsToolbarSlot.jsx
// @covers artifacts/chart-of-accounts/custom/NewSubAccountCreateModal.jsx
// @covers tools/app-shell/src/components/contract-ui/ListView.jsx
// @covers tools/app-shell/src/components/contract-ui/selectorSelection.js
// @covers tools/app-shell/src/components/contract-ui/SearchPopup.jsx

/**
 * Chart of Accounts — the tree inside ListView's single toolbar row.
 *
 * The tree has no toolbar of its own: its controls (expand/collapse all, search,
 * account type) are `AccountTreeView.ToolbarQuickFilter`, rendered by ListView next to
 * Share / Sort / Refresh / Print and the New button ("Nueva subcuenta",
 * `newRecordComponent`). Filters live in the URL so the Share link reproduces the view.
 *
 * Mock mode only — the tree self-fetches `/elementValue?_startRow=0&_endRow=9999`.
 */

const anc = (value, name, elementLevel) => ({ value, name, elementLevel });
const ACTIVO = anc('A', 'ACTIVO', 'E');
const PASIVO = anc('P', 'PASIVO', 'E');
const GASTOS = anc('6', 'COMPRAS Y GASTOS', 'E');

const leaf = (id, searchKey, name, accountType, ancestors) => ({
  id, searchKey, name, accountType, ancestors,
  summaryLevel: 'N', elementLevel: 'S', active: true, updated: '2026-01-01T00:00:00Z',
});

const ROWS = [
  // `insertionChildren` is what the backend injects on a subaccount: the breakdown a new
  // sibling goes under. "Nueva subcuenta" defaults its parent from it (ETP-5733).
  {
    ...leaf('acc-20000001', '20000001', 'Investigación aplicada', 'A', [ACTIVO, anc('200', 'Investigación', 'C')]),
    insertionChildren: [{ id: 'bd-2000', value: '2000', name: 'Investigación básica', elementLevel: 'D' }],
  },
  leaf('acc-21000001', '21000001', 'Terrenos', 'A', [ACTIVO, anc('210', 'Terrenos', 'C')]),
  leaf('acc-40000001', '40000001', 'Proveedor Uno', 'L', [PASIVO, anc('400', 'Proveedores', 'C')]),
  leaf('acc-60000001', '60000001', 'Compras de mercaderías', 'E', [GASTOS, anc('600', 'Compras', 'C')]),
];

async function installMocks(page, rows = ROWS) {
  const handler = async (route) => {
    const req = route.request();
    if (req.method() !== 'GET' || /\/elementValue\/[^/?]+/.test(new URL(req.url()).pathname)) {
      return route.fallback();
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ response: { data: rows, totalRows: rows.length } }),
    });
  };
  await page.route('**/sws/neo/chart-of-accounts/elementValue/**', handler);
  await page.route('**/sws/neo/chart-of-accounts/elementValue**', handler);
}

const row = (page, id) => page.getByTestId(`account-tree-row-${id}`);

test.describe('Chart of Accounts — tree toolbar', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
    await installMocks(page);
    await page.goto('/chart-of-accounts');
    // Cold-load budget: the tree self-fetch runs only after the generic list fetch, so under parallel CI load it can exceed 5 s.
    await expect(page.getByTestId('account-tree-table')).toBeVisible({ timeout: 15_000 });
    // The wrapper keeps its own id inside ListView (ListView passes every table a generic one).
    await expect(page.getByTestId('account-tree')).toBeVisible();
  });

  test('shows every control in the list toolbar row and no record-count badge', async ({ page }) => {
    const mainRow = page.getByTestId('list-toolbar-main-row');
    for (const id of ['coa-toggle-expand-all', 'coa-search-input', 'coa-filter-account-type', 'list-share-link', 'action-new']) {
      await expect(mainRow.getByTestId(id)).toBeVisible();
    }
    // The window hides the count badge (`hideRecordCount`): neither leaves nor roots
    // are a meaningful count here.
    await expect(page.getByTestId('topbar-record-count')).toHaveCount(0);
  });

  test('the expand button opens every folder, then collapses them', async ({ page }) => {
    const toggle = page.getByTestId('coa-toggle-expand-all');
    await expect(row(page, 'acc-40000001')).toHaveCount(0);

    await toggle.click();
    await expect(row(page, 'acc-40000001')).toBeVisible();
    await expect(page.getByTestId('ArrowUp__coa')).toBeVisible();

    await toggle.click();
    await expect(row(page, 'acc-40000001')).toHaveCount(0);
    await expect(page.getByTestId('ArrowDown__coa')).toBeVisible();
  });

  test('search and account type filter the tree and are kept in the URL', async ({ page }) => {
    await page.getByTestId('coa-search-input').fill('2100');
    await expect(row(page, 'acc-21000001')).toBeVisible();
    await expect(row(page, 'acc-20000001')).toHaveCount(0);
    await expect(row(page, 'group-P')).toHaveCount(0);
    await expect(page).toHaveURL(/[?&]q=2100/);

    // Clear the search and pick a type right away, while the cleared search may still be
    // pending: both must end up in the URL (a stale pending write used to drop the type).
    await page.getByTestId('coa-search-input').fill('');
    await page.getByTestId('coa-filter-account-type').click();
    // The option rows carry no ids of their own. The list renders "all" first, then the
    // six types sorted by translated label; the mock session is es_ES (see
    // docs/e2e-testing-guide.md), where the first type is "Activo" (A).
    const popover = page.getByTestId('PopoverContent__cd3aa9');
    await popover.getByRole('button').nth(1).click();
    await expect(page).toHaveURL(/[?&]accountType=A/);
    await expect(page).not.toHaveURL(/[?&]q=/);
    await expect(row(page, 'group-A')).toBeVisible();
    await expect(row(page, 'group-P')).toHaveCount(0);
    await expect(row(page, 'group-6')).toHaveCount(0);
  });

  test('a search typed just before picking a type keeps both filters', async ({ page }) => {
    await page.getByTestId('coa-search-input').fill('2100');
    await page.getByTestId('coa-filter-account-type').click();
    await page.getByTestId('PopoverContent__cd3aa9').getByRole('button').nth(1).click(); // es_ES: Activo
    await expect(page).toHaveURL(/[?&]q=2100/);
    await expect(page).toHaveURL(/[?&]accountType=A/);
    await expect(row(page, 'acc-21000001')).toBeVisible();
  });

  test('a shared link with filters reproduces the view', async ({ page }) => {
    await page.goto('/chart-of-accounts?accountType=L');
    // Same cold-load cascade as beforeEach: the tree self-fetch waits on the generic list fetch.
    await expect(row(page, 'acc-40000001')).toBeVisible({ timeout: 15_000 });
    await expect(row(page, 'group-A')).toHaveCount(0);
  });

  test('"Nueva subcuenta" opens the create modal from the toolbar', async ({ page }) => {
    await page.getByTestId('action-new').click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  // ETP-5733 — a click selects a leaf without leaving the list, so it can seed the modal.
  test('a clicked leaf stays selected and seeds "Nueva subcuenta" with its breakdown', async ({ page }) => {
    await page.getByTestId('coa-toggle-expand-all').click();
    await row(page, 'acc-20000001').click();
    await expect(row(page, 'acc-20000001')).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/\/chart-of-accounts(\?|$)/);

    await page.getByTestId('action-new').click();
    await expect(page.getByTestId('new-account-modal-parent')).toContainText('2000');
  });

  test('a leaf opens from its name, not from a plain click', async ({ page }) => {
    await page.getByTestId('coa-toggle-expand-all').click();
    await page.getByTestId('account-tree-open-acc-20000001').click();
    await expect(page).toHaveURL(/acc-20000001/);
  });
});

// ETP-6640 — a far committed parent must reopen centred even when the whole locate walk resolves
// (static, in-memory loader) while the dialog's open animation (scale 0.97 -> 1) still runs.
const PARENT_COUNT = 650;
const longName = (i) => `Cuenta agrupadora ${i} con una descripcion larga que ocupa dos lineas en el selector de cuenta padre del plan contable`;
const MANY_PARENTS = Array.from({ length: PARENT_COUNT }, (_, i) => ({
  ...leaf(`acc-many-${i}`, `${1000 + i}0001`, `Hoja ${i}`, 'E', [GASTOS]),
  parentCode4: String(1000 + i),
  parentCode4Name: i % 3 === 0 ? longName(i) : `Grupo ${i}`,
}));

test.describe('Chart of Accounts — parent picker reopens centred (large catalogue)', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
    await installMocks(page, MANY_PARENTS);
    await page.goto('/chart-of-accounts');
    await expect(page.getByTestId('account-tree-table')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('action-new').click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  for (const index of [200, 600]) {
    test(`reopening on parent #${index} centres the selected option`, async ({ page }) => {
      const popup = page.getByTestId('new-account-modal-parent-popup');
      const code = String(1000 + index);

      await page.getByTestId('field-new-account-modal-parent').click();
      await popup.getByTestId('new-account-modal-parent-popup-input').fill(code);
      await popup.getByRole('option').filter({ hasText: code }).first().click();
      await expect(popup).toHaveCount(0);
      await expect(page.getByTestId('field-new-account-modal-parent')).toContainText(code);

      await page.getByTestId('field-new-account-modal-parent').click();
      const listbox = popup.getByRole('listbox');
      await expect(popup.getByTestId('new-account-modal-parent-popup-locating')).toHaveCount(0);
      const selected = listbox.locator('[role="option"][aria-selected="true"]');
      await expect(selected).toHaveCount(1);
      await expect(selected).toBeVisible();
      await expect(selected).toContainText(code);

      const box = await selected.boundingBox();
      const lb = await listbox.boundingBox();
      const offset = (box.y + box.height / 2) - (lb.y + lb.height / 2);
      expect(Math.abs(offset)).toBeLessThanOrEqual(8);
      // Neighbours are on screen too (not just the selected row).
      await expect(selected.locator('xpath=preceding-sibling::*[@role="option"][1]')).toBeInViewport();
      await expect(selected.locator('xpath=following-sibling::*[@role="option"][1]')).toBeInViewport();
    });
  }
});

/**
 * Account code split editor: on a leaf account the subaccount suffix (digits 5-8) is editable,
 * and saving sends the full 8-digit searchKey.
 */

const LEAF_ACCOUNT = {
  id: 'leaf-001',
  searchKey: '43000001',
  name: 'Cliente Pérez S.L.',
  description: '',
  accountType: 'A',
  summaryLevel: 'N',
  active: 'Y',
  parentCode4: '4300',
  parentCode4Name: 'Clientes',
  ytdDebit: 0,
  ytdCredit: 0,
  ytdBalance: 0,
  isLeaf: true,
};

const SUMMARY_ACCOUNT = {
  id: 'summ-001',
  searchKey: '43000000',
  name: 'Clientes',
  description: '',
  accountType: 'A',
  summaryLevel: 'Y',
  active: 'Y',
  parentCode4: '4300',
  parentCode4Name: 'Clientes',
  ytdDebit: 0,
  ytdCredit: 0,
  ytdBalance: 0,
  isLeaf: false,
};

const ACCOUNTS = [LEAF_ACCOUNT, SUMMARY_ACCOUNT];

/**
 * Route mocks for the account-code split editor (list, detail, defaults, save).
 * Must be called AFTER login() — routes are matched in LIFO order.
 *
 * Handles:
 *   GET .../elementValue/defaults   → { defaults: { codePrefix: '4300' } }
 *   GET .../elementValue/<id>        → single record envelope
 *   GET .../elementValue             → list envelope
 *   PATCH .../elementValue/<id>      → saved record (forwarded so the test can read its body)
 *   POST .../elementValue            → saved record
 */
async function installAccountCodeLockMocks(page) {
  await page.route('**/sws/neo/chart-of-accounts/elementValue{/**,}**', async (route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();

    // Defaults for new records — must be checked BEFORE the detail-ID pattern
    // because "/elementValue/defaults" also matches /elementValue/[^/?]+.
    if (url.includes('/elementValue/defaults')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ defaults: { codePrefix: '4300' } }),
      });
    }

    // Detail GET — URL contains /elementValue/<id>
    if (method === 'GET' && /\/elementValue\/[^/?]+/.test(url)) {
      const m = url.match(/\/elementValue\/([^/?]+)/);
      const found = ACCOUNTS.find(a => a.id === m?.[1]) ?? ACCOUNTS[0];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: [found] } }),
      });
    }

    // List GET
    if (method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: ACCOUNTS, totalRows: ACCOUNTS.length } }),
      });
    }

    // PATCH (save existing record) — return the updated record so the UI stays stable
    if (method === 'PATCH') {
      const m = url.match(/\/elementValue\/([^/?]+)/);
      const base = ACCOUNTS.find(a => a.id === m?.[1]) ?? ACCOUNTS[0];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...base }),
      });
    }

    // POST (create new record)
    if (method === 'POST') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'new-001', ...LEAF_ACCOUNT }),
      });
    }

    route.fallback();
  });
}

test.describe('Chart of Accounts — account code lock', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
    await installAccountCodeLockMocks(page);
  });

  test('Editing suffix produces correct searchKey in the save payload', async ({ page }) => {
    await page.goto('/chart-of-accounts/leaf-001');
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});

    const suffixInput = page.getByTestId('account-code-suffix-input');
    await expect(suffixInput).toBeVisible();

    // Replace the suffix: "0001" → "0002"
    await suffixInput.fill('0002');

    // Gate on OBSERVABLE state before clicking Save. The AccountCodeField
    // customRenderer commits `editing.searchKey` via an async React onChange,
    // and the save payload is a diff (buildPatchPayload in useEntity.js only
    // includes a field when editing[key] !== selected[key]). Clicking Save
    // before that commit lands would drop searchKey from the body. We wait for
    // two DOM signals that prove the commit flushed:
    //   1. the input reflects the typed value, and
    //   2. the Save button becomes enabled — for an existing record it is
    //      gated by !isDirty (hook.isDirtyHeader), so it only enables once
    //      editing.searchKey has diverged from the loaded value.
    const saveButton = page.getByTestId('action-save');
    await expect(suffixInput).toHaveValue('0002');
    await expect(saveButton).toBeEnabled();

    // Now the state has settled — arm the request wait, THEN click, THEN await.
    // Decoupled from fill() so the click never races ahead of the commit.
    // Match ONLY the save PATCH to the record detail URL. Editing the suffix
    // fires a debounced (300ms) callout POST to /elementValue/callout carrying
    // a {field, value, formState} body — under load it can land after this
    // promise is armed, so we must exclude it (and /defaults) to avoid
    // capturing the wrong request. An existing record always saves via PATCH.
    const savePromise = page.waitForRequest(
      r => r.method() === 'PATCH'
        && /\/elementValue\/[^/?]+/.test(r.url())
        && !r.url().includes('/callout')
        && !r.url().includes('/defaults'),
    );
    await saveButton.click();
    const saveReq = await savePromise;

    const body = JSON.parse(saveReq.postData() ?? '{}');
    expect(body.searchKey).toBe('43000002');
  });
});
