// @covers e2e/tests/helpers/mocks/neoRoutes.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mockNeoEntity, neoList, neoOne, fulfillJson, fulfillStaleRecord } from '../mocks/neoRoutes.js';

function fakePage() {
  const routes = [];
  return { routes, route: async (pattern, handler) => { routes.push({ pattern, handler }); } };
}

/** Drives the registered handler with a fake request and reports what it did with the route. */
async function call(page, method, url) {
  const out = { fulfilled: null, fellBack: false };
  const route = {
    request: () => ({ url: () => url, method: () => method, postData: () => null }),
    fulfill: async (opts) => { out.fulfilled = { status: opts.status, body: JSON.parse(opts.body) }; },
    fallback: async () => { out.fellBack = true; },
  };
  await page.routes[0].handler(route);
  return out;
}

const ROWS = [{ id: 'a', n: 1 }, { id: 'b', n: 2 }];
const BASE = 'http://x/etendo/sws/neo/sales-order/header';

describe('envelopes', () => {
  it('neoList carries data and totalRows, neoOne wraps the record in an array', () => {
    assert.deepEqual(neoList(ROWS), { response: { data: ROWS, totalRows: 2 } });
    assert.deepEqual(neoOne(ROWS[0]), { response: { data: [ROWS[0]] } });
  });

  it('fulfillJson defaults to 200 and serializes the body', async () => {
    const seen = {};
    await fulfillJson({ fulfill: async (o) => Object.assign(seen, o) }, { ok: 1 });
    assert.deepEqual(seen, { status: 200, contentType: 'application/json', body: '{"ok":1}' });
    await fulfillJson({ fulfill: async (o) => Object.assign(seen, o) }, {}, 409);
    assert.equal(seen.status, 409);
  });
});

describe('fulfillStaleRecord', () => {
  it('answers 409 with error as the STRING stale_record', async () => {
    const seen = {};
    await fulfillStaleRecord({ fulfill: async (o) => Object.assign(seen, o) });
    const body = JSON.parse(seen.body);
    assert.equal(seen.status, 409);
    assert.equal(body.status, 409);
    assert.equal(body.error, 'stale_record');
    assert.equal(typeof body.message, 'string');
  });
});

