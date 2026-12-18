/**
 * Server-side roadmap lookup, prompt cache and consult_code (the code as an escalation step on the strong model) end to end:
 * doubles for the core and scripted models. Three kinds of model request tell themselves apart: the chat steps stream,
 * the sub-call of consult_code is non-streaming WITH tools, the cheap plan call is non-streaming without tools.
 *
 * @covers tools/ai-bff/src/server.js
 * @covers tools/ai-bff/src/preLookup.js
 * @covers tools/ai-bff/src/promptCache.js
 * @covers tools/ai-bff/src/consultCode.js
 * @covers tools/ai-bff/src/usage.js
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
const core = { requests: [], features: undefined };
const coreServer = http.createServer((req, res) => {
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : undefined;
    core.requests.push({ method: req.method, url: req.url, body });
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/etendo/sws/support/capabilities') {
      return res.end(JSON.stringify({ unifiedSupportCopilot: true, copilotNativeSupport: true, supportRoadmapTool: true, supportCodeSearch: true, ...(core.features ? { supportUserFeatures: true } : {}) }));
    }
    // Flag `support-user-features`: only for the tests that set `core.features` (`'down'` answers a 500).
    if (req.url === '/etendo/sws/support/features') {
      if (core.features === 'down') { res.writeHead(500); return res.end('{}'); }
      return res.end(JSON.stringify(core.features || { features: [] }));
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

const text = content => ({ text: content });
const call = (name, args) => ({ toolCall: { name, args } });
const usage = (input, output, cost, cached = 0) => ({ prompt_tokens: input, completion_tokens: output, total_tokens: input + output, cost, prompt_tokens_details: { cached_tokens: cached } });

/**
 * `main`: the chat steps (streamed), `sub`: the consult_code sub-call steps (JSON, with tools), `plan`: the roadmap topic call
 * (JSON, no tools; 'fail' for a 500). Each step is a text or one tool call; every answer reports usage.
 */
async function scriptedModel({ main = [text('Respuesta final.')], sub = [], plan }) {
  const requests = [];
  const counters = { main: 0, sub: 0 };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      const kind = body.stream ? 'main' : body.tools?.length ? 'sub' : 'plan';
      requests.push({ ...body, kind });
      if (kind === 'plan') {
        if (plan === 'fail') { res.writeHead(500); return res.end('{"error":"down"}'); }
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ id: 'p1', object: 'chat.completion', created: 0, model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: plan }, finish_reason: 'stop' }], usage: usage(10, 10, 0.0001) }));
      }
      const step = (kind === 'main' ? main : sub)[counters[kind]++] || text('ok');
      if (kind === 'sub') {
        res.setHeader('Content-Type', 'application/json');
        const message = step.toolCall
          ? { role: 'assistant', content: null, tool_calls: [{ id: `sub_${counters.sub}`, type: 'function', function: { name: step.toolCall.name, arguments: JSON.stringify(step.toolCall.args) } }] }
          : { role: 'assistant', content: step.text };
        return res.end(JSON.stringify({ id: 's1', object: 'chat.completion', created: 0, model: body.model, choices: [{ index: 0, message, finish_reason: step.toolCall ? 'tool_calls' : 'stop' }], usage: usage(5000, 100, 0.02, 4000) }));
      }
      const chunk = data => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 0, model: body.model, ...data })}\n\n`;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (step.toolCall) {
        res.write(chunk({ choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: `call_${counters.main}`, type: 'function', function: { name: step.toolCall.name, arguments: JSON.stringify(step.toolCall.args) } }] } }] }));
        res.write(chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }));
      } else {
        res.write(chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: step.text } }] }));
        res.write(chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }));
      }
      res.write(chunk({ choices: [], usage: usage(1000, 20, 0.001) }));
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

async function turn({ question, env = {}, user, supportContext, ...script }) {
  core.requests = [];
  const model = await scriptedModel(script);
  const bff = createServer();
  await new Promise(resolve => bff.listen(0, '127.0.0.1', resolve));
  const saved = Object.fromEntries(ENV.map(name => [name, process.env[name]]));
  Object.assign(process.env, { OPENCODE_API_KEY: 'configured-test-value', OPENCODE_BASE_URL: model.baseURL, AI_BFF_TRACE: 'off' });
  for (const name of ENV.slice(3)) delete process.env[name];
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  const cookie = `__Host-go_session=${user}`;
  try {
    const response = await fetch(`http://127.0.0.1:${bff.address().port}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Go-CSRF': 'c', Origin: 'https://app.etendo.cloud', 'x-opencode-session': SESSION },
      body: JSON.stringify({ messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: question }] }], locale: 'es_AR', ...(supportContext ? { supportContext } : {}) }),
    });
    const streamed = await response.text();
    // The usage event is posted without waiting: give it a moment.
    for (let i = 0; i < 40 && !core.requests.some(r => r.url.endsWith('/neo/usage')); i++) await new Promise(r => setTimeout(r, 25));
    const usageEvent = core.requests.find(r => r.url.endsWith('/neo/usage'))?.body?.events?.[0];
    const by = kind => model.requests.filter(r => r.kind === kind);
    return { model, requests: core.requests, streamed, usageEvent, plans: by('plan'), steps: by('main'), subs: by('sub') };
  } finally {
    historyStore.delete(chatStoreKey({ cookie }, SESSION));
    bff.close(); model.server.close();
    for (const name of ENV) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; }
  }
}

