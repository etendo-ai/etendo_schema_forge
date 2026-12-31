import { useCallback, useEffect, useRef, useState } from 'react';
import { isNetworkError } from '@etendo-ai/app-shell-core/auth';
import { useApiFetch } from '@/auth/useApiFetch.js';

export const QUERY_DEBOUNCE_MS = 300;

/**
 * Params the query cannot run without (ETP-6080 §19): the PyG SQL's `ase.c_acctschema_id` is not
 * optional (no schema = an empty tree), and the org and the dates decide what the user sees first.
 * Until all four have a value the hook sends nothing, so the first request never runs on the
 * wrong data.
 */
export const REQUIRED_QUERY_PARAMS = Object.freeze(['orgId', 'acctSchemaId', 'dateFrom', 'dateTo']);

export function isQueryReady(params, required = REQUIRED_QUERY_PARAMS) {
  return required.every((name) => params?.[name] != null && params[name] !== '');
}

/** Error class for telemetry and the UI (`network`, `http_404`, `org_access_denied`), never a message. */
function errorCodeOf(status, body) {
  return body?.code ? String(body.code).toLowerCase() : `http_${status}`;
}

/** How much `cache` keeps: a report's worst case is about 86 MB. */
const CACHE_MAX_ANSWERS = 10;
const CACHE_MAX_ROWS = 40000;

/** Rows of an answer: every top-level array (`rows`, `openingRows`, the aging report's `data`...). */
const sizeOf = (data) => Object.values(data ?? {}).reduce((n, v) => n + (Array.isArray(v) ? v.length : 0), 0);

/** Where an answer without lines (`entries`, ETP-6932) is kept, apart from the full one for the same params. */
const foldedKey = (key) => `${key}|fold`;

/** The answers of one open report, the least recently used first. */
function createAnswerCache() {
  const entries = new Map(); // key -> { scope, params, data, asOf, size }
  const use = (key, entry) => {
    entries.delete(key);
    entries.set(key, entry);
  };
  return {
    clear: () => entries.clear(),
    put(key, entry) {
      use(key, { ...entry, size: sizeOf(entry.data) });
      let rows = [...entries.values()].reduce((n, e) => n + e.size, 0);
      for (const [oldest, { size }] of entries) {
        // The last one is on screen: it stays whatever its size.
        if (entries.size === 1 || (entries.size <= CACHE_MAX_ANSWERS && rows <= CACHE_MAX_ROWS)) break;
        entries.delete(oldest);
        rows -= size;
      }
    },
    /** The answer kept for `key`, or one `narrow` can cut down to `params`; null = ask the server. */
    find(key, { scope, params, narrow, fold }) {
      // The full answer first: it also serves a folded request.
      const exactKey = [key, fold && foldedKey(key)].find((k) => k && entries.has(k));
      if (exactKey) {
        const exact = entries.get(exactKey);
        use(exactKey, exact);
        return exact;
      }
      if (!narrow) return null;
      for (const [baseKey, base] of [...entries].reverse()) {
        const data = base.scope === scope ? narrow(base.data, base.params, params) : null;
        if (data) {
          use(baseKey, base);
          return { data, asOf: base.asOf };
        }
      }
      return null;
    },
  };
}

/**
 * POST /api/reports/:id/query for the interactive view (ETP-6080 F7).
 *
 * - Debounced: a burst of filter changes sends one request, `QUERY_DEBOUNCE_MS` after the last.
 * - One `AbortController` per request; a newer change aborts the older request, so an older answer
 *   can never overwrite a newer one. An abort is not an error.
 * - `data` keeps the last good answer while the next one loads, and after a failure.
 *
 * `required` overrides the params it waits for (the journal-entry drill-down has no dates).
 * `limit` caps the rows of the main query (`undefined` = every row).
 * `debounceMs` is the wait after the last change. The default suits a view with typed inputs. A drill-down, the tree
 * reports, General Ledger and Stock pass 0 (ETP-6510): each change is one deliberate action and the wait would outlast
 * the query itself. Quick clicks then send one request each; the abort cancels the older one, in the database too.
 *
 * ETP-6618: `endpoint` (optional) sends the same debounced, aborting request somewhere else: `{ url, baseUrl, body, select }`,
 * where `body(params, { locale, limit })` builds the JSON sent and `select(answer)` picks the data out of the answer (the
 * Tax Report POSTs straight to its NEO handler, which `/query` cannot run). Absent: `/api/reports/:id/query`, unchanged.
 *
 * ETP-6601: `cache` keeps the good answers while the report is open (never across reports, roles or companies): a change
 * back to one of them answers at once, with no request. `narrow(data, baseParams, params)` may also answer from a kept
 * one that covers the new params (`narrowReport.js`), or return null. Only for a view that offers `refresh`: the data is
 * as old as `asOf` says.
 *
 * ETP-6932: `fold` accepts a long journal without its lines: `{ kind: 'entries', entries }` instead of `rows`. Only the
 * server decides when. An answer with `rows` is complete, so turning `fold` off then sends nothing.
 *
 * Returns `{ data, asOf, loading, error, errorCode, settled, refresh, refreshes }`: `asOf` is when the data shown was
 * answered (ms), `refresh()` drops what is kept and asks again, `refreshes` counts those calls; `error` is a displayable message (a network failure
 * carries its own translated one), `errorCode` the class (`network`, `org_access_denied`, `http_500`),
 * `settled` a counter that moves once per answered request (success or failure), never on abort.
 */
