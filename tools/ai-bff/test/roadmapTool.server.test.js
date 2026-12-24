/**
 * @covers tools/ai-bff/src/server.js
 * @covers tools/ai-bff/src/roadmapTool.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// Flag `support-roadmap-tool` end to end with doubles for the core (capabilities, diagnostics, roadmap,
// escalation, MCP) and a scripted model: the tool exists only with the flag, the turn asks the core to skip the
// per-turn roadmap, and the model's check_roadmap -> escalate_to_person chain reaches the core as a ticket.

const SESSION = '1f8fad5b-d9cb-469f-a165-70867728950e';
const CASE_ID = '1F8FAD5BD9CB469FA16570867728950E';

const core = { roadmap: false, native: true, answer: { status: 'not_found', items: [], issues: [] }, requests: [] };
const coreServer = http.createServer((req, res) => {
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : undefined;
    core.requests.push({ method: req.method, url: req.url, body });
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/etendo/sws/support/capabilities') {
      return res.end(JSON.stringify({ unifiedSupportCopilot: true, copilotNativeSupport: core.native, supportRoadmapTool: core.roadmap }));
    }
    if (req.url === '/etendo/sws/support/conversations') return res.end(JSON.stringify({ conversations: [] }));
    if (req.url === '/etendo/sws/support/diagnostics') return res.end(JSON.stringify({ roadmap: [], issues: [], knownErrors: [] }));
    if (req.url === '/etendo/sws/support/roadmap') return res.end(JSON.stringify(core.answer));
    if (req.url === `/etendo/sws/support/conversations/${CASE_ID}/escalate`) return res.end(JSON.stringify({ ticket: 'EGS-77', alreadyEscalated: false }));
    if (req.url === '/etendo/sws/mcp') {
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
// These tests are about the model-driven flow and the forced-choice fallback (nudges): the server-side lookups (preLookup.js,
// tested in preLookup.server.test.js) are off here, as with the AI_BFF_PRELOOKUP=off kill switch.
process.env.AI_BFF_PRELOOKUP = 'off';
process.env.ETENDO_MCP_URL = `http://127.0.0.1:${coreServer.address().port}/etendo/sws/mcp`;
delete process.env.ETENDO_SUPPORT_URL;
process.env.ETGO_SUPPORT_BFF_SECRET = 'bff-test-secret';
const { chatStoreKey, createServer, historyStore } = await import('../src/server.js');
test.after(() => coreServer.close());

const text = content => ({ text: content });
const call = (name, args) => ({ toolCall: { name, args } });

/** Model double: answers each request with the next scripted step (a text or one tool call) and keeps what it was sent. */
async function scriptedModel(script, verdict = false) {
  const requests = [];
  const checks = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      // The suggestion check (suggestionIntent.js) is the one call that is not streamed: answered apart, not scripted.
      if (body.stream !== true) {
        checks.push(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ id: 'c0', object: 'chat.completion', created: 0, model: body.model,
          choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({ asked: verdict }) }, finish_reason: 'stop' }] }));
      }
      requests.push(body);
      const step = script[requests.length - 1] || text('ok');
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
  return { server, requests, checks, baseURL: `http://127.0.0.1:${server.address().port}/v1` };
}

