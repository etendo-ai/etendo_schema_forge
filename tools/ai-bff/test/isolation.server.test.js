/**
 * @covers tools/ai-bff/src/server.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';

// Per-user isolation of what the BFF keeps per chat, and the feature-flag gating of the attachment path,
// end to end with doubles for the core (capabilities, MCP) and the model.

const SESSION = '1f8fad5b-d9cb-469f-a165-70867728950e';
const alice = { cookie: '__Host-go_session=alice' };
const bob = { cookie: '__Host-go_session=bob' };

/** Core double: capabilities (counted, flags set per test) and an empty case list; plus the MCP endpoint (one tool, `etendo_look`, whose calls are counted). */
const state = { capabilityCalls: 0, unified: false, native: false, trial: false, account: undefined, tenant: undefined, toolRuns: 0 };
const coreServer = http.createServer((req, res) => {
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    if (req.url === '/etendo/sws/support/capabilities') {
      state.capabilityCalls += 1;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ unifiedSupportCopilot: state.unified, copilotNativeSupport: state.native, trial: state.trial, account: state.account, tenant: state.tenant }));
    }
    if (req.url === '/etendo/sws/support/conversations') {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ conversations: [] }));
    }
    if (req.url === '/etendo/sws/mcp') {
      const rpc = raw ? JSON.parse(raw) : {};
      if (rpc.id === undefined) { res.writeHead(202); return res.end(); }
      res.setHeader('Content-Type', 'application/json');
      const result = rpc.method === 'initialize'
        ? { protocolVersion: rpc.params?.protocolVersion || '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } }
        : rpc.method === 'tools/call'
          ? { content: [{ type: 'text', text: 'found' }] }
          : { tools: [{ name: 'etendo_look', description: 'Look something up', inputSchema: { type: 'object', properties: {} } }] };
      if (rpc.method === 'tools/call') state.toolRuns += 1;
      return res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result }));
    }
    res.writeHead(404);
    res.end('{}');
  });
});
await new Promise(resolve => coreServer.listen(0, '127.0.0.1', resolve));
const coreBase = `http://127.0.0.1:${coreServer.address().port}/etendo`;
// The BFF reads its MCP url when it is imported.
process.env.ETENDO_MCP_URL = `${coreBase}/sws/mcp`;
delete process.env.ETENDO_SUPPORT_URL;
const { attachmentStore, chatStoreKey, createServer, historyStore, ownerKey } = await import('../src/server.js');
test.after(() => coreServer.close());

test('the store key binds a chat to the user: same chat id, different user, different key', () => {
  assert.notEqual(ownerKey(alice), ownerKey(bob));
  assert.notEqual(chatStoreKey(alice, SESSION), chatStoreKey(bob, SESSION));
  assert.equal(chatStoreKey(alice, SESSION), chatStoreKey({ cookie: '__Host-go_session=alice', origin: 'x' }, SESSION));
  assert.equal(chatStoreKey(alice, SESSION).endsWith(`:${SESSION}`), true);
  assert.equal(chatStoreKey(alice, SESSION).includes('alice'), false, 'the credential itself is never part of the key');
  assert.equal(chatStoreKey(alice, undefined), undefined);
  assert.equal(chatStoreKey({}, SESSION), undefined);
  assert.notEqual(ownerKey({ authorization: 'Bearer a' }), ownerKey({ authorization: 'Bearer b' }));
});

/** Model double that answers "ok" (or, with `gate.toolCalls`, asks for that many tools per step while it may) and keeps the request bodies it got. */
async function fakeModel() {
  const requests = [];
  const gate = { hold: null, toolCalls: 0 };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', async () => {
      const body = JSON.parse(raw);
      if (gate.hold) await gate.hold;
      requests.push(body);
      const chunk = data => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 0, model: body.model, ...data })}\n\n`;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const asksTools = gate.toolCalls > 0 && body.tool_choice !== 'none';
      const calls = Array.from({ length: gate.toolCalls }, (_, index) => ({ index, id: `t${requests.length}_${index}`, type: 'function', function: { name: 'etendo_look', arguments: '{}' } }));
      res.write(chunk({ choices: [{ index: 0, delta: asksTools ? { role: 'assistant', tool_calls: calls } : { role: 'assistant', content: 'ok' } }] }));
      res.write(chunk({ choices: [{ index: 0, delta: {}, finish_reason: asksTools ? 'tool_calls' : 'stop' }] }));
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, requests, gate, baseURL: `http://127.0.0.1:${server.address().port}/v1` };
}

