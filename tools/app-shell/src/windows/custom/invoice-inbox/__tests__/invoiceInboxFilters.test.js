// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxFilters.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  INBOX_FILTERS, DEFAULT_FILTER, filterByKey, COUNT_QUERIES, withAllCount, workCount,
  isSelectableRow, isProcessingRow, buildListQuery, idsCriteria, STATUS,
  composeCriteria, sortParam, nextSort, isViewActive, DEFAULT_SORT, EMPTY_VIEW, ORIGINS, SORT_KEYS, rowInFilter,
} from '../invoiceInboxFilters.js';

const statusValues = (criterion) => (Array.isArray(criterion.value) ? criterion.value : [criterion.value]);
const allStatuses = (filter) => filter.streams.flatMap((s) => s.flatMap(statusValues));

describe('filter tabs', () => {
  it('lists the tabs in display order', () => {
    assert.deepEqual(INBOX_FILTERS.map((f) => f.key), ['all', 'pending', 'error', 'confirmed', 'discarded']);
    assert.equal(DEFAULT_FILTER, 'all');
  });

  it('Todas covers every status except DISCARDED', () => {
    const covered = new Set(allStatuses(filterByKey('all')));
    assert.deepEqual([...covered].sort(), Object.values(STATUS).filter((s) => s !== STATUS.DISCARDED).sort());
  });

  it('Todas is ONE stream: status inSet of the five statuses', () => {
    const { streams } = filterByKey('all');
    assert.equal(streams.length, 1);
    assert.equal(streams[0].length, 1);
    assert.equal(streams[0][0].fieldName, 'status');
    assert.equal(streams[0][0].operator, 'inSet');
    assert.deepEqual([...streams[0][0].value].sort(),
      ['CONFIRMED', 'ERROR', 'PENDING_REVIEW', 'PROCESSING', 'READY']);
  });

  it('Pendientes is PROCESSING + PENDING_REVIEW + READY', () => {
    const { streams } = filterByKey('pending');
    assert.equal(streams.length, 1);
    assert.deepEqual([...streams[0][0].value].sort(), ['PENDING_REVIEW', 'PROCESSING', 'READY']);
  });

  it('the Con errores, Confirmadas and Descartadas tabs are one equals-criterion each', () => {
    assert.deepEqual(filterByKey('error').streams, [[{ fieldName: 'status', operator: 'equals', value: 'ERROR' }]]);
    assert.deepEqual(filterByKey('confirmed').streams, [[{ fieldName: 'status', operator: 'equals', value: 'CONFIRMED' }]]);
    assert.deepEqual(filterByKey('discarded').streams, [[{ fieldName: 'status', operator: 'equals', value: 'DISCARDED' }]]);
  });

  it('an unknown key falls back to Todas', () => {
    assert.equal(filterByKey('nope').key, 'all');
    assert.equal(filterByKey(undefined).key, 'all');
  });
});

describe('counters', () => {
  it('has one count query per tab except all, equal to that tab\'s criteria', () => {
    assert.deepEqual(Object.keys(COUNT_QUERIES).sort(), ['confirmed', 'discarded', 'error', 'pending']);
    for (const key of Object.keys(COUNT_QUERIES)) assert.deepEqual(COUNT_QUERIES[key], filterByKey(key).streams[0]);
  });

  it('withAllCount adds all = pending + error + confirmed (never discarded)', () => {
    assert.deepEqual(withAllCount({ pending: 3, error: 2, confirmed: 5, discarded: 100 }),
      { pending: 3, error: 2, confirmed: 5, discarded: 100, all: 10 });
  });

  it('withAllCount is null while any counter is unknown', () => {
    assert.equal(withAllCount(null), null);
    assert.equal(withAllCount({ pending: 1, error: 2 }), null);
    assert.equal(withAllCount({ pending: 1, error: null, confirmed: 3 }), null);
  });

  it('workCount (title counter) is pending + error', () => {
    assert.equal(workCount({ pending: 4, error: 3, confirmed: 99 }), 7);
    assert.equal(workCount({ pending: 0, error: 0 }), 0);
  });

  it('workCount is null when pending or error is unknown', () => {
    assert.equal(workCount(null), null);
    assert.equal(workCount({ pending: 4 }), null);
    assert.equal(workCount({ error: 4 }), null);
  });
});

