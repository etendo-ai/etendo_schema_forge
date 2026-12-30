/**
 * @covers tools/ai-bff/src/server.js
 * @covers tools/ai-bff/src/humanTurns.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { captureLog } from './captureLog.js';

// Human turns end to end, with a double of the core and a scripted model: the first model call of a
// turn with a person on the case is the classifier's.

const SESSION = '3f8fad5b-d9cb-469f-a165-70867728950e';
const CASE_ID = '3F8FAD5BD9CB469FA16570867728950E';
const MESSAGES = `/etendo/sws/support/conversations/${CASE_ID}/messages`;

const ASKED = { id: 'c1', sender: 'human', senderName: 'Ana', text: 'que color?', timestamp: '2026-12-24T10:00:00' };
const core = { caps: {}, assigneeKind: 'human', postStatus: 200, requests: [], caseMessages: [ASKED] };
const coreServer = http.createServer((req, res) => {
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : undefined;
    const path = new URL(req.url, 'http://core').pathname;
    core.requests.push({ method: req.method, path, body });
    res.setHeader('Content-Type', 'application/json');
    if (path === '/etendo/sws/support/capabilities') {
      return res.end(JSON.stringify({ unifiedSupportCopilot: true, copilotNativeSupport: true, ...core.caps }));
    }
    if (path === '/etendo/sws/support/conversations') {
      return res.end(JSON.stringify({ conversations: [{ id: CASE_ID, subject: 'Color del botón', assigneeKind: core.assigneeKind, status: 'open' }] }));
    }
    if (path === MESSAGES) {
      if (req.method === 'POST') res.writeHead(core.postStatus);
      return res.end(JSON.stringify({ messages: core.caseMessages }));
    }
    // What writes to a case: an escalation, or an addition to one of the user's tickets.
    if (path.endsWith('/escalate')) return res.end(JSON.stringify({ ok: true, alreadyEscalated: true }));
    if (path.endsWith('/comments')) return res.end(JSON.stringify({ ok: true }));
    if (path === '/etendo/sws/support/diagnostics') return res.end(JSON.stringify({ roadmap: [], issues: [], knownErrors: [] }));
    if (path === '/etendo/sws/mcp') {
      const rpc = body || {};
      if (rpc.id === undefined) { res.writeHead(202); return res.end(); }
      const result = rpc.method === 'initialize'
        ? { protocolVersion: rpc.params?.protocolVersion || '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } }
        : { tools: [] };
      return res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result }));
    }
    res.writeHead(404);
    res.end('{}');
  });
});
await new Promise(resolve => coreServer.listen(0, '127.0.0.1', resolve));
process.env.AI_BFF_PRELOOKUP = 'off';
process.env.ETGO_SUPPORT_BFF_SECRET = 'test-bff-secret-0123456789abcdef0123456789abcdef';
process.env.ETENDO_MCP_URL = `http://127.0.0.1:${coreServer.address().port}/etendo/sws/mcp`;
delete process.env.ETENDO_SUPPORT_URL;
delete process.env.OPENCODE_MODEL;
const { chatStoreKey, createServer, historyStore } = await import('../src/server.js');
test.after(() => coreServer.close());

const say = content => ({ text: content });
/** The classifier's call is not streamed: answer it as a plain completion. */
const route = to => ({ completion: JSON.stringify({ to }) });

async function scriptedModel(script) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      requests.push(body);
      const step = script[requests.length - 1] || say('ok');
      const chunk = data => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 0, model: body.model, ...data })}\n\n`;
      if (step.completion) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ id: 'c0', object: 'chat.completion', created: 0, model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: step.completion }, finish_reason: 'stop' }] }));
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (step.toolCall) {
        res.write(chunk({ choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function', function: { name: step.toolCall.name, arguments: JSON.stringify(step.toolCall.args) } }] } }] }));
        res.write(chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }));
      } else {
        res.write(chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: step.text } }] }));
        res.write(chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }));
      }
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, requests, baseURL: `http://127.0.0.1:${server.address().port}/v1` };
}

let turns = 0;

