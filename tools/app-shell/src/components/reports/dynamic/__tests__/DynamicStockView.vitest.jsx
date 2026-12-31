// @covers tools/app-shell/src/components/reports/dynamic/DynamicStockView.jsx
// @covers tools/app-shell/src/components/reports/dynamic/reportChrome.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicStockPanel.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicStockTable.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicStockKpis.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicStockDrillPanel.jsx
// @covers tools/app-shell/src/components/reports/dynamic/stockReport.js
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import contract from '@generated/inventory-stock-report/report-contract.json';
import { formatCurrency } from '@/lib/formatCurrency.js';

const apiFetchMock = vi.fn();
const trackMock = vi.fn();
vi.mock('@/lib/observability.js', () => ({ track: (...args) => trackMock(...args) }));
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => apiFetchMock }));
vi.mock('@/i18n', () => ({
  useUI: () => (key, params) => (params ? `${key}:${Object.values(params).join(',')}` : key),
  useMenuLabel: () => (key) => key,
  useLocaleSwitch: () => ({ locale: 'es_ES' }),
}));
vi.mock('@/components/layout/PageMetaContext', () => ({ useSetPageMeta: vi.fn() }));
// The real sheet, with the props the drill panel hands it recorded (the resize itself is the core sheet's, tested there).
const sheetContentProps = vi.fn();
vi.mock('@/components/ui/sheet', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, SheetContent: (props) => { sheetContentProps(props); return <actual.SheetContent {...props} />; } };
});
vi.mock('@/components/ui/date-field', () => ({
  DateField: ({ value, onChange, 'data-testid': testId }) => <input data-testid={testId} value={value} onChange={(e) => onChange(e.target.value)} />,
}));
vi.mock('@/components/reports/PopupMultiSelector.jsx', () => ({
  PopupMultiSelector: ({ label, onChange, items, selector, 'data-testid': testId }) => (
    <button type="button" data-testid={testId} data-selector={selector} data-items={JSON.stringify(items ?? null)} onClick={() => onChange('W1', 'Almacén 1', ['Almacén 1'], [{ id: 'W1', name: 'Almacén 1', active: 'N' }])}>{label}</button>
  ),
}));

// Radix Select cannot be driven by jsdom: a native <select> double (the trigger's data-testid/id/data-value reach it).
vi.mock('@/components/ui/select', () => import('@/test/nativeSelectMock.jsx'));

import DynamicStockView from '../DynamicStockView.jsx';

