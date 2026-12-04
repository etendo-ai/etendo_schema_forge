/**
 * ETP-6557 — the copilot names itself to the MCP endpoint (`clientInfo.name = etendo-copilot`) and
 * carries the conversation on every MCP request (`X-Etendo-Conversation`), so Etendo Go can tell
 * copilot calls apart from external agents and join a chat turn to its tool calls.
 *
 * `ETENDO_MCP_URL` is read when server.js loads, so this file points it at a fake MCP server and
 * loads its own instance of the module (the query string makes it a separate module record).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';

const PACKAGE_VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

/** A JSON-RPC MCP double on `/sws/mcp` that keeps the headers and body of every POST. */
async function fakeMcp() {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      if (req.method !== 'POST' || req.url !== '/sws/mcp') {
        res.writeHead(req.url === '/sws/mcp' ? 405 : 202).end();
        return;
      }
      const message = JSON.parse(raw);
      requests.push({ headers: req.headers, message });
      if (!('id' in message)) {
        res.writeHead(202).end();
        return;
      }
      const result = message.method === 'initialize'
        ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } }
        : { tools: [] };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, requests, url: `http://127.0.0.1:${server.address().port}/sws/mcp` };
}

/** A model double that answers every turn with a plain text reply. */
async function fakeModel() {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const chunk = data => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 0, model: 'm', ...data })}\n\n`;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: 'ok' } }] }));
      res.write(chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }));
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, baseURL: `http://127.0.0.1:${server.address().port}/v1` };
}

const ENV = ['ETENDO_MCP_URL', 'ETENDO_USAGE_URL', 'OPENCODE_API_KEY', 'OPENCODE_BASE_URL', 'AI_BFF_TRACE'];

test('chat turns identify the copilot and carry the conversation to every MCP request', async (t) => {
  const mcp = await fakeMcp();
  const model = await fakeModel();
  const saved = Object.fromEntries(ENV.map(name => [name, process.env[name]]));
  Object.assign(process.env, {
    ETENDO_MCP_URL: mcp.url, OPENCODE_API_KEY: 'configured-test-value',
    OPENCODE_BASE_URL: model.baseURL, AI_BFF_TRACE: 'off',
  });
  delete process.env.ETENDO_USAGE_URL;
  const { createServer, mcpClientOptions, MCP_CLIENT_NAME, BFF_VERSION, CONVERSATION_HEADER } = await import('../src/server.js?mcp-identity');
  const bff = createServer();
  await new Promise(resolve => bff.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    bff.close();
    mcp.server.close();
    model.server.close();
    for (const name of ENV) {
      if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name];
    }
  });

  const chat = (headers) => fetch(`http://127.0.0.1:${bff.address().port}/api/ai/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer t', ...headers },
    body: JSON.stringify({ messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] }),
  }).then(response => response.text());

  await t.test('declares clientInfo from package.json', () => {
    assert.equal(MCP_CLIENT_NAME, 'etendo-copilot');
    assert.equal(BFF_VERSION, PACKAGE_VERSION);
    const options = mcpClientOptions({ authorization: 'Bearer t' }, { conversationId: 'conv-1' });
    assert.equal(options.clientName, 'etendo-copilot');
    assert.equal(options.version, PACKAGE_VERSION);
    assert.equal(options.transport.headers[CONVERSATION_HEADER], 'conv-1');
    assert.equal(options.transport.headers.Authorization, 'Bearer t');
  });

  await t.test('omits the conversation header when there is no conversation', () => {
    const { headers } = mcpClientOptions({ authorization: 'Bearer t' }).transport;
    assert.equal(CONVERSATION_HEADER in headers, false);
  });

  await t.test('sends clientInfo on initialize and the header on every request of the turn', async () => {
    mcp.requests.length = 0;
    await chat({ 'x-opencode-session': 'conv-1' });

    const initialize = mcp.requests.find(r => r.message.method === 'initialize');
    assert.deepEqual(initialize.message.params.clientInfo, { name: 'etendo-copilot', version: PACKAGE_VERSION });
    assert.ok(mcp.requests.some(r => r.message.method === 'tools/list'));
    for (const { headers, message } of mcp.requests) {
      assert.equal(headers['x-etendo-conversation'], 'conv-1', `${message.method} carries the conversation`);
    }
  });

  await t.test('sends no conversation header when the browser sent no session id', async () => {
    mcp.requests.length = 0;
    await chat({});

    assert.ok(mcp.requests.length > 0);
    for (const { headers } of mcp.requests) {
      assert.equal(headers['x-etendo-conversation'], undefined);
    }
  });
});
