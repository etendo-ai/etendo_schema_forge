// @covers tools/app-shell/src/hooks/useEntity.js
import { renderHook, act, waitFor } from '@testing-library/react';
import { useEntity } from '../useEntity';

/**
 * Covers the list-query composition internals of useEntity that are only
 * reachable by actually running the hook: `applyFilterParams` /
 * `extractCriteriaFromFilter` (how baseFilter, columnFilters and trailingFilter
 * collapse into a SINGLE `criteria=` param) and `deriveRecordId` /
 * `normalizeRows` (how list rows without a plain `id` get one).
 *
 * Emitting more than one `criteria=` param silently drops all but one on the
 * backend, so the single-param invariant is the contract under test here.
 */

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock('@/auth/AuthContext.jsx', () => ({
  useAuth: () => ({ logout: vi.fn() }),
}));

vi.mock('@/i18n', () => ({
  useUI: () => (key) => key,
}));

const defaultOpts = {
  token: 'test-token',
  apiBaseUrl: 'http://localhost/api',
};

/** Query string of the Nth fetch call, parsed. */
function paramsOfCall(index = 0) {
  const url = globalThis.fetch.mock.calls[index][0];
  return new URLSearchParams(url.split('?')[1] ?? '');
}

/** All `criteria` params of the Nth fetch call (to assert there is exactly one). */
function criteriaOfCall(index = 0) {
  return paramsOfCall(index).getAll('criteria');
}

function renderList(opts = {}, rows = []) {
  globalThis.fetch.mockResolvedValue({
    ok: true,
    json: async () => ({ response: { data: rows } }),
  });
  return renderHook(() => useEntity('header', null, { ...defaultOpts, ...opts }));
}

