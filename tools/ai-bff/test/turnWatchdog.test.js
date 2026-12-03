/**
 * @covers tools/ai-bff/src/turnWatchdog.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { TURN_ABORTED_MESSAGE, createTurnWatchdog } from '../src/turnWatchdog.js';
import { withAbortMessage } from '../src/server.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

test('idle timer is reset by touch and by tool execution', async () => {
  const w = createTurnWatchdog({ idleMs: 60, turnMs: 1000 });
  for (let i = 0; i < 4; i++) { await sleep(35); w.touch(); }
  assert.equal(w.reason, null);
  const tools = w.wrapTools({ slow: { execute: async () => { await sleep(40); return 'ok'; } }, plain: { description: 'x' } });
  assert.equal(await tools.slow.execute(), 'ok');
  assert.ok(tools.plain);
  assert.equal(w.signal.aborted, false);
  await sleep(120);
  assert.match(w.reason, /no progress/);
  assert.equal(w.signal.aborted, true);
});

test('turn cap aborts even with constant progress', async () => {
  const w = createTurnWatchdog({ idleMs: 50, turnMs: 120 });
  for (let i = 0; i < 6; i++) { await sleep(30); w.touch(); }
  assert.match(w.reason, /turn exceeded/);
  w.clear();
});

test('withAbortMessage appends a visible message when aborted, nothing otherwise', async () => {
  const chunks = async (watchdog) => {
    const src = new ReadableStream({ start(c) { c.enqueue({ type: 'start' }); c.close(); } });
    const out = [];
    for await (const part of withAbortMessage(src, watchdog)) out.push(part);
    return out;
  };
  const aborted = await chunks({ reason: 'x', clear() {} });
  assert.ok(aborted.some(p => p.type === 'text-delta' && p.delta === TURN_ABORTED_MESSAGE));
  const ok = await chunks({ reason: null, clear() {} });
  assert.ok(!ok.some(p => p.type === 'text-delta'));
});
