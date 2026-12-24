/**
 * @covers tools/ai-bff/src/server.js
 * @covers tools/ai-bff/src/turnLog.js
 * @covers tools/ai-bff/src/codeSearchTool.js
 * @covers tools/ai-bff/src/systemPrompt.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// Flags `support-answer-quality`, `support-turn-logging`, `support-strong-model` and `support-code-search` end to
// end, with doubles for the core (capabilities, diagnostics, roadmap, code search, escalation, MCP) and a scripted
// model: each flag changes only its own thing, and with all of them off the turn is the old one.

const SESSION = '2f8fad5b-d9cb-469f-a165-70867728950e';
const CASE_ID = '2F8FAD5BD9CB469FA16570867728950E';
const STRONG = 'anthropic/claude-sonnet-5-5';
const USER_TEXT = 'Frase-privada-del-cliente: ¿se pueden crear cuentas financieras en pesos? Mi correo es ana.privada@cliente.test';

const core = { caps: {}, roadmapAnswer: { status: 'not_found', items: [], issues: [] }, codeAnswer: { status: 'not_found', results: [] }, requests: [] };
const coreServer = http.createServer((req, res) => {
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : undefined;
    core.requests.push({ method: req.method, url: req.url, body, bffSecret: req.headers['x-support-bff-secret'] });
    res.setHeader('Content-Type', 'application/json');
    // Like the real core: these two answer only to the BFF's shared secret.
    if (['/etendo/sws/support/roadmap', '/etendo/sws/support/code-search'].includes(req.url) && req.headers['x-support-bff-secret'] !== 'bff-test-secret') {
      res.writeHead(403);
      return res.end('{"error":"Forbidden"}');
    }
    if (req.url === '/etendo/sws/support/capabilities') {
      return res.end(JSON.stringify({ unifiedSupportCopilot: true, copilotNativeSupport: true, ...core.caps }));
    }
    if (req.url === '/etendo/sws/support/conversations') return res.end(JSON.stringify({ conversations: [] }));
    if (req.url === '/etendo/sws/support/diagnostics') return res.end(JSON.stringify({ roadmap: [], issues: [], knownErrors: [] }));
    if (req.url === '/etendo/sws/support/roadmap') return res.end(JSON.stringify(core.roadmapAnswer));
    if (req.url === '/etendo/sws/support/code-search') return res.end(JSON.stringify(core.codeAnswer));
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
delete process.env.OPENCODE_MODEL;
const { chatStoreKey, createServer, historyStore } = await import('../src/server.js');
test.after(() => coreServer.close());

const text = content => ({ text: content });
const call = (name, args) => ({ toolCall: { name, args } });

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

/** Captures the JSON lines the BFF writes (stdout and stderr) while fn runs. */
async function captured(fn) {
  const raw = [];
  const so = process.stdout.write;
  const se = process.stderr.write;
  const through = (original, stream) => (chunk, ...rest) => {
    if (String(chunk).startsWith('{"time"')) { raw.push(String(chunk)); return true; }
    return original.call(stream, chunk, ...rest);
  };
  process.stdout.write = through(so, process.stdout);
  process.stderr.write = through(se, process.stderr);
  try { await fn(); } finally { process.stdout.write = so; process.stderr.write = se; }
  const textOut = raw.join('');
  return { raw: textOut, lines: textOut.split('\n').filter(Boolean).map(l => JSON.parse(l)) };
}

