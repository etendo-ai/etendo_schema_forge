/**
 * @covers tools/ai-bff/src/usageLimits.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RATE_WINDOW_MS,
  TOKEN_WINDOW_MS,
  TOOL_LIMIT_MESSAGE,
  createUsageLimiter,
  limitToolCalls,
  limitsConfigFromEnv,
  promptSizeViolation,
  toolCallsAtLeast,
} from '../src/usageLimits.js';

const who = { accountKey: 'A1', tenantKey: 'T1', profile: 'trial' };

function limiter(overrides = {}, clock = { t: 1_000_000 }) {
  const config = limitsConfigFromEnv({});
  Object.assign(config.trial, overrides);
  return { clock, limiter: createUsageLimiter({ config, now: () => clock.t }) };
}

test('config: defaults, env override, invalid values fall back, trial is never looser than standard', () => {
  const config = limitsConfigFromEnv({});
  assert.ok(config.trial.accountConcurrency < config.standard.accountConcurrency);
  assert.equal(limitsConfigFromEnv({ AI_BFF_MAX_TOOL_CALLS: '7' }).standard.maxToolCalls, 7);
  assert.equal(limitsConfigFromEnv({ AI_BFF_MAX_TOOL_CALLS: 'abc' }).standard.maxToolCalls, config.standard.maxToolCalls);
  assert.equal(limitsConfigFromEnv({ AI_BFF_MAX_TOOL_CALLS: '-3' }).standard.maxToolCalls, config.standard.maxToolCalls);
  assert.equal(limitsConfigFromEnv({ AI_BFF_TRIAL_MAX_TOOL_CALLS: '999' }).trial.maxToolCalls, config.standard.maxToolCalls);
});

test('concurrency: a second parallel chat of a trial account gets ai_busy; release is idempotent and frees the slot', () => {
  const { limiter: l } = limiter();
  const first = l.admit(who);
  assert.equal(first.ok, true);
  const busy = l.admit(who);
  assert.equal(busy.ok, false);
  assert.equal(busy.status, 429);
  assert.equal(busy.code, 'ai_busy');
  assert.ok(Number(busy.headers['Retry-After']) > 0);
  first.release();
  first.release();
  assert.equal(l.admit(who).ok, true);
  assert.equal(l.admit(who).ok, false, 'a double release must not free a second slot');
});

test('page help has its own slot and does not make the open chat busy', () => {
  const { limiter: l } = limiter();
  assert.equal(l.admit(who).ok, true);
  assert.equal(l.admit({ ...who, mode: 'page-help' }).ok, true);
  assert.equal(l.admit({ ...who, mode: 'page-help' }).code, 'ai_busy');
});

test('tenant concurrency counts every account of the tenant', () => {
  const { limiter: l } = limiter({ accountConcurrency: 5, tenantConcurrency: 2 });
  assert.equal(l.admit({ ...who, accountKey: 'A1' }).ok, true);
  assert.equal(l.admit({ ...who, accountKey: 'A2' }).ok, true);
  const refused = l.admit({ ...who, accountKey: 'A3' });
  assert.equal(refused.code, 'ai_busy');
  assert.equal(refused.scope, 'tenant');
});

test('request rate: refused over the window limit without counting the refusal, and the window slides', () => {
  const { limiter: l, clock } = limiter({ accountRequests: 2, accountConcurrency: 10, tenantConcurrency: 10 });
  l.admit(who).release();
  l.admit(who).release();
  const refused = l.admit(who);
  assert.equal(refused.code, 'ai_rate_limited');
  assert.equal(refused.headers['X-RateLimit-Remaining'], '0');
  assert.ok(Number(refused.headers['Retry-After']) >= 1);
  clock.t += RATE_WINDOW_MS + 1;
  assert.equal(l.admit(who).ok, true);
});

test('token quota: charges count per account and tenant, refuse with ai_quota_exhausted, and roll off after 24 h', () => {
  const { limiter: l, clock } = limiter({ accountTokens: 100, accountConcurrency: 10, tenantConcurrency: 10 });
  const ok = l.admit(who);
  assert.equal(ok.headers['X-AI-Token-Quota-Limit'], '100');
  ok.release();
  l.charge({ ...who, tokens: 60 });
  assert.equal(l.admit(who).headers['X-AI-Token-Quota-Remaining'], '40');
  l.charge({ ...who, tokens: 60 });
  const refused = l.admit(who);
  assert.equal(refused.code, 'ai_quota_exhausted');
  assert.ok(Number(refused.headers['Retry-After']) > 0);
  clock.t += TOKEN_WINDOW_MS + 1;
  assert.equal(l.admit(who).ok, true);
});

test('charge ignores amounts that are not positive numbers', () => {
  const { limiter: l } = limiter({ accountTokens: 10 });
  for (const tokens of [0, -5, NaN, undefined, 'x']) l.charge({ ...who, tokens });
  assert.equal(l.admit(who).headers['X-AI-Token-Quota-Remaining'], '10');
});

test('the standard profile gets looser limits than trial; an unknown profile is treated as trial', () => {
  const { limiter: l } = limiter();
  assert.ok(l.limitsFor('standard').maxPromptChars > l.limitsFor('trial').maxPromptChars);
  assert.equal(l.limitsFor('whatever'), l.limitsFor('trial'));
});

test('LRU eviction keeps the key count bounded but never evicts a key with a slot in use', () => {
  const config = { ...limitsConfigFromEnv({}), maxKeys: 4 };
  const l = createUsageLimiter({ config, now: () => 1 });
  const held = l.admit({ accountKey: 'HELD', tenantKey: 'THELD', profile: 'standard' });
  for (let i = 0; i < 10; i += 1) l.admit({ accountKey: `A${i}`, tenantKey: `T${i}`, profile: 'standard' }).release();
  assert.ok(l.size <= 4 + 2);
  held.release();
  assert.equal(l.admit({ accountKey: 'HELD', tenantKey: 'THELD', profile: 'standard' }).ok, true);
});

const msg = (role, text) => ({ role, parts: [{ type: 'text', text }] });

test('promptSizeViolation: last user message, whole conversation, page help cap; non-text parts do not count', () => {
  const limits = { maxPromptChars: 10, maxConversationChars: 25, maxPageHelpChars: 100 };
  assert.equal(promptSizeViolation([msg('user', 'short')], limits), null);
  assert.equal(promptSizeViolation([msg('user', 'x'.repeat(11))], limits).code, 'ai_prompt_too_large');
  assert.equal(promptSizeViolation([msg('user', 'x'.repeat(10)), msg('assistant', 'y'.repeat(10)), msg('user', 'z'.repeat(10))], limits).code, 'ai_prompt_too_large');
  assert.equal(promptSizeViolation([msg('user', 'x'.repeat(100))], limits, 'page-help'), null);
  assert.equal(promptSizeViolation([msg('user', 'x'.repeat(101))], limits, 'page-help').code, 'ai_prompt_too_large');
  assert.equal(promptSizeViolation([{ role: 'user', parts: [{ type: 'file', url: 'x'.repeat(1000) }, { type: 'text', text: 'hi' }] }], limits), null);
  assert.equal(promptSizeViolation(undefined, limits), null);
});

test('limitToolCalls: calls past the cap are not executed and say so; tools without execute are untouched', async () => {
  let ran = 0;
  const client = { description: 'client side' };
  const { tools, reached } = limitToolCalls({ a: { execute: async () => { ran += 1; return 'ok'; } }, client }, 2);
  assert.equal(tools.client, client);
  assert.equal(await tools.a.execute(), 'ok');
  assert.equal(reached(), false);
  assert.equal(await tools.a.execute(), 'ok');
  assert.equal(reached(), true);
  assert.deepEqual(await tools.a.execute(), { error: TOOL_LIMIT_MESSAGE });
  assert.equal(ran, 2);
});

test('toolCallsAtLeast: stops once the steps so far made the cap', () => {
  const stop = toolCallsAtLeast(3);
  assert.equal(stop({ steps: [{ toolCalls: [1, 2] }] }), false);
  assert.equal(stop({ steps: [{ toolCalls: [1, 2] }, { toolCalls: [3] }, {}] }), true);
  assert.equal(stop({}), false);
});