const PLAN = JSON.stringify({ roadmap_topic: 'modificar documentos completados' });
const BEHAVIOUR = 'Si borro una factura en borrador, ¿su número se vuelve a usar en la siguiente?';
const RULE = '¿Puedo modificar una factura de venta que ya está completada?';
const toolNames = request => (request.tools || []).map(t => t.function?.name).sort();
const systemOf = request => request.messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
const CONSULT = { AI_BFF_CODE_STRONG_MODEL: 'on', SUPPORT_STRONG_MODEL: 'strong-model-x' };
const FINDING = JSON.stringify({ confidence: 'confirmed', finding: 'El número definitivo se asigna al completar el documento; un borrador eliminado no consume ninguno. Ver C_Invoice.java y `DocumentNo`.' });

test('consult mode, the manual settles it: the base model answers, consult_code is not called and nothing runs on the strong model', async () => {
  const r = await turn({ question: BEHAVIOUR, user: 'cc-manual', env: CONSULT, main: [text('Respuesta del manual.')] });
  assert.equal(r.steps.length, 1);
  assert.equal(r.subs.length, 0);
  assert.ok(!r.model.requests.some(q => q.model === 'strong-model-x'), 'no request on the strong model');
  assert.notEqual(r.steps[0].model, 'strong-model-x');
  assert.match(r.streamed, /Respuesta del manual/);
  assert.equal(r.usageEvent.properties.consultCodeRuns, undefined);
});

test('consult mode: the base model sees consult_code only (not search_code or read_code), the rules say manual first, once, never mentioned; the hint comes after the cache prefix', async () => {
  const r = await turn({ question: BEHAVIOUR, user: 'cc-tools', env: { ...CONSULT, AI_BFF_PROMPT_CACHE: 'on' } });
  const names = toolNames(r.steps[0]);
  assert.ok(names.includes('consult_code'));
  assert.ok(!names.includes('search_code') && !names.includes('read_code'));
  const system = r.steps[0].messages.filter(m => m.role === 'system');
  assert.match(system[0].content, /AT MOST ONCE per answer/);
  assert.match(system[0].content, /First answer from what you already have/);
  assert.match(system[0].content, /NEVER tell the user you consulted anything/);
  assert.ok(!system[0].content.includes('looks like one about how the product behaves'), 'the hint is not in the cached prefix');
  assert.match(system.at(-1).content, /consult_code is the next step \(once\)/);
  const plain = await turn({ question: 'Hola, ¿dónde veo mis clientes?', user: 'cc-plain', env: CONSULT });
  assert.ok(!systemOf(plain.steps[0]).includes('looks like one about how the product behaves'), 'a plain question gets no hint');
});

