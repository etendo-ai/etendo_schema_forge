/**
 * @covers tools/ai-bff/src/server.js
 * @covers tools/ai-bff/src/myFeaturesTool.js
 * @covers tools/ai-bff/src/roadmapTool.js
 * @covers tools/ai-bff/src/systemPrompt.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// Flag `support-user-features` end to end, with doubles for the core (capabilities, diagnostics, roadmap, features,
// escalation, MCP) and a scripted model: the my_features tool and its rules exist only with the flag, the core's list
// reaches the model as {title, enabled} only, and the roadmap items say whether the user already has the feature.

const SESSION = '2f8fad5b-d9cb-469f-a165-70867728950e';
const CASE_ID = '2F8FAD5BD9CB469FA16570867728950E';
const USER_TEXT = 'Frase-privada-del-cliente: ¿puedo hacer lo que dice el tablero? Mi correo es ana.privada@cliente.test';

const core = { caps: {}, roadmapAnswer: { status: 'not_found', items: [], issues: [] }, featuresAnswer: { features: [] }, requests: [] };
const coreServer = http.createServer((req, res) => {
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : undefined;
    core.requests.push({ method: req.method, url: req.url, body, bffSecret: req.headers['x-support-bff-secret'] });
    res.setHeader('Content-Type', 'application/json');
    // Like the real core: these two answer only to the BFF's shared secret.
    if (['/etendo/sws/support/roadmap', '/etendo/sws/support/features'].includes(req.url) && req.headers['x-support-bff-secret'] !== 'bff-test-secret') {
      res.writeHead(403);
      return res.end('{"error":"Forbidden"}');
    }
    if (req.url === '/etendo/sws/support/capabilities') {
      return res.end(JSON.stringify({ unifiedSupportCopilot: true, copilotNativeSupport: true, ...core.caps }));
    }
    if (req.url === '/etendo/sws/support/conversations') return res.end(JSON.stringify({ conversations: [] }));
    if (req.url === '/etendo/sws/support/diagnostics') return res.end(JSON.stringify({ roadmap: [], issues: [], knownErrors: [] }));
    if (req.url === '/etendo/sws/support/roadmap') return res.end(JSON.stringify(core.roadmapAnswer));
    if (req.url === '/etendo/sws/support/features') return res.end(JSON.stringify(core.featuresAnswer));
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

async function withTurn({ caps = {}, env = {}, script, user }, run) {
  Object.assign(core, { caps, requests: [] });
  const model = await scriptedModel(script);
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

const FEATURES = { features: [
  { key: 'clave-interna-uno', enabled: true, jira: 'ETP-1111', title: 'Función uno' },
  { key: 'clave-interna-dos', enabled: false, jira: 'ETP-2222', title: 'Función dos' },
] };

test('support-user-features off: no my_features tool, no rules, and the old prompt', async () => {
  await withTurn({ user: 'uf-off', caps: { supportRoadmapTool: true }, script: [text('ok')] }, async ({ model }) => {
    assert.ok(!toolNames(model.requests[0]).includes('my_features'));
    assert.doesNotMatch(systemOf(model.requests[0]), /What the user already has/);
  });
});

test('support-user-features on: the tool and its rules exist; the core is asked with the BFF secret and the model sees only {title, enabled}', async () => {
  core.featuresAnswer = FEATURES;
  const script = [call('my_features', {}), text('Sí, ya lo tienes disponible.')];
  await withTurn({ user: 'uf-on', caps: { supportRoadmapTool: true, supportUserFeatures: true }, script }, async ({ model, requests, body }) => {
    assert.ok(toolNames(model.requests[0]).includes('my_features'));
    assert.match(systemOf(model.requests[0]), /What the user already has/);
    const asked = requests.filter(r => r.url === '/etendo/sws/support/features');
    assert.equal(asked.length, 1);
    assert.equal(asked[0].method, 'POST');
    assert.equal(asked[0].bffSecret, 'bff-test-secret');
    const seen = JSON.stringify(model.requests[1].messages.filter(m => m.role === 'tool'));
    assert.match(seen, /Función uno/);
    assert.doesNotMatch(seen, /clave-interna|ETP-1111|ETP-2222/);
    // The browser gets the neutral {status, matches} only.
    for (const leak of ['Función uno', 'Función dos', 'clave-interna', 'ETP-1111']) {
      assert.ok(!body.includes(leak), `${leak} must not reach the stream`);
    }
    assert.match(body, /"output":\{"status":"found","matches":2\}/);
    assert.match(body, /ya lo tienes disponible/);
  });
});

test('support-user-features: a roadmap item says whether the user has it; the flag name never reaches the model', async () => {
  core.roadmapAnswer = { status: 'found', items: [
    { tipo: 'roadmap', titulo: 'Remesas de cobros y pagos', estado: 'en desarrollo', enabledForUser: true, flag: 'clave-interna-uno' },
    { tipo: 'roadmap', titulo: 'Otra cosa', estado: 'en pruebas', enabledForUser: false, flag: 'clave-interna-dos' },
  ], issues: [] };
  const script = [call('check_roadmap', { topic: 'remesas de cobros' }), text('Sí, ya lo tienes disponible.')];
  await withTurn({ user: 'uf-road', caps: { supportRoadmapTool: true, supportUserFeatures: true }, script }, async ({ model }) => {
    const seen = JSON.stringify(model.requests[1].messages.filter(m => m.role === 'tool'));
    assert.match(seen, /enabledForUser\\?":true/);
    assert.match(seen, /enabledForUser\\?":false/);
    assert.match(seen, /ALREADY available/);
    assert.doesNotMatch(seen, /clave-interna/);
  });
});

test('support-user-features: the core down is unavailable, never an error, and the turn goes on', async () => {
  core.featuresAnswer = { nope: true };
  const script = [call('my_features', {}), text('Déjame comprobarlo en la aplicación.')];
  await withTurn({ user: 'uf-down', caps: { supportRoadmapTool: true, supportUserFeatures: true }, script }, async ({ model, status }) => {
    assert.equal(status, 200);
    assert.match(JSON.stringify(model.requests[1].messages.filter(m => m.role === 'tool')), /unavailable/);
  });
});
