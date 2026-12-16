// @covers tools/app-shell/src/hooks/useEntity.js
/**
 * ETP-4563 [SEC T01 2/3] — RED tests for integrating the app-shell-core shared
 * cache into useEntity.
 *
 * These assert the target caching behavior and are expected to FAIL until the
 * GREEN integration lands: today useEntity fetches directly on every mount with
 * no shared cache, so cross-mount reuse, dedup, and mutation-driven invalidation
 * do not happen.
 *
 * Run under the LOCAL_CORE profile so @etendo-ai/app-shell-core resolves to
 * the sibling schema_forge_core source (feature/ETP-4562, which ships the cache):
 *   cd tools/app-shell && LOCAL_CORE=1 npx vitest run src/hooks/__tests__/useEntity.cache.vitest.jsx
 */
import { renderHook, act, waitFor } from '@testing-library/react';
import { AuthProvider, createMemoryAuthStorage } from '@etendo-ai/app-shell-core/auth';
import { DataProvider } from '@etendo-ai/app-shell-core/data';
import { createQueryCache } from '@etendo-ai/app-shell-core/data';
import { toast } from 'sonner';
import { useEntity } from '../useEntity';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { buildCustomAddModalOnSaved } from '../../components/contract-ui/detailViewHelpers.jsx';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
vi.mock('@/i18n', () => ({ useUI: () => (key) => key }));
vi.mock('@/auth/useLogout.js', () => ({ useLogout: () => vi.fn() }));

const API = 'http://localhost/api';
const TOKEN = 'test-token';
const SESSION = { token: TOKEN, selectedRole: { id: 'r1' }, selectedOrg: { id: 'o1' } };

const jsonOk = (data) => ({ ok: true, status: 200, json: async () => ({ response: { data } }) });
const recordOk = (record) => ({ ok: true, status: 200, json: async () => ({ response: { data: [record] } }) });

/**
 * A fetch mock that routes by method+path and counts calls per logical query.
 * Returns { fetch, counts } where counts is keyed by a coarse label.
 */
function makeFetch(overrides = {}) {
  const counts = {};
  const bump = (k) => { counts[k] = (counts[k] || 0) + 1; };
  const fetchMock = vi.fn(async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    const u = new URL(url, 'http://localhost');
    const path = u.pathname.replace('/api', '');
    if (overrides.handler) {
      const res = overrides.handler({ method, path, url, opts, u });
      if (res) { bump(res._label || `${method} ${path}`); return res; }
    }
    // Defaults
    if (method === 'GET' && /^\/header\/[^/]+$/.test(path)) { bump('record'); return recordOk({ id: path.split('/')[2], name: 'R', _amt: 1 }); }
    if (method === 'GET' && path === '/header') { bump('list'); return jsonOk([{ id: '1', name: 'Item 1' }]); }
    if (method === 'GET' && path === '/lines') { bump('children'); return jsonOk([{ id: 'c1' }]); }
    if (method === 'PATCH') { bump('patch'); return recordOk({ id: path.split('/')[2], name: 'patched' }); }
    if (method === 'POST') { bump('post'); return recordOk({ id: 'new-1', name: 'created' }); }
    if (method === 'DELETE') { bump('delete'); return { ok: true, status: 200, json: async () => ({}) }; }
    bump('other');
    return jsonOk([]);
  });
  return { fetchMock, counts };
}

function makeWrapper(cache) {
  return function Wrapper({ children }) {
    // restoreSession={null}: the cache is the subject, not session restore.
    // Under ETP-4576 credentialMode 'auto' the restore fires on mount, fails
    // with no server, and its catch clears the token — flipping the cache
    // identity (token ?? csrfToken) and firing cache.clear(). Opt out.
    return (
      <AuthProvider storage={createMemoryAuthStorage(SESSION)} initialSession={SESSION} restoreSession={null}>
        <DataProvider cache={cache}>{children}</DataProvider>
      </AuthProvider>
    );
  };
}

const opts = (extra = {}) => ({ token: TOKEN, apiBaseUrl: API, specName: 'contact', ...extra });