export function useReportQuery(reportId, params, { locale, limit, enabled = true, required = REQUIRED_QUERY_PARAMS, debounceMs = QUERY_DEBOUNCE_MS, endpoint = null, cache = false, narrow = null, fold = false } = {}) {
  const apiFetch = useApiFetch('');
  // Read when the request fires, like the params: a view rebuilds the object on every render.
  const endpointRef = useRef(endpoint);
  endpointRef.current = endpoint;
  const endpointUrl = endpoint?.url ?? null;
  const [state, setState] = useState({ data: null, asOf: null, loading: false, error: null, errorCode: null, settled: 0 });
  // Params compared by value: the view rebuilds the object on every render.
  const paramsKey = JSON.stringify(params ?? {});
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const narrowRef = useRef(narrow);
  narrowRef.current = narrow;
  const [answers] = useState(createAnswerCache);
  const [refreshes, setRefreshes] = useState(0);
  const refresh = useCallback(() => {
    answers.clear();
    setRefreshes((n) => n + 1);
  }, [answers]);
  const canRun = Boolean(enabled && reportId) && isQueryReady(params, required);

  useEffect(() => {
    if (!canRun) {
      // A pending request was aborted by the cleanup: nothing is loading any more.
      setState((s) => (s.loading ? { ...s, loading: false } : s));
      return undefined;
    }
    const scope = JSON.stringify([reportId, endpointUrl, locale, limit]);
    const key = `${scope}|${paramsKey}`;
    const sent = paramsRef.current;
    const kept = cache ? answers.find(key, { scope, params: sent, narrow: narrowRef.current, fold }) : null;
    if (kept) {
      setState((s) => ({ data: kept.data, asOf: kept.asOf, loading: false, error: null, errorCode: null, settled: s.settled + 1 }));
      return undefined;
    }
    const controller = new AbortController();
    setState((s) => ({ ...s, loading: true }));
    const timer = setTimeout(async () => {
      try {
        const target = endpointRef.current;
        const res = await apiFetch(target?.url ?? `/api/reports/${reportId}/query`, {
          method: 'POST',
          baseUrl: target?.baseUrl ?? '',
          body: JSON.stringify(target?.body ? target.body(paramsRef.current, { locale, limit }) : { params: paramsRef.current, locale, limit, ...(fold && { fold }) }),
          signal: controller.signal,
        });
        const body = await res.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!res.ok) {
          setState((s) => ({ ...s, loading: false, error: body?.error || `HTTP ${res.status}`, errorCode: errorCodeOf(res.status, body), settled: s.settled + 1 }));
          return;
        }
        const data = target?.select ? target.select(body) : body;
        const asOf = Date.now();
        if (cache) answers.put(data?.entries ? foldedKey(key) : key, { scope, params: sent, data, asOf });
        setState((s) => ({ data, asOf, loading: false, error: null, errorCode: null, settled: s.settled + 1 }));
      } catch (err) {
        if (controller.signal.aborted || err?.name === 'AbortError') return;
        setState((s) => ({
          ...s,
          loading: false,
          error: err?.message ?? null,
          errorCode: isNetworkError(err) ? 'network' : 'unknown',
          settled: s.settled + 1,
        }));
      }
    }, debounceMs);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [apiFetch, reportId, paramsKey, locale, limit, canRun, debounceMs, endpointUrl, cache, fold, answers, refreshes]);

  return { ...state, refresh, refreshes };
}
