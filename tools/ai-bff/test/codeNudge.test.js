/**
 * @covers tools/ai-bff/src/codeNudge.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { codeNudge, isBehaviourQuestion, readNudge, turnNudge } from '../src/codeNudge.js';

test('behaviour questions (ES + EN) are recognised; how-to, data and greeting questions are not', () => {
  for (const q of [
    'Si borro una factura de venta en borrador, ¿su número se vuelve a usar en la siguiente factura?',
    '¿Qué pasa si borro un pedido confirmado?', '¿Por qué me sale el error "Duplicate statement line" al importar el extracto?',
    '¿Cómo se calcula el coste medio?', '¿Se reutiliza el número de una factura anulada?', 'Me sale un error al guardar el pedido',
    '¿Por qué no me deja cerrar el periodo?', '¿Cuándo se genera el asiento contable?', 'What happens if I delete a draft invoice?',
    'Why does it show a duplicate line error?', 'How is the tax calculated?', 'Is the number reused after deleting?',
  ]) assert.equal(isBehaviourQuestion(q), true, q);
  for (const q of [
    '¿Cómo creo una factura de venta?', 'Como puedo crear un pedido', 'How do I create an order?', '¿Dónde está el informe de ventas?',
    '¿Qué es Verifactu?', 'cuantos clientes tengo?', 'hola', 'gracias', '', undefined, '¿Puedo escanearlas todas de golpe?',
  ]) assert.equal(isBehaviourQuestion(q), false, String(q));
});

const tools = { search_code: {}, check_roadmap: {}, manual_index: {} };
const step = (...names) => ({ toolCalls: names.map(toolName => ({ toolName })) });
const Q = '¿Qué pasa si borro una factura en borrador?';
const FORCE_CODE = { toolChoice: { type: 'tool', toolName: 'search_code' } };
const FORCE_ROADMAP = { toolChoice: { type: 'tool', toolName: 'check_roadmap' } };

test('codeNudge: forced only for a behaviour question, after a read tool, with no search_code yet and the tool present', () => {
  assert.deepEqual(codeNudge({ steps: [step('manual_index')], userText: Q, tools }), FORCE_CODE);
  assert.deepEqual(codeNudge({ steps: [step('manual_index'), step('manual_page')], userText: Q, tools }), FORCE_CODE);
  assert.deepEqual(codeNudge({ steps: [step('etendo_search')], userText: Q, tools }), FORCE_CODE);
  assert.equal(codeNudge({ steps: [], userText: Q, tools }), undefined);
  assert.equal(codeNudge({ steps: [step('etendo_feedback')], userText: Q, tools }), undefined);
  assert.equal(codeNudge({ steps: [step('manual_index'), step('search_code')], userText: Q, tools }), undefined);
  assert.equal(codeNudge({ steps: [step('manual_index')], userText: '¿Cómo creo una factura?', tools }), undefined);
  assert.equal(codeNudge({ steps: [step('manual_index')], userText: Q, tools: { manual_index: {} } }), undefined);
  assert.equal(codeNudge({ steps: undefined, userText: Q, tools }), undefined);
});

test('turnNudge: code for behaviour, roadmap for capability, and never a forced step right after a forced one', () => {
  const cap = '¿Puedo escanearlas todas de golpe?';
  assert.deepEqual(turnNudge({ steps: [step('manual_index')], userText: Q, tools }), FORCE_CODE);
  assert.deepEqual(turnNudge({ steps: [step('manual_index')], userText: cap, tools }), FORCE_ROADMAP);
  const both = '¿Se puede reutilizar el número? ¿Qué pasa si borro la factura?';
  assert.deepEqual(turnNudge({ steps: [step('manual_index')], userText: both, tools }), FORCE_CODE, 'behaviour wins');
  assert.equal(turnNudge({ steps: [step('manual_index'), step('search_code')], userText: both, tools }), undefined, 'free step after the code step');
  assert.deepEqual(turnNudge({ steps: [step('manual_index'), step('search_code'), step('manual_page')], userText: both, tools }), FORCE_ROADMAP);
  assert.equal(turnNudge({ steps: [step('manual_index'), step('check_roadmap')], userText: both, tools }), undefined, 'free step after the roadmap step; code is not forced right after');
  // Without search_code the behaviour is the roadmap nudge's, unchanged.
  const roadmapOnly = { check_roadmap: {}, manual_index: {} };
  assert.deepEqual(turnNudge({ steps: [step('manual_index')], userText: cap, tools: roadmapOnly }), FORCE_ROADMAP);
  assert.equal(turnNudge({ steps: [step('manual_index')], userText: Q, tools: roadmapOnly }), undefined);
});

test('readNudge (flag support-code-index): after a search that found something, read_code is forced once for a behaviour question; never in GitHub mode', () => {
  const indexTools = { ...tools, read_code: {} };
  const searched = (status = 'found') => ({ toolCalls: [{ toolName: 'search_code' }], toolResults: [{ toolName: 'search_code', output: { status } }] });
  const FORCE_READ = { toolChoice: { type: 'tool', toolName: 'read_code' } };
  assert.deepEqual(readNudge({ steps: [step('manual_index'), searched()], userText: Q, tools: indexTools }), FORCE_READ);
  assert.deepEqual(turnNudge({ steps: [step('manual_index'), searched()], userText: Q, tools: indexTools }), FORCE_READ, 'right after the (forced) search');
  assert.deepEqual(turnNudge({ steps: [step('manual_index'), searched(), step('manual_page'), searched()], userText: Q, tools: indexTools }), FORCE_READ, 'after a second search too, as long as nothing was read');
  assert.equal(readNudge({ steps: [searched('not_found')], userText: Q, tools: indexTools }), undefined, 'nothing found, nothing to read');
  assert.equal(readNudge({ steps: [searched(), step('read_code'), searched()], userText: Q, tools: indexTools }), undefined, 'once read, every step is free');
  assert.equal(turnNudge({ steps: [searched(), step('read_code')], userText: Q, tools: indexTools }), undefined, 'the step after a forced read is free');
  assert.equal(readNudge({ steps: [searched()], userText: '¿Cómo creo una factura?', tools: indexTools }), undefined, 'how-to: not forced');
  assert.equal(readNudge({ steps: [searched()], userText: Q, tools }), undefined, 'no read_code in the tool set (GitHub mode): unchanged');
  assert.equal(turnNudge({ steps: [step('manual_index'), searched()], userText: Q, tools }), undefined, 'GitHub mode: the step after a search stays free');
  assert.equal(readNudge({ steps: [step('manual_index')], userText: Q, tools: indexTools }), undefined);
});
