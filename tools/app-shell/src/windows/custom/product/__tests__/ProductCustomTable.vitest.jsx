// @covers tools/app-shell/src/windows/custom/product/ProductCustomTable.jsx
// Mocks must come before imports (Vitest hoisting).
//
// ETP-4603: the sale/purchase/stock columns of the product custom table now
// carry server-side sort + numeric filter metadata because the values arrive
// materialized on the list row (row.eTGOSalePrice / eTGOPurchasePrice /
// eTGOStock). These tests pin that column config so a regeneration or refactor
// cannot silently drop the sortable / filterMode / backendSortKey mapping.

// Capture the `columns` prop forwarded to the generic DataTable.
let capturedColumns = null;
vi.mock('@/components/contract-ui', () => ({
  DataTable: (props) => {
    capturedColumns = props.columns;
    return null;
  },
}));

// The custom cells are irrelevant to the metadata assertions — stub them.
vi.mock('../ProductListCells', () => ({
  ProductSalePriceCell: () => null,
  ProductPurchasePriceCell: () => null,
  ProductCostCell: () => null,
  ProductStockCell: () => null,
}));

import { render } from '@testing-library/react';
import ProductCustomTable from '../ProductCustomTable.jsx';

function getColumns() {
  render(<ProductCustomTable />);
  return capturedColumns;
}

describe('ProductCustomTable — stored computed column config (ETP-4603)', () => {
  const cases = [
    { key: 'salePrice', backendKey: 'eTGOSalePrice' },
    { key: 'purchasePrice', backendKey: 'eTGOPurchasePrice' },
    // ETP-5446 — Cost (EM_ETGO_Cost, stored computed, synchronous refresh).
    { key: 'productCost', backendKey: 'eTGOCost' },
    { key: 'stock', backendKey: 'eTGOStock' },
  ];

  for (const { key, backendKey } of cases) {
    describe(`${key} column`, () => {
      it('is server-side sortable', () => {
        const col = getColumns().find((c) => c.key === key);
        expect(col).toBeTruthy();
        expect(col.sortable).toBe(true);
      });

      it('uses the numeric filter mode', () => {
        const col = getColumns().find((c) => c.key === key);
        expect(col.filterMode).toBe('numeric');
      });

      it(`maps the display key to the materialized property "${backendKey}"`, () => {
        const col = getColumns().find((c) => c.key === key);
        expect(col.backendSortKey).toBe(backendKey);
        expect(col.backendFilterKey).toBe(backendKey);
      });

      it('keeps the display key stable (React key stays the short name)', () => {
        const col = getColumns().find((c) => c.key === key);
        expect(col.key).toBe(key);
        // The backend property must NOT leak into the display key.
        expect(col.key).not.toBe(backendKey);
      });
    });
  }

  it('the stock column retains its stored-computed metadata', () => {
    const col = getColumns().find((c) => c.key === 'stock');
    expect(col.computed).toEqual({ mode: 'stored', refresh: 'queued' });
  });

  it('the sale and purchase columns do NOT carry computed metadata', () => {
    const cols = getColumns();
    expect(cols.find((c) => c.key === 'salePrice').computed).toBeUndefined();
    expect(cols.find((c) => c.key === 'purchasePrice').computed).toBeUndefined();
  });

  it('the cost column does NOT carry computed metadata (synchronous refresh, ETP-5446)', () => {
    const col = getColumns().find((c) => c.key === 'productCost');
    expect(col.computed).toBeUndefined();
  });

  it('places the cost column right after the purchase price column (ETP-5446)', () => {
    const keys = getColumns().map((c) => c.key);
    expect(keys.indexOf('productCost')).toBe(keys.indexOf('purchasePrice') + 1);
  });

  it('does not reuse the costing entity field name "cost" as the display key (F19, ETP-5446)', () => {
    const keys = getColumns().map((c) => c.key);
    expect(keys).not.toContain('cost');
  });

  it('exposes per-locale labels for the numeric columns (filter picker localization)', () => {
    const cols = getColumns();
    expect(cols.find((c) => c.key === 'salePrice').labels).toEqual({ en_US: 'Sales', es_ES: 'Venta' });
    expect(cols.find((c) => c.key === 'purchasePrice').labels).toEqual({ en_US: 'Purchase', es_ES: 'Compra' });
    expect(cols.find((c) => c.key === 'productCost').labels).toEqual({ en_US: 'Cost', es_ES: 'Costo' });
    expect(cols.find((c) => c.key === 'stock').labels).toEqual({ en_US: 'Stock', es_ES: 'Stock' });
  });
});

// ETP-6591 (BUG-2) — ListView hands a grid-view table extra runtime columns (the custom fields the
// user ticked in the column chooser). The product table used to force its own module-level column
// set over them, so a ticked custom field never rendered.
describe('ProductCustomTable — runtime columns from ListView', () => {
  const customField = { key: 'cf:ABC', customFieldId: 'ABC', type: 'string', label: 'T6 Color' };

  it('renders a runtime column ListView adds after its own columns', () => {
    render(<ProductCustomTable columns={[...ProductCustomTable.listColumns, customField]} />);
    const keys = capturedColumns.map((c) => c.key);
    expect(keys).toContain('cf:ABC');
    expect(keys.slice(0, ProductCustomTable.listColumns.length))
      .toEqual(ProductCustomTable.listColumns.map((c) => c.key));
  });

  it('keeps its own definition when a runtime column reuses one of its keys', () => {
    render(<ProductCustomTable columns={[{ key: 'stock', type: 'string' }, customField]} />);
    const stock = capturedColumns.filter((c) => c.key === 'stock');
    expect(stock).toHaveLength(1);
    expect(stock[0].filterMode).toBe('numeric');
    expect(capturedColumns.map((c) => c.key)).toContain('cf:ABC');
  });

  it('renders only its own columns when ListView passes none', () => {
    render(<ProductCustomTable />);
    expect(capturedColumns).toBe(ProductCustomTable.listColumns);
  });
});
