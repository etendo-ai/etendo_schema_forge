// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxList.js
import { renderHook, act, waitFor } from '@testing-library/react';

const mockNextPage = vi.fn();
const mockCounts = vi.fn();
vi.mock('../invoiceInboxApi.js', () => ({
  fetchNextPage: (...a) => mockNextPage(...a),
  fetchCounts: (...a) => mockCounts(...a),
}));

import { useInvoiceInboxList } from '../useInvoiceInboxList.js';

const apiFetch = vi.fn();
const rows = (...ids) => ids.map((id) => ({ id }));

beforeEach(() => {
  mockNextPage.mockReset();
  mockCounts.mockReset().mockResolvedValue({ pending: 1, error: 2, confirmed: 3, discarded: 4 });
});

describe('useInvoiceInboxList', () => {
  it('loads the first page and the counters (with the derived all)', async () => {
    mockNextPage.mockResolvedValue({ rows: rows('a', 'b'), cursor: { index: 0, offset: 2 }, more: true });
    const { result } = renderHook(() => useInvoiceInboxList(apiFetch, 'all'));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.rows.map((r) => r.id)).toEqual(['a', 'b']);
    expect(result.current.hasMore).toBe(true);
    await waitFor(() => expect(result.current.counts).toEqual({ pending: 1, error: 2, confirmed: 3, discarded: 4, all: 6 }));
  });

  it('counts stay null until the first answer', async () => {
    mockNextPage.mockResolvedValue({ rows: [], cursor: { index: 1, offset: 0 }, more: false });
    mockCounts.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useInvoiceInboxList(apiFetch, 'all'));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.counts).toBeNull();
  });

  it('loadMore appends the next page from the saved cursor', async () => {
    mockNextPage
      .mockResolvedValueOnce({ rows: rows('a'), cursor: { index: 0, offset: 1 }, more: true })
      .mockResolvedValueOnce({ rows: rows('b'), cursor: { index: 1, offset: 0 }, more: false });
    const { result } = renderHook(() => useInvoiceInboxList(apiFetch, 'all'));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    expect(mockNextPage.mock.calls[1][2]).toEqual({ index: 0, offset: 1 });
    expect(result.current.hasMore).toBe(false);
  });

  it('loadMore dedupes rows by id (a row that shifted across pages is not shown twice)', async () => {
    mockNextPage
      .mockResolvedValueOnce({ rows: rows('a', 'b'), cursor: { index: 0, offset: 2 }, more: true })
      .mockResolvedValueOnce({ rows: rows('b', 'c'), cursor: { index: 0, offset: 4 }, more: false });
    const { result } = renderHook(() => useInvoiceInboxList(apiFetch, 'all'));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.rows.length).toBeGreaterThan(2));
    expect(result.current.rows.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('loadMore does nothing when there is no more', async () => {
    mockNextPage.mockResolvedValue({ rows: rows('a'), cursor: { index: 1, offset: 0 }, more: false });
    const { result } = renderHook(() => useInvoiceInboxList(apiFetch, 'all'));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    act(() => result.current.loadMore());
    expect(mockNextPage).toHaveBeenCalledTimes(1);
  });

  it('a filter change restarts from the first page', async () => {
    mockNextPage.mockResolvedValueOnce({ rows: rows('a'), cursor: { index: 0, offset: 1 }, more: true })
      .mockResolvedValueOnce({ rows: rows('e1'), cursor: { index: 1, offset: 0 }, more: false });
    const { result, rerender } = renderHook(({ f }) => useInvoiceInboxList(apiFetch, f), { initialProps: { f: 'all' } });
    await waitFor(() => expect(result.current.rows.map((r) => r.id)).toEqual(['a']));
    rerender({ f: 'error' });
    await waitFor(() => expect(result.current.rows.map((r) => r.id)).toEqual(['e1']));
    expect(mockNextPage.mock.calls[1][2]).toEqual({ index: 0, offset: 0 });
  });

  it('exposes loadError and empties the rows when the first page fails; reload retries', async () => {
    mockNextPage.mockRejectedValueOnce(new Error('HTTP 500'))
      .mockResolvedValueOnce({ rows: rows('a'), cursor: { index: 1, offset: 0 }, more: false });
    const { result } = renderHook(() => useInvoiceInboxList(apiFetch, 'all'));
    await waitFor(() => expect(result.current.loadError).toBe(true));
    expect(result.current.rows).toEqual([]);
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    expect(result.current.loadError).toBe(false);
  });

  it('replaceRows swaps rows in place by id and ignores empty input', async () => {
    mockNextPage.mockResolvedValue({ rows: [{ id: 'a', status: 'PROCESSING' }, { id: 'b', status: 'READY' }], cursor: { index: 1, offset: 0 }, more: false });
    const { result } = renderHook(() => useInvoiceInboxList(apiFetch, 'all'));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    act(() => result.current.replaceRows([{ id: 'a', status: 'READY' }]));
    expect(result.current.rows).toEqual([{ id: 'a', status: 'READY' }, { id: 'b', status: 'READY' }]);
    act(() => result.current.replaceRows([]));
    expect(result.current.rows).toHaveLength(2);
  });
});

