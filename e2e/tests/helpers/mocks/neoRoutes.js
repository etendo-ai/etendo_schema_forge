/**
 * Shared NEO route mocks for `.mocked.spec.js` specs. Install them AFTER `login()`:
 * Playwright matches routes in reverse registration order, so they win over `login()`'s
 * generic `/sws/**` stub (docs/e2e-testing-guide.md, "Mock builders").
 */

/** `{ response: { data, totalRows } }` — the NEO list envelope. */
export const neoList = (rows) => ({ response: { data: rows, totalRows: rows.length } });

/** `{ response: { data: [row] } }` — the NEO single-record envelope (data is still an array). */
export const neoOne = (row) => ({ response: { data: [row] } });

/** Fulfill a route with a JSON body. */
export function fulfillJson(route, body, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

/**
 * Fulfill a write with the 409 the backend answers for a stale `updated` token. The shape is
 * the real one from NeoCrudHandler#buildStaleRecordResponse: the client keys the conflict
 * dialog off `body.error === 'stale_record'` (a STRING), never off the 409 status alone,
 * because a duplicate-key rejection is also a 409 with the opposite remedy. A
 * `{error:{message:'stale_record'}}` body would silently degrade to a plain error toast.
 */
export function fulfillStaleRecord(route) {
  return fulfillJson(route, {
    status: 409,
    error: 'stale_record',
    message: 'The record you are saving has already been changed by another user',
    detail: 'This record was modified by someone else after you read it.',
    hint: "Re-read the record to get the current values and the fresh 'updated'.",
  }, 409);
}

/**
 * Mock one NEO entity (`/sws/neo/<spec>/<entity>`).
 *
 * Registers ONE RegExp route matching `/sws/neo/<spec>/<entity>` followed by `/`, `?` or the end
 * of the URL: it covers the list, `/<id>` and `/<id>/action/<name>`, excludes `<entity>X`, and
 * a request that falls back is not offered to a second copy of the handler (two overlapping
 * globs would run `handle` twice; guide: "Gotcha: route patterns ending in `word**`").
 * Defaults, in order: callout/defaults/selectors sub-routes fall back to `login()`'s stub;
 * `handle` runs; GET of the list returns `neoList(rows)`; GET of `/<entity>/<id>` returns the
 * matching row (else the first); anything else falls back.
 *
 * @param {import('@playwright/test').Page} page
 * @param {object} opts
 * @param {string} opts.spec   e.g. 'sales-order'
 * @param {string} opts.entity e.g. 'header' | 'lines'
 * @param {object[]|((ctx) => object[])} [opts.rows] Rows served; a function is re-evaluated on
 *   every request, for specs whose server state changes.
 * @param {(route, ctx) => boolean|Promise<boolean>} [opts.handle] Per-test logic, called first.
 *   Return `true` if it fulfilled/fell back/aborted the route; falsy lets the defaults run.
 *   `ctx` is `{ request, url, method, id, action, isDetail }` (`action` = `/action/<name>`).
 * @param {boolean} [opts.echoWrites] Answer PATCH/PUT of a record with the record itself, as a
 *   backend does — keeps a save-before-confirm refetch consistent.
 */
export async function mockNeoEntity(page, { spec, entity, rows = [], handle, echoWrites = false }) {
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rx = `/sws/neo/${escape(spec)}/${escape(entity)}`;
  const subRoute = new RegExp(`${rx}/(callout|defaults|selectors)\\b`);
  const exactUrl = new RegExp(`${rx}(?:/([^/]+))?/?$`); // the list, or one record
  const idUrl = new RegExp(`${rx}/([^/]+)`);
  const actionUrl = new RegExp(`${rx}/[^/]+/action/([^/]+)`);

  const handler = async (route) => {
    const request = route.request();
    const url = request.url();
    if (subRoute.test(url)) return route.fallback();

    const { pathname } = new URL(url);
    const exact = exactUrl.exec(pathname);
    const id = idUrl.exec(pathname)?.[1] ?? null;
    const ctx = {
      request,
      url,
      method: request.method(),
      id,
      action: actionUrl.exec(pathname)?.[1] ?? null,
      isDetail: Boolean(exact?.[1]),
    };

    if (handle && (await handle(route, ctx))) return undefined;

    const current = typeof rows === 'function' ? rows(ctx) : rows;
    // Detail GET of an unknown id -> first row (specs rely on it); no row at all -> fall back
    // rather than serve `data: [undefined]`. A write is echoed only for the row it names.
    const named = current.find((r) => r.id === id);
    if (ctx.method === 'GET' && exact) {
      if (!ctx.isDetail) return fulfillJson(route, neoList(current));
      if (named ?? current[0]) return fulfillJson(route, neoOne(named ?? current[0]));
    } else if (echoWrites && ctx.isDetail && named && (ctx.method === 'PATCH' || ctx.method === 'PUT')) {
      return fulfillJson(route, neoOne({ ...named }));
    }
    return route.fallback();
  };

  await page.route(new RegExp(`${rx}(?:[/?]|$)`), handler);
}
