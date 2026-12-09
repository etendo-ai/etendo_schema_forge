/**
 * @covers tools/ai-bff/src/log.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { log, requestId, serializeError } from '../src/log.js';

function capture(fn) {
  const out = [];
  const so = process.stdout.write;
  const se = process.stderr.write;
  process.stdout.write = chunk => { out.push({ stream: 'stdout', text: String(chunk) }); return true; };
  process.stderr.write = chunk => { out.push({ stream: 'stderr', text: String(chunk) }); return true; };
  try { fn(); } finally { process.stdout.write = so; process.stderr.write = se; }
  return out;
}

test('serializeError keeps name, message, stack, statusCode and url but never responseBody', () => {
  const error = Object.assign(new Error('Provider returned error'), {
    statusCode: 429, url: 'https://model.example/v1', responseBody: 'the user said: secret',
  });
  const out = serializeError(error);
  assert.equal(out.name, 'Error');
  assert.equal(out.message, 'Provider returned error');
  assert.match(out.stack, /Provider returned error/);
  assert.equal(out.statusCode, 429);
  assert.equal(out.url, 'https://model.example/v1');
  assert.equal(JSON.stringify(out).includes('secret'), false);
  assert.deepEqual(serializeError('boom'), { message: 'boom' });
});

test('serializeError reads statusCode and url from the lastError of a retry error, never its responseBody', () => {
  const lastError = Object.assign(new Error('Provider returned error'), {
    statusCode: 503, url: 'https://model.example/v1/chat', responseBody: 'the user said: secret',
  });
  const retry = Object.assign(new Error('Failed after 3 attempts.'), {
    name: 'AI_RetryError', lastError, errors: [lastError, lastError, lastError],
  });
  const out = serializeError(retry);
  assert.equal(out.name, 'AI_RetryError');
  assert.equal(out.statusCode, 503);
  assert.equal(out.url, 'https://model.example/v1/chat');
  assert.equal(JSON.stringify(out).includes('secret'), false);
  assert.equal('statusCode' in serializeError(Object.assign(new Error('x'), { lastError: null })), false);
});

test('requestId reuses a safe x-request-id, then x-amzn-trace-id, rejects unsafe ones and falls back to a UUID', () => {
  assert.equal(requestId({ headers: { 'x-request-id': 'abc-123' } }), 'abc-123');
  assert.equal(requestId({ headers: { 'x-amzn-trace-id': 'Root=1-5e-abc' } }), 'Root=1-5e-abc');
  assert.equal(requestId({ headers: { 'x-request-id': 'bad id', 'x-amzn-trace-id': 'Root-1' } }), 'Root-1');
  for (const bad of ['a\nb', 'x'.repeat(129), '', 'has space']) {
    assert.match(requestId({ headers: { 'x-request-id': bad } }), /^[0-9a-f-]{36}$/);
  }
  assert.match(requestId({ headers: {} }), /^[0-9a-f-]{36}$/);
});

test('log writes one parseable JSON line, even when the error carries a multi-line stack', () => {
  const lines = capture(() => log('error', 'boom', { error: serializeError(new Error('a\nb')) }));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].stream, 'stderr');
  assert.equal(lines[0].text.endsWith('\n'), true);
  assert.equal(lines[0].text.slice(0, -1).includes('\n'), false);
  const parsed = JSON.parse(lines[0].text);
  assert.equal(parsed.service, 'ai-bff');
  assert.equal(parsed.level, 'error');
  assert.match(parsed.error.stack, /\n/);
  assert.equal(lines[0].text.includes('\u001b['), false);
});

test('log sends info to stdout and hides debug unless LOG_LEVEL=debug', () => {
  const previous = process.env.LOG_LEVEL;
  try {
    delete process.env.LOG_LEVEL;
    assert.equal(capture(() => log('debug', 'x')).length, 0);
    assert.equal(capture(() => log('info', 'x'))[0].stream, 'stdout');
    process.env.LOG_LEVEL = 'debug';
    assert.equal(capture(() => log('debug', 'x')).length, 1);
  } finally {
    if (previous === undefined) delete process.env.LOG_LEVEL; else process.env.LOG_LEVEL = previous;
  }
});
