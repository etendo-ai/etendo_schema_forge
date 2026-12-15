/**
 * @covers tools/ai-bff/src/server.js
 * @covers tools/ai-bff/src/codeNudge.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// Flag `support-code-search` (forced search_code step, codeNudge.js) end to end with doubles for the core (capabilities, diagnostics, roadmap,
// escalation, MCP) and a scripted model: the tool exists only with the flag, the turn asks the core to skip the
// per-turn roadmap, and the model's check_roadmap -> escalate_to_person chain reaches the core as a ticket.

const SESSION = '1f8fad5b-d9cb-469f-a165-70867728950e';
const CASE_ID = '1F8FAD5BD9CB469FA16570867728950E';

const core = { roadmap: false, code: false, codeAnswer: { status: 'found', results: [{ repo: 'r', path: 'p', fragmento: 'f' }] }, native: true, answer: { status: 'not_found', items: [], issues: [] }, requests: [] };
const coreServer = http.createServer((req, res) => {
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : undefined;
    core.requests.push({ method: req.method, url: req.url, body });
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/etendo/sws/support/capabilities') {
      return res.end(JSON.stringify({ unifiedSupportCopilot: true, copilotNativeSupport: core.native, supportRoadmapTool: core.roadmap, supportCodeSearch: core.code }));
    }
    if (req.url === '/etendo/sws/support/conversations') return res.end(JSON.stringify({ conversations: [] }));
    if (req.url === '/etendo/sws/support/diagnostics') return res.end(JSON.stringify({ roadmap: [], issues: [], knownErrors: [] }));
    if (req.url === '/etendo/sws/support/code-search') return res.end(JSON.stringify(core.codeAnswer));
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
async function scriptedModel(script) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw);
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
  return { server, requests, baseURL: `http://127.0.0.1:${server.address().port}/v1` };
}

async function withTurn({ roadmap = false, code = false, native = true, script, user, answer, question = '¿se está desarrollando que las cuentas financieras se puedan crear en todas las monedas activas (ARS)?' }, run) {
  Object.assign(core, { roadmap, code, native, requests: [], answer: answer || { status: 'not_found', items: [], issues: [] } });
  const model = await scriptedModel(script);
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
      body: JSON.stringify({ messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: question }] }], locale: 'es_AR' }),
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


const INVOICE_Q = 'Si borro una factura de venta en borrador, ¿su número se vuelve a usar en la siguiente factura?';
const BULK_Q = 'Tengo muchas facturas de proveedores en papel, ¿puedo escanearlas todas de golpe?';
const forcedTool = request => request.tool_choice?.function?.name;

test('the invoice-number question answered from the manual alone: the next step is forced to search_code, once, and the answer follows', async () => {
  const script = [
    call('manual_index', {}),
    call('search_code', { query: 'documentno sequence delete draft invoice' }),
    text('No: el número no se vuelve a usar; la siguiente factura toma el siguiente de la serie.'),
  ];
  await withTurn({ code: true, user: 'code-invoice', script, question: INVOICE_Q }, async ({ model, requests }) => {
    assert.equal(forcedTool(model.requests[0]), undefined, 'the first step is free');
    assert.equal(forcedTool(model.requests[1]), 'search_code', 'forced after the manual lookup');
    assert.equal(forcedTool(model.requests[2]), undefined, 'and only once');
    assert.equal(toCore(requests, '/code-search').length, 1);
    assert.equal(model.requests.length, 3);
  });
});

test('a second search is the model\'s own choice: the step after the forced one is free', async () => {
  const script = [call('manual_index', {}), call('search_code', { query: 'a b' }), call('search_code', { query: 'c d' }), text('Listo.')];
  await withTurn({ code: true, user: 'code-two', script, question: INVOICE_Q }, async ({ model, requests }) => {
    assert.equal(forcedTool(model.requests[1]), 'search_code');
    assert.equal(forcedTool(model.requests[2]), undefined);
    assert.equal(forcedTool(model.requests[3]), undefined);
    assert.equal(toCore(requests, '/code-search').length, 2);
  });
});

test('no forcing: a how-to question, search_code already called by the model, no read tool used, flag off', async () => {
  const manualThenAnswer = [call('manual_index', {}), text('Así se hace...')];
  await withTurn({ code: true, user: 'code-howto', script: manualThenAnswer, question: '¿Cómo creo una factura de venta?' }, async ({ model }) => {
    assert.equal(model.requests.length, 2);
    assert.equal(forcedTool(model.requests[1]), undefined);
  });
  const own = [call('manual_index', {}), call('search_code', { query: 'x y' }), call('manual_index', {}), text('ok')];
  await withTurn({ code: true, user: 'code-own', script: own, question: INVOICE_Q }, async ({ model }) => {
    assert.equal(forcedTool(model.requests[1]), 'search_code', 'forced once, as the model had not asked yet');
    assert.equal(forcedTool(model.requests[2]), undefined);
    assert.equal(forcedTool(model.requests[3]), undefined);
  });
  await withTurn({ code: true, user: 'code-notools', script: [text('No lo sé.')], question: INVOICE_Q }, async ({ model }) => {
    assert.equal(model.requests.length, 1);
  });
  await withTurn({ code: false, user: 'code-off', script: manualThenAnswer, question: INVOICE_Q }, async ({ model }) => {
    assert.equal(model.requests.length, 2);
    assert.equal(forcedTool(model.requests[1]), undefined, 'flag off: the call is exactly as before');
    assert.deepEqual(model.requests[1].tool_choice, model.requests[0].tool_choice);
  });
});

test('both flags: a capability question takes the roadmap step, a behaviour question the code step, never two forced steps in a row', async () => {
  await withTurn({ code: true, roadmap: true, user: 'both-cap', script: [call('manual_index', {}), call('check_roadmap', { topic: 'escaneo' }), text('ok')], question: BULK_Q }, async ({ model }) => {
    assert.equal(forcedTool(model.requests[1]), 'check_roadmap');
    assert.equal(forcedTool(model.requests[2]), undefined);
  });
  await withTurn({ code: true, roadmap: true, user: 'both-beh', script: [call('manual_index', {}), call('search_code', { query: 'a b' }), text('ok')], question: INVOICE_Q }, async ({ model }) => {
    assert.equal(forcedTool(model.requests[1]), 'search_code');
    assert.equal(forcedTool(model.requests[2]), undefined);
  });
  // A question that is both ("¿se puede reutilizar…? ¿qué pasa si…?"): the code step first, then a FREE step, then at most the roadmap one.
  const both = '¿Se puede reutilizar el número de una factura borrada? ¿Qué pasa si la borro?';
  await withTurn({ code: true, roadmap: true, user: 'both-both', script: [call('manual_index', {}), call('search_code', { query: 'a b' }), call('manual_index', {}), call('check_roadmap', { topic: 'x y' }), text('ok')], question: both }, async ({ model }) => {
    assert.equal(forcedTool(model.requests[1]), 'search_code');
    assert.equal(forcedTool(model.requests[2]), undefined, 'free step right after a forced one');
    assert.equal(forcedTool(model.requests[3]), 'check_roadmap', 'then the roadmap gate may still close');
    assert.equal(forcedTool(model.requests[4]), undefined);
  });
});