describe('row predicates', () => {
  it('only PENDING_REVIEW, READY and ERROR rows are selectable', () => {
    for (const status of ['PENDING_REVIEW', 'READY', 'ERROR']) assert.equal(isSelectableRow({ status }), true, status);
    for (const status of ['PROCESSING', 'CONFIRMED', 'DISCARDED', 'WHATEVER']) assert.equal(isSelectableRow({ status }), false, status);
    assert.equal(isSelectableRow(null), false);
    assert.equal(isSelectableRow(undefined), false);
  });

  it('isProcessingRow is true only for PROCESSING', () => {
    assert.equal(isProcessingRow({ status: 'PROCESSING' }), true);
    assert.equal(isProcessingRow({ status: 'READY' }), false);
    assert.equal(isProcessingRow(null), false);
  });
});

describe('buildListQuery', () => {
  const criteria = [{ fieldName: 'status', operator: 'equals', value: 'ERROR' }];

  it('pages newest first, with the vendor tax id and the invoice document-number extra properties and no _noCount', () => {
    const q = new URLSearchParams(buildListQuery({ criteria, startRow: 0, endRow: 50 }));
    assert.equal(q.get('_startRow'), '0');
    assert.equal(q.get('_endRow'), '50');
    assert.equal(q.get('_sortBy'), '-created');
    assert.equal(q.get('_extraProperties'), 'businessPartner.taxID,invoice.documentNo,duplicateOfInvoice.documentNo');
    assert.equal(q.has('_noCount'), false);
    assert.deepEqual(JSON.parse(q.get('criteria')), criteria);
  });

  it('a counter read sets _noCount=false', () => {
    const q = new URLSearchParams(buildListQuery({ criteria, startRow: 0, endRow: 0, exactCount: true }));
    assert.equal(q.get('_noCount'), 'false');
    assert.equal(q.get('_sortBy'), '-created');
  });

  it('omits criteria when none are given', () => {
    const q = new URLSearchParams(buildListQuery({ criteria: [], startRow: 5, endRow: 9 }));
    assert.equal(q.has('criteria'), false);
  });
});

describe('idsCriteria', () => {
  it('builds an inSet criterion on id', () => {
    assert.deepEqual(idsCriteria(['a', 'b']), [{ fieldName: 'id', operator: 'inSet', value: ['a', 'b'] }]);
  });
});

describe('isViewActive (ETP-6361)', () => {
  it('an empty or missing view is not active', () => {
    assert.equal(isViewActive(EMPTY_VIEW), false);
    assert.equal(isViewActive(null), false);
    assert.equal(isViewActive(undefined), false);
  });
  it('the free-text search is gone: a stray `q` does not make the view active nor reach the criteria', () => {
    assert.equal('q' in EMPTY_VIEW, false);
    assert.equal(isViewActive({ ...EMPTY_VIEW, q: 'acme' }), false);
    assert.deepEqual(composeCriteria([], { ...EMPTY_VIEW, q: 'acme' }), []);
  });
  for (const [name, over] of [
    ['a vendor', { vendorId: 'V1' }], ['an origin', { origin: 'EMAIL' }],
    ['a from date', { from: '2026-08-01' }], ['a to date', { to: '2026-08-31' }],
  ]) {
    it(`${name} makes it active`, () => {
      assert.equal(isViewActive({ ...EMPTY_VIEW, ...over }), true);
    });
  }
  it('the vendor label or the range popover value alone do not make it active', () => {
    assert.equal(isViewActive({ ...EMPTY_VIEW, vendorName: 'ACME', dateRange: { from: 'x' } }), false);
  });
});

