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

test('classifyTurn: roadmap for capability questions, code for behaviour and rule ones, each only with its flag', () => {
  const rule = '¿Puedo modificar una factura de venta que ya está completada?';
  assert.deepEqual(classifyTurn({ text: rule, roadmapTool: true, codeSearch: true }), { roadmap: true, code: true });
  assert.deepEqual(classifyTurn({ text: rule, roadmapTool: false, codeSearch: true }), { roadmap: false, code: true });
  assert.deepEqual(classifyTurn({ text: rule, roadmapTool: true, codeSearch: false }), { roadmap: true, code: false });
  assert.deepEqual(classifyTurn({ text: '¿Puedo importar los pedidos de golpe?', roadmapTool: true, codeSearch: true }), { roadmap: true, code: false });
  assert.deepEqual(classifyTurn({ text: '¿Por qué me sale este error al guardar?', roadmapTool: true, codeSearch: true }), { roadmap: false, code: true });
  assert.deepEqual(classifyTurn({ text: 'Hola, buenas', roadmapTool: true, codeSearch: true }), { roadmap: false, code: false });
});

test('preLookupEnabled: on unless AI_BFF_PRELOOKUP=off', () => {
  assert.equal(preLookupEnabled({}), true);
  assert.equal(preLookupEnabled({ AI_BFF_PRELOOKUP: 'off' }), false);
  assert.equal(preLookupEnabled({ AI_BFF_PRELOOKUP: 'OFF' }), false);
});

test('parsePlan: tolerant of fences and text, cleans and caps the terms, keeps only a known area', () => {
  const plan = parsePlan('```json\n{"roadmap_topic":" x  y ","code_terms":["C_Invoice"," DocStatus ","a",7,"t3","t4","t5"],"area":"invoice"}\n```');
  assert.deepEqual(plan, { topic: 'x y', terms: ['C_Invoice', 'DocStatus', 't3', 't4'], area: 'invoice' });
  assert.equal(parsePlan('{"roadmap_topic":"t","code_terms":[],"area":"none"}').area, undefined);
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
    generate: async args => { seen = args; return '{"roadmap_topic":"t t","code_terms":["Posted","DocStatus"],"area":"accounting"}'; },
  });
  assert.deepEqual(plan, { topic: 't t', terms: ['Posted', 'DocStatus'], area: 'accounting' });
  assert.match(seen.system, /ONE JSON object/);
  assert.match(seen.prompt, /User: hola/);
  assert.match(seen.prompt, /Last user message: y si ya está contabilizada\?/);
  assert.equal(await planLookups({ uiMessages: [], text: 'x', generate: async () => { throw new Error('boom'); } }), null);
  assert.equal(await planLookups({ uiMessages: [], text: 'x', generate: async () => 'nothing' }), null);
});

const fakeTools = (overrides = {}) => {
  const calls = [];
  const tools = {
    check_roadmap: { execute: async input => { calls.push(['check_roadmap', input]); return { status: 'not_found', items: [], issues: [] }; } },
    search_code: { execute: async input => { calls.push(['search_code', input]); return { status: 'found', results: [{ repo: 'r', path: 'core/A.java', lines: '40-52', fragmento: 'x' }, { repo: 'r', path: 'core/B.java', lines: '1-3', fragmento: 'y' }] }; } },
    read_code: { execute: async input => { calls.push(['read_code', input]); return { status: 'found', path: input.path, from: input.from, to: input.to, content: '41 code' }; } },
    ...overrides,
  };
  return { tools, calls };
};

test('runPreLookups: roadmap, search and a read of the top match around its first line; results become a tool exchange', async () => {
  const { tools, calls } = fakeTools();
  const plan = { topic: 'tema generico', terms: ['Posted', 'DocStatus'], area: 'invoice' };
  const pre = await runPreLookups({ plan, wants: { roadmap: true, code: true }, tools });
  assert.deepEqual(calls.map(c => c[0]).sort(), ['check_roadmap', 'read_code', 'search_code']);
  assert.deepEqual(calls.find(c => c[0] === 'check_roadmap')[1], { topic: 'tema generico' });
  assert.deepEqual(calls.find(c => c[0] === 'search_code')[1], { terms: ['Posted', 'DocStatus'], area: 'invoice' });
  assert.deepEqual(calls.find(c => c[0] === 'read_code')[1], { path: 'core/A.java', from: 28, to: 178 });
  assert.deepEqual([...pre.ran].sort(), ['check_roadmap', 'read_code', 'search_code']);
  assert.equal(pre.messages.length, 2);
  assert.equal(pre.messages[0].role, 'assistant');
  assert.deepEqual(pre.messages[0].content.map(c => c.toolName), ['check_roadmap', 'search_code', 'read_code']);
  assert.equal(pre.messages[1].role, 'tool');
  assert.deepEqual(pre.messages[1].content.map(c => c.toolCallId), pre.messages[0].content.map(c => c.toolCallId));
  assert.equal(pre.messages[1].content[2].output.type, 'json');
  assert.equal(pre.messages[1].content[2].output.value.content, '41 code');
  assert.deepEqual(pre.calls, [{ name: 'check_roadmap', status: 'not_found' }, { name: 'search_code', status: 'found' }, { name: 'read_code', status: 'found' }]);
});

test('runPreLookups: only what the turn wants; nothing read after a search that found nothing; no plan, no lookup', async () => {
  let { tools, calls } = fakeTools();
  await runPreLookups({ plan: { topic: 't t', terms: ['a1', 'b2'] }, wants: { roadmap: false, code: true }, tools });
  assert.deepEqual(calls.map(c => c[0]), ['search_code', 'read_code']);

  ({ tools, calls } = fakeTools({ search_code: { execute: async () => ({ status: 'not_found', results: [] }) } }));
  const none = await runPreLookups({ plan: { topic: 't t', terms: ['a1'] }, wants: { roadmap: false, code: true }, tools });
  assert.deepEqual(calls, []);
  assert.deepEqual([...none.ran], ['search_code'], 'the search ran (its not_found is the model\'s to see)');

  ({ tools, calls } = fakeTools());
  const noPlan = await runPreLookups({ plan: null, wants: { roadmap: true, code: true }, tools });
  assert.deepEqual(calls, []);
  assert.deepEqual(noPlan.messages, []);
  assert.equal(noPlan.ran.size, 0);

  ({ tools, calls } = fakeTools());
  await runPreLookups({ plan: { topic: '', terms: [] }, wants: { roadmap: true, code: true }, tools });
  assert.deepEqual(calls, [], 'no topic and no terms: nothing to look up');
});

test('runPreLookups: a tool that throws or is missing is just absent (its nudge stays as the fallback)', async () => {
  const { tools } = fakeTools({ check_roadmap: { execute: async () => { throw new Error('down'); } } });
  delete tools.read_code;
  const pre = await runPreLookups({ plan: { topic: 'tt', terms: ['aa', 'bb'] }, wants: { roadmap: true, code: true }, tools });
  assert.deepEqual([...pre.ran], ['search_code']);
  assert.deepEqual(pre.messages[0].content.map(c => c.toolName), ['search_code']);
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
