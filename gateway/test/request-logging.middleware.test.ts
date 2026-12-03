// @covers gateway/src/logging/request-logging.middleware.ts
// @covers gateway/src/logging/json-logger.ts
import 'reflect-metadata';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { CachedTokenExchangeService, PUBLIC_API_SCHEMA, type PublicApiSchema } from '@etendo-ai/api-gateway-core';
import { PublicApiController } from '../src/public-api/public-api.controller.ts';
import { configureJsonApiBodyParser } from '../src/public-api/json-api-http.ts';
import { JsonLogger } from '../src/logging/json-logger.ts';
import { requestLoggingMiddleware } from '../src/logging/request-logging.middleware.ts';

const schema: PublicApiSchema = {
  apiVersion: 'v1',
  entities: {
    product: { publicApi: true, specName: 'product', operations: ['GET', 'LIST'], fields: { name: { publicApi: true, direction: 'out', internalPath: 'name' } } },
  },
};
const fakeTokenExchange = { getJwtForApiKey: async () => 'jwt', evictJwt: () => undefined };

const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  if (String(url).startsWith('http://neo.local')) {
    return new Response(JSON.stringify({ response: { data: [{ id: 'p-1', name: 'Widget' }] } }), { status: 200 });
  }
  return realFetch(url, init);
}) as typeof fetch;
process.env.NEO_BASE_URL = 'http://neo.local/etendo';

/** Run fn while capturing stdout/stderr; returns only our JSON lines, parsed. */
async function captured<T>(fn: () => Promise<T>): Promise<{ result: T; raw: string; lines: Array<Record<string, any>> }> {
  const chunks: string[] = [];
  const so = process.stdout.write;
  const se = process.stderr.write;
  // Our JSON lines are kept; anything else (the test runner's own reports) passes through.
  const through = (original: typeof process.stdout.write, stream: NodeJS.WriteStream) => ((chunk: unknown, ...rest: unknown[]) => {
    if (String(chunk).startsWith('{"time"')) { chunks.push(String(chunk)); return true; }
    return (original as any).call(stream, chunk, ...rest);
  }) as typeof process.stdout.write;
  process.stdout.write = through(so, process.stdout);
  process.stderr.write = through(se, process.stderr);
  let result: T;
  try { result = await fn(); } finally { process.stdout.write = so; process.stderr.write = se; }
  const raw = chunks.filter((chunk) => chunk.startsWith('{"time"')).join('');
  return { result, raw, lines: raw.split('\n').filter(Boolean).map((line) => JSON.parse(line)) };
}

function testModule(limit: number) {
  @Module({
    imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit }])],
    controllers: [PublicApiController],
    providers: [
      { provide: PUBLIC_API_SCHEMA, useValue: schema },
      { provide: CachedTokenExchangeService, useValue: fakeTokenExchange },
    ],
  })
  class TestModule {}
  return TestModule;
}

// Same wiring as main.ts: buffered startup logs, JSON logger, request middleware first.
async function startApp(limit: number) {
  const instance = await NestFactory.create(testModule(limit), { bodyParser: false, bufferLogs: true });
  instance.useLogger(new JsonLogger());
  instance.use(requestLoggingMiddleware);
  configureJsonApiBodyParser(instance as any);
  instance.setGlobalPrefix('api/v1');
  instance.getHttpAdapter().get('/healthz', (_req: unknown, res: { json(body: unknown): void }) => res.json({ status: 'ok' }));
  await instance.listen(0);
  return { instance, url: `http://127.0.0.1:${(instance.getHttpServer().address() as AddressInfo).port}` };
}

const startup = await captured(() => startApp(100_000));
const main = startup.result;
const limited = (await captured(() => startApp(1))).result;
after(async () => {
  globalThis.fetch = realFetch;
  await main.instance.close();
  await limited.instance.close();
});

async function call(base: string, path: string, init: RequestInit = {}) {
  const res = await realFetch(`${base}${path}`, init);
  await res.text();
  await new Promise((resolve) => setTimeout(resolve, 20));
  return res;
}
const auth = { Authorization: 'Bearer id:super-secret-key' };

test('startup lines buffered by bufferLogs come out as JSON without ANSI', () => {
  assert.ok(startup.lines.some((line) => /Mapped/.test(line.msg)), 'route mapping lines are JSON');
  assert.ok(startup.lines.some((line) => /successfully started/.test(line.msg)), 'the started line is JSON');
  assert.equal(startup.raw.includes('\u001b['), false);
});

test('a list request logs the route pattern, not the URL or query, and the id matches the header', async () => {
  const { result, lines, raw } = await captured(() => call(main.url, '/api/v1/product?page[size]=5', { headers: auth }));
  assert.equal(result.status, 200);
  const requests = lines.filter((line) => line.msg === 'request');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].route, '/api/v1/:entityName');
  assert.equal(requests[0].method, 'GET');
  assert.equal(requests[0].status, 200);
  assert.equal(requests[0].level, 'info');
  assert.equal(typeof requests[0].duration_ms, 'number');
  assert.equal(requests[0].request_id, result.headers.get('x-request-id'));
  assert.equal(raw.includes('page[size]'), false);
  assert.equal(raw.includes('super-secret-key'), false);
});

test('a record request logs the :id pattern', async () => {
  const { lines } = await captured(() => call(main.url, '/api/v1/product/p-1', { headers: auth }));
  assert.equal(lines.find((line) => line.msg === 'request')?.route, '/api/v1/:entityName/:id');
});

test('the guard 401, the 415 negotiation and an unknown 404 each get a request line', async () => {
  const unauthorized = await captured(() => call(main.url, '/api/v1/product'));
  assert.equal(unauthorized.result.status, 401);
  assert.equal(unauthorized.lines.filter((line) => line.msg === 'request')[0].status, 401);

  const unsupported = await captured(() => call(main.url, '/api/v1/product', {
    method: 'POST', headers: { ...auth, 'Content-Type': 'text/plain' }, body: 'x',
  }));
  assert.equal(unsupported.result.status, 415);
  assert.equal(unsupported.lines.filter((line) => line.msg === 'request')[0].status, 415);

  const missing = await captured(() => call(main.url, '/nowhere?q=1'));
  const line = missing.lines.filter((entry) => entry.msg === 'request')[0];
  assert.equal(line.status, 404);
  assert.equal(line.route, 'unmatched');
  assert.equal(missing.raw.includes('q=1'), false);
});

test('the throttler 429 gets a request line', async () => {
  await call(limited.url, '/api/v1/product', { headers: auth });
  const { result, lines } = await captured(() => call(limited.url, '/api/v1/product', { headers: auth }));
  assert.equal(result.status, 429);
  assert.equal(lines.filter((line) => line.msg === 'request')[0].status, 429);
});

test('/healthz writes no line, and a safe incoming x-request-id is kept', async () => {
  const health = await captured(() => call(main.url, '/healthz'));
  assert.deepEqual(health.lines.filter((line) => line.msg === 'request'), []);
  const kept = await captured(() => call(main.url, '/api/v1/product', { headers: { ...auth, 'X-Request-Id': 'trace-42' } }));
  assert.equal(kept.result.headers.get('x-request-id'), 'trace-42');
  assert.equal(kept.lines.find((line) => line.msg === 'request')?.request_id, 'trace-42');
});
