import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_SORT, EMPTY_VIEW, filterByKey, PAGE_SIZE, rowInFilter, withAllCount } from './invoiceInboxFilters.js';
import { fetchCounts, fetchNextPage } from './invoiceInboxApi.js';

/**
 * Appends a page, skipping rows already on screen. Pages are offset-based: a document uploaded
 * (or a status that changed) between two pages shifts the offsets, so the next page can repeat a
 * row the previous one already brought.
 */
export function appendNewRows(prev, next) {
  const seen = new Set(prev.map((row) => row.id));
  return [...prev, ...next.filter((row) => !seen.has(row.id))];
}

const START_CURSOR = Object.freeze({ index: 0, offset: 0 });

function isAbort(err) {
  return err?.name === 'AbortError';
}

/**
 * ETP-6049 — the counters of every filter tab. `counts` stays null until the first answer, so
 * the tabs show no number instead of a misleading 0.
 */
function useInboxCounts(apiFetch) {
  const [counts, setCounts] = useState(null);
  const abortRef = useRef(null);

  const reloadCounts = useCallback(async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const next = await fetchCounts(apiFetch, ctrl.signal);
      if (abortRef.current === ctrl) setCounts(withAllCount(next));
    } catch {
      // A failed count keeps the previous numbers (or none): the list reports load errors.
    }
  }, [apiFetch]);

  useEffect(() => () => abortRef.current?.abort(), []);
  return { counts, reloadCounts };
}

/**
 * ETP-6049 — the paged rows of the active filter, plus the counters.
 *
 * A filter, view or sort change (or `reload`) restarts from the first page; `loadMore` appends the next one.
 * `replaceRows` swaps rows in place (the PROCESSING poll), keeping their position; `reloadIfLeftTab` is what the
 * callers use afterwards to refetch the active tab when a swapped row no longer belongs to it (a row that went
 * PROCESSING -> ERROR must not stay in Pendientes).
 *
 * ETP-6361 (stale list): (1) a request always reads the CURRENT tab / view / sort (through refs), never the ones
 * of the render that created the callback: a discard or reprocess started in one tab and answered after the user
 * moved to another used to call that old `reload`, which fetched the OLD tab as the latest request and overwrote
 * the new tab's rows; (2) a tab / view / sort change drops the rows at once (the first-load skeleton shows
 * until the new answer), so the previous tab's rows are never shown under the new tab while it loads. An
 * explicit `reload` keeps the rows on screen (the progress bar shows).
 *
 * ETP-6361: the rows are the server's answer to the tab (`filterKey`), the user's `view` (vendor,
 * upload date, origin) and `sort`, nothing is filtered or sorted here. `totalRows` is the exact size of
 * that query (it feeds "N resultados" and the "n de total" of the review panel).
 *
 * @param {Function} apiFetch from `useApiFetch(apiBaseUrl)`
 * @param {string} filterKey
 * @param {object} [view] `EMPTY_VIEW` shape (a new object with the same content does not reload)
 * @param {{key: string, dir: 'asc'|'desc'}} [sort]
 */
export function useInvoiceInboxList(apiFetch, filterKey, view = EMPTY_VIEW, sort = DEFAULT_SORT) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [totalRows, setTotalRows] = useState(null);
  const cursorRef = useRef(START_CURSOR);
  const abortRef = useRef(null);
  const { counts, reloadCounts } = useInboxCounts(apiFetch);
  // The query is keyed by CONTENT: the page may hand a new object with the same filters on every render.
  const viewKey = JSON.stringify(view);
  const sortKey = `${sort?.key}:${sort?.dir}`;
  const viewRef = useRef(view);
  const sortRef = useRef(sort);
  const filterRef = useRef(filterKey);
  const rowsRef = useRef(rows);
  // `loadMore` reads these through refs (see below): a callback captured before a tab change must not fetch the new tab at the old cursor.
  const hasMoreRef = useRef(false);
  const loadingRef = useRef(false);
  viewRef.current = view;
  sortRef.current = sort;
  filterRef.current = filterKey;
  rowsRef.current = rows;
  hasMoreRef.current = hasMore;
  loadingRef.current = loading;

  const loadPage = useCallback(async (reset) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const cursor = reset ? START_CURSOR : cursorRef.current;
    loadingRef.current = true;
    setLoading(true);
    setLoadError(false);
    try {
      const page = await fetchNextPage(apiFetch, filterByKey(filterRef.current).streams, cursor, PAGE_SIZE, ctrl.signal, {
        view: viewRef.current, sort: sortRef.current,
      });
      if (abortRef.current !== ctrl) return;
      cursorRef.current = page.cursor;
      setRows((prev) => (reset ? page.rows : appendNewRows(prev, page.rows)));
      setHasMore(page.more);
      if (page.totalRows != null) setTotalRows(page.totalRows);
    } catch (err) {
      if (isAbort(err) || abortRef.current !== ctrl) return;
      setLoadError(true);
      if (reset) setRows([]);
    } finally {
      if (abortRef.current === ctrl) {
        setLoading(false);
        setLoaded(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the tab, view and sort are read through refs, keyed here by content
  }, [apiFetch, filterKey, viewKey, sortKey]);

  const reload = useCallback(() => {
    loadPage(true);
    reloadCounts();
  }, [loadPage, reloadCounts]);

  // The state is read through refs (refreshed on every render and set eagerly by `loadPage` and the query-change effect), so a `loadMore` captured on
  // another tab's render cannot pass a stale `hasMore` / `loading`; and `loadPage` itself reads the current tab, view, sort and cursor.
  const loadMore = useCallback(() => {
    if (!loadingRef.current && hasMoreRef.current) loadPage(false);
  }, [loadPage]);

  const replaceRows = useCallback((fresh) => {
    if (!fresh?.length) return;
    const byId = new Map(fresh.map((row) => [row.id, row]));
    setRows((prev) => prev.map((row) => byId.get(row.id) ?? row));
  }, []);

  // After a swap (`replaceRows`): when a row ON SCREEN no longer belongs to the active tab, refetch it (list + counters) and answer true.
  // `fresh` are the swapped rows; without it, every row on screen is checked (the panel just closed: rows swapped in place while it was open).
  const reloadIfLeftTab = useCallback((fresh) => {
    const onScreen = new Set(rowsRef.current.map((row) => row.id));
    const candidates = fresh ?? rowsRef.current;
    const left = candidates.some((row) => onScreen.has(row.id) && !rowInFilter(row, filterRef.current));
    if (left) reload();
    return left;
  }, [reload]);

  // A filter, view or sort change restarts the list from nothing: the old query's rows are dropped first. Counters do not depend on them.
  useEffect(() => {
    cursorRef.current = START_CURSOR;
    hasMoreRef.current = false;
    setRows([]);
    setLoaded(false);
    setHasMore(false);
    setTotalRows(null);
    loadPage(true);
  }, [loadPage]);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- counters load once, then on reload
  useEffect(() => { reloadCounts(); }, [apiFetch]);

  useEffect(() => () => abortRef.current?.abort(), []);

  return { rows, loading, loaded, loadError, hasMore, loadMore, reload, reloadCounts, replaceRows, reloadIfLeftTab, counts, totalRows };
}