describe('useInvoiceInboxList — stale answers and the active tab (ETP-6361)', () => {
  const deferred = () => {
    let resolve;
    const promise = new Promise((res) => { resolve = res; });
    return { promise, resolve };
  };
  const ERROR_STREAMS = [[{ fieldName: 'status', operator: 'equals', value: 'ERROR' }]];
  const DISCARDED_STREAMS = [[{ fieldName: 'status', operator: 'equals', value: 'DISCARDED' }]];
  const answer = (...ids) => ({ rows: rows(...ids), cursor: { index: 1, offset: 0 }, more: false });

  it('a late answer of the previous tab never overwrites the current tab', async () => {
    const slow = deferred();
    mockNextPage.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(answer('d1'));
    const { result, rerender } = renderHook(({ f }) => useInvoiceInboxList(apiFetch, f), { initialProps: { f: 'error' } });
    rerender({ f: 'discarded' });
    await waitFor(() => expect(result.current.rows.map((r) => r.id)).toEqual(['d1']));
    await act(async () => { slow.resolve(answer('e1', 'e2')); await slow.promise; });
    expect(result.current.rows.map((r) => r.id)).toEqual(['d1']);
  });

  it('a reload made through a callback captured on the OLD tab fetches the CURRENT tab (a discard answered after a tab change)', async () => {
    mockNextPage.mockResolvedValueOnce(answer('e1')).mockResolvedValueOnce(answer('d1')).mockResolvedValueOnce(answer('d1', 'd2'));
    const { result, rerender } = renderHook(({ f }) => useInvoiceInboxList(apiFetch, f), { initialProps: { f: 'error' } });
    await waitFor(() => expect(result.current.rows.map((r) => r.id)).toEqual(['e1']));
    const staleReload = result.current.reload;
    rerender({ f: 'discarded' });
    await waitFor(() => expect(result.current.rows.map((r) => r.id)).toEqual(['d1']));

    act(() => staleReload());

    await waitFor(() => expect(result.current.rows.map((r) => r.id)).toEqual(['d1', 'd2']));
    expect(mockNextPage.mock.calls[0][1]).toEqual(ERROR_STREAMS);
    expect(mockNextPage.mock.calls[1][1]).toEqual(DISCARDED_STREAMS);
    expect(mockNextPage.mock.calls[2][1]).toEqual(DISCARDED_STREAMS);
  });

  it('a tab change drops the previous tab rows at once (the first-load state shows until the new answer)', async () => {
    const slow = deferred();
    mockNextPage.mockResolvedValueOnce(answer('e1')).mockReturnValueOnce(slow.promise);
    const { result, rerender } = renderHook(({ f }) => useInvoiceInboxList(apiFetch, f), { initialProps: { f: 'error' } });
    await waitFor(() => expect(result.current.rows).toHaveLength(1));

    rerender({ f: 'discarded' });

    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.rows).toEqual([]);
    expect(result.current.loaded).toBe(false);
    await act(async () => { slow.resolve(answer('d1')); await slow.promise; });
    await waitFor(() => expect(result.current.rows.map((r) => r.id)).toEqual(['d1']));
    expect(result.current.loaded).toBe(true);
  });

  it('an explicit reload keeps the rows on screen while it loads', async () => {
    const slow = deferred();
    mockNextPage.mockResolvedValueOnce(answer('e1')).mockReturnValueOnce(slow.promise);
    const { result } = renderHook(() => useInvoiceInboxList(apiFetch, 'error'));
    await waitFor(() => expect(result.current.rows).toHaveLength(1));

    act(() => result.current.reload());

    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.rows.map((r) => r.id)).toEqual(['e1']);
    expect(result.current.loaded).toBe(true);
    await act(async () => { slow.resolve(answer('e1', 'e2')); await slow.promise; });
    await waitFor(() => expect(result.current.rows).toHaveLength(2));
  });

  describe('a stale loadMore after a tab change (cursor and hasMore are read through refs)', () => {
    const more = (cursor, ...ids) => ({ rows: rows(...ids), cursor, more: true });

    it('does not fetch while the new tab is still loading its first page, and that first page starts at the START cursor', async () => {
      const slow = deferred();
      mockNextPage.mockResolvedValueOnce(more({ index: 0, offset: 5 }, 'e1')).mockReturnValueOnce(slow.promise);
      const { result, rerender } = renderHook(({ f }) => useInvoiceInboxList(apiFetch, f), { initialProps: { f: 'error' } });
      await waitFor(() => expect(result.current.hasMore).toBe(true));
      const staleLoadMore = result.current.loadMore;

      rerender({ f: 'discarded' });
      await waitFor(() => expect(mockNextPage).toHaveBeenCalledTimes(2));
      act(() => staleLoadMore());

      expect(mockNextPage).toHaveBeenCalledTimes(2);
      expect(mockNextPage.mock.calls[1][1]).toEqual(DISCARDED_STREAMS);
      expect(mockNextPage.mock.calls[1][2]).toEqual({ index: 0, offset: 0 });
      await act(async () => { slow.resolve(answer('d1')); await slow.promise; });
    });

    it('once the new tab answered, a stale loadMore pages the NEW tab from the NEW cursor (never the old one)', async () => {
      mockNextPage
        .mockResolvedValueOnce(more({ index: 0, offset: 5 }, 'e1'))
        .mockResolvedValueOnce(more({ index: 0, offset: 3 }, 'd1'))
        .mockResolvedValueOnce(answer('d2'));
      const { result, rerender } = renderHook(({ f }) => useInvoiceInboxList(apiFetch, f), { initialProps: { f: 'error' } });
      await waitFor(() => expect(result.current.hasMore).toBe(true));
      const staleLoadMore = result.current.loadMore;
      rerender({ f: 'discarded' });
      await waitFor(() => expect(result.current.rows.map((r) => r.id)).toEqual(['d1']));

      act(() => staleLoadMore());

      await waitFor(() => expect(result.current.rows.map((r) => r.id)).toEqual(['d1', 'd2']));
      expect(mockNextPage.mock.calls[2][1]).toEqual(DISCARDED_STREAMS);
      expect(mockNextPage.mock.calls[2][2]).toEqual({ index: 0, offset: 3 });
    });

    it('a stale loadMore does nothing when the new tab has no more pages', async () => {
      mockNextPage.mockResolvedValueOnce(more({ index: 0, offset: 5 }, 'e1')).mockResolvedValueOnce(answer('d1'));
      const { result, rerender } = renderHook(({ f }) => useInvoiceInboxList(apiFetch, f), { initialProps: { f: 'error' } });
      await waitFor(() => expect(result.current.hasMore).toBe(true));
      const staleLoadMore = result.current.loadMore;
      rerender({ f: 'discarded' });
      await waitFor(() => expect(result.current.rows.map((r) => r.id)).toEqual(['d1']));

      act(() => staleLoadMore());

      expect(mockNextPage).toHaveBeenCalledTimes(2);
    });
  });

  describe('reloadIfLeftTab', () => {
    const setup = async (tab, listed) => {
      mockNextPage.mockResolvedValue({ rows: listed, cursor: { index: 1, offset: 0 }, more: false });
      const hook = renderHook(() => useInvoiceInboxList(apiFetch, tab));
      await waitFor(() => expect(hook.result.current.loaded).toBe(true));
      mockNextPage.mockClear();
      return hook;
    };

    it('refetches the list when a row on screen now has a status outside the tab (PROCESSING -> ERROR in Pendientes)', async () => {
      const { result } = await setup('pending', [{ id: 'a', status: 'PROCESSING' }, { id: 'b', status: 'READY' }]);
      const fresh = [{ id: 'a', status: 'ERROR' }];
      let left;
      act(() => { result.current.replaceRows(fresh); left = result.current.reloadIfLeftTab(fresh); });
      expect(left).toBe(true);
      await waitFor(() => expect(mockNextPage).toHaveBeenCalledTimes(1));
      expect(mockCounts).toHaveBeenCalled();
    });

    it('does nothing when every swapped row still belongs to the tab', async () => {
      const { result } = await setup('pending', [{ id: 'a', status: 'PROCESSING' }]);
      const fresh = [{ id: 'a', status: 'PENDING_REVIEW' }];
      let left;
      act(() => { result.current.replaceRows(fresh); left = result.current.reloadIfLeftTab(fresh); });
      expect(left).toBe(false);
      expect(mockNextPage).not.toHaveBeenCalled();
    });

    it('ignores rows that are not on screen (an upload watched from another tab must not reload every poll)', async () => {
      const { result } = await setup('error', [{ id: 'e1', status: 'ERROR' }]);
      const left = result.current.reloadIfLeftTab([{ id: 'NEW1', status: 'PENDING_REVIEW' }]);
      expect(left).toBe(false);
      expect(mockNextPage).not.toHaveBeenCalled();
    });

    it('the Todas tab holds every status but DISCARDED: a row discarded while listed there leaves it', async () => {
      const { result } = await setup('all', [{ id: 'a', status: 'ERROR' }]);
      expect(result.current.reloadIfLeftTab([{ id: 'a', status: 'READY' }])).toBe(false);
      expect(result.current.reloadIfLeftTab([{ id: 'a', status: 'DISCARDED' }])).toBe(true);
    });
  });
});

