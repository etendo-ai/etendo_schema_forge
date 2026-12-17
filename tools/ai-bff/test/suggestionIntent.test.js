/**
 * Flag `support-roadmap-tool`: a suggestion ticket is filed only for what the user asked for.
 *
 * @covers tools/ai-bff/src/suggestionIntent.js
 * @covers tools/ai-bff/src/supportTool.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { userAskedForSuggestion } from '../src/suggestionIntent.js';
import { escalateTools } from '../src/supportTool.js';
import { recordRoadmapCheck, resetRoadmapChecks } from '../src/roadmapChecks.js';

const user = text => ({ role: 'user', parts: [{ type: 'text', text }] });
const assistant = text => ({ role: 'assistant', parts: [{ type: 'text', text }] });
const OFFER = 'Hoy no se puede y no hay nada registrado en el plan. Si quieres, paso la idea al equipo como sugerencia.';

test('capability questions are not requests (Spanish and English)', () => {
  for (const q of [
    '¿Se puede conectar Etendo con TikTok Shop?', '¿Puedo generar remesas de cobros para mandar al banco?', '¿Existe integración con Shopify?',
    '¿Van a sacar una app móvil?', 'Can Etendo connect to TikTok Shop?', 'Does it support bulk import?', 'Hola', '', '¿Cómo creo una factura?',
  ]) assert.equal(userAskedForSuggestion([user(q)]), false, q);
  assert.equal(userAskedForSuggestion(undefined), false);
  assert.equal(userAskedForSuggestion([]), false);
  assert.equal(userAskedForSuggestion([assistant('hola')]), false);
});

test('explicit requests are accepted', () => {
  for (const q of [
    'Pásale al equipo esta sugerencia: que las cuentas admitan ARS', 'pasalo al equipo de producto', 'Pásalo a soporte por favor', 'Quiero dejar una sugerencia',
    'Sugiero que agreguen una integración con TikTok', 'Propongo añadir un campo', 'Me gustaría que se pudiera conectar con TikTok Shop',
    'Podrían agregar la conexión con TikTok Shop', 'Sería genial poder exportar a Excel', 'Abre una sugerencia con esto',
    'Please pass this to the team', 'I suggest adding a TikTok integration', 'It would be great if it connected to TikTok Shop', 'Could you please add TikTok support?',
  ]) assert.equal(userAskedForSuggestion([user(q)]), true, q);
});

test('an acceptance counts only right after an offer to pass the idea on', () => {
  const chat = [user('¿Se puede conectar Etendo con TikTok Shop?'), assistant(OFFER)];
  for (const yes of ['sí', 'Sí, dale', 'Dale!', 'ok', 'Vale, gracias', 'Claro', 'yes', 'Please do', 'go ahead']) {
    assert.equal(userAskedForSuggestion([...chat, user(yes)]), true, yes);
  }
  assert.equal(userAskedForSuggestion([...chat, user('no, gracias')]), false);
  assert.equal(userAskedForSuggestion([...chat, user('sí pero cómo creo una factura')]), false, 'not a bare yes');
  assert.equal(userAskedForSuggestion([user('hola'), assistant('Hoy no es posible.'), user('sí')]), false, 'no offer before');
  assert.equal(userAskedForSuggestion([user('hola'), assistant('¿Quieres que te explique los pasos?'), user('sí')]), false, 'an offer of something else');
  assert.equal(userAskedForSuggestion([user('sí')]), false);
  assert.equal(userAskedForSuggestion([...chat, user('sí'), assistant('Hecho.'), user('ok')]), false, 'an old offer does not count for a later message');
  const english = [user('Can it connect to TikTok Shop?'), assistant('Not today. Would you like me to pass the idea to the team as a suggestion?')];
  assert.equal(userAskedForSuggestion([...english, user('Yes please')]), true);
});

test('the message right before the current one counts too (the user asked, then added a detail)', () => {
  const chat = [user('Pásale al equipo esta sugerencia: integración con TikTok'), assistant('¿Para qué lo necesitas?'), user('para sincronizar pedidos')];
  assert.equal(userAskedForSuggestion(chat), true);
  assert.equal(userAskedForSuggestion([user('¿Se puede conectar con TikTok?'), assistant('No.'), user('ok, ¿y con Shopify?')]), false);
});

test('escalate_to_person: a suggestion the user did not ask for is refused with not_requested and never reaches the core; person and bug are not gated; the messages may come from a function', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push(JSON.parse(init.body)); return { status: 200, json: async () => ({ ticket: 'EGS-1' }) }; };
  const build = uiMessages => escalateTools({ credentialHeaders: {}, sessionKey: '1f8fad5b-d9cb-469f-a165-70867728950e', baseUrl: 'http://x', fetchImpl, userReports: true, uiMessages, log: () => {} }).escalate_to_person;
  resetRoadmapChecks();
  recordRoadmapCheck('1f8fad5b-d9cb-469f-a165-70867728950e', 'conectar tiktok shop', 'not_found');
  const tool = build([user('¿Se puede conectar Etendo con TikTok Shop?')]);
  const out = await tool.execute({ reason: 'Conectar Etendo con TikTok Shop', kind: 'suggestion' });
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'not_requested');
  assert.match(out.hint, /OFFER/);
  assert.match(out.hint, /A question about what the product can do is not a request/);
  assert.equal(calls.length, 0);
  assert.equal((await build(undefined).execute({ reason: 'x', kind: 'suggestion' })).reason, 'not_requested', 'no conversation is no request');
  assert.equal((await tool.execute({ reason: 'se rompe', kind: 'bug' })).ok, true);
  assert.equal((await tool.execute({ reason: 'quiero hablar con alguien', kind: 'person' })).ok, true);
  assert.equal(calls.length, 2);
  const accepted = build(() => [user('Conectar con TikTok'), assistant(OFFER), user('sí')]);
  assert.equal((await accepted.execute({ reason: 'Conectar Etendo con TikTok Shop', kind: 'suggestion' })).ok, true);
  assert.match(tool.description, /Never file one on your own initiative/);
});