describe('useEntity — list query composition', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('baseFilter parsing', () => {
    it('emits no criteria param when there is no filter at all', async () => {
      const { result } = renderList();
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(criteriaOfCall()).toEqual([]);
    });

    it('forwards non-criteria pairs of baseFilter as passthrough query params', async () => {
      const { result } = renderList({ baseFilter: 'active=true&salesTransaction=Y' });
      await waitFor(() => expect(result.current.loading).toBe(false));

      const params = paramsOfCall();
      expect(params.get('active')).toBe('true');
      expect(params.get('salesTransaction')).toBe('Y');
      expect(params.getAll('criteria')).toEqual([]);
    });

    it('URL-decodes passthrough values', async () => {
      const { result } = renderList({ baseFilter: `label=${encodeURIComponent('a & b')}` });
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(paramsOfCall().get('label')).toBe('a & b');
    });

    it('parses a criteria entry carrying a single object', async () => {
      const criteria = JSON.stringify({ fieldName: 'docStatus', operator: 'equals', value: 'DR' });
      const { result } = renderList({ baseFilter: `criteria=${encodeURIComponent(criteria)}` });
      await waitFor(() => expect(result.current.loading).toBe(false));

      const emitted = criteriaOfCall();
      expect(emitted).toHaveLength(1);
      expect(JSON.parse(emitted[0])).toEqual([
        { fieldName: 'docStatus', operator: 'equals', value: 'DR' },
      ]);
    });

    it('parses a criteria entry carrying an array and keeps every element', async () => {
      const criteria = JSON.stringify([
        { fieldName: 'a', operator: 'equals', value: 1 },
        { fieldName: 'b', operator: 'equals', value: 2 },
      ]);
      const { result } = renderList({ baseFilter: `criteria=${encodeURIComponent(criteria)}` });
      await waitFor(() => expect(result.current.loading).toBe(false));

      expect(JSON.parse(criteriaOfCall()[0])).toHaveLength(2);
    });

    it('skips malformed criteria JSON instead of throwing', async () => {
      const { result } = renderList({ baseFilter: 'criteria=%7Bnot-json&active=true' });
      await waitFor(() => expect(result.current.loading).toBe(false));

      expect(criteriaOfCall()).toEqual([]);
      expect(paramsOfCall().get('active')).toBe('true');
    });

    it('ignores empty and value-less fragments of the filter string', async () => {
      const { result } = renderList({ baseFilter: '&&justAKey&active=true' });
      await waitFor(() => expect(result.current.loading).toBe(false));

      const params = paramsOfCall();
      expect(params.get('active')).toBe('true');
      expect(params.has('justAKey')).toBe(false);
    });
  });

  describe('column filters', () => {
    it('translates a column filter into criteria via the column definition', async () => {
      const { result } = renderList({
        columnFilters: { docStatus: { type: 'set', values: ['CO'] } },
        columnDefs: { docStatus: { key: 'docStatus' } },
      });
      await waitFor(() => expect(result.current.loading).toBe(false));

      const emitted = criteriaOfCall();
      expect(emitted).toHaveLength(1);
      expect(JSON.stringify(JSON.parse(emitted[0]))).toContain('docStatus');
    });

    it('falls back to a bare { key } definition for an undeclared column', async () => {
      const { result } = renderList({
        columnFilters: { docStatus: { type: 'set', values: ['CO'] } },
      });
      await waitFor(() => expect(result.current.loading).toBe(false));

      expect(JSON.stringify(criteriaOfCall())).toContain('docStatus');
    });

    it('skips falsy column filter entries', async () => {
      const { result } = renderList({
        columnFilters: { docStatus: null, other: undefined },
      });
      await waitFor(() => expect(result.current.loading).toBe(false));

      expect(criteriaOfCall()).toEqual([]);
    });
  });

  describe('merging every filter layer', () => {
    it('collapses baseFilter + columnFilters + trailingFilter into ONE criteria param', async () => {
      const base = JSON.stringify({ fieldName: 'salesTransaction', operator: 'equals', value: true });
      const trailing = JSON.stringify({ fieldName: 'processed', operator: 'equals', value: false });

      const { result } = renderList({
        baseFilter: `criteria=${encodeURIComponent(base)}`,
        columnFilters: { docStatus: { type: 'set', values: ['CO'] } },
        columnDefs: { docStatus: { key: 'docStatus' } },
        trailingFilter: `criteria=${encodeURIComponent(trailing)}`,
      });
      await waitFor(() => expect(result.current.loading).toBe(false));

      const emitted = criteriaOfCall();
      expect(emitted).toHaveLength(1);

      const parsed = JSON.parse(emitted[0]);
      expect(Array.isArray(parsed)).toBe(true);
      const serialized = JSON.stringify(parsed);
      expect(serialized).toContain('salesTransaction');
      expect(serialized).toContain('docStatus');
      expect(serialized).toContain('processed');
    });

    it('preserves the composition order base → column → trailing', async () => {
      const base = JSON.stringify({ fieldName: 'first' });
      const trailing = JSON.stringify({ fieldName: 'third' });

      const { result } = renderList({
        baseFilter: `criteria=${encodeURIComponent(base)}`,
        trailingFilter: `criteria=${encodeURIComponent(trailing)}`,
      });
      await waitFor(() => expect(result.current.loading).toBe(false));

      const parsed = JSON.parse(criteriaOfCall()[0]);
      expect(parsed.map(c => c.fieldName)).toEqual(['first', 'third']);
    });

    it('wraps everything in an outer AND when any layer is an AdvancedCriteria', async () => {
      const base = JSON.stringify({ fieldName: 'plain', operator: 'equals', value: 1 });
      const funnel = JSON.stringify({
        _constructor: 'AdvancedCriteria',
        operator: 'or',
        criteria: [{ fieldName: 'x' }, { fieldName: 'y' }],
      });

      const { result } = renderList({
        baseFilter: `criteria=${encodeURIComponent(base)}`,
        trailingFilter: `criteria=${encodeURIComponent(funnel)}`,
      });
      await waitFor(() => expect(result.current.loading).toBe(false));

      const parsed = JSON.parse(criteriaOfCall()[0]);
      expect(parsed._constructor).toBe('AdvancedCriteria');
      expect(parsed.operator).toBe('and');
      // The OR block stays nested (parenthesized) inside the outer AND.
      expect(parsed.criteria).toHaveLength(2);
      expect(parsed.criteria[1].operator).toBe('or');
    });

    it('keeps a flat array when no layer is an AdvancedCriteria', async () => {
      const base = JSON.stringify([{ fieldName: 'a' }, { fieldName: 'b' }]);
      const { result } = renderList({ baseFilter: `criteria=${encodeURIComponent(base)}` });
      await waitFor(() => expect(result.current.loading).toBe(false));

      const parsed = JSON.parse(criteriaOfCall()[0]);
      expect(Array.isArray(parsed)).toBe(true);
      expect(parsed._constructor).toBeUndefined();
    });

    it('merges passthrough params from BOTH baseFilter and trailingFilter', async () => {
      const { result } = renderList({
        baseFilter: 'active=true',
        trailingFilter: 'onlyMine=Y',
      });
      await waitFor(() => expect(result.current.loading).toBe(false));

      const params = paramsOfCall();
      expect(params.get('active')).toBe('true');
      expect(params.get('onlyMine')).toBe('Y');
    });
  });

  describe('applied to loadMore as well', () => {
    it('reuses the same single-criteria composition on the next page', async () => {
      const base = JSON.stringify({ fieldName: 'salesTransaction', operator: 'equals', value: true });
      const rows = Array.from({ length: 75 }, (_, i) => ({ id: `row-${i}` }));

      const { result } = renderList(
        { baseFilter: `criteria=${encodeURIComponent(base)}` },
        rows,
      );
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.hasMore).toBe(true);

      await act(async () => { result.current.loadMore(); });
      await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));

      const params = paramsOfCall(1);
      expect(params.get('_startRow')).toBe('75');
      expect(params.getAll('criteria')).toHaveLength(1);
      expect(JSON.parse(params.getAll('criteria')[0])[0].fieldName).toBe('salesTransaction');
    });
  });

  // ETP-6654 (#192): page 0 and the next pages must be requested with the SAME backend sort
  // key. Page 0 goes out before the table reports its columns (UI key `salePrice`), the next
  // page after (backend key `eTGOSalePrice`); two orderings of one list repeat and skip rows.
  describe('one backend query for every page of a list', () => {
    const SALE_PRICE = { salePrice: { key: 'salePrice', backendSortKey: 'eTGOSalePrice' } };
    const page = (n) => Array.from({ length: 75 }, (_, i) => ({ id: `row-${n}-${i}` }));

    it('loadMore extends the query of page 0 even when the columns arrive in between', async () => {
      globalThis.fetch.mockResolvedValue({ ok: true, json: async () => ({ response: { data: page(0) } }) });
      const { result, rerender } = renderHook(
        ({ columnDefs }) => useEntity('header', null, { ...defaultOpts, initialSortColumn: 'salePrice', columnDefs }),
        { initialProps: { columnDefs: {} } },
      );
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(paramsOfCall(0).get('_sortBy')).toBe('salePrice desc');

      rerender({ columnDefs: SALE_PRICE });
      await act(async () => { result.current.loadMore(); });
      await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));

      expect(paramsOfCall(1).get('_startRow')).toBe('75');
      expect(paramsOfCall(1).get('_sortBy')).toBe(paramsOfCall(0).get('_sortBy'));
    });

    it('exposes a listQueryKey that follows the resolved sort and never the row window', async () => {
      globalThis.fetch.mockResolvedValue({ ok: true, json: async () => ({ response: { data: page(0) } }) });
      const { result, rerender } = renderHook(
        ({ columnDefs }) => useEntity('header', null, { ...defaultOpts, initialSortColumn: 'salePrice', columnDefs }),
        { initialProps: { columnDefs: {} } },
      );
      await waitFor(() => expect(result.current.loading).toBe(false));
      const provisional = result.current.listQueryKey;
      expect(provisional).toContain('_sortBy=salePrice+desc');

      rerender({ columnDefs: SALE_PRICE });
      expect(result.current.listQueryKey).toContain('_sortBy=-eTGOSalePrice');
      expect(result.current.listQueryKey).not.toBe(provisional);

      await act(async () => { result.current.loadMore(); });
      expect(result.current.listQueryKey).not.toMatch(/_startRow|_endRow/);
    });
  });
});