test('inconclusive: consult_code runs a bounded sub-call on the strong model with the code tools, the base model answers from the finding; none of it reaches the browser; the sub-call is counted', { skip: !HAS_RG && 'ripgrep (rg) is not installed' }, async () => {
  const fx = fixtureIndex();
  try {
    const path = 'etendo_core/src-db/database/model/functions/AD_SEQUENCE_DOC.xml';
    const r = await turn({
      question: BEHAVIOUR, user: 'cc-consult', env: { ...CONSULT, AI_BFF_CODE_INDEX_DIR: fx.out },
      main: [call('consult_code', { question: '¿Se reutiliza el número de un borrador eliminado?', context: 'El manual no lo dice.' }), text('No se reutiliza: el número se asigna al completar.')],
      sub: [call('search_code', { terms: ['AD_Sequence', 'CurrentNext'] }), call('read_code', { path, from: 1, to: 3 }), text(FINDING)],
    });
    assert.equal(r.subs.length, 3, 'three sub-call steps (bounded)');
    assert.ok(r.subs.every(q => q.model === 'strong-model-x'), 'on the strong model');
    assert.deepEqual(toolNames(r.subs[0]), ['read_code', 'search_code'], 'with the code tools');
    assert.match(JSON.stringify(r.subs[0].messages), /¿Se reutiliza el número de un borrador eliminado\?/);
    assert.match(JSON.stringify(r.subs[1].messages), /CurrentNext/, 'the sub-model sees the excerpt');
    assert.match(JSON.stringify(r.subs[2].messages), /IncrementNo/, 'and what read_code returns');
    assert.equal(r.steps.length, 2);
    assert.ok(r.steps.every(q => q.model !== 'strong-model-x'), 'the base model answers');
    const results = r.steps[1].messages.filter(m => m.role === 'tool').map(m => m.content).join('\n');
    assert.match(results, /"confidence":"confirmed"/);
    assert.match(results, /un borrador eliminado no consume ninguno/);
    assert.ok(!/C_Invoice\.java|`DocumentNo`/.test(results), 'paths and code spans are scrubbed from the finding');
    assert.ok(!/un borrador eliminado no consume|CurrentNext|IncrementNo|AD_SEQUENCE_DOC|etendo_core|Ver C_Invoice/.test(r.streamed), 'the browser stream carries none of it');
    assert.match(r.streamed, /"status":"found"/);
    assert.match(r.streamed, /No se reutiliza/);
    const p = r.usageEvent.properties;
    assert.equal(p.consultCodeRuns, 1);
    assert.equal(p.consultCodeModel, 'strong-model-x');
    assert.equal(p.consultCodeSteps, 3);
    assert.equal(p.consultCodeInputTokens, 15000);
    assert.equal(p.inputTokens, 2000 + 15000, 'main steps plus the sub-call');
    assert.ok(Math.abs(r.usageEvent.costUsd - (0.002 + 0.06)) < 1e-9);
    assert.ok(Math.abs(p.consultCodeCostUsd - 0.06) < 1e-9);
    assert.equal(p.steps, 2);
  } finally { fx.done(); }
});

test('consult_code at most once per turn: a second call gets the first answer back without another sub-call', { skip: !HAS_RG && 'ripgrep (rg) is not installed' }, async () => {
  const fx = fixtureIndex();
  try {
    const q = { question: '¿Se reutiliza el número de un borrador eliminado?' };
    const r = await turn({
      question: BEHAVIOUR, user: 'cc-once', env: { ...CONSULT, AI_BFF_CODE_INDEX_DIR: fx.out },
      main: [call('consult_code', q), call('consult_code', { question: 'otra vez, por favor, lo mismo' }), text('Listo.')],
      sub: [text(FINDING)],
    });
    assert.equal(r.subs.length, 1);
    assert.equal(r.steps.length, 3);
  } finally { fx.done(); }
});

