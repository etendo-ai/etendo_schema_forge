// @covers tools/app-shell/src/windows/custom/fiscal-monitor/fmPaging.js
// Paging against NEO's inclusive `_startRow`/`_endRow` range with an estimated `totalRows`
// (ETP-6598: duplicated boundary rows, lists stopping early, exports capped at 101 rows).
import { describe, it, expect } from 'vitest';
import {
  PAGE_SIZE, pageRange, splitPage, appendUniqueById, mergePage, fetchAllListRows,
} from '../fmPaging.js';
import { makeFakeNeoList, makeRows } from './testHelpers/fakeNeoList.js';

describe('pageRange / splitPage', () => {
  it('asks for one peek row beyond the page with an inclusive range', () => {
    expect(pageRange(1)).toEqual({ _startRow: '0', _endRow: String(PAGE_SIZE) });
    expect(pageRange(2)).toEqual({ _startRow: String(PAGE_SIZE), _endRow: String(2 * PAGE_SIZE) });
  });

  it('shows PAGE_SIZE rows and reports more only when the peek row came back', () => {
    expect(splitPage(makeRows(PAGE_SIZE + 1))).toEqual({ data: makeRows(PAGE_SIZE), hasMore: true });
    expect(splitPage(makeRows(PAGE_SIZE))).toEqual({ data: makeRows(PAGE_SIZE), hasMore: false });
    expect(splitPage(undefined)).toEqual({ data: [], hasMore: false });
  });

  it('pages through 109 rows with no duplicate and no gap, ignoring the estimated totalRows', async () => {
    const all = makeRows(109);
    const apiFetch = makeFakeNeoList(all);
    let rows = [];
    let hasMore = true;
    for (let page = 1; hasMore; page++) {
      const res = await apiFetch(`/x?${new URLSearchParams(pageRange(page))}`);
      const json = await res.json();
      const next = splitPage(json.response.data);
      rows = appendUniqueById(rows, next.data);
      ({ hasMore } = next);
    }
    expect(rows.map(r => r.id)).toEqual(all.map(r => r.id));
  });
});

describe('mergePage', () => {
  const prev = { rows: [{ id: 'a' }, { id: 'b' }], hasMore: true };

  it('replaces on page 1 and appends new rows on later pages', () => {
    expect(mergePage(prev, 1, { data: [{ id: 'z' }], hasMore: false })).toEqual({ rows: [{ id: 'z' }], hasMore: false });
    expect(mergePage(prev, 2, { data: [{ id: 'c' }], hasMore: true }))
      .toEqual({ rows: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], hasMore: true });
  });

  it('returns the same state when page 1 repeats the rows already held (no re-render loop)', () => {
    expect(mergePage(prev, 1, { data: prev.rows, hasMore: true })).toBe(prev);
  });

  // ETP-6598 review W1: Classic answers a start past the end with the rows from 0, all already
  // loaded, and its peek row still says "more" — the list must end instead of looping.
  it('ends the list when a later page brings no new row, whatever the peek row says', () => {
    expect(mergePage(prev, 3, { data: [{ id: 'a' }, { id: 'b' }], hasMore: true }))
      .toEqual({ rows: prev.rows, hasMore: false });
  });
});

describe('appendUniqueById', () => {
  it('skips ids already present and keeps rows without an id', () => {
    const out = appendUniqueById([{ id: 'a' }, { x: 1 }], [{ id: 'a' }, { id: 'b' }, { x: 2 }]);
    expect(out).toEqual([{ id: 'a' }, { x: 1 }, { id: 'b' }, { x: 2 }]);
  });
});

describe('fetchAllListRows', () => {
  it('reads every row past the default 0..100 cap, chunk by chunk', async () => {
    const apiFetch = makeFakeNeoList(makeRows(109));
    const rows = await fetchAllListRows(apiFetch, '/spec/entity', { parentId: 'P', _endRow: '9' }, 50);
    expect(rows).toHaveLength(109);
    expect(new Set(rows.map(r => r.id)).size).toBe(109);
    // Caller ranges are replaced; other params are kept.
    expect(apiFetch.mock.calls[0][0]).toContain('parentId=P');
    expect(apiFetch.mock.calls[0][0]).toContain('_endRow=50');
  });

  it('stops when a chunk brings nothing new (backend ignoring the range)', async () => {
    const apiFetch = vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ response: { data: makeRows(3) } }),
    });
    const rows = await fetchAllListRows(apiFetch, '/spec/entity', {}, 2);
    // Each chunk keeps 2 rows (the 3rd is the peek); the 2nd chunk repeats them, so it stops.
    expect(rows.map(r => r.id)).toEqual(['r-0', 'r-1']);
    expect(apiFetch).toHaveBeenCalledTimes(2);
  });

  it('throws on an HTTP error', async () => {
    const apiFetch = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    await expect(fetchAllListRows(apiFetch, '/spec/entity', {})).rejects.toThrow('HTTP 500');
  });
});

