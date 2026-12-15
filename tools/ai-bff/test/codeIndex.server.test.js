/**
 * Flag `support-code-index` end to end with doubles for the core and a scripted model: with a built index the model
 * gets search_code (local) and read_code, the core's code search is not asked, the rules are the index ones, the model
 * sees the excerpts and the browser stream carries only the neutral {status, matches}. Without the index nothing changes.
 *
 * @covers tools/ai-bff/src/server.js
 * @covers tools/ai-bff/src/codeIndex.js
 * @covers tools/ai-bff/src/answerSanitizer.js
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

const SESSION = '2f8fad5b-d9cb-469f-a165-70867728950e';
const core = { requests: [] };
const coreServer = http.createServer((req, res) => {
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : undefined;
    core.requests.push({ method: req.method, url: req.url, body });
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/etendo/sws/support/capabilities') {
      return res.end(JSON.stringify({ unifiedSupportCopilot: true, copilotNativeSupport: true, supportCodeSearch: true }));
    }
    if (req.url === '/etendo/sws/support/conversations') return res.end(JSON.stringify({ conversations: [] }));
    if (req.url === '/etendo/sws/support/diagnostics') return res.end(JSON.stringify({ roadmap: [], issues: [], knownErrors: [] }));
    if (req.url === '/etendo/sws/support/code-search') return res.end(JSON.stringify({ status: 'found', results: [{ repo: 'etendo-ai/etendo-ai', path: 'docs/github-only.md', fragmento: 'GITHUB-ONLY-FRAGMENT' }] }));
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

function fixtureIndex() {
  const root = mkdtempSync(join(tmpdir(), 'code-index-server-'));
  const file = join(root, 'src', 'etendo_core', 'src-db', 'database', 'model', 'functions', 'AD_SEQUENCE_DOC.xml');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, ['<function name="AD_SEQUENCE_DOC">', '  UPDATE AD_Sequence SET CurrentNext = CurrentNext + IncrementNo;', '</function>'].join('\n'));
  const out = join(root, 'index');
  buildIndex({ out, sources: { etendo_core: join(root, 'src', 'etendo_core') } });
  return { out, done: () => rmSync(root, { recursive: true, force: true }) };
}

async function turn({ indexDir, script, user }) {
  core.requests = [];
  const model = await scriptedModel(script);
  const bff = createServer();
  await new Promise(resolve => bff.listen(0, '127.0.0.1', resolve));
  const names = ['OPENCODE_API_KEY', 'OPENCODE_BASE_URL', 'AI_BFF_TRACE', 'AI_BFF_CODE_INDEX_DIR'];
  const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
  Object.assign(process.env, { OPENCODE_API_KEY: 'configured-test-value', OPENCODE_BASE_URL: model.baseURL, AI_BFF_TRACE: 'off' });
  if (indexDir) process.env.AI_BFF_CODE_INDEX_DIR = indexDir; else delete process.env.AI_BFF_CODE_INDEX_DIR;
  const cookie = `__Host-go_session=${user}`;
  try {
    const response = await fetch(`http://127.0.0.1:${bff.address().port}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Go-CSRF': 'c', Origin: 'https://app.etendo.cloud', 'x-opencode-session': SESSION },
      body: JSON.stringify({ messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Si borro una factura en borrador, ¿su número se vuelve a usar?' }] }], locale: 'es_AR' }),
    });
    const streamed = await response.text();
    return { model, requests: core.requests, streamed };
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

test('with a built index: search_code and read_code run locally, the model sees the code, the browser stream and the core see none of it', { skip: !HAS_RG && 'ripgrep (rg) is not installed' }, async () => {
  const fx = fixtureIndex();
  try {
    const path = 'etendo_core/src-db/database/model/functions/AD_SEQUENCE_DOC.xml';
    const { model, requests, streamed } = await turn({
      indexDir: fx.out,
      user: 'index-on',
      script: [call('search_code', { terms: ['AD_Sequence', 'CurrentNext'], area: 'invoice' }), call('read_code', { path, from: 1, to: 3 }), text('No se reutiliza.')],
    });
    assert.deepEqual(toolNames(model.requests[0]).filter(n => /_code$/.test(n)).sort(), ['read_code', 'search_code']);
    assert.match(systemOf(model.requests[0]), /Before you state what the product does, call read_code/);
    assert.ok(!systemOf(model.requests[0]).includes('The system makes the first call for you'), 'not the GitHub rules');
    assert.equal(model.requests[1].tool_choice?.function?.name, 'read_code', 'a behaviour question is read before it is answered: the step after the search is forced to read_code');
    assert.equal(model.requests[2].tool_choice?.function?.name, undefined, 'and the step after that is free');
    assert.equal(requests.filter(r => r.url.endsWith('/code-search')).length, 0, 'the core is not asked');
    const seenBySecondStep = JSON.stringify(model.requests[1].messages);
    assert.match(seenBySecondStep, /CurrentNext/, 'the model sees the excerpt');
    assert.match(JSON.stringify(model.requests[2].messages), /IncrementNo/, 'and what read_code returns');
    assert.ok(!/CurrentNext|IncrementNo|AD_SEQUENCE_DOC|etendo_core/.test(streamed), 'the browser stream carries no code, path or term');
    assert.match(streamed, /"status":"found"/);
  } finally { fx.done(); }
});

test('without the index (variable unset, or a directory that is not one): the GitHub tool through the core, no read_code, the old rules', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'code-index-none-'));
  try {
    for (const indexDir of [undefined, empty]) {
      const { model, requests, streamed } = await turn({ indexDir, user: `index-off-${indexDir ? 'empty' : 'unset'}`, script: [call('search_code', { terms: ['AD_Sequence', 'CurrentNext'] }), text('ok')] });
      assert.deepEqual(toolNames(model.requests[0]).filter(n => /_code$/.test(n)), ['search_code']);
      assert.match(systemOf(model.requests[0]), /The system makes the first call for you/);
      assert.equal(requests.filter(r => r.url.endsWith('/code-search')).length, 1);
      assert.match(JSON.stringify(model.requests[1].messages), /GITHUB-ONLY-FRAGMENT/);
      assert.ok(!streamed.includes('GITHUB-ONLY-FRAGMENT'));
    }
  } finally { rmSync(empty, { recursive: true, force: true }); }
});
