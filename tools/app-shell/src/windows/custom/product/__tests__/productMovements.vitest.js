// @covers tools/app-shell/src/windows/custom/product/productMovements.js
// @covers tools/app-shell/src/locales/en_US.json
// @covers tools/app-shell/src/locales/es_ES.json
// @covers tools/app-shell/src/locales/es_AR.json
// ETP-5889 — what the Movements tab asks NEO for, and how it labels each transaction.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEFAULT_MOVEMENTS_PERIOD,
  MOVEMENTS_TABLE_MIN_HEIGHT,
  extractMovementTotals,
  MOVEMENTS_DEFAULT_SORT,
  buildAnyMovementQuery,
  buildMovementsCriteria,
  MOVEMENT_BUCKETS,
  buildMovementsQuery,
  buildTypeLabelOrder,
  formatMovementDateTime,
  isMovementsSortKey,
  isStorableProduct,
  isUnfilteredMovements,
  resolveMovementBucket,
  resolveMovementType,
  resolveMovementsEmptyKind,
  shouldShowMovementsTab,
  signedQuantity,
} from '../productMovements';

// The criteria carry the client's UTC offset and the row time is shown in the browser's zone, so the file runs in
// a fixed zone (Cordoba, UTC-3, no DST); the blocks that need another one switch it themselves and restore it.
const originalTz = process.env.TZ;
beforeAll(() => { process.env.TZ = 'America/Argentina/Cordoba'; });
afterAll(() => { if (originalTz === undefined) delete process.env.TZ; else process.env.TZ = originalTz; });
const CORDOBA = 'America/Argentina/Cordoba';

const parse = (path) => {
  const [route, query] = path.split('?');
  const params = new URLSearchParams(query);
  return { route, params, criteria: params.has('criteria') ? JSON.parse(params.get('criteria')) : [] };
};

const TIE_DESC = '-transactionProcessDate,-id';