describe('composeCriteria (ETP-6361)', () => {
  const TAB = [{ fieldName: 'status', operator: 'inSet', value: ['READY'] }];
  const flatten = (c) => (Array.isArray(c) ? c : c.criteria);

  it('without a view it is the tab leaves as a plain array', () => {
    assert.deepEqual(composeCriteria(TAB), TAB);
    assert.deepEqual(composeCriteria(TAB, EMPTY_VIEW), TAB);
    assert.deepEqual(composeCriteria(TAB, null), TAB);
  });

  it('a null tab gives an empty array', () => {
    assert.deepEqual(composeCriteria(null, EMPTY_VIEW), []);
  });

  it('the vendor filter is `businessPartner equals <id>`, ANDed and never inside an or', () => {
    const c = composeCriteria(TAB, { ...EMPTY_VIEW, vendorId: 'V1' });
    assert.deepEqual(c, [...TAB, { fieldName: 'businessPartner', operator: 'equals', value: 'V1' }]);
  });

  /** Runs `fn` with the process time zone pinned, then restores it (the offset rides on each bound). */
  const inZone = (tz, fn) => {
    const previous = process.env.TZ;
    process.env.TZ = tz;
    try { return fn(); } finally {
      if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous;
    }
  };

  it('the upload date range filters creationDate (not `created`), inclusive on both ends, each bound with the viewer UTC offset', () => {
    inZone('America/Argentina/Cordoba', () => {
      const c = composeCriteria(TAB, { ...EMPTY_VIEW, from: '2026-08-01', to: '2026-08-31' });
      assert.deepEqual(c.slice(TAB.length), [
        { fieldName: 'creationDate', operator: 'greaterOrEqual', value: '2026-08-01', minutesTimezoneOffset: -180 },
        { fieldName: 'creationDate', operator: 'lessOrEqual', value: '2026-08-31', minutesTimezoneOffset: -180 },
      ]);
    });
  });

  it('the offset is the one in force on each picked day (daylight saving moves it between the bounds)', () => {
    inZone('Europe/Madrid', () => {
      const c = composeCriteria([], { ...EMPTY_VIEW, from: '2026-01-15', to: '2026-07-15' });
      assert.deepEqual(c.map((l) => l.minutesTimezoneOffset), [60, 120]);
    });
  });

  it('a UTC client sends 0, never -0', () => {
    inZone('UTC', () => {
      const [leaf] = composeCriteria([], { ...EMPTY_VIEW, from: '2026-08-01' });
      assert.ok(Object.is(leaf.minutesTimezoneOffset, 0));
    });
  });

  it('an unreadable day is sent without an offset', () => {
    inZone('America/Argentina/Cordoba', () => {
      assert.deepEqual(flatten(composeCriteria([], { ...EMPTY_VIEW, from: 'soon' })),
        [{ fieldName: 'creationDate', operator: 'greaterOrEqual', value: 'soon' }]);
    });
  });

  it('only one end of the range gives one leaf', () => {
    inZone('America/Argentina/Cordoba', () => {
      assert.deepEqual(flatten(composeCriteria([], { ...EMPTY_VIEW, from: '2026-08-01' })),
        [{ fieldName: 'creationDate', operator: 'greaterOrEqual', value: '2026-08-01', minutesTimezoneOffset: -180 }]);
      assert.deepEqual(flatten(composeCriteria([], { ...EMPTY_VIEW, to: '2026-08-31' })),
        [{ fieldName: 'creationDate', operator: 'lessOrEqual', value: '2026-08-31', minutesTimezoneOffset: -180 }]);
    });
  });

  it('the origin filter is `source equals` for the known origins', () => {
    assert.deepEqual(ORIGINS, ['UPLOAD', 'EMAIL']);
    for (const origin of ORIGINS) {
      assert.deepEqual(composeCriteria([], { ...EMPTY_VIEW, origin }), [{ fieldName: 'source', operator: 'equals', value: origin }]);
    }
  });

  it('an unknown origin is ignored', () => {
    assert.deepEqual(composeCriteria([], { ...EMPTY_VIEW, origin: 'FAX' }), []);
  });

  it('every filter together is ONE flat array (implicit AND): the tab, then vendor, origin and the date range', () => {
    const c = composeCriteria(TAB, { vendorId: 'V', vendorName: 'N', origin: 'EMAIL', dateRange: null, from: '2026-01-01', to: '2026-02-01' });
    assert.ok(Array.isArray(c));
    assert.deepEqual(c.map((l) => l.fieldName), ['status', 'businessPartner', 'source', 'creationDate', 'creationDate']);
  });

  it('the view reaches the request as the criteria param, with no criteria param for an empty list', () => {
    const q = new URLSearchParams(buildListQuery({ criteria: composeCriteria([], EMPTY_VIEW), startRow: 0, endRow: 10 }));
    assert.equal(q.has('criteria'), false);
    const q2 = new URLSearchParams(buildListQuery({ criteria: composeCriteria(TAB, { ...EMPTY_VIEW, vendorId: 'V1' }), startRow: 0, endRow: 10 }));
    assert.deepEqual(JSON.parse(q2.get('criteria')), [...TAB, { fieldName: 'businessPartner', operator: 'equals', value: 'V1' }]);
  });
});

