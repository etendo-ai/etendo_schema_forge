/**
 * Server-side lookups before the first model step (preLookup.js), the rule-question detection (codeNudge.js) and the
 * nudge `skip`.
 *
 * @covers tools/ai-bff/src/preLookup.js
 * @covers tools/ai-bff/src/codeNudge.js
 * @covers tools/ai-bff/src/roadmapNudge.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyTurn, conversationExcerpt, parsePlan, planLookups, preLookupEnabled, runPreLookups, toMessages } from '../src/preLookup.js';
import { isCodeQuestion, isRuleQuestion, turnNudge } from '../src/codeNudge.js';
import { roadmapNudge } from '../src/roadmapNudge.js';

test('rule questions: a "can I" about changing or undoing something that exists, or in a final state; not how-to, not plain capabilities', () => {
  for (const q of [
    '¿Puedo modificar una factura de venta que ya está completada?',
    '¿Se puede borrar un cliente que tiene documentos?',
    '¿Puedo anular un pago contabilizado?',
    '¿Es posible reabrir un periodo cerrado?',
    'Can I edit a posted document?',
    'Can we delete a record that is already paid?',
  ]) assert.equal(isRuleQuestion(q), true, q);
  for (const q of [
    '¿Cómo puedo modificar una factura?',
    '¿Puedo exportar los pedidos a Excel?',
    '¿Se puede crear un tercero en otra moneda?',
    '¿Cuántas facturas tengo?',
    'Hola',
  ]) assert.equal(isRuleQuestion(q), false, q);
});

test('code questions are behaviour questions or rule ones', () => {
  assert.equal(isCodeQuestion('Si borro una factura en borrador, ¿su número se vuelve a usar en la siguiente?'), true);
  assert.equal(isCodeQuestion('¿Por qué no me deja completar una factura con fecha de un periodo cerrado?'), true);
  assert.equal(isCodeQuestion('¿Puedo modificar una factura que ya está completada?'), true);
  assert.equal(isCodeQuestion('¿Dónde veo mis facturas?'), false);
});

test('classifyTurn: the roadmap lookup for capability questions only, with its flag; the code is never looked up up front', () => {
  const rule = '¿Puedo modificar una factura de venta que ya está completada?';
  assert.deepEqual(classifyTurn({ text: rule, roadmapTool: true }), { roadmap: true });
  assert.deepEqual(classifyTurn({ text: rule, roadmapTool: false }), { roadmap: false });
  assert.deepEqual(classifyTurn({ text: '¿Puedo importar los pedidos de golpe?', roadmapTool: true }), { roadmap: true });
  assert.deepEqual(classifyTurn({ text: '¿Por qué me sale este error al guardar?', roadmapTool: true }), { roadmap: false });
  assert.deepEqual(classifyTurn({ text: 'Hola, buenas', roadmapTool: true }), { roadmap: false });
});

test('preLookupEnabled: on unless AI_BFF_PRELOOKUP=off', () => {
  assert.equal(preLookupEnabled({}), true);
  assert.equal(preLookupEnabled({ AI_BFF_PRELOOKUP: 'off' }), false);
  assert.equal(preLookupEnabled({ AI_BFF_PRELOOKUP: 'OFF' }), false);
});

test('parsePlan: tolerant of fences and text, cleans the topic', () => {
  assert.deepEqual(parsePlan('```json\n{"roadmap_topic":" x  y "}\n```'), { topic: 'x y' });
  assert.deepEqual(parsePlan('{"roadmap_topic":"t"}'), { topic: '' }, 'too short to be a topic');
  assert.equal(parsePlan('no json'), null);
  assert.equal(parsePlan('{broken'), null);
  assert.equal(parsePlan(undefined), null);
});

test('conversationExcerpt keeps the last text messages, clipped, and nothing else', () => {
  const messages = [
    { role: 'user', parts: [{ type: 'text', text: 'a'.repeat(900) }] },
    { role: 'assistant', parts: [{ type: 'tool-x' }, { type: 'text', text: 'respuesta' }] },
    { role: 'user', parts: [{ type: 'file' }] },
    { role: 'user', parts: [{ type: 'text', text: 'y si ya está contabilizada?' }] },
  ];
  const out = conversationExcerpt(messages, { max: 2, chars: 20 });
  assert.deepEqual(out, [{ role: 'assistant', text: 'respuesta' }, { role: 'user', text: 'y si ya está contabi' }]);
});

test('planLookups: sends the conversation to the model and parses its JSON; a failure is null, never a throw', async () => {
  let seen;
  const plan = await planLookups({
    uiMessages: [{ role: 'user', parts: [{ type: 'text', text: 'hola' }] }],
    text: 'y si ya está contabilizada?',
    generate: async args => { seen = args; return '{"roadmap_topic":"t t"}'; },
  });
  assert.deepEqual(plan, { topic: 't t' });
  assert.match(seen.system, /ONE JSON object/);
  assert.doesNotMatch(seen.system, /code_terms/, 'the plan has nothing to do with the code');
  assert.match(seen.prompt, /User: hola/);
  assert.match(seen.prompt, /Last user message: y si ya está contabilizada\?/);
  assert.equal(await planLookups({ uiMessages: [], text: 'x', generate: async () => { throw new Error('boom'); } }), null);
  assert.equal(await planLookups({ uiMessages: [], text: 'x', generate: async () => 'nothing' }), null);
});

const fakeTools = (overrides = {}) => {
  const calls = [];
  const tools = {
    check_roadmap: { execute: async input => { calls.push(['check_roadmap', input]); return { status: 'not_found', items: [], issues: [] }; } },
    search_code: { execute: async input => { calls.push(['search_code', input]); return { status: 'found', results: [] }; } },
    ...overrides,
  };
  return { tools, calls };
};

test('runPreLookups: the roadmap lookup becomes a tool exchange; search_code and read_code are never run up front', async () => {
  const { tools, calls } = fakeTools();
  const pre = await runPreLookups({ plan: { topic: 'tema generico' }, wants: { roadmap: true }, tools });
  assert.deepEqual(calls, [['check_roadmap', { topic: 'tema generico' }]]);
  assert.deepEqual([...pre.ran], ['check_roadmap']);
  assert.equal(pre.messages.length, 2);
  assert.equal(pre.messages[0].role, 'assistant');
  assert.deepEqual(pre.messages[0].content.map(c => c.toolName), ['check_roadmap']);
  assert.equal(pre.messages[1].role, 'tool');
  assert.equal(pre.messages[1].content[0].toolCallId, pre.messages[0].content[0].toolCallId);
  assert.equal(pre.messages[1].content[0].output.type, 'json');
  assert.deepEqual(pre.calls, [{ name: 'check_roadmap', status: 'not_found' }]);
});

test('runPreLookups: nothing without the want, the plan or a topic; a failing or missing tool is just absent', async () => {
  let { tools, calls } = fakeTools();
  await runPreLookups({ plan: { topic: 'tt' }, wants: { roadmap: false }, tools });
  assert.deepEqual(calls, []);
  const noPlan = await runPreLookups({ plan: null, wants: { roadmap: true }, tools });
  assert.deepEqual(noPlan.messages, []);
  assert.equal(noPlan.ran.size, 0);
  await runPreLookups({ plan: { topic: '' }, wants: { roadmap: true }, tools });
  assert.deepEqual(calls, [], 'no topic: nothing to look up');
  ({ tools } = fakeTools({ check_roadmap: { execute: async () => { throw new Error('down'); } } }));
  const failed = await runPreLookups({ plan: { topic: 'tt' }, wants: { roadmap: true }, tools });
  assert.equal(failed.ran.size, 0);
  assert.deepEqual(failed.messages, []);
  delete tools.check_roadmap;
  assert.equal((await runPreLookups({ plan: { topic: 'tt' }, wants: { roadmap: true }, tools })).ran.size, 0);
});

test('toMessages: nothing for no calls', () => {
  assert.deepEqual(toMessages([]), []);
});

test('nudges with skip: what the server already looked up is never forced again; the rest keeps its fallback', () => {
  const tools = { search_code: {}, read_code: {}, check_roadmap: {} };
  const steps = [{ toolCalls: [{ toolName: 'manual_index' }] }];
  const rule = '¿Puedo modificar una factura de venta que ya está completada?';
  assert.deepEqual(turnNudge({ steps, userText: rule, tools }), { toolChoice: { type: 'tool', toolName: 'search_code' } });
  assert.deepEqual(turnNudge({ steps, userText: rule, tools, skip: new Set(['search_code']) }), { toolChoice: { type: 'tool', toolName: 'check_roadmap' } }, 'a rule question is a capability one: the roadmap fallback stays');
  assert.equal(turnNudge({ steps, userText: rule, tools, skip: new Set(['search_code', 'check_roadmap']) }), undefined);
  assert.deepEqual(roadmapNudge({ steps, userText: rule, tools }), { toolChoice: { type: 'tool', toolName: 'check_roadmap' } });
  assert.equal(roadmapNudge({ steps, userText: rule, tools, skip: new Set(['check_roadmap']) }), undefined);
  const searched = [...steps, { toolCalls: [{ toolName: 'search_code' }], toolResults: [{ toolName: 'search_code', output: { status: 'found' } }] }];
  assert.deepEqual(turnNudge({ steps: searched, userText: rule, tools }), { toolChoice: { type: 'tool', toolName: 'read_code' } });
  assert.equal(turnNudge({ steps: searched, userText: rule, tools, skip: new Set(['read_code']) }), undefined);
});
