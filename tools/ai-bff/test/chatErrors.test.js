/**
 * @covers tools/ai-bff/src/chatErrors.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { RetryError } from 'ai';
import { classifyChatError, logChatFailure, CHAT_ERROR_MESSAGES } from '../src/chatErrors.js';
import { captureLog } from './captureLog.js';

const apiError = statusCode => Object.assign(new Error('Provider returned error'), { name: 'AI_APICallError', statusCode });
const named = name => Object.assign(new Error('x'), { name });

test('classifies by status, name and stage', () => {
  const cases = [
    [apiError(401), 'provider', 'provider_auth'],
    [apiError(403), 'stream', 'provider_auth'],
    [apiError(429), 'provider', 'provider_rate_limited'],
    [apiError(500), 'stream', 'provider_unavailable'],
    [apiError(502), 'stream', 'provider_unavailable'],
    [named('TimeoutError'), 'stream', 'timeout'],
    [named('AbortError'), 'provider', 'timeout'],
    [named('AI_JSONParseError'), 'stream', 'malformed_response'],
    [named('TypeValidationError'), 'stream', 'malformed_response'],
    [new Error('boom'), 'mcp-init', 'mcp_unavailable'],
    [new Error('boom'), 'mcp-tools', 'mcp_unavailable'],
    [new Error('boom'), 'request', 'bad_request'],
    [new Error('boom'), 'stream', 'unknown'],
    [undefined, 'stream', 'unknown'],
  ];
  for (const [error, stage, code] of cases) {
    const result = classifyChatError(error, stage);
    assert.equal(result.code, code, `${error?.name} @ ${stage}`);
    assert.equal(result.message, CHAT_ERROR_MESSAGES[code]);
  }
});

test('finds the status and timeout in the cause chain and keeps upstream failures at 502', () => {
  assert.equal(classifyChatError(Object.assign(new Error('wrap'), { cause: apiError(401) }), 'stream').code, 'provider_auth');
  assert.equal(classifyChatError(Object.assign(new Error('wrap'), { cause: named('TimeoutError') }), 'mcp-init').code, 'timeout');
  assert.equal(classifyChatError(apiError(401), 'provider').status, 502);
  assert.equal(classifyChatError(new Error('x'), 'request').status, 400);
});

for (const [status, code] of [[429, 'provider_rate_limited'], [503, 'provider_unavailable']]) {
  test(`a RetryError around a ${status} keeps its classification, status and url`, (t) => {
    const lines = captureLog(t);
    const last = Object.assign(apiError(status), {
      message: 'secret-token',
      url: 'https://opencode.ai/zen/go/v1/chat/completions?key=secret-token',
      responseBody: 'private prompt',
    });
    const error = new RetryError({ message: `Failed after 3 attempts. Last error: ${last.message}`, reason: 'maxRetriesExceeded', errors: [last, last, last] });

    assert.equal(classifyChatError(error, 'stream').code, code);
    logChatFailure({ stage: 'stream', code, error });

    assert.equal(lines[0].error.statusCode, status);
    assert.equal(lines[0].error.url, 'opencode.ai/zen/go/v1/chat/completions');
    assert.doesNotMatch(JSON.stringify(lines), /secret-token|private prompt/);
  });
}

test('logChatFailure writes the cause without message, body, request values or query string', (t) => {
  const lines = captureLog(t);
  const error = Object.assign(apiError(401), {
    message: 'Bearer secret-token rejected',
    url: 'https://opencode.ai/zen/go/v1/chat/completions?key=secret-token',
    responseBody: '{"echo":"Bearer secret-token"}',
    requestBodyValues: { messages: [{ content: 'private prompt' }] },
    responseHeaders: { authorization: 'Bearer secret-token' },
  });
  logChatFailure({ stage: 'stream', code: 'provider_auth', error, session: 'conv-1', requestId: 'req-1' });

  assert.equal(lines.length, 1);
  const { time, error: logged, ...fields } = lines[0];
  assert.deepEqual(fields, {
    level: 'error', service: 'ai-bff', msg: 'model stream error',
    request_id: 'req-1', stage: 'stream', code: 'provider_auth', session: 'conv-1',
  });
  const { stack, ...rest } = logged;
  assert.deepEqual(rest, { name: 'AI_APICallError', statusCode: 401, url: 'opencode.ai/zen/go/v1/chat/completions' });
  assert.match(stack, /^ {4}at /);
  assert.doesNotMatch(JSON.stringify(lines), /secret-token|private prompt/);
});

test('logChatFailure keeps the stack frames of an error but none of its multi-line message', (t) => {
  const lines = captureLog(t);
  const error = new Error('private prompt\n    at private (/private/prompt.js:1:1)\nsecret-token');
  logChatFailure({ stage: 'provider', code: 'unknown', error });

  assert.equal(lines[0].msg, 'chat request failed');
  assert.match(lines[0].error.stack, /^ {4}at .*chatErrors\.test\.js/);
  assert.doesNotMatch(JSON.stringify(lines), /private|secret-token/);
});