describe('productMovements (ETP-5889)', () => {
  describe('isStorableProduct', () => {
    it('shows the tab for a stocked item', () => {
      expect(isStorableProduct({ id: 'p1', productType: 'I', stocked: true })).toBe(true);
    });

    it('hides it for a service, an expense and a resource', () => {
      for (const productType of ['S', 'E', 'R']) {
        expect(isStorableProduct({ id: 'p1', productType, stocked: true })).toBe(false);
      }
    });

    it('hides it for an item that is not stocked, however the flag is written', () => {
      expect(isStorableProduct({ id: 'p1', productType: 'I', stocked: false })).toBe(false);
      expect(isStorableProduct({ id: 'p1', productType: 'I', stocked: 'N' })).toBe(false);
    });

    it('hides it while the record is not saved or not loaded', () => {
      expect(isStorableProduct({ productType: 'I', stocked: true })).toBe(false);
      expect(isStorableProduct(undefined)).toBe(false);
    });
  });

  describe('shouldShowMovementsTab', () => {
    it('offers the tab for an unsaved product, so DetailView can show it disabled with its hint', () => {
      expect(shouldShowMovementsTab({ productType: 'I', stocked: true })).toBe(true);
      expect(shouldShowMovementsTab(undefined)).toBe(true);
    });

    it('hides it only for a saved product that has no stock', () => {
      expect(shouldShowMovementsTab({ id: 'p1', productType: 'S', stocked: true })).toBe(false);
      expect(shouldShowMovementsTab({ id: 'p1', productType: 'I', stocked: false })).toBe(false);
      expect(shouldShowMovementsTab({ id: 'p1', productType: 'I', stocked: true })).toBe(true);
    });
  });

  describe('buildMovementsCriteria', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 9, 28, 10, 0, 0)); // 2026-10-28 local
    });
    afterEach(() => vi.useRealTimers());

    it('has no criteria for the whole history', () => {
      expect(buildMovementsCriteria({ direction: 'all', dateRange: null, warehouseId: null })).toEqual([]);
    });

    it('splits entries and exits by the sign of the quantity', () => {
      expect(buildMovementsCriteria({ direction: 'in' })).toEqual([
        { fieldName: 'movementQuantity', operator: 'greaterThan', value: 0 },
      ]);
      expect(buildMovementsCriteria({ direction: 'out' })).toEqual([
        { fieldName: 'movementQuantity', operator: 'lessThan', value: 0 },
      ]);
    });

    it('turns the default period (last 7 days) into 7 calendar days, both ends included', () => {
      expect(DEFAULT_MOVEMENTS_PERIOD).toEqual({ presetId: 'last7' });
      expect(buildMovementsCriteria({ dateRange: DEFAULT_MOVEMENTS_PERIOD })).toEqual([
        { fieldName: 'transactionProcessDate', operator: 'greaterOrEqual', value: '2026-10-22', minutesTimezoneOffset: -180 },
        { fieldName: 'transactionProcessDate', operator: 'lessOrEqual', value: '2026-10-28', minutesTimezoneOffset: -180 },
      ]);
    });

    it('accepts a custom range and a warehouse together', () => {
      const criteria = buildMovementsCriteria({
        dateRange: { from: new Date(2026, 0, 5), to: new Date(2026, 0, 20) },
        warehouseId: 'wh-1',
      });
      expect(criteria).toEqual([
        { fieldName: 'transactionProcessDate', operator: 'greaterOrEqual', value: '2026-01-05', minutesTimezoneOffset: -180 },
        { fieldName: 'transactionProcessDate', operator: 'lessOrEqual', value: '2026-01-20', minutesTimezoneOffset: -180 },
        { fieldName: 'etgoWarehouse', operator: 'equals', value: 'wh-1' },
      ]);
    });

    // ETP-6620 acceptance: 2026-12-05T01:30:00Z is 04/12 22:30 in Cordoba. The day the user picks goes out as a
    // date-only value with the client's offset, so core reads it as THAT local day: 04/12 includes the row, 05/12 not.
    it('sends a picked day as date-only plus the client offset, never as a UTC-shifted day', () => {
      const day = (d) => buildMovementsCriteria({ dateRange: { from: new Date(2026, 11, d), to: new Date(2026, 11, d) } });
      expect(day(4)).toEqual([
        { fieldName: 'transactionProcessDate', operator: 'greaterOrEqual', value: '2026-12-04', minutesTimezoneOffset: -180 },
        { fieldName: 'transactionProcessDate', operator: 'lessOrEqual', value: '2026-12-04', minutesTimezoneOffset: -180 },
      ]);
      expect(day(5).map((c) => c.value)).toEqual(['2026-12-05', '2026-12-05']);
      expect(day(5).every((c) => c.minutesTimezoneOffset === -180)).toBe(true);
    });

    it('carries the offset on a one-sided range too (the side panel history: from only, no end)', () => {
      expect(buildMovementsCriteria({ dateRange: { from: new Date(2026, 0, 5), to: null } })).toEqual([
        { fieldName: 'transactionProcessDate', operator: 'greaterOrEqual', value: '2026-01-05', minutesTimezoneOffset: -180 },
      ]);
    });

    it('does not put the offset on the criteria that are not dates', () => {
      const criteria = buildMovementsCriteria({ direction: 'in', warehouseId: 'wh-1' });
      expect(criteria.every((c) => !('minutesTimezoneOffset' in c))).toBe(true);
    });

    describe('in a UTC client', () => {
      beforeEach(() => { process.env.TZ = 'UTC'; });
      afterEach(() => { process.env.TZ = CORDOBA; });
      it('sends offset 0 (a plain zero, not -0)', () => {
        const [from] = buildMovementsCriteria({ dateRange: { from: new Date(2026, 11, 4), to: null } });
        expect(from.minutesTimezoneOffset).toBe(0);
        expect(Object.is(from.minutesTimezoneOffset, -0)).toBe(false);
      });
    });

    // The offset belongs to the bound it travels with: a range that crosses a DST change in the client's zone
    // has a different offset on each side (Madrid leaves summer time on 2026-10-25).
    describe('in a client whose zone changes offset inside the range', () => {
      beforeEach(() => { process.env.TZ = 'Europe/Madrid'; });
      afterEach(() => { process.env.TZ = CORDOBA; });
      it('computes the offset per bound and east of UTC as positive minutes', () => {
        const criteria = buildMovementsCriteria({ dateRange: { from: new Date(2026, 9, 22), to: new Date(2026, 9, 28) } });
        expect(criteria.map((c) => [c.value, c.minutesTimezoneOffset])).toEqual([
          ['2026-10-22', 120],
          ['2026-10-28', 60],
        ]);
      });
    });
  });

  describe('buildMovementsQuery', () => {
    it('asks for the first 50 rows of the product, newest first, with no criteria by default', () => {
      const { route, params, criteria } = parse(buildMovementsQuery({ productId: 'p1' }));
      expect(route).toBe('/transactions');
      expect(params.get('parentId')).toBe('p1');
      expect(params.get('_sortBy')).toBe('-transactionProcessDate,-id');
      expect(params.get('_startRow')).toBe('0');
      expect(params.get('_endRow')).toBe('49');
      expect(criteria).toEqual([]);
    });

    it('asks for the next page from where the last one ended', () => {
      const { params } = parse(buildMovementsQuery({ productId: 'p1', start: 100 }));
      expect(params.get('_startRow')).toBe('100');
      expect(params.get('_endRow')).toBe('149');
    });

    it('sorts the warehouse by its name, not by its id', () => {
      expect(parse(buildMovementsQuery({ productId: 'p1', sort: { key: 'warehouse', direction: 'asc' } })).params.get('_sortBy'))
        .toBe(`etgoWarehouse$_identifier,${TIE_DESC}`);
      expect(parse(buildMovementsQuery({ productId: 'p1', sort: { key: 'warehouse', direction: 'desc' } })).params.get('_sortBy'))
        .toBe(`-etgoWarehouse$_identifier,${TIE_DESC}`);
    });

    it('sorts every other column by its physical backend column', () => {
      const sortBy = (key, direction) => parse(buildMovementsQuery({ productId: 'p1', sort: { key, direction } })).params.get('_sortBy');
      expect(sortBy('type', 'asc')).toBe(`etgoDocKind,${TIE_DESC}`);
      expect(sortBy('quantity', 'desc')).toBe(`-movementQuantity,${TIE_DESC}`);
      expect(sortBy('cost', 'asc')).toBe(`transactionCost,${TIE_DESC}`);
    });

    it('falls back to the default sort for an unknown column', () => {
      expect(parse(buildMovementsQuery({ productId: 'p1', sort: { key: 'stockAfter', direction: 'asc' } })).params.get('_sortBy'))
        .toBe('transactionProcessDate,id');
    });

    it('sorts by the process date (TrxProcessDate) and breaks its ties by id, in the direction of the sort', () => {
      const sortBy = (direction) => parse(buildMovementsQuery({ productId: 'p1', sort: { key: 'date', direction } })).params.get('_sortBy');
      expect(sortBy('desc')).toBe('-transactionProcessDate,-id');
      expect(sortBy('asc')).toBe('transactionProcessDate,id');
    });

    it('breaks the ties of any other column with the most recent movement first, whatever the direction', () => {
      for (const key of ['type', 'warehouse', 'quantity', 'cost']) {
        for (const direction of ['asc', 'desc']) {
          const sortBy = parse(buildMovementsQuery({ productId: 'p1', sort: { key, direction } })).params.get('_sortBy');
          expect(sortBy.endsWith(`,${TIE_DESC}`)).toBe(true);
        }
      }
    });

    it('does not offer to sort the resulting stock', () => {
      expect(isMovementsSortKey('stockAfter')).toBe(false);
      expect(MOVEMENTS_DEFAULT_SORT).toEqual({ key: 'date', direction: 'desc' });
    });

    it('carries the filters as criteria', () => {
      const { criteria } = parse(buildMovementsQuery({ productId: 'p1', filters: { direction: 'out', warehouseId: 'wh-1' } }));
      expect(criteria).toEqual([
        { fieldName: 'movementQuantity', operator: 'lessThan', value: 0 },
        { fieldName: 'etgoWarehouse', operator: 'equals', value: 'wh-1' },
      ]);
    });
  });

  describe('Type sort by the visible label (typeLabelOrder)', () => {
    const order = 'vendor-receipt,customer-shipment,vendor-return,customer-return,transfer,internal-consumption,inventory-in,inventory-out';
    const typeSort = (direction) => ({ key: 'type', direction });

    it('sends the bucket order next to the Type sort, ascending and descending', () => {
      const asc = parse(buildMovementsQuery({ productId: 'p1', sort: typeSort('asc'), typeOrder: order })).params;
      expect(asc.get('_sortBy')).toBe(`etgoDocKind,${TIE_DESC}`);
      expect(asc.get('typeLabelOrder')).toBe(order);
      const desc = parse(buildMovementsQuery({ productId: 'p1', sort: typeSort('desc'), typeOrder: order })).params;
      expect(desc.get('_sortBy')).toBe(`-etgoDocKind,${TIE_DESC}`);
      expect(desc.get('typeLabelOrder')).toBe(order);
    });

    it('sends it for the Type column only', () => {
      for (const key of ['date', 'warehouse', 'quantity', 'cost']) {
        const { params } = parse(buildMovementsQuery({ productId: 'p1', sort: { key, direction: 'asc' }, typeOrder: order }));
        expect(params.has('typeLabelOrder')).toBe(false);
      }
      expect(parse(buildMovementsQuery({ productId: 'p1', typeOrder: order })).params.has('typeLabelOrder')).toBe(false);
    });

    it('sends nothing when there is no order to send (the previous request, unchanged)', () => {
      const { params } = parse(buildMovementsQuery({ productId: 'p1', sort: typeSort('asc') }));
      expect(params.has('typeLabelOrder')).toBe(false);
      expect(params.get('_sortBy')).toBe(`etgoDocKind,${TIE_DESC}`);
    });

    const dictionary = {
      es: {
        productMovementsTypeVendorReceipt: 'Albarán de compra',
        movTypeVendorReturn: 'Devolución a proveedor',
        productMovementsTypeCustomerShipment: 'Albarán de venta',
        movTypeCustomerReturn: 'Devolución de cliente',
        productMovementsTypeTransfer: 'Transferencia entre almacenes',
        movTypeInternalConsumption: 'Consumo interno',
        productMovementsTypeInventoryIn: 'Entrada de inventario',
        productMovementsTypeInventoryOut: 'Salida de inventario',
      },
      en: {
        productMovementsTypeVendorReceipt: 'Goods receipt',
        movTypeVendorReturn: 'Vendor Return',
        productMovementsTypeCustomerShipment: 'Sales delivery note',
        movTypeCustomerReturn: 'Customer Return',
        productMovementsTypeTransfer: 'Transfer between warehouses',
        movTypeInternalConsumption: 'Internal Consumption',
        productMovementsTypeInventoryIn: 'Inventory in',
        productMovementsTypeInventoryOut: 'Inventory out',
      },
    };

    it('orders the buckets alphabetically by the label of the active language', () => {
      expect(buildTypeLabelOrder((key) => dictionary.es[key], 'es_ES').split(',')).toEqual([
        'vendor-receipt', 'customer-shipment', 'internal-consumption', 'vendor-return',
        'customer-return', 'inventory-in', 'inventory-out', 'transfer',
      ]);
    });

    it('gives another order in another language', () => {
      const es = buildTypeLabelOrder((key) => dictionary.es[key], 'es_ES');
      const en = buildTypeLabelOrder((key) => dictionary.en[key], 'en_US');
      expect(en.split(',')).toEqual([
        'customer-return', 'vendor-receipt', 'internal-consumption', 'inventory-in',
        'inventory-out', 'customer-shipment', 'transfer', 'vendor-return',
      ]);
      expect(en).not.toBe(es);
      // es_AR collates like es_ES for these labels
      expect(buildTypeLabelOrder((key) => dictionary.es[key], 'es_AR')).toBe(es);
    });

    it('lists every bucket exactly once, whatever the language', () => {
      for (const [locale, dict] of [['es_ES', dictionary.es], ['en_US', dictionary.en]]) {
        expect(buildTypeLabelOrder((key) => dict[key], locale).split(',').sort()).toEqual([...MOVEMENT_BUCKETS].sort());
      }
    });

    it('survives an unusable locale and a missing label (falls back to the default collation / the bucket order)', () => {
      expect(() => buildTypeLabelOrder((key) => dictionary.en[key], 'not a locale!')).not.toThrow();
      expect(buildTypeLabelOrder(() => undefined, 'en_US')).toBe(MOVEMENT_BUCKETS.join(','));
    });
  });

  // The SAME table is in ProductTransactionsHandlerTest.BUCKET_CASES (com.etendoerp.go): it is the contract
  // between this rule and the SQL one that ranks the rows for the Type sort. [kind, quantity, movementType, bucket]
  describe('resolveMovementBucket (shared table of cases with the backend)', () => {
    const CASES = [
      ['goods-receipt', 5, 'V+', 'vendor-receipt'],
      ['goods-receipt', 0, 'V+', 'vendor-receipt'],
      ['goods-receipt', -5, 'V-', 'vendor-return'],
      ['return-to-vendor-shipment', -1, 'V-', 'vendor-return'],
      ['goods-shipment', -3, 'C-', 'customer-shipment'],
      ['goods-shipment', 0, 'C-', 'customer-shipment'],
      ['goods-shipment', 3, 'C+', 'customer-return'],
      ['return-material-receipt', 2, 'C+', 'customer-return'],
      ['goods-movements', 1, 'M+', 'transfer'],
      ['goods-movements', -1, 'M-', 'transfer'],
      ['internal-consumption', -1, 'D-', 'internal-consumption'],
      ['physical-inventory', 2, 'I+', 'inventory-in'],
      ['physical-inventory', 0, 'I+', 'inventory-in'],
      ['physical-inventory', -2, 'I-', 'inventory-out'],
      [null, 4, 'V+', 'vendor-receipt'],
      [null, -4, 'V-', 'vendor-return'],
      [null, -4, 'C-', 'customer-shipment'],
      [null, 4, 'C+', 'customer-return'],
      [null, 4, 'I+', 'inventory-in'],
      [null, -4, 'I-', 'inventory-out'],
      [null, 4, 'M+', 'transfer'],
      [null, -4, 'M-', 'transfer'],
      [null, 4, 'D+', 'internal-consumption'],
      [null, -4, 'D-', 'internal-consumption'],
      [null, 4, 'P+', 'unlabeled'],
      [null, 4, null, 'unlabeled'],
      ['something-new', 4, 'V+', 'vendor-receipt'],
      ['something-new', 4, 'P+', 'unlabeled'],
      ['goods-shipment', -3, 'V+', 'customer-shipment'],
    ];

    it.each(CASES)('kind=%s qty=%s type=%s -> %s', (etgoDocKind, movementQuantity, movementType, bucket) => {
      expect(resolveMovementBucket({ etgoDocKind, movementQuantity, movementType }) ?? 'unlabeled').toBe(bucket);
    });

    it('knows exactly the buckets the backend accepts', () => {
      const produced = [...new Set(CASES.map(([, , , bucket]) => bucket).filter((b) => b !== 'unlabeled'))].sort();
      expect([...MOVEMENT_BUCKETS].sort()).toEqual(produced);
    });
  });

  describe('resolveMovementType', () => {
    const type = (row) => resolveMovementType(row);

    it('labels a purchase receipt and a sales shipment by their document kind', () => {
      expect(type({ etgoDocKind: 'goods-receipt', movementQuantity: 10 })).toEqual({ labelKey: 'productMovementsTypeVendorReceipt', tone: 'in' });
      expect(type({ etgoDocKind: 'goods-shipment', movementQuantity: -7 })).toEqual({ labelKey: 'productMovementsTypeCustomerShipment', tone: 'out' });
    });

    it('labels returns by the document kind the backend resolved', () => {
      expect(type({ etgoDocKind: 'return-to-vendor-shipment', movementQuantity: -3 })).toEqual({ labelKey: 'movTypeVendorReturn', tone: 'out' });
      expect(type({ etgoDocKind: 'return-material-receipt', movementQuantity: 3 })).toEqual({ labelKey: 'movTypeCustomerReturn', tone: 'in' });
    });

    it('also treats a receipt with a negative sign as a vendor return, and a shipment with a positive one as a customer return', () => {
      expect(type({ etgoDocKind: 'goods-receipt', movementQuantity: -2 }).labelKey).toBe('movTypeVendorReturn');
      expect(type({ etgoDocKind: 'goods-shipment', movementQuantity: 2 }).labelKey).toBe('movTypeCustomerReturn');
    });

    it('splits an inventory adjustment into entry and exit by sign', () => {
      expect(type({ etgoDocKind: 'physical-inventory', movementQuantity: 5 })).toEqual({ labelKey: 'productMovementsTypeInventoryIn', tone: 'in' });
      expect(type({ etgoDocKind: 'physical-inventory', movementQuantity: -5 })).toEqual({ labelKey: 'productMovementsTypeInventoryOut', tone: 'out' });
    });

    it('shows both sides of a transfer between warehouses with the neutral colour', () => {
      expect(type({ etgoDocKind: 'goods-movements', movementQuantity: 4 })).toEqual({ labelKey: 'productMovementsTypeTransfer', tone: 'neutral' });
      expect(type({ etgoDocKind: 'goods-movements', movementQuantity: -4 })).toEqual({ labelKey: 'productMovementsTypeTransfer', tone: 'neutral' });
    });

    it('labels internal consumption and keeps its colour by sign', () => {
      expect(type({ etgoDocKind: 'internal-consumption', movementQuantity: -1 })).toEqual({ labelKey: 'movTypeInternalConsumption', tone: 'out' });
      expect(type({ etgoDocKind: 'internal-consumption', movementQuantity: 1 })).toEqual({ labelKey: 'movTypeInternalConsumption', tone: 'in' });
    });

    it('falls back to the movement type code when there is no document kind', () => {
      expect(type({ etgoDocKind: null, movementType: 'M-', movementQuantity: -25 }).labelKey).toBe('productMovementsTypeTransfer');
      expect(type({ etgoDocKind: null, movementType: 'I+', movementQuantity: 236 }).labelKey).toBe('productMovementsTypeInventoryIn');
    });

    it('returns no label for a type it does not know (production, work orders)', () => {
      expect(type({ etgoDocKind: null, movementType: 'P+', movementQuantity: 8 })).toEqual({ labelKey: null, tone: 'in' });
    });
  });

  describe('signedQuantity', () => {
    const format = (n) => String(n);

    it('always shows the sign of a movement', () => {
      expect(signedQuantity(4, format)).toBe('+4');
      expect(signedQuantity(-4, format)).toBe('−4');
      expect(signedQuantity('250', format)).toBe('+250');
    });

    it('shows no sign for zero and a dash for something that is not a number', () => {
      expect(signedQuantity(0, format)).toBe('0');
      expect(signedQuantity(null, format)).toBe('—');
      expect(signedQuantity('abc', format)).toBe('—');
    });
  });

  // ETP-6620: etgoProcessTime is an instant with the server's offset; the tab shows it in the browser's zone.
  describe('formatMovementDateTime (the date of the tab: TrxProcessDate)', () => {
    const ACCEPTANCE = { movementDate: '2026-12-05', etgoProcessTime: '2026-12-05T01:30:00+00:00' };
    afterEach(() => { process.env.TZ = CORDOBA; });

    it('shows 04/12/2026 22:30 for 2026-12-05T01:30:00+00:00 in Cordoba (UTC-3): the day moves back too', () => {
      expect(formatMovementDateTime(ACCEPTANCE)).toEqual({ date: '04/12/2026', time: '22:30' });
    });

    it('reads the same instant whatever offset it is written with', () => {
      for (const raw of ['2026-12-05T01:30:00+00:00', '2026-12-05T01:30:00Z', '2026-12-04T22:30:00-03:00', '2026-12-05T02:30:00+01:00']) {
        expect(formatMovementDateTime({ etgoProcessTime: raw })).toEqual({ date: '04/12/2026', time: '22:30' });
      }
    });

    it('is the 16:55 of a movement processed 16:55 in Cordoba on a UTC server (the reported 19:55)', () => {
      expect(formatMovementDateTime({ etgoProcessTime: '2026-12-08T19:55:00+00:00' }).time).toBe('16:55');
    });

    it('does not depend on the date-only movementDate when the instant is there', () => {
      expect(formatMovementDateTime({ movementDate: '2020-01-01', etgoProcessTime: '2026-12-05T01:30:00+00:00' }).date).toBe('04/12/2026');
    });

    it.each([['UTC', '05/12/2026', '01:30'], ['Europe/Madrid', '05/12/2026', '02:30'],
      ['Asia/Kolkata', '05/12/2026', '07:00'], ['Pacific/Kiritimati', '05/12/2026', '15:30']])(
      'in %s shows %s %s', (zone, date, time) => {
        process.env.TZ = zone;
        expect(formatMovementDateTime(ACCEPTANCE)).toEqual({ date, time });
      });

    it('reads a process time with no zone (an older backend) as UTC, the repo convention of lib/instant.js', () => {
      expect(formatMovementDateTime({ etgoProcessTime: '2026-12-05T01:30:00' })).toEqual({ date: '04/12/2026', time: '22:30' });
      process.env.TZ = 'UTC';
      expect(formatMovementDateTime({ etgoProcessTime: '2026-12-05T01:30:00' })).toEqual({ date: '05/12/2026', time: '01:30' });
    });

    it('falls back to the movement date, with no time and no gap, when there is no usable process time', () => {
      for (const processTime of [undefined, null, '', 'garbage', 20260416, '2026-11-03', '2026-11-03T12:60:00', '2026-13-45T10:00:00+00:00']) {
        expect(formatMovementDateTime({ movementDate: '2026-01-01', etgoProcessTime: processTime })).toEqual({ date: '01/01/2026', time: null });
      }
    });

    it('has nothing to show when the row carries neither', () => {
      expect(formatMovementDateTime({})).toEqual({ date: '—', time: null });
      expect(formatMovementDateTime(null)).toEqual({ date: '—', time: null });
    });

    it('orders the date by the requested locale and keeps a 24 h clock', () => {
      expect(formatMovementDateTime({ etgoProcessTime: '2026-12-05T15:04:00+00:00' }, 'en_US')).toEqual({ date: '12/05/2026', time: '12:04' });
    });
  });

  describe('empty-state probe', () => {
    it('isUnfilteredMovements is true only without period, direction and warehouse', () => {
      expect(isUnfilteredMovements({ direction: 'all', dateRange: null, warehouseId: null })).toBe(true);
      expect(isUnfilteredMovements({ direction: 'in' })).toBe(false);
      expect(isUnfilteredMovements({ warehouseId: 'w' })).toBe(false);
      expect(isUnfilteredMovements({ dateRange: DEFAULT_MOVEMENTS_PERIOD })).toBe(false);
    });

    it('buildAnyMovementQuery asks for one record with no criteria and the same sort', () => {
      const { route, params, criteria } = parse(buildAnyMovementQuery({ productId: 'p1' }));
      expect(route).toBe('/transactions');
      expect(params.get('parentId')).toBe('p1');
      expect(params.get('_startRow')).toBe('0');
      expect(params.get('_endRow')).toBe('0');
      expect(params.get('_sortBy')).toBe(TIE_DESC);
      expect(criteria).toEqual([]);
    });

    it('resolveMovementsEmptyKind decides the empty state', () => {
      const filtered = { direction: 'in' };
      expect(resolveMovementsEmptyKind({ filters: {}, probe: undefined })).toBe('none');
      expect(resolveMovementsEmptyKind({ filters: filtered, probe: undefined })).toBe('checking');
      expect(resolveMovementsEmptyKind({ filters: filtered, probe: 'none' })).toBe('none');
      expect(resolveMovementsEmptyKind({ filters: filtered, probe: 'any' })).toBe('filtered');
      expect(resolveMovementsEmptyKind({ filters: filtered, probe: 'failed' })).toBe('filtered');
    });
  });
});

