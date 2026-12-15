/**
 * Server-side lookups, per-turn model and prompt cache end to end: doubles for the core and a scripted model (the cheap
 * plan call is the non-streaming one, the chat steps stream).
 *
 * @covers tools/ai-bff/src/server.js
 * @covers tools/ai-bff/src/preLookup.js
 * @covers tools/ai-bff/src/promptCache.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { buildIndex } from '../scripts/build-code-index.mjs';

const HAS_RG = (() => { try { execFileSync('rg', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const SESSION = '3f8fad5b-d9cb-469f-a165-70867728950e';
const core = { requests: [] };
const coreServer = http.createServer((req, res) => {
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : undefined;
    core.requests.push({ method: req.method, url: req.url, body });
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/etendo/sws/support/capabilities') {
      return res.end(JSON.stringify({ unifiedSupportCopilot: true, copilotNativeSupport: true, supportRoadmapTool: true, supportCodeSearch: true }));
    }
    if (req.url === '/etendo/sws/support/conversations') return res.end(JSON.stringify({ conversations: [] }));
    if (req.url === '/etendo/sws/support/diagnostics') return res.end(JSON.stringify({ roadmap: [], issues: [], knownErrors: [] }));
    if (req.url === '/etendo/sws/support/roadmap') return res.end(JSON.stringify({ status: 'found', items: [{ tipo: 'issue', titulo: 'ROADMAP-ITEM-TITLE', estado: 'En desarrollo', descripcion: 'ROADMAP-SECRET-DESC' }], issues: [] }));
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
process.env.ETENDO_MCP_URL = `http://127.0.0.1:${coreServer.address().port}/etendo/sws/mcp`;
delete process.env.ETENDO_SUPPORT_URL;
process.env.ETGO_SUPPORT_BFF_SECRET = 'bff-test-secret';
delete process.env.AI_BFF_PRELOOKUP;
const { chatStoreKey, createServer, historyStore } = await import('../src/server.js');
test.after(() => coreServer.close());

/** The plan call is non-streaming (generateText): `plan` is its text, or 'fail' for a 500. Chat steps stream the scripted text. */
async function scriptedModel({ plan, answer = 'Respuesta final.' }) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      requests.push(body);
      if (!body.stream) {
        if (plan === 'fail') { res.writeHead(500); return res.end('{"error":"down"}'); }
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ id: 'p1', object: 'chat.completion', created: 0, model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: plan }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } }));
      }
      const chunk = data => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 0, model: body.model, ...data })}\n\n`;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: answer } }] }));
      res.write(chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }));
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, requests, baseURL: `http://127.0.0.1:${server.address().port}/v1` };
}

function fixtureIndex() {
  const root = mkdtempSync(join(tmpdir(), 'prelookup-server-'));
  const file = join(root, 'src', 'etendo_core', 'src-db', 'database', 'model', 'functions', 'AD_SEQUENCE_DOC.xml');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, ['<function name="AD_SEQUENCE_DOC">', '  UPDATE AD_Sequence SET CurrentNext = CurrentNext + IncrementNo;', '</function>'].join('\n'));
  const out = join(root, 'index');
  buildIndex({ out, sources: { etendo_core: join(root, 'src', 'etendo_core') } });
  return { out, done: () => rmSync(root, { recursive: true, force: true }) };
}

const ENV = ['OPENCODE_API_KEY', 'OPENCODE_BASE_URL', 'AI_BFF_TRACE', 'AI_BFF_CODE_INDEX_DIR', 'AI_BFF_PROMPT_CACHE', 'AI_BFF_CODE_STRONG_MODEL', 'SUPPORT_STRONG_MODEL', 'AI_BFF_PRELOOKUP'];

