/**
 * @covers tools/ai-bff/src/roadmapNudge.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { isCapabilityQuestion, roadmapNudge } from '../src/roadmapNudge.js';

test('capability questions (ES + EN) are recognised, how-to and data questions are not', () => {
  for (const q of [
    'Tengo muchas facturas de proveedores en papel, ¿puedo escanearlas todas de golpe?',
    '¿Se puede importar clientes desde un Excel?', '¿Es posible tener cuentas en pesos?', '¿Etendo soporta firma digital?',
    '¿Permite facturar en lote?', 'Hay alguna forma de exportar todo', '¿Cuál es el límite de líneas?', '¿Van a sacar integración con TikTok Shop?',
    'Can I scan all my invoices at once?', 'Is it possible to bulk import?', 'Does it support ARS accounts?',
  ]) assert.equal(isCapabilityQuestion(q), true, q);
  for (const q of [
    '¿Cómo creo una factura de venta?', 'Como puedo crear un pedido', 'How do I create an order?', 'cuantos clientes tengo?',
    'hola', '', undefined, 'Me da error al guardar', '¿Dónde puedo ver mis clientes?', 'Where can I see my orders?',
  ]) assert.equal(isCapabilityQuestion(q), false, String(q));
  assert.equal(isCapabilityQuestion('¿Cómo puedo escanear todas las facturas de golpe?'), true, 'how-to wording with "de golpe" is still a capability question');
});

const tools = { check_roadmap: {}, manual_index: {} };
const step = (...names) => ({ toolCalls: names.map(toolName => ({ toolName })) });

test('roadmapNudge: forced only with a capability question, a read tool already used, no check_roadmap yet, and the tool present', () => {
  const q = '¿Puedo escanear todas de golpe?';
  assert.deepEqual(roadmapNudge({ steps: [step('manual_index')], userText: q, tools }), { toolChoice: { type: 'tool', toolName: 'check_roadmap' } });
  assert.deepEqual(roadmapNudge({ steps: [step('etendo_search')], userText: q, tools }), { toolChoice: { type: 'tool', toolName: 'check_roadmap' } });
  assert.equal(roadmapNudge({ steps: [], userText: q, tools }), undefined);
  assert.equal(roadmapNudge({ steps: [step('etendo_feedback')], userText: q, tools }), undefined);
  assert.equal(roadmapNudge({ steps: [step('manual_index'), step('check_roadmap')], userText: q, tools }), undefined);
  assert.equal(roadmapNudge({ steps: [step('manual_index')], userText: '¿Cómo creo un pedido?', tools }), undefined);
  assert.equal(roadmapNudge({ steps: [step('manual_index')], userText: q, tools: { manual_index: {} } }), undefined);
  assert.equal(roadmapNudge({ steps: undefined, userText: q, tools }), undefined);
});
