// @covers tools/app-shell/src/windows/custom/sales-order/index.jsx
// @covers tools/app-shell/src/windows/custom/purchase-order/index.jsx
// @covers tools/app-shell/src/windows/custom/goods-receipt/index.jsx
// @covers tools/app-shell/src/windows/custom/goods-shipment/index.jsx
// @covers tools/app-shell/src/windows/custom/physical-inventory/index.jsx
// @covers tools/app-shell/src/windows/custom/warehouse/WarehouseCustomTable.jsx
// @covers tools/app-shell/src/windows/custom/product/ProductCustomTable.jsx
// @covers artifacts/document-sequence/custom/SequenceHeaderTable.jsx
//
// A hand-written list table that declares `Table.listColumns` must hand DataTable exactly that
// array. ListView seeds its columns from the static on the first render (the restored sort and
// filter go out in the first request) and then takes what DataTable reports through
// `onColumnsReady`. A static that drifts from the rendered columns sends a first request resolved
// against the wrong columns. Rule and table inventory: docs/ui-customization.md (custom list table).

import { render } from '@testing-library/react';

const received = vi.hoisted(() => ({ columns: null }));

vi.mock('@/components/contract-ui', async (importOriginal) => ({
  ...(await importOriginal()),
  DataTable: ({ columns }) => {
    received.columns = columns;
    return <div data-testid="DataTable__stub" />;
  },
}));

// SequenceHeaderTable re-sorts by the translated label; the real hooks need the locale providers.
vi.mock('@/i18n', async (importOriginal) => ({
  ...(await importOriginal()),
  useMenuLabel: () => (key) => key,
  useLocaleSwitch: () => ({ locale: 'es_ES' }),
}));

// The window modules import the PDF preview; pdfjs needs browser APIs jsdom lacks.
vi.mock('@/windows/custom/shared/PdfViewer.jsx', () => ({ default: () => null }));

const TABLES = [
  ['sales-order', async () => (await import('../sales-order/index.jsx')).CustomHeaderTable],
  ['purchase-order', async () => (await import('../purchase-order/index.jsx')).CustomHeaderTable],
  ['goods-receipt', async () => (await import('../goods-receipt/index.jsx')).CustomHeaderTable],
  ['goods-shipment', async () => (await import('../goods-shipment/index.jsx')).CustomGoodsShipmentTable],
  ['physical-inventory', async () => (await import('../physical-inventory/index.jsx')).CustomInventoryTable],
  ['warehouse', async () => (await import('../warehouse/WarehouseCustomTable.jsx')).default],
  ['product', async () => (await import('../product/ProductCustomTable.jsx')).default],
  ['document-sequence', async () => (await import('@generated/document-sequence/custom/SequenceHeaderTable.jsx')).default],
];

describe('custom list tables: listColumns is exactly what DataTable receives', () => {
  // The first window imported also pays for the shared module graph (22s in a full coverage run,
  // against 3s or less for the rest). Paying it here, with its own timeout, keeps that one-off
  // cost out of whichever case runs first and leaves the global testTimeout meaningful.
  beforeAll(async () => {
    await TABLES[0][1]();
  }, 60000);

  beforeEach(() => {
    received.columns = null;
  });

  it.each(TABLES)('%s', async (_window, load) => {
    const Table = await load();
    expect(Array.isArray(Table.listColumns)).toBe(true);
    // ListView always hands its own `hiddenColumns` and sort state; neither may change the columns.
    render(<Table data={[]} hiddenColumns={[]} sortColumn={null} sortDirection="asc" />);
    expect(received.columns).toBe(Table.listColumns);
  });
});