/** One request of the chat against a scripted model. `messages`: the UI messages sent. */
async function turn(t, { caps = { supportHumanTurns: true }, script = [], messages, assigneeKind = 'human', postStatus = 200, locale = 'es_AR', cookie, caseMessages = [ASKED] }) {
  Object.assign(core, { caps, assigneeKind, postStatus, caseMessages, requests: [] });
  const model = await scriptedModel(script);
  const bff = createServer();
  await new Promise(resolve => bff.listen(0, '127.0.0.1', resolve));
  const env = { OPENCODE_API_KEY: 'configured-test-value', OPENCODE_BASE_URL: model.baseURL, AI_BFF_TRACE: 'off' };
  const saved = Object.fromEntries(Object.keys(env).map(name => [name, process.env[name]]));
  Object.assign(process.env, env);
  // The capabilities are cached per credential: one per turn unless the test keeps it.
  const session = cookie || `__Host-go_session=turns-${turns++}`;
  const lines = captureLog(t);
  try {
    const answer = await fetch(`http://127.0.0.1:${bff.address().port}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: session, 'X-Go-CSRF': 'c', Origin: 'https://app.etendo.cloud', 'x-opencode-session': SESSION },
      body: JSON.stringify({ messages, locale }),
    });
    const body = await answer.text();
    await new Promise(resolve => setTimeout(resolve, 50));
    const posts = core.requests.filter(r => r.method === 'POST' && r.path === MESSAGES);
    const writes = core.requests.filter(r => r.method === 'POST' && /\/(escalate|comments)$/.test(r.path));
    return { status: answer.status, body, requests: model.requests, posts, writes, lines };
  } finally {
    t.mock.restoreAll();
    historyStore.delete(chatStoreKey({ cookie: session }, SESSION));
    bff.close(); model.server.close();
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
}

const user = (id, text) => ({ id, role: 'user', parts: [{ type: 'text', text }] });
const systemOf = request => request.messages.filter(m => m.role === 'system').map(m => m.content).join('');

test('without the supportHumanTurns capability: every message goes to the person, with no classification and no mark', async t => {
  const out = await turn(t, { caps: {}, messages: [user('a', '¿cómo creo un cliente?')] });
  assert.equal(out.posts.length, 1);
  assert.equal(out.requests.length, 0);
  assert.equal(out.body.includes('data-sent-to-team'), false);
});

test('for the person: classified once, forwarded, silent but for the mark, and logged without the text', async t => {
  const out = await turn(t, { script: [route('person')], messages: [user('b', 'te puedo llamar?')] });
  assert.deepEqual(out.posts.map(p => p.body), [{ text: 'te puedo llamar?' }]);
  assert.equal(out.requests.length, 1);
  assert.equal(out.requests[0].tools, undefined);
  assert.equal(out.requests[0].temperature, 0);
  assert.match(out.body, /data-sent-to-team/);
  assert.equal(out.body.includes('text-delta'), false);
  const line = out.lines.find(l => l.msg === 'human turn');
  assert.deepEqual([line.decision, line.source, line.outcome], ['person', 'model', 'delivered']);
  assert.equal(JSON.stringify(out.lines).includes('te puedo llamar'), false);
});

test('for the assistant: answered with the note after the unchanged prefix, nothing sent to the ticket', async t => {
  const plain = await turn(t, { assigneeKind: 'ai', script: [say('Hola.')], messages: [user('c', '¿cómo creo un cliente?')] });
  const out = await turn(t, { script: [route('assistant'), say('Desde Contactos.')], messages: [user('d', '¿cómo creo un cliente?')] });
  assert.equal(out.posts.length, 0);
  assert.match(out.body, /Desde Contactos\./);
  assert.match(out.body, /"messageMetadata":\{"at":\d+\}/);
  const [before, after] = [systemOf(plain.requests[0]), systemOf(out.requests[1])];
  assert.ok(after.startsWith(before));
  assert.match(after.slice(before.length), /Color del botón/);
  assert.equal(plain.body.includes('messageMetadata'), false);
});

test('a continuation of that answer is neither classified, sent nor silenced', async t => {
  const messages = [user('e', 'abre clientes'), { id: 'f', role: 'assistant', parts: [{ type: 'text', text: 'Voy.' }] }];
  const out = await turn(t, { script: [say('Listo.')], messages });
  assert.equal(out.posts.length, 0);
  assert.equal(out.requests.length, 1);
  assert.match(out.body, /Listo\./);
  assert.match(systemOf(out.requests[0]), /Color del botón/);
});

test('a send that fails gets the fixed text, never a model answer', async t => {
  const out = await turn(t, { postStatus: 500, script: [route('person'), say('no debe salir')], messages: [user('g', 'gracias')] });
  assert.equal(out.requests.length, 1);
  assert.match(out.body, /No pude entregar tu mensaje al equipo de soporte\. Probá de nuevo\./);
  assert.equal(out.body.includes('data-sent-to-team'), false);
});

test('a classifier that answers nonsense sends the message to the person', async t => {
  const out = await turn(t, { script: [{ completion: 'creo que es para el asistente' }], messages: [user('h', 'hola')] });
  assert.equal(out.posts.length, 1);
  assert.equal(out.lines.find(l => l.msg === 'human turn').source, 'fallback');
});

test('a client retry of the same message does not reach the ticket twice', async t => {
  const cookie = '__Host-go_session=turns-retry';
  const first = await turn(t, { cookie, script: [route('person')], messages: [user('i', 'ahí va')] });
  const second = await turn(t, { cookie, script: [route('person')], messages: [user('i', 'ahí va')] });
  assert.equal(first.posts.length, 1);
  assert.equal(second.posts.length, 0);
  assert.match(second.body, /data-sent-to-team/);
});

// The owner's chat: what went to the person has no answer in the chat and is stored in the case.
const FOLLOW_UP = { supportHumanTurns: true, supportRoadmapTool: true, supportTicketFollowup: true };
const DELIVERED = ['verde, gracoas', 'tengo un problema con una factura', 'al final quiero color rojo'];
const assistant = (id, text) => ({ id, role: 'assistant', parts: [{ type: 'text', text }] });
const ownersCase = () => [
  { id: 'c0', sender: 'system', text: 'EGS-730', timestamp: '2026-12-24T09:59:00' },
  { id: 'c1', sender: 'human', senderName: 'Ana', text: 'a que color?', timestamp: '2026-12-24T10:00:00' },
  { id: 'c2', sender: 'user', text: DELIVERED[0], timestamp: '2026-12-24T10:01:00' },
  { id: 'c3', sender: 'user', text: DELIVERED[1], timestamp: '2026-12-24T10:02:00' },
  { id: 'c4', sender: 'user', text: DELIVERED[2], timestamp: '2026-12-24T10:03:00' },
];
/** The same chat as sent live (no times) and as read back from the history (server times, stored ids). */
function ownersChat(reloaded, current) {
  const chat = [
    user('s1', 'quisiera sugerir que se cambie el color del botón'), assistant('s2', '¿A qué color te gustaría?'),
    ...DELIVERED.map((text, i) => user(`d${i}`, text)), user('now', current),
  ];
  return reloaded ? chat.map((m, i) => (m.id === 'now' ? m : { ...m, metadata: { at: Date.UTC(2026, 11, 24, 10, i) } })) : chat;
}
const writeCalls = [
  { toolCall: { name: 'escalate_to_person', args: { reason: 'el color que quiere es rojo', kind: 'person' } } },
  { toolCall: { name: 'add_to_ticket', args: { key: 'EGS-730', text: 'el color que quiere es rojo' } } },
];
const userTexts = request => JSON.stringify(request.messages.filter(m => m.role === 'user').map(m => m.content));
const toolResults = request => JSON.stringify(request.messages.filter(m => m.role === 'tool').map(m => m.content));

for (const reloaded of [false, true]) {
  test(`delivered messages are not pending and nothing is written to the case (${reloaded ? 'reloaded' : 'live'})`, async t => {
    const out = await turn(t, {
      caps: FOLLOW_UP, caseMessages: ownersCase(), messages: ownersChat(reloaded, 'como puedo editar un contacto?'),
      script: [route('assistant'), ...writeCalls, say('Desde Contactos.')],
    });
    assert.match(out.body, /Desde Contactos\./);
    const [classifier, first] = out.requests;
    // The classifier still sees the whole exchange; the answering model does not.
    assert.match(userTexts(classifier), /al final quiero color rojo/);
    assert.match(userTexts(first), /editar un contacto/);
    assert.match(userTexts(first), /quisiera sugerir/);
    for (const text of DELIVERED) assert.equal(userTexts(first).includes(text), false, text);
    assert.deepEqual(out.writes, []);
    assert.deepEqual(out.posts, []);
    assert.equal((toolResults(out.requests.at(-1)).match(/not_requested/g) || []).length, 2);
  });
}

test('an explicit request in the current message still writes to the case', async t => {
  const out = await turn(t, {
    caps: FOLLOW_UP, caseMessages: ownersCase(), messages: ownersChat(false, 'valeria, añade al ticket que lo quiero rojo'),
    script: [route('assistant'), writeCalls[1], say('Añadido.')],
  });
  assert.deepEqual(out.writes.map(w => [w.path, w.body.text]), [['/etendo/sws/support/tickets/EGS-730/comments', 'el color que quiere es rojo']]);
});

test('a continuation leaves the delivered messages out and cannot write either', async t => {
  const messages = [...ownersChat(false, 'abre contactos'), assistant('cont', 'Voy.')];
  const out = await turn(t, { caps: FOLLOW_UP, caseMessages: ownersCase(), messages, script: [writeCalls[1], say('Listo.')] });
  assert.equal(userTexts(out.requests[0]).includes('color rojo'), false);
  assert.deepEqual(out.writes, []);
});

test('an unanswered message the case never got stays, and so does everything where no person was', async t => {
  const failed = [user('x', 'cómo anulo un cobro'), user('now', 'como puedo editar un contacto?')];
  const held = await turn(t, { caseMessages: ownersCase(), messages: failed, script: [route('assistant'), say('ok')] });
  assert.match(userTexts(held.requests[1]), /anulo un cobro/);
  const plain = await turn(t, { assigneeKind: 'ai', caseMessages: [], messages: failed, script: [say('ok')] });
  assert.match(userTexts(plain.requests[0]), /anulo un cobro/);
});

test('after the case is back with the AI, what the person got is still left out', async t => {
  const out = await turn(t, {
    assigneeKind: 'ai', caseMessages: ownersCase(), messages: ownersChat(true, 'como puedo editar un contacto?'), script: [say('ok')],
  });
  assert.equal(userTexts(out.requests[0]).includes('color rojo'), false);
});