describe('useEntity — buildDistinctQuery', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const crit = (fieldName, extra = {}) =>
    encodeURIComponent(JSON.stringify({ fieldName, operator: 'equals', value: 'x', ...extra }));
  const fieldsOf = (query) =>
    JSON.parse(new URLSearchParams(query).getAll('criteria')[0] ?? '[]').map((c) => c.fieldName);

  async function ready(opts) {
    const hook = renderList(opts);
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    return hook.result;
  }

  it('leaves the excluded column filter out and keeps every other layer', async () => {
    const result = await ready({
      baseFilter: `criteria=${crit('subsetTab')}&active=true`,
      columnFilters: {
        docStatus: { type: 'set', values: ['CO'] },
        bpartner: { type: 'set', values: ['BP1'] },
      },
      columnDefs: { docStatus: { key: 'docStatus' }, bpartner: { key: 'bpartner' } },
      trailingFilter: `criteria=${crit('advancedField')}`,
    });

    const query = result.current.buildDistinctQuery(['docStatus']);
    const fields = JSON.stringify(fieldsOf(query));
    expect(fields).toContain('subsetTab');
    expect(fields).toContain('bpartner');
    expect(fields).toContain('advancedField');
    expect(fields).not.toContain('docStatus');
    expect(new URLSearchParams(query).getAll('criteria')).toHaveLength(1);
    expect(new URLSearchParams(query).get('active')).toBe('true');
  });

  it('keeps a date-range criteria carried by the base filter', async () => {
    const range = encodeURIComponent(JSON.stringify([
      { fieldName: 'orderDate', operator: 'greaterOrEqual', value: '2026-01-01' },
      { fieldName: 'orderDate', operator: 'lessOrEqual', value: '2026-01-31' },
    ]));
    const result = await ready({
      baseFilter: `criteria=${range}`,
      columnFilters: { docStatus: { type: 'set', values: ['CO'] } },
      columnDefs: { docStatus: { key: 'docStatus' } },
    });

    const parsed = JSON.parse(new URLSearchParams(result.current.buildDistinctQuery(['docStatus'])).get('criteria'));
    expect(parsed.map((c) => c.operator)).toEqual(['greaterOrEqual', 'lessOrEqual']);
  });

  it('carries no sort or paging params', async () => {
    const result = await ready({ baseFilter: 'active=true' });
    const params = new URLSearchParams(result.current.buildDistinctQuery([]));
    expect(params.has('_sortBy')).toBe(false);
    expect(params.has('_startRow')).toBe(false);
    expect(params.has('_endRow')).toBe(false);
  });

  it('returns an empty string when there are no filters', async () => {
    const result = await ready();
    expect(result.current.buildDistinctQuery(['docStatus'])).toBe('');
    expect(result.current.buildDistinctQuery()).toBe('');
  });

  it('returns the same string for the same filters', async () => {
    const result = await ready({
      baseFilter: 'active=true',
      columnFilters: { docStatus: { type: 'set', values: ['CO'] } },
      columnDefs: { docStatus: { key: 'docStatus' } },
    });
    expect(result.current.buildDistinctQuery(['x'])).toBe(result.current.buildDistinctQuery(['x']));
  });

  it('treats excluding a key that is not set as a no-op', async () => {
    const result = await ready({
      baseFilter: 'active=true',
      columnFilters: { bpartner: { type: 'set', values: ['BP1'] } },
      columnDefs: { bpartner: { key: 'bpartner' } },
    });
    expect(result.current.buildDistinctQuery(['docStatus'])).toBe(result.current.buildDistinctQuery([]));
    expect(fieldsOf(result.current.buildDistinctQuery(['docStatus']))).toContain('bpartner');
  });

  it('keeps passthrough params when the only column filter is excluded', async () => {
    const result = await ready({
      baseFilter: 'active=true&salesTransaction=Y',
      columnFilters: { docStatus: { type: 'set', values: ['CO'] } },
      columnDefs: { docStatus: { key: 'docStatus' } },
    });
    const params = new URLSearchParams(result.current.buildDistinctQuery(['docStatus']));
    expect(params.get('active')).toBe('true');
    expect(params.get('salesTransaction')).toBe('Y');
    expect(params.has('criteria')).toBe(false);
  });
});

