/**
 * @covers tools/ai-bff/src/server.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';

// The BFF reads its MCP url and model key when it is imported, so they are set first:
// the MCP url points at a closed port, which makes a chat turn fail with a 502.
const closed = await new Promise(resolve => {
  const probe = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});
process.env.ETENDO_MCP_URL = `http://127.0.0.1:${closed}/etendo/sws/mcp`;
process.env.OPENCODE_API_KEY = 'test-model-key';
delete process.env.ETENDO_SUPPORT_URL;
const { createServer } = await import('../src/server.js');

const server = createServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

/** Run fn while capturing everything written to stdout/stderr; returns the parsed JSON lines. */
async function captured(fn) {
  const raw = [];
  const so = process.stdout.write;
  const se = process.stderr.write;
  // Our JSON lines are kept; anything else (the test runner's own reports) passes through.
  const through = (original, stream) => (chunk, ...rest) => {
    if (String(chunk).startsWith('{"time"')) { raw.push(String(chunk)); return true; }
    return original.call(stream, chunk, ...rest);
  };
  process.stdout.write = through(so, process.stdout);
  process.stderr.write = through(se, process.stderr);
  let result;
  try { result = await fn(); } finally { process.stdout.write = so; process.stderr.write = se; }
  const text = raw.join('');
  return { result, raw: text, lines: text.split('\n').filter(Boolean).map(l => JSON.parse(l)) };
}

async function call(path, init) {
  const res = await fetch(`${base}${path}`, init);
  await res.text();
  // Let the 'finish' listener of the response run before the capture ends.
  await new Promise(resolve => setTimeout(resolve, 20));
  return res;
}

test('a request without credentials gets one request line whose id is the X-Request-Id header', async () => {
  const { result, lines, raw } = await captured(() => call('/api/ai/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  }));
  assert.equal(result.status, 401);
  assert.equal(lines.length, 1);
  const [line] = lines;
  assert.equal(line.msg, 'request');
  assert.equal(line.level, 'info');
  assert.equal(line.method, 'POST');
  assert.equal(line.route, '/api/ai/chat');
  assert.equal(line.status, 401);
  assert.equal(typeof line.duration_ms, 'number');
  assert.equal(line.request_id, result.headers.get('x-request-id'));
  assert.equal(raw.includes('\u001b['), false);
});

test('an unknown path is logged as unmatched, without its query string', async () => {
  const { lines, raw } = await captured(() => call('/nope?token=secret-query'));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].route, 'unmatched');
  assert.equal(lines[0].status, 404);
  assert.equal(raw.includes('secret-query'), false);
});

test('a chat POST with a query string is answered 404 and labelled unmatched', async () => {
  const { result, lines } = await captured(() => call('/api/ai/chat?x=1', { method: 'POST', body: '{}' }));
  assert.equal(result.status, 404);
  assert.equal(lines[0].route, 'unmatched');
});

test('the health check writes no line', async () => {
  const { lines } = await captured(() => call('/health'));
  assert.deepEqual(lines, []);
});

test('a valid incoming x-request-id is kept and an unsafe one is replaced', async () => {
  const kept = await captured(() => call('/nope', { headers: { 'X-Request-Id': 'trace-42' } }));
  assert.equal(kept.result.headers.get('x-request-id'), 'trace-42');
  assert.equal(kept.lines[0].request_id, 'trace-42');
  const replaced = await captured(() => call('/nope', { headers: { 'X-Request-Id': 'bad id with spaces' } }));
  assert.match(replaced.lines[0].request_id, /^[0-9a-f-]{36}$/);
});

test('a failing chat turn writes one single-line error with the same request id and no credentials', async () => {
  const { result, lines, raw } = await captured(() => call('/api/ai/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer super-secret-token',
      Cookie: '__Host-go_session=super-secret-cookie',
    },
    body: JSON.stringify({ messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hello' }] }] }),
  }));
  assert.equal(result.status, 502);
  const id = result.headers.get('x-request-id');
  const error = lines.find(l => l.level === 'error' && l.msg === 'chat request failed');
  assert.ok(error, 'an error line is written');
  assert.equal(error.request_id, id);
  assert.equal(typeof error.error.stack, 'string');
  const request = lines.find(l => l.msg === 'request');
  assert.equal(request.status, 502);
  assert.equal(request.level, 'error');
  assert.equal(request.request_id, id);
  for (const secret of ['super-secret-token', 'super-secret-cookie', 'hello']) {
    assert.equal(raw.includes(secret), false, `${secret} must not be logged`);
  }
});
