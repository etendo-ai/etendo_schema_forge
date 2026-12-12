// @covers tools/app-shell/src/components/contract-ui/ListView.jsx
// @covers tools/app-shell/src/hooks/useEntity.js
// @covers tools/app-shell/src/windows/custom/product/ProductCustomTable.jsx
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';

/**
 * Product list — restored sort / filter on return to the list (ETP-6654) — mocked spec.
 *
 * The list state (sort + advanced filter) is kept in sessionStorage (`listState:<window>`, ETP-4994)
 * and restored when the user comes back to the list. Two bugs, both fixed by the same change:
 *
 *   A. A restored sort (the test uses ascending) went out as the UI key (`salePrice`) on page 0 but as the backend key
 *      (`eTGOSalePrice`; `-eTGOSalePrice` when descending) on the following pages → repeated and omitted records.
 *      Every page must carry the SAME `_sortBy`, and the 114 rows must each be served once.
 *   B. A restored filter used to leave in a second request, after the table reported its columns.
 *      `ProductCustomTable.listColumns` seeds the columns on the first render, so the FIRST list
 *      request already carries `criteria`.
 *
 * Mock mode only: routes are installed AFTER login() so they win over the generic /sws/** catch-all.
 */

const TOTAL = 114;
const ALL_ROWS = Array.from({ length: TOTAL }, (_, i) => {
  const n = String(i + 1).padStart(3, '0');
  return { id: `prod-${n}`, searchKey: `SK-${n}`, name: `Product ${n}`, _identifier: `Product ${n}`, eTGOSalePrice: i + 1 };
});

/**
 * Serves the list endpoint window by window (`_startRow`/`_endRow`) and records each list request.
 * Must run AFTER login().
 */
async function installProductListMock(page) {
  const requests = [];
  await page.route('**/sws/neo/product/product{/**,}**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'GET' && !/\/product\/product\/[^/?]+/.test(url.pathname)) {
      const start = Number(url.searchParams.get('_startRow') ?? 0);
      const end = Number(url.searchParams.get('_endRow') ?? start + 74);
      requests.push({
        start,
        sortBy: url.searchParams.get('_sortBy'),
        criteria: url.searchParams.get('criteria'),
      });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: { data: ALL_ROWS.slice(start, end + 1), totalRows: TOTAL } }),
      });
      return;
    }
    await route.fallback();
  });
  return requests;
}

/** Leaves the list state a previous visit would have stored, once (the list rewrites it itself). */
async function seedListState(page, state) {
  await page.addInitScript((snapshot) => {
    if (!window.sessionStorage.getItem('listState:product')) {
      window.sessionStorage.setItem('listState:product', JSON.stringify(snapshot));
    }
  }, { v: 1, ...state });
}

/** Scrolls the list until the second page has been requested (or gives up). */
async function scrollThroughList(page, requests) {
  for (let i = 0; i < 20 && !requests.some((r) => r.start > 0); i += 1) {
    await page.evaluate(() => {
      document.querySelectorAll('*').forEach((el) => {
        if (el.scrollHeight > el.clientHeight + 20) el.scrollTop = el.scrollHeight;
      });
    });
    await page.waitForTimeout(250);
  }
}

test.describe('Product list — restored list state (ETP-6654)', () => {
  test('a restored sort uses the same backend key on every page and each of the 114 rows is served once', async ({ page }) => {
    await login(page);
    const requests = await installProductListMock(page);
    await seedListState(page, { sortColumn: 'salePrice', sortDirection: 'asc' });

    await page.goto('/product');
    await expect(page.locator('tbody tr').first()).toBeVisible({ timeout: 15_000 });
    await scrollThroughList(page, requests);

    expect(requests.some((r) => r.start === 0)).toBe(true);
    expect(requests.some((r) => r.start > 0)).toBe(true);
    // One effective backend key for every page — never the UI key `salePrice`.
    expect(new Set(requests.map((r) => r.sortBy))).toEqual(new Set(['eTGOSalePrice']));
    // The first page is requested once: no second page-0 request to "fix up" the sort.
    expect(requests.filter((r) => r.start === 0)).toHaveLength(1);
    // The pages are contiguous 75-row windows that start at 0 and cover every row once: no record
    // is repeated (no overlap) and none is omitted (no gap before the 114th row).
    const starts = requests.map((r) => r.start).sort((a, b) => a - b);
    expect(starts).toEqual(Array.from({ length: starts.length }, (_, i) => i * 75));
    expect(starts.length * 75).toBeGreaterThanOrEqual(TOTAL);
  });

  test('a restored advanced filter travels in the first list request', async ({ page }) => {
    await login(page);
    const requests = await installProductListMock(page);
    await seedListState(page, {
      advancedFilter: { rowOperator: 'and', conditions: [{ id: 'c1', field: 'salePrice', operator: 'greaterThan', value: '50' }] },
    });

    await page.goto('/product');
    await expect(page.locator('tbody tr').first()).toBeVisible({ timeout: 15_000 });

    expect(requests.length).toBeGreaterThan(0);
    const criteria = JSON.parse(requests[0].criteria);
    expect(JSON.stringify(criteria)).toContain('eTGOSalePrice');
    // Not a second request that adds the filter afterwards: the unfiltered list is never asked for.
    expect(requests.every((r) => r.criteria)).toBe(true);
  });
});