// The Type sort order is built from the labels the user really reads, so it is checked against the shipped
// locale files, not a hand-written dictionary: a reworded label that changes the order must be seen here.
describe('Type sort order with the shipped locale labels (all 8 buckets)', () => {
  const load = (name) => JSON.parse(readFileSync(resolve(process.cwd(), 'src/locales', `${name}.json`), 'utf8'));
  const labelsOf = (locale) => load(locale).genericLabels;
  const BUCKET_LABEL_KEYS = {
    'vendor-receipt': 'productMovementsTypeVendorReceipt',
    'vendor-return': 'movTypeVendorReturn',
    'customer-shipment': 'productMovementsTypeCustomerShipment',
    'customer-return': 'movTypeCustomerReturn',
    transfer: 'productMovementsTypeTransfer',
    'internal-consumption': 'movTypeInternalConsumption',
    'inventory-in': 'productMovementsTypeInventoryIn',
    'inventory-out': 'productMovementsTypeInventoryOut',
  };

  it('sorts es_ES ascending by the Spanish label, with every bucket once', () => {
    const labels = labelsOf('es_ES');
    const order = buildTypeLabelOrder((key) => labels[key], 'es_ES').split(',');
    expect(order).toEqual([
      'vendor-receipt', 'customer-shipment', 'internal-consumption', 'vendor-return',
      'customer-return', 'inventory-in', 'inventory-out', 'transfer',
    ]);
    expect([...order].sort()).toEqual([...MOVEMENT_BUCKETS].sort());
  });

  it('sorts en_US ascending by the English label and differs from es_ES', () => {
    const en = labelsOf('en_US');
    const es = labelsOf('es_ES');
    const enOrder = buildTypeLabelOrder((key) => en[key], 'en_US');
    expect(enOrder.split(',')).toEqual([
      'customer-return', 'vendor-receipt', 'internal-consumption', 'inventory-in',
      'inventory-out', 'customer-shipment', 'transfer', 'vendor-return',
    ]);
    expect(enOrder).not.toBe(buildTypeLabelOrder((key) => es[key], 'es_ES'));
  });

  it('resolves the visible labels the user reads in each language, in ascending order', () => {
    for (const locale of ['es_ES', 'en_US']) {
      const labels = labelsOf(locale);
      const order = buildTypeLabelOrder((key) => labels[key], locale).split(',');
      const visible = order.map((bucket) => labels[BUCKET_LABEL_KEYS[bucket]]);
      expect(visible.every((label) => typeof label === 'string' && label.length > 0)).toBe(true);
      const collator = new Intl.Collator(locale.replace('_', '-'));
      expect([...visible].sort(collator.compare)).toEqual(visible);
    }
  });

  it('sends the same order in the request for either direction, only for the Type sort', () => {
    const labels = labelsOf('es_ES');
    const typeOrder = buildTypeLabelOrder((key) => labels[key], 'es_ES');
    const asc = parse(buildMovementsQuery({ productId: 'p', sort: { key: 'type', direction: 'asc' }, typeOrder })).params;
    const desc = parse(buildMovementsQuery({ productId: 'p', sort: { key: 'type', direction: 'desc' }, typeOrder })).params;
    expect(asc.get('_sortBy').startsWith('etgoDocKind,')).toBe(true);
    expect(desc.get('_sortBy').startsWith('-etgoDocKind,')).toBe(true);
    expect(asc.get('typeLabelOrder')).toBe(typeOrder);
    expect(desc.get('typeLabelOrder')).toBe(typeOrder);
  });
});