async function withWorld({ unified, native }, run) {
  Object.assign(state, { unified, native, capabilityCalls: 0, trial: undefined, account: undefined, tenant: undefined });
  const core = { state };
  const model = await fakeModel();
  const bff = createServer();
  await new Promise(resolve => bff.listen(0, '127.0.0.1', resolve));
  const names = ['OPENCODE_API_KEY', 'OPENCODE_BASE_URL', 'AI_BFF_TRACE'];
  const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
  Object.assign(process.env, { OPENCODE_API_KEY: 'configured-test-value', OPENCODE_BASE_URL: model.baseURL, AI_BFF_TRACE: 'off' });
  try {
    await run({
      core, model,
      chat: async (cookie, messages, extra = {}) => {
        const answer = await fetch(`http://127.0.0.1:${bff.address().port}/api/ai/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Go-CSRF': 'c', Origin: 'https://app.etendo.cloud', 'x-opencode-session': SESSION },
          body: JSON.stringify({ messages, ...extra }),
        });
        await answer.text().catch(() => {});
        return answer.status;
      },
    });
  } finally {
    bff.close(); model.server.close();
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name];
    }
  }
}

const say = text => [{ id: 'm1', role: 'user', parts: [{ type: 'text', text }] }];
const withFile = (text, mime = 'image/png') => [{ id: 'm1', role: 'user', parts: [{ type: 'text', text },
  { type: 'file', filename: 'saldo.png', mediaType: mime, url: `data:${mime};base64,${Buffer.from('PNG').toString('base64')}` }] }];

test('the history cache and the attached files of a chat belong to the user, not to the chat id the browser sends', async () => {
  await withWorld({ unified: true, native: true }, async ({ chat }) => {
    const aliceKey = chatStoreKey(alice, SESSION);
    const bobKey = chatStoreKey(bob, SESSION);
    for (const key of [aliceKey, bobKey]) { historyStore.delete(key); attachmentStore.clear(key); }
    try {
      assert.equal(await chat('__Host-go_session=alice', withFile('hola')), 200);
      assert.ok(historyStore.get(aliceKey), 'the turn is remembered under alice and her chat id');
      assert.equal(historyStore.get(SESSION), undefined, 'never under the bare chat id');
      assert.equal(attachmentStore.list(aliceKey).length, 1);
      assert.equal(attachmentStore.list(SESSION).length, 0);

      // Bob sends the SAME chat id: he sees none of alice's files or history, and his turn is his own entry.
      assert.deepEqual(attachmentStore.list(bobKey), []);
      assert.equal(historyStore.get(bobKey), undefined);
      assert.equal(await chat('__Host-go_session=bob', say('otra cosa')), 200);
      assert.ok(historyStore.get(bobKey));
      assert.equal(attachmentStore.list(aliceKey).length, 1, 'alice\'s files are untouched');
      assert.notEqual(historyStore.get(bobKey), historyStore.get(aliceKey));
    } finally {
      for (const key of [aliceKey, bobKey]) { historyStore.delete(key); attachmentStore.clear(key); }
    }
  });
});

test('the capabilities call to the core is made once per user, not on every turn', async () => {
  await withWorld({ unified: true, native: false }, async ({ chat, core }) => {
    const key = chatStoreKey({ cookie: '__Host-go_session=carol' }, SESSION);
    try {
      await chat('__Host-go_session=carol', say('uno'));
      await chat('__Host-go_session=carol', say('dos'));
      assert.equal(core.state.capabilityCalls, 1);
      await chat('__Host-go_session=dave', say('uno'));
      assert.equal(core.state.capabilityCalls, 2, 'another user is asked on his own');
    } finally { historyStore.delete(key); }
  });
});

test('flags off: a body over the usual limit is refused, and file parts are only converted by the shared tabular reader (no support note)', async () => {
  await withWorld({ unified: false, native: false }, async ({ chat, model }) => {
    const big = Buffer.alloc(2 * 1024 * 1024, 1).toString('base64');
    let status;
    try {
      status = await chat('__Host-go_session=erin', [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'x' },
        { type: 'file', filename: 'a.pdf', mediaType: 'application/pdf', url: `data:application/pdf;base64,${big}` }] }]);
    } catch { status = -1; }
    assert.notEqual(status, 200);
    assert.equal(model.requests.length, 0);

    assert.equal(await chat('__Host-go_session=erin', withFile('mira esto')), 200);
    const sent = JSON.stringify(model.requests[0].messages);
    assert.doesNotMatch(sent, /\[Attached file:/, 'no note without native support');
    assert.doesNotMatch(sent, /image_url/, 'the model never gets the file bytes');
    assert.match(sent, /no soportado en este chat/, 'the shared reader says it cannot read an image');
  });
});

test('unified only: same old limit and no notes', async () => {
  await withWorld({ unified: true, native: false }, async ({ chat }) => {
    const big = Buffer.alloc(2 * 1024 * 1024, 1).toString('base64');
    let status;
    try {
      status = await chat('__Host-go_session=frank', [{ id: 'm1', role: 'user', parts: [{ type: 'file', filename: 'a.pdf', mediaType: 'application/pdf', url: `data:application/pdf;base64,${big}` }] }]);
    } catch { status = -1; }
    assert.notEqual(status, 200);
  });
});

test('native: the larger limit applies and file parts become notes', async () => {
  await withWorld({ unified: true, native: true }, async ({ chat, model }) => {
    const key = chatStoreKey({ cookie: '__Host-go_session=gina' }, SESSION);
    try {
      assert.equal(await chat('__Host-go_session=gina', withFile('mira esto')), 200);
      assert.match(JSON.stringify(model.requests[0].messages), /\[Attached file: saldo\.png \(image\/png\)\]/);
      const big = Buffer.alloc(2 * 1024 * 1024, 1).toString('base64');
      assert.equal(await chat('__Host-go_session=gina', [{ id: 'm2', role: 'user', parts: [{ type: 'file', filename: 'a.pdf', mediaType: 'application/pdf', url: `data:application/pdf;base64,${big}` }] }]), 200);
    } finally { historyStore.delete(key); attachmentStore.clear(key); }
  });
});

test('the turn watchdog replaces the old 60 s timeout only with unified or native support', () => {
  const source = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(source, /const watchdog = unifiedSupport \|\| nativeSupport\s*\?\s*createTurnWatchdog\(/);
  assert.match(source, /abortSignal: watchdog \? watchdog\.signal : AbortSignal\.timeout\(modelTimeoutMs\)/);
  assert.match(source, /tools: watchdog \? watchdog\.wrapTools\(tools\) : tools/);
});

/** One chat POST of a user, with the headers of the answer. */
async function postChat(bffPort, cookie, text, session = SESSION, extra = {}) {
  const answer = await fetch(`http://127.0.0.1:${bffPort}/api/ai/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Go-CSRF': 'c', Origin: 'https://app.etendo.cloud', 'x-opencode-session': session },
    body: JSON.stringify({ messages: say(text), ...extra }),
  });
  const body = await answer.text();
  return { status: answer.status, headers: answer.headers, body };
}

test('usage limits: parallel chat requests of one trial account get one slot, the rest 429 with rate headers', async () => {
  await withWorld({ unified: false, native: false }, async ({ core, model }) => {
    Object.assign(core.state, { trial: true, account: 'USERTRIAL1', tenant: 'CLIENTTRIAL1' });
    const bff = createServer();
    await new Promise(resolve => bff.listen(0, '127.0.0.1', resolve));
    let release;
    model.gate.hold = new Promise(resolve => { release = resolve; });
    try {
      const port = bff.address().port;
      const pending = [1, 2, 3].map(n => postChat(port, '__Host-go_session=trial-user', 'Hola', `m7-${n}`));
      const refusals = await Promise.all(pending.map(p => Promise.race([p.then(a => (a.status === 429 ? a : new Promise(() => {}))), new Promise(resolve => setTimeout(resolve, 5000))])));
      assert.equal(refusals.filter(Boolean).length, 2, 'two requests are refused while the first holds its slot');
      release();
      const answers = await Promise.all(pending);
      const statuses = answers.map(a => a.status).sort();
      assert.deepEqual(statuses, [200, 429, 429]);
      const refused = answers.find(a => a.status === 429);
      assert.equal(JSON.parse(refused.body).code, 'ai_busy');
      assert.ok(Number(refused.headers.get('retry-after')) > 0);
      assert.ok(refused.headers.get('x-ratelimit-limit'));
      assert.ok(answers.find(a => a.status === 200).headers.get('x-ai-token-quota-limit'), 'the stream carries the quota headers too');
    } finally {
      model.gate.hold = null;
      bff.close();
    }
  });
});

test('usage limits: a prompt over the size limit is refused with 413 before any model call', async () => {
  await withWorld({ unified: false, native: false }, async ({ core, model }) => {
    Object.assign(core.state, { trial: true, account: 'USERTRIAL2', tenant: 'CLIENTTRIAL2' });
    const bff = createServer();
    await new Promise(resolve => bff.listen(0, '127.0.0.1', resolve));
    try {
      const big = `Summarise: ${'abc '.repeat(100_000)}`; // ~400 KB, under the body cap
      const answer = await postChat(bff.address().port, '__Host-go_session=trial-big', big);
      assert.equal(answer.status, 413);
      assert.equal(JSON.parse(answer.body).code, 'ai_prompt_too_large');
      assert.equal(model.requests.length, 0, 'no model call was made');
    } finally {
      bff.close();
    }
  });
});

test('usage limits: page help has its own larger size cap (the screen DOM), not none', async () => {
  await withWorld({ unified: false, native: false }, async ({ core, model }) => {
    Object.assign(core.state, { trial: true, account: 'USERTRIAL3', tenant: 'CLIENTTRIAL3' });
    const bff = createServer();
    await new Promise(resolve => bff.listen(0, '127.0.0.1', resolve));
    try {
      const dom = `Screen: ${'{"tag":"button"} '.repeat(2_000)}`; // ~34 KB, over the trial prompt limit
      const answer = await postChat(bff.address().port, '__Host-go_session=trial-help', dom, SESSION, { mode: 'page-help' });
      assert.equal(answer.status, 200);
      const before = model.requests.length;
      const big = await postChat(bff.address().port, '__Host-go_session=trial-help', `Summarise: ${'abc '.repeat(100_000)}`, SESSION, { mode: 'page-help' });
      assert.equal(big.status, 413);
      assert.equal(JSON.parse(big.body).code, 'ai_prompt_too_large');
      assert.equal(model.requests.length, before, 'no model call for the oversized page-help text');
    } finally {
      bff.close();
    }
  });
});

test('usage limits: a body over the size cap gets 413 ai_request_too_large, not a cut connection', async () => {
  await withWorld({ unified: false, native: false }, async ({ core, model }) => {
    Object.assign(core.state, { trial: true, account: 'USERTRIAL4', tenant: 'CLIENTTRIAL4' });
    const bff = createServer();
    await new Promise(resolve => bff.listen(0, '127.0.0.1', resolve));
    try {
      const answer = await postChat(bff.address().port, '__Host-go_session=trial-body', 'x'.repeat(3 * 1024 * 1024));
      assert.equal(answer.status, 413);
      assert.equal(JSON.parse(answer.body).code, 'ai_request_too_large');
      assert.equal(model.requests.length, 0);
    } finally {
      bff.close();
    }
  });
});

// [case, trial tenant, tool calls the model asks for per step, tools really run, model steps]
for (const [name, trial, perStep, runs, steps] of [
  ['the tool-call cap (trial, 15)', true, 5, 15, 4],
  ['the tool-call cap passed inside one step', true, 8, 15, 3],
  ['the 20-step limit (standard)', false, 1, 19, 20],
]) {
  test(`usage limits: a turn that reaches ${name} still ends with a written answer`, async () => {
    await withWorld({ unified: false, native: false }, async ({ core, model }) => {
      Object.assign(core.state, { trial, account: `USERCAP${perStep}`, tenant: `CLIENTCAP${perStep}`, toolRuns: 0 });
      model.gate.toolCalls = perStep;
      const bff = createServer();
      await new Promise(resolve => bff.listen(0, '127.0.0.1', resolve));
      try {
        const answer = await postChat(bff.address().port, `__Host-go_session=cap-${perStep}`, 'Hola');
        assert.equal(answer.status, 200);
        assert.match(answer.body, /"type":"text-delta"[^\n]*"delta":"ok"/, 'the user gets text, not an empty answer');
        assert.equal(core.state.toolRuns, runs, 'no tool runs past the cap');
        assert.equal(model.requests.length, steps);
        assert.equal(model.requests.at(-1).tool_choice, 'none', 'the last step may only write');
        assert.ok(model.requests.slice(0, -1).every(r => r.tool_choice !== 'none'), 'the steps before it keep their tools');
      } finally {
        bff.close();
      }
    });
  });
}