describe('useEntity — list row id derivation', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps an existing plain id untouched', async () => {
    const { result } = renderList({}, [{ id: 'ABC', name: 'row' }]);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items[0].id).toBe('ABC');
  });

  it('derives the id from the trailing segment of $ref', async () => {
    const { result } = renderList({}, [{ $ref: '/sws/neo/spec/header/REF-1/', name: 'row' }]);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items[0].id).toBe('REF-1');
    expect(result.current.items[0].name).toBe('row');
  });

  it('falls back to the self-named entity column when there is no id or $ref', async () => {
    // NEO returns some entities with the PK under a column named after the
    // entity itself (e.g. { header: 'H-1' }) rather than a plain `id`.
    const { result } = renderList({}, [{ header: 'H-1', name: 'row' }]);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items[0].id).toBe('H-1');
  });

  it('prefers a plain id over the self-named entity column', async () => {
    const { result } = renderList({}, [{ id: 'REAL', header: 'OTHER' }]);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items[0].id).toBe('REAL');
  });

  it('leaves a row with no derivable id without one', async () => {
    const { result } = renderList({}, [{ name: 'orphan' }]);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items[0].id).toBeUndefined();
    expect(result.current.items[0].name).toBe('orphan');
  });

  it('ignores an empty-string id and derives from $ref instead', async () => {
    const { result } = renderList({}, [{ id: '', $ref: '/x/y/FROM-REF' }]);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items[0].id).toBe('FROM-REF');
  });

  it('passes non-object rows through untouched', async () => {
    const { result } = renderList({}, ['plain-string', 42]);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items).toEqual(['plain-string', 42]);
  });

  it('tolerates a bare array payload instead of the NEO envelope', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [{ id: 'A' }, { id: 'B' }],
    });
    const { result } = renderHook(() => useEntity('header', null, defaultOpts));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items.map(r => r.id)).toEqual(['A', 'B']);
  });
});

