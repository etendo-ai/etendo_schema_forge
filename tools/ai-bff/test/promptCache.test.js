/**
 * Flag `support-prompt-cache`: the request split into a cacheable prefix and a per-turn part, the call options, the cached
 * token counts in the usage event and the turn log.
 *
 * @covers tools/ai-bff/src/promptCache.js
 * @covers tools/ai-bff/src/systemPrompt.js
 * @covers tools/ai-bff/src/usage.js
 * @covers tools/ai-bff/src/turnLog.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cacheCallOptions, cacheTokens, cachedSystem, promptCacheOn, sumCacheTokens, withCacheOptions } from '../src/promptCache.js';
import { buildSystemPrompt, buildSystemPromptParts } from '../src/systemPrompt.js';
import { buildAgentMessageEvent } from '../src/usage.js';
import { createTurnLog } from '../src/turnLog.js';
import { chatProviderOptions, codeStrongModelOn } from '../src/server.js';

test('promptCacheOn: the core value if it ever serves it, else AI_BFF_PROMPT_CACHE; off by default', () => {
  assert.equal(promptCacheOn(null, {}), false);
  assert.equal(promptCacheOn({}, { AI_BFF_PROMPT_CACHE: 'off' }), false);
  assert.equal(promptCacheOn({}, { AI_BFF_PROMPT_CACHE: 'on' }), true);
  assert.equal(promptCacheOn({ promptCache: true }, {}), true);
  assert.equal(promptCacheOn({ promptCache: 'yes' }, {}), false);
});

test('codeStrongModelOn: same rule, AI_BFF_CODE_STRONG_MODEL', () => {
  assert.equal(codeStrongModelOn(null, {}), false);
  assert.equal(codeStrongModelOn({}, { AI_BFF_CODE_STRONG_MODEL: 'on' }), true);
  assert.equal(codeStrongModelOn({ codeStrongModel: true }, {}), true);
});

test('cachedSystem: the stable prefix is the cache breakpoint and the per-turn part follows it, without one', () => {
  const [first, second, ...rest] = cachedSystem({ stable: 'STABLE', dynamic: '\n\nCONTEXT' });
  assert.deepEqual(first, { role: 'system', content: 'STABLE', providerOptions: { openaiCompatible: { cache_control: { type: 'ephemeral' } } } });
  assert.deepEqual(second, { role: 'system', content: '\n\nCONTEXT' });
  assert.equal(rest.length, 0);
  assert.equal(cachedSystem({ stable: 'S', dynamic: '' }).length, 1);
  assert.equal(cachedSystem({ stable: 'S', dynamic: '  ' }).length, 1);
});

test('the call options put the second breakpoint on the last message and keep the reasoning effort', () => {
  assert.deepEqual(cacheCallOptions(), { cache_control_injection_points: [{ location: 'message', index: -1 }] });
  assert.deepEqual(withCacheOptions({}), { providerOptions: { opencodeGo: { cache_control_injection_points: [{ location: 'message', index: -1 }] } } });
  const withEffort = withCacheOptions(chatProviderOptions({ AI_BFF_REASONING_EFFORT: 'low' }));
  assert.equal(withEffort.providerOptions.openaiCompatible.reasoningEffort, 'low');
  assert.ok(withEffort.providerOptions.opencodeGo.cache_control_injection_points);
});

test('buildSystemPromptParts: stable + dynamic is exactly buildSystemPrompt; the per-turn context is only in the dynamic part', () => {
  const options = { mode: 'chat', unifiedSupport: true, nativeSupport: true, roadmapTool: true, codeSearch: true, locale: 'es_ES', appContext: { page: 'Facturas de venta' }, diagnostics: { roadmap: [], issues: [], knownErrors: [{ message: 'ERROR-XYZ-1' }] } };
  const { stable, dynamic } = buildSystemPromptParts(options);
  assert.equal(stable + dynamic, buildSystemPrompt(options));
  const other = buildSystemPromptParts({ ...options, appContext: { page: 'Pedidos' }, diagnostics: null });
  assert.equal(other.stable, stable, 'the prefix does not change with the turn: the cache hits across turns and users');
  assert.notEqual(other.dynamic, dynamic);
  assert.ok(dynamic.length > 0);
  assert.ok(!stable.includes('ERROR-XYZ-1'));
  for (const mode of ['page-help']) assert.equal(buildSystemPromptParts({ mode }).dynamic, '');
  assert.equal(buildSystemPromptParts({ mode: 'chat' }).dynamic, '');
});

test('cacheTokens: the SDK count of reads, the raw LiteLLM count of writes', () => {
  assert.deepEqual(cacheTokens({ inputTokenDetails: { cacheReadTokens: 100 }, raw: { cache_creation_input_tokens: 40 } }), { read: 100, write: 40 });
  assert.deepEqual(cacheTokens({ raw: { prompt_tokens_details: { cached_tokens: 7, cache_write_tokens: 3 } } }), { read: 7, write: 3 });
  assert.deepEqual(cacheTokens({ inputTokenDetails: { cacheReadTokens: undefined } }), { read: undefined, write: undefined });
  assert.deepEqual(cacheTokens(undefined), { read: undefined, write: undefined });
  assert.deepEqual(sumCacheTokens([{ usage: { inputTokenDetails: { cacheReadTokens: 5 }, raw: { cache_creation_input_tokens: 2 } } }, { usage: { raw: { cache_read_input_tokens: 10 } } }, {}]), { read: 15, write: 2 });
});

test('the usage event carries the cached and the written tokens when the provider reports them, and nothing otherwise', () => {
  const steps = [
    { usage: { inputTokens: 1000, raw: { cache_creation_input_tokens: 900, cache_read_input_tokens: 0 }, inputTokenDetails: { cacheReadTokens: 0 } } },
    { usage: { inputTokens: 1100, raw: { cache_creation_input_tokens: 50, cache_read_input_tokens: 900 }, inputTokenDetails: { cacheReadTokens: 900 } } },
  ];
  const event = buildAgentMessageEvent({ outcome: 'ok', durationMs: 5, sessionKey: 's', target: 'agent-chat', model: 'm', usage: { inputTokens: 2100, outputTokens: 10, inputTokenDetails: { cacheReadTokens: 900 } }, steps });
  assert.equal(event.properties.cachedInputTokens, 900);
  assert.equal(event.properties.cacheWriteInputTokens, 950);
  const plain = buildAgentMessageEvent({ outcome: 'ok', durationMs: 5, sessionKey: 's', target: 'agent-chat', model: 'm', usage: { inputTokens: 1, outputTokens: 1 }, steps: [{ usage: { inputTokens: 1 } }] });
  assert.ok(!('cachedInputTokens' in plain.properties));
  assert.ok(!('cacheWriteInputTokens' in plain.properties));
});

test('the turn log line carries tokens, the cache counters (with the flag), the server lookups and the consult_code sub-call: numbers and names only', () => {
  const lines = [];
  const withFlags = createTurnLog({ chatId: 'c', model: 'base', promptCache: true, write: (level, msg, data) => lines.push(data) });
  withFlags.preLookups([{ name: 'check_roadmap', status: 'found' }, { name: 'read_code', status: 'weird' }]);
  withFlags.step({ usage: { inputTokens: 1000, outputTokens: 20, inputTokenDetails: { cacheReadTokens: 0 }, raw: { cache_creation_input_tokens: 900 } } });
  withFlags.step({ usage: { inputTokens: 1200, outputTokens: 30, inputTokenDetails: { cacheReadTokens: 900 } } });
  withFlags.subCall({ name: 'consult_code', model: 'strong', steps: [{ usage: { inputTokens: 5000, outputTokens: 100, inputTokenDetails: { cacheReadTokens: 4000 }, raw: { cost: 0.02 } } }, { usage: { inputTokens: 6000, outputTokens: 50, raw: { cost: 0.03 } } }] });
  withFlags.finish({ finishReason: 'stop' });
  assert.equal(lines[0].input_tokens, 2200 + 11000, 'the sub-call is part of the turn');
  assert.equal(lines[0].output_tokens, 50 + 150);
  assert.equal(lines[0].cached_input_tokens, 900 + 4000);
  assert.equal(lines[0].cache_write_tokens, 900);
  assert.equal(lines[0].prompt_cache, true);
  assert.equal(lines[0].model, 'base');
  assert.deepEqual(lines[0].consult_code, { runs: 1, model: 'strong', steps: 2, input_tokens: 11000, output_tokens: 150, cached_input_tokens: 4000, cost_usd: lines[0].consult_code.cost_usd });
  assert.ok(Math.abs(lines[0].consult_code.cost_usd - 0.05) < 1e-9);
  assert.deepEqual(lines[0].pre_lookups, [{ name: 'check_roadmap', status: 'found' }, { name: 'read_code', status: 'unavailable' }]);

  const plain = [];
  const without = createTurnLog({ chatId: 'c', model: 'm', write: (l, m, data) => plain.push(data) });
  without.step({ usage: { inputTokens: 5, outputTokens: 1 } });
  without.finish({ finishReason: 'stop' });
  assert.ok(!('prompt_cache' in plain[0]) && !('cached_input_tokens' in plain[0]) && !('consult_code' in plain[0]) && !('pre_lookups' in plain[0]));
});

test('the usage event counts the consult_code sub-call: its tokens and cost are in the totals, and its model and steps are named', () => {
  const sub = [{ name: 'consult_code', model: 'strong', steps: [{ usage: { inputTokens: 5000, outputTokens: 100, inputTokenDetails: { cacheReadTokens: 4000 }, raw: { cost: 0.02 } } }, { usage: { inputTokens: 6000, outputTokens: 50, raw: { cost: 0.03 } } }] }];
  const steps = [{ usage: { inputTokens: 1000, outputTokens: 20, raw: { cost: 0.001 } } }];
  const event = buildAgentMessageEvent({ outcome: 'ok', durationMs: 5, sessionKey: 's', target: 'agent-chat', model: 'base', usage: { inputTokens: 1000, outputTokens: 20 }, steps, subCalls: sub });
  assert.equal(event.properties.inputTokens, 12000);
  assert.equal(event.properties.outputTokens, 170);
  assert.equal(event.properties.cachedInputTokens, 4000);
  assert.ok(Math.abs(event.costUsd - 0.051) < 1e-9);
  assert.equal(event.properties.model, 'base');
  assert.equal(event.properties.consultCodeRuns, 1);
  assert.equal(event.properties.consultCodeModel, 'strong');
  assert.equal(event.properties.consultCodeSteps, 2);
  assert.equal(event.properties.consultCodeInputTokens, 11000);
  assert.ok(Math.abs(event.properties.consultCodeCostUsd - 0.05) < 1e-9);
  assert.equal(event.properties.steps, 1, 'the main steps are the main steps');
  const none = buildAgentMessageEvent({ outcome: 'ok', durationMs: 5, sessionKey: 's', target: 'agent-chat', model: 'base', usage: { inputTokens: 1, outputTokens: 1 }, steps: [{ usage: { inputTokens: 1 } }] });
  assert.ok(!Object.keys(none.properties).some(k => k.startsWith('consultCode')));
});
