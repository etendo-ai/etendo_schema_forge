/**
 * Paging and counting against NEO list endpoints for the fiscal monitor sections (ETP-6598).
 *
 * Three facts of the NEO/Classic list contract that the monitor got wrong:
 *  - `_startRow`/`_endRow` is an INCLUSIVE range: `0..20` returns 21 rows (NEO's own callers
 *    page with `offset + limit - 1`, see McpToolRouter).
 *  - Without `_noCount=false` the backend does not count: `totalRows` is an estimate
 *    (`startRow + rows + 1` when the page came back full), so it cannot decide "has more" or
 *    feed a badge.
 *  - `_limit` is not a NEO parameter, and a read without `_startRow`/`_endRow` is silently
 *    capped at NEO's default `0..100` (101 rows).
 *
 * Plain module (no JSX) so it is usable from hooks and plain tests, and so tests that mock
 * FmPrimitives.jsx keep the real paging.
 */

export const PAGE_SIZE = 20;

/** Rows per request when a caller needs the whole set (CSV export, all-at-once tabs). */
export const FETCH_ALL_CHUNK = 500;

/** Params for an exact count: one row read at most, real `COUNT(*)` in `totalRows`. */
export const EXACT_COUNT_PARAMS = Object.freeze({ _startRow: '0', _endRow: '0', _noCount: 'false' });

/**
 * Range for page `page` (1-based). Asks for ONE row more than the page: with an inclusive
 * range `start..start+pageSize` is `pageSize + 1` rows, and that extra row only tells whether
 * another page exists (see splitPage) — it is never shown, so it is never repeated on the next
 * page.
 */
export function pageRange(page, pageSize = PAGE_SIZE) {
  const start = (page - 1) * pageSize;
  return { _startRow: String(start), _endRow: String(start + pageSize) };
}

/** Splits a pageRange() answer into the rows to show and whether another page exists. */
export function splitPage(data, pageSize = PAGE_SIZE) {
  const rows = Array.isArray(data) ? data : [];
  return { data: rows.slice(0, pageSize), hasMore: rows.length > pageSize };
}

/**
 * Appends `next` to `prev` skipping ids already present (safety net: a row inserted or
 * removed between two page reads shifts the window by one). Rows without an id are kept.
 */
export function appendUniqueById(prev, next) {
  const seen = new Set(prev.map(r => r?.id).filter(id => id != null));
  const out = [...prev];
  for (const row of next) {
    if (row?.id == null || !seen.has(row.id)) {
      if (row?.id != null) seen.add(row.id);
      out.push(row);
    }
  }
  return out;
}

/**
 * Reads EVERY row of `path` for `params`, chunk by chunk, de-duplicated by id. Any
 * `_startRow`/`_endRow`/`_noCount` in `params` is replaced. Stops on a short chunk, or when a
 * chunk brings no new row (guards against a backend that ignores the range).
 */
export async function fetchAllRows(apiFetch, path, params, chunkSize = FETCH_ALL_CHUNK) {
  const base = {};
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '' && !['_startRow', '_endRow', '_noCount'].includes(k)) {
      base[k] = v;
    }
  });
  let rows = [];
  for (let page = 1; ; page++) {
    const search = new URLSearchParams({ ...base, ...pageRange(page, chunkSize) });
    const res = await apiFetch(`${path}?${search}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const { data, hasMore } = splitPage(json?.response?.data ?? [], chunkSize);
    const before = rows.length;
    rows = appendUniqueById(rows, data);
    if (!hasMore || rows.length === before) return rows;
  }
}