describe('mockNeoEntity', () => {
  it('registers exactly one route, a RegExp covering the entity and its sub-paths only', async () => {
    const page = fakePage();
    await mockNeoEntity(page, { spec: 'sales-order', entity: 'header' });
    assert.equal(page.routes.length, 1);
    const { pattern } = page.routes[0];
    assert.ok(pattern instanceof RegExp);
    for (const tail of ['', '?x=1', '/', '/a', '/a?x=1', '/a/action/x']) {
      assert.equal(pattern.test(`${BASE}${tail}`), true, `match ${tail}`);
    }
    for (const url of [`${BASE}X`, 'http://x/etendo/sws/neo/sales-order/lines']) {
      assert.equal(pattern.test(url), false, `no match ${url}`);
    }
  });

  it('answers the list with every row and totalRows', async () => {
    const page = fakePage();
    await mockNeoEntity(page, { spec: 'sales-order', entity: 'header', rows: ROWS });
    for (const url of [BASE, `${BASE}?limit=10`]) {
      const out = await call(page, 'GET', url);
      assert.deepEqual(out.fulfilled.body, neoList(ROWS), url);
    }
  });

  it('answers a detail with the matching row, else the first', async () => {
    const page = fakePage();
    await mockNeoEntity(page, { spec: 'sales-order', entity: 'header', rows: ROWS });
    assert.deepEqual((await call(page, 'GET', `${BASE}/b`)).fulfilled.body, neoOne(ROWS[1]));
    assert.deepEqual((await call(page, 'GET', `${BASE}/zzz`)).fulfilled.body, neoOne(ROWS[0]));
  });

  it('serves a detail GET with a query string and a trailing-slash list', async () => {
    const page = fakePage();
    const ids = [];
    await mockNeoEntity(page, {
      spec: 'sales-order', entity: 'header', rows: ROWS, handle: (route, ctx) => { ids.push(ctx.id); return false; },
    });
    assert.deepEqual((await call(page, 'GET', `${BASE}/b?x=1`)).fulfilled.body, neoOne(ROWS[1]));
    assert.deepEqual((await call(page, 'GET', `${BASE}/`)).fulfilled.body, neoList(ROWS));
    assert.deepEqual(ids, ['b', null]);
  });

  it('falls back for callout, defaults and selectors sub-routes, even for GET', async () => {
    const page = fakePage();
    let handled = 0;
    await mockNeoEntity(page, {
      spec: 'sales-order', entity: 'header', rows: ROWS, handle: () => { handled += 1; return true; },
    });
    for (const sub of ['callout', 'defaults', 'selectors/product']) {
      const out = await call(page, 'GET', `${BASE}/${sub}`);
      assert.equal(out.fellBack, true, sub);
      assert.equal(out.fulfilled, null, sub);
    }
    assert.equal(handled, 0);
  });

  it('falls back for unmodelled methods and for GET on a deeper sub-path', async () => {
    const page = fakePage();
    await mockNeoEntity(page, { spec: 'sales-order', entity: 'header', rows: ROWS });
    for (const [method, url] of [['POST', BASE], ['PATCH', `${BASE}/a`], ['GET', `${BASE}/a/action/listInvoices`]]) {
      const out = await call(page, method, url);
      assert.equal(out.fellBack, true, `${method} ${url}`);
    }
  });

  it('runs handle first with the request context, and a truthy return stops the defaults', async () => {
    const page = fakePage();
    const seen = [];
    await mockNeoEntity(page, {
      spec: 'sales-order',
      entity: 'header',
      rows: ROWS,
      handle: async (route, ctx) => {
        seen.push(ctx);
        if (ctx.action !== 'documentAction') return false;
        await fulfillJson(route, { handled: true }, 201);
        return true;
      },
    });
    const action = await call(page, 'POST', `${BASE}/a/action/documentAction`);
    assert.deepEqual(action.fulfilled, { status: 201, body: { handled: true } });

    const detail = await call(page, 'GET', `${BASE}/a`);
    assert.deepEqual(detail.fulfilled.body, neoOne(ROWS[0]));

    assert.equal(seen[0].method, 'POST');
    assert.equal(seen[0].id, 'a');
    assert.equal(seen[0].action, 'documentAction');
    assert.equal(seen[1].isDetail, true);
    assert.equal(seen[1].action, null);
    assert.equal(typeof seen[0].url, 'string');
  });

  it('evaluates a rows function on every request', async () => {
    const page = fakePage();
    let version = 1;
    await mockNeoEntity(page, {
      spec: 'sales-order', entity: 'header', rows: () => [{ id: 'a', version }],
    });
    assert.equal((await call(page, 'GET', `${BASE}/a`)).fulfilled.body.response.data[0].version, 1);
    version = 2;
    assert.equal((await call(page, 'GET', `${BASE}/a`)).fulfilled.body.response.data[0].version, 2);
  });

  it('echoes PATCH and PUT of a record only when echoWrites is set', async () => {
    const withEcho = fakePage();
    await mockNeoEntity(withEcho, { spec: 'sales-order', entity: 'header', rows: ROWS, echoWrites: true });
    for (const method of ['PATCH', 'PUT']) {
      assert.deepEqual((await call(withEcho, method, `${BASE}/b`)).fulfilled.body, neoOne(ROWS[1]));
    }
    const without = fakePage();
    await mockNeoEntity(without, { spec: 'sales-order', entity: 'header', rows: ROWS });
    assert.equal((await call(without, 'PATCH', `${BASE}/b`)).fellBack, true);
    // A write is echoed only for the row it names, never for another record.
    assert.equal((await call(withEcho, 'PATCH', `${BASE}/zzz`)).fellBack, true);
  });

  it('falls back on a detail GET or echoed write when there is no row to serve', async () => {
    const page = fakePage();
    await mockNeoEntity(page, { spec: 'sales-order', entity: 'header', echoWrites: true });
    for (const method of ['GET', 'PATCH']) {
      const out = await call(page, method, `${BASE}/a`);
      assert.equal(out.fellBack, true, method);
      assert.equal(out.fulfilled, null, method);
    }
    assert.deepEqual((await call(page, 'GET', BASE)).fulfilled.body, neoList([]));
  });

  it('treats regex characters in spec and entity literally', async () => {
    const page = fakePage();
    await mockNeoEntity(page, { spec: 'a.b', entity: 'header', rows: ROWS });
    assert.equal((await call(page, 'GET', 'http://x/sws/neo/axb/header')).fellBack, true);
    assert.deepEqual((await call(page, 'GET', 'http://x/sws/neo/a.b/header')).fulfilled.body, neoList(ROWS));
  });

  it('scopes matching to its own spec and entity', async () => {
    const page = fakePage();
    await mockNeoEntity(page, { spec: 'sales-order', entity: 'lines', rows: ROWS });
    const out = await call(page, 'GET', 'http://x/sws/neo/sales-order/lines');
    assert.deepEqual(out.fulfilled.body, neoList(ROWS));
    const other = await call(page, 'GET', 'http://x/sws/neo/sales-order/header');
    assert.equal(other.fellBack, true);
  });
});
