/**
 * @covers tools/ai-bff/src/server.js
 * @covers tools/ai-bff/src/supportTool.js
 * @covers tools/ai-bff/src/ticketTools.js
 * @covers tools/ai-bff/src/systemPrompt.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// Flag `support-ticket-followup` end to end, with doubles for the core and a scripted model, over the real case of
// EGS-714 / EGS-715: the day after a suggestion the user asks for news and then adds to it, in the same chat.

const SESSION = '2f8fad5b-d9cb-469f-a165-70867728950e';
const CASE_ID = '2F8FAD5BD9CB469FA16570867728950E';
const ESCALATE = `/etendo/sws/support/conversations/${CASE_ID}/escalate`;
const EGS_714 = { key: 'EGS-714', summary: 'Sugerencia sobre el listado', state: 'open', created: '2026-12-21', updated: '2026-12-21', thisChat: true };

const core = { caps: {}, requests: [] };
const coreServer = http.createServer((req, res) => {
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : undefined;
    const url = new URL(req.url, 'http://core');
    core.requests.push({ method: req.method, url: req.url, path: url.pathname, body });
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname.startsWith('/etendo/sws/support/tickets') && req.headers['x-support-bff-secret'] !== 'bff-test-secret') {
      res.writeHead(403);
      return res.end('{"error":"Forbidden"}');
    }
    if (url.pathname === '/etendo/sws/support/capabilities') {
      return res.end(JSON.stringify({ unifiedSupportCopilot: true, copilotNativeSupport: true, ...core.caps }));
    }
    if (url.pathname === '/etendo/sws/support/conversations') return res.end(JSON.stringify({ conversations: [] }));
    if (url.pathname === '/etendo/sws/support/diagnostics') return res.end(JSON.stringify({ roadmap: [], issues: [], knownErrors: [] }));
    if (url.pathname === '/etendo/sws/support/tickets') {
      return res.end(JSON.stringify(url.searchParams.get('key')
        ? { ticket: { ...EGS_714, repliesAvailable: true, replies: [{ date: '2026-12-21', text: 'Lo estamos revisando.' }] } }
        : { tickets: [EGS_714] }));
    }
    if (url.pathname === '/etendo/sws/support/tickets/EGS-714/comments') return res.end(JSON.stringify({ ok: true, key: 'EGS-714', attachments: 0 }));
    if (url.pathname === ESCALATE) return res.end(JSON.stringify({ ticket: 'EGS-715', alreadyEscalated: false }));
    if (url.pathname === '/etendo/sws/mcp') {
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
process.env.ETENDO_MCP_URL = `http://127.0.0.1:${coreServer.address().port}/etendo/sws/mcp`;
delete process.env.ETENDO_SUPPORT_URL;
delete process.env.OPENCODE_MODEL;
const { chatStoreKey, createServer, historyStore } = await import('../src/server.js');
test.after(() => coreServer.close());

const say = content => ({ text: content });
const call = (name, args) => ({ toolCall: { name, args } });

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

/** One chat turn: the user's messages so far (`turns`, last one is the new one) against a scripted model. */
async function turn({ caps, script, turns }) {
  Object.assign(core, { caps, requests: [] });
  const model = await scriptedModel(script);
  const bff = createServer();
  await new Promise(resolve => bff.listen(0, '127.0.0.1', resolve));
  const env = { OPENCODE_API_KEY: 'configured-test-value', OPENCODE_BASE_URL: model.baseURL, AI_BFF_TRACE: 'off', ETGO_SUPPORT_BFF_SECRET: 'bff-test-secret' };
  const saved = Object.fromEntries(Object.keys(env).map(name => [name, process.env[name]]));
  Object.assign(process.env, env);
  const cookie = `__Host-go_session=followup-${JSON.stringify(caps).length}-${turns.length}`;
  const messages = turns.map((value, i) => ({ id: `m${i}`, role: i % 2 ? 'assistant' : 'user', parts: [{ type: 'text', text: value }] }));
  try {
    const answer = await fetch(`http://127.0.0.1:${bff.address().port}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Go-CSRF': 'c', Origin: 'https://app.etendo.cloud', 'x-opencode-session': SESSION },
      body: JSON.stringify({ messages, locale: 'es_AR' }),
    });
    const body = await answer.text();
    await new Promise(resolve => setTimeout(resolve, 50));
    const support = core.requests.filter(r => r.path === ESCALATE || r.path.startsWith('/etendo/sws/support/tickets'));
    return { status: answer.status, body, requests: model.requests, support };
  } finally {
    historyStore.delete(chatStoreKey({ cookie }, SESSION));
    bff.close(); model.server.close();
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
}

const ON = { supportRoadmapTool: true, supportTicketFollowup: true };
const toolNames = request => (request.tools || []).map(t => t.function?.name);
const system = request => request.messages.find(m => m.role === 'system').content;
/** What the model was told a tool call returned, newest first. */
const toolResult = request => JSON.parse([...request.messages].reverse().find(m => m.role === 'tool').content);

const NEWS = ['Quiero dejar una sugerencia sobre el listado', 'La pasé al equipo, es el caso EGS-714.', 'tenemos respuesta de ese ticket??'];
const MORE = [...NEWS, 'Sí: lo estamos revisando.', 'quisiera agregar algo más', '¿Qué quieres agregar?', 'que además se pueda exportar a Excel'];

test('EGS-714: "tenemos respuesta de ese ticket??" is answered after reading the case', async () => {
  const out = await turn({ caps: ON, turns: NEWS, script: [call('my_tickets', { key: 'EGS-714' }), say('Sí: lo estamos revisando.')] });
  assert.equal(out.status, 200);
  assert.ok(toolNames(out.requests[0]).includes('my_tickets'));
  assert.ok(toolNames(out.requests[0]).includes('add_to_ticket'));
  assert.match(system(out.requests[0]), /The user's own support cases/);
  assert.deepEqual(out.support.map(r => [r.method, r.url]), [['GET', `/etendo/sws/support/tickets?key=EGS-714&chatId=${CASE_ID}`]]);
  assert.equal(toolResult(out.requests[1]).ticket.replies[0].text, 'Lo estamos revisando.');
});

test('EGS-715: what the user adds goes to EGS-714 and no second ticket is opened', async () => {
  const out = await turn({
    caps: ON,
    turns: MORE,
    script: [
      // What happened before: the model files a new suggestion. It is stopped and given the open case.
      call('escalate_to_person', { reason: 'que además se pueda exportar a Excel', kind: 'suggestion' }),
      call('add_to_ticket', { key: 'EGS-714', text: 'que además se pueda exportar a Excel' }),
      say('Listo, lo agregué al caso EGS-714.'),
    ],
  });
  assert.equal(out.status, 200);
  assert.equal(toolResult(out.requests[1]).reason, 'existing_ticket');
  assert.equal(toolResult(out.requests[1]).tickets[0].key, 'EGS-714');
  assert.deepEqual(toolResult(out.requests[2]), { ok: true, key: 'EGS-714' });
  // The case number reaches the user: the answer is not cleaned of it.
  assert.match(out.body, /EGS-714/);
  assert.deepEqual(out.support.map(r => `${r.method} ${r.path}`), [
    'GET /etendo/sws/support/tickets',
    'POST /etendo/sws/support/tickets/EGS-714/comments',
  ]);
  assert.equal(out.support[1].body.chatId, CASE_ID);
  assert.equal(out.support[1].body.text, 'que además se pueda exportar a Excel');
});

test('flag off: no ticket tools, no rules, no look at the cases', async () => {
  const off = await turn({
    caps: { supportRoadmapTool: true },
    turns: MORE,
    script: [call('escalate_to_person', { reason: 'falla la exportación', kind: 'bug' }), say('ok')],
  });
  assert.equal(off.status, 200);
  assert.equal(toolNames(off.requests[0]).includes('my_tickets'), false);
  assert.equal(toolNames(off.requests[0]).includes('add_to_ticket'), false);
  assert.doesNotMatch(system(off.requests[0]), /own support cases/);
  const escalate = off.requests[0].tools.find(t => t.function.name === 'escalate_to_person').function;
  assert.deepEqual(Object.keys(escalate.parameters.properties), ['reason', 'kind', 'findings']);
  assert.deepEqual(off.support.map(r => r.path), [ESCALATE]);
});
