/**
 * @covers tools/ai-bff/src/supportTool.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSupportContext, caseIdFor, escalateTools, escalationResult, readSupportReply, supportBaseUrl, supportToolSet, supportTools,
} from '../src/supportTool.js';

const BASE = 'http://etendo/etendo/sws/support';

function fakeFetch(responses) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const next = responses.shift();
    return { status: next.status, json: async () => next.payload };
  };
  return { impl, calls };
}

function conversation(id, text, { assigneeKind = 'ai' } = {}) {
  return {
    conversation: { id, assigneeKind },
    messages: [
      { sender: 'user', text: 'pregunta' },
      { sender: 'ai', text },
    ],
  };
}

const CHAT = '0f8fad5b-d9cb-469f-a165-70867728950e';
const CASE = '0F8FAD5BD9CB469FA16570867728950E';

function consult({ fetchImpl, appContext, sessionKey = CHAT }) {
  return supportTools({
    credentialHeaders: { Cookie: '__Host-go_session=abc', 'X-Go-CSRF': 'csrf', Origin: 'https://app' },
    sessionKey, appContext, locale: 'es_ES', baseUrl: BASE, fetchImpl,
  }).consult_support;
}

test('support URL is derived from the MCP URL', () => {
  assert.equal(supportBaseUrl('http://h/etendo/sws/mcp', ''), 'http://h/etendo/sws/support');
  assert.equal(supportBaseUrl('http://h/etendo/sws/mcp/', ''), 'http://h/etendo/sws/support');
  assert.equal(supportBaseUrl('x', 'http://other/sws/support/'), 'http://other/sws/support');
});

test('the case of a chat is the chat itself: same id, without dashes', () => {
  assert.equal(caseIdFor(CHAT), CASE);
  assert.equal(caseIdFor(CHAT.toLowerCase()), CASE);
  assert.equal(caseIdFor('not-an-id'), null);
  assert.equal(caseIdFor(undefined), null);
});

test('first support question of a chat opens its case with the chat id, the user credential and the context', async () => {
  const { impl, calls } = fakeFetch([
    { status: 404, payload: { error: 'Conversation not found' } },
    { status: 200, payload: conversation(CASE, 'Respuesta de soporte') },
  ]);
  const tool = consult({ fetchImpl: impl, appContext: { screen: 'Factura de venta', findings: ['falso'] } });
  const out = await tool.execute({ question: 'no me deja completar', findings: ['periodo de octubre cerrado'] });
  assert.deepEqual(out, { ok: true, reply: 'Respuesta de soporte', offersHumanHelp: false, handledByPerson: false });
  assert.equal(calls[0].url, `${BASE}/conversations/${CASE}/messages`);
  assert.equal(calls[1].url, `${BASE}/conversations`);
  assert.equal(calls[1].body.conversationId, CASE);
  assert.equal(calls[1].init.headers.Cookie, '__Host-go_session=abc');
  assert.equal(calls[1].init.headers['X-Go-CSRF'], 'csrf');
  assert.equal(calls[1].body.message, 'no me deja completar');
  // Only the Copilot's own findings travel; a findings field smuggled in the app context is dropped.
  assert.deepEqual(calls[1].body.context, { screen: 'Factura de venta', findings: ['periodo de octubre cerrado'] });
});

test('follow-ups go to the same case', async () => {
  const { impl, calls } = fakeFetch([{ status: 200, payload: conversation(CASE, 'Sigue') }]);
  await consult({ fetchImpl: impl }).execute({ question: 'sí, pásame con alguien' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${BASE}/conversations/${CASE}/messages`);
  assert.equal(calls[0].body.text, 'sí, pásame con alguien');
});

test('a closed case is reopened (same conversation) before sending', async () => {
  const { impl, calls } = fakeFetch([
    { status: 400, payload: { error: { message: 'Conversation is closed', status: 400 } } },
    { status: 200, payload: { conversation: { id: CASE } } },
    { status: 200, payload: conversation(CASE, 'Seguimos') },
  ]);
  const out = await consult({ fetchImpl: impl }).execute({ question: 'vuelve a fallar' });
  assert.equal(out.reply, 'Seguimos');
  assert.deepEqual(calls.map(c => c.url), [
    `${BASE}/conversations/${CASE}/messages`, `${BASE}/conversations/${CASE}/reopen`, `${BASE}/conversations/${CASE}/messages`,
  ]);
});

test('without a chat id it still opens a case (core picks the id)', async () => {
  const { impl, calls } = fakeFetch([{ status: 200, payload: conversation('X', 'ok') }]);
  await consult({ fetchImpl: impl, sessionKey: null }).execute({ question: 'hola' });
  assert.equal(calls[0].url, `${BASE}/conversations`);
  assert.equal(calls[0].body.conversationId, undefined);
});

test('the hidden escalation marker becomes a flag and never reaches the model text', () => {
  const r = readSupportReply(conversation('C', '¿Quieres que lo pase a soporte?​##SUGGESTS_ESCALATION##'));
  assert.equal(r.reply, '¿Quieres que lo pase a soporte?');
  assert.equal(r.offersHumanHelp, true);
  assert.equal(readSupportReply(conversation('C', 'x', { assigneeKind: 'human' })).handledByPerson, true);
});

test('backend errors and network failures report support_unavailable', async () => {
  const { impl } = fakeFetch([{ status: 500, payload: null }, { status: 500, payload: null }]);
  assert.deepEqual(await consult({ fetchImpl: impl }).execute({ question: 'hola' }), { ok: false, error: 'support_unavailable' });
  const boom = async () => { throw new Error('ECONNREFUSED'); };
  assert.deepEqual(await consult({ fetchImpl: boom }).execute({ question: 'hola' }), { ok: false, error: 'support_unavailable' });
});

test('findings are trimmed and capped; empty context is omitted', () => {
  const ctx = buildSupportContext(undefined, ['  a  ', '', 'b'.repeat(300), ...Array.from({ length: 20 }, (_, i) => `h${i}`)]);
  assert.equal(ctx.findings[0], 'a');
  assert.equal(ctx.findings[1].length, 200);
  assert.equal(ctx.findings.length, 10);
  assert.equal(buildSupportContext(undefined, []), undefined);
});

test('the tool has an input schema (a missing one makes the model call it with no arguments)', () => {
  const tool = consult({ fetchImpl: async () => ({}) });
  assert.ok(tool.inputSchema);
  assert.equal(typeof tool.execute, 'function');
});

test('a case handled by a person receives the user message directly (no model)', async () => {
  const { handOffToPerson } = await import('../src/supportTool.js');
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body && JSON.parse(init.body) });
    if (!init.method) return { status: 200, json: async () => ({ conversations: [{ id: CASE, assigneeKind: 'human', status: 'open' }] }) };
    return { status: 200, json: async () => ({ messages: [{ sender: 'human', senderName: 'Rocío' }, { sender: 'user', text: 'gracias' }] }) };
  };
  const out = await handOffToPerson({ credentialHeaders: {}, sessionKey: CHAT, baseUrl: BASE, text: ' gracias ', fetchImpl });
  assert.deepEqual(out, { personName: 'Rocío' });
  assert.equal(calls[1].url, `${BASE}/conversations/${CASE}/messages`);
  assert.deepEqual(calls[1].body, { text: 'gracias' });
});

test('no hand-off when the case is with the AI, closed, or does not exist', async () => {
  const { handOffToPerson } = await import('../src/supportTool.js');
  for (const conv of [{ id: CASE, assigneeKind: 'ai', status: 'open' }, { id: CASE, assigneeKind: 'human', status: 'closed' }, null]) {
    let posted = false;
    const fetchImpl = async (url, init = {}) => {
      if (init.method) posted = true;
      return { status: 200, json: async () => ({ conversations: conv ? [conv] : [] }) };
    };
    assert.equal(await handOffToPerson({ credentialHeaders: {}, sessionKey: CHAT, baseUrl: BASE, text: 'hola', fetchImpl }), null);
    assert.equal(posted, false);
  }
});

test('the hand-off response stream contains no text parts', async () => {
  const { silentStream } = await import('../src/server.js');
  const parts = [];
  for await (const part of silentStream()) parts.push(part);
  assert.equal(parts.filter(p => String(p.type).startsWith('text')).length, 0);
});

test('the unified support capability comes from the core, and any failure reads off', async () => {
  const { unifiedSupportEnabled } = await import('../src/supportTool.js');
  const answer = (status, payload) => async (url) => {
    assert.equal(url, `${BASE}/capabilities`);
    return { status, json: async () => payload };
  };
  assert.equal(await unifiedSupportEnabled({ credentialHeaders: {}, baseUrl: BASE, fetchImpl: answer(200, { unifiedSupportCopilot: true }) }), true);
  assert.equal(await unifiedSupportEnabled({ credentialHeaders: {}, baseUrl: BASE, fetchImpl: answer(200, { unifiedSupportCopilot: false }) }), false);
  assert.equal(await unifiedSupportEnabled({ credentialHeaders: {}, baseUrl: BASE, fetchImpl: answer(404, {}) }), false);
  assert.equal(await unifiedSupportEnabled({ credentialHeaders: {}, baseUrl: BASE, fetchImpl: async () => { throw new Error('down'); } }), false);
});

test('supportCapabilities reads unified and native from the core, and any failure reads both off', async () => {
  const { supportCapabilities } = await import('../src/supportTool.js');
  const answer = (status, payload) => async (url) => {
    assert.equal(url, `${BASE}/capabilities`);
    return { status, json: async () => payload };
  };
  const read = (fetchImpl) => supportCapabilities({ credentialHeaders: {}, baseUrl: BASE, fetchImpl });
  assert.deepEqual(await read(answer(200, { unifiedSupportCopilot: true, copilotNativeSupport: true })), { unified: true, native: true });
  assert.deepEqual(await read(answer(200, { unifiedSupportCopilot: true, copilotNativeSupport: false })), { unified: true, native: false });
  assert.deepEqual(await read(answer(200, { unifiedSupportCopilot: true })), { unified: true, native: false });
  assert.deepEqual(await read(answer(200, { copilotNativeSupport: 'yes' })), { unified: false, native: false });
  assert.deepEqual(await read(answer(404, {})), { unified: false, native: false });
  assert.deepEqual(await read(async () => { throw new Error('down'); }), { unified: false, native: false });
  assert.deepEqual(await read(async () => ({ status: 200, json: async () => { throw new Error('bad json'); } })), { unified: false, native: false });
});

test('the core stand-in reply when ValerIA is down reads as support_unavailable', async () => {
  const stub = 'Hola, soy ValerIA. En este momento no puedo conectarme con el servicio de IA. Por favor intenta de nuevo en un momento.';
  const { impl } = fakeFetch([{ status: 200, payload: conversation(CASE, stub) }]);
  assert.deepEqual(await consult({ fetchImpl: impl }).execute({ question: 'hola' }), { ok: false, error: 'support_unavailable' });
});

function consultWithText(userText, fetchImpl) {
  return supportTools({
    credentialHeaders: { Cookie: 'c' }, sessionKey: CHAT, locale: 'es_ES', baseUrl: BASE, userText, fetchImpl,
  }).consult_support;
}

test('the user\'s literal text is sent, not the model paraphrase; the summary goes into findings', async () => {
  const { impl, calls } = fakeFetch([
    { status: 200, payload: conversation(CASE, 'ok') },
  ]);
  await consultWithText('  el informe de IVA sale vacío  ', impl)
    .execute({ question: 'El usuario vuelve a consultar indicando que el informe de IVA…', findings: ['periodo abierto'] });
  assert.equal(calls[0].body.text, 'el informe de IVA sale vacío');
  assert.deepEqual(calls[0].body.context.findings,
    ['periodo abierto', 'Resumen del agente: El usuario vuelve a consultar indicando que el informe de IVA…']);
});

test('first message of the case also carries the literal text', async () => {
  const { impl, calls } = fakeFetch([
    { status: 404, payload: {} },
    { status: 200, payload: conversation(CASE, 'ok') },
  ]);
  await consultWithText('mi texto', impl).execute({ question: 'resumen del modelo' });
  assert.equal(calls[1].body.message, 'mi texto');
});

test('question is used when there is no user text', async () => {
  const { impl, calls } = fakeFetch([{ status: 200, payload: conversation(CASE, 'ok') }]);
  await consultWithText('   ', impl).execute({ question: 'falló la acción', findings: ['x'] });
  assert.equal(calls[0].body.text, 'falló la acción');
  assert.deepEqual(calls[0].body.context.findings, ['x']);
});

test('no summary when question equals the user text; summary respects the caps', async () => {
  const same = fakeFetch([{ status: 200, payload: conversation(CASE, 'ok') }]);
  await consultWithText('hola', same.impl).execute({ question: 'hola' });
  assert.equal(same.calls[0].body.context, undefined);
  const many = fakeFetch([{ status: 200, payload: conversation(CASE, 'ok') }]);
  await consultWithText('hola', many.impl).execute({
    question: 'r'.repeat(500), findings: Array.from({ length: 10 }, (_, i) => `h${i}`),
  });
  const f = many.calls[0].body.context.findings;
  assert.equal(f.length, 10);
  assert.equal(f[9].length, 200);
  assert.ok(f[9].startsWith('Resumen del agente: '));
  assert.equal(f[8], 'h8');
});

// --- native support: escalate_to_person (plan 11-30 F2) ---

const HEADERS = { Cookie: '__Host-go_session=abc', 'X-Go-CSRF': 'csrf', Origin: 'https://app' };

function escalate({ fetchImpl, appContext, sessionKey = CHAT, locale = 'es_ES' }) {
  return escalateTools({ credentialHeaders: HEADERS, sessionKey, appContext, locale, baseUrl: BASE, fetchImpl }).escalate_to_person;
}

test('escalate_to_person posts to the chat case with the user credential, context and locale', async () => {
  const { impl, calls } = fakeFetch([{ status: 200, payload: { ticket: 'EGS-1', alreadyEscalated: false } }]);
  const tool = escalate({ fetchImpl: impl, appContext: { screen: 'Factura de venta', error: 'boom', findings: ['falso'] } });
  const out = await tool.execute({ reason: 'no me deja completar', kind: 'system_failure', findings: [' factura FV-108 en borrador ', ''] });
  assert.deepEqual(out, { ok: true, alreadyEscalated: false });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${BASE}/conversations/${CASE}/escalate`);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Cookie, '__Host-go_session=abc');
  assert.equal(calls[0].init.headers['X-Go-CSRF'], 'csrf');
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  assert.deepEqual(calls[0].body, {
    reason: 'no me deja completar',
    kind: 'system_failure',
    context: { screen: 'Factura de venta', error: 'boom' }, // the front's own findings never travel
    findings: ['factura FV-108 en borrador'],
    locale: 'es_ES',
  });
});

test('escalate_to_person defaults to kind person and omits empty context, findings and locale', async () => {
  const { impl, calls } = fakeFetch([{ status: 200, payload: { ticket: 'EGS-2', alreadyEscalated: true } }]);
  const out = await escalate({ fetchImpl: impl, locale: null }).execute({ reason: '  quiero hablar con una persona ' });
  assert.deepEqual(out, { ok: true, alreadyEscalated: true });
  assert.deepEqual(calls[0].body, { reason: 'quiero hablar con una persona', kind: 'person' });
});

test('escalation errors map to a small stable set', async () => {
  assert.deepEqual(escalationResult(200, { ticket: 'x' }), { ok: true, alreadyEscalated: false });
  assert.deepEqual(escalationResult(400, { error: 'not_a_system_failure' }), { ok: false, error: 'not_a_system_failure' });
  assert.deepEqual(escalationResult(400, { error: 'reason required' }), { ok: false, error: 'invalid_request' });
  assert.deepEqual(escalationResult(503, { error: 'ticket_unavailable' }), { ok: false, error: 'ticket_unavailable' });
  assert.deepEqual(escalationResult(404, { error: 'x' }), { ok: false, error: 'ticket_unavailable' });
  assert.deepEqual(escalationResult(500, null), { ok: false, error: 'ticket_unavailable' });
  for (const [status, payload, error] of [
    [400, { error: 'not_a_system_failure' }, 'not_a_system_failure'],
    [503, { error: 'ticket_unavailable' }, 'ticket_unavailable'],
  ]) {
    const { impl } = fakeFetch([{ status, payload }]);
    assert.deepEqual(await escalate({ fetchImpl: impl }).execute({ reason: 'x', kind: 'system_failure' }), { ok: false, error });
  }
});

test('escalate_to_person reports ticket_unavailable on network failure or without a chat id', async () => {
  const boom = async () => { throw new Error('down'); };
  assert.deepEqual(await escalate({ fetchImpl: boom }).execute({ reason: 'x' }), { ok: false, error: 'ticket_unavailable' });
  const { impl, calls } = fakeFetch([]);
  assert.deepEqual(await escalate({ fetchImpl: impl, sessionKey: null }).execute({ reason: 'x' }), { ok: false, error: 'ticket_unavailable' });
  assert.equal(calls.length, 0);
});

test('escalate_to_person has an input schema with reason required and kind limited', () => {
  const tool = escalate({ fetchImpl: async () => ({}) });
  assert.ok(tool.inputSchema);
  assert.equal(tool.inputSchema.safeParse({}).success, false);
  assert.equal(tool.inputSchema.safeParse({ reason: 'x' }).success, true);
  assert.equal(tool.inputSchema.safeParse({ reason: 'x', kind: 'other' }).success, false);
  assert.match(tool.description, /support ticket/);
});

test('tool set: native has escalate_to_person and not consult_support; unified-only unchanged; none empty', () => {
  const opts = { credentialHeaders: HEADERS, sessionKey: CHAT, baseUrl: BASE };
  assert.deepEqual(Object.keys(supportToolSet({ unified: true, native: true, ...opts })), ['escalate_to_person']);
  assert.deepEqual(Object.keys(supportToolSet({ unified: true, native: false, ...opts })), ['consult_support']);
  assert.deepEqual(Object.keys(supportToolSet({ unified: false, native: false, ...opts })), []);
});

// --- native support: the chat's files reach the person (plan 11-30 F4) ---

const PNG = { name: 'pantallazo.png', mimeType: 'image/png', data: Buffer.from('PNG').toString('base64'), size: 3 };
test('escalate_to_person logs why the core refused (a 400 with a message reads as invalid_request to the model)', async () => {
  const lines = [];
  const { impl } = fakeFetch([{ status: 400, payload: { error: { message: 'The user has no email to open a ticket with', status: 400 } } }]);
  const tool = escalateTools({ credentialHeaders: HEADERS, sessionKey: CHAT, baseUrl: BASE, fetchImpl: impl, log: l => lines.push(l) }).escalate_to_person;
  assert.deepEqual(await tool.execute({ reason: 'x' }), { ok: false, error: 'invalid_request' });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /400/);
  assert.match(lines[0], /no email/);

  const down = escalateTools({ credentialHeaders: HEADERS, sessionKey: CHAT, baseUrl: BASE, fetchImpl: async () => { throw new Error('ECONNREFUSED'); }, log: l => lines.push(l) }).escalate_to_person;
  assert.deepEqual(await down.execute({ reason: 'x' }), { ok: false, error: 'ticket_unavailable' });
  assert.match(lines[1], /ECONNREFUSED/);

  const ok = fakeFetch([{ status: 200, payload: { ticket: 'EGS-9' } }]);
  await escalateTools({ credentialHeaders: HEADERS, sessionKey: CHAT, baseUrl: BASE, fetchImpl: ok.impl, log: l => lines.push(l) }).escalate_to_person.execute({ reason: 'x' });
  assert.equal(lines.length, 2, 'a successful escalation logs nothing');
});

const PDF = { name: 'factura.pdf', mimeType: 'application/pdf', data: Buffer.from('%PDF').toString('base64'), size: 4 };

test('escalate_to_person sends the chat files in the core wire format and clears them once escalated', async () => {
  const { impl, calls } = fakeFetch([{ status: 200, payload: { ticket: 'EGS-3', alreadyEscalated: false } }]);
  let cleared = 0;
  const tool = escalateTools({
    credentialHeaders: HEADERS, sessionKey: CHAT, baseUrl: BASE, fetchImpl: impl,
    attachments: () => [PNG, PDF], onEscalated: () => { cleared += 1; },
  }).escalate_to_person;
  const out = await tool.execute({ reason: 'no me cuadra' });
  assert.deepEqual(out, { ok: true, alreadyEscalated: false });
  // Only name, mimeType and data travel (size is the BFF's own bookkeeping).
  assert.deepEqual(calls[0].body.attachments, [
    { name: 'pantallazo.png', mimeType: 'image/png', data: PNG.data },
    { name: 'factura.pdf', mimeType: 'application/pdf', data: PDF.data },
  ]);
  assert.equal(cleared, 1);
});

test('escalate_to_person keeps the files when the escalation fails, and sends no attachments field without them', async () => {
  let cleared = 0;
  const failing = fakeFetch([{ status: 503, payload: { error: 'ticket_unavailable' } }]);
  const withFiles = escalateTools({
    credentialHeaders: HEADERS, sessionKey: CHAT, baseUrl: BASE, fetchImpl: failing.impl,
    attachments: () => [PNG], onEscalated: () => { cleared += 1; },
  }).escalate_to_person;
  assert.deepEqual(await withFiles.execute({ reason: 'x' }), { ok: false, error: 'ticket_unavailable' });
  assert.equal(cleared, 0, 'a retry can still send them');

  const none = fakeFetch([{ status: 200, payload: { ticket: 'EGS-4' } }]);
  await escalateTools({
    credentialHeaders: HEADERS, sessionKey: CHAT, baseUrl: BASE, fetchImpl: none.impl, attachments: () => [], onEscalated: () => { cleared += 1; },
  }).escalate_to_person.execute({ reason: 'x' });
  assert.equal('attachments' in none.calls[0].body, false);
  assert.equal(cleared, 0);
});

test('a message with files to a case handled by a person carries them in the attachments format of handleSendMessage', async () => {
  const { handOffToPerson } = await import('../src/supportTool.js');
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body && JSON.parse(init.body) });
    if (!init.method) return { status: 200, json: async () => ({ conversations: [{ id: CASE, assigneeKind: 'human', status: 'open' }] }) };
    return { status: 200, json: async () => ({ messages: [{ sender: 'human', senderName: 'Rocío' }] }) };
  };
  const out = await handOffToPerson({ credentialHeaders: {}, sessionKey: CHAT, baseUrl: BASE, text: ' aquí va ', files: [PNG], fetchImpl });
  assert.deepEqual(out, { personName: 'Rocío' });
  assert.deepEqual(calls[1].body, {
    text: 'aquí va',
    attachments: [{ name: 'pantallazo.png', mimeType: 'image/png', data: PNG.data }],
  });
});

test('a message with only a file is handed to the person too (empty text); with neither text nor file it is not', async () => {
  const { handOffToPerson } = await import('../src/supportTool.js');
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ method: init.method || 'GET', body: init.body && JSON.parse(init.body) });
    if (!init.method) return { status: 200, json: async () => ({ conversations: [{ id: CASE, assigneeKind: 'human', status: 'open' }] }) };
    return { status: 200, json: async () => ({ messages: [] }) };
  };
  const only = await handOffToPerson({ credentialHeaders: {}, sessionKey: CHAT, baseUrl: BASE, text: '', files: [PDF], fetchImpl });
  assert.deepEqual(only, { personName: '' });
  assert.deepEqual(calls[1].body, { text: '', attachments: [{ name: 'factura.pdf', mimeType: 'application/pdf', data: PDF.data }] });

  calls.length = 0;
  assert.equal(await handOffToPerson({ credentialHeaders: {}, sessionKey: CHAT, baseUrl: BASE, text: '  ', files: [], fetchImpl }), null);
  assert.equal(calls.length, 0);
});

test('a text-only hand-off is unchanged: no attachments field', async () => {
  const { handOffToPerson } = await import('../src/supportTool.js');
  const bodies = [];
  const fetchImpl = async (url, init = {}) => {
    if (init.method) bodies.push(JSON.parse(init.body));
    if (!init.method) return { status: 200, json: async () => ({ conversations: [{ id: CASE, assigneeKind: 'human', status: 'open' }] }) };
    return { status: 200, json: async () => ({ messages: [] }) };
  };
  await handOffToPerson({ credentialHeaders: {}, sessionKey: CHAT, baseUrl: BASE, text: 'hola', fetchImpl });
  assert.deepEqual(bodies, [{ text: 'hola' }]);
});

test('only the core\'s "Conversation is closed" 400 reopens the case; any other 400 does not', async () => {
  const { isClosedCaseError } = await import('../src/supportTool.js');
  assert.equal(isClosedCaseError({ status: 400, payload: { error: { message: 'Conversation is closed', status: 400 } } }), true);
  assert.equal(isClosedCaseError({ status: 400, payload: { error: 'Conversation is closed' } }), true);
  assert.equal(isClosedCaseError({ status: 400, payload: { error: { message: 'Message must have text or at least one attachment' } } }), false);
  assert.equal(isClosedCaseError({ status: 400, payload: { error: { message: 'Invalid JSON body' } } }), false);
  assert.equal(isClosedCaseError({ status: 400, payload: null }), false);
  assert.equal(isClosedCaseError({ status: 404, payload: { error: { message: 'Conversation is closed' } } }), false);

  // A 400 that is not "closed": no reopen, no second send; the tool reports support_unavailable.
  const { impl, calls } = fakeFetch([{ status: 400, payload: { error: { message: 'Message must have text or at least one attachment', status: 400 } } }]);
  const out = await consult({ fetchImpl: impl }).execute({ question: 'hola' });
  assert.deepEqual(out, { ok: false, error: 'support_unavailable' });
  assert.deepEqual(calls.map(c => c.url), [`${BASE}/conversations/${CASE}/messages`]);
});

test('the capabilities cache asks the core once per user for a minute, shares concurrent calls, fails closed and retries soon', async () => {
  const { createCapabilitiesCache } = await import('../src/supportTool.js');
  let t = 0;
  let calls = 0;
  let mode = 'ok';
  const read = async () => {
    calls += 1;
    if (mode === 'throw') throw new Error('boom');
    if (mode === 'fail') return { capabilities: { unified: false, native: false }, failed: true };
    return { capabilities: { unified: true, native: true }, failed: false };
  };
  const cache = createCapabilitiesCache({ ttlMs: 60_000, errorTtlMs: 3_000, now: () => t, read });
  const [a, b] = await Promise.all([cache.get('u1', {}), cache.get('u1', {})]);
  assert.deepEqual(a, { unified: true, native: true });
  assert.equal(b, a);
  assert.equal(calls, 1, 'concurrent turns share one call');
  t = 59_000; await cache.get('u1', {});
  assert.equal(calls, 1, 'cached inside the minute');
  await cache.get('u2', {});
  assert.equal(calls, 2, 'another user is another entry');
  t = 61_000; await cache.get('u1', {});
  assert.equal(calls, 3, 'asked again after the minute');

  mode = 'fail';
  t = 200_000;
  assert.deepEqual(await cache.get('u3', {}), { unified: false, native: false }, 'a failure fails closed');
  await cache.get('u3', {});
  assert.equal(calls, 4, 'a failure is kept only briefly');
  t = 204_000;
  mode = 'ok';
  assert.deepEqual(await cache.get('u3', {}), { unified: true, native: true }, 'and retried after a few seconds');
  mode = 'throw';
  t = 400_000;
  assert.deepEqual(await cache.get('u4', {}), { unified: false, native: false });
});