describe('useEntity — shared cache integration (ETP-4563)', () => {
  let cache, wrapper;
  beforeEach(() => {
    cache = createQueryCache();      // one cache shared across mounts in a test
    wrapper = makeWrapper(cache);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('2. detail → list reuses the cached list without another request during freshness', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts()), { wrapper });
    await waitFor(() => expect(a.result.current.items.length).toBe(1));
    expect(counts.list).toBe(1);
    a.unmount();

    // Navigate back to the list: a fresh mount with identical params.
    const b = renderHook(() => useEntity('header', 'lines', opts()), { wrapper });
    await waitFor(() => expect(b.result.current.items.length).toBe(1));
    expect(counts.list).toBe(1); // served from cache, no second request
  });

  // ETP-6654 — the page-0 key is the RESOLVED query. A page fetched while the table's columns
  // were unknown (UI sort key) must not be served as the page of the final backend key.
  it('2c. a list cached under a provisional sort key is not a hit for the resolved backend key', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;
    const listCalls = () => fetchMock.mock.calls.filter(([u]) => new URL(u, 'http://localhost').pathname.endsWith('/header'));
    const sortOf = (i) => new URL(listCalls()[i][0], 'http://localhost').searchParams.get('_sortBy');

    const a = renderHook(() => useEntity('header', 'lines', opts({ initialSortColumn: 'salePrice' })), { wrapper });
    await waitFor(() => expect(a.result.current.items.length).toBe(1));
    a.unmount();

    const columnDefs = { salePrice: { key: 'salePrice', backendSortKey: 'eTGOSalePrice' } };
    const b = renderHook(() => useEntity('header', 'lines', opts({ initialSortColumn: 'salePrice', columnDefs })), { wrapper });
    await waitFor(() => expect(counts.list).toBe(2));
    expect(sortOf(0)).toBe('salePrice desc');
    expect(sortOf(1)).toBe('-eTGOSalePrice');
    b.unmount();
  });

  it('1. list → detail reuses a previously loaded full record within freshness', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { a.result.current.fetchById('42'); });
    await waitFor(() => expect(a.result.current.selected?.id).toBe('42'));
    expect(counts.record).toBe(1);
    a.unmount();

    const b = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { b.result.current.fetchById('42'); });
    await waitFor(() => expect(b.result.current.selected?.id).toBe('42'));
    expect(counts.record).toBe(1); // reused from cache
  });

  // ETP-5265 QA follow-up (2) — `fetchById` returns the refetch promise so a caller can
  // stay busy until the record is genuinely back. DetailView's `onRefresh` prop is
  // literally `() => hook.fetchById?.(id, { force: true })`, and the goods-shipment /
  // goods-receipt Confirm flow awaits it to keep the button's spinner up; before the
  // `return` was added it awaited `undefined` and resumed immediately.
  it('2b. fetchById returns an awaitable promise that settles once the record is loaded', async () => {
    const { fetchMock } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });

    let returned;
    await act(async () => { returned = a.result.current.fetchById('42'); });
    expect(typeof returned?.then).toBe('function');
    await act(async () => { await returned; });
    expect(a.result.current.selected?.id).toBe('42');

    // The id guard still short-circuits to undefined, exactly as before.
    let guarded = 'unset';
    await act(async () => { guarded = a.result.current.fetchById(''); });
    expect(guarded).toBeUndefined();
  });

  it('3. two consumers requesting the same record share a single request', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    const b = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => {
      a.result.current.fetchById('7');
      b.result.current.fetchById('7');
    });
    await waitFor(() => {
      expect(a.result.current.selected?.id).toBe('7');
      expect(b.result.current.selected?.id).toBe('7');
    });
    expect(counts.record).toBe(1); // deduplicated
  });

  it('4. different filters, specs, entities, or parent IDs never collide', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ baseFilter: 'active=true' })), { wrapper });
    await waitFor(() => expect(a.result.current.items.length).toBe(1));
    const b = renderHook(() => useEntity('header', 'lines', opts({ baseFilter: 'active=false' })), { wrapper });
    await waitFor(() => expect(b.result.current.items.length).toBe(1));

    expect(counts.list).toBe(2); // distinct filters → distinct keys → two requests
  });

  it('8. explicit refresh forces a new request even when data is fresh', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts()), { wrapper });
    await waitFor(() => expect(a.result.current.items.length).toBe(1));
    expect(counts.list).toBe(1);

    await act(async () => { a.result.current.refresh(); });
    await waitFor(() => expect(counts.list).toBe(2)); // forced reload hit the network
  });

  it('5. a PATCH updates the record cache and invalidates the list', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts()), { wrapper });
    await waitFor(() => expect(a.result.current.items.length).toBe(1));
    expect(counts.list).toBe(1);

    await act(async () => {
      a.result.current.handleSelect({ id: '1', name: 'Item 1' });
      a.result.current.handleChange('name', 'edited');
    });
    await act(async () => { await a.result.current.handleSave(); });
    expect(counts.patch).toBe(1);
    a.unmount();

    // The list was invalidated by the save → remount must refetch.
    const b = renderHook(() => useEntity('header', 'lines', opts()), { wrapper });
    await waitFor(() => expect(b.result.current.items.length).toBe(1));
    expect(counts.list).toBe(2);
  });

  it('7. a DELETE evicts the record from cache and invalidates the list', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { a.result.current.fetchById('9'); });
    await waitFor(() => expect(a.result.current.selected?.id).toBe('9'));
    expect(counts.record).toBe(1);

    await act(async () => { await a.result.current.handleDelete(); });
    expect(counts.delete).toBe(1);
    a.unmount();

    // Record evicted → a fresh detail load of the same id refetches.
    const b = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { b.result.current.fetchById('9'); });
    await waitFor(() => expect(b.result.current.selected?.id).toBe('9'));
    expect(counts.record).toBe(2);
  });

  it('6. adding a child invalidates its own children collection (and, per ETP-5366, the parent entity cache too — see test 19)', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    // Load parent p1 (fetchById also loads its children into the cache).
    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { a.result.current.fetchById('p1'); });
    await waitFor(() => expect(counts.children).toBe(1));

    // Re-reading the same children reuses the cache (no new request).
    await act(async () => { await a.result.current.fetchChildren('p1'); });
    await waitFor(() => expect(counts.children).toBe(1));

    // Adding a child under the selected parent invalidates that collection,
    // so the next children read refetches. NOTE: as of ETP-5366, handleAddChild
    // ALSO invalidates the parent entity's own list/record cache (invalidateEntityCache) —
    // this test only exercises the children-collection side of that; test 19 below
    // covers the parent-entity side explicitly.
    await act(async () => { await a.result.current.handleAddChild({ qty: 1 }); });
    await waitFor(() => expect(counts.children).toBeGreaterThanOrEqual(2));
  });

  it('9. an older delayed record response cannot overwrite a newer mutation result', async () => {
    let releaseSlow;
    const slow = new Promise((r) => { releaseSlow = r; });
    const { fetchMock } = makeFetch({
      handler: ({ method, path }) => {
        if (method === 'GET' && path === '/header/5') {
          // resolve only when released, with STALE data
          return { ok: true, status: 200, _label: 'record', json: async () => { await slow; return { response: { data: [{ id: '5', name: 'STALE' }] } }; } };
        }
        if (method === 'PATCH' && path === '/header/5') {
          // the save echoes back the freshly persisted value
          return { ok: true, status: 200, _label: 'patch', json: async () => ({ response: { data: [{ id: '5', name: 'FRESH' }] } }) };
        }
        return null;
      },
    });
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { a.result.current.fetchById('5'); });               // slow GET in flight
    // Separate acts so each state update flushes and the next call closes over it.
    await act(async () => { a.result.current.handleSelect({ id: '5', name: 'x' }); });
    await act(async () => { a.result.current.handleChange('name', 'FRESH'); });
    await act(async () => { await a.result.current.handleSave(); });           // newer PATCH result
    await act(async () => { releaseSlow(); await slow; });                     // stale GET resolves late

    await waitFor(() => expect(a.result.current.editing?.name).toBe('FRESH')); // not clobbered by STALE
  });

  it('10. loading, error, and pagination flags remain backward compatible', async () => {
    const { fetchMock } = makeFetch({
      handler: ({ method, path }) => (method === 'GET' && path === '/header'
        ? { ok: false, status: 500, _label: 'list', json: async () => ({}) }
        : null),
    });
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts()), { wrapper });
    await waitFor(() => expect(a.result.current.loading).toBe(false));
    expect(a.result.current.items).toEqual([]);   // error path clears items, no throw
    expect(a.result.current.hasMore).toBe(false);
  });

  // --- ETP-4563 regression: `force` bypasses freshness, process invalidates cache ---
  // These guard the cache-refresh fix: a stale read could be served from a fresh
  // cache entry after a mutation. The fix added `{ force }` to fetchById/fetchChildren
  // and made handleProcess invalidate the entity cache before re-reading.

  it('11. fetchById with { force: true } refetches even when the record is still fresh', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { a.result.current.fetchById('42'); });
    await waitFor(() => expect(a.result.current.selected?.id).toBe('42'));
    expect(counts.record).toBe(1);

    // Contrast: a plain re-read within the freshness window reuses the cache.
    await act(async () => { a.result.current.fetchById('42'); });
    await waitFor(() => expect(a.result.current.selected?.id).toBe('42'));
    expect(counts.record).toBe(1);

    // force: true bypasses freshness → a brand-new network round-trip.
    await act(async () => { a.result.current.fetchById('42', { force: true }); });
    await waitFor(() => expect(counts.record).toBe(2));
  });

  it('12. fetchChildren with { force: true } refetches even when children are still fresh', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { a.result.current.fetchChildren('p1'); });
    await waitFor(() => expect(counts.children).toBe(1));

    // Contrast: a plain re-read within the freshness window reuses the cache.
    await act(async () => { a.result.current.fetchChildren('p1'); });
    await waitFor(() => expect(counts.children).toBe(1));

    // force: true bypasses freshness → a brand-new network round-trip.
    await act(async () => { a.result.current.fetchChildren('p1', { force: true }); });
    await waitFor(() => expect(counts.children).toBe(2));
  });

  it('13. a successful handleProcess invalidates the entity cache so the next read refetches', async () => {
    const { fetchMock, counts } = makeFetch({
      handler: ({ method, path }) => (method === 'POST' && /\/header\/[^/]+\/action\//.test(path)
        ? { ok: true, status: 200, _label: 'process', json: async () => ({}) }
        : null),
    });
    globalThis.fetch = fetchMock;
    const invalidateSpy = vi.spyOn(cache, 'invalidate');

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { a.result.current.fetchById('99'); });
    await waitFor(() => expect(a.result.current.selected?.id).toBe('99'));
    expect(counts.record).toBe(1);

    // A hidden param exercises the process-param fan-out; the action succeeds.
    await act(async () => {
      await a.result.current.handleProcess({
        columnName: 'DOC_ACTION',
        label: 'Complete',
        params: [{ key: 'documentAction', value: 'CO', hidden: true }],
      });
    });
    expect(counts.process).toBe(1);

    // The success path invalidated this entity's cached lists and records...
    expect(invalidateSpy).toHaveBeenCalledWith(expect.objectContaining({ entity: 'header' }));
    // ...so handleProcess's own post-process re-read reaches the network again
    // instead of serving the now-stale cache entry.
    await waitFor(() => expect(counts.record).toBe(2));
  });

  it('14. a failed handleProcess does NOT invalidate the cache and surfaces an error toast', async () => {
    const { fetchMock, counts } = makeFetch({
      handler: ({ method, path }) => (method === 'POST' && /\/header\/[^/]+\/action\//.test(path)
        ? { ok: false, status: 400, _label: 'process', json: async () => ({ error: { message: 'process failed' } }) }
        : null),
    });
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { a.result.current.fetchById('77'); });
    await waitFor(() => expect(a.result.current.selected?.id).toBe('77'));
    expect(counts.record).toBe(1);

    const invalidateSpy = vi.spyOn(cache, 'invalidate');
    toast.error.mockClear();
    await act(async () => { await a.result.current.handleProcess({ columnName: 'DOC_ACTION' }); });
    expect(counts.process).toBe(1);

    // Failure keeps the cache intact and reports the error via a toast.
    expect(invalidateSpy).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();

    // The record entry stays fresh → a subsequent read is served from cache.
    // handleProcess re-reads the record version on failure (refreshRecordVersion,
    // ETP-5073), an *uncached* GET, so the raw count may have advanced past 1.
    // What this test verifies is that the cache was NOT invalidated — i.e. the
    // *next* fetchById adds no further request.
    const recordCountAfterProcess = counts.record;
    await act(async () => { a.result.current.fetchById('77'); });
    await waitFor(() => expect(counts.record).toBe(recordCountAfterProcess));
  });

  // --- ETP-5366 regression: invalidateChildrenCache is part of the public API ---
  // A secondary tab whose rows are written by a `customAddModal` never goes through
  // handleAddChild, so nothing marked the cached child collection stale and the
  // follow-up handleSelect re-read was served from the cache (same array instance →
  // no-op setChildren → the tab kept showing the pre-save rows). DetailView now calls
  // this from the modal's onSaved, which only works if the hook exports it.

  it('15. invalidateChildrenCache is exported by the hook', async () => {
    const { fetchMock } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    expect(typeof a.result.current.invalidateChildrenCache).toBe('function');
  });

  it('16. invalidateChildrenCache marks only the given parent collection stale', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { a.result.current.fetchChildren('p1'); });
    await waitFor(() => expect(counts.children).toBe(1));
    await act(async () => { a.result.current.fetchChildren('p2'); });
    await waitFor(() => expect(counts.children).toBe(2));

    // Both collections are fresh: plain re-reads are served from the cache.
    await act(async () => { a.result.current.fetchChildren('p1'); });
    await act(async () => { a.result.current.fetchChildren('p2'); });
    await waitFor(() => expect(counts.children).toBe(2));

    await act(async () => { a.result.current.invalidateChildrenCache('p1'); });

    // p1 was dropped → a NON-forced read now reaches the network...
    await act(async () => { a.result.current.fetchChildren('p1'); });
    await waitFor(() => expect(counts.children).toBe(3));
    // ...while p2's entry is untouched and still served from the cache.
    await act(async () => { a.result.current.fetchChildren('p2'); });
    await waitFor(() => expect(counts.children).toBe(3));
  });

  it('17. invalidateChildrenCache without a parent id is a no-op', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { a.result.current.fetchChildren('p1'); });
    await waitFor(() => expect(counts.children).toBe(1));

    // Guarded on parentId: a parent-less call must not blow away every collection.
    await act(async () => { a.result.current.invalidateChildrenCache(undefined); });

    await act(async () => { a.result.current.fetchChildren('p1'); });
    await waitFor(() => expect(counts.children).toBe(1));
  });

  it('18. reproduces the customAddModal sequence: an out-of-band row surfaces only after the invalidation', async () => {
    // The server-side collection. The modal writes to it directly (its own raw
    // apiFetch POST), which is exactly why nothing in the hook knows it changed.
    const rows = [{ id: 'ADDR-1' }];
    const { fetchMock, counts } = makeFetch({
      handler: ({ method, path }) => (method === 'GET' && path === '/lines'
        ? { ok: true, status: 200, _label: 'children', json: async () => ({ response: { data: [...rows] } }) }
        : null),
    });
    globalThis.fetch = fetchMock;

    const parent = { id: 'BP-1', name: 'ACME' };
    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { a.result.current.handleSelect(parent); });
    await waitFor(() => expect(a.result.current.children).toHaveLength(1));
    expect(counts.children).toBe(1);

    // The modal persisted a second row without going through handleAddChild.
    rows.push({ id: 'ADDR-2' });

    // Pre-fix path: DetailView's onSaved called handleSelect ALONE. Its non-forced
    // fetchChildren resolves from the still-fresh cache entry with the very same
    // array instance, so setChildren is an Object.is no-op and the tab never updates.
    const childrenBefore = a.result.current.children;
    await act(async () => { a.result.current.handleSelect(parent); });
    expect(counts.children).toBe(1);
    expect(a.result.current.children).toBe(childrenBefore);
    expect(a.result.current.children).toHaveLength(1);

    // ETP-5366: dropping the entry first is what makes that same handleSelect reach
    // the network — and only then does the new row reach the consumer.
    await act(async () => {
      a.result.current.invalidateChildrenCache(parent.id);
      a.result.current.handleSelect(parent);
    });
    await waitFor(() => expect(a.result.current.children).toHaveLength(2));
    expect(counts.children).toBe(2);
    expect(a.result.current.children.map(r => r.id)).toEqual(['ADDR-1', 'ADDR-2']);
  });

  // --- ETP-5366 regression: child mutations must also invalidate the PARENT entity's
  // own list/record cache, not just the children collection. A child row can carry
  // a value the parent list row displays (a computed header total, a rolled-up
  // address/count), so leaving the parent's cache entry fresh means the grid keeps
  // showing pre-mutation data for up to `recordStaleTime` after editing/adding/
  // deleting a child, until a manual refresh. Before the fix, handleAddChild/
  // handleUpdateChild/handleDeleteChild called ONLY invalidateChildrenCache — these
  // tests would have failed against that old code because `cache.invalidate` would
  // never have been called with `{ entity: 'header' }`, and the parent list re-mount
  // below would have kept serving the stale cached page (counts.list staying at 1).

  it('19. handleAddChild invalidates the parent entity cache, not just the children collection', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts()), { wrapper });
    await waitFor(() => expect(a.result.current.items.length).toBe(1));
    expect(counts.list).toBe(1);

    await act(async () => { a.result.current.handleSelect({ id: '1', name: 'Item 1' }); });

    const invalidateSpy = vi.spyOn(cache, 'invalidate');
    await act(async () => { await a.result.current.handleAddChild({ qty: 1 }); });

    // The parent entity ('header'), not only the child entity ('lines'), was marked stale.
    expect(invalidateSpy).toHaveBeenCalledWith(expect.objectContaining({ entity: 'header' }));
    a.unmount();

    // Behavioral proof: the parent LIST cache was actually dropped, so returning to the
    // grid (a fresh mount) refetches instead of serving the pre-add cached page.
    const b = renderHook(() => useEntity('header', 'lines', opts()), { wrapper });
    await waitFor(() => expect(b.result.current.items.length).toBe(1));
    expect(counts.list).toBe(2);
  });

  it('20. handleUpdateChild invalidates the parent entity cache, not just the children collection', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts()), { wrapper });
    await waitFor(() => expect(a.result.current.items.length).toBe(1));
    expect(counts.list).toBe(1);

    await act(async () => { a.result.current.handleSelect({ id: '1', name: 'Item 1' }); });

    const invalidateSpy = vi.spyOn(cache, 'invalidate');
    act(() => { a.result.current.handleUpdateChild('c1', 'qty', 5); });

    expect(invalidateSpy).toHaveBeenCalledWith(expect.objectContaining({ entity: 'header' }));
    a.unmount();

    const b = renderHook(() => useEntity('header', 'lines', opts()), { wrapper });
    await waitFor(() => expect(b.result.current.items.length).toBe(1));
    expect(counts.list).toBe(2);
  });

  it('21. handleDeleteChild invalidates the parent entity cache, not just the children collection', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts()), { wrapper });
    await waitFor(() => expect(a.result.current.items.length).toBe(1));
    expect(counts.list).toBe(1);

    await act(async () => { a.result.current.handleSelect({ id: '1', name: 'Item 1' }); });

    const invalidateSpy = vi.spyOn(cache, 'invalidate');
    act(() => { a.result.current.handleDeleteChild('c1'); });

    expect(invalidateSpy).toHaveBeenCalledWith(expect.objectContaining({ entity: 'header' }));
    a.unmount();

    const b = renderHook(() => useEntity('header', 'lines', opts()), { wrapper });
    await waitFor(() => expect(b.result.current.items.length).toBe(1));
    expect(counts.list).toBe(2);
  });

  // --- ETP-5366 follow-up: the customAddModal onSaved path (Contacts' address form)
  // never goes through handleAddChild/handleUpdateChild at all — it persists via its
  // own raw fetch and invalidates through buildCustomAddModalOnSaved instead. This
  // mirrors test 18 (children-collection side) but goes through the REAL secondary
  // hook instance and buildCustomAddModalOnSaved itself, proving the PARENT entity's
  // list cache is also actually dropped end-to-end — not just that the pure function
  // calls the right mock, as the unit tests in detailViewHelpers.vitest.js already do.
  it('22. buildCustomAddModalOnSaved invalidates the parent entity list cache through a real useEntity instance', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts()), { wrapper });
    await waitFor(() => expect(a.result.current.items.length).toBe(1));
    expect(counts.list).toBe(1);

    // `secondaryHooks[idx]` is the same useEntity instance as the main `hook` — per
    // buildCustomAddModalOnSaved's own doc comment, this is how a Contacts-style
    // window actually wires it.
    await act(async () => { a.result.current.handleSelect({ id: '1', name: 'Item 1' }); });
    const parent = a.result.current.selected;
    expect(parent?.id).toBe('1');

    const invalidateSpy = vi.spyOn(cache, 'invalidate');
    const setCustomModalState = vi.fn();
    const onSaved = buildCustomAddModalOnSaved({
      secondaryHooks: [a.result.current],
      idx: 0,
      hook: a.result.current,
      setCustomModalState,
    });
    await act(async () => { onSaved(); });

    // The parent entity ('header') cache was marked stale by the modal's onSaved,
    // exactly as the direct handleAddChild/handleUpdateChild/handleDeleteChild paths do.
    expect(invalidateSpy).toHaveBeenCalledWith(expect.objectContaining({ entity: 'header' }));
    expect(setCustomModalState).toHaveBeenCalledWith({ key: null, rowId: null });
    a.unmount();

    // Behavioral proof: returning to the grid (a fresh mount) refetches instead of
    // serving the pre-save cached page.
    const b = renderHook(() => useEntity('header', 'lines', opts()), { wrapper });
    await waitFor(() => expect(b.result.current.items.length).toBe(1));
    expect(counts.list).toBe(2);
  });
  // --- ETP-5602 regression: a forced record re-read also re-reads its lines ---
  // Reactivating a completed invoice runs C_INVOICE_POST, which bumps UPDATED on every
  // line. The post-action refresh (DetailMoreActionsMenu runDocumentAction, and
  // handleProcessSuccess here) re-read the header with force, but fetchById re-read the
  // lines through the cache, so the pre-action lines (and their remembered `updated`) were
  // served for up to the stale time. The first inline line edit then sent the old version
  // and NEO answered 409 stale_record — the SaveConflictDialog appeared on an untouched row.

  it('23. fetchById with { force: true } also refetches the cached children of the record', async () => {
    const { fetchMock, counts } = makeFetch();
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { await a.result.current.fetchById('42'); });
    await waitFor(() => expect(counts.children).toBe(1));

    // Contrast: a plain re-read within the freshness window reuses the cached lines.
    await act(async () => { await a.result.current.fetchById('42'); });
    expect(counts.children).toBe(1);

    await act(async () => { await a.result.current.fetchById('42', { force: true }); });
    await waitFor(() => expect(counts.children).toBe(2));
  });

  // ETP-5828 (QA UI-1) — after «Importar desde pedido» the totals panel showed the new header
  // totals next to the OLD lines for ~1 s: the forced re-read committed the header, and only
  // then asked for the lines. The lines must land in the same render as the header.
  it('23b. fetchById with { force: true } commits the header and its lines in the same render', async () => {
    let releaseLines;
    const linesGate = new Promise((r) => { releaseLines = r; });
    let imported = false;
    const { fetchMock } = makeFetch({
      handler: ({ method, path }) => {
        if (method === 'GET' && path === '/header/42') {
          return { ...recordOk({ id: '42', grandTotalAmount: imported ? 90 : 0 }), _label: 'record' };
        }
        if (method === 'GET' && path === '/lines') {
          const rows = imported ? [{ id: 'l1' }, { id: 'l2' }] : [];
          return {
            ok: true, status: 200, _label: 'children',
            json: async () => { if (imported) await linesGate; return { response: { data: rows } }; },
          };
        }
        return null;
      },
    });
    globalThis.fetch = fetchMock;

    const frames = [];
    const a = renderHook(() => {
      const h = useEntity('header', 'lines', opts({ skipListFetch: true }));
      frames.push({ total: h.selected?.grandTotalAmount, lines: h.children.length });
      return h;
    }, { wrapper });
    await act(async () => { await a.result.current.fetchById('42'); });
    await waitFor(() => expect(a.result.current.selected?.grandTotalAmount).toBe(0));

    imported = true; // the server imported two lines and recomputed the header
    let refresh;
    await act(async () => { refresh = a.result.current.fetchById('42', { force: true }); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
    // The header GET is back but the lines GET is not: nothing new may be on screen yet.
    expect(a.result.current.selected?.grandTotalAmount).toBe(0);

    await act(async () => { releaseLines(); await refresh; });
    expect(a.result.current.selected?.grandTotalAmount).toBe(90);
    expect(a.result.current.children).toHaveLength(2);
    // No render ever paired the new header with the old (empty) lines.
    expect(frames.some(f => f.total === 90 && f.lines === 0)).toBe(false);
  });

  // 23b pins the happy path of the joint commit. The two cases below pin its failure branches,
  // which 23b never reaches: a lines read that fails, and a read superseded by a mutation.
  it('23c. a forced re-read whose lines read fails commits the header and clears the lines', async () => {
    let linesFail = false;
    const { fetchMock } = makeFetch({
      handler: ({ method, path }) => {
        if (method === 'GET' && path === '/header/42') {
          return { ...recordOk({ id: '42', grandTotalAmount: linesFail ? 90 : 0 }), _label: 'record' };
        }
        if (method === 'GET' && path === '/lines') {
          return linesFail
            ? { ok: false, status: 500, _label: 'children', json: async () => ({ error: { message: 'boom' } }) }
            : { ...jsonOk([{ id: 'l1' }]), _label: 'children' };
        }
        return null;
      },
    });
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { await a.result.current.fetchById('42'); });
    await waitFor(() => expect(a.result.current.children).toHaveLength(1));

    linesFail = true;
    // The returned promise must settle: a failed lines read is not a failed record read.
    await act(async () => { await a.result.current.fetchById('42', { force: true }); });

    expect(a.result.current.selected?.grandTotalAmount).toBe(90);
    expect(a.result.current.recordError).toBeNull();
    expect(a.result.current.children).toEqual([]);
    expect(a.result.current.loading).toBe(false);
  });

  it('23d. a forced re-read superseded by a mutation commits neither its header nor its lines', async () => {
    let releaseStale;
    const staleGate = new Promise((r) => { releaseStale = r; });
    let phase = 'initial';
    const { fetchMock } = makeFetch({
      handler: ({ method, path }) => {
        if (method === 'GET' && path === '/header/42') {
          if (phase === 'stale') {
            return { ok: true, status: 200, _label: 'record', json: async () => { await staleGate; return { response: { data: [{ id: '42', grandTotalAmount: 999 }] } }; } };
          }
          return { ...recordOk({ id: '42', grandTotalAmount: phase === 'initial' ? 20 : 10 }), _label: 'record' };
        }
        if (method === 'GET' && path === '/lines') {
          if (phase === 'stale') {
            return { ok: true, status: 200, _label: 'children', json: async () => { await staleGate; return { response: { data: [{ id: 's1' }, { id: 's2' }, { id: 's3' }] } }; } };
          }
          // After the delete the server holds only l2.
          return { ...jsonOk(phase === 'initial' ? [{ id: 'l1' }, { id: 'l2' }] : [{ id: 'l2' }]), _label: 'children' };
        }
        return null;
      },
    });
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { await a.result.current.fetchById('42'); });
    await waitFor(() => expect(a.result.current.children).toHaveLength(2));

    phase = 'stale';
    let refresh;
    await act(async () => { refresh = a.result.current.fetchById('42', { force: true }); });
    // A line delete lands while both forced GETs are in flight: it bumps the mutation counter.
    phase = 'fresh';
    await act(async () => { a.result.current.handleDeleteChild('l1'); });
    await waitFor(() => expect(a.result.current.selected?.grandTotalAmount).toBe(10));

    await act(async () => { releaseStale(); await refresh; });

    expect(a.result.current.selected?.grandTotalAmount).toBe(10);
    expect(a.result.current.children.map(c => c.id)).toEqual(['l2']);
    expect(a.result.current.loading).toBe(false);

    // The superseded read's lines were stored in the cache AFTER the delete invalidated it, so
    // they must have been evicted. Since ETP-6759 the superseded FORCED read is issued again (23e),
    // so the entry now holds the post-mutation lines that re-read fetched: reselecting within the
    // freshness window shows them, never the stale s1..s3.
    await act(async () => { a.result.current.handleSelect({ id: '42', grandTotalAmount: 10 }); });
    await waitFor(() => expect(a.result.current.children.map(c => c.id)).toEqual(['l2']));
  });

  // ETP-6759 — "Documento reactivado" with the header still Completado until a reload: the forced
  // re-read that follows a document action was dropped when another invalidation landed while it
  // was in flight, and nothing read the record again. It is now re-issued against the newer state.
  it('23e. a forced re-read superseded by an invalidation is read again and commits the post-action record', async () => {
    let releaseFirst;
    const firstGate = new Promise((r) => { releaseFirst = r; });
    let headerReads = 0;
    const { fetchMock } = makeFetch({
      handler: ({ method, path }) => {
        if (method === 'GET' && path === '/header/77') {
          headerReads += 1;
          if (headerReads === 1) return { ...recordOk({ id: '77', documentStatus: 'CO' }), _label: 'record' };
          if (headerReads === 2) {
            // The post-action read: held until a second invalidation has landed.
            return { ok: true, status: 200, _label: 'record', json: async () => { await firstGate; return { response: { data: [{ id: '77', documentStatus: 'DR' }] } }; } };
          }
          return { ...recordOk({ id: '77', documentStatus: 'DR' }), _label: 'record' };
        }
        return null;
      },
    });
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { await a.result.current.fetchById('77'); });
    expect(a.result.current.selected?.documentStatus).toBe('CO');

    // The document action's refresh: invalidate, then a forced read...
    let refresh;
    await act(async () => {
      a.result.current.invalidateEntityCache();
      refresh = a.result.current.fetchById('77', { force: true });
    });
    // ...and another invalidation lands while that read is in flight.
    await act(async () => { a.result.current.invalidateEntityCache(); });
    await act(async () => { releaseFirst(); await refresh; });

    await waitFor(() => expect(a.result.current.selected?.documentStatus).toBe('DR'));
    expect(a.result.current.editing?.documentStatus).toBe('DR');
    expect(headerReads).toBe(3);
    expect(a.result.current.loading).toBe(false);
  });

  // ETP-6759 (review W4) — the re-issued read landed with `setEditing({ ...row })` and wiped what the
  // user typed while it was in flight.
  describe('23f. typing while a superseded forced read is read again', () => {
    const gate = () => {
      let release;
      const promise = new Promise((r) => { release = r; });
      return { promise, release };
    };

    // Loads the record, leaves a forced read superseded and its retry in flight.
    async function renderWithRetryInFlight({ beforeRefresh } = {}) {
      const first = gate();
      const retry = gate();
      let reads = 0;
      const held = (g) => ({
        ok: true, status: 200, _label: 'record',
        json: async () => {
          await g.promise;
          return { response: { data: [{ id: '88', documentStatus: 'DR', description: 'server', name: 'server' }] } };
        },
      });
      const { fetchMock } = makeFetch({
        handler: ({ method, path }) => {
          if (method === 'PATCH') return { ...recordOk({ id: '88', documentStatus: 'CO', description: 'typed', name: 'n0' }), _label: 'patch' };
          if (method !== 'GET' || path !== '/header/88') return null;
          reads += 1;
          if (reads === 1) return { ...recordOk({ id: '88', documentStatus: 'CO', description: 'd0', name: 'n0' }), _label: 'record' };
          return held(reads === 2 ? first : retry);
        },
      });
      globalThis.fetch = fetchMock;
      const { result } = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
      await act(async () => { await result.current.fetchById('88'); });
      if (beforeRefresh) await act(async () => { await beforeRefresh(result); });
      let refresh;
      await act(async () => { refresh = result.current.fetchById('88', { force: true }); });
      await act(async () => { result.current.invalidateEntityCache(); });
      await act(async () => { first.release(); });
      await waitFor(() => expect(reads).toBe(3));
      return { result, finish: () => act(async () => { retry.release(); await refresh; }) };
    }

    it('keeps the typed field and takes the server value for the rest', async () => {
      const { result, finish } = await renderWithRetryInFlight();
      act(() => { result.current.handleChange('description', 'typed'); });
      await finish();

      expect(result.current.editing).toMatchObject({ documentStatus: 'DR', description: 'typed', name: 'server' });
      expect(result.current.selected).toMatchObject({ documentStatus: 'DR', description: 'server' });
    });

    it('does not hold a field edited before the refresh over the server value', async () => {
      const { result, finish } = await renderWithRetryInFlight({
        beforeRefresh: (r) => { r.current.handleChange('description', 'old edit'); },
      });
      await finish();

      expect(result.current.editing.description).toBe('server');
    });

    it('takes the server value of a field typed and saved while the retry was in flight', async () => {
      const { result, finish } = await renderWithRetryInFlight();
      act(() => { result.current.handleChange('description', 'typed'); });
      await act(async () => { await result.current.handleSave(); });
      expect(result.current.selected.description).toBe('typed');
      await finish();

      await waitFor(() => expect(result.current.selected.description).toBe('server'));
      expect(result.current.editing.description).toBe('server');
    });

    it('takes the server value of a field typed and then put back to what it was', async () => {
      const { result, finish } = await renderWithRetryInFlight();
      act(() => { result.current.handleChange('description', 'typed'); });
      act(() => { result.current.handleChange('description', 'd0'); });
      await finish();

      expect(result.current.editing.description).toBe('server');
    });
  });

  it('24. a successful handleProcess refetches the cached children of the record', async () => {
    const { fetchMock, counts } = makeFetch({
      handler: ({ method, path }) => (method === 'POST' && /\/header\/[^/]+\/action\//.test(path)
        ? { ok: true, status: 200, _label: 'process', json: async () => ({}) }
        : null),
    });
    globalThis.fetch = fetchMock;

    const a = renderHook(() => useEntity('header', 'lines', opts({ skipListFetch: true })), { wrapper });
    await act(async () => { await a.result.current.fetchById('99'); });
    await waitFor(() => expect(counts.children).toBe(1));

    await act(async () => {
      await a.result.current.handleProcess({ columnName: 'DOC_ACTION', label: 'Reactivate' });
    });
    expect(counts.process).toBe(1);
    await waitFor(() => expect(counts.children).toBe(2));
  });

  // The version a line edit replays is the one the client last READ (recordVersions, injected
  // by apiFetch on every PATCH). Tests 23/24 pin the extra children request; this one pins its
  // consequence: the re-read line version reaches the next inline PATCH, so the server's
  // optimistic-lock check passes instead of answering 409 stale_record on an untouched row.
  it('25. after a document action, the next line PATCH carries the re-read line version (no 409)', async () => {
    const PARENT = 'h-5602';
    const LINE = 'line-5602';
    const server = { lineUpdated: '2026-10-05T10:00:00.000Z' };
    const patches = [];
    const { fetchMock } = makeFetch({
      handler: ({ method, path, opts: req }) => {
        if (method === 'POST' && /\/header\/[^/]+\/action\//.test(path)) {
          // Reactivate: C_INVOICE_POST bumps UPDATED on every line server-side.
          server.lineUpdated = '2026-10-05T10:05:00.000Z';
          return { ok: true, status: 200, _label: 'process', json: async () => ({}) };
        }
        if (method === 'GET' && path === '/lines') {
          return { ...jsonOk([{ id: LINE, parentId: PARENT, qty: 1, updated: server.lineUpdated }]), _label: 'children' };
        }
        if (method === 'PATCH' && path === `/lines/${LINE}`) {
          const body = JSON.parse(req.body);
          patches.push(body);
          if (body.updated !== server.lineUpdated) {
            return { ok: false, status: 409, _label: 'patch', json: async () => ({ status: 409, error: 'stale_record' }) };
          }
          return { ...recordOk({ id: LINE, qty: body.qty, updated: '2026-10-05T10:06:00.000Z' }), _label: 'patch' };
        }
        return null;
      },
    });
    globalThis.fetch = fetchMock;

    const a = renderHook(() => ({
      entity: useEntity('header', 'lines', opts({ skipListFetch: true })),
      apiFetch: useApiFetch(API),
    }), { wrapper });
    await act(async () => { await a.result.current.entity.fetchById(PARENT); });
    await waitFor(() => expect(a.result.current.entity.children[0]?.updated).toBe('2026-10-05T10:00:00.000Z'));

    await act(async () => {
      await a.result.current.entity.handleProcess({ columnName: 'DOC_ACTION', label: 'Reactivate' });
    });
    // Let the post-action refresh (forced record re-read and whatever it triggers) settle. No
    // assertion on the rendered lines here: the PATCH below is the observable that matters.
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 50); }); });

    let res;
    await act(async () => {
      res = await a.result.current.apiFetch(`/lines/${LINE}`, { method: 'PATCH', body: JSON.stringify({ qty: 2 }) });
    });
    expect(patches).toHaveLength(1);
    expect(patches[0].updated).toBe('2026-10-05T10:05:00.000Z');
    expect(res.status).toBe(200);
  });
});
