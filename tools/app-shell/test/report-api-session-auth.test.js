/**
 * ETP-5460 — report-api.js authenticates report requests via the session
 * cookie (`report-auth.js`'s `resolveReportSession`, loaded through the
 * gated `loadReportCli` — see report-cli-loader.test.js) instead of decoding
 * an unverified Bearer JWT. Before this, `getClientIdFromRequest` decoded
 * the JWT payload WITHOUT verifying its signature, and every SQL/selector
 * path silently fell back to `clientId || '0'` (System scope) instead of
 * erroring — see discovery id 456 / scope-decision id 457.
 *
 * Mirrors `schema_forge_core/tools/report-server/__tests__/server-session-
 * auth.test.js` (id 459's apply-progress): source-ordering assertions for
 * "session resolved before any DB/NEO access", plus a middleware harness
 * (same shape as report-api-neo-accept-language.test.js) exercising the
 * REAL routes with a stubbed `globalThis.fetch` that answers `/sws/go/
 * session` in addition to NEO/jsreport.
 *
 * ETP-5666 — the Etendo base URL comes from the `etendoUrl` option that
 * vite.config.js passes (resolved from `.env.local` via loadEnv), not from
 * `process.env.ETENDO_URL`, which Vite never populates from `.env.local`.
 * The jsreport base URL follows the same rule via the `jsreportUrl` option.
 *
 * @covers tools/app-shell/vite-plugins/report-api.js
 * @covers tools/app-shell/vite.config.js
 * @covers tools/app-shell/.env.production
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import { strict as assert } from 'node:assert';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import reportApiPlugin from '../vite-plugins/report-api.js';
import { loadReportCli } from '../vite-plugins/report-cli.js';

// ETP-6417: the groups render needs a core that carries `report-groups.js` (LOCAL_CORE=1 until it is published).
const GROUPS_CORE_SKIP = typeof (await loadReportCli('report-groups').catch(() => ({}))).buildRenderGroupsTree !== 'function'
  && 'core without the groups tree (run with LOCAL_CORE=1)';
// ETP-6942: the same for the groups format as the default of a grouped listing's render.
const RENDER_DEFAULT_CORE_SKIP = typeof (await loadReportCli('report-query')).resolveRenderParams !== 'function'
  && 'core without resolveRenderParams (run with LOCAL_CORE=1)';
// ETP-6100: the same for the pool option that keeps SQL dates as text.
const DATE_TEXT_CORE_SKIP = !(await loadReportCli('report-db')).reportPgTypes
  && 'core without reportPgTypes (run with LOCAL_CORE=1)';

const PLUGIN_SRC = readFileSync(
  fileURLToPath(new URL('../vite-plugins/report-api.js', import.meta.url)),
  'utf8',
);

const VITE_CONFIG_PATH = fileURLToPath(new URL('../vite.config.js', import.meta.url));
const ENV_PRODUCTION_SRC = readFileSync(
  fileURLToPath(new URL('../.env.production', import.meta.url)),
  'utf8',
);

const NEO_REPORT_ID = 'tax-report';

// --- Middleware harness (mirrors report-api-neo-accept-language.test.js) ---

function loadMiddleware() {
  let handler;
  reportApiPlugin().configureServer({ middlewares: { use: (fn) => { handler = fn; } } });
  return handler;
}

function makeReq(method, url, body, headers = {}) {
  const req = Readable.from(body ? [body] : []);
  req.method = method;
  req.url = url;
  req.headers = { ...headers };
  return req;
}

function makeRes() {
  const chunks = [];
  return {
    statusCode: 200,
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    end(c) { if (c) chunks.push(c); this.body = chunks.join(''); },
  };
}

const VALID_SESSION_COOKIE = '__Host-go_session=abc123';
const VALID_CSRF = 'good-csrf';

function validSessionHeaders(method) {
  const headers = { cookie: VALID_SESSION_COOKIE };
  if (method !== 'GET') headers['x-go-csrf'] = VALID_CSRF;
  return headers;
}

let fetchCalls;
let originalFetch;
let sessionFetchCount;

const SELECTOR_TYPES = [
  'bpartner', 'bpartner-customer', 'bpartner-vendor', 'product', 'product-all', 'product-stockable',
  'warehouse', 'product-category', 'project', 'costcenter', 'org', 'account', 'accounting',
  'acctschema', 'year', 'currency', 'tax', 'tax-category',
];

function stubFetch({ sessionOk = true, sessionStatus = 200, roleOrgs = ['0'], selectors = SELECTOR_TYPES } = {}) {
  fetchCalls = [];
  sessionFetchCount = 0;
  originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const urlStr = String(url);
    fetchCalls.push({ url: urlStr, init });
    if (urlStr.includes('/sws/go/session')) {
      sessionFetchCount += 1;
      if (!sessionOk) {
        return { ok: false, status: sessionStatus, json: async () => ({}), text: async () => '' };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          environment: { clientId: 'C1', orgId: 'O1', roleId: 'R1', userId: 'U1' },
          roleList: [{ id: 'R1', orgList: roleOrgs.map((id) => ({ id })) }],
          csrfToken: VALID_CSRF,
        }),
      };
    }
    if (urlStr.includes('/sws/neo/myreportaccess')) {
      return { ok: true, status: 200, json: async () => ({ result: JSON.stringify({ selectors }) }) };
    }
    if (urlStr.includes('/api/report')) {
      return {
        ok: true, status: 200, headers: { get: () => 'application/pdf' },
        arrayBuffer: async () => Buffer.from('%PDF-fixture'), text: async () => '',
      };
    }
    if (urlStr.includes('/sales-order/header?')) {
      const params = new URL(urlStr).searchParams;
      assert.equal(params.get('_startRow'), '0');
      assert.equal(params.get('_endRow'), '1');
      assert.deepEqual(JSON.parse(params.get('criteria')), [{ fieldName: 'id', operator: 'equals', value: 'ORDER1' }]);
      return { ok: true, status: 200, json: async () => ({ response: { data: [{ id: 'ORDER1', client: 'C1' }] } }) };
    }
    if (urlStr.endsWith('/sws/neo/sales-order')) {
      return Response.json({ name: 'sales-order', type: 'W', entities: [{ name: 'header' }] });
    }
    if (urlStr.endsWith('/sws/neo/printable-data/sales-order/ORDER1')) {
      return Response.json({ document: 'sales-order', data: { documentNo: 'Trusted record' } });
    }
    // NEO data response
    return {
      ok: true,
      status: 200,
      json: async () => ({ response: { data: [], meta: {} } }),
      text: async () => '',
    };
  };
}

// A report's NEO data call. The access check (ETP-6080) also reads /sws/neo/myreportaccess; that is not one.
function neoCall() {
  return [...fetchCalls].reverse().find((c) => c.url.includes('/sws/neo/') && !c.url.includes('/sws/neo/myreportaccess'));
}

describe('report-api.js — session-cookie authentication (ETP-5460)', () => {
  beforeEach(() => {
    stubFetch();
    delete process.env.VITE_MOCK;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('POST /api/reports/:id/render', () => {
    it('rejects with 401 and makes no NEO/jsreport call when no session cookie is present', async () => {
      const handler = loadMiddleware();
      const res = makeRes();
      const body = JSON.stringify({ format: 'html' });
      await handler(makeReq('POST', `/api/reports/${NEO_REPORT_ID}/render`, body, {}), res, () => {
        throw new Error('render route did not match');
      });
      assert.equal(res.statusCode, 401);
      assert.equal(neoCall(), undefined, 'no NEO fetch must happen without a resolved session');
    });

    it('rejects with 401 when Etendo reports the session as invalid/expired', async () => {
      stubFetch({ sessionOk: false, sessionStatus: 401 });
      const handler = loadMiddleware();
      const res = makeRes();
      const body = JSON.stringify({ format: 'html' });
      await handler(
        makeReq('POST', `/api/reports/${NEO_REPORT_ID}/render`, body, validSessionHeaders('POST')),
        res,
        () => { throw new Error('render route did not match'); },
      );
      assert.equal(res.statusCode, 401);
      assert.equal(neoCall(), undefined);
    });

    it('maps a backend outage (5xx from /sws/go/session) to 502, never 401', async () => {
      stubFetch({ sessionOk: false, sessionStatus: 503 });
      const handler = loadMiddleware();
      const res = makeRes();
      const body = JSON.stringify({ format: 'html' });
      await handler(
        makeReq('POST', `/api/reports/${NEO_REPORT_ID}/render`, body, validSessionHeaders('POST')),
        res,
        () => { throw new Error('render route did not match'); },
      );
      assert.equal(res.statusCode, 502);
    });

    // ETP-6783 (pentest PR291026.1 M5): no server text and no id probing on /render.
    async function render(id, body, headers) {
      const handler = loadMiddleware();
      const res = makeRes();
      await handler(makeReq('POST', `/api/reports/${id}/render`, body, headers), res, () => {
        throw new Error('render route did not match');
      });
      return res;
    }

    it('answers 404 REPORT_NOT_FOUND, with no server path, for an id that has no report contract', async () => {
      const res = await render('sales-invoice', JSON.stringify({ format: 'html', params: {} }), validSessionHeaders('POST'));
      assert.equal(res.statusCode, 404);
      assert.deepEqual(JSON.parse(res.body), { error: 'REPORT_NOT_FOUND', code: 'REPORT_NOT_FOUND' });
      assert.doesNotMatch(res.body, /ENOENT|artifacts/);
    });

    it('answers an unknown id with 401, not 404, when there is no session (no id probing)', async () => {
      const res = await render('sales-invoice', '{}', {});
      assert.equal(res.statusCode, 401);
    });

    it('answers 400 INVALID_PRINT_REQUEST for a malformed body with a session, and 401 without one', async () => {
      const withSession = await render(NEO_REPORT_ID, 'not-json', validSessionHeaders('POST'));
      assert.equal(withSession.statusCode, 400);
      assert.equal(JSON.parse(withSession.body).code, 'INVALID_PRINT_REQUEST');
      const anonymous = await render(NEO_REPORT_ID, 'not-json', {});
      assert.equal(anonymous.statusCode, 401, 'the body is parsed only after the session check');
    });

    it('answers a fixed 500 RENDER_FAILED for an unexpected failure, never its message', async () => {
      const stub = globalThis.fetch;
      globalThis.fetch = async (url, init) => {
        if (String(url).includes('/sws/neo/') && !String(url).includes('myreportaccess')) {
          throw new Error("ENOENT: no such file or directory, open '/app/artifacts/x/report-contract.json'");
        }
        return stub(url, init);
      };
      const res = await render(NEO_REPORT_ID, JSON.stringify({ format: 'html' }), validSessionHeaders('POST'));
      assert.equal(res.statusCode, 500);
      assert.deepEqual(JSON.parse(res.body), { error: 'RENDER_FAILED', code: 'RENDER_FAILED' });
      assert.doesNotMatch(res.body, /ENOENT|\/app\//);
    });

    it('succeeds with a valid session and forwards Cookie + X-Go-CSRF to the NEO call', async () => {
      const handler = loadMiddleware();
      const res = makeRes();
      const body = JSON.stringify({ format: 'html' });
      await handler(
        makeReq('POST', `/api/reports/${NEO_REPORT_ID}/render`, body, validSessionHeaders('POST')),
        res,
        () => { throw new Error('render route did not match'); },
      );
      assert.equal(res.statusCode, 200, `render failed: ${String(res.body).slice(0, 300)}`);
      const call = neoCall();
      assert.ok(call, 'expected a NEO fetch to have been made');
      assert.equal(call.init.headers.Cookie, VALID_SESSION_COOKIE);
      assert.equal(call.init.headers['X-Go-CSRF'], VALID_CSRF);
      assert.equal(call.init.headers.Authorization, undefined, 'must never send a Bearer header anymore');
    });
  });

  // ETP-6080: GET /data is gone (it ran report SQL with no params = every
  // org); POST /query is the JSON route, through the shared handleReportQuery.
  describe('POST /api/reports/:id/query', () => {
    it('rejects with 401 and makes no NEO call when no session cookie is present', async () => {
      const handler = loadMiddleware();
      const res = makeRes();
      await handler(makeReq('POST', `/api/reports/${NEO_REPORT_ID}/query`, '{}', {}), res, () => {
        throw new Error('query route did not match');
      });
      assert.equal(res.statusCode, 401);
      assert.equal(neoCall(), undefined);
    });

    it('rejects with 403 without the CSRF header (unsafe POST)', async () => {
      const handler = loadMiddleware();
      const res = makeRes();
      await handler(
        makeReq('POST', `/api/reports/${NEO_REPORT_ID}/query`, '{}', { cookie: VALID_SESSION_COOKIE }),
        res,
        () => { throw new Error('query route did not match'); },
      );
      assert.equal(res.statusCode, 403);
    });

    it('answers 400 QUERY_NOT_SUPPORTED for a NEO report, without calling NEO', async () => {
      const handler = loadMiddleware();
      const res = makeRes();
      await handler(
        makeReq('POST', `/api/reports/${NEO_REPORT_ID}/query`, '{}', validSessionHeaders('POST')),
        res,
        () => { throw new Error('query route did not match'); },
      );
      assert.equal(res.statusCode, 400);
      assert.equal(JSON.parse(res.body).code, 'QUERY_NOT_SUPPORTED');
      assert.equal(neoCall(), undefined);
    });

    it('answers 400 INVALID_BODY for a malformed JSON body', async () => {
      const handler = loadMiddleware();
      const res = makeRes();
      await handler(
        makeReq('POST', `/api/reports/${NEO_REPORT_ID}/query`, '{nope', validSessionHeaders('POST')),
        res,
        () => { throw new Error('query route did not match'); },
      );
      assert.equal(res.statusCode, 400);
      assert.equal(JSON.parse(res.body).code, 'INVALID_BODY');
    });

    it('no longer serves GET /api/reports/:id/data (falls through to next)', async () => {
      const handler = loadMiddleware();
      let fellThrough = false;
      await handler(
        makeReq('GET', `/api/reports/${NEO_REPORT_ID}/data`, null, validSessionHeaders('GET')),
        makeRes(),
        () => { fellThrough = true; },
      );
      assert.equal(fellThrough, true);
      assert.equal(sessionFetchCount, 0);
    });
  });

  describe('GET /sws/report-selectors/:type', () => {
    it('rejects with 401 and makes no DB query attempt (no selector fetch at all) when no session cookie is present', async () => {
      const handler = loadMiddleware();
      const res = makeRes();
      await handler(makeReq('GET', '/sws/report-selectors/bpartner?q=acme', null, {}), res, () => {
        throw new Error('selector route did not match');
      });
      assert.equal(res.statusCode, 401);
      // No cookie means resolveReportSession rejects BEFORE calling
      // /sws/go/session at all (see report-auth.js) — and by extension no
      // downstream DB query is attempted either.
      assert.equal(sessionFetchCount, 0, 'no cookie must mean no request to Etendo, and no DB query');
    });
  });

  describe('selector role access (ETP-6786)', () => {
    async function get(type) {
      const res = makeRes();
      await loadMiddleware()(
        makeReq('GET', `/sws/report-selectors/${type}?q=`, null, validSessionHeaders('GET')),
        res,
        () => { throw new Error('selector route did not match'); },
      );
      return res;
    }

    for (const type of SELECTOR_TYPES) {
      it(`${type}: 403 with no role, 403 without access, let through with access`, async () => {
        for (const selectors of [[], SELECTOR_TYPES.filter((t) => t !== type)]) {
          globalThis.fetch = originalFetch;
          stubFetch({ selectors });
          const res = await get(type);
          assert.equal(res.statusCode, 403);
          assert.equal(JSON.parse(res.body).code, 'SELECTOR_ACCESS_DENIED');
        }
        globalThis.fetch = originalFetch;
        stubFetch({ selectors: [type] });
        assert.notEqual((await get(type)).statusCode, 403);
      });
    }

    it('answers 502 when the access check fails', async () => {
      const stubbed = globalThis.fetch;
      globalThis.fetch = async (url, init) => (String(url).includes('myreportaccess')
        ? { ok: false, status: 500, json: async () => ({}) }
        : stubbed(url, init));
      assert.equal((await get('org')).statusCode, 502);
    });
  });

  describe('configured Etendo and jsreport base URLs (ETP-5666)', () => {
    const CONFIGURED = 'http://configured-host:8080/etendogoclean';
    const CONFIGURED_JSREPORT = 'http://configured-jsreport:5499';
    const ENV_KEYS = ['ETENDO_URL', 'JSREPORT_URL'];
    let savedEnv;

    beforeEach(() => {
      savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
      ENV_KEYS.forEach((k) => delete process.env[k]);
    });

    afterEach(() => {
      for (const k of ENV_KEYS) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
      }
    });

    function loadMiddlewareWith(options, hook = 'configureServer') {
      let handler;
      const plugin = reportApiPlugin({ jsreportUsername: 'service', jsreportPassword: 'fixture', ...options });
      plugin[hook]({ middlewares: { use: (fn) => { handler = fn; } } });
      return handler;
    }

    const printableRequest = (input) => makeReq('POST', '/api/reports/printables', JSON.stringify(input), {
      ...validSessionHeaders('POST'), 'content-type': 'application/json',
    });

    for (const hook of ['configureServer', 'configurePreviewServer']) {
      it(hook + ' renders an authorized record and a listing through the real template factory', async () => {
        const handler = loadMiddlewareWith({ etendoUrl: CONFIGURED, jsreportUrl: CONFIGURED_JSREPORT }, hook);
        const base = { spec: 'sales-order', format: 'pdf', locale: 'es_ES' };
        for (const input of [
          { ...base, kind: 'document', recordIds: ['ORDER1'] },
          {
            ...base, kind: 'listing', meta: { title: 'Pedidos', filters: [] },
            rows: [{ customer: 'Cliente' }], columns: [{ key: 'customer', label: 'Nombre', type: 'string' }],
          },
        ]) {
          const res = makeRes();
          await handler(printableRequest(input), res, () => assert.fail('missed printable route'));
          assert.equal(res.statusCode, 200, res.body);
          assert.equal(res.headers['Content-Type'], 'application/pdf');
          assert.equal(res.body, '%PDF-fixture');
        }
        const sent = fetchCalls.filter(c => c.url === CONFIGURED_JSREPORT + '/api/report');
        assert.equal(sent.length, 2);
        const [record, listing] = sent.map(c => JSON.parse(c.init.body));
        assert.equal(record.data.documentNo, 'Trusted record');
        assert.equal(listing.data.rows[0].customer, 'Cliente');
        assert.equal(listing.template.recipe, 'chrome-pdf');
        assert.notEqual(listing.template.content, record.template.content);
      });
    }

    it('rejects caller templates on printables and legacy reports before rendering', async () => {
      const handler = loadMiddlewareWith({ etendoUrl: CONFIGURED, jsreportUrl: CONFIGURED_JSREPORT });
      for (const req of [
        printableRequest({ kind: 'document-preview', format: 'html', locale: 'es_ES', template: 'fixture' }),
        makeReq('POST', '/api/reports/' + NEO_REPORT_ID + '/render',
          JSON.stringify({ format: 'pdf', params: { helpers: 'fixture' } }), validSessionHeaders('POST')),
      ]) {
        const res = makeRes();
        await handler(req, res, () => assert.fail('missed report route'));
        assert.equal(res.statusCode, 400);
      }
      assert.ok(!fetchCalls.some(c => c.url.endsWith('/api/report')));
    });

    it('fails closed before contacting any renderer without a configured service password', async () => {
      const handler = loadMiddlewareWith({ etendoUrl: CONFIGURED, jsreportUrl: CONFIGURED_JSREPORT, jsreportPassword: '' });
      const res = makeRes();
      await handler(printableRequest({
        kind: 'document', spec: 'sales-order', recordIds: ['ORDER1'], format: 'pdf', locale: 'es_ES',
      }), res, () => assert.fail('missed printable route'));
      assert.equal(res.statusCode, 502);
      assert.equal(JSON.parse(res.body).code, 'REPORT_RENDER_FAILED');
      assert.ok(!fetchCalls.some(c => c.url.endsWith('/api/report')));
    });

    it('resolves the session and calls NEO against the etendoUrl option, not process.env', async () => {
      const handler = loadMiddlewareWith({ etendoUrl: CONFIGURED });
      const res = makeRes();
      await handler(
        makeReq('POST', `/api/reports/${NEO_REPORT_ID}/render`, JSON.stringify({ format: 'html' }),
          validSessionHeaders('POST')),
        res,
        () => { throw new Error('render route did not match'); },
      );
      assert.equal(res.statusCode, 200, `render failed: ${String(res.body).slice(0, 300)}`);
      const sessionCall = fetchCalls.find((c) => c.url.includes('/sws/go/session'));
      assert.ok(sessionCall, 'expected a session resolution call');
      assert.equal(sessionCall.url, `${CONFIGURED}/sws/go/session`);
      assert.ok(neoCall().url.startsWith(`${CONFIGURED}/sws/neo/`), `NEO call went to ${neoCall().url}`);
    });

    it('the selector route resolves the session against the etendoUrl option', async () => {
      const handler = loadMiddlewareWith({ etendoUrl: CONFIGURED });
      const res = makeRes();
      await handler(
        makeReq('GET', '/sws/report-selectors/acctschema?q=', null, validSessionHeaders('GET')),
        res,
        () => { throw new Error('selector route did not match'); },
      );
      const sessionCall = fetchCalls.find((c) => c.url.includes('/sws/go/session'));
      assert.ok(sessionCall, 'expected a session resolution call');
      assert.equal(sessionCall.url, `${CONFIGURED}/sws/go/session`);
    });

    it('the render route posts to the jsreportUrl option and reads currency-format from etendoUrl', async () => {
      const handler = loadMiddlewareWith({ etendoUrl: CONFIGURED, jsreportUrl: CONFIGURED_JSREPORT });
      const res = makeRes();
      await handler(
        makeReq('POST', `/api/reports/${NEO_REPORT_ID}/render`, JSON.stringify({ format: 'pdf' }),
          validSessionHeaders('POST')),
        res,
        () => { throw new Error('render route did not match'); },
      );
      assert.equal(res.statusCode, 200, `render failed: ${String(res.body).slice(0, 300)}`);
      const jsreportCall = fetchCalls.find((c) => c.url.endsWith('/api/report'));
      assert.ok(jsreportCall, 'expected a jsreport render call');
      assert.equal(jsreportCall.url, `${CONFIGURED_JSREPORT}/api/report`);
      assert.equal(jsreportCall.init.headers.Authorization, 'Basic ' + Buffer.from('service:fixture').toString('base64'));
      assert.equal(jsreportCall.init.redirect, 'error');
      assert.equal(jsreportCall.init.headers.Cookie, undefined);
      assert.equal(jsreportCall.init.headers['X-Go-CSRF'], undefined);
      const currencyCall = fetchCalls.find((c) => c.url.includes('/sws/neo/currency-format'));
      assert.ok(currencyCall, 'expected a currency-format call (cache reset by the factory)');
      assert.equal(currencyCall.url, `${CONFIGURED}/sws/neo/currency-format`);
    });

    it('still honours a real JSREPORT_URL environment variable when no option is given', async () => {
      process.env.JSREPORT_URL = 'http://env-jsreport:5488';
      const handler = loadMiddlewareWith();
      const res = makeRes();
      await handler(
        makeReq('POST', `/api/reports/${NEO_REPORT_ID}/render`, JSON.stringify({ format: 'pdf' }),
          validSessionHeaders('POST')),
        res,
        () => { throw new Error('render route did not match'); },
      );
      const jsreportCall = fetchCalls.find((c) => c.url.endsWith('/api/report'));
      assert.equal(jsreportCall.url, 'http://env-jsreport:5488/api/report');
    });

    it('falls back to the default context when neither the option nor process.env is set', async () => {
      const handler = loadMiddlewareWith();
      const res = makeRes();
      await handler(
        makeReq('POST', `/api/reports/${NEO_REPORT_ID}/render`, JSON.stringify({ format: 'html' }),
          validSessionHeaders('POST')),
        res,
        () => { throw new Error('render route did not match'); },
      );
      const sessionCall = fetchCalls.find((c) => c.url.includes('/sws/go/session'));
      assert.equal(sessionCall.url, 'http://localhost:8080/etendo/sws/go/session');
    });

    it('the etendoUrl option wins over a conflicting ETENDO_URL environment variable', async () => {
      process.env.ETENDO_URL = 'http://env-host:8080/etendo-env';
      const handler = loadMiddlewareWith({ etendoUrl: CONFIGURED });
      const res = makeRes();
      await handler(
        makeReq('POST', `/api/reports/${NEO_REPORT_ID}/render`, JSON.stringify({ format: 'html' }),
          validSessionHeaders('POST')),
        res,
        () => { throw new Error('render route did not match'); },
      );
      assert.equal(res.statusCode, 200, `render failed: ${String(res.body).slice(0, 300)}`);
      const sessionCall = fetchCalls.find((c) => c.url.includes('/sws/go/session'));
      assert.equal(sessionCall.url, `${CONFIGURED}/sws/go/session`);
      assert.ok(neoCall().url.startsWith(`${CONFIGURED}/sws/neo/`), `NEO call went to ${neoCall().url}`);
      assert.ok(
        fetchCalls.every((c) => !c.url.startsWith('http://env-host:8080')),
        `a call went to the env host: ${fetchCalls.map((c) => c.url).join(', ')}`,
      );
    });

    it('the jsreportUrl option wins over a conflicting JSREPORT_URL environment variable', async () => {
      process.env.JSREPORT_URL = 'http://env-jsreport:5488';
      const handler = loadMiddlewareWith({ etendoUrl: CONFIGURED, jsreportUrl: CONFIGURED_JSREPORT });
      const res = makeRes();
      await handler(
        makeReq('POST', `/api/reports/${NEO_REPORT_ID}/render`, JSON.stringify({ format: 'pdf' }),
          validSessionHeaders('POST')),
        res,
        () => { throw new Error('render route did not match'); },
      );
      assert.equal(res.statusCode, 200, `render failed: ${String(res.body).slice(0, 300)}`);
      const jsreportCalls = fetchCalls.filter((c) => c.url.endsWith('/api/report'));
      assert.equal(jsreportCalls.length, 1);
      assert.equal(jsreportCalls[0].url, `${CONFIGURED_JSREPORT}/api/report`);
    });

    // Company logo / document branding: the image is fetched from
    // `${etendoBase}/sws/neo/image/<org_logo_id>` by the shared branding
    // helper, so the observable is that URL. Every branding path opens a pg
    // pool from gradle.properties first — stub both (temp properties file +
    // a fake Pool that answers every query with one logo row).
    describe('company logo / document branding', () => {
      const LOGO_ID = 'LOGO-ID-1';
      const ENV_HOST = 'http://env-host:8080/etendo-env';
      let pgModule;
      let originalPool;
      let savedGradleProps;
      let tmpDir;
      let poolQueries;
      let poolConfigs;

      beforeEach(async () => {
        pgModule = await import('pg');
        originalPool = pgModule.default.Pool;
        poolQueries = [];
        poolConfigs = [];
        pgModule.default.Pool = class FakePool {
          constructor(config) { poolConfigs.push(config); }

          async query(sql) {
            poolQueries.push(sql);
            return { rows: [{ org_logo_id: LOGO_ID }] };
          }

          async end() {}
        };
        tmpDir = mkdtempSync(join(tmpdir(), 'report-api-branding-'));
        const gradlePath = join(tmpDir, 'gradle.properties');
        writeFileSync(gradlePath, 'bbdd.host=fake-db\nbbdd.port=5432\nbbdd.user=u\nbbdd.password=p\nbbdd.sid=fake\n');
        savedGradleProps = process.env.ETENDO_GRADLE_PROPERTIES;
        process.env.ETENDO_GRADLE_PROPERTIES = gradlePath;
        // A conflicting env value proves the branding helper is handed the
        // option, not process.env.
        process.env.ETENDO_URL = ENV_HOST;
      });

      afterEach(() => {
        pgModule.default.Pool = originalPool;
        if (savedGradleProps === undefined) delete process.env.ETENDO_GRADLE_PROPERTIES;
        else process.env.ETENDO_GRADLE_PROPERTIES = savedGradleProps;
        rmSync(tmpDir, { recursive: true, force: true });
      });

      function imageCalls() {
        return fetchCalls.filter((c) => c.url.includes('/sws/neo/image/'));
      }

      async function getData(reportId) {
        const handler = loadMiddlewareWith({ etendoUrl: CONFIGURED });
        const res = makeRes();
        await handler(
          makeReq('POST', `/api/reports/${reportId}/render`, JSON.stringify({
              format: 'html', params: reportId.startsWith('print-') ? { documentId: 'ORDER1' } : {},
            }),
            validSessionHeaders('POST')),
          res,
          () => { throw new Error('render route did not match'); },
        );
        return res;
      }

      for (const [label, reportId] of [
        ['a NEO-sourced listing report', NEO_REPORT_ID],
        ['a SQL listing report', 'report-order-not-shipped'],
        ['a document report', 'print-sales-order'],
      ]) {
        it(`${label} fetches the company logo from the etendoUrl option`, async () => {
          const res = await getData(reportId);
          assert.equal(res.statusCode, 200, `render failed: ${String(res.body).slice(0, 300)}`);
          assert.ok(poolQueries.length > 0, 'expected the logo lookup to query the (fake) pool');
          const calls = imageCalls();
          assert.equal(calls.length, 1, `image calls: ${calls.map((c) => c.url).join(', ')}`);
          assert.equal(calls[0].url, `${CONFIGURED}/sws/neo/image/${LOGO_ID}`);
          assert.equal(calls[0].init.headers.Cookie, VALID_SESSION_COOKIE);
        });
      }

      for (const reportId of ['report-order-not-shipped', 'print-sales-order']) {
        it(`${reportId} reads SQL timestamps as text, not as a Date`, { skip: DATE_TEXT_CORE_SKIP }, async () => {
          await getData(reportId);
          assert.ok(poolConfigs.length > 0, 'expected the render to open a pool');
          for (const { types } of poolConfigs) {
            assert.equal(types?.getTypeParser(1114, 'text')('2026-01-05 00:00:00'), '2026-01-05 00:00:00');
          }
        });
      }

      it('no branding request goes to process.env.ETENDO_URL or the default base', async () => {
        await getData(NEO_REPORT_ID);
        assert.ok(imageCalls().length > 0, 'expected an image call');
        for (const c of imageCalls()) {
          assert.ok(!c.url.startsWith(ENV_HOST), `image call went to env host: ${c.url}`);
          assert.ok(!c.url.startsWith('http://localhost:8080/etendo/'), `image call went to default: ${c.url}`);
        }
      });
    });
  });

  // The company logo is optional decoration. A NEO listing report fetches its data from NEO
  // and opens a DB pool ONLY for the logo, so an unreachable DB (a gradle.properties pointing
  // at a stopped local env) must not turn the render into a 500. The SQL branches need the
  // DB for their data and keep failing loudly. The pool is faked to fail like a refused
  // connection, so this does not depend on which gradle.properties the machine has.
  describe('POST /api/reports/:id/render — company logo lookup fails', () => {
    let pgModule;
    let originalPool;
    let savedGradleProps;
    let tmpDir;
    let originalWarn;
    let warnings;

    beforeEach(async () => {
      pgModule = await import('pg');
      originalPool = pgModule.default.Pool;
      pgModule.default.Pool = class RefusingPool {
        async query() {
          throw Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5460'), { code: 'ECONNREFUSED' });
        }

        async end() {}
      };
      tmpDir = mkdtempSync(join(tmpdir(), 'report-api-logo-down-'));
      const gradlePath = join(tmpDir, 'gradle.properties');
      writeFileSync(gradlePath, 'bbdd.host=127.0.0.1\nbbdd.port=5460\nbbdd.user=u\nbbdd.password=p\nbbdd.sid=down\n');
      savedGradleProps = process.env.ETENDO_GRADLE_PROPERTIES;
      process.env.ETENDO_GRADLE_PROPERTIES = gradlePath;
      originalWarn = console.warn;
      warnings = [];
      console.warn = (...args) => { warnings.push(args.join(' ')); };
    });

    afterEach(() => {
      console.warn = originalWarn;
      pgModule.default.Pool = originalPool;
      if (savedGradleProps === undefined) delete process.env.ETENDO_GRADLE_PROPERTIES;
      else process.env.ETENDO_GRADLE_PROPERTIES = savedGradleProps;
      rmSync(tmpDir, { recursive: true, force: true });
    });

    async function render(reportId) {
      const res = makeRes();
      await loadMiddleware()(
        makeReq('POST', `/api/reports/${reportId}/render`, JSON.stringify({ format: 'html' }),
          validSessionHeaders('POST')),
        res,
        () => { throw new Error('render route did not match'); },
      );
      return res;
    }

    it('a NEO listing report still renders, without a logo, and logs a warning', async () => {
      const res = await render(NEO_REPORT_ID);
      assert.equal(res.statusCode, 200, `render failed: ${String(res.body).slice(0, 300)}`);
      assert.ok(neoCall(), 'expected the NEO data call');
      assert.equal(fetchCalls.filter((c) => c.url.includes('/sws/neo/image/')).length, 0);
      assert.ok(warnings.some((w) => w.includes('ECONNREFUSED')), `warnings: ${warnings.join(' | ')}`);
    });

    // A DB that accepts the connection but never answers. The fake mirrors pg: without
    // connectionTimeoutMillis + query_timeout the query never settles, with them it rejects
    // (immediately here, standing in for the elapsed timeout, so the test does not wait 3 s).
    it('a NEO listing report renders without a logo when the DB never answers', { timeout: 5000 }, async () => {
      const poolOptions = [];
      pgModule.default.Pool = class SilentPool {
        constructor(options) { this.options = options; poolOptions.push(options); }

        query() {
          if (this.options.connectionTimeoutMillis > 0 && this.options.query_timeout > 0) {
            return Promise.reject(new Error('Query read timeout'));
          }
          return new Promise(() => {});
        }

        async end() {}
      };
      const res = await render(NEO_REPORT_ID);
      assert.equal(res.statusCode, 200, `render failed: ${String(res.body).slice(0, 300)}`);
      assert.equal(poolOptions.length, 1);
      assert.ok(poolOptions[0].connectionTimeoutMillis <= 5000, 'connect timeout must be short');
      assert.ok(poolOptions[0].query_timeout <= 5000, 'query timeout must be short');
      assert.equal(fetchCalls.filter((c) => c.url.includes('/sws/neo/image/')).length, 0);
      assert.ok(warnings.some((w) => w.includes('Query read timeout')), `warnings: ${warnings.join(' | ')}`);
    });

    it('a SQL listing report, which needs the DB for its data, fails the render with a fixed code, never the DB error (ETP-6783)', async () => {
      const res = await render('report-order-not-shipped');
      assert.equal(res.statusCode, 500);
      assert.equal(JSON.parse(res.body).code, 'RENDER_FAILED');
      assert.doesNotMatch(String(res.body), /ECONNREFUSED/);
    });
  });

  // ETP-6080: /render runs the same org check as /query, before any report SQL.
  describe('POST /api/reports/:id/render — org check', () => {
    let pgModule;
    let originalPool;
    let savedGradleProps;
    let tmpDir;
    let poolQueries;

    beforeEach(async () => {
      pgModule = await import('pg');
      originalPool = pgModule.default.Pool;
      poolQueries = [];
      // The org check finds nothing: the role reaches no requested org.
      pgModule.default.Pool = class FakePool {
        async query(sql) { poolQueries.push(sql); return { rows: [] }; }

        async end() {}
      };
      tmpDir = mkdtempSync(join(tmpdir(), 'report-api-org-'));
      const gradlePath = join(tmpDir, 'gradle.properties');
      writeFileSync(gradlePath, 'bbdd.host=fake-db\nbbdd.port=5432\nbbdd.user=u\nbbdd.password=p\nbbdd.sid=fake\n');
      savedGradleProps = process.env.ETENDO_GRADLE_PROPERTIES;
      process.env.ETENDO_GRADLE_PROPERTIES = gradlePath;
    });

    afterEach(() => {
      pgModule.default.Pool = originalPool;
      if (savedGradleProps === undefined) delete process.env.ETENDO_GRADLE_PROPERTIES;
      else process.env.ETENDO_GRADLE_PROPERTIES = savedGradleProps;
      rmSync(tmpDir, { recursive: true, force: true });
    });

    async function render(reportId, params) {
      const handler = loadMiddleware();
      const res = makeRes();
      await handler(
        makeReq('POST', `/api/reports/${reportId}/render`, JSON.stringify({ format: 'html', params }),
          validSessionHeaders('POST')),
        res,
        () => { throw new Error('render route did not match'); },
      );
      return res;
    }

    it('answers 403 ORG_ACCESS_DENIED for an org the role cannot read, before any report SQL', async () => {
      globalThis.fetch = originalFetch;
      stubFetch({ roleOrgs: ['O1'] });
      const res = await render('profit-loss', { orgId: 'FOREIGN' });
      assert.equal(res.statusCode, 403, String(res.body).slice(0, 300));
      assert.equal(JSON.parse(res.body).code, 'ORG_ACCESS_DENIED');
      assert.ok(poolQueries.length > 0, 'the org check queried the pool');
      assert.ok(poolQueries.every((q) => q.includes('ad_isorgincluded')), 'report SQL ran after a denied check');
    });

    it('a NEO report that also declares SQL (ETP-6417) keeps the NEO path and runs no org check for the old viewer', async () => {
      const res = await render('inventory-stock-report', { orgId: 'FOREIGN', _viewer: 'classic' });
      assert.equal(res.statusCode, 200, String(res.body).slice(0, 300));
      assert.ok(poolQueries.every((q) => !q.includes('ad_isorgincluded')), poolQueries.join('\n'));
      const neoBody = JSON.parse(neoCall().init.body);
      assert.equal(neoBody.orgId, 'FOREIGN');
      if (!RENDER_DEFAULT_CORE_SKIP) assert.ok(!('_viewer' in neoBody), 'the NEO handler must not get the mark');
      // A blank expandedNodeIds is what the old viewer sends for a parameter it has no value for: still NEO, because it names itself (ETP-6942).
      const blank = await render('inventory-stock-report', { orgId: 'FOREIGN', expandedNodeIds: '', _viewer: 'classic' });
      assert.equal(blank.statusCode, 200, String(blank.body).slice(0, 300));
      assert.ok(poolQueries.every((q) => !q.includes('ad_isorgincluded')), poolQueries.join('\n'));
    });

    it('the interactive view\'s export of that report (expandedNodeIds) does run the org check, before its SQL (ETP-6417)', { skip: GROUPS_CORE_SKIP }, async () => {
      globalThis.fetch = originalFetch;
      stubFetch({ roleOrgs: ['O1'] });
      const res = await render('inventory-stock-report', { orgId: 'FOREIGN', dateTo: '2026-11-30', expandedNodeIds: 'none' });
      assert.equal(res.statusCode, 403, String(res.body).slice(0, 300));
      assert.equal(JSON.parse(res.body).code, 'ORG_ACCESS_DENIED');
      assert.ok(poolQueries.every((q) => q.includes('ad_isorgincluded')), 'report SQL ran after a denied check');
    });

    it('a render of that report that names neither nodes nor viewer runs the org check too, and never calls NEO (ETP-6942)', { skip: RENDER_DEFAULT_CORE_SKIP }, async () => {
      globalThis.fetch = originalFetch;
      stubFetch({ roleOrgs: ['O1'] });
      const res = await render('inventory-stock-report', { orgId: 'FOREIGN' });
      assert.equal(res.statusCode, 403, String(res.body).slice(0, 300));
      assert.equal(JSON.parse(res.body).code, 'ORG_ACCESS_DENIED');
      assert.ok(poolQueries.length > 0 && poolQueries.every((q) => q.includes('ad_isorgincluded')), 'report SQL ran after a denied check');
      assert.equal(neoCall(), undefined);
    });

    it('runs no org check for a NEO report (nothing reads __ORGID__ there)', async () => {
      const res = await render(NEO_REPORT_ID, { orgId: 'FOREIGN' });
      assert.equal(res.statusCode, 200, String(res.body).slice(0, 300));
      // The only pool use left is the company-logo lookup.
      assert.ok(poolQueries.every((q) => !q.includes('ad_isorgincluded')), poolQueries.join('\n'));
    });
  });

  describe('report-api.js source — wiring', () => {
    it('resolves the /query route and the org check from the shared core modules (ETP-6080)', () => {
      // ETP-6417: isGroupsTreeRender / reportAccessId default off / to the requested id until the published core carries them.
      assert.match(PLUGIN_SRC, /const \{ handleReportQuery, runReportSql(?:, isChartTreeRender = \(\) => false)?(?:, isGroupsTreeRender = \(\) => false)?(?:, reportAccessId = \(_dir, id\) => id)?(?:, invalidDateParam = \(\) => null)?(?:, resolveRenderParams = \(_dir, _id, params\) => params)? \} = await loadReportCli\('report-query'\)/);
      assert.match(PLUGIN_SRC, /assertReportOrgAccess, assertReportAccess \} = await loadReportCli\('report-auth'\)/);
      const render = PLUGIN_SRC.indexOf("path.match(/^\\/api\\/reports\\/([\\w-]+)\\/render$/)");
      assert.ok(render > 0, 'render route not found');
      const check = PLUGIN_SRC.indexOf('await checkRenderOrgAccess(reportId, session, params)', render);
      const fetch = PLUGIN_SRC.indexOf('await fetchReportData(reportId', render);
      assert.ok(check > 0 && check < fetch, 'the org check must run before fetchReportData on /render');
      const access = PLUGIN_SRC.indexOf('await assertReportAccess(session, reportAccessId(ARTIFACTS_DIR, reportId), { etendoBase: etendoUrl })', render);
      assert.ok(access > 0 && access < check, 'the report access check must run before the org check on /render');
    });

    it('wires the groups render like the report-server: SQL instead of NEO, no cap, its own templates (ETP-6417)', () => {
      assert.match(PLUGIN_SRC, /if \(contract\.neo\?\.endpoint && !isGroupsTreeRender\(contract, params\)\) \{/);
      assert.match(PLUGIN_SRC, /if \(limit && !isGroupsTreeRender\(contract, params\)\) sql = /);
      assert.match(PLUGIN_SRC, /if \(contract\.neo\?\.endpoint && !isGroupsTreeRender\(contract, params\)\) return;/);
      assert.match(PLUGIN_SRC, /isGroupsTreeRender\(contract, params\) && Array\.isArray\(rows\)/);
      assert.match(PLUGIN_SRC, /buildRenderGroupsTree\(rows, params, contract, locale\)/);
      assert.match(PLUGIN_SRC, /isGroupsTreeRender\(contract, params\)\s*\? groupsTemplateFile\(format\)/);
      // The descriptor forwards `tree: 'groups'` only when the loaded core can build it.
      assert.match(PLUGIN_SRC, /contract\.tree !== 'groups' \|\| GROUPS_TREE_SUPPORTED/);
    });

    it('runs the render SQL through core runReportSql, not a copy of it (ETP-6080 W4)', () => {
      assert.match(PLUGIN_SRC, /\{ rows, openingRows, operandRows, periodRows, periodSpec \} = await runReportSql\(pool, contract, \{[^}]*mainSql: sql/);
      assert.doesNotMatch(PLUGIN_SRC, /applyPlaceholders\(contract\.sql\.(openingQuery|operandsQuery)/);
    });

    it('imports loadReportCli from the gated local-core loader', () => {
      assert.match(PLUGIN_SRC, /import \{ loadReportCli \} from '\.\/report-cli\.js';/);
    });

    it('resolves report-auth.js via loadReportCli, not a static import', () => {
      assert.match(PLUGIN_SRC, /await loadReportCli\('report-auth'\)/);
    });

    it('no longer defines getClientIdFromRequest — the unverified JWT decode is gone', () => {
      assert.doesNotMatch(PLUGIN_SRC, /getClientIdFromRequest/);
    });

    it('no longer reads req.headers.authorization / req.headers[\'authorization\'] for report identity', () => {
      assert.doesNotMatch(PLUGIN_SRC, /req\.headers\.authorization/);
      assert.doesNotMatch(PLUGIN_SRC, /req\.headers\['authorization'\]/);
    });

    it('the selector handler scopes byClient unconditionally — clientId is always resolved by then', () => {
      assert.match(PLUGIN_SRC, /const byClient = \(col\) => `AND \$\{col\} = '\$\{clientId\}'`;/);
      assert.doesNotMatch(PLUGIN_SRC, /byClient = \(col\) => clientId \? /,
        'the old conditional byClient (silently unscoped when clientId was null) must be gone');
    });

    it('never reads process.env.ETENDO_URL outside the plugin factory fallback (ETP-5666)', () => {
      const reads = PLUGIN_SRC.match(/process\.env\.ETENDO_URL/g) || [];
      assert.equal(reads.length, 1, 'only the factory fallback may read process.env.ETENDO_URL');
      assert.doesNotMatch(PLUGIN_SRC, /const ETENDO_URL = process\.env/);
    });

    it('never reads process.env.JSREPORT_URL outside the plugin factory fallback (ETP-5666)', () => {
      const reads = PLUGIN_SRC.match(/process\.env\.JSREPORT_URL/g) || [];
      assert.equal(reads.length, 1, 'only the factory fallback may read process.env.JSREPORT_URL');
      assert.doesNotMatch(PLUGIN_SRC, /const JSREPORT_URL = process\.env/);
    });

    it('.env.production does not declare JSREPORT_URL — nothing in the build reads it (ETP-5666)', () => {
      assert.doesNotMatch(ENV_PRODUCTION_SRC, /^\s*JSREPORT_URL\s*=/m);
    });

    it('the currency selector no longer branches on a possibly-null clientId (session guarantees it)', () => {
      assert.doesNotMatch(PLUGIN_SRC, /fromWhere: clientId\s*\n\s*\?/,
        'currency fromWhere must no longer conditionally branch on clientId');
      assert.doesNotMatch(PLUGIN_SRC, /orderBy: clientId\s*\n\s*\?/,
        'currency orderBy must no longer conditionally branch on clientId');
    });
  });
});

// ETP-6775 — verify that neither Vite server publishes a renderer proxy. Load the real config
// through Vite's own loader (a raw import() fails, the config uses __dirname)
// and read the resolved proxy entries. vite.config.js calls
// loadEnv(mode, process.cwd(), ''), so each load runs with cwd set to an empty
// temp dir: no developer .env/.env.local can leak in, and the result is the
// same on CI and on any machine.
describe('vite.config.js — /jsreport proxy', () => {
  let savedJsreport;
  let savedCwd;
  let emptyEnvDir;

  beforeEach(() => {
    savedJsreport = process.env.JSREPORT_URL;
    savedCwd = process.cwd();
    emptyEnvDir = mkdtempSync(join(tmpdir(), 'vite-env-'));
  });

  afterEach(() => {
    process.chdir(savedCwd);
    rmSync(emptyEnvDir, { recursive: true, force: true });
    if (savedJsreport === undefined) delete process.env.JSREPORT_URL;
    else process.env.JSREPORT_URL = savedJsreport;
  });

  async function loadViteConfig() {
    const { loadConfigFromFile } = await import('vite');
    process.chdir(emptyEnvDir);
    const loaded = await loadConfigFromFile({ mode: 'development', command: 'serve' }, VITE_CONFIG_PATH);
    return loaded.config;
  }

  for (const configured of [true, false]) {
    it('keeps the renderer private in dev and preview with configured origin ' + configured, async () => {
      if (configured) process.env.JSREPORT_URL = 'http://jsreport:5488';
      else delete process.env.JSREPORT_URL;
      const config = await loadViteConfig();
      for (const server of [config.server, config.preview]) {
        assert.equal(server.proxy?.['/jsreport'], undefined);
        assert.ok(!Object.values(server.proxy ?? {}).some(entry => entry.target === 'http://jsreport:5488'));
      }
    });
  }
});

// Radix keeps open layers in a module-level registry. In dev, if Dialog is pre-bundled by Vite
// while Popover is served raw (or the reverse), they get separate registries and a popover opened
// inside a modal dialog keeps `pointer-events: none` (calendar day clicks fall through). Every
// `@radix-ui/*` dependency of app-shell-core must therefore be both deduped and pre-bundled.
describe('vite.config.js — core Radix deps are deduped and pre-bundled together', () => {
  const VITE_CONFIG_SRC = readFileSync(VITE_CONFIG_PATH, 'utf8');
  let savedCwd;
  let emptyEnvDir;

  beforeEach(() => {
    savedCwd = process.cwd();
    emptyEnvDir = mkdtempSync(join(tmpdir(), 'vite-env-'));
  });

  afterEach(() => {
    process.chdir(savedCwd);
    rmSync(emptyEnvDir, { recursive: true, force: true });
  });

  function coreRadixDeps() {
    // The package does not export ./package.json, so walk up node_modules like Node would.
    let pkgPath;
    for (let dir = dirname(VITE_CONFIG_PATH); !pkgPath; dir = dirname(dir)) {
      const candidate = join(dir, 'node_modules/@etendo-ai/app-shell-core/package.json');
      if (existsSync(candidate)) pkgPath = candidate;
      else if (dirname(dir) === dir) {
        assert.fail('cannot find node_modules/@etendo-ai/app-shell-core/package.json; run npm install');
      }
    }
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    // Core declares Radix as peerDependencies (the host app supplies the single copy).
    const deps = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {})];
    const radix = deps.filter((d) => d.startsWith('@radix-ui/'));
    assert.ok(radix.length > 0, 'app-shell-core declares no @radix-ui dependencies or peerDependencies');
    return radix;
  }

  async function loadViteConfig() {
    const { loadConfigFromFile } = await import('vite');
    process.chdir(emptyEnvDir);
    const loaded = await loadConfigFromFile({ mode: 'development', command: 'serve' }, VITE_CONFIG_PATH);
    return loaded.config;
  }

  it('pre-bundles every @radix-ui dependency of app-shell-core (optimizeDeps.include)', async () => {
    const config = await loadViteConfig();
    const missing = coreRadixDeps().filter((d) => !config.optimizeDeps.include.includes(d));
    assert.deepEqual(missing, [], `missing from optimizeDeps.include: ${missing.join(', ')}`);
  });

  it('dedupes every @radix-ui dependency of app-shell-core (resolve.dedupe)', async () => {
    const config = await loadViteConfig();
    const missing = coreRadixDeps().filter((d) => !config.resolve.dedupe.includes(d));
    assert.deepEqual(missing, [], `missing from resolve.dedupe: ${missing.join(', ')}`);
  });

  it('feeds both lists from the single CORE_RADIX_DEPS constant', () => {
    assert.match(VITE_CONFIG_SRC, /const CORE_RADIX_DEPS = \[/);
    assert.match(VITE_CONFIG_SRC, /dedupe:\s*\[[^\]]*\.\.\.CORE_RADIX_DEPS/s);
    assert.match(VITE_CONFIG_SRC, /include:\s*\[[^\]]*\.\.\.CORE_RADIX_DEPS/s);
    const outside = VITE_CONFIG_SRC.replace(/const CORE_RADIX_DEPS = \[[^\]]*\];/, '')
      .replace(/\/\/.*$/gm, '').match(/['"]@radix-ui\/[^'"]+['"]/g);
    assert.equal(outside, null, 'radix package names must be listed only in CORE_RADIX_DEPS');
  });
});

// Source-level guard (the selector's pg Pool is created inline via dynamic import,
// so the SQL cannot be exercised without refactoring the plugin).
describe('report-api.js — warehouse selector org scoping (mirrors ReportSelectorsServlet.buildWarehouseQuery)', () => {
  const start = PLUGIN_SRC.indexOf("if (type === 'warehouse') {");
  const end = PLUGIN_SRC.indexOf("if (type === 'product') {", start);
  const warehouseBlock = PLUGIN_SRC.slice(start, end);
  const warehouseEntry = PLUGIN_SRC.match(/'warehouse':\s*\{[\s\S]*?\n\s{16}\},/)?.[0] ?? '';

  it('locates the warehouse filter block and the warehouse query entry', () => {
    assert.ok(start > -1 && end > start, 'warehouse filter block not found');
    assert.match(warehouseEntry, /m_warehouse/);
  });

  it('never references ad_org_warehouse for the warehouse selector', () => {
    assert.doesNotMatch(warehouseBlock, /ad_org_warehouse/);
    assert.doesNotMatch(warehouseEntry, /ad_org_warehouse/);
  });

  it('adds the selectedOrgId predicate only when one is given, and always the session role-org scope (ETP-6417: derived server-side, never lifted)', () => {
    assert.match(warehouseBlock, /if \(selectedOrgId\) \{/);
    assert.doesNotMatch(warehouseBlock, /if \(roleOrgIds\.length > 0\) \{/);
    assert.doesNotMatch(warehouseBlock.replace(/if \(selectedOrgId\) \{[\s\S]*?\n\s{16}\}\n/, ''), /selectedOrgId/);
  });

  it('scopes selectedOrgId by the warehouse own org, including System org 0', () => {
    assert.match(
      warehouseBlock,
      /values\.push\(selectedOrgId\);\s*whereFragments\.push\(`AND m_warehouse\.ad_org_id IN \(\$\$\{values\.length\}, '0'\)`\);/,
    );
  });

  it('restricts roleOrgIds with ad_org_id = ANY(array param), independent of selectedOrgId', () => {
    assert.match(
      warehouseBlock,
      /values\.push\(roleOrgIds\);\s*whereFragments\.push\(`AND m_warehouse\.ad_org_id = ANY\(\$\$\{values\.length\}\)`\);/,
    );
    // two separate ifs (both can apply at once), not an else-if chain
    assert.doesNotMatch(warehouseBlock, /else/);
  });
});

// ETP-6080 — the year selector carries each fiscal year's bounds and follows the
// org's (inherited) calendar. Mirrors ReportSelectorsServlet.buildYearQuery.
describe('report-api.js — year selector (mirrors ReportSelectorsServlet.buildYearQuery)', () => {
  const yearEntry = PLUGIN_SRC.match(/'year':\s*\{[\s\S]*?\n\s{16}\},/)?.[0] ?? '';
  const start = PLUGIN_SRC.indexOf("if (type === 'year' && selectedOrgId) {");
  const yearBlock = PLUGIN_SRC.slice(start, PLUGIN_SRC.indexOf('// ETP-5573', start));

  it('selects startDate/endDate as yyyy-MM-dd text from the year periods, camelCase keys', () => {
    assert.match(yearEntry, /to_char\(MIN\(p\.startdate\), 'YYYY-MM-DD'\) FROM c_period p WHERE p\.c_year_id = y\.c_year_id\) AS "startDate"/);
    assert.match(yearEntry, /to_char\(MAX\(p\.enddate\), 'YYYY-MM-DD'\) FROM c_period p WHERE p\.c_year_id = y\.c_year_id\) AS "endDate"/);
  });

  it('scopes selectedOrgId to the calendar of its calendar owner, bound as a parameter', () => {
    assert.ok(start > -1, 'year filter block not found');
    assert.match(yearBlock, /ad_org_getcalendarowner\(\$\$\{values\.length\}\)/);
    assert.doesNotMatch(yearBlock, /o\.c_calendar_id = c\.c_calendar_id AND o\.ad_org_id/);
  });
});

describe('report-api.js — document report tenant client scoping (ETP-6089)', () => {
  it('passes header, lines, and taxes queries through applyPlaceholders with session.clientId', () => {
    const docStart = PLUGIN_SRC.indexOf("if (contract.type === 'document' && contract.sql?.header)");
    assert.ok(docStart >= 0, 'document branch must exist in fetchReportData');
    const docEnd = PLUGIN_SRC.indexOf('\n  // SQL query: either inline in contract', docStart);
    const docBranch = PLUGIN_SRC.slice(docStart, docEnd);

    assert.doesNotMatch(docBranch, /function replacePlaceholders|const replace =/,
      'inline parameter replacement functions must be replaced with applyPlaceholders');
    assert.match(docBranch, /const clientId = session\.clientId;/);
    assert.match(docBranch, /const headerSql = applyPlaceholders\(contract\.sql\.header, \{\s*clientId,\s*params,\s*contract,\s*locale\s*\}\);/);
    assert.match(docBranch, /applyPlaceholders\(contract\.sql\.lines, \{\s*clientId,\s*params,\s*contract,\s*locale\s*\}\)/);
    assert.match(docBranch, /applyPlaceholders\(contract\.sql\.taxes, \{\s*clientId,\s*params,\s*contract,\s*locale\s*\}\)/);
  });

  it('scopes all 8 print-* document report contracts with ad_client_id and validates cross-tenant isolation', async () => {
    const printReports = [
      'print-sales-order',
      'print-sales-invoice',
      'print-sales-quotation',
      'print-purchase-order',
      'print-goods-shipment',
      'print-payment-in',
      'print-return-material-receipt',
      'print-return-to-vendor-shipment',
    ];

    const { loadReportCli } = await import('../vite-plugins/report-cli.js');
    const { applyPlaceholders } = await loadReportCli('report-sql');

    for (const reportId of printReports) {
      const contractPath = join(fileURLToPath(new URL('../../../artifacts', import.meta.url)), reportId, 'report-contract.json');
      const contract = JSON.parse(readFileSync(contractPath, 'utf8'));

      assert.match(contract.sql.header, /AND \w+\.ad_client_id = '__CLIENT_ID__'/);
      assert.match(contract.sql.lines, /AND \w+\.ad_client_id = '__CLIENT_ID__'/);
      if (contract.sql.taxes) {
        assert.match(contract.sql.taxes, /AND \w+\.ad_client_id = '__CLIENT_ID__'/);
      }

      const tenantA = 'CLIENTA123';
      const tenantB = 'CLIENTB456';
      const sqlA = applyPlaceholders(contract.sql.header, { clientId: tenantA, params: { documentId: 'DOC1' } });
      const sqlB = applyPlaceholders(contract.sql.header, { clientId: tenantB, params: { documentId: 'DOC1' } });

      assert.ok(sqlA.includes(`'${tenantA}'`));
      assert.ok(sqlB.includes(`'${tenantB}'`));
      assert.notEqual(sqlA, sqlB);
    }
  });
});