describe('sortParam / nextSort / DEFAULT_SORT (ETP-6361)', () => {
  it('the default sort is the upload date, newest first', () => {
    assert.deepEqual(DEFAULT_SORT, { key: 'created', dir: 'desc' });
    assert.equal(sortParam(DEFAULT_SORT), '-created');
    assert.equal(sortParam(undefined), '-created');
  });

  it('an ascending sort is the bare key, a descending one is `-` prefixed', () => {
    assert.equal(sortParam({ key: 'fileName', dir: 'asc' }), 'fileName');
    assert.equal(sortParam({ key: 'grandTotalAmount', dir: 'desc' }), '-grandTotalAmount');
  });

  it('an unknown key falls back to the default sort', () => {
    assert.equal(sortParam({ key: 'nope', dir: 'asc' }), '-created');
  });

  it('every sortable key round-trips', () => {
    for (const key of SORT_KEYS) {
      assert.equal(sortParam({ key, dir: 'asc' }), key);
      assert.equal(sortParam({ key, dir: 'desc' }), `-${key}`);
    }
  });

  it('a new column starts in its natural direction: dates and amounts descending, text ascending', () => {
    assert.deepEqual(nextSort(DEFAULT_SORT, 'invoiceDate'), { key: 'invoiceDate', dir: 'desc' });
    assert.deepEqual(nextSort(DEFAULT_SORT, 'grandTotalAmount'), { key: 'grandTotalAmount', dir: 'desc' });
    assert.deepEqual(nextSort(DEFAULT_SORT, 'fileName'), { key: 'fileName', dir: 'asc' });
    assert.deepEqual(nextSort(DEFAULT_SORT, 'status'), { key: 'status', dir: 'asc' });
  });

  it('a click on the active column flips its direction, and again flips it back', () => {
    const asc = nextSort({ key: 'fileName', dir: 'desc' }, 'fileName');
    assert.deepEqual(asc, { key: 'fileName', dir: 'asc' });
    assert.deepEqual(nextSort(asc, 'fileName'), { key: 'fileName', dir: 'desc' });
    assert.deepEqual(nextSort(DEFAULT_SORT, 'created'), { key: 'created', dir: 'asc' });
  });

  it('the list query sends the sort as _sortBy', () => {
    const q = new URLSearchParams(buildListQuery({ criteria: [], startRow: 0, endRow: 5, sort: { key: 'sender', dir: 'desc' } }));
    assert.equal(q.get('_sortBy'), '-sender');
  });
});

describe('rowInFilter (does a row still belong to its tab?)', () => {
  const S = STATUS;
  // tab -> the statuses that belong to it. Everything else must leave the tab.
  const members = {
    all: [S.PROCESSING, S.PENDING_REVIEW, S.READY, S.ERROR, S.CONFIRMED],
    pending: [S.PROCESSING, S.PENDING_REVIEW, S.READY],
    error: [S.ERROR],
    confirmed: [S.CONFIRMED],
    discarded: [S.DISCARDED],
  };
  const statuses = [S.PROCESSING, S.PENDING_REVIEW, S.READY, S.ERROR, S.CONFIRMED, S.DISCARDED];

  it('covers every tab and every status of the model', () => {
    assert.deepEqual(Object.keys(members), INBOX_FILTERS.map((f) => f.key));
    assert.deepEqual([...statuses].sort(), Object.values(S).sort());
  });

  for (const [tab, belongs] of Object.entries(members)) {
    for (const status of statuses) {
      const expected = belongs.includes(status);
      it(`${tab} ${expected ? 'keeps' : 'drops'} a ${status} row`, () => {
        assert.equal(rowInFilter({ id: 'x', status }, tab), expected);
      });
    }
    it(`${tab} keeps a row without a status (nothing to compare)`, () => {
      assert.equal(rowInFilter({ id: 'x' }, tab), true);
      assert.equal(rowInFilter({ id: 'x', status: null }, tab), true);
    });
  }
});