test('not confirmed: the base model gets "not_found" with the guidance to say it cannot confirm and offer a person', { skip: !HAS_RG && 'ripgrep (rg) is not installed' }, async () => {
  const fx = fixtureIndex();
  try {
    const r = await turn({
      question: BEHAVIOUR, user: 'cc-notconfirmed', env: { ...CONSULT, AI_BFF_CODE_INDEX_DIR: fx.out },
      main: [call('consult_code', { question: '¿Se reutiliza el número de un borrador eliminado?' }), text('No puedo confirmarlo.')],
      sub: [text(JSON.stringify({ confidence: 'not_confirmed', finding: 'No encontré qué decide esto.' }))],
    });
    const results = r.steps[1].messages.filter(m => m.role === 'tool').map(m => m.content).join('\n');
    assert.match(results, /"status":"not_found"/);
    assert.match(results, /"confidence":"not_confirmed"/);
    assert.match(results, /offer to pass it to a person/);
  } finally { fx.done(); }
});

test('the sub-model does not answer in the expected JSON: it reads as not confirmed and the turn goes on', { skip: !HAS_RG && 'ripgrep (rg) is not installed' }, async () => {
  const fx = fixtureIndex();
  try {
    const r = await turn({
      question: BEHAVIOUR, user: 'cc-fail', env: { ...CONSULT, AI_BFF_CODE_INDEX_DIR: fx.out },
      main: [call('consult_code', { question: '¿Se reutiliza el número de un borrador eliminado?' }), text('No puedo confirmarlo.')],
      sub: [text('this is not json')],
    });
    const results = r.steps[1].messages.filter(m => m.role === 'tool').map(m => m.content).join('\n');
    assert.match(results, /"status":"not_found"/, 'an answer that is not the expected JSON reads as not confirmed');
    assert.match(r.streamed, /No puedo confirmarlo/);
  } finally { fx.done(); }
});

test('strong model not configured: the same sub-call runs on the base model', { skip: !HAS_RG && 'ripgrep (rg) is not installed' }, async () => {
  const fx = fixtureIndex();
  try {
    const r = await turn({
      question: BEHAVIOUR, user: 'cc-nostrong', env: { AI_BFF_CODE_STRONG_MODEL: 'on', SUPPORT_STRONG_MODEL: undefined, AI_BFF_CODE_INDEX_DIR: fx.out },
      main: [call('consult_code', { question: '¿Se reutiliza el número de un borrador eliminado?' }), text('No se reutiliza.')],
      sub: [text(FINDING)],
    });
    assert.equal(r.subs.length, 1);
    assert.equal(r.subs[0].model, r.steps[0].model, 'the base model');
    assert.equal(r.usageEvent.properties.consultCodeModel, r.steps[0].model);
    assert.match(r.streamed, /No se reutiliza/);
  } finally { fx.done(); }
});

test('without support-code-strong-model: the base model gets search_code and read_code as before, no consult_code', { skip: !HAS_RG && 'ripgrep (rg) is not installed' }, async () => {
  const fx = fixtureIndex();
  try {
    const r = await turn({ question: BEHAVIOUR, user: 'cc-off', env: { SUPPORT_STRONG_MODEL: 'strong-model-x', AI_BFF_CODE_INDEX_DIR: fx.out } });
    const names = toolNames(r.steps[0]);
    assert.ok(names.includes('search_code') && names.includes('read_code'));
    assert.ok(!names.includes('consult_code'));
    assert.ok(r.steps.every(q => q.model !== 'strong-model-x'), 'and no turn-level switch to the strong model');
    assert.equal(r.subs.length, 0);
  } finally { fx.done(); }
});

test('no code lookup and no model switch up front, for a behaviour or a rule question', async () => {
  const r = await turn({ question: RULE, user: 'cc-nocode', env: CONSULT, plan: PLAN });
  assert.equal(r.plans.length, 1, 'only the roadmap topic call (a rule question is also a capability one)');
  assert.deepEqual(r.steps[0].messages.findLast(m => m.tool_calls).tool_calls.map(c => c.function.name), ['check_roadmap'], 'the roadmap lookup stays');
  assert.ok(!r.steps[0].messages.some(m => m.role === 'tool' && /search_code|read_code/.test(JSON.stringify(m))));
  assert.ok(r.steps.every(q => q.model !== 'strong-model-x'));
  const behaviour = await turn({ question: BEHAVIOUR, user: 'cc-nocode2', env: CONSULT, plan: PLAN });
  assert.equal(behaviour.plans.length, 0, 'a behaviour question that is not a capability one makes no up-front call at all');
  assert.ok(!behaviour.steps[0].messages.some(m => m.role === 'tool'));
});