async function turn({ question, plan, answer, env = {}, user, supportContext }) {
  core.requests = [];
  const model = await scriptedModel({ plan, answer });
  const bff = createServer();
  await new Promise(resolve => bff.listen(0, '127.0.0.1', resolve));
  const saved = Object.fromEntries(ENV.map(name => [name, process.env[name]]));
  Object.assign(process.env, { OPENCODE_API_KEY: 'configured-test-value', OPENCODE_BASE_URL: model.baseURL, AI_BFF_TRACE: 'off' });
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  const cookie = `__Host-go_session=${user}`;
  try {
    const response = await fetch(`http://127.0.0.1:${bff.address().port}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Go-CSRF': 'c', Origin: 'https://app.etendo.cloud', 'x-opencode-session': SESSION },
      body: JSON.stringify({ messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: question }] }], locale: 'es_AR', ...(supportContext ? { supportContext } : {}) }),
    });
    const streamed = await response.text();
    return { model, requests: core.requests, streamed, plans: model.requests.filter(r => !r.stream), steps: model.requests.filter(r => r.stream) };
  } finally {
    historyStore.delete(chatStoreKey({ cookie }, SESSION));
    bff.close(); model.server.close();
    for (const name of ENV) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; }
  }
}

const PLAN = JSON.stringify({ roadmap_topic: 'modificar documentos completados', code_terms: ['AD_Sequence', 'CurrentNext'], area: 'invoice' });
const RULE = '¿Puedo modificar una factura de venta que ya está completada?';
const BEHAVIOUR = 'Si borro una factura en borrador, ¿su número se vuelve a usar en la siguiente?';

test('a rule question: the server asks the cheap model for the arguments, runs the roadmap, the search and the read, and the first step already has them', { skip: !HAS_RG && 'ripgrep (rg) is not installed' }, async () => {
  const fx = fixtureIndex();
  try {
    const { plans, steps, requests, streamed } = await turn({ question: RULE, plan: PLAN, user: 'pre-rule', env: { AI_BFF_CODE_INDEX_DIR: fx.out } });
    assert.equal(plans.length, 1, 'one plan call');
    assert.equal(plans[0].tools, undefined, 'without tools');
    assert.equal(steps.length, 1, 'the model answers at its first step: no forced step was needed');
    assert.ok(typeof steps[0].tool_choice !== 'object', 'and nothing was forced');
    const messages = steps[0].messages;
    const call = messages.findLast(m => m.tool_calls);
    assert.deepEqual(call.tool_calls.map(c => c.function.name), ['check_roadmap', 'search_code', 'read_code']);
    assert.equal(messages.at(-1).role, 'tool', 'the results are the last thing the model sees');
    assert.equal(messages.filter(m => m.role === 'tool').length, 3);
    const results = messages.filter(m => m.role === 'tool').map(m => m.content).join('\n');
    assert.match(results, /ROADMAP-ITEM-TITLE/, 'the roadmap result is in the conversation');
    assert.match(results, /CurrentNext/, 'and the code excerpt');
    assert.match(results, /IncrementNo/, 'and the read of the top match');
    assert.equal(requests.filter(r => r.url.endsWith('/roadmap')).length, 1);
    assert.equal(requests.find(r => r.url.endsWith('/roadmap')).body.topic, 'modificar documentos completados');
    assert.ok(!/ROADMAP-ITEM-TITLE|ROADMAP-SECRET-DESC|CurrentNext|IncrementNo|AD_SEQUENCE_DOC|etendo_core/.test(streamed), 'none of it reaches the browser');
    assert.match(streamed, /Respuesta final/);
  } finally { fx.done(); }
});

test('a behaviour question: code only (no roadmap call), the tool exchange is not kept in the history', { skip: !HAS_RG && 'ripgrep (rg) is not installed' }, async () => {
  const fx = fixtureIndex();
  try {
    const { steps, requests } = await turn({ question: BEHAVIOUR, plan: PLAN, user: 'pre-behaviour', env: { AI_BFF_CODE_INDEX_DIR: fx.out } });
    assert.deepEqual(steps[0].messages.findLast(m => m.tool_calls).tool_calls.map(c => c.function.name), ['search_code', 'read_code']);
    assert.equal(requests.filter(r => r.url.endsWith('/roadmap')).length, 0);
    assert.equal(historyStore.get(chatStoreKey({ cookie: '__Host-go_session=pre-behaviour' }, SESSION)), undefined, 'cleaned by the test');
  } finally { fx.done(); }
});

test('a capability question that is not a rule one: the roadmap only; and a plain question: no plan call at all', async () => {
  const roadmapOnly = await turn({ question: '¿Puedo importar todos los pedidos de golpe?', plan: PLAN, user: 'pre-cap' });
  assert.equal(roadmapOnly.plans.length, 1);
  assert.deepEqual(roadmapOnly.steps[0].messages.findLast(m => m.tool_calls).tool_calls.map(c => c.function.name), ['check_roadmap']);
  const plain = await turn({ question: 'Hola, ¿dónde veo mis clientes?', plan: PLAN, user: 'pre-plain' });
  assert.equal(plain.plans.length, 0, 'the cheap call is paid only by turns that can use a lookup');
  assert.ok(!plain.steps[0].messages.some(m => m.role === 'tool'));
});

test('the plan call fails: no pre-lookup and the turn goes on (the forced-choice nudges stay as the fallback)', async () => {
  const { plans, steps, streamed } = await turn({ question: RULE, plan: 'fail', user: 'pre-fail' });
  assert.equal(plans.length, 1);
  assert.ok(!steps[0].messages.some(m => m.role === 'tool' || m.tool_calls));
  assert.match(streamed, /Respuesta final/);
});

test('AI_BFF_PRELOOKUP=off: no plan call, no lookup', async () => {
  const { plans, steps } = await turn({ question: RULE, plan: PLAN, user: 'pre-off', env: { AI_BFF_PRELOOKUP: 'off' } });
  assert.equal(plans.length, 0);
  assert.ok(!steps[0].messages.some(m => m.role === 'tool'));
});

test('support-code-strong-model: a code turn runs on the strong model, the plan call and every other turn on the base one', async () => {
  const env = { AI_BFF_CODE_STRONG_MODEL: 'on', SUPPORT_STRONG_MODEL: 'strong-model-x' };
  const code = await turn({ question: BEHAVIOUR, plan: PLAN, user: 'strong-code', env });
  assert.equal(code.steps[0].model, 'strong-model-x');
  assert.notEqual(code.plans[0].model, 'strong-model-x', 'the cheap plan call stays on the base model');
  const roadmapOnly = await turn({ question: '¿Puedo importar todos los pedidos de golpe?', plan: PLAN, user: 'strong-cap', env });
  assert.notEqual(roadmapOnly.steps[0].model, 'strong-model-x');
  const plain = await turn({ question: 'Hola, ¿dónde veo mis clientes?', plan: PLAN, user: 'strong-plain', env });
  assert.notEqual(plain.steps[0].model, 'strong-model-x');
  const flagOff = await turn({ question: BEHAVIOUR, plan: PLAN, user: 'strong-off', env: { SUPPORT_STRONG_MODEL: 'strong-model-x' } });
  assert.notEqual(flagOff.steps[0].model, 'strong-model-x', 'without the flag the strong model is not used');
});

test('support-prompt-cache: the stable prompt is a cache breakpoint, the per-turn context comes after it, the last message is the second breakpoint; off, the request is the old one', async () => {
  const supportContext = { route: '/sales-invoice', title: 'Facturas de venta' };
  const on = await turn({ question: 'Hola, ¿dónde veo mis clientes?', plan: PLAN, user: 'cache-on', env: { AI_BFF_PROMPT_CACHE: 'on' }, supportContext });
  const system = on.steps[0].messages.filter(m => m.role === 'system');
  assert.deepEqual(system[0].cache_control, { type: 'ephemeral' });
  assert.ok(system[0].content.length > 1000);
  assert.deepEqual(on.steps[0].cache_control_injection_points, [{ location: 'message', index: -1 }]);
  if (system.length > 1) assert.equal(system[1].cache_control, undefined, 'the per-turn part is outside the prefix');
  const off = await turn({ question: 'Hola, ¿dónde veo mis clientes?', plan: PLAN, user: 'cache-off', supportContext });
  assert.ok(off.steps[0].messages.filter(m => m.role === 'system').every(m => m.cache_control === undefined));
  assert.equal(off.steps[0].cache_control_injection_points, undefined);
  assert.equal(system[0].content + (system[1]?.content || ''), off.steps[0].messages.find(m => m.role === 'system').content, 'same prompt text, only split');
});