const REPORT = {
  id: contract.reportId, category: contract.category, title: contract.title, parameters: contract.parameters, sections: contract.sections, tree: contract.tree, layout: contract.layout,
};
const json = (body) => ({ ok: true, status: 200, json: () => Promise.resolve(body) });
const group = (over) => ({ type: 'group', uom: 'Ud', level: 0, groupType: 'warehouse', parentId: null, childCount: 1, itemCount: 1, soldOut: false, qty_ref: null, value_ref: null, qtyVariation: null, valueVariation: null, ...over });
const item = (over) => ({ type: 'item', uom: 'Ud', level: 1, parentId: 'warehouse:W1', warehouse_id: 'W1', warehouse_name: 'Almacén 1', product_id: 'P1', product_value: 'SK-1', product_name: 'Silla', name: 'Silla', unit_cost: 10, soldOut: false, qty_ref: null, value_ref: null, ...over });
const STOCK = {
  kind: 'tree', shape: 'groups', groupBy: 'warehouse', thenBy: 'none', compare: false,
  rows: [
    group({ node_id: 'warehouse:W1', id: 'W1', name: 'Almacén 1', qty: 5, value: 50 }),
    item({ node_id: 'warehouse:W1|item:W1:P1', qty: 5, value: 50 }),
  ],
  totals: { qty: 5, value: 50, qty_ref: null, value_ref: null, uom: 'Ud' },
  kpis: { stockValue: 50, units: 5, stockValueRef: null, unitsRef: null, productCount: 1, productsWithStock: 1, productsWithoutStock: 0 },
};
const MOVEMENTS = {
  kind: 'rows',
  rows: [
    { transaction_id: 'T1', movement_date: '2026-03-01', doc_type_name: 'Albarán de entrada', doc_kind: 'goods-receipt', document_no: 'GR-1', bpartner_name: 'Proveedor', warehouse_name: 'Almacén 1', qty_in: 5, qty_out: 0, running_qty: 5, qty: 5, unit_cost: 10, source_table: 'M_InOut', source_doc_id: 'DOC1' },
  ],
  openingRows: [{ opening_qty: 0 }],
};
const DOCUMENT = {
  kind: 'rows',
  rows: [
    { doc_kind: 'M_InOut', doc_type_name: 'Albarán de entrada', document_no: 'GR-1', document_date: '2026-03-01', status_name: 'Completado', is_sales: false, bpartner_name: 'Proveedor', warehouse_name: 'Almacén 1', line_no: 10, product_id: 'P1', product_value: 'SK-1', product_name: 'Silla', qty: 5, unit_cost: 10, invoice_no: 'FC-7', invoice_doctype: 'Factura de compra', has_accounting: true },
    { doc_kind: 'M_InOut', doc_type_name: 'Albarán de entrada', document_no: 'GR-1', document_date: '2026-03-01', status_name: 'Completado', is_sales: false, bpartner_name: 'Proveedor', warehouse_name: 'Almacén 1', line_no: 20, product_id: 'P9', product_value: 'SK-9', product_name: 'Mesa', qty: 2, unit_cost: 30, invoice_no: 'FC-7', invoice_doctype: 'Factura de compra', has_accounting: true },
  ],
};
// Two groups levels (warehouse > category), one item.
const TWO_LEVELS = {
  ...STOCK, thenBy: 'category',
  rows: [
    group({ node_id: 'warehouse:W1', id: 'W1', name: 'Almacén 1', qty: 5, value: 50, childCount: 1 }),
    group({ node_id: 'warehouse:W1|category:C1', parentId: 'warehouse:W1', level: 1, groupType: 'category', id: 'C1', name: 'Muebles', qty: 5, value: 50 }),
    item({ node_id: 'warehouse:W1|category:C1|item:W1:P1', parentId: 'warehouse:W1|category:C1', level: 2, qty: 5, value: 50 }),
  ],
};
let stockAnswer;
let movementsAnswer;
let productsOffered;
let documentAnswer;
function route(url) {
  if (url.includes('/report-selectors/year')) return Promise.resolve(json({ items: [] }));
  if (url.includes('/report-selectors/acctschema')) return Promise.resolve(json({ items: [] }));
  if (url.endsWith('/inventory-stock-movements/query')) return Promise.resolve(json(movementsAnswer));
  if (url.endsWith('/inventory-stock-document/query')) return Promise.resolve(json(documentAnswer));
  if (/\/report-selectors\/product(-stockable)?\?/.test(url)) return Promise.resolve(json({ items: productsOffered }));
  if (url.endsWith('/query')) return Promise.resolve(json(stockAnswer));
  return Promise.reject(new Error(`unexpected ${url}`));
}
const bodyOf = ([, init]) => JSON.parse(init.body);
const stockQueries = () => apiFetchMock.mock.calls.filter(([url]) => url === `/api/reports/${contract.reportId}/query`).map((c) => bodyOf(c).params);
const renderView = (props = {}) => render(<DynamicStockView report={REPORT} onBack={vi.fn()} selectedOrgId="O1" {...props} />);

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 15, 12));
  stockAnswer = STOCK;
  movementsAnswer = MOVEMENTS;
  documentAnswer = DOCUMENT;
  productsOffered = [];
  apiFetchMock.mockReset();
  trackMock.mockReset();
  sheetContentProps.mockReset();
  apiFetchMock.mockImplementation(route);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('DynamicStockView', () => {
  it('a confirmed filter queries at once (ETP-6510)', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    expect(stockQueries()).toHaveLength(1);
    fireEvent.click(screen.getByTestId('DynamicReportPanel__M_Warehouse_ID'));
    await new Promise((r) => setTimeout(r, 100)); // well under QUERY_DEBOUNCE_MS
    expect(stockQueries()).toHaveLength(2);
    expect(stockQueries().at(-1).M_Warehouse_ID).toBe('W1');
  });

  it('opens on today, grouped by warehouse, sending the org, the date and the defaults', async () => {
    renderView();
    await waitFor(() => expect(stockQueries()).toHaveLength(1));
    expect(stockQueries()[0]).toMatchObject({ orgId: 'O1', dateTo: '2026-11-15', compareDate: '', groupBy: 'warehouse', thenBy: 'none', includeZeroStock: 'false' });
    await screen.findByTestId('DynamicStockTable');
    expect(screen.getAllByTestId('DynamicStockTable__row')).toHaveLength(2);
    expect(screen.getByTestId('DynamicStockKpis__stockValueValue')).toBeInTheDocument();
    expect(screen.getByTestId('DynamicStockTable__count')).toHaveTextContent('(1)');
  });

  it('a comparison asks for the compared date, adds its columns and collapses the panel; the stock date never goes past today', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    fireEvent.change(screen.getByTestId('DynamicReportPanel__dateTo'), { target: { value: '2030-01-01' } });
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ dateTo: '2026-11-15' }));
    stockAnswer = { ...STOCK, compare: true, rows: STOCK.rows.map((r) => ({ ...r, qty_ref: 7, value_ref: 70, qtyVariation: -2, valueVariation: -20 })), kpis: { ...STOCK.kpis, stockValueRef: 70, unitsRef: 7 } };
    fireEvent.change(screen.getByTestId('DynamicReportPanel__compare'), { target: { value: 'previous-month' } });
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ compareDate: '2026-10-31' }));
    await waitFor(() => expect(screen.getAllByTestId('DynamicStockTable__unitsVariation').length).toBeGreaterThan(0));
    expect(screen.getAllByTestId('DynamicStockTable__unitsVariation')[0]).toHaveClass('text-destructive');
    expect(screen.getByTestId('DynamicReportPanel__strip')).toBeInTheDocument();
  });

  // CP-22: every summary card compares, "Productos sin stock" included.
  it('with a comparison the three KPI cards show the compared value and the difference, "sin stock" included', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    stockAnswer = {
      ...STOCK, compare: true,
      rows: STOCK.rows.map((r) => ({ ...r, qty_ref: 7, value_ref: 70, qtyVariation: -2, valueVariation: -20 })),
      kpis: { ...STOCK.kpis, productCount: 5, productsWithStock: 2, productsWithoutStock: 3, stockValueRef: 70, unitsRef: 7, productsWithStockRef: 4, productsWithoutStockRef: 1 },
    };
    fireEvent.change(screen.getByTestId('DynamicReportPanel__compare'), { target: { value: 'previous-month' } });
    await screen.findByTestId('DynamicStockKpis__withoutStockRef');
    // No units card: the quantities of different units of measure cannot be added up (CP-26).
    expect(screen.queryByTestId('DynamicStockKpis__units')).toBeNull();
    expect(screen.getByTestId('DynamicStockKpis').children).toHaveLength(3);
    for (const id of ['stockValue', 'withStock', 'withoutStock']) {
      expect(screen.getByTestId(`DynamicStockKpis__${id}Ref`)).toHaveTextContent('dynamicReportKpiVs');
      expect(screen.getByTestId(`DynamicStockKpis__${id}Delta`)).toBeInTheDocument();
    }
    expect(screen.getByTestId('DynamicStockKpis__withoutStockRef')).toHaveTextContent('dynamicReportKpiVs:1');
    expect(screen.getByTestId('DynamicStockKpis__withoutStockDelta')).toHaveTextContent('+2');
    expect(screen.getByTestId('DynamicStockKpis__withStockDelta')).toHaveTextContent('-2');
  });

  // CP-30: fewer or more products without stock is never red; a drop in the stock value still is.
  it.each([
    ['decreases', 5, '-2'],
    ['increases', 1, '+2'],
  ])('the "sin stock" delta is neutral when it %s, while the stock value delta stays red on a decrease', async (_name, withoutStockRef, text) => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    stockAnswer = {
      ...STOCK, compare: true,
      kpis: { ...STOCK.kpis, productCount: 5, productsWithStock: 2, productsWithoutStock: 3, stockValueRef: 70, unitsRef: 7, productsWithStockRef: 4, productsWithoutStockRef: withoutStockRef },
    };
    fireEvent.change(screen.getByTestId('DynamicReportPanel__compare'), { target: { value: 'previous-month' } });
    await screen.findByTestId('DynamicStockKpis__withoutStockRef');
    const delta = screen.getByTestId('DynamicStockKpis__withoutStockDelta');
    expect(delta).toHaveTextContent(text);
    expect(delta).toHaveClass('tag--neutral');
    expect(delta).not.toHaveClass('tag--red');
    expect(screen.getByTestId('DynamicStockKpis__stockValueDelta')).toHaveClass('tag--red');
  });

  it('without a comparison the "sin stock" card shows no compared value', async () => {
    renderView();
    await screen.findByTestId('DynamicStockKpis__withoutStockValue');
    expect(screen.queryByTestId('DynamicStockKpis__withoutStockRef')).not.toBeInTheDocument();
    expect(screen.queryByTestId('DynamicStockKpis__withoutStockDelta')).not.toBeInTheDocument();
  });

  it('a click on the units of a product opens its movements, whose closing stock matches the report; telemetry names stock_report', async () => {
    renderView();
    fireEvent.click(await screen.findByTestId('DynamicStockTable__unitsDrill'));
    await screen.findByTestId('DynamicStockDrill__movements');
    const call = apiFetchMock.mock.calls.find(([url]) => url.endsWith('/inventory-stock-movements/query'));
    expect(bodyOf(call).params).toMatchObject({ orgId: 'O1', M_Product_ID: 'P1', M_Warehouse_ID: 'W1', dateFrom: '2026-01-01', dateTo: '2026-11-15' });
    await waitFor(() => expect(screen.getByTestId('DynamicStockDrill__closing')).toHaveTextContent('5'));
    expect(screen.getByTestId('DynamicStockDrill__closingCheck')).toHaveTextContent('stockReportClosingMatches');
    await waitFor(() => expect(trackMock.mock.calls.some(([name, props]) => name === 'report_drilldown' && props.type === 'movements' && props.specName === 'stock_report')).toBe(true));
    fireEvent.click(screen.getByTestId('DynamicStockDrill__openMovement'));
    expect(await screen.findByTestId('DynamicStockDrill__openDocument')).toBeInTheDocument();
    // The document step is timed to the answer of its query: success with a duration once the document is in.
    await waitFor(() => expect(trackMock.mock.calls.some(([name, props]) => name === 'report_drilldown' && props.type === 'document' && props.outcome === 'success' && 'durationMs' in props)).toBe(true));
  });

  it('a user change emits one report_filter_applied with the stock filter type; the defaults none', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    await waitFor(() => expect(trackMock.mock.calls.some(([name]) => name === 'report_opened')).toBe(true));
    expect(trackMock.mock.calls.some(([name]) => name === 'report_filter_applied')).toBe(false);
    fireEvent.click(screen.getByTestId('DynamicReportPanel__toggle-includeZeroStock'));
    await waitFor(() => expect(trackMock.mock.calls.filter(([name, props]) => name === 'report_filter_applied' && props.type === 'include_zero' && props.specName === 'stock_report')).toHaveLength(1));
  });

  it('"Nivel" opens the groups down to a level, the first group level on load, and a level change emits report_group_toggled', async () => {
    stockAnswer = TWO_LEVELS;
    renderView();
    await screen.findByTestId('DynamicStockTable');
    fireEvent.change(screen.getByTestId('DynamicReportPanel__thenBy'), { target: { value: 'category' } });
    // 2 group levels + items = 3 levels; the first one is open (level 2): the category row shows, its item does not.
    expect(screen.getAllByTestId('DynamicStockTable__row')).toHaveLength(2);
    expect(screen.getByTestId('DynamicStockPanel__level-2')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('DynamicStockPanel__level-3'));
    await waitFor(() => expect(screen.getAllByTestId('DynamicStockTable__row')).toHaveLength(3));
    expect(trackMock.mock.calls.some(([name, props]) => name === 'report_group_toggled' && props.type === 'expand_all')).toBe(true);
    fireEvent.click(screen.getByTestId('DynamicStockPanel__level-1'));
    await waitFor(() => expect(screen.getAllByTestId('DynamicStockTable__row')).toHaveLength(1));
    expect(trackMock.mock.calls.some(([name, props]) => name === 'report_group_toggled' && props.type === 'collapse_all')).toBe(true);
  });

  it('"Y después por" is always there: disabled with no first level', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    expect(screen.getByTestId('DynamicReportPanel__thenBy')).not.toBeDisabled();
    fireEvent.change(screen.getByTestId('DynamicReportPanel__groupBy'), { target: { value: 'none' } });
    expect(screen.getByTestId('DynamicReportPanel__thenBy')).toBeDisabled();
    expect(screen.getByTestId('DynamicStockPanel__level-1')).toBeInTheDocument();
    expect(screen.queryByTestId('DynamicStockPanel__level-2')).toBeNull();
  });

  it('hiding the measure the table is sorted by moves the sort to the visible one', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    fireEvent.click(screen.getByTestId('DynamicStockTable__sort-value'));
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ sortBy: 'value' }));
    fireEvent.change(screen.getByTestId('DynamicReportPanel__measure'), { target: { value: 'units' } });
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ sortBy: 'qty' }));
  });

  it('"Otra fecha…" starts on the end of the month before the stock date', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    fireEvent.change(screen.getByTestId('DynamicReportPanel__compare'), { target: { value: 'custom' } });
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ compareDate: '2026-10-31' }));
  });

  it('a product row shows its reference apart, "Sin stock" on a zero-stock one and a cost per date (no change columns) with a comparison', async () => {
    stockAnswer = { ...STOCK, rows: [STOCK.rows[0], item({ node_id: 'warehouse:W1|item:W1:P1', qty: 0, value: 0 })], kpis: { ...STOCK.kpis, productsWithoutStock: 1, productCount: 2 } };
    renderView();
    await screen.findByTestId('DynamicStockTable');
    expect(screen.getByTestId('DynamicStockTable__sku')).toHaveTextContent('SK-1');
    expect(screen.getByTestId('DynamicStockTable__noStock')).toBeInTheDocument();
    expect(screen.getByTestId('DynamicStockTable__avgCostHead')).toBeInTheDocument();
    expect(screen.getByTestId('DynamicStockTable__avgCostHead')).toHaveTextContent('stockReportCost'); // "Coste", no longer "Coste medio" (CP-27)
    stockAnswer = { ...stockAnswer, compare: true, rows: stockAnswer.rows.map((r) => ({ ...r, qty_ref: 7, value_ref: 70, qtyVariation: -7, valueVariation: -70, qtyVariationPct: -100, valueVariationPct: -100 })) };
    fireEvent.change(screen.getByTestId('DynamicReportPanel__compare'), { target: { value: 'previous-month' } });
    await waitFor(() => expect(screen.getAllByTestId('DynamicStockTable__valueVariationPct').length).toBeGreaterThan(0));
    // The cost is a figure of each date: one cost group header, a column per date, and no variation columns for it.
    expect(screen.getByTestId('DynamicStockTable__avgCostHead')).toHaveAttribute('colspan', '2');
    expect(screen.getByTestId('DynamicStockTable__cost-cur')).toBeInTheDocument();
    expect(screen.getByTestId('DynamicStockTable__cost-ref')).toBeInTheDocument();
    expect(screen.queryByTestId('DynamicStockTable__cost-var')).toBeNull();
    expect(screen.queryByTestId('DynamicStockTable__cost-pct')).toBeNull();
    // Units % only when units is the only measure; value always has it.
    expect(screen.queryAllByTestId('DynamicStockTable__unitsVariationPct')).toHaveLength(0);
    expect(screen.getAllByTestId('DynamicStockTable__valueVariationPct')[0]).toHaveTextContent('▼');
    expect(screen.getByTestId('DynamicStockTable__footnote')).toHaveTextContent('stockReportFootnote');
  });

  it('"Productos sin stock" is always counted and, while the table leaves them out, offers to show them', async () => {
    stockAnswer = { ...STOCK, kpis: { ...STOCK.kpis, productCount: 4, productsWithoutStock: 3 } };
    renderView();
    await screen.findByTestId('DynamicStockTable');
    expect(screen.getByTestId('DynamicStockKpis__withoutStockValue')).toHaveTextContent('3');
    expect(screen.getByTestId('DynamicStockKpis__withStockOf')).toHaveTextContent('4');
    fireEvent.click(screen.getByTestId('DynamicStockKpis__showZero'));
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ includeZeroStock: 'true' }));
  });

  it('the drill names the product apart from its reference, lists the newest movement first and opens the whole document with its lines', async () => {
    renderView();
    fireEvent.click(await screen.findByTestId('DynamicStockTable__unitsDrill'));
    await screen.findByTestId('DynamicStockDrill__movements');
    await waitFor(() => expect(screen.getByTestId('DynamicStockDrill__title')).toHaveTextContent('SK-1 · Silla'));
    expect(screen.getByTestId('DynamicStockDrill__eyebrow')).toHaveTextContent('stockReportDrillEyebrow');
    await waitFor(() => expect(screen.getAllByTestId('DynamicStockDrill__row')).toHaveLength(1));
    fireEvent.click(screen.getByTestId('DynamicStockDrill__row'));
    await waitFor(() => expect(screen.getAllByTestId('DynamicStockDrill__docLine')).toHaveLength(2));
    expect(screen.getByTestId('DynamicStockDrill__docTitle')).toHaveTextContent('Albarán de entrada GR-1');
    expect(screen.getByTestId('DynamicStockDrill__related')).toHaveTextContent('Factura de compra FC-7');
    expect(screen.getByTestId('DynamicStockDrill__docTotal')).toBeInTheDocument();
    const call = apiFetchMock.mock.calls.find(([url]) => url.endsWith('/inventory-stock-document/query'));
    expect(bodyOf(call).params).toMatchObject({ orgId: 'O1', sourceTable: 'M_InOut', docId: 'DOC1' });
  });

  it.each([
    ['CO', 'status-tag--success'],
    ['VO', 'status-tag--destructive'],
  ])('the source document status %s is toned by its code, not always green', async (code, toneClass) => {
    documentAnswer = { ...DOCUMENT, rows: DOCUMENT.rows.map((r) => ({ ...r, status_code: code, status_name: `name-${code}` })) };
    renderView();
    fireEvent.click(await screen.findByTestId('DynamicStockTable__unitsDrill'));
    await screen.findByTestId('DynamicStockDrill__movements');
    await waitFor(() => expect(screen.getAllByTestId('DynamicStockDrill__row')).toHaveLength(1));
    fireEvent.click(screen.getByTestId('DynamicStockDrill__row'));
    const tag = await screen.findByTestId('DynamicStockDrill__docStatus');
    expect(tag).toHaveTextContent(`name-${code}`);
    expect(tag).toHaveClass(toneClass);
  });

  it('the value header names the currency symbol of the report, and a zero change reads "—" in Var. % like in Var.', async () => {
    stockAnswer = { ...STOCK, kpis: { ...STOCK.kpis, currency: 'EUR' } };
    renderView();
    await screen.findByTestId('DynamicStockTable');
    expect(screen.getByTestId('DynamicStockTable__sort-value')).toHaveTextContent('stockReportValueCurrency:€');
    stockAnswer = { ...stockAnswer, compare: true, rows: stockAnswer.rows.map((r) => ({ ...r, qty_ref: 5, value_ref: 50, qtyVariation: 0, valueVariation: 0, qtyVariationPct: 0, valueVariationPct: 0 })) };
    fireEvent.change(screen.getByTestId('DynamicReportPanel__compare'), { target: { value: 'previous-month' } });
    await waitFor(() => expect(screen.getAllByTestId('DynamicStockTable__valueVariationPct').length).toBeGreaterThan(0));
    const pct = screen.getAllByTestId('DynamicStockTable__valueVariationPct')[0];
    expect(pct.textContent).toBe('—'); // Var. shows "—" for no change, so Var. % does too (not "0,0 %")
    expect(screen.getAllByTestId('DynamicStockTable__valueVariation')[0].textContent).toBe('—');
    expect(screen.getByTestId('DynamicStockTable__value-var')).toHaveTextContent('stockReportVariationValue:€');
  });

  it('the drill header is the crumbs only: the product is named once in the sheet header, and again as the body title like the prototype', async () => {
    renderView();
    fireEvent.click(await screen.findByTestId('DynamicStockTable__unitsDrill'));
    await screen.findByTestId('DynamicStockDrill__movements');
    expect(screen.getByTestId('SheetTitle__stockDrill')).toHaveClass('sr-only');
  });

  it('a custom comparison date after the stock date is brought back to it with a hint, also when the stock date moves before it', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    fireEvent.change(screen.getByTestId('DynamicReportPanel__compare'), { target: { value: 'custom' } });
    fireEvent.click(await screen.findByTestId('DynamicReportPanel__expand')); // the comparison folded the panel
    const input = await screen.findByTestId('DynamicReportPanel__compareDate');
    expect(screen.queryByTestId('DynamicReportPanel__compareHint')).toBeNull();
    fireEvent.change(input, { target: { value: '2026-11-20' } }); // after the stock date (15/11)
    await waitFor(() => expect(screen.getByTestId('DynamicReportPanel__compareDate')).toHaveValue('2026-11-15'));
    expect(screen.getByTestId('DynamicReportPanel__compareHint')).toHaveTextContent('stockReportCompareClamped');
    fireEvent.change(screen.getByTestId('DynamicReportPanel__compareDate'), { target: { value: '2026-11-01' } });
    await waitFor(() => expect(screen.queryByTestId('DynamicReportPanel__compareHint')).toBeNull());
    fireEvent.change(screen.getByTestId('DynamicReportPanel__dateTo'), { target: { value: '2026-10-20' } }); // the stock date moves before it
    await waitFor(() => expect(screen.getByTestId('DynamicReportPanel__compareDate')).toHaveValue('2026-10-20'));
    expect(screen.getByTestId('DynamicReportPanel__compareHint')).toBeInTheDocument();
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ dateTo: '2026-10-20', compareDate: '2026-10-20' }));
  });

  it('the drill names the types like the product Movements tab, and a transfer is "Movimiento entre almacenes", never the AD name', async () => {
    const transfer = { transaction_id: 'T2', movement_date: '2026-03-02', doc_type_name: 'Mover desde', doc_kind: '', document_no: 'MV-7', bpartner_name: '', warehouse_name: 'Almacén 1', qty_in: 0, qty_out: 2, qty: -2, running_qty: 3, unit_cost: 10, source_table: 'M_Movement', source_doc_id: 'MOV1' };
    movementsAnswer = { ...MOVEMENTS, rows: [...MOVEMENTS.rows, transfer] };
    renderView();
    fireEvent.click(await screen.findByTestId('DynamicStockTable__unitsDrill'));
    await waitFor(() => expect(screen.getAllByTestId('DynamicStockDrill__row')).toHaveLength(2));
    expect(screen.getByTestId('DynamicStockDrill__kind-vendor-receipt')).toHaveTextContent('productMovementsTypeVendorReceipt');
    expect(screen.getByTestId('DynamicStockDrill__kind-transfer')).toHaveTextContent('productMovementsTypeTransfer');
    expect(screen.queryByText('Mover desde')).toBeNull();
    fireEvent.click(screen.getAllByTestId('DynamicStockDrill__row')[0]); // newest first: the transfer
    await screen.findByTestId('DynamicStockDrill__document');
    expect(screen.getByTestId('DynamicStockDrill__crumb-document')).toHaveTextContent('stockReportDocKindMovement MV-7');
  });

  it('a refused date shows its own translated error line, not the generic one', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    for (const [code, key] of [['INVALID_DATE', 'reportErrorInvalidDate'], ['FUTURE_DATE', 'reportErrorFutureDate']]) {
      apiFetchMock.mockImplementation((url) => (url.endsWith('/query') && !/inventory-stock-(movements|document)/.test(url)
        ? Promise.resolve({ ok: false, status: 400, json: () => Promise.resolve({ error: code, code }) })
        : route(url)));
      fireEvent.change(screen.getByTestId('DynamicReportPanel__dateTo'), { target: { value: code === 'INVALID_DATE' ? '2026-03-01' : '2026-03-02' } });
      await waitFor(() => expect(screen.getByTestId('DynamicReportView__error')).toHaveTextContent(key));
    }
  });

  // ETP-6942: `_viewer: 'classic'` in the params would print the old layout instead of what the screen shows.
  it('an export names the rows on screen and never the classic viewer', async () => {
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:x');
    globalThis.URL.revokeObjectURL = vi.fn();
    apiFetchMock.mockImplementation((url) => (url.endsWith('/render') ? Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(new Blob(['x'])) }) : route(url)));
    renderView();
    await screen.findByTestId('DynamicStockTable');
    fireEvent.click(screen.getByTestId('DynamicReportView__export-pdf'));
    await waitFor(() => expect(globalThis.URL.createObjectURL).toHaveBeenCalled());
    const body = bodyOf(apiFetchMock.mock.calls.find(([url]) => url.endsWith('/render')));
    expect(body.params.visibleNodeIds).toBe('warehouse:W1,warehouse:W1|item:W1:P1');
    expect(body.params).not.toHaveProperty('_viewer');
  });

  it('on a phone the Concepto column scrolls with the table (sticky only from sm up) so the figures stay reachable', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    const head = screen.getByTestId('DynamicStockTable__sort-name').closest('th');
    expect(head.className).toMatch(/(^|\s)sm:sticky(\s|$)/);
    expect(head.className).not.toMatch(/(^|\s)sticky(\s|$)/);
    expect(head.className).toMatch(/(^|\s)min-w-\[10rem\](\s|$)/);
    for (const cell of screen.getAllByTestId('DynamicStockTable__name').map((n) => n.closest('td'))) expect(cell.className).not.toMatch(/(^|\s)sticky(\s|$)/);
  });

  it('a change that shows as 0,0 % has no arrow', async () => {
    stockAnswer = { ...STOCK, compare: true, rows: STOCK.rows.map((r) => ({ ...r, qty_ref: 5, value_ref: 49.99, qtyVariation: 0, valueVariation: 0.01, qtyVariationPct: 0, valueVariationPct: 0.02 })) };
    renderView({ search: '?compare=previous-month' });
    await waitFor(() => expect(screen.getAllByTestId('DynamicStockTable__valueVariationPct').length).toBeGreaterThan(0));
    expect(screen.getAllByTestId('DynamicStockTable__valueVariationPct')[0].textContent).toBe('0,0 %');
  });

  it('a link with a compared date after the stock date is clamped like the panel, with the hint, and the URL is normalised', async () => {
    const onSearchChange = vi.fn();
    renderView({ search: '?dateTo=2026-11-10&compare=custom&compareDate=2026-12-31', onSearchChange });
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ dateTo: '2026-11-10', compareDate: '2026-11-10' }));
    fireEvent.click(await screen.findByTestId('DynamicReportPanel__expand')); // the link's comparison folds the panel
    expect(await screen.findByTestId('DynamicReportPanel__compareHint')).toHaveTextContent('stockReportCompareClamped');
    await waitFor(() => expect(onSearchChange.mock.calls.some(([q]) => String(q).includes('compareDate=2026-11-10') && !String(q).includes('2026-12-31'))).toBe(true));
  });

  it('choosing categories drops the selected products they do not offer, with their names', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    fireEvent.click(screen.getByTestId('DynamicReportPanel__M_Product_ID'));
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ M_Product_ID: 'W1' }));
    productsOffered = []; // the picker offers none of the selected products inside the new categories
    fireEvent.click(screen.getByTestId('DynamicReportPanel__M_Product_Category_ID'));
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ M_Product_Category_ID: 'W1', M_Product_ID: '' }));
    expect(JSON.parse(screen.getByTestId('DynamicReportPanel__M_Product_ID').dataset.items)).toEqual([]); // its picked rows go too
    const lookup = apiFetchMock.mock.calls.map(([url]) => url).find((u) => u.includes('/report-selectors/product-stockable?ids=W1&categoryIds=W1'));
    expect(lookup).toBeTruthy();
  });

  // ETP-6711 — the drill panel is a resizable right sheet; the contract's `layout.drillWidth` is the width it opens at.
  it.each([
    ['the panel\'s own width without a contract width', undefined, undefined],
    ['the contract width when it declares one', 720, 720],
  ])('the stock drill panel opens resizable and remembered, at %s', async (_name, drillWidth, expected) => {
    renderView({ report: { ...REPORT, layout: { ...REPORT.layout, drillWidth } } });
    fireEvent.click(await screen.findByTestId('DynamicStockTable__unitsDrill'));
    await screen.findByTestId('DynamicStockDrill__movements');
    const props = sheetContentProps.mock.calls.map(([p]) => p).findLast((p) => p['data-testid'] === 'DynamicStockDrillPanel');
    expect(props).toMatchObject({ side: 'right', resizable: true, storageKey: 'stock-drill', resizeLabel: 'resizePanel' });
    expect(props.defaultWidth).toBe(expected);
  });

  // ETP-6711 — products that never had a stock movement.
  const NO_HISTORY_NOTE = 'Nunca tuvieron entradas ni salidas en ningún almacén';
  const noHistoryAnswer = (over = {}) => ({
    ...STOCK,
    rows: [
      group({ node_id: 'warehouse:__no_history__', id: '__no_history__', name: 'Sin historial de stock', qty: 0, value: null, noHistory: true, note: NO_HISTORY_NOTE }),
      item({ node_id: 'warehouse:__no_history__|item::P3', parentId: 'warehouse:__no_history__', warehouse_id: '', warehouse_name: '', product_id: 'P3', product_value: 'SK-3', product_name: 'Sofá', name: 'Sofá', qty: 0, value: null, unit_cost: null, noHistory: true }),
    ],
    kpis: { ...STOCK.kpis, productCount: 1, productsWithStock: 0, productsWithoutStock: 1, productsNoHistory: 1 },
    ...over,
  });

  // The "Sin stock" tag, the drill link and the figures of the other tests all assume a product that moved; this one is the other branch.
  it.each([
    ['without a cost', false, null],
    ['without a cost, comparing', true, null],
    ['with a cost', false, 10],
    ['with a cost, comparing', true, 10],
  ])('a no-history product %s wears the no-history tag, its group shows the note and the quantity opens no drill', async (_name, compare, cost) => {
    const value = cost === null ? null : 0;
    const base = noHistoryAnswer();
    const costed = base.rows.map((r) => ({ ...r, value, ...(r.type === 'item' && { unit_cost: cost }) }));
    stockAnswer = noHistoryAnswer({
      rows: compare
        ? costed.map((r) => ({ ...r, qty_ref: 0, value_ref: value, qtyVariation: 0, valueVariation: value, ...(r.type === 'item' && { unit_cost_ref: cost }) }))
        : costed,
      compare,
    });
    renderView(compare ? { search: '?compare=previous-month' } : {});
    await screen.findByTestId('DynamicStockTable');
    await waitFor(() => expect(screen.getAllByTestId('DynamicStockTable__row')).toHaveLength(2));
    expect(screen.getByTestId('DynamicStockTable__noHistory')).toHaveTextContent('stockReportNoHistory');
    expect(screen.queryByTestId('DynamicStockTable__noStock')).toBeNull();
    expect(screen.getByTestId('DynamicStockTable__note')).toHaveTextContent(NO_HISTORY_NOTE);
    // Scope to the group and item rows: the Total row renders cells with the same test ids.
    const [groupRow, itemRow] = screen.getAllByTestId('DynamicStockTable__row');
    const textOf = (row, id) => within(row).getByTestId(`DynamicStockTable__${id}`).textContent.trim();
    // The value cell has no test id of its own without a drill: last column, or first of the four compared ones.
    const valueOf = (row) => [...row.querySelectorAll('td')].at(compare ? -4 : -1).textContent.trim();
    for (const row of [groupRow, itemRow]) {
      expect(valueOf(row)).toBe(cost === null ? '—' : formatCurrency(null, 0));
      if (!compare) continue;
      expect(textOf(row, 'valueRef')).toBe(cost === null ? '—' : formatCurrency(null, 0));
      // No change, or nothing to compare: "—" either way, and no percentage over a 0 or missing base.
      expect(textOf(row, 'valueVariation')).toBe('—');
      expect(textOf(row, 'valueVariationPct')).toBe('—');
    }
    for (const id of ['avgCost', ...(compare ? ['avgCostRef'] : [])]) {
      expect(textOf(itemRow, id)).toBe(cost === null ? '—' : formatCurrency(null, cost)); // a group has no cost
    }
    expect(screen.queryByTestId('DynamicStockTable__unitsDrill')).toBeNull();
  });

  // ETP-6711 — an "Almacén" column after Concepto unless a grouping level is the warehouse; one item per warehouse x product, whatever the grouping.
  const WAREHOUSE_ROWS = [
    group({ node_id: 'category:C1', id: 'C1', groupType: 'category', name: 'Muebles', qty: 8, value: 80, childCount: 3, itemCount: 3 }),
    item({ node_id: 'category:C1|item:W1:P1', parentId: 'category:C1', qty: 5, value: 50 }),
    item({ node_id: 'category:C1|item:W2:P1', parentId: 'category:C1', warehouse_id: 'W2', warehouse_name: 'Almacén 2', qty: 3, value: 30 }),
    item({ node_id: 'category:C1|item::P3', parentId: 'category:C1', warehouse_id: '', warehouse_name: '', product_id: 'P3', product_value: 'SK-3', product_name: 'Sofá', name: 'Sofá', qty: 0, value: null, unit_cost: null, noHistory: true }),
  ];
  it.each([
    ['grouped by category', 'category', 'none', true],
    ['not grouped', 'none', 'none', true],
    ['category then product', 'category', 'product', true],
    ['grouped by warehouse', 'warehouse', 'none', false],
    ['category then warehouse', 'category', 'warehouse', false],
  ])('the Almacén column (%s) is %s: shown unless the grouping has a warehouse level; items name their warehouse, groups and Total leave it empty, no-history reads "—"', async (_name, groupBy, thenBy, shown) => {
    stockAnswer = { ...STOCK, groupBy, thenBy, rows: WAREHOUSE_ROWS, totals: { ...STOCK.totals, qty: 8, value: 80 } };
    renderView();
    await screen.findByTestId('DynamicStockTable');
    await waitFor(() => expect(screen.getAllByTestId('DynamicStockTable__row')).toHaveLength(4));
    const totalsCell = screen.getByTestId('DynamicStockTable__totals').querySelectorAll('td')[1];
    if (!shown) {
      expect(screen.queryByTestId('DynamicStockTable__warehouseHead')).toBeNull();
      expect(screen.queryAllByTestId('DynamicStockTable__warehouse')).toHaveLength(0);
      expect(totalsCell).toHaveTextContent('8'); // the quantity is the next column: nothing was inserted
      return;
    }
    expect(screen.getByTestId('DynamicStockTable__warehouseHead')).toHaveTextContent('stockReportWarehouse');
    const rows = screen.getAllByTestId('DynamicStockTable__row');
    expect(rows.map((r) => r.querySelector('[data-testid="DynamicStockTable__warehouse"]').textContent)).toEqual(['', 'Almacén 1', 'Almacén 2', '—']);
    expect(totalsCell).toHaveTextContent(/^$/);
    // One row per warehouse x product, each named by its product alone (no "Producto · Almacén"), so the same product shows twice.
    expect(screen.getAllByTestId('DynamicStockTable__name').map((n) => n.textContent)).toEqual(['Muebles', 'Silla', 'Silla', 'Sofá']);
  });

  it('a name is bold and in full ink whatever the row: with stock, without stock, never moved, and the "Sin historial de stock" group title; only the reference stays muted', async () => {
    stockAnswer = {
      ...STOCK,
      rows: [
        group({ node_id: 'warehouse:W1', id: 'W1', name: 'Almacén 1', qty: 5, value: 50, childCount: 2 }),
        item({ node_id: 'warehouse:W1|item:W1:P1', qty: 5, value: 50 }),
        item({ node_id: 'warehouse:W1|item:W1:P2', product_id: 'P2', product_value: 'SK-2', product_name: 'Mesa', name: 'Mesa', qty: 0, value: 0 }),
        ...noHistoryAnswer().rows,
      ],
    };
    renderView();
    await screen.findByTestId('DynamicStockTable');
    await waitFor(() => expect(screen.getAllByTestId('DynamicStockTable__row')).toHaveLength(5));
    const names = screen.getAllByTestId('DynamicStockTable__name');
    expect(names.map((n) => n.textContent)).toEqual(['Almacén 1', 'Silla', 'Mesa', 'Sin historial de stock', 'Sofá']);
    for (const name of names) expect(name).toHaveClass('font-semibold', 'text-foreground');
    for (const sku of screen.getAllByTestId('DynamicStockTable__sku')) expect(sku).toHaveClass('text-muted-foreground');
  });

  // The count is "never moved", not dated: the compared card reads the Ref figure when the answer has it.
  it.each([
    ['0 hides the line', false, { productsNoHistory: 0 }, null],
    ['no comparison reads the plain count', false, { productsNoHistory: 6, productsNoHistoryRef: 4 }, '6'],
    ['a comparison reads the Ref count', true, { productsNoHistory: 6, productsNoHistoryRef: 4 }, '4'],
    ['a comparison without a Ref falls back to the plain count', true, { productsNoHistory: 6 }, '6'],
  ])('the "sin historial" KPI line: %s', async (_name, compare, kpis, expected) => {
    const answer = (extra = {}) => ({ ...STOCK, ...extra, kpis: { ...STOCK.kpis, productCount: 8, productsWithoutStock: 7, ...kpis, ...(compare ? { stockValueRef: 70, unitsRef: 7, productsWithStockRef: 1, productsWithoutStockRef: 7 } : {}) } });
    stockAnswer = answer();
    renderView();
    await screen.findByTestId('DynamicStockKpis__withoutStockValue');
    if (compare) {
      stockAnswer = answer({ compare: true });
      fireEvent.change(screen.getByTestId('DynamicReportPanel__compare'), { target: { value: 'previous-month' } });
      await screen.findByTestId('DynamicStockKpis__withoutStockRef');
    }
    if (expected === null) expect(screen.queryByTestId('DynamicStockKpis__noHistory')).toBeNull();
    else expect(screen.getByTestId('DynamicStockKpis__noHistory')).toHaveTextContent(`stockReportKpiNoHistory:${expected}`);
  });

  it('the Products picker lists the stockable products with "Incluir productos sin stock" off and on', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    expect(screen.getByTestId('DynamicReportPanel__M_Product_ID')).toHaveAttribute('data-selector', 'product-stockable');
    fireEvent.click(screen.getByTestId('DynamicReportPanel__toggle-includeZeroStock'));
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ includeZeroStock: 'true' }));
    expect(screen.getByTestId('DynamicReportPanel__M_Product_ID')).toHaveAttribute('data-selector', 'product-stockable');
  });

  it('a product restored from the link resolves its name through the stockable selector, not the contract\'s product one', async () => {
    renderView({ search: '?M_Product_ID=PR1' });
    await waitFor(() => expect(apiFetchMock.mock.calls.some(([u]) => u.includes('/report-selectors/product-stockable?ids=PR1'))).toBe(true));
    expect(apiFetchMock.mock.calls.map(([u]) => u).filter((u) => u.includes('/report-selectors/product'))).toEqual(['/sws/report-selectors/product-stockable?ids=PR1']);
  });

  it('removing the product chip clears the picked rows with the ids', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    fireEvent.click(screen.getByTestId('DynamicReportPanel__M_Product_ID'));
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ M_Product_ID: 'W1' }));
    expect(JSON.parse(screen.getByTestId('DynamicReportPanel__M_Product_ID').dataset.items)).toHaveLength(1);
    const sent = stockQueries().length;
    fireEvent.click(screen.getByTestId('DynamicReportView__chipRemove-M_Product_ID'));
    await new Promise((r) => { setTimeout(r, 400); }); // past the debounce: a kept answer sends nothing
    expect(stockQueries()).toHaveLength(sent); // back to the opening params: the kept answer
    expect(JSON.parse(screen.getByTestId('DynamicReportPanel__M_Product_ID').dataset.items)).toBeNull();
  });

  it('a product the categories still offer stays selected', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    fireEvent.click(screen.getByTestId('DynamicReportPanel__M_Product_ID'));
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ M_Product_ID: 'W1' }));
    productsOffered = [{ id: 'W1', name: 'Silla' }];
    fireEvent.click(screen.getByTestId('DynamicReportPanel__M_Product_Category_ID'));
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ M_Product_Category_ID: 'W1' }));
    expect(stockQueries().at(-1).M_Product_ID).toBe('W1');
    expect(JSON.parse(screen.getByTestId('DynamicReportPanel__M_Product_ID').dataset.items)).toEqual([{ id: 'W1', name: 'Almacén 1', active: 'N' }]);
  });

  it('a drill with no movements has no "0 movimientos, … haz clic en una fila" footer', async () => {
    movementsAnswer = { ...MOVEMENTS, rows: [] };
    renderView();
    fireEvent.click(await screen.findByTestId('DynamicStockTable__unitsDrill'));
    await screen.findByTestId('DynamicStockDrill__movements');
    expect(await screen.findByTestId('DynamicStockDrill__empty')).toHaveTextContent('stockReportNoMovements');
    expect(screen.queryByTestId('DynamicStockDrill__count')).toBeNull();
  });

  it('the movements table has no partner / detail column', async () => {
    renderView();
    fireEvent.click(await screen.findByTestId('DynamicStockTable__unitsDrill'));
    await screen.findByTestId('DynamicStockDrill__row');
    expect(screen.queryByText('stockReportPartnerDetail')).not.toBeInTheDocument();
    expect(screen.queryByText('Proveedor')).not.toBeInTheDocument();
  });

  it('the movements table has the product Movements tab columns: transaction cost and resulting stock, with the time of the movement', async () => {
    movementsAnswer = { ...MOVEMENTS, rows: [{ ...MOVEMENTS.rows[0], process_date: '2026-03-01T10:30:00+00:00', transaction_cost: 50, running_qty: 5 }] };
    renderView();
    fireEvent.click(await screen.findByTestId('DynamicStockTable__unitsDrill'));
    await screen.findByTestId('DynamicStockDrill__row');
    const heads = [...document.querySelectorAll('[data-testid="TableHead__508f54"]')].map((h) => h.textContent);
    expect(heads.slice(-2)).toEqual(['productMovementsCost', 'productMovementsStockAfter']);
    expect(heads).not.toContain('stockReportBalance');
    expect(heads).not.toContain('stockReportUnitCost');
    expect(screen.getByTestId('DynamicStockDrill__time')).toBeInTheDocument();
    const cells = [...screen.getByTestId('DynamicStockDrill__row').querySelectorAll('td')].map((c) => c.textContent);
    expect(cells.at(-1)).toBe('5');
    expect(cells.at(-2)).toMatch(/50/);
  });

  it('the movements have the same filter bar as the product Movements tab (direction and period), without the warehouse select', async () => {
    renderView();
    fireEvent.click(await screen.findByTestId('DynamicStockTable__unitsDrill'));
    await screen.findByTestId('DynamicStockDrill__row');
    expect(screen.getByTestId('product-movements-direction')).toBeInTheDocument();
    expect(screen.queryByTestId('product-movements-warehouse')).not.toBeInTheDocument();
    // The only movement is a receipt: "Salidas" leaves nothing, "Entradas" keeps it, "Todos" brings it back.
    fireEvent.click(screen.getByText('productMovementsOut'));
    expect(screen.queryAllByTestId('DynamicStockDrill__row')).toHaveLength(0);
    fireEvent.click(screen.getByText('productMovementsIn'));
    expect(screen.getAllByTestId('DynamicStockDrill__row')).toHaveLength(1);
    fireEvent.click(screen.getByText('all'));
    expect(screen.getAllByTestId('DynamicStockDrill__row')).toHaveLength(1);
  });

  // ETP-6711 — the date filter narrows the cards, their labels and the header period, not only the table; the direction only the table.
  const openDrill = async (props) => {
    renderView(props);
    fireEvent.click(await screen.findByTestId('DynamicStockTable__unitsDrill'));
    await screen.findByTestId('DynamicStockDrill__opening');
  };
  const pickRange = (preset) => {
    fireEvent.click(screen.getByTestId('CalendarDays__482ed1').closest('button'));
    fireEvent.click(screen.getByRole('button', { name: preset }));
  };
  const cardTexts = () => ['opening', 'ins', 'outs', 'closing'].map((id) => screen.getByTestId(`DynamicStockDrill__${id}`).textContent);

  it('a date range moves the cards, their labels and the header period, and hides the closing check; the direction leaves the cards alone', async () => {
    movementsAnswer = {
      ...MOVEMENTS,
      openingRows: [{ opening_qty: 10 }],
      rows: [
        { ...MOVEMENTS.rows[0], movement_date: '2026-11-05', qty_in: 5, qty_out: 0, running_qty: 15 },
        { ...MOVEMENTS.rows[0], transaction_id: 'T2', movement_date: '2026-11-12', qty_in: 0, qty_out: 2, qty: -2, running_qty: 13 },
      ],
    };
    await openDrill({ search: '?compare=previous-month' });
    const meta = () => screen.getByTestId('DynamicStockDrill__meta');
    expect(meta()).toHaveTextContent('stockReportDrillPeriod:01/11/2026,15/11/2026stockReportDrillSince');
    expect(screen.getByTestId('DynamicStockDrill__closingCheck')).toBeInTheDocument();
    pickRange('dateRangeLast7Days'); // 09/11 to 15/11: the movement of the 5th moves into the opening
    expect(cardTexts()).toEqual([expect.stringContaining('15'), expect.stringContaining('0'), expect.stringContaining('−2'), expect.stringContaining('13')]);
    const labelOf = (id) => screen.getByTestId(`DynamicStockDrill__${id}`).parentElement.querySelector('dt');
    expect(labelOf('opening')).toHaveTextContent('stockReportStockAt:08/11/2026');
    expect(labelOf('closing')).toHaveTextContent('stockReportStockAt:15/11/2026');
    expect(meta()).toHaveTextContent('stockReportDrillPeriod:09/11/2026,15/11/2026');
    expect(meta()).not.toHaveTextContent('stockReportDrillSince'); // the range starts after the comparison date
    expect(screen.queryByTestId('DynamicStockDrill__closingCheck')).toBeNull();
    const cards = cardTexts();
    fireEvent.click(screen.getByText('productMovementsIn')); // the only movement in range is an issue
    expect(screen.queryAllByTestId('DynamicStockDrill__row')).toHaveLength(0);
    expect(cardTexts()).toEqual(cards);
  });

  it('a date range outside the loaded period reads "—" in the stock cards and says which period is loaded', async () => {
    await openDrill({ search: '?dateTo=2026-02-10' });
    expect(screen.queryByTestId('DynamicStockDrill__rangeOutside')).toBeNull();
    pickRange('dateRangeLast7Days'); // November 2026, after the period
    expect(screen.getByTestId('DynamicStockDrill__rangeOutside')).toHaveTextContent('stockReportRangeOutsidePeriod:01/01/2026,10/02/2026');
    for (const id of ['opening', 'ins', 'outs', 'closing']) expect(screen.getByTestId(`DynamicStockDrill__${id}`)).toHaveTextContent('—');
    expect(screen.queryByTestId('DynamicStockDrill__closingCheck')).toBeNull();
    expect(screen.queryAllByTestId('DynamicStockDrill__row')).toHaveLength(0);
  });

  // CP-36: a period with receipts only has no outs — a neutral "0", not a red "−0".
  it('a movement total of zero is a plain neutral "0" while a real total keeps its sign and colour', async () => {
    renderView();
    fireEvent.click(await screen.findByTestId('DynamicStockTable__unitsDrill'));
    await screen.findByTestId('DynamicStockDrill__movements');
    await waitFor(() => expect(screen.getByTestId('DynamicStockDrill__ins')).toHaveTextContent('+5'));
    expect(screen.getByTestId('DynamicStockDrill__ins')).toHaveClass('text-status-success-foreground');
    const outs = screen.getByTestId('DynamicStockDrill__outs');
    expect(outs).toHaveTextContent(/^0$/);
    expect(outs).not.toHaveClass('text-destructive');
  });

  it('"Agotado" only for stock at the compared date and exactly none now: 30 to 0 is, 30 to -10 shows the ordinary change', async () => {
    const cmp = { qty_ref: 30, value_ref: 300 };
    stockAnswer = {
      ...STOCK, compare: true,
      rows: [
        STOCK.rows[0],
        item({ node_id: 'warehouse:W1|item:W1:P1', product_id: 'P1', name: 'Silla', qty: 0, value: 0, soldOut: true, qtyVariation: -30, valueVariation: -300, ...cmp }),
        item({ node_id: 'warehouse:W1|item:W1:P2', product_id: 'P2', product_value: 'SK-2', product_name: 'Mesa', name: 'Mesa', qty: -10, value: -100, soldOut: false, qtyVariation: -40, valueVariation: -400, qtyVariationPct: -133.3, valueVariationPct: -133.3, ...cmp }),
      ],
    };
    renderView({ search: '?compare=previous-month' });
    await waitFor(() => expect(screen.getAllByTestId('DynamicStockTable__row')).toHaveLength(3));
    const rowOf = (name) => screen.getAllByTestId('DynamicStockTable__name').find((n) => n.textContent === name).closest('tr');
    expect(rowOf('Silla').querySelector('[data-testid="DynamicStockTable__soldOut"]')).not.toBeNull();
    expect(rowOf('Silla').querySelector('[data-testid="DynamicStockTable__noStock"]')).toBeNull();
    expect(rowOf('Mesa').querySelector('[data-testid="DynamicStockTable__soldOut"]')).toBeNull();
    expect(rowOf('Mesa').querySelector('[data-testid="DynamicStockTable__noStock"]')).toBeNull();
    expect(rowOf('Mesa').querySelector('[data-testid="DynamicStockTable__unitsVariation"]').textContent).toBe('-40');
  });

  // QA 2026-12-04: the headline value keeps the currency's decimals; the footer of the drill counts what is shown.
  describe('QA fixes', () => {
    it('the stock value card, its compared value and its delta keep the cents: 37,50 is not "38"', async () => {
      stockAnswer = { ...STOCK, kpis: { ...STOCK.kpis, stockValue: 37.5, currency: 'EUR' } };
      renderView();
      await screen.findByTestId('DynamicStockTable');
      expect(screen.getByTestId('DynamicStockKpis__stockValueValue').textContent).toMatch(/37[.,]50/);
      stockAnswer = { ...STOCK, compare: true, kpis: { ...STOCK.kpis, stockValue: 37.5, stockValueRef: 40.25, currency: 'EUR' }, rows: STOCK.rows.map((r) => ({ ...r, qty_ref: 7, value_ref: 70, qtyVariation: -2, valueVariation: -20 })) };
      fireEvent.change(screen.getByTestId('DynamicReportPanel__compare'), { target: { value: 'previous-month' } });
      await screen.findByTestId('DynamicStockKpis__stockValueRef');
      expect(screen.getByTestId('DynamicStockKpis__stockValueRef').textContent).toMatch(/40[.,]25/);
      expect(screen.getByTestId('DynamicStockKpis__stockValueDelta').textContent).toMatch(/2[.,]75/);
      expect(screen.getByTestId('DynamicStockKpis__stockValueValue').textContent).not.toMatch(/\b38\b/);
    });

    it('a figure that is not a zero change keeps its % and its arrow (only the zero change became "—")', async () => {
      stockAnswer = { ...STOCK, compare: true, rows: STOCK.rows.map((r) => ({ ...r, qty_ref: 7, value_ref: 70, qtyVariation: -2, valueVariation: -20, qtyVariationPct: -28.6, valueVariationPct: -28.6 })) };
      renderView({ search: '?compare=previous-month' });
      await waitFor(() => expect(screen.getAllByTestId('DynamicStockTable__valueVariationPct').length).toBeGreaterThan(0));
      expect(screen.getAllByTestId('DynamicStockTable__valueVariationPct')[0].textContent).toBe('▼ 28,6 %');
    });

    it('with units as the only measure a zero change is "—" in Var. % too', async () => {
      stockAnswer = { ...STOCK, compare: true, rows: STOCK.rows.map((r) => ({ ...r, qty_ref: 5, value_ref: 50, qtyVariation: 0, valueVariation: 0, qtyVariationPct: 0, valueVariationPct: 0 })) };
      renderView({ search: '?compare=previous-month&measure=units' });
      await waitFor(() => expect(screen.getAllByTestId('DynamicStockTable__unitsVariationPct').length).toBeGreaterThan(0));
      expect(screen.getAllByTestId('DynamicStockTable__unitsVariationPct')[0].textContent).toBe('—');
    });

    const MANY = {
      ...MOVEMENTS,
      rows: [
        ...MOVEMENTS.rows,
        { ...MOVEMENTS.rows[0], transaction_id: 'T2', movement_date: '2026-03-02', doc_type_name: 'Albarán de salida', doc_kind: 'goods-shipment', document_no: 'GS-1', qty_in: 0, qty_out: 2, running_qty: 3, qty: -2, source_doc_id: 'DOC2' },
        { ...MOVEMENTS.rows[0], transaction_id: 'T3', movement_date: '2026-03-03', document_no: 'GR-2', qty_in: 1, running_qty: 4, qty: 1, source_doc_id: 'DOC3' },
      ],
    };

    it('the drill footer counts the movements, and with the direction filter on it says how many are shown out of all', async () => {
      movementsAnswer = MANY;
      renderView();
      fireEvent.click(await screen.findByTestId('DynamicStockTable__unitsDrill'));
      await waitFor(() => expect(screen.getAllByTestId('DynamicStockDrill__row')).toHaveLength(3));
      expect(screen.getByTestId('DynamicStockDrill__count')).toHaveTextContent('stockReportMovementsCountMany:3');
      fireEvent.click(screen.getByText('productMovementsIn'));
      await waitFor(() => expect(screen.getAllByTestId('DynamicStockDrill__row')).toHaveLength(2));
      expect(screen.getByTestId('DynamicStockDrill__count')).toHaveTextContent('stockReportMovementsCountFiltered:2,3');
      fireEvent.click(screen.getByText('productMovementsOut'));
      await waitFor(() => expect(screen.getAllByTestId('DynamicStockDrill__row')).toHaveLength(1));
      expect(screen.getByTestId('DynamicStockDrill__count')).toHaveTextContent('stockReportMovementsCountFiltered:1,3');
    });
  });

  // CP-27: the cost column is "Coste" and a product with no stock still shows what it costs; CP-34: with a comparison it shows at both dates.
  describe('cost column', () => {
    const rowOf = (id) => screen.getAllByTestId('DynamicStockTable__row').find((r) => r.dataset.nodeId === id);
    const costOf = (id) => rowOf(id).querySelector('[data-testid="DynamicStockTable__avgCost"]');
    const ZERO = {
      ...STOCK,
      rows: [
        group({ node_id: 'warehouse:W1', id: 'W1', name: 'Almacén 1', qty: 5, value: 50, childCount: 3 }),
        item({ node_id: 'warehouse:W1|item:W1:P1', qty: 5, value: 50, unit_cost: 10 }),
        item({ node_id: 'warehouse:W1|item:W1:P2', product_id: 'P2', product_value: 'SK-2', product_name: 'Mesa', name: 'Mesa', qty: 0, value: 0, unit_cost: 12.5 }),
        item({ node_id: 'warehouse:W1|item:W1:P3', product_id: 'P3', product_value: 'SK-3', product_name: 'Banco', name: 'Banco', qty: 0, value: null, unit_cost: null }),
      ],
    };

    it('a zero-stock product shows its cost, one with no cost shows "—", a group stays blank, and the value of the zero-stock one is 0', async () => {
      stockAnswer = ZERO;
      renderView();
      await screen.findByTestId('DynamicStockTable');
      expect(costOf('warehouse:W1|item:W1:P1').textContent).toMatch(/10/);
      expect(costOf('warehouse:W1|item:W1:P2').textContent).toMatch(/12[.,]5/);
      expect(costOf('warehouse:W1|item:W1:P3')).toHaveTextContent('—');
      expect(costOf('warehouse:W1')).toHaveTextContent(/^$/);
      expect(rowOf('warehouse:W1|item:W1:P2').querySelector('[data-testid="DynamicStockTable__noStock"]')).not.toBeNull();
      // Value rule: quantity 0 with a cost is 0,00; quantity 0 with no cost has no value to show, "—" (value null), both through formatCurrency.
      const valueOf = (id) => [...rowOf(id).querySelectorAll('td')].at(-1);
      expect(valueOf('warehouse:W1|item:W1:P2').textContent.trim()).toBe(formatCurrency(null, 0));
      expect(valueOf('warehouse:W1|item:W1:P3')).toHaveTextContent(/^—$/);
    });

    it('the cost column stays hidden with a single measure (quantity alone, value alone)', async () => {
      stockAnswer = ZERO;
      renderView();
      await screen.findByTestId('DynamicStockTable');
      fireEvent.change(screen.getByTestId('DynamicReportPanel__measure'), { target: { value: 'units' } });
      await waitFor(() => expect(screen.queryByTestId('DynamicStockTable__avgCostHead')).toBeNull());
      fireEvent.change(screen.getByTestId('DynamicReportPanel__measure'), { target: { value: 'value' } });
      await waitFor(() => expect(screen.queryByTestId('DynamicStockTable__sort-qty')).toBeNull());
      expect(screen.queryByTestId('DynamicStockTable__avgCostHead')).toBeNull();
      expect(screen.queryAllByTestId('DynamicStockTable__avgCost')).toHaveLength(0);
      expect(screen.queryAllByTestId('DynamicStockTable__avgCostRef')).toHaveLength(0);
    });

    it('with a comparison and "Cantidad, unidad y valor" the cost shows at both dates; a group and the total leave both blank; without a comparison there is only one', async () => {
      const compared = (r) => ({ ...r, qty_ref: 7, value_ref: 70, qtyVariation: -2, valueVariation: -20, qtyVariationPct: -28.6, valueVariationPct: -28.6 });
      stockAnswer = {
        ...ZERO,
        compare: true,
        rows: ZERO.rows.map((r) => compared(r.type === 'item' && r.product_id === 'P1' ? { ...r, unit_cost: 10, unit_cost_ref: 8.5 } : r)),
        totals: compared({ ...ZERO.totals, qty: 5, value: 50 }),
      };
      renderView({ search: '?compare=previous-month' });
      await waitFor(() => expect(screen.getAllByTestId('DynamicStockTable__avgCostRef').length).toBeGreaterThan(0));
      const refOf = (id) => rowOf(id).querySelector('[data-testid="DynamicStockTable__avgCostRef"]');
      expect(costOf('warehouse:W1|item:W1:P1').textContent).toMatch(/10/);
      expect(refOf('warehouse:W1|item:W1:P1').textContent).toMatch(/8[.,]5/);
      expect(refOf('warehouse:W1|item:W1:P3')).toHaveTextContent('—'); // no cost at the compared date either
      for (const cell of [costOf('warehouse:W1'), refOf('warehouse:W1')]) expect(cell).toHaveTextContent(/^$/);
      const totals = screen.getByTestId('DynamicStockTable__totals');
      for (const id of ['avgCost', 'avgCostRef']) expect(totals.querySelector(`[data-testid="DynamicStockTable__${id}"]`)).toHaveTextContent(/^$/);
      expect(screen.getByTestId('DynamicStockTable__cost-cur')).toBeInTheDocument();
    });

    it('with a comparison and the value alone (or the quantity alone) there is no cost column', async () => {
      stockAnswer = { ...ZERO, compare: true, rows: ZERO.rows.map((r) => ({ ...r, qty_ref: 7, value_ref: 70, qtyVariation: -2, valueVariation: -20, qtyVariationPct: -28.6, valueVariationPct: -28.6 })) };
      renderView({ search: '?compare=previous-month&measure=value' });
      await screen.findByTestId('DynamicStockTable');
      expect(screen.queryByTestId('DynamicStockTable__avgCostHead')).toBeNull();
      expect(screen.queryAllByTestId('DynamicStockTable__avgCostRef')).toHaveLength(0);
    });
  });

  // CP-26: the quantity is never summed across units of measure; each row names its unit, a mixed group shows "—".
  describe('unit of measure', () => {
    // Almacén 1 mixes units and kg (3.723 + 2,5), Almacén 2 only units; the value (in money) always sums.
    const MIXED = {
      ...STOCK,
      rows: [
        group({ node_id: 'warehouse:W1', id: 'W1', name: 'Almacén 1', qty: 3725.5, value: 3748, uom: null, childCount: 2 }),
        item({ node_id: 'warehouse:W1|item:W1:P1', qty: 3723, value: 3723, uom: 'Ud' }),
        item({ node_id: 'warehouse:W1|item:W1:P2', product_id: 'P2', product_value: 'SK-2', product_name: 'Queso', name: 'Queso', qty: 2.5, value: 25, uom: 'Kg' }),
        group({ node_id: 'warehouse:W2', id: 'W2', name: 'Almacén 2', qty: 15, value: 20, uom: 'Ud' }),
        item({ node_id: 'warehouse:W2|item:W2:P3', warehouse_id: 'W2', parentId: 'warehouse:W2', product_id: 'P3', product_value: 'SK-3', product_name: 'Agua', name: 'Agua', qty: 15, value: 20, uom: 'Ud' }),
      ],
      totals: { qty: 3740.5, value: 3768, qty_ref: null, value_ref: null, uom: null },
      kpis: { ...STOCK.kpis, stockValue: 3768, units: 3740.5, productCount: 3, productsWithStock: 3 },
    };
    const rowOf = (id) => screen.getAllByTestId('DynamicStockTable__row').find((r) => r.dataset.nodeId === id);
    const cell = (row, testId) => row.querySelector(`[data-testid="${testId}"]`);

    it('the quantity column is "Cantidad" and the unit of each product follows it; there is no Unidades card', async () => {
      stockAnswer = MIXED;
      renderView();
      await screen.findByTestId('DynamicStockTable');
      expect(screen.getByTestId('DynamicStockTable__sort-qty')).toHaveTextContent('stockReportQuantity');
      expect(screen.getByTestId('DynamicStockTable__uomHead')).toHaveTextContent('stockReportUom');
      expect(screen.queryByTestId('DynamicStockKpis__units')).toBeNull();
      expect(cell(rowOf('warehouse:W1|item:W1:P1'), 'DynamicStockTable__uom')).toHaveTextContent('Ud');
      expect(cell(rowOf('warehouse:W1|item:W1:P2'), 'DynamicStockTable__uom')).toHaveTextContent('Kg');
    });

    it('a group whose items share one unit shows its quantity and that unit', async () => {
      stockAnswer = MIXED;
      renderView();
      await screen.findByTestId('DynamicStockTable');
      const w2 = rowOf('warehouse:W2');
      expect(cell(w2, 'DynamicStockTable__unitsDrill') ?? w2.querySelectorAll('td')[1]).toHaveTextContent('15');
      expect(cell(w2, 'DynamicStockTable__uom')).toHaveTextContent('Ud');
      expect(cell(w2, 'DynamicStockTable__unitsMixed')).toBeNull();
    });

    it('a group that mixes units shows "—" instead of the sum and no unit, while its value still sums', async () => {
      stockAnswer = MIXED;
      renderView();
      await screen.findByTestId('DynamicStockTable');
      const w1 = rowOf('warehouse:W1');
      expect(cell(w1, 'DynamicStockTable__unitsMixed')).toHaveTextContent('—');
      expect(cell(w1, 'DynamicStockTable__unitsMixed')).toHaveAttribute('title', 'stockReportMixedUom');
      expect(w1.textContent).not.toMatch(/3[.,]?725/);
      expect(cell(w1, 'DynamicStockTable__uom')).toHaveTextContent(/^$/);
      expect(w1.textContent).toContain('3');
      expect(w1.textContent).toMatch(/3[.,]?748/);
    });

    it('the totals row follows the same rule: "—" when the whole answer mixes units, the sum when it shares one', async () => {
      stockAnswer = MIXED;
      renderView();
      await screen.findByTestId('DynamicStockTable');
      const totals = screen.getByTestId('DynamicStockTable__totals');
      expect(cell(totals, 'DynamicStockTable__unitsMixed')).toHaveTextContent('—');
      expect(totals.textContent).toMatch(/3[.,]?768/);
      cleanup();
      stockAnswer = { ...MIXED, rows: MIXED.rows.filter((r) => !r.node_id.startsWith('warehouse:W1')), totals: { ...MIXED.totals, qty: 15, value: 20, uom: 'Ud' } };
      renderView();
      await waitFor(() => expect(screen.getAllByTestId('DynamicStockTable__row')).toHaveLength(2));
      const shared = screen.getByTestId('DynamicStockTable__totals');
      expect(cell(shared, 'DynamicStockTable__unitsMixed')).toBeNull();
      expect(cell(shared, 'DynamicStockTable__uom')).toHaveTextContent('Ud');
    });

    it('the "Mostrar" options read Cantidad, unidad y valor / Cantidad y unidad / Valor, with the same values as ever', async () => {
      renderView();
      await screen.findByTestId('DynamicStockTable');
      const options = [...screen.getByTestId('DynamicReportPanel__measure').querySelectorAll('option')];
      expect(options.map((o) => [o.value, o.textContent])).toEqual([['both', 'Cantidad, unidad y valor'], ['units', 'Cantidad y unidad'], ['value', 'Valor']]);
    });

    it('with only the quantity shown the unit stays beside it; with only the value shown there is no unit column', async () => {
      stockAnswer = MIXED;
      renderView();
      await screen.findByTestId('DynamicStockTable');
      fireEvent.change(screen.getByTestId('DynamicReportPanel__measure'), { target: { value: 'units' } });
      await waitFor(() => expect(screen.queryByTestId('DynamicStockTable__sort-value')).toBeNull());
      expect(screen.getByTestId('DynamicStockTable__uomHead')).toBeInTheDocument();
      expect(cell(rowOf('warehouse:W1|item:W1:P2'), 'DynamicStockTable__uom')).toHaveTextContent('Kg');
      fireEvent.change(screen.getByTestId('DynamicReportPanel__measure'), { target: { value: 'value' } });
      await waitFor(() => expect(screen.queryByTestId('DynamicStockTable__sort-qty')).toBeNull());
      expect(screen.queryByTestId('DynamicStockTable__uomHead')).toBeNull();
      expect(screen.queryAllByTestId('DynamicStockTable__uom')).toHaveLength(0);
      // The value of the mixed group is there to read.
      expect(rowOf('warehouse:W1').textContent).toMatch(/3[.,]?748/);
    });

    it('with a comparison a mixed group has "—" for the quantity, its reference and its change; the value keeps all of them', async () => {
      stockAnswer = {
        ...MIXED, compare: true,
        rows: MIXED.rows.map((r) => ({ ...r, qty_ref: 7, value_ref: 70, qtyVariation: -2, valueVariation: -20, valueVariationPct: -22.2 })),
        totals: { ...MIXED.totals, qty_ref: 7, value_ref: 70, qtyVariation: -2, valueVariation: -20 },
      };
      renderView({ search: '?compare=previous-month' });
      await waitFor(() => expect(screen.getAllByTestId('DynamicStockTable__unitsVariation').length).toBeGreaterThan(0));
      const w1 = rowOf('warehouse:W1');
      for (const id of ['unitsMixed', 'unitsRef', 'unitsVariation']) expect(cell(w1, `DynamicStockTable__${id}`)).toHaveTextContent('—');
      expect(cell(w1, 'DynamicStockTable__valueVariation')).toHaveTextContent('-20');
      // A product of the same group keeps its own change, and the group of one unit keeps its figures.
      expect(cell(rowOf('warehouse:W1|item:W1:P2'), 'DynamicStockTable__unitsVariation')).toHaveTextContent('-2');
      expect(cell(rowOf('warehouse:W2'), 'DynamicStockTable__unitsVariation')).toHaveTextContent('-2');
      expect(cell(screen.getByTestId('DynamicStockTable__totals'), 'DynamicStockTable__unitsRef')).toHaveTextContent('—');
    });

    it('a zero-stock product keeps its unit and its "Sin stock" mark', async () => {
      stockAnswer = { ...STOCK, rows: [STOCK.rows[0], item({ node_id: 'warehouse:W1|item:W1:P1', qty: 0, value: 0, uom: 'Kg' })] };
      renderView();
      await screen.findByTestId('DynamicStockTable__noStock');
      expect(cell(rowOf('warehouse:W1|item:W1:P1'), 'DynamicStockTable__uom')).toHaveTextContent('Kg');
    });

    it('an answer whose groups carry no unit at all (an older server) still shows the quantity', async () => {
      stockAnswer = { ...STOCK, rows: STOCK.rows.map(({ uom, ...r }) => r), totals: { qty: 5, value: 50, qty_ref: null, value_ref: null } };
      renderView();
      await screen.findByTestId('DynamicStockTable');
      expect(screen.queryAllByTestId('DynamicStockTable__unitsMixed')).toHaveLength(0);
      expect(screen.getAllByTestId('DynamicStockTable__unitsDrill').length).toBeGreaterThan(0);
    });
  });
});