describe('locale parity of the Movements tab and side panel keys', () => {
  const KEYS = ['stockUnavailable', 'stockUnavailableDesc', 'stockHistoryUnavailable', 'productMovementsEmptyText', 'productMovementsCost'];
  const labelsOf = (name) => JSON.parse(readFileSync(resolve(process.cwd(), 'src/locales', `${name}.json`), 'utf8')).genericLabels;

  it.each(['en_US', 'es_ES', 'es_AR'])('%s defines every key with a non-empty text', (locale) => {
    const labels = labelsOf(locale);
    for (const key of KEYS) {
      expect(typeof labels[key], `${locale}.${key}`).toBe('string');
      expect(labels[key].trim().length, `${locale}.${key}`).toBeGreaterThan(0);
    }
  });

  it('translates the Spanish locales (not the English text)', () => {
    const en = labelsOf('en_US');
    for (const locale of ['es_ES', 'es_AR']) {
      const labels = labelsOf(locale);
      for (const key of KEYS) expect(labels[key], `${locale}.${key}`).not.toBe(en[key]);
    }
  });
});

describe('period totals (ETP-5889 M4)', () => {
  it('asks for the totals on the first page only, and only when the caller wants them', () => {
    const base = { productId: 'p1' };
    expect(parse(buildMovementsQuery({ ...base, withTotals: true, start: 0 })).params.get('etgoTotals')).toBe('true');
    expect(parse(buildMovementsQuery({ ...base, withTotals: true, start: 50 })).params.has('etgoTotals')).toBe(false);
    expect(parse(buildMovementsQuery(base)).params.has('etgoTotals')).toBe(false);
    expect(parse(buildAnyMovementQuery(base)).params.has('etgoTotals')).toBe(false);
  });

  it('keeps the table floor at 340 px', () => {
    expect(MOVEMENTS_TABLE_MIN_HEIGHT).toBe(340);
  });

  describe('extractMovementTotals', () => {
    it('reads response.totals', () => {
      expect(extractMovementTotals({ response: { data: [], totals: { netQuantity: -7, count: 3 } } })).toEqual({ netQuantity: -7, count: 3 });
    });
    it('reads a top-level totals, fractional and zero sums', () => {
      expect(extractMovementTotals({ totals: { netQuantity: 0.5, count: 0 } })).toEqual({ netQuantity: 0.5, count: 0 });
    });
    it.each([
      ['undefined', undefined],
      ['null', null],
      ['no totals', { response: { data: [] } }],
      ['null totals', { response: { totals: null } }],
      ['string quantity', { response: { totals: { netQuantity: '5', count: 1 } } }],
      ['string count', { response: { totals: { netQuantity: 5, count: '1' } } }],
      ['NaN quantity', { response: { totals: { netQuantity: Number.NaN, count: 1 } } }],
      ['Infinity quantity', { response: { totals: { netQuantity: Infinity, count: 1 } } }],
      ['missing count', { response: { totals: { netQuantity: 5 } } }],
      ['fractional count', { response: { totals: { netQuantity: 5, count: 1.5 } } }],
      ['negative count', { response: { totals: { netQuantity: 5, count: -1 } } }],
    ])('returns null for %s', (_name, json) => {
      expect(extractMovementTotals(json)).toBeNull();
    });
  });
});