async function withTurn({ roadmap, native = true, script, user, answer, history = [], verdict, question = '¿se está desarrollando que las cuentas financieras se puedan crear en todas las monedas activas (ARS)?' }, run) {
  Object.assign(core, { roadmap, native, requests: [], answer: answer || { status: 'not_found', items: [], issues: [] } });
  const model = await scriptedModel(script, verdict);
  const bff = createServer();
  await new Promise(resolve => bff.listen(0, '127.0.0.1', resolve));
  const names = ['OPENCODE_API_KEY', 'OPENCODE_BASE_URL', 'AI_BFF_TRACE'];
  const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
  Object.assign(process.env, { OPENCODE_API_KEY: 'configured-test-value', OPENCODE_BASE_URL: model.baseURL, AI_BFF_TRACE: 'off' });
  const cookie = `__Host-go_session=${user}`;
  try {
    const answerResponse = await fetch(`http://127.0.0.1:${bff.address().port}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Go-CSRF': 'c', Origin: 'https://app.etendo.cloud', 'x-opencode-session': SESSION },
      body: JSON.stringify({ messages: [...history, { id: 'm1', role: 'user', parts: [{ type: 'text', text: question }] }], locale: 'es_AR' }),
    });
    await answerResponse.text();
    await run({ model, requests: core.requests, status: answerResponse.status });
  } finally {
    historyStore.delete(chatStoreKey({ cookie }, SESSION));
    bff.close(); model.server.close();
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name];
    }
  }
}

const toolNames = request => (request.tools || []).map(t => t.function?.name);
const systemOf = request => request.messages.find(m => m.role === 'system')?.content || '';
const toCore = (requests, url) => requests.filter(r => r.url === `/etendo/sws/support${url}`);

test('flag on: the model gets check_roadmap, the rules, and the turn asks the core to skip the per-turn roadmap', async () => {
  await withTurn({ roadmap: true, user: 'roadmap-on', script: [text('ok')] }, async ({ model, requests, status }) => {
    assert.equal(status, 200);
    assert.ok(toolNames(model.requests[0]).includes('check_roadmap'));
    assert.ok(toolNames(model.requests[0]).includes('escalate_to_person'));
    assert.match(systemOf(model.requests[0]), /ALWAYS call check_roadmap BEFORE answering/);
    assert.equal(toCore(requests, '/diagnostics')[0].body.skipRoadmap, true);
  });
});

test('flag off (native only): no check_roadmap, the old prompt and the old diagnostics request', async () => {
  await withTurn({ roadmap: false, user: 'roadmap-off', script: [text('ok')] }, async ({ model, requests }) => {
    assert.ok(!toolNames(model.requests[0]).includes('check_roadmap'));
    assert.ok(toolNames(model.requests[0]).includes('escalate_to_person'));
    assert.doesNotMatch(systemOf(model.requests[0]), /check_roadmap|Roadmap, suggestions and reports/);
    assert.match(systemOf(model.requests[0]), /Product feedback:/);
    assert.equal('skipRoadmap' in toCore(requests, '/diagnostics')[0].body, false);
    assert.equal(toCore(requests, '/roadmap').length, 0);
  });
});

test('the core saying roadmap on without native changes nothing (the flag only counts on top of native)', async () => {
  await withTurn({ roadmap: true, native: false, user: 'roadmap-no-native', script: [text('ok')] }, async ({ model, requests }) => {
    assert.ok(!toolNames(model.requests[0]).includes('check_roadmap'));
    assert.ok(!toolNames(model.requests[0]).includes('escalate_to_person'));
    assert.equal(toCore(requests, '/diagnostics').length, 0);
  });
});

test('nothing on the roadmap and the user asked to pass it on: check_roadmap reaches the core and the model files the suggestion ticket', async () => {
  const script = [
    call('check_roadmap', { topic: 'cuentas financieras en todas las monedas' }),
    call('escalate_to_person', { reason: 'Quiere crear cuentas financieras en todas las monedas activas (ARS)', kind: 'suggestion' }),
    text('No tengo información registrada sobre eso. Ya pasé tu consulta al equipo de soporte.'),
  ];
  await withTurn({ roadmap: true, user: 'roadmap-chain', script, question: 'Pásale al equipo esta sugerencia: crear cuentas financieras en todas las monedas activas (ARS)' }, async ({ model, requests }) => {
    const roadmap = toCore(requests, '/roadmap');
    assert.equal(roadmap.length, 1);
    assert.deepEqual(roadmap[0].body, { topic: 'cuentas financieras en todas las monedas' });
    // The model saw the not-found answer with its guidance before it escalated.
    const toolResult = JSON.stringify(model.requests[1].messages.filter(m => m.role === 'tool'));
    assert.match(toolResult, /not_found/);
    assert.match(toolResult, /escalate_to_person \(kind .{1,8}suggestion/);
    const escalation = toCore(requests, `/conversations/${CASE_ID}/escalate`);
    assert.equal(escalation.length, 1);
    assert.equal(escalation[0].body.kind, 'suggestion');
    assert.match(escalation[0].body.reason, /cuentas financieras/);
    assert.equal(model.requests.length, 3);
  });
});

const TIKTOK = '¿Se puede conectar Etendo con TikTok Shop?';
const filed = requests => requests.filter(r => r.url.endsWith(`/conversations/${CASE_ID}/escalate`));
const lastToolResult = request => JSON.stringify(request.messages.filter(m => m.role === 'tool').at(-1));

test('a capability question (TikTok Shop) is not a request: the suggestion the model tries on its own is refused, nothing is filed, the model is told to offer', async () => {
  const script = [
    call('check_roadmap', { topic: 'integración con TikTok Shop' }),
    call('escalate_to_person', { reason: 'Conectar Etendo con TikTok Shop', kind: 'suggestion' }),
    text('Hoy no es posible y no hay nada previsto. Si quieres, paso la idea al equipo como sugerencia.'),
  ];
  await withTurn({ roadmap: true, user: 'sugg-tiktok', script, question: TIKTOK }, async ({ model, requests }) => {
    assert.equal(filed(requests).length, 0, 'no ticket reached the core');
    assert.match(lastToolResult(model.requests[2]), /not_requested/);
    assert.match(lastToolResult(model.requests[2]), /OFFER/);
  });
});

test('the user accepts an offer: "sí" after "si quieres, paso la idea al equipo" files the suggestion; a bare "sí" without an offer does not', async () => {
  const history = [
    { id: 'a0', role: 'user', parts: [{ type: 'text', text: TIKTOK }] },
    { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: 'Hoy no es posible y no hay nada previsto. Si quieres, paso la idea al equipo como sugerencia.' }] },
  ];
  const script = [call('check_roadmap', { topic: 'integración con TikTok Shop' }), call('escalate_to_person', { reason: 'Conectar Etendo con TikTok Shop', kind: 'suggestion' }), text('Hecho.')];
  await withTurn({ roadmap: true, user: 'sugg-accept', script, history, question: 'Sí, dale' }, async ({ requests }) => {
    assert.equal(filed(requests).length, 1);
    assert.equal(filed(requests)[0].body.kind, 'suggestion');
  });
  const noOffer = [history[0], { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: 'Hoy no es posible.' }] }];
  await withTurn({ roadmap: true, user: 'sugg-no-offer', script, history: noOffer, question: 'Sí' }, async ({ requests }) => {
    assert.equal(filed(requests).length, 0);
  });
});

test('an explicit request in the same message is accepted', async () => {
  const script = [call('check_roadmap', { topic: 'integración con TikTok Shop' }), call('escalate_to_person', { reason: 'Conectar Etendo con TikTok Shop', kind: 'suggestion' }), text('Hecho.')];
  await withTurn({ roadmap: true, user: 'sugg-explicit', script, question: 'Pásale al equipo esta sugerencia: conectar Etendo con TikTok Shop' }, async ({ requests }) => {
    assert.equal(filed(requests).length, 1);
  });
});

test('a failing roadmap (the core answers 404 for the endpoint) is reported to the model as unavailable, not as an error of the turn', async () => {
  const script = [call('check_roadmap', { topic: 'multimoneda' }), text('No pude consultarlo ahora.')];
  await withTurn({ roadmap: true, user: 'roadmap-down', script, answer: { status: 'found', items: [], issues: [] } }, async ({ model, status }) => {
    assert.equal(status, 200);
    assert.match(JSON.stringify(model.requests[1].messages.filter(m => m.role === 'tool')), /not_found/);
  });
});

// --- forced check_roadmap after a capability question answered from the manual alone (roadmapNudge.js) ---

const BULK_QUESTION = 'Tengo muchas facturas de proveedores en papel, ¿puedo escanearlas todas de golpe?';
const forcedTool = request => request.tool_choice?.function?.name;

test('the exact bulk-scan question: after manual_index the next step is forced to check_roadmap, and the answer is written with the result', async () => {
  const script = [
    call('manual_index', {}),
    call('check_roadmap', { topic: 'escaneo masivo de facturas de compra' }),
    text('Hoy no se puede de golpe: se escanean de una en una. Pero ya está en desarrollo el escaneo masivo de facturas de compra.'),
  ];
  const answer = { status: 'found', items: [{ title: 'Escaneo Masivo de Facturas de Compra', status: 'In progress', kind: 'roadmap item', summary: 'Subir varias facturas a la vez.' }], issues: [] };
  await withTurn({ roadmap: true, user: 'nudge-bulk', script, answer, question: BULK_QUESTION }, async ({ model, requests }) => {
    assert.equal(forcedTool(model.requests[0]), undefined, 'the first step is free');
    assert.equal(forcedTool(model.requests[1]), 'check_roadmap', 'forced after the manual lookup');
    assert.equal(forcedTool(model.requests[2]), undefined, 'and only once');
    assert.equal(toCore(requests, '/roadmap').length, 1);
    assert.equal(model.requests.length, 3);
  });
});

test('no forcing: a how-to question, a turn that already called check_roadmap, no manual/read tool used, or the flag off', async () => {
  const manualThenAnswer = [call('manual_index', {}), text('Así se hace...')];
  await withTurn({ roadmap: true, user: 'nudge-howto', script: manualThenAnswer, question: '¿Cómo creo una factura de venta?' }, async ({ model }) => {
    assert.equal(model.requests.length, 2);
    assert.equal(forcedTool(model.requests[1]), undefined);
  });
  const own = [call('manual_index', {}), call('check_roadmap', { topic: 'x' }), call('manual_index', {}), text('ok')];
  await withTurn({ roadmap: true, user: 'nudge-own', script: own, question: BULK_QUESTION }, async ({ model }) => {
    assert.equal(forcedTool(model.requests[1]), 'check_roadmap', 'forced once, as the model had not asked yet');
    assert.equal(forcedTool(model.requests[2]), undefined);
    assert.equal(forcedTool(model.requests[3]), undefined);
  });
  await withTurn({ roadmap: true, user: 'nudge-notools', script: [text('No se puede.')], question: BULK_QUESTION }, async ({ model }) => {
    assert.equal(model.requests.length, 1);
  });
  await withTurn({ roadmap: false, user: 'nudge-off', script: manualThenAnswer, question: BULK_QUESTION }, async ({ model }) => {
    assert.equal(model.requests.length, 2);
    assert.equal(forcedTool(model.requests[1]), undefined, 'flag off: the call is exactly as before');
    assert.deepEqual(model.requests[1].tool_choice, model.requests[0].tool_choice);
  });
});
