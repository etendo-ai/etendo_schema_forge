/**
 * @covers tools/ai-bff/src/server.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { attachmentStore, chatStoreKey, createServer } from '../src/server.js';

// End to end through the BFF's HTTP server, with a core double: the chat's files reach the support person
// (hand-off) or are kept for the escalation, only with native support, and the model never sees them.

const SESSION = '0f8fad5b-d9cb-469f-a165-70867728950e';
const CASE = '0F8FAD5BD9CB469FA16570867728950E';
// What the BFF keys this chat's files by: the user (credential) and the chat id.
const STORE_KEY = chatStoreKey({ cookie: '__Host-go_session=s1' }, SESSION);

/** A core double: capabilities, the case list, and every message POSTed to a case. */
async function fakeCore({ native, humanCase }) {
  const messages = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/sws/support/capabilities') {
        return res.end(JSON.stringify({ unifiedSupportCopilot: true, copilotNativeSupport: native }));
      }
      if (req.method === 'GET' && req.url === '/sws/support/conversations') {
        const conversations = humanCase ? [{ id: CASE, assigneeKind: 'human', status: 'open' }] : [];
        return res.end(JSON.stringify({ conversations }));
      }
      if (req.method === 'POST' && req.url === `/sws/support/conversations/${CASE}/messages`) {
        messages.push(JSON.parse(raw));
        return res.end(JSON.stringify({ messages: [{ sender: 'human', senderName: 'Rocío' }] }));
      }
      res.writeHead(404);
      res.end('{}');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, messages, url: `http://127.0.0.1:${server.address().port}/sws/support` };
}

const dataUrl = (mime, bytes) => `data:${mime};base64,${Buffer.isBuffer(bytes) ? bytes.toString('base64') : Buffer.from(bytes).toString('base64')}`;

async function chat(bff, messages) {
  const answer = await fetch(`http://127.0.0.1:${bff.address().port}/api/ai/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', Cookie: '__Host-go_session=s1', 'X-Go-CSRF': 'csrf-1',
      Origin: 'https://app.etendo.cloud', 'x-opencode-session': SESSION,
    },
    body: JSON.stringify({ messages }),
  });
  await answer.text().catch(() => {});
  return answer.status;
}

async function withBff(core, run) {
  const bff = createServer();
  await new Promise(resolve => bff.listen(0, '127.0.0.1', resolve));
  const names = ['OPENCODE_API_KEY', 'OPENCODE_BASE_URL', 'ETENDO_SUPPORT_URL', 'ETENDO_MCP_URL', 'AI_BFF_TRACE'];
  const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
  Object.assign(process.env, {
    OPENCODE_API_KEY: 'configured-test-value', OPENCODE_BASE_URL: 'http://127.0.0.1:9/v1',
    ETENDO_SUPPORT_URL: core.url, AI_BFF_TRACE: 'off',
  });
  attachmentStore.clear(STORE_KEY);
  try {
    await run(bff);
  } finally {
    attachmentStore.clear(STORE_KEY);
    bff.close();
    core.server.close();
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name];
    }
  }
}

test('while a person handles the case, the files of the turn go with the message (native support on)', async () => {
  const core = await fakeCore({ native: true, humanCase: true });
  await withBff(core, async bff => {
    const status = await chat(bff, [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'aquí va el extracto' },
        { type: 'file', filename: 'extracto.csv', mediaType: 'text/csv', url: dataUrl('text/csv', 'a,b\n1,2') },
        { type: 'file', filename: 'peli.mp4', mediaType: 'video/mp4', url: dataUrl('video/mp4', 'MP4') }] },
    ]);
    assert.equal(status, 200);
    assert.equal(core.messages.length, 1);
    assert.equal(core.messages[0].text, 'aquí va el extracto');
    assert.deepEqual(core.messages[0].attachments, [
      { name: 'extracto.csv', mimeType: 'text/csv', data: Buffer.from('a,b\n1,2').toString('base64') },
    ], 'the video is left out');
    assert.deepEqual(attachmentStore.list(STORE_KEY), [], 'handed to the person, not kept for an escalation');
  });
});

test('a message with only a file reaches the person too, and a 2 MB file passes the body limit', async () => {
  const core = await fakeCore({ native: true, humanCase: true });
  await withBff(core, async bff => {
    const two = Buffer.alloc(2 * 1024 * 1024, 1);
    const status = await chat(bff, [
      { id: 'm1', role: 'user', parts: [{ type: 'file', filename: 'scan.pdf', mediaType: 'application/pdf', url: dataUrl('application/pdf', two) }] },
    ]);
    assert.equal(status, 200);
    assert.equal(core.messages[0].text, '');
    assert.equal(core.messages[0].attachments.length, 1);
    assert.equal(Buffer.from(core.messages[0].attachments[0].data, 'base64').length, two.length);
  });
});

test('files of earlier turns (bytes emptied by the front) are not forwarded again', async () => {
  const core = await fakeCore({ native: true, humanCase: true });
  await withBff(core, async bff => {
    await chat(bff, [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'primero' }, { type: 'file', filename: 'a.png', mediaType: 'image/png', url: 'data:image/png;base64,' }] },
      { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: 'ok' }] },
      { id: 'm3', role: 'user', parts: [{ type: 'text', text: 'segundo' }] },
    ]);
    assert.equal(core.messages.length, 1);
    assert.equal(core.messages[0].text, 'segundo');
    assert.equal('attachments' in core.messages[0], false);
  });
});

test('without native support the files are not forwarded: the hand-off is text only', async () => {
  const core = await fakeCore({ native: false, humanCase: true });
  await withBff(core, async bff => {
    await chat(bff, [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hola' },
        { type: 'file', filename: 'a.png', mediaType: 'image/png', url: dataUrl('image/png', 'PNG') }] },
    ]);
    assert.deepEqual(core.messages, [{ text: 'hola' }]);
    assert.deepEqual(attachmentStore.list(STORE_KEY), []);
  });
});

test('with the case on the AI side, the files are kept for the escalation (native support on) and not otherwise', async () => {
  const on = await fakeCore({ native: true, humanCase: false });
  await withBff(on, async bff => {
    await chat(bff, [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'no me cuadra' },
        { type: 'file', filename: 'saldo.png', mediaType: 'image/png', url: dataUrl('image/png', 'PNG') }] },
    ]);
    assert.deepEqual(attachmentStore.list(STORE_KEY).map(f => [f.name, f.mimeType]), [['saldo.png', 'image/png']]);
    assert.equal(on.messages.length, 0, 'nothing was sent to a person: there is none');
  });

  const off = await fakeCore({ native: false, humanCase: false });
  await withBff(off, async bff => {
    await chat(bff, [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hola' },
        { type: 'file', filename: 'saldo.png', mediaType: 'image/png', url: dataUrl('image/png', 'PNG') }] },
    ]);
    assert.deepEqual(attachmentStore.list(STORE_KEY), []);
  });
});

test('a body over the chat limit (files included) is refused, not read', async () => {
  const core = await fakeCore({ native: true, humanCase: true });
  await withBff(core, async bff => {
    const huge = 'A'.repeat(31 * 1024 * 1024);
    let status = 0;
    try {
      status = await chat(bff, [{ id: 'm1', role: 'user', parts: [{ type: 'file', filename: 'x.pdf', mediaType: 'application/pdf', url: `data:application/pdf;base64,${huge}` }] }]);
    } catch { status = -1; } // the connection is cut while the body is still being sent
    assert.notEqual(status, 200);
    assert.deepEqual(core.messages, []);
  });
});
