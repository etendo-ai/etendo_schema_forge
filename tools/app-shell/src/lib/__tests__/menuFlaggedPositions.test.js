// @covers tools/app-shell/src/lib/menuFlaggedPositions.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyFlaggedPositions } from '../menuFlaggedPositions.js';

const A = { name: 'A' };
const B = { name: 'B' };
const C = { name: 'C' };
const mover = (after, flag = 'f') => ({ name: 'M', flagPosition: { flag, after } });
const names = (items) => items.map((i) => i.name);

describe('applyFlaggedPositions', () => {
  it('flag on: moves the entry right after its target in the same list', () => {
    const items = [mover('A'), A, B, C];
    assert.deepEqual(names(applyFlaggedPositions(items, { f: true })), ['A', 'M', 'B', 'C']);
    const last = [A, B, C, mover('A')];
    assert.deepEqual(names(applyFlaggedPositions(last, { f: true })), ['A', 'M', 'B', 'C']);
  });

  it('flag off or absent: returns the very same array', () => {
    const items = [mover('A'), A, B];
    assert.equal(applyFlaggedPositions(items, { f: false }), items);
    assert.equal(applyFlaggedPositions(items, {}), items);
    assert.equal(applyFlaggedPositions(items), items);
  });

  it('missing target (role cannot see it) or self target: the list is left untouched and the entry is not hidden', () => {
    const items = [mover('Z'), A, B];
    assert.deepEqual(names(applyFlaggedPositions(items, { f: true })), ['M', 'A', 'B']);
    const self = [A, { name: 'M', flagPosition: { flag: 'f', after: 'M' } }];
    assert.deepEqual(names(applyFlaggedPositions(self, { f: true })), ['A', 'M']);
  });

  it('only the entry whose own flag is on moves', () => {
    const other = { name: 'N', flagPosition: { flag: 'g', after: 'A' } };
    const items = [mover('B'), other, A, B];
    assert.deepEqual(names(applyFlaggedPositions(items, { f: true })), ['N', 'A', 'B', 'M']);
  });

  it('does not mutate the input and tolerates a non array', () => {
    const items = [mover('A'), A];
    applyFlaggedPositions(items, { f: true });
    assert.deepEqual(names(items), ['M', 'A']);
    assert.equal(applyFlaggedPositions(null, { f: true }), null);
  });
});
