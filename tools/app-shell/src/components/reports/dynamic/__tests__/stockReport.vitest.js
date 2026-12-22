// @covers tools/app-shell/src/components/reports/dynamic/stockReport.js
import {
  addDays, clampStockDate, compareDateOf, defaultCustomCompareDate, defaultStockLevel, documentParams, drillPeriod, drillTarget, filterMovements,
  levelToggleType, movementDocument, movementKind, movementKindLabelKey, movementTone, movementsSummary, nextSort, previousMonthEnd, sameDateLastYear, sortForMeasure,
  stockExpansion, stockGroupDepth, stockCompareModes, clampCompareDate, movementDocNameKey, stockLevelCount, stockQueryParams, stockRowLabel, stockRowName, stockSelectorFor, STOCKABLE_PRODUCT_SELECTOR, scopeRange,
} from '../stockReport.js';

describe('stock report dates', () => {
  it('the previous month end, the same date last year (29/02 falls on 28/02) and a day after', () => {
    expect(previousMonthEnd('2026-03-15')).toBe('2026-02-28');
    expect(previousMonthEnd('2026-01-10')).toBe('2025-12-31');
    expect(sameDateLastYear('2028-02-29')).toBe('2027-02-28');
    expect(sameDateLastYear('2026-11-15')).toBe('2025-11-15');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('compareDateOf: presets, a custom date (never in the future) and none', () => {
    expect(compareDateOf('previous-month', '2026-11-15')).toBe('2026-10-31');
    expect(compareDateOf('same-last-year', '2026-11-15')).toBe('2025-11-15');
    expect(compareDateOf('custom', '2026-11-15', '2026-01-31')).toBe('2026-01-31');
    expect(compareDateOf('custom', '2026-11-15', '2999-01-01')).toBe('');
    expect(compareDateOf('custom', '2026-11-15', '')).toBe('');
    expect(compareDateOf('', '2026-11-15')).toBe('');
  });

  it('clampStockDate: an empty or future day is today', () => {
    expect(clampStockDate('', '2026-11-15')).toBe('2026-11-15');
    expect(clampStockDate('2030-01-01', '2026-11-15')).toBe('2026-11-15');
    expect(clampStockDate('2026-03-01', '2026-11-15')).toBe('2026-03-01');
  });

  it('drillPeriod: from the day after the compared date, else 1 January of the stock date; a compared date not before it falls back', () => {
    expect(drillPeriod({ dateTo: '2026-11-15', compareDate: '2026-10-31' })).toEqual({ dateFrom: '2026-11-01', dateTo: '2026-11-15', sinceCompare: true });
    expect(drillPeriod({ dateTo: '2026-11-15', compareDate: '' })).toEqual({ dateFrom: '2026-01-01', dateTo: '2026-11-15', sinceCompare: false });
    expect(drillPeriod({ dateTo: '2026-11-15', compareDate: '2026-11-15' })).toEqual({ dateFrom: '2026-01-01', dateTo: '2026-11-15', sinceCompare: false });
  });
});

describe('stock report request and rows', () => {
  it('stockQueryParams sends the toggle as a string and no sort until one is chosen', () => {
    const state = { dateTo: '2026-11-15', groupBy: 'warehouse', thenBy: 'none', sortBy: '', sortDir: 'asc', includeZeroStock: false, M_Warehouse_ID: 'W1' };
    expect(stockQueryParams({ state, orgId: 'O1', compareDate: '' })).toEqual({
      orgId: 'O1', dateTo: '2026-11-15', compareDate: '', groupBy: 'warehouse', thenBy: 'none', sortBy: '', sortDir: '',
      includeZeroStock: 'false', M_Warehouse_ID: 'W1', M_Product_Category_ID: '', M_Product_ID: '',
    });
  });

  it('nextSort: a new column starts ascending (a figure, descending), the same one flips', () => {
    expect(nextSort({ sortBy: '', sortDir: 'asc' }, 'name')).toEqual({ sortBy: 'name', sortDir: 'asc' });
    expect(nextSort({ sortBy: 'name', sortDir: 'asc' }, 'qty')).toEqual({ sortBy: 'qty', sortDir: 'desc' });
    expect(nextSort({ sortBy: 'qty', sortDir: 'desc' }, 'qty')).toEqual({ sortBy: 'qty', sortDir: 'asc' });
  });

  it('drillTarget: an item pins its warehouse, a product group takes the one above it, a warehouse group is no drill', () => {
    const rows = [
      { node_id: 'w', type: 'group', groupType: 'warehouse', id: 'W1', name: 'Almacén 1', parentId: null },
      { node_id: 'w|p', type: 'group', groupType: 'product', id: 'P1', product_value: 'SK-1', name: 'Silla', parentId: 'w', qty: 4, value: 40 },
    ];
    const target = drillTarget(rows[1], rows, 'W9');
    expect(target).toMatchObject({ productId: 'P1', warehouseId: 'W1', productName: 'SK-1 Silla', productValue: 'SK-1', productTitle: 'Silla', unitCost: 10 });
    expect(drillTarget({ ...rows[1], parentId: null }, rows, 'W9').warehouseId).toBe('W9'); // no warehouse group: the filter's
    expect(drillTarget(rows[0], rows)).toBeNull();
    expect(drillTarget({ type: 'item', product_id: 'P2', product_value: 'SK-2', product_name: 'Mesa', warehouse_id: 'W2', warehouse_name: 'Alm 2', unit_cost: 3 }, rows)).toMatchObject({ productId: 'P2', warehouseId: 'W2' });
  });

  it('drillTarget: a no-history item or group has no movements to open (ETP-6711)', () => {
    const rows = [{ node_id: 'w', type: 'group', groupType: 'warehouse', id: 'W1', name: 'Almacén 1', parentId: null }];
    expect(drillTarget({ type: 'item', noHistory: true, product_id: 'P3', product_value: 'SK-3', product_name: 'Sofá', warehouse_id: 'W1' }, rows)).toBeNull();
    expect(drillTarget({ type: 'group', groupType: 'product', noHistory: true, id: 'P3', name: 'Sofá', parentId: 'w' }, rows)).toBeNull();
  });

  it('stockRowName: a product is "reference name", an item of a product group is named by its warehouse', () => {
    expect(stockRowName({ type: 'item', name: 'Silla', product_name: 'Silla', product_value: 'SK-1' })).toBe('SK-1 Silla');
    expect(stockRowName({ type: 'item', name: 'Almacén 1', product_name: 'Silla', product_value: 'SK-1' })).toBe('Almacén 1');
    expect(stockRowName({ type: 'group', groupType: 'warehouse', name: 'Almacén 1' })).toBe('Almacén 1');
  });
});

describe('stock rows and levels', () => {
  it('stockRowLabel keeps the reference apart from the name; an item is never named after its warehouse (it has a column), whatever flags the row carries', () => {
    const item = { type: 'item', name: 'Silla', product_name: 'Silla', product_value: 'SK-1', warehouse_name: 'Madrid' };
    expect(stockRowLabel(item)).toEqual({ sku: 'SK-1', name: 'Silla' });
    // Legacy flags that used to append "· Madrid": a no-history row, or one that asked for the warehouse, still reads as its product alone.
    expect(stockRowLabel({ ...item, showWarehouse: true })).toEqual({ sku: 'SK-1', name: 'Silla' });
    expect(stockRowLabel({ ...item, showWarehouse: true, noHistory: true })).toEqual({ sku: 'SK-1', name: 'Silla' });
    expect(stockRowLabel({ ...item, name: 'Madrid' })).toEqual({ sku: '', name: 'Madrid' });
    expect(stockRowLabel({ type: 'group', groupType: 'product', name: 'Silla', product_value: 'SK-1' })).toEqual({ sku: 'SK-1', name: 'Silla' });
    expect(stockRowLabel({ type: 'group', groupType: 'category', name: 'Muebles' })).toEqual({ sku: '', name: 'Muebles' });
  });

  it.each([
    ['product', STOCKABLE_PRODUCT_SELECTOR],
    ['warehouse', 'warehouse'],
    ['product-category', 'product-category'],
    ['product-all', 'product-all'],
  ])('stockSelectorFor(%s) -> %s: only the contract product picker is swapped for the stockable one (ETP-6711)', (selector, expected) => {
    expect(stockSelectorFor(selector)).toBe(expected);
    expect(STOCKABLE_PRODUCT_SELECTOR).toBe('product-stockable');
  });

  it('levels: one per group level plus the items; the default opens the first group level (two levels shown at most)', () => {
    expect(stockGroupDepth({ groupBy: 'none', thenBy: 'category' })).toBe(0);
    expect(stockGroupDepth({ groupBy: 'warehouse', thenBy: 'none' })).toBe(1);
    expect(stockGroupDepth({ groupBy: 'warehouse', thenBy: 'warehouse' })).toBe(1);
    expect(stockGroupDepth({ groupBy: 'warehouse', thenBy: 'category' })).toBe(2);
    expect([stockLevelCount({ groupBy: 'none' }), stockLevelCount({ groupBy: 'warehouse', thenBy: 'category' })]).toEqual([1, 3]);
    expect([defaultStockLevel({ groupBy: 'none' }), defaultStockLevel({ groupBy: 'warehouse', thenBy: 'none' }), defaultStockLevel({ groupBy: 'warehouse', thenBy: 'category' })]).toEqual([1, 2, 2]);
    expect([levelToggleType(1, 3), levelToggleType(2, 3), levelToggleType(3, 3)]).toEqual(['collapse_all', 'expand', 'expand_all']);
  });

  it('stockExpansion: level k opens the groups above the k-th level, and the rows flipped by hand invert it', () => {
    const rows = [
      { node_id: 'w', type: 'group', level: 0, parentId: null },
      { node_id: 'w|c', type: 'group', level: 1, parentId: 'w' },
      { node_id: 'w|c|i', type: 'item', level: 2, parentId: 'w|c' },
      { node_id: 'x', type: 'group', level: 0, parentId: null },
    ];
    const open = (level, flipped = []) => [...stockExpansion(rows, { level, flipped: new Set(flipped) })].sort();
    expect(open(1)).toEqual([]);
    expect(open(2)).toEqual(['w']);
    expect(open(3)).toEqual(['w', 'w|c']);
    expect(open(2, ['w', 'w|c'])).toEqual(['w|c']);
    expect(open(1, ['x'])).toEqual([]); // nothing under x: never open
  });

  it('sortForMeasure moves the sort to the measure that stays; "Otra fecha" starts on the end of the previous month', () => {
    expect([sortForMeasure('value', 'units'), sortForMeasure('qty', 'value'), sortForMeasure('qty', 'both'), sortForMeasure('name', 'units'), sortForMeasure('', 'value')]).toEqual(['qty', 'value', 'qty', 'name', '']);
    expect(defaultCustomCompareDate('2026-12-01')).toBe('2026-11-30');
    expect(defaultCustomCompareDate('')).toBe('');
  });

  // ETP-6711: the same eight types as the product's Movements tab, by document kind, movement type code and sign.
  it.each([
    [{ doc_kind: 'goods-receipt', qty: 5 }, 'vendor-receipt'],
    [{ doc_kind: 'goods-receipt', qty: -5 }, 'vendor-return'],
    [{ doc_kind: 'return-to-vendor-shipment', qty: -5 }, 'vendor-return'],
    [{ doc_kind: 'goods-shipment', qty: -5 }, 'customer-shipment'],
    [{ doc_kind: 'goods-shipment', qty: 5 }, 'customer-return'],
    [{ doc_kind: 'return-material-receipt', qty: 5 }, 'customer-return'],
    [{ doc_kind: 'goods-movements', qty: -5 }, 'transfer'],
    [{ doc_kind: 'internal-consumption', qty: -5 }, 'internal-consumption'],
    [{ doc_kind: 'physical-inventory', qty: 5 }, 'inventory-in'],
    [{ doc_kind: 'physical-inventory', qty: -5 }, 'inventory-out'],
    [{ movement_type: 'V+', qty: 5 }, 'vendor-receipt'],
    [{ source_table: 'M_Production', qty: 5 }, 'in'],
  ])('movementKind: %j is %s', (movement, kind) => {
    expect(movementKind(movement)).toBe(kind);
  });

  it('movementKindLabelKey / movementTone: the product tab label of each type, and a transfer is neutral', () => {
    expect(movementKindLabelKey('vendor-return')).toBe('movTypeVendorReturn');
    expect(movementKindLabelKey('inventory-out')).toBe('productMovementsTypeInventoryOut');
    expect(movementKindLabelKey('out')).toBe('stockReportOut');
    expect([movementTone({ doc_kind: 'goods-movements', qty: -1 }), movementTone({ doc_kind: 'goods-receipt', qty: 2 }), movementTone({ doc_kind: 'goods-shipment', qty: -2 })]).toEqual(['neutral', 'in', 'out']);
  });

  it('movementKind: a movement with a quantity out and no (or a missing) quantity in is an issue', () => {
    const base = { source_table: 'M_InOut', qty: 0, qty_out: 3 };
    expect([movementKind(base), movementKind({ ...base, qty_in: 0 }), movementKind({ ...base, qty_in: 2 })]).toEqual(['out', 'out', 'in']);
  });

  it('movementKind: a transfer or inventory by source, a receipt or an issue by direction; documentParams only for readable sources', () => {
    expect([movementKind({ source_table: 'M_Movement' }), movementKind({ source_table: 'M_Inventory', qty: -1 }), movementKind({ source_table: 'M_InOut', qty: 5 }), movementKind({ source_table: 'M_InOut', qty: -5 })]).toEqual(['transfer', 'inventory-out', 'in', 'out']);
    expect(documentParams({ orgId: 'O', movement: { source_table: 'M_InOut', source_doc_id: 'D' } })).toEqual({ orgId: 'O', sourceTable: 'M_InOut', docId: 'D' });
    expect(documentParams({ orgId: 'O', movement: { source_table: 'M_Production', source_doc_id: 'D' } })).toBeNull();
    expect(documentParams({ orgId: 'O', movement: { source_table: 'M_InOut' } })).toBeNull();
  });
});

describe('stock movements', () => {
  const rows = [
    { qty: 5, qty_in: 5, qty_out: 0, running_qty: 15, doc_type_name: 'Albarán de entrada', source_table: 'M_InOut', document_no: 'GR-1', bpartner_name: 'Acme' },
    { qty: -2, qty_in: 0, qty_out: 2, running_qty: 13, doc_type_name: 'Albarán de salida', source_table: 'M_InOut', document_no: 'GS-9', bpartner_name: 'Beta', detail: 'urgent' },
  ];

  it('movementsSummary: opening, ins, outs and the closing stock of the last line (the opening with no lines)', () => {
    expect(movementsSummary(rows, [{ opening_qty: 10 }])).toEqual({ opening: 10, ins: 5, outs: 2, closing: 13 });
    expect(movementsSummary([], [{ opening_qty: 10 }])).toEqual({ opening: 10, ins: 0, outs: 0, closing: 10 });
    expect(movementsSummary([], undefined)).toEqual({ opening: 0, ins: 0, outs: 0, closing: 0 });
  });

  // Period 2026: opening 10, +5 on 10/02, -2 on 10/04. `from` / `to` are the date filter's bounds (null = open side).
  const PERIOD = { dateFrom: '2026-01-01', dateTo: '2026-12-31' };
  const MOVES = [{ movement_date: '2026-02-10', qty_in: 5, qty_out: 0 }, { movement_date: '2026-04-10', qty_in: 0, qty_out: 2 }];
  const at = (iso) => (iso ? new Date(`${iso}T00:00:00`) : null);
  it.each([
    ['only a start: the rows before it move into the opening', '2026-03-01', null, [15, 0, 2, 13], ['2026-03-01', '2026-12-31'], true],
    ['only an end: the rows after it are left out', null, '2026-03-01', [10, 5, 0, 15], ['2026-01-01', '2026-03-01'], false],
    ['covering the whole period: nothing is cut', '2025-06-01', '2027-06-01', [10, 5, 2, 13], ['2026-01-01', '2026-12-31'], false],
    ['on the edges of the period: nothing is cut', '2026-01-01', '2026-12-31', [10, 5, 2, 13], ['2026-01-01', '2026-12-31'], false],
    ['inside the period', '2026-04-01', '2026-04-30', [15, 0, 2, 13], ['2026-04-01', '2026-04-30'], true],
    ['with no movement in it: opening equals closing at that point', '2026-03-01', '2026-03-31', [15, 0, 0, 15], ['2026-03-01', '2026-03-31'], true],
    ['before the period: unanswerable', '2025-01-01', '2025-01-31', [null, null, null, null], ['2026-01-01', '2026-12-31'], false],
    ['after the period: unanswerable', '2027-01-01', null, [null, null, null, null], ['2026-01-01', '2026-12-31'], false],
  ])('movementsSummary with a date range %s', (_name, from, to, [opening, ins, outs, closing], [dateFrom, dateTo], cutsStart) => {
    const scope = scopeRange({ from: at(from), to: at(to) }, PERIOD);
    expect(movementsSummary(MOVES, [{ opening_qty: 10 }], scope)).toEqual({ opening, ins, outs, closing });
    expect(scope).toMatchObject({ active: true, outside: opening === null, from: cutsStart ? dateFrom : '', dateFrom, dateTo });
  });

  // The report, the period and the opening cut by movement date: a movement processed later still counts on its own date.
  it('a date range selects by movement date, not by process instant; outside the period nothing is listed', () => {
    const late = [{ ...rows[0], movement_date: '2026-10-15', process_date: '2026-11-05T10:00:00-03:00' }];
    const scopeOf = (from, to) => scopeRange({ from: new Date(2026, from, 1), to: new Date(2026, to, 30) }, PERIOD);
    const october = scopeOf(9, 9);
    expect(filterMovements(late, { range: october })).toHaveLength(1);
    expect(movementsSummary(late, [{ opening_qty: 10 }], october)).toEqual({ opening: 10, ins: 5, outs: 0, closing: 15 });
    expect(filterMovements(late, { range: scopeOf(10, 10) })).toHaveLength(0);
    const after = scopeRange({ from: new Date(2027, 0, 1), to: null }, PERIOD);
    const processedLater = [{ ...late[0], process_date: '2027-01-02T10:00:00-03:00' }];
    expect(filterMovements(processedLater, { range: after })).toHaveLength(0);
  });

  it('filterMovements: by direction and by date range; no text is searched', () => {
    const dated = [{ ...rows[0], movement_date: '2026-03-01' }, { ...rows[1], movement_date: '2026-03-02' }];
    const day = (m, d) => `2026-0${m}-0${d}`;
    expect(filterMovements(dated, { range: { from: day(3, 2), to: day(3, 2) } })).toHaveLength(1);
    expect(filterMovements(dated, { range: { from: day(3, 1), to: '' } })).toHaveLength(2);
    expect(filterMovements(dated, { range: { from: '', to: day(3, 1) } })).toHaveLength(1);
    expect(filterMovements(dated, { range: { from: day(4, 1), to: '' } })).toHaveLength(0);
    expect(filterMovements(dated, { range: { from: '', to: '' } })).toHaveLength(2);
    expect([filterMovements(rows, { direction: 'in' }).length, filterMovements(rows, { direction: 'out' }).length, filterMovements(rows, { direction: 'all' }).length]).toEqual([1, 1, 2]);
    expect(filterMovements(rows, {})).toHaveLength(2);
  });

  it('a transfer is named by kind, not by its AD name', () => {
    expect(movementDocNameKey({ source_table: 'M_Movement', doc_type_name: 'Mover desde' })).toBe('stockReportDocKindMovement');
    expect(movementDocNameKey({ source_table: 'M_Production' })).toBe('stockReportDocKindProduction');
    expect(movementDocNameKey({ source_table: 'M_InOut' })).toBeNull(); // a receipt or shipment keeps its own document type
  });

  it('clampCompareDate: a custom compared date is never after the stock date (a later one is brought back to it)', () => {
    const state = { compare: 'custom', compareDate: '2026-11-20', dateTo: '2026-11-30' };
    expect(clampCompareDate(state, {})).toEqual({ compareDate: '2026-11-20', clamped: '' });
    expect(clampCompareDate(state, { dateTo: '2026-11-10' })).toEqual({ compareDate: '2026-11-10', clamped: '2026-11-10' }); // the stock date moved before it
    expect(clampCompareDate(state, { compareDate: '2026-12-15' })).toEqual({ compareDate: '2026-11-30', clamped: '2026-11-30' }); // a later one was picked
    expect(clampCompareDate(state, { compareDate: '2026-11-30' }).clamped).toBe(''); // the same day is allowed
    expect(clampCompareDate({ ...state, compare: 'previous-month' }, { dateTo: '2026-11-10' }).clamped).toBe(''); // presets follow the stock date
  });

  it('stockCompareModes: the contract declares the comparisons (in its order), limited to the ones the code can compute', () => {
    const params = (compareModes) => [{ name: 'dateTo' }, { name: 'compareDate', compareModes }];
    expect(stockCompareModes(params(['same-last-year', 'custom']))).toEqual(['same-last-year', 'custom']);
    expect(stockCompareModes(params(['previous-month', 'bogus', 'custom']))).toEqual(['previous-month', 'custom']);
    expect(stockCompareModes(params(undefined))).toEqual([]);
    expect(stockCompareModes(undefined)).toEqual([]);
  });

  it('compareDateOf: a custom date after the stock date is no comparison', () => {
    expect(compareDateOf('custom', '2026-11-15', '2026-11-20')).toBe('');
    expect(compareDateOf('custom', '2026-11-15', '2026-11-15')).toBe('2026-11-15');
  });

  it('movementDocument: the window of doc_kind, else of the source table, null without a document', () => {
    expect(movementDocument({ doc_kind: 'goods-receipt', source_doc_id: 'D1' })).toEqual({ docWindow: 'goods-receipt', recordId: 'D1' });
    expect(movementDocument({ doc_kind: '', source_table: 'M_Movement', source_doc_id: 'D2' })).toEqual({ docWindow: 'goods-movements', recordId: 'D2' });
    expect(movementDocument({ doc_kind: 'goods-receipt', source_doc_id: null })).toBeNull();
    expect(movementDocument({ doc_kind: 'nothing-known', source_table: 'M_InOut', source_doc_id: 'D3' })).toBeNull();
  });
});
