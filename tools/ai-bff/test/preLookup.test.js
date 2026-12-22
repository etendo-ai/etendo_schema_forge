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
  assert.deepEqual(classifyTurn({ text: rule, roadmapTool: true }), { roadmap: true, features: false });
  assert.deepEqual(classifyTurn({ text: rule, roadmapTool: false }), { roadmap: false, features: false });
  assert.deepEqual(classifyTurn({ text: '¿Puedo importar los pedidos de golpe?', roadmapTool: true }), { roadmap: true, features: false });
  assert.deepEqual(classifyTurn({ text: '¿Por qué me sale este error al guardar?', roadmapTool: true }), { roadmap: false, features: false });
  assert.deepEqual(classifyTurn({ text: 'Hola, buenas', roadmapTool: true }), { roadmap: false, features: false });
  // The account's features: every turn, with `support-user-features`, whatever the question or the roadmap flag.
  assert.deepEqual(classifyTurn({ text: '¿Cómo genero una remesa?', roadmapTool: false, userFeatures: true }), { roadmap: false, features: true });
  assert.deepEqual(classifyTurn({ text: rule, roadmapTool: true, userFeatures: true }), { roadmap: true, features: true });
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

const CORE_FEATURES = { status: 'found', features: [{ title: 'Remesas de cobros y pagos', enabled: false }, { title: 'Facturas recurrentes', enabled: true }], guidance: 'x' };
const featuresTool = (result = CORE_FEATURES, log = []) => ({ my_features: { execute: async input => { log.push(input); return result; } } });

test('runPreLookups, features: only with the want; the model gets a compact note of what the account has and has not; the log carries the status', async () => {
  const log = [];
  const none = await runPreLookups({ plan: null, wants: { roadmap: false, features: false }, tools: featuresTool(CORE_FEATURES, log) });
  assert.deepEqual(log, [], 'no want, no call (a flag-less account has no my_features tool at all)');
  assert.deepEqual(none.messages, []);
  const pre = await runPreLookups({ plan: null, wants: { roadmap: false, features: true }, tools: featuresTool(CORE_FEATURES, log) });
  assert.deepEqual(log, [{}]);
  assert.deepEqual(pre.calls, [{ name: 'my_features', status: 'found' }]);
  assert.deepEqual(pre.messages[0].content.map(c => c.toolName), ['my_features']);
  const note = pre.messages[1].content[0].output.value;
  assert.deepEqual(note.not_available_in_this_account, ['Remesas de cobros y pagos']);
  assert.deepEqual(note.available_in_this_account, ['Facturas recurrentes']);
  assert.match(note.guidance, /NOT enabled/);
  assert.match(note.guidance, /Never mention flags/);
  assert.deepEqual(Object.keys(note).sort(), ['available_in_this_account', 'guidance', 'not_available_in_this_account', 'status'], 'no keys, no raw core fields');
});

test('runPreLookups, features: roadmap and features run in parallel (Promise.all), and both reach the model in one exchange', async () => {
  const order = [];
  const gate = Promise.withResolvers();
  const tools = {
    check_roadmap: { execute: async () => { order.push('roadmap:start'); await gate.promise; order.push('roadmap:end'); return { status: 'not_found', items: [], issues: [] }; } },
    my_features: { execute: async () => { order.push('features:start'); gate.resolve(); order.push('features:end'); return CORE_FEATURES; } },
  };
  const pre = await runPreLookups({ plan: { topic: 'remesas de cobros' }, wants: { roadmap: true, features: true }, tools });
  assert.deepEqual(order.slice(0, 2), ['roadmap:start', 'features:start'], 'features starts while the roadmap call is still waiting');
  assert.deepEqual(pre.messages[0].content.map(c => c.toolName), ['check_roadmap', 'my_features']);
  assert.deepEqual(pre.calls, [{ name: 'check_roadmap', status: 'not_found' }, { name: 'my_features', status: 'found' }]);
});

test('runPreLookups, features: an error, an unreadable list or a missing tool skips the note without failing the roadmap lookup', async () => {
  const roadmap = { check_roadmap: { execute: async () => ({ status: 'found', items: [{}], issues: [] }) } };
  const thrown = await runPreLookups({ plan: { topic: 'tema' }, wants: { roadmap: true, features: true }, tools: { ...roadmap, my_features: { execute: async () => { throw new Error('core down'); } } } });
  assert.deepEqual(thrown.messages[0].content.map(c => c.toolName), ['check_roadmap']);
  assert.deepEqual(thrown.calls, [{ name: 'check_roadmap', status: 'found' }]);
  const unreadable = await runPreLookups({ plan: null, wants: { features: true }, tools: featuresTool({ status: 'unavailable', features: [], guidance: 'g' }) });
  assert.deepEqual(unreadable.messages, [], 'nothing is claimed about the account');
  assert.deepEqual(unreadable.calls, [{ name: 'my_features', status: 'unavailable' }], 'but the attempt is logged');
  const missing = await runPreLookups({ plan: null, wants: { features: true }, tools: {} });
  assert.deepEqual(missing.messages, []);
  assert.deepEqual(missing.calls, []);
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