const eventsNamed = (name) => trackMock.mock.calls.filter(([n]) => n === name).map(([, props]) => props);

describe('DynamicStockView telemetry', () => {
  beforeEach(() => { try { localStorage.clear(); } catch { /* storage not available */ } });
  afterEach(() => { window.innerWidth = 1024; });

  // Each user change of the Stock report emits one report_filter_applied with its KPI filter type.
  it.each([
    ['date', () => fireEvent.change(screen.getByTestId('DynamicReportPanel__dateTo'), { target: { value: '2026-11-10' } })],
    ['warehouse', () => fireEvent.click(screen.getByTestId('DynamicReportPanel__M_Warehouse_ID'))],
    ['category', () => fireEvent.click(screen.getByTestId('DynamicReportPanel__M_Product_Category_ID'))],
    ['product', () => fireEvent.click(screen.getByTestId('DynamicReportPanel__M_Product_ID'))],
    ['grouping', () => fireEvent.change(screen.getByTestId('DynamicReportPanel__groupBy'), { target: { value: 'category' } })],
    ['measure', () => fireEvent.change(screen.getByTestId('DynamicReportPanel__measure'), { target: { value: 'units' } })],
    ['comparison', () => fireEvent.change(screen.getByTestId('DynamicReportPanel__compare'), { target: { value: 'previous-month' } })],
  ])('the %s filter emits report_filter_applied once, typed and named stock_report', async (type, act) => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    await waitFor(() => expect(eventsNamed('report_opened')).toHaveLength(1));
    act();
    await waitFor(() => expect(eventsNamed('report_filter_applied')).toHaveLength(1));
    // Let any later request settle: still exactly one event, with the expected type.
    await new Promise((r) => setTimeout(r, 50));
    expect(eventsNamed('report_filter_applied')).toHaveLength(1);
    expect(eventsNamed('report_filter_applied')[0]).toMatchObject({ type, specName: 'stock_report', outcome: 'success' });
  });

  it('opening on the defaults emits report_opened and no report_filter_applied', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    await waitFor(() => expect(eventsNamed('report_opened')).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(eventsNamed('report_filter_applied')).toHaveLength(0);
  });

  it('"Limpiar filtros" is not a user filter: no report_filter_applied for the reset it causes', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    fireEvent.click(screen.getByTestId('DynamicReportPanel__toggle-includeZeroStock'));
    await waitFor(() => expect(eventsNamed('report_filter_applied')).toHaveLength(1));
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ includeZeroStock: 'true' }));
    trackMock.mockClear();
    const before = stockQueries().length;
    fireEvent.click(screen.getByTestId('DynamicReportPanel__reset'));
    expect(screen.getByTestId('DynamicReportPanel__toggle-includeZeroStock')).not.toBeChecked();
    await new Promise((r) => { setTimeout(r, 400); }); // past the debounce: a kept answer sends nothing
    expect(stockQueries()).toHaveLength(before); // the opening answer is kept
    expect(eventsNamed('report_filter_applied')).toHaveLength(0);
  });

  it('folding and unfolding the panel emit report_panel_toggled with the new state, triggered by the user', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    fireEvent.click(screen.getByTestId('DynamicReportPanel__collapse'));
    fireEvent.click(await screen.findByTestId('DynamicReportPanel__expand'));
    await screen.findByTestId('DynamicReportPanel__collapse');
    const toggles = eventsNamed('report_panel_toggled');
    expect(toggles).toHaveLength(2);
    expect(toggles[0]).toMatchObject({ panelState: 'collapsed', trigger: 'user', outcome: 'success', specName: 'stock_report' });
    expect(toggles[1]).toMatchObject({ panelState: 'expanded', trigger: 'user', outcome: 'success' });
  });

  it('turning a comparison on folds the panel by itself and says so: report_panel_toggled trigger auto_compare', async () => {
    renderView();
    await screen.findByTestId('DynamicStockTable');
    fireEvent.change(screen.getByTestId('DynamicReportPanel__compare'), { target: { value: 'previous-month' } });
    await screen.findByTestId('DynamicReportPanel__strip');
    expect(eventsNamed('report_panel_toggled')).toEqual([expect.objectContaining({ panelState: 'collapsed', trigger: 'auto_compare', outcome: 'success' })]);
  });

  // CP-21: the fold does not depend on the width or on the measure shown (the engine's `layout.autoCollapseOn` includes 'compare').
  it.each([
    [1920, 'both'], [1920, 'units'], [1920, 'value'], [1024, 'units'], [1024, 'value'],
  ])('turning a comparison on folds the panel at %i px with the "%s" measure, session only', async (width, measure) => {
    window.innerWidth = width;
    renderView();
    await screen.findByTestId('DynamicStockTable');
    if (measure !== 'both') fireEvent.change(screen.getByTestId('DynamicReportPanel__measure'), { target: { value: measure } });
    fireEvent.change(screen.getByTestId('DynamicReportPanel__compare'), { target: { value: 'previous-month' } });
    await screen.findByTestId('DynamicReportPanel__strip');
    expect(eventsNamed('report_panel_toggled')).toEqual([expect.objectContaining({ panelState: 'collapsed', trigger: 'auto_compare', outcome: 'success' })]);
    expect(Object.keys(localStorage).filter((k) => k.startsWith('etendo.reports.panel.collapsed:'))).toHaveLength(0);
  });

  // CP-21: a page that opens with a comparison in the URL (reload, shared link) is folded too, silently and for the session only.
  it.each([
    ['?compare=previous-month'], ['?compare=same-last-year'], ['?dateTo=2026-11-10&compare=custom&compareDate=2026-10-01'],
  ])('opening the page with a comparison in the URL (%s) folds the panel, silently and not persisted', async (search) => {
    renderView({ search });
    await screen.findByTestId('DynamicStockTable');
    await screen.findByTestId('DynamicReportPanel__strip');
    expect(eventsNamed('report_panel_toggled')).toHaveLength(0);
    expect(Object.keys(localStorage).filter((k) => k.startsWith('etendo.reports.panel.collapsed:'))).toHaveLength(0);
    fireEvent.click(screen.getByTestId('DynamicReportPanel__expand'));
    await screen.findByTestId('DynamicReportPanel__collapse');
    fireEvent.change(screen.getByTestId('DynamicReportPanel__measure'), { target: { value: 'units' } });
    await waitFor(() => expect(stockQueries().at(-1)).toBeDefined());
    expect(screen.queryByTestId('DynamicReportPanel__strip')).not.toBeInTheDocument();
  });

  it('opening the page without a comparison leaves the panel open', async () => {
    renderView({ search: '?measure=units' });
    await screen.findByTestId('DynamicStockTable');
    expect(screen.getByTestId('DynamicReportPanel__collapse')).toBeInTheDocument();
    expect(screen.queryByTestId('DynamicReportPanel__strip')).not.toBeInTheDocument();
  });

  it('a comparison that was already on does not fold the panel again: changing its mode keeps it open', async () => {
    window.innerWidth = 1920;
    renderView();
    await screen.findByTestId('DynamicStockTable');
    fireEvent.change(screen.getByTestId('DynamicReportPanel__compare'), { target: { value: 'previous-month' } });
    fireEvent.click(await screen.findByTestId('DynamicReportPanel__expand'));
    await screen.findByTestId('DynamicReportPanel__collapse');
    trackMock.mockClear();
    fireEvent.change(screen.getByTestId('DynamicReportPanel__compare'), { target: { value: 'same-last-year' } });
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ compareDate: '2025-11-15' }));
    expect(screen.queryByTestId('DynamicReportPanel__strip')).not.toBeInTheDocument();
    expect(eventsNamed('report_panel_toggled')).toHaveLength(0);
  });

  it('a change that is not turning a comparison on (the measure, the grouping) never folds the panel', async () => {
    window.innerWidth = 1024;
    renderView();
    await screen.findByTestId('DynamicStockTable');
    fireEvent.change(screen.getByTestId('DynamicReportPanel__measure'), { target: { value: 'units' } });
    fireEvent.change(screen.getByTestId('DynamicReportPanel__groupBy'), { target: { value: 'category' } });
    await waitFor(() => expect(stockQueries().at(-1)).toMatchObject({ groupBy: 'category' }));
    expect(screen.queryByTestId('DynamicReportPanel__strip')).not.toBeInTheDocument();
    expect(eventsNamed('report_panel_toggled')).toHaveLength(0);
  });

  it('a movements query that fails emits report_drilldown type movements with outcome error', async () => {
    movementsAnswer = null;
    apiFetchMock.mockImplementation((url) => (url.endsWith('/inventory-stock-movements/query')
      ? Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ error: 'boom' }) })
      : route(url)));
    renderView();
    fireEvent.click(await screen.findByTestId('DynamicStockTable__unitsDrill'));
    await waitFor(() => expect(eventsNamed('report_drilldown').filter((p) => p.type === 'movements')).toHaveLength(1));
    expect(eventsNamed('report_drilldown').find((p) => p.type === 'movements')).toMatchObject({ outcome: 'error', specName: 'stock_report' });
    expect(eventsNamed('report_drilldown').some((p) => p.type === 'movements' && p.outcome === 'success')).toBe(false);
  });

  it('a document query that fails emits report_drilldown type document with outcome error and its code, once', async () => {
    apiFetchMock.mockImplementation((url) => (url.endsWith('/inventory-stock-document/query')
      ? Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ error: 'boom', code: 'QUERY_FAILED' }) })
      : route(url)));
    renderView();
    fireEvent.click(await screen.findByTestId('DynamicStockTable__unitsDrill'));
    await screen.findByTestId('DynamicStockDrill__movements');
    await waitFor(() => expect(screen.getAllByTestId('DynamicStockDrill__row')).toHaveLength(1));
    fireEvent.click(screen.getByTestId('DynamicStockDrill__row'));
    await waitFor(() => expect(eventsNamed('report_drilldown').filter((p) => p.type === 'document')).toHaveLength(1));
    expect(eventsNamed('report_drilldown').find((p) => p.type === 'document')).toMatchObject({ outcome: 'error', errorCode: 'query_failed', specName: 'stock_report' });
    expect(eventsNamed('report_drilldown').some((p) => p.type === 'document' && p.outcome === 'success')).toBe(false);
  });

  it('a movement whose source has no document query answers the document step at once: success with a window, no_document without', async () => {
    movementsAnswer = { ...MOVEMENTS, rows: [{ ...MOVEMENTS.rows[0], source_table: 'M_Production', doc_kind: 'bom-production', source_doc_id: 'PRD1' }] };
    renderView();
    fireEvent.click(await screen.findByTestId('DynamicStockTable__unitsDrill'));
    await waitFor(() => expect(screen.getAllByTestId('DynamicStockDrill__row')).toHaveLength(1));
    fireEvent.click(screen.getByTestId('DynamicStockDrill__row'));
    await waitFor(() => expect(eventsNamed('report_drilldown').filter((p) => p.type === 'document')).toHaveLength(1));
    expect(eventsNamed('report_drilldown').find((p) => p.type === 'document')).toMatchObject({ outcome: 'success' });
    expect(apiFetchMock.mock.calls.some(([url]) => url.endsWith('/inventory-stock-document/query'))).toBe(false);
  });
});