test('the roadmap lookup: a capability question gets check_roadmap before the first step; none of it reaches the browser', async () => {
  const { plans, steps, requests, streamed } = await turn({ question: '¿Puedo importar todos los pedidos de golpe?', plan: PLAN, user: 'pre-cap' });
  assert.equal(plans.length, 1);
  assert.equal(plans[0].tools, undefined);
  assert.ok(typeof steps[0].tool_choice !== 'object', 'nothing was forced');
  assert.deepEqual(steps[0].messages.findLast(m => m.tool_calls).tool_calls.map(c => c.function.name), ['check_roadmap']);
  assert.equal(steps[0].messages.at(-1).role, 'tool');
  assert.match(steps[0].messages.filter(m => m.role === 'tool').map(m => m.content).join('\n'), /ROADMAP-ITEM-TITLE/);
  assert.equal(requests.find(r => r.url.endsWith('/roadmap')).body.topic, 'modificar documentos completados');
  assert.ok(!/ROADMAP-ITEM-TITLE|ROADMAP-SECRET-DESC/.test(streamed));
});

const REMESAS = { features: [
  { key: 'sepa-remittances', enabled: false, jira: 'ETP-6148', title: 'Remesas de cobros y pagos' },
  { key: 'recurring-invoices', enabled: true, jira: 'ETP-1', title: 'Facturas recurrentes' },
] };

