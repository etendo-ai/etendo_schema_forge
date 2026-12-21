/**
 * consult_code (consultCode.js): the finding is cleaned, the sub-call is bounded, once per turn, fail-soft.
 *
 * @covers tools/ai-bff/src/consultCode.js
 * @covers tools/ai-bff/src/systemPrompt.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONSULT_CODE_RULES, buildSystemPromptParts } from '../src/systemPrompt.js';
import { MAX_STEPS, cleanFinding, consultCodeTool, parseFinding } from '../src/consultCode.js';

test('cleanFinding: secrets masked, no code spans, no paths, capped', () => {
  const out = cleanFinding('Mira `DocumentNo` en src/org/openbravo/Foo.java y Bar.xml con -----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY----- ```sql\nselect 1\n```');
  assert.ok(!/`|\.java|\.xml|PRIVATE KEY|select 1/.test(out), out);
  assert.match(out, /DocumentNo/);
  assert.ok(cleanFinding('x'.repeat(5000)).length <= 1500);
});

test('parseFinding: confirmed only when the model says so; anything else is not confirmed; no JSON or no finding is null', () => {
  assert.deepEqual(parseFinding('```json\n{"confidence":"confirmed","finding":"Se asigna al completar."}\n```'), { confidence: 'confirmed', finding: 'Se asigna al completar.' });
  assert.equal(parseFinding('{"confidence":"high","finding":"x y z"}').confidence, 'not_confirmed');
  assert.equal(parseFinding('{"confidence":"confirmed","finding":""}'), null);
  assert.equal(parseFinding('plain text'), null);
});

const run = async (overrides = {}) => {
  const seen = [];
  const { consult_code } = consultCodeTool({
    codeTools: { search_code: {}, read_code: {} },
    model: 'M', modelId: 'strong-x',
    generateImpl: async args => {
      seen.push(args);
      return { text: '{"confidence":"confirmed","finding":"Ok."}', steps: [{ usage: { inputTokens: 10, outputTokens: 2 } }] };
    },
    ...overrides,
  });
  return { consult_code, seen };
};

test('the sub-call is bounded (steps, the last one cannot be a tool call), temperature 0, no retries, with the code tools and the question', async () => {
  const { consult_code, seen } = await run();
  const out = await consult_code.execute({ question: '¿Qué pasa si hago esto?', context: 'el manual no lo dice' }, {});
  assert.equal(out.status, 'found');
  assert.equal(out.confidence, 'confirmed');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].model, 'M');
  assert.deepEqual(Object.keys(seen[0].tools), ['search_code', 'read_code']);
  assert.equal(seen[0].maxRetries, 0);
  assert.equal(seen[0].temperature, 0);
  assert.match(seen[0].prompt, /Question: ¿Qué pasa si hago esto\?/);
  assert.match(seen[0].prompt, /el manual no lo dice/);
  assert.equal(typeof seen[0].stopWhen, 'function');
  assert.equal(seen[0].prepareStep({ stepNumber: MAX_STEPS - 1 }).toolChoice, 'none');
  assert.equal(seen[0].prepareStep({ stepNumber: 0 }), undefined);
  assert.match(seen[0].system, /Every fact you state must come from a line you READ/);
});

test('at most once per turn, usage reported once, a throwing sub-call is unavailable (and is remembered)', async () => {
  const usage = [];
  const { consult_code, seen } = await run({ onUsage: u => usage.push(u) });
  const first = await consult_code.execute({ question: 'una pregunta cualquiera' }, {});
  const second = await consult_code.execute({ question: 'otra pregunta distinta' }, {});
  assert.equal(second, first);
  assert.equal(seen.length, 1);
  assert.equal(usage.length, 1);
  assert.equal(usage[0].model, 'strong-x');
  const failing = (await run({ generateImpl: async () => { throw new Error('down'); } })).consult_code;
  const out = await failing.execute({ question: 'una pregunta cualquiera' }, {});
  assert.equal(out.status, 'unavailable');
  assert.match(out.guidance, /cannot confirm/);
});

test('the consult rules: manual first, once, never mentioned, no search_code or read_code, and no product facts', () => {
  assert.match(CONSULT_CODE_RULES, /AT MOST ONCE/);
  assert.match(CONSULT_CODE_RULES, /NEVER tell the user you consulted/);
  assert.ok(!/\b(gap|reuse[sd]?|EUR|USD|IVA|sequence|CurrentNext)\b|21 ?%|invoice number/.test(CONSULT_CODE_RULES));
  const on = buildSystemPromptParts({ mode: 'chat', unifiedSupport: true, nativeSupport: true, codeSearch: true, consultCode: true, codeHint: true });
  assert.ok(on.stable.includes('consult_code') && !on.stable.includes('The system makes the first'));
  assert.match(on.dynamic, /consult_code is the next step/);
  const noHint = buildSystemPromptParts({ mode: 'chat', unifiedSupport: true, nativeSupport: true, codeSearch: true, consultCode: true });
  assert.equal(noHint.dynamic, '');
  const off = buildSystemPromptParts({ mode: 'chat', unifiedSupport: true, nativeSupport: true, codeSearch: true });
  assert.ok(!off.stable.includes('consult_code'));
});
