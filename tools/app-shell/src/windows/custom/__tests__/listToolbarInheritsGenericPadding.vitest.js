// @covers artifacts/product/decisions.json
// @covers artifacts/product-category/decisions.json
// @covers artifacts/physical-inventory/decisions.json
// @covers artifacts/goods-movements/decisions.json
// @covers artifacts/internal-consumption/decisions.json
// @covers artifacts/warehouse/decisions.json
// @covers artifacts/sales-quotation/decisions.json
// @covers artifacts/sales-order/decisions.json
// @covers artifacts/goods-shipment/decisions.json
// @covers artifacts/sales-invoice/decisions.json
// @covers artifacts/return-material-receipt/decisions.json
// @covers tools/app-shell/src/windows/custom/warehouse/index.jsx
// @covers tools/app-shell/src/windows/custom/sales-quotation/index.jsx
// @covers tools/app-shell/src/windows/custom/sales-order/index.jsx
// @covers tools/app-shell/src/windows/custom/goods-shipment/index.jsx
// @covers tools/app-shell/src/windows/custom/sales-invoice/index.jsx
// @covers tools/app-shell/src/windows/custom/return-material-receipt/index.jsx
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// These list toolbars are 56px (8px padding around 40px controls) because they inherit the
// generic ListView defaults (`listbarPaddingX/Y`). A window that re-declares those props would
// diverge silently the day the default moves, so none of the windows below may — not in
// decisions.json, not in the generated page, not in any custom wrapper.
const REPO_ROOT = resolve(__dirname, '../../../../../..');
const WINDOWS_BY_AREA = {
  inventory: [
    'product',
    'product-category',
    'physical-inventory',
    'goods-movements',
    'internal-consumption',
    'warehouse',
  ],
  sales: [
    'sales-quotation',
    'sales-order',
    'goods-shipment',
    'sales-invoice',
    'return-material-receipt',
  ],
};
const WINDOWS = Object.entries(WINDOWS_BY_AREA).flatMap(([area, specs]) =>
  specs.map((spec) => [area, spec]),
);
const OVERRIDES = ['listbarPaddingX', 'listbarPaddingY'];

const read = (relativePath) => readFileSync(resolve(REPO_ROOT, relativePath), 'utf8');

describe('List toolbars inherit the generic ListView padding', () => {
  it.each(WINDOWS)('%s / %s declares no list toolbar padding override in decisions.json', (_area, spec) => {
    const serialized = JSON.stringify(JSON.parse(read(`artifacts/${spec}/decisions.json`)));
    for (const key of OVERRIDES) {
      expect(serialized).not.toContain(`"${key}"`);
    }
  });

  it.each(WINDOWS)('%s / %s generated page passes no list toolbar padding override', (_area, spec) => {
    const dir = `artifacts/${spec}/generated/web/${spec}`;
    const pages = readdirPages(dir);
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) {
      const source = read(`${dir}/${page}`);
      for (const key of OVERRIDES) {
        expect(source, `${dir}/${page} must not pass ${key}`).not.toContain(key);
      }
    }
  });

  it.each(WINDOWS)('%s / %s custom wrappers do not re-declare the list toolbar padding', (_area, spec) => {
    const files = customSourceFiles(spec);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const source = read(file);
      for (const key of OVERRIDES) {
        expect(source, `${file} must not declare ${key}`).not.toContain(key);
      }
    }
  });
});

function readdirPages(dir) {
  // Only the window's top-level *Page.jsx renders <ListView>; the other generated files
  // (tables, forms) do not take the toolbar props.
  return readdirSync(resolve(REPO_ROOT, dir)).filter((name) => /Page\.jsx$/.test(name));
}

function customSourceFiles(spec) {
  // Both custom locations a window can use: the app-shell wrapper and the artifact custom dir.
  const dirs = [`tools/app-shell/src/windows/custom/${spec}`, `artifacts/${spec}/custom`];
  return dirs
    .filter((dir) => existsSync(resolve(REPO_ROOT, dir)))
    .flatMap((dir) =>
      readdirSync(resolve(REPO_ROOT, dir), { recursive: true })
        .map(String)
        .filter((name) => /\.(jsx?|tsx?)$/.test(name) && !name.includes('__tests__'))
        .map((name) => `${dir}/${name}`),
    );
}