async function withTurn({ caps = {}, env = {}, script, user, verdict }, run) {
  Object.assign(core, { caps, requests: [] });
  const model = await scriptedModel(script, verdict);
  const bff = createServer();
  await new Promise(resolve => bff.listen(0, '127.0.0.1', resolve));
  const names = ['OPENCODE_API_KEY', 'OPENCODE_BASE_URL', 'AI_BFF_TRACE', 'SUPPORT_STRONG_MODEL', 'ETGO_SUPPORT_BFF_SECRET'];
  const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
  Object.assign(process.env, { OPENCODE_API_KEY: 'configured-test-value', OPENCODE_BASE_URL: model.baseURL, AI_BFF_TRACE: 'off', ETGO_SUPPORT_BFF_SECRET: 'bff-test-secret', ...env });
  if (env.ETGO_SUPPORT_BFF_SECRET === null) delete process.env.ETGO_SUPPORT_BFF_SECRET;
  if (!('SUPPORT_STRONG_MODEL' in env)) delete process.env.SUPPORT_STRONG_MODEL;
  const cookie = `__Host-go_session=${user}`;
  try {
    let status;
    let body;
    const logs = await captured(async () => {
      const answer = await fetch(`http://127.0.0.1:${bff.address().port}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Go-CSRF': 'c', Origin: 'https://app.etendo.cloud', 'x-opencode-session': SESSION },
        body: JSON.stringify({ messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: USER_TEXT }] }], locale: 'es_AR' }),
      });
      status = answer.status;
      body = await answer.text();
      await new Promise(resolve => setTimeout(resolve, 50)); // onFinish runs after the stream is closed
    });
    await run({ model, requests: core.requests, status, logs, body });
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
const turnLines = logs => logs.lines.filter(l => l.msg === 'turn');

test('all four flags off: default model, no search_code, the old prompt and no turn line, even with SUPPORT_STRONG_MODEL set', async () => {
  await withTurn({ user: 'flags-off', env: { SUPPORT_STRONG_MODEL: STRONG }, script: [text('ok')] }, async ({ model, logs }) => {
    assert.equal(model.requests[0].model, 'kimi-k2.6');
    assert.ok(!toolNames(model.requests[0]).includes('search_code'));
    assert.doesNotMatch(systemOf(model.requests[0]), /Answer quality|Code lookup/);
    assert.equal(turnLines(logs).length, 0);
  });
});

test('support-strong-model: the model comes from SUPPORT_STRONG_MODEL; without the variable it warns and keeps the default', async () => {
  await withTurn({ user: 'strong-on', caps: { supportStrongModel: true }, env: { SUPPORT_STRONG_MODEL: STRONG }, script: [text('ok')] }, async ({ model }) => {
    assert.equal(model.requests[0].model, STRONG);
  });
  await withTurn({ user: 'strong-no-env', caps: { supportStrongModel: true }, script: [text('ok')] }, async ({ model, logs }) => {
    assert.equal(model.requests[0].model, 'kimi-k2.6');
    assert.equal(logs.lines.filter(l => l.level === 'warn' && /SUPPORT_STRONG_MODEL is not set/.test(l.msg)).length, 1);
  });
});

test('support-answer-quality: the rules are appended to the prompt and nothing else changes', async () => {
  await withTurn({ user: 'quality-on', caps: { supportAnswerQuality: true }, script: [text('ok')] }, async ({ model }) => {
    const system = systemOf(model.requests[0]);
    assert.match(system, /Answer quality \(this section wins/);
    assert.match(system, /Read the user's WHOLE message before answering/);
    assert.ok(!toolNames(model.requests[0]).includes('search_code'));
    assert.equal(model.requests[0].model, 'kimi-k2.6');
  });
});

test('support-code-search: the tool and its rules exist, and the query reaches the core with nothing but the words the model chose', async () => {
  core.codeAnswer = { status: 'found', results: [{ repo: 'etendo-ai/x', path: 'src/A.java', fragmento: 'CURRENCIES = {"EUR"}' }] };
  const script = [call('search_code', { query: 'financial account currency' }), text('Hoy solo admiten euro.')];
  await withTurn({ user: 'code-on', caps: { supportCodeSearch: true }, script }, async ({ model, requests }) => {
    assert.ok(toolNames(model.requests[0]).includes('search_code'));
    assert.match(systemOf(model.requests[0]), /Code lookup \(internal/);
    const search = requests.filter(r => r.url === '/etendo/sws/support/code-search');
    assert.equal(search.length, 1);
    assert.deepEqual(search[0].body, { query: 'financial account currency' });
    assert.match(JSON.stringify(model.requests[1].messages.filter(m => m.role === 'tool')), /never show code|Never show code/i);
  });
});

test('support-turn-logging: one turn line with chat id, model, duration, finish reason and the tool calls; no message text, arguments, emails or tokens', async () => {
  core.roadmapAnswer = { status: 'issues_only', items: [], issues: [{ titulo: 'Cuentas en ARS', extracto: 'texto interno' }] };
  const script = [
    call('check_roadmap', { topic: 'cuentas financieras en pesos' }),
    call('escalate_to_person', { reason: 'Pide cuentas en pesos, ana.privada@cliente.test', kind: 'suggestion' }),
    text('Respuesta-privada-del-agente'),
  ];
  await withTurn({ user: 'log-on', verdict: true, caps: { supportTurnLogging: true, supportRoadmapTool: true, supportStrongModel: true }, env: { SUPPORT_STRONG_MODEL: STRONG }, script }, async ({ model, logs }) => {
    const lines = turnLines(logs);
    assert.equal(lines.length, 1, 'exactly one turn line');
    const [line] = lines;
    assert.equal(line.level, 'info');
    assert.equal(line.chat_id, SESSION);
    assert.equal(line.model, STRONG, 'the model really used, not the default');
    assert.equal(typeof line.duration_ms, 'number');
    assert.equal(line.finish_reason, 'stop');
    assert.equal(line.steps, 3);
    assert.deepEqual(line.tool_calls.map(c => c.name), ['check_roadmap', 'escalate_to_person']);
    const [roadmap, escalation] = line.tool_calls;
    assert.equal(roadmap.ok, true);
    assert.equal(roadmap.status, 'issues_only');
    assert.equal(roadmap.matches, 1);
    assert.equal(typeof roadmap.durationMs, 'number');
    assert.equal(escalation.ok, true);
    assert.equal(typeof escalation.durationMs, 'number');
    // Never any user data.
    for (const secret of ['Frase-privada', 'ana.privada', 'Respuesta-privada', 'cuentas financieras en pesos', 'Pide cuentas', 'texto interno', 'configured-test-value', 'csrf', 'log-on']) {
      assert.ok(!logs.raw.includes(secret), `${secret} must not be logged`);
    }
    // The model saw that a suggestion ticket is not a hand-off.
    assert.match(JSON.stringify(model.requests[2].messages.filter(m => m.role === 'tool')), /handedToPerson\\":false|handedToPerson":false/);
  });
});

test('support-turn-logging: a failing lookup tool is logged as not ok with its status', async () => {
  core.roadmapAnswer = { status: 'unavailable', items: [], issues: [] };
  await withTurn({ user: 'log-down', caps: { supportTurnLogging: true, supportRoadmapTool: true }, script: [call('check_roadmap', { topic: 'multimoneda' }), text('No pude consultarlo.')] }, async ({ logs }) => {
    const [line] = turnLines(logs);
    assert.deepEqual(line.tool_calls.map(c => [c.name, c.ok, c.status, c.matches]), [['check_roadmap', false, 'unavailable', 0]]);
  });
});

test('support-code-search: the tool input and output never reach the browser stream, only a neutral {status, matches}', async () => {
  core.codeAnswer = { status: 'found', results: [{ repo: 'etendo-ai/com.etendoerp.go', path: 'src/com/etendoerp/FinancialAccountService.java', fragmento: 'CURRENCIES = {"EUR","USD","GBP"} // secretish-fragment' }] };
  const script = [call('search_code', { query: 'consulta-interna-del-modelo currency' }), text('Hoy solo admiten euro, dólar y libra.')];
  await withTurn({ user: 'code-stream', caps: { supportCodeSearch: true }, script }, async ({ model, requests, body }) => {
    assert.equal(requests.filter(r => r.url === '/etendo/sws/support/code-search').length, 1, 'the lookup did happen');
    // The model got the full result...
    assert.match(JSON.stringify(model.requests[1].messages.filter(m => m.role === 'tool')), /FinancialAccountService/);
    // ...the browser did not.
    for (const leak of ['etendo-ai', 'com.etendoerp', 'FinancialAccountService', 'CURRENCIES', 'secretish-fragment', 'src/com', 'consulta-interna-del-modelo']) {
      assert.ok(!body.includes(leak), `${leak} must not reach the stream`);
    }
    assert.match(body, /"type":"tool-output-available"/);
    assert.match(body, /"output":\{"status":"found","matches":1\}/);
    assert.match(body, /Hoy solo admiten euro/);
  });
});

test('support-roadmap-tool: the roadmap lookup result is redacted in the stream too (items, issues, descriptions)', async () => {
  core.roadmapAnswer = { status: 'found', items: [{ tipo: 'pr', titulo: 'Moneda libre en cuentas', estado: 'en desarrollo', descripcion: 'descripcion-interna-larga' }], issues: [{ titulo: 'otro-titulo', extracto: 'extracto-interno' }] };
  const script = [call('check_roadmap', { topic: 'cuentas en cualquier moneda' }), text('Ya está en desarrollo una mejora para elegir cualquier moneda.')];
  await withTurn({ user: 'road-stream', caps: { supportRoadmapTool: true }, script }, async ({ body }) => {
    for (const leak of ['descripcion-interna-larga', 'extracto-interno', 'otro-titulo', 'Moneda libre en cuentas', 'cuentas en cualquier moneda']) {
      assert.ok(!body.includes(leak), `${leak} must not reach the stream`);
    }
    assert.match(body, /"output":\{"status":"found","matches":1\}/);
    assert.match(body, /Ya está en desarrollo/);
  });
});

test('other tools and every flag off: the stream is not touched (escalation output still reaches the UI)', async () => {
  const script = [call('escalate_to_person', { reason: 'x', kind: 'person' }), text('Listo.')];
  await withTurn({ user: 'stream-plain', script }, async ({ body }) => {
    assert.match(body, /tool-output-available/);
    assert.match(body, /EGS|alreadyEscalated|ok/);
  });
});

test('the BFF sends its shared secret to the roadmap and code-search endpoints, and without it asks nothing', async () => {
  core.roadmapAnswer = { status: 'not_found', items: [], issues: [] };
  core.codeAnswer = { status: 'not_found', results: [] };
  const script = [call('check_roadmap', { topic: 'multimoneda' }), call('search_code', { query: 'currency' }), text('ok')];
  await withTurn({ user: 'secret-on', caps: { supportRoadmapTool: true, supportCodeSearch: true }, script }, async ({ requests }) => {
    const sensitive = requests.filter(r => ['/etendo/sws/support/roadmap', '/etendo/sws/support/code-search'].includes(r.url));
    assert.equal(sensitive.length, 2);
    assert.ok(sensitive.every(r => r.bffSecret === 'bff-test-secret'));
    assert.ok(requests.filter(r => !sensitive.includes(r)).every(r => r.bffSecret === undefined), 'only those two get it');
  });
  await withTurn({ user: 'secret-off', caps: { supportRoadmapTool: true, supportCodeSearch: true }, env: { ETGO_SUPPORT_BFF_SECRET: null }, script }, async ({ requests, logs }) => {
    assert.equal(requests.filter(r => ['/etendo/sws/support/roadmap', '/etendo/sws/support/code-search'].includes(r.url)).length, 0);
    assert.ok(!logs.raw.includes('bff-test-secret'));
  });
});
