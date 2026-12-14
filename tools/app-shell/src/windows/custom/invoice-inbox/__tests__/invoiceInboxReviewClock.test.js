// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxReviewClock.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createReviewClock, IDLE_MS } from '../invoiceInboxReviewClock.js';

const S = 1000;

function setup() {
  let t = 1_000;
  const clock = createReviewClock({ now: () => t });
  return { clock, advance: (ms) => { t += ms; } };
}

const total = (entries, id) => entries.find((e) => e.id === id)?.ms ?? 0;

describe('createReviewClock: the gap rule (D5b)', () => {
  it('exposes the idle limit as 120 s by default', () => {
    assert.equal(IDLE_MS, 120_000);
  });

  it('counts 30 s of work, discards the 9.5 min idle gap and resumes with the next click', () => {
    const { clock, advance } = setup();
    clock.start('A');
    advance(30 * S);
    clock.activity();
    advance(9.5 * 60 * S);
    clock.activity();
    assert.equal(total(clock.take(), 'A'), 30 * S);
  });

  it('counts a 60 s pause entirely', () => {
    const { clock, advance } = setup();
    clock.start('A');
    advance(60 * S);
    clock.activity();
    assert.equal(total(clock.take(), 'A'), 60 * S);
  });

  it('counts a gap of exactly 120 s entirely', () => {
    const { clock, advance } = setup();
    clock.start('A');
    advance(120 * S);
    clock.activity();
    assert.equal(total(clock.take(), 'A'), 120 * S);
  });

  it('discards a gap of 121 s entirely', () => {
    const { clock, advance } = setup();
    clock.start('A');
    advance(121 * S);
    clock.activity();
    assert.deepEqual(clock.take(), []);
  });

  it('honors a custom idleMs', () => {
    let t = 0;
    const clock = createReviewClock({ now: () => t, idleMs: 10 * S });
    clock.start('A');
    t += 10 * S;
    clock.activity();
    t += 11 * S;
    clock.activity();
    assert.equal(total(clock.take(), 'A'), 10 * S);
  });

  it('ignores activity when no document is open', () => {
    const { clock, advance } = setup();
    advance(5 * S);
    clock.activity();
    assert.deepEqual(clock.take(), []);
  });
});

describe('createReviewClock: hidden tab', () => {
  it('pauses on hide and never counts the hidden time (50 s, hidden 600 s, resume, 10 s = 60 s)', () => {
    const { clock, advance } = setup();
    clock.start('A');
    advance(50 * S);
    clock.pause();
    advance(600 * S);
    clock.resume();
    advance(10 * S);
    clock.activity();
    assert.equal(total(clock.take(), 'A'), 60 * S);
  });

  it('ignores activity while paused', () => {
    const { clock, advance } = setup();
    clock.start('A');
    advance(10 * S);
    clock.pause();
    advance(5 * S);
    clock.activity();
    assert.equal(total(clock.take(), 'A'), 10 * S);
  });

  it('resume without a prior pause is a no-op (the open gap keeps running)', () => {
    const { clock, advance } = setup();
    clock.start('A');
    advance(20 * S);
    clock.resume();
    advance(20 * S);
    clock.activity();
    assert.equal(total(clock.take(), 'A'), 40 * S);
  });

  it('a second pause does not decide the gap twice', () => {
    const { clock, advance } = setup();
    clock.start('A');
    advance(10 * S);
    clock.pause();
    advance(10 * S);
    clock.pause();
    assert.equal(total(clock.take(), 'A'), 10 * S);
  });

  it('discards the open gap at hide when it is already beyond the idle limit', () => {
    const { clock, advance } = setup();
    clock.start('A');
    advance(300 * S);
    clock.pause();
    assert.deepEqual(clock.take(), []);
  });
});

describe('createReviewClock: switching documents', () => {
  it('decides the trailing gap of the previous document and starts the new one', () => {
    const { clock, advance } = setup();
    clock.start('A');
    advance(40 * S);
    clock.switchTo('B');
    advance(15 * S);
    clock.switchTo(null);
    const entries = clock.take();
    assert.equal(total(entries, 'A'), 40 * S);
    assert.equal(total(entries, 'B'), 15 * S);
  });

  it('discards a trailing gap over the idle limit on switch', () => {
    const { clock, advance } = setup();
    clock.start('A');
    advance(200 * S);
    clock.switchTo('B');
    assert.deepEqual(clock.take(), []);
  });

  it('counts nothing after switchTo(null) closes the panel', () => {
    const { clock, advance } = setup();
    clock.start('A');
    advance(10 * S);
    clock.switchTo(null);
    advance(60 * S);
    clock.activity();
    assert.equal(total(clock.take(), 'A'), 10 * S);
  });

  it('keeps the time of a document opened twice', () => {
    const { clock, advance } = setup();
    clock.start('A');
    advance(10 * S);
    clock.switchTo('B');
    advance(5 * S);
    clock.switchTo('A');
    advance(20 * S);
    clock.switchTo(null);
    assert.equal(total(clock.take(), 'A'), 30 * S);
  });
});

describe('createReviewClock: take and restore', () => {
  it('take returns only decided time, in whole ms, and carries the open gap', () => {
    const { clock, advance } = setup();
    clock.start('A');
    advance(10.4 * S);
    clock.activity();
    advance(30 * S);
    assert.deepEqual(clock.take(), [{ id: 'A', ms: 10_400 }]);
    clock.activity();
    assert.deepEqual(clock.take(), [{ id: 'A', ms: 30 * S }]);
  });

  it('rounds fractional milliseconds and omits entries that round to 0', () => {
    let t = 0;
    const clock = createReviewClock({ now: () => t });
    clock.start('A');
    t += 0.4;
    clock.activity();
    assert.deepEqual(clock.take(), []);
    t += 10.6;
    clock.activity();
    assert.deepEqual(clock.take(), [{ id: 'A', ms: 11 }]);
  });

  it('a second take right after the first returns nothing', () => {
    const { clock, advance } = setup();
    clock.start('A');
    advance(5 * S);
    clock.activity();
    clock.take();
    assert.deepEqual(clock.take(), []);
  });

  it('restore merges undelivered time back with what was decided meanwhile', () => {
    const { clock, advance } = setup();
    clock.start('A');
    advance(10 * S);
    clock.activity();
    const first = clock.take();
    advance(5 * S);
    clock.activity();
    clock.restore(first);
    assert.deepEqual(clock.take(), [{ id: 'A', ms: 15 * S }]);
  });

  it('restore tolerates undefined and non-positive entries', () => {
    const { clock } = setup();
    clock.restore(undefined);
    clock.restore([{ id: 'A', ms: 0 }, { id: 'B', ms: -5 }]);
    assert.deepEqual(clock.take(), []);
  });
});