describe('useEntity — overlapping list loads (latest wins)', () => {
  /** A fetch response whose resolution the test controls. */
  function deferredResponse() {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    return {
      promise,
      resolveWith: (rows) => resolve({ ok: true, json: async () => ({ response: { data: rows } }) }),
    };
  }

  const rowsOf = (n, prefix) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${i}` }));

  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the newer filtered page when the older unfiltered load resolves last', async () => {
    const unfiltered = deferredResponse();
    const filtered = deferredResponse();
    globalThis.fetch
      .mockReturnValueOnce(unfiltered.promise)
      .mockReturnValueOnce(filtered.promise);

    const criteria = JSON.stringify({ fieldName: 'name', operator: 'iContains', value: 'Vuelo' });
    const { result, rerender } = renderHook(
      ({ trailingFilter }) => useEntity('header', null, { ...defaultOpts, trailingFilter }),
      { initialProps: { trailingFilter: '' } },
    );

    // The restored filter arrives after mount, as it does when the Table reports its columns.
    rerender({ trailingFilter: `criteria=${encodeURIComponent(criteria)}` });
    act(() => { result.current.refresh(); });
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
    expect(criteriaOfCall(0)).toEqual([]);
    expect(criteriaOfCall(1)).toHaveLength(1);

    await act(async () => { filtered.resolveWith(rowsOf(2, 'filtered')); });
    await waitFor(() => expect(result.current.items).toHaveLength(2));

    await act(async () => { unfiltered.resolveWith(rowsOf(14, 'all')); });

    expect(result.current.items.map((r) => r.id)).toEqual(['filtered-0', 'filtered-1']);
    expect(result.current.loading).toBe(false);
  });

  it('ignores a failure of a superseded load instead of emptying the newer result', async () => {
    let rejectOld;
    const old = new Promise((_, reject) => { rejectOld = reject; });
    const newer = deferredResponse();
    globalThis.fetch
      .mockReturnValueOnce(old)
      .mockReturnValueOnce(newer.promise);
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const { result } = renderHook(() => useEntity('header', null, defaultOpts));
    act(() => { result.current.refresh(); });
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));

    await act(async () => { newer.resolveWith(rowsOf(3, 'new')); });
    await act(async () => { rejectOld(new Error('500')); });

    expect(result.current.items).toHaveLength(3);
    expect(result.current.hasMore).toBe(false);
  });

  it('keeps hasMore when a superseded next page fails after a reload', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ response: { data: rowsOf(75, 'p0') } }),
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useEntity('header', null, defaultOpts));
    await waitFor(() => expect(result.current.items).toHaveLength(75));

    let rejectPage;
    const stalePage = new Promise((_, reject) => { rejectPage = reject; });
    const reload = deferredResponse();
    globalThis.fetch
      .mockReturnValueOnce(stalePage)
      .mockReturnValueOnce(reload.promise);

    act(() => { result.current.loadMore(); });
    act(() => { result.current.refresh(); });
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(3));

    await act(async () => { reload.resolveWith(rowsOf(75, 'reload')); });
    await act(async () => { rejectPage(new Error('500')); });

    expect(result.current.items[0].id).toBe('reload-0');
    expect(result.current.hasMore).toBe(true);
    expect(result.current.loadingMore).toBe(false);
  });

  it('drops a next page that belongs to a query replaced by a reload', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ response: { data: rowsOf(75, 'p0') } }),
    });
    const { result } = renderHook(() => useEntity('header', null, defaultOpts));
    await waitFor(() => expect(result.current.items).toHaveLength(75));

    const stalePage = deferredResponse();
    const reload = deferredResponse();
    globalThis.fetch
      .mockReturnValueOnce(stalePage.promise)
      .mockReturnValueOnce(reload.promise);

    act(() => { result.current.loadMore(); });
    act(() => { result.current.refresh(); });
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(3));

    await act(async () => { reload.resolveWith(rowsOf(3, 'reload')); });
    await act(async () => { stalePage.resolveWith(rowsOf(10, 'stale')); });

    expect(result.current.items.map((r) => r.id)).toEqual(['reload-0', 'reload-1', 'reload-2']);
    expect(result.current.loadingMore).toBe(false);
  });
});

describe('useEntity — custom-field list params', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const CF_DEFS = { 'cf:A': { key: 'cf:A', customFieldId: 'A', attrSortDef: 'A' } };

  async function loadedParams(opts) {
    const { result } = renderList(opts);
    await waitFor(() => expect(result.current.loading).toBe(false));
    return paramsOfCall();
  }

  it('sends a custom-field sort as attrSortDef/attrSortDir with the window default as the only _sortBy', async () => {
    const params = await loadedParams({
      columnDefs: CF_DEFS,
      initialSortColumn: 'cf:A',
      initialSortDirection: 'asc',
      tieBreakSortColumn: 'documentNo',
      tieBreakSortDirection: 'desc',
    });
    expect(params.getAll('_sortBy')).toEqual(['documentNo desc']);
    expect(params.get('attrSortDef')).toBe('A');
    expect(params.get('attrSortDir')).toBe('asc');
  });

  it('sends attrSortDir=desc for a descending custom-field sort', async () => {
    const params = await loadedParams({ columnDefs: CF_DEFS, initialSortColumn: 'cf:A', initialSortDirection: 'desc' });
    expect(params.get('attrSortDir')).toBe('desc');
  });

  it('never names a custom field in _sortBy, even when the tie-break is one', async () => {
    const params = await loadedParams({
      columnDefs: CF_DEFS,
      initialSortColumn: 'cf:A',
      tieBreakSortColumn: 'cf:B',
      tieBreakSortDirection: 'asc',
    });
    expect(params.getAll('_sortBy')).toEqual(['creationDate asc']);
  });

  it('sorts by the tie-break alone for a custom-field sort whose column is not known', async () => {
    const params = await loadedParams({ initialSortColumn: 'cf:UNKNOWN', initialSortDirection: 'asc' });
    expect(params.getAll('_sortBy')).toEqual(['creationDate desc']);
    expect(params.has('attrSortDef')).toBe(false);
    expect(params.has('attrSortDir')).toBe(false);
  });

  it('keeps a plain sort as _sortBy with no attr sort params', async () => {
    const params = await loadedParams({ initialSortColumn: 'documentNo', initialSortDirection: 'asc' });
    expect(params.getAll('_sortBy')).toEqual(['documentNo asc']);
    expect(params.has('attrSortDef')).toBe(false);
  });

  // ETP-6766: the NEO query parameter guard refuses `col none` with 400, and a selector's raw value is a UUID.
  it.each([
    ['a missing direction', 'documentNo', null, 'documentNo asc'],
    ['a none direction', 'documentNo', 'none', 'documentNo asc'],
    ['a selector column ascending', 'partner', 'asc', 'partner$_identifier'],
    ['a selector column descending', 'partner', 'desc', '-partner$_identifier'],
  ])('sends a sort term the backend accepts for %s', async (_name, initialSortColumn, initialSortDirection, expected) => {
    const params = await loadedParams({
      columnDefs: { partner: { key: 'partner', type: 'selector' } },
      initialSortColumn,
      initialSortDirection,
    });
    expect(params.getAll('_sortBy')).toEqual([expected]);
  });

  it('asks for attrGrid=true only when enabled', async () => {
    expect((await loadedParams({ attrGrid: true })).get('attrGrid')).toBe('true');
    globalThis.fetch.mockClear();
    expect((await loadedParams({})).has('attrGrid')).toBe(false);
  });

  it('keeps attrFilters in buildDistinctQuery, strips the other attr params and keeps the rest', async () => {
    const attrFilters = encodeURIComponent(JSON.stringify([{ definitionId: 'A', operator: 'equals', value: 1 }]));
    const { result } = renderList({
      baseFilter: `attrFilters=${attrFilters}&attrSortDef=A&attrSortDir=asc&active=true`,
      trailingFilter: 'attrGrid=true',
      attrGrid: true,
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(paramsOfCall().get('attrFilters')).not.toBeNull();

    const distinct = new URLSearchParams(result.current.buildDistinctQuery());
    for (const key of ['attrGrid', 'attrSortDef', 'attrSortDir']) expect(distinct.has(key)).toBe(false);
    expect(JSON.parse(distinct.get('attrFilters'))).toEqual([{ definitionId: 'A', operator: 'equals', value: 1 }]);
    expect(distinct.get('active')).toBe('true');
  });

  it('sets listError to the HTTP status of a failed list load and resets it on success', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    globalThis.fetch.mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({}) });
    const { result } = renderHook(() => useEntity('header', null, defaultOpts));
    await waitFor(() => expect(result.current.listError).toBe(400));
    expect(result.current.items).toEqual([]);

    globalThis.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ response: { data: [{ id: '1' }] } }) });
    await act(async () => { result.current.refresh(); });
    await waitFor(() => expect(result.current.listError).toBeNull());
    expect(result.current.items).toHaveLength(1);
  });

  it('reports listError 0 for a failure without an HTTP status', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    globalThis.fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { result } = renderHook(() => useEntity('header', null, defaultOpts));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.listError).toBe(0);
  });
});
