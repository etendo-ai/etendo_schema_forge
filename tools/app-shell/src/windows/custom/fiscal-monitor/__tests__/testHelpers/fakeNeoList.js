// A fake NEO list endpoint that follows the real paging contract (DefaultJsonDataService):
//  - `_startRow`/`_endRow` is INCLUSIVE, and a read without them is capped at 0..100;
//  - without `_noCount=false`, `totalRows` is the estimate `start + rows (+1 when the page
//    came back full)`; with it, the exact total.
// Used to reproduce the ETP-6598 paging/count bugs of the fiscal monitor.
export function makeFakeNeoList(allRows) {
  return vi.fn((url) => {
    const params = new URLSearchParams(String(url).split('?')[1] ?? '');
    const start = Number(params.get('_startRow') ?? 0);
    const end = Number(params.get('_endRow') ?? 100);
    const data = allRows.slice(start, end + 1);
    const exact = params.get('_noCount') === 'false';
    const full = data.length >= end - start + 1;
    const totalRows = exact ? allRows.length : start + data.length + (full ? 1 : 0);
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ response: { data, totalRows } }) });
  });
}

export const makeRows = (n, prefix = 'r') => Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${i}` }));
