// @covers tools/app-shell/vite-plugins/report-api.js
// ETP-6239: the dev engine's `ids` lookup mirrors ReportSelectorsServlet (the middleware needs a DB, so this reads the source).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../vite-plugins/report-api.js', import.meta.url), 'utf8');

test('ids: invalid ids are dropped one by one with the servlet charset, not the whole list', () => {
  assert.match(src, /\.filter\(\(i\) => \/\^\[0-9A-Fa-f-\]\{1,36\}\$\/\.test\(i\)\)\.slice\(0, 100\)/);
  assert.doesNotMatch(src, /idList\.some\(/);
});

test('ids: ignores isactive like the servlet, and only for bpartner/product', () => {
  assert.match(src, /byIds \? queryCfg\.fromWhere\.replace\("isactive='Y'", '1=1'\)/);
  // ETP-6417: the servlet also resolves warehouse and product-category by id (restoring a link), each by its own column.
  assert.match(src, /if \(!IDS_LOOKUP_COLUMNS\[type\]\) \{/);
  assert.match(src, /'warehouse': 'm_warehouse_id', 'product-category': 'm_product_category_id'/);
  assert.match(src, /AND \$\{IDS_LOOKUP_COLUMNS\[type\]\} = ANY/);
});

// ETP-6417: the Stock panel's pickers — categories narrow both product selectors, and the stock scope is the org's natural tree.
test('categoryIds narrows product and product-all, like the servlet', () => {
  assert.match(src, /url\.searchParams\.get\('categoryIds'\)/);
  assert.match(src, /PRODUCT_SELECTORS\.includes\(type\) && selectedCategoryIds\.length > 0/);
  assert.match(src, /m_product\.m_product_category_id = ANY/);
});

test('the stock-scoped product selector scopes the locators by the natural tree of the org (parents too)', () => {
  assert.match(src, /ad_isorgincluded\(l\.ad_org_id, \$\$\{values\.length\}, m_product\.ad_client_id\) <> -1 OR ad_isorgincluded\(\$\$\{values\.length\}, l\.ad_org_id, m_product\.ad_client_id\) <> -1/);
});

// ETP-6080: product-all is the product query without the stock clause, which stays product-only.
test('product-all shares the product query and skips the stock EXISTS block', () => {
  assert.match(src, /'product': productQuery,/);
  assert.match(src, /'product-all': productQuery,/);
  assert.match(src, /if \(type === 'product'\) \{/);
  assert.doesNotMatch(src, /type === 'product-all'/);
});

// ETP-6417 (QA round 4): the role's orgs come from the session, never from the request, like the servlet's readable orgs.
test('roleOrgIds is never read from the request: the dev twin derives the role orgs from the session', () => {
  assert.doesNotMatch(src, /searchParams\.get\('roleOrgIds'\)/);
  assert.match(src, /const roleOrgIds = \(session\.roleOrgIds \|\| \[\]\)\.length === 0 \? \[\] : \(await pool\.query\(/);
  // The natural tree of each granted org, as the servlet's readable organizations: below it AND its parents (org '0' included).
  assert.match(src, /unnest\(\$1::varchar\[\]\) r\(id\) WHERE ad_isorgincluded\(o\.ad_org_id, r\.id, \$2\) <> -1 OR ad_isorgincluded\(r\.id, o\.ad_org_id, \$2\) <> -1/);
});

test('the role orgs always apply to warehouse, product (locators) and product-all (the product\'s own org), whether or not any were granted', () => {
  assert.doesNotMatch(src, /if \(roleOrgIds\.length > 0\)/); // an empty list answers empty, it never lifts the scope
  assert.match(src, /AND m_warehouse\.ad_org_id = ANY\(\$\$\{values\.length\}\)/);
  assert.match(src, /AND l\.ad_org_id = ANY\(\$\$\{values\.length\}\)\)/);
  assert.match(src, /type === UNSTOCKED_PRODUCT_SELECTOR[\s\S]{0,160}m_product\.ad_org_id = ANY/);
});

// ETP-6618 (QA CP-8c, then PO QA): taxes and categories are mostly System rows, so both selectors read the client's AND System's,
// but they list ACTIVE rows only (no inactive ones, no `active` flag in the rows).
test('tax and tax-category read the client and System rows, active ones only, without an active flag', () => {
  for (const table of ['c_tax', 'c_taxcategory']) {
    assert.match(src, new RegExp(`FROM ${table} WHERE isactive='Y' AND ad_client_id IN \\('\\$\\{clientId\\}', '0'\\) AND name ILIKE \\$1`));
    assert.doesNotMatch(src, new RegExp(`SELECT ${table}_id AS id, name, name AS label, isactive AS active`));
  }
  assert.doesNotMatch(src, /isactive AS active/);
});

// ETP-6618 (QA b): an interactive view's export asks for its panel's filter labels; the twin forwards it like the report-server.
test('render forwards the body dynamicLabels flag to the filter grid, as the report-server does', () => {
  assert.match(src, /request = await prepareReportRender\(req, reportId/);
  assert.match(src, /locale = 'en_US', dynamicLabels = false \} = request/);
  assert.match(src, /filterAndTransformParams\(params, contract, locale, \{ dynamicLabels: dynamicLabels === true \}\)/);
});

// ETP-6711: the Stock picker's product-stockable selector (stockable OR stock rows in scope) is mirrored by the dev twin.
test('product-stockable shares the product query, resolves by ids and ORs the stockable branch with the stock history', () => {
  assert.match(src, /'product-stockable': productQuery,/);
  assert.match(src, /'product-stockable': 'm_product_id'/);
  assert.match(src, /m_product\.isstocked = 'Y' AND m_product\.producttype = 'I'/);
  assert.match(src, /if \(type === 'product-stockable'\) \{/);
});