test('the features lookup: a capability question on an account with support-user-features gets the not-enabled note before the first step; none of it reaches the browser', async () => {
  core.features = REMESAS;
  try {
    const r = await turn({ question: '¿Puedo generar remesas de cobros para mandar al banco?', plan: PLAN, user: 'pre-feat' });
    const calls = r.steps[0].messages.findLast(m => m.tool_calls).tool_calls.map(c => c.function.name).sort();
    assert.deepEqual(calls, ['check_roadmap', 'my_features'], 'roadmap and features, in one exchange before the first step');
    const results = r.steps[0].messages.filter(m => m.role === 'tool').map(m => m.content).join('\n');
    assert.match(results, /not_available_in_this_account":\["Remesas de cobros y pagos"\]/);
    assert.match(results, /available_in_this_account":\["Facturas recurrentes"\]/);
    assert.doesNotMatch(results, /sepa-remittances|ETP-6148|recurring-invoices/);
    assert.match(systemOf(r.steps[0]), /not_available_in_this_account/, 'the prompt rule is there');
    assert.equal(r.requests.filter(q => q.url.endsWith('/features')).length, 1, 'the core is asked once');
    assert.ok(!/Remesas de cobros|Facturas recurrentes|not_available_in_this_account/.test(r.streamed), 'model-only: not in the stream');
  } finally { core.features = undefined; }
});

test('the features lookup: a how-to question with no roadmap lookup still gets it; the core failing or AI_BFF_PRELOOKUP=off means no note and the turn goes on', async () => {
  core.features = REMESAS;
  try {
    const howTo = await turn({ question: 'Hola, ¿cómo genero una remesa?', plan: PLAN, user: 'pre-feat-how' });
    assert.equal(howTo.plans.length, 0, 'no roadmap plan call');
    assert.deepEqual(howTo.steps[0].messages.findLast(m => m.tool_calls).tool_calls.map(c => c.function.name), ['my_features']);
    core.features = 'down';
    const down = await turn({ question: '¿Puedo generar remesas?', plan: PLAN, user: 'pre-feat-down' });
    assert.ok(!down.steps[0].messages.some(m => m.tool_calls && m.tool_calls.some(c => c.function.name === 'my_features')), 'nothing is claimed about the account');
    assert.match(down.streamed, /Respuesta final/);
    core.features = REMESAS;
    const off = await turn({ question: '¿Puedo generar remesas?', plan: PLAN, user: 'pre-feat-off', env: { AI_BFF_PRELOOKUP: 'off' } });
    assert.equal(off.requests.filter(q => q.url.endsWith('/features')).length, 0);
  } finally { core.features = undefined; }
});

test('without support-user-features: no features lookup and the roadmap one is unchanged', async () => {
  const r = await turn({ question: '¿Puedo importar todos los pedidos de golpe?', plan: PLAN, user: 'pre-feat-nope' });
  assert.deepEqual(r.steps[0].messages.findLast(m => m.tool_calls).tool_calls.map(c => c.function.name), ['check_roadmap']);
  assert.equal(r.requests.filter(q => q.url.endsWith('/features')).length, 0);
});

test('a plain question: no plan call; the plan call fails: no pre-lookup and the turn goes on; AI_BFF_PRELOOKUP=off: none', async () => {
  const plain = await turn({ question: 'Hola, ¿dónde veo mis clientes?', plan: PLAN, user: 'pre-plain' });
  assert.equal(plain.plans.length, 0);
  const failed = await turn({ question: RULE, plan: 'fail', user: 'pre-fail' });
  assert.equal(failed.plans.length, 1);
  assert.ok(!failed.steps[0].messages.some(m => m.role === 'tool' || m.tool_calls));
  assert.match(failed.streamed, /Respuesta final/);
  const off = await turn({ question: RULE, plan: PLAN, user: 'pre-off', env: { AI_BFF_PRELOOKUP: 'off' } });
  assert.equal(off.plans.length, 0);
});

test('support-prompt-cache: the stable prompt is a cache breakpoint, the per-turn context comes after it, the last message is the second breakpoint; off, the request is the old one', async () => {
  const supportContext = { route: '/sales-invoice', title: 'Facturas de venta' };
  const on = await turn({ question: 'Hola, ¿dónde veo mis clientes?', user: 'cache-on', env: { AI_BFF_PROMPT_CACHE: 'on' }, supportContext });
  const system = on.steps[0].messages.filter(m => m.role === 'system');
  assert.deepEqual(system[0].cache_control, { type: 'ephemeral' });
  assert.ok(system[0].content.length > 1000);
  assert.deepEqual(on.steps[0].cache_control_injection_points, [{ location: 'message', index: -1 }]);
  if (system.length > 1) assert.equal(system[1].cache_control, undefined, 'the per-turn part is outside the prefix');
  const off = await turn({ question: 'Hola, ¿dónde veo mis clientes?', user: 'cache-off', supportContext });
  assert.ok(off.steps[0].messages.filter(m => m.role === 'system').every(m => m.cache_control === undefined));
  assert.equal(off.steps[0].cache_control_injection_points, undefined);
  assert.equal(system[0].content + (system[1]?.content || ''), off.steps[0].messages.find(m => m.role === 'system').content, 'same prompt text, only split');
});

test('the consult_code sub-call uses the prompt cache too when the flag is on', { skip: !HAS_RG && 'ripgrep (rg) is not installed' }, async () => {
  const fx = fixtureIndex();
  try {
    const r = await turn({
      question: BEHAVIOUR, user: 'cc-cache', env: { ...CONSULT, AI_BFF_PROMPT_CACHE: 'on', AI_BFF_CODE_INDEX_DIR: fx.out },
      main: [call('consult_code', { question: '¿Se reutiliza el número de un borrador eliminado?' }), text('Listo.')],
      sub: [text(FINDING)],
    });
    assert.deepEqual(r.subs[0].messages.find(m => m.role === 'system').cache_control, { type: 'ephemeral' });
    assert.deepEqual(r.subs[0].cache_control_injection_points, [{ location: 'message', index: -1 }]);
    assert.equal(r.usageEvent.properties.consultCodeCachedInputTokens, 4000);
  } finally { fx.done(); }
});
