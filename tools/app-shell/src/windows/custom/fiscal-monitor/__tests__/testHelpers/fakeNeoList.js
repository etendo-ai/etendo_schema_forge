// A fake NEO list endpoint that follows the real paging contract (DefaultJsonDataService):
//  - `_startRow`/`_endRow` is INCLUSIVE, and a read without them is capped at 0..100;
//  - without `_noCount=false`, `totalRows` is the estimate `start + rows (+1 when the page
//    came back full)`; with it, the exact total.
//  - a `_startRow` past the end (rows left the set between two reads) is answered with the
//    rows from 0 again (`bobs.isEmpty() && startRow > 0` → refetch from 0).
// Used to reproduce the ETP-6598 paging/count bugs of the fiscal monitor. `source` is the row
// array, or a function returning it (to change the set between two reads).
export function makeFakeNeoList(source) {
  return vi.fn((url) => {
    const allRows = typeof source === 'function' ? source() : source;
    const params = new URLSearchParams(String(url).split('?')[1] ?? '');
    let start = Number(params.get('_startRow') ?? 0);
    let end = Number(params.get('_endRow') ?? 100);
    if (start > 0 && start >= allRows.length) {
      end -= start;
      start = 0;
    }
    const data = allRows.slice(start, end + 1);
    const exact = params.get('_noCount') === 'false';
    const full = data.length >= end - start + 1;
    const totalRows = exact ? allRows.length : start + data.length + (full ? 1 : 0);
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ response: { data, totalRows } }) });
  });
}

export const makeRows = (n, prefix = 'r') => Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${i}` }));
