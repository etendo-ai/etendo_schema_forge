// @covers gateway/src/logging/json-logger.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JsonLogger, requestIdFrom, serializeError } from '../src/logging/json-logger.ts';

function capture(fn: () => void): Array<{ stream: 'stdout' | 'stderr'; text: string }> {
  const out: Array<{ stream: 'stdout' | 'stderr'; text: string }> = [];
  const so = process.stdout.write;
  const se = process.stderr.write;
  process.stdout.write = ((chunk: unknown) => { out.push({ stream: 'stdout', text: String(chunk) }); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: unknown) => { out.push({ stream: 'stderr', text: String(chunk) }); return true; }) as typeof process.stderr.write;
  try { fn(); } finally { process.stdout.write = so; process.stderr.write = se; }
  return out.filter((entry) => entry.text.startsWith('{"time"'));
}

const logger = new JsonLogger();

test('every method writes one parseable JSON line without ANSI codes', () => {
  for (const method of ['log', 'warn', 'error', 'fatal'] as const) {
    const lines = capture(() => logger[method]('hello', 'Ctx'));
    assert.equal(lines.length, 1, method);
    assert.equal(lines[0].text.endsWith('\n'), true);
    assert.equal(lines[0].text.slice(0, -1).includes('\n'), false);
    assert.equal(lines[0].text.includes('\u001b['), false);
    const parsed = JSON.parse(lines[0].text);
    assert.equal(parsed.service, 'public-api');
    assert.equal(parsed.msg, 'hello');
    assert.equal(parsed.context, 'Ctx');
  }
});

test('error and fatal go to stderr, the rest to stdout', () => {
  assert.equal(capture(() => logger.log('x'))[0].stream, 'stdout');
  assert.equal(capture(() => logger.warn('x'))[0].stream, 'stdout');
  assert.equal(capture(() => logger.error('x'))[0].stream, 'stderr');
  assert.equal(capture(() => logger.fatal('x'))[0].stream, 'stderr');
});

test('error(message, stack, context) keeps the multi-line stack inside one field', () => {
  const stack = 'Error: boom\n    at a (a.ts:1:1)\n    at b (b.ts:2:2)';
  const lines = capture(() => logger.error('boom', stack, 'Ctx'));
  assert.equal(lines.length, 1);
  const parsed = JSON.parse(lines[0].text);
  assert.equal(parsed.stack, stack);
  assert.equal(parsed.context, 'Ctx');
});

test('error(message, x) treats x as the stack only when it looks like one', () => {
  const asStack = JSON.parse(capture(() => logger.error('boom', 'Error: x\n    at a (a.ts:1:1)'))[0].text);
  assert.match(asStack.stack, /at a/);
  assert.equal(asStack.context, undefined);
  const asContext = JSON.parse(capture(() => logger.error('boom', 'PublicApi'))[0].text);
  assert.equal(asContext.context, 'PublicApi');
  assert.equal(asContext.stack, undefined);
});

test('an Error or an object message is serialized into the line', () => {
  const fromError = JSON.parse(capture(() => logger.error(new Error('bad\nthing'), 'Ctx'))[0].text);
  assert.equal(fromError.msg, 'bad\nthing');
  assert.equal(fromError.error.name, 'Error');
  assert.match(fromError.error.stack, /\n/);
  const fromObject = JSON.parse(capture(() => logger.error({ msg: 'unhandled exception', request_id: 'r1', error: serializeError(new Error('x')) }, 'PublicApi'))[0].text);
  assert.equal(fromObject.msg, 'unhandled exception');
  assert.equal(fromObject.request_id, 'r1');
  assert.equal(fromObject.context, 'PublicApi');
});

test('debug and verbose are hidden at the default LOG_LEVEL and shown with LOG_LEVEL=debug', () => {
  const previous = process.env.LOG_LEVEL;
  try {
    delete process.env.LOG_LEVEL;
    assert.equal(capture(() => { logger.debug('x'); logger.verbose('x'); }).length, 0);
    process.env.LOG_LEVEL = 'debug';
    assert.equal(capture(() => { logger.debug('x'); logger.verbose('x'); }).length, 2);
  } finally {
    if (previous === undefined) delete process.env.LOG_LEVEL; else process.env.LOG_LEVEL = previous;
  }
});

test('requestIdFrom reuses a safe id, accepts an ALB trace id and replaces unsafe ones', () => {
  assert.equal(requestIdFrom({ 'x-request-id': 'abc-1' }), 'abc-1');
  assert.equal(requestIdFrom({ 'x-amzn-trace-id': 'Root=1-67891233-abcdef012345678912345678' }), 'Root=1-67891233-abcdef012345678912345678');
  for (const bad of ['a\nb', 'x'.repeat(129), '', 'has space', 42]) {
    assert.match(requestIdFrom({ 'x-request-id': bad }), /^[0-9a-f-]{36}$/);
  }
  assert.match(requestIdFrom(undefined), /^[0-9a-f-]{36}$/);
});
