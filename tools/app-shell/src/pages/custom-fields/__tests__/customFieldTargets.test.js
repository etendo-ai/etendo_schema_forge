// @covers tools/app-shell/src/pages/custom-fields/customFieldTargets.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  OTHER_GROUP, buildMenuEntryBySpec, groupTargets, isCustomFieldTarget,
} from '../customFieldTargets.js';

const MENU = [
  { group: 'Sales', items: [{ name: 'sales-order', label: 'Order' }, { name: 'hidden-win', label: 'H', hidden: true }] },
  { group: 'Hidden group', hidden: true, items: [{ name: 'in-hidden-group', label: 'X' }] },
  { group: 'Purchases', items: [{ name: 'purchase-order', label: 'Order' }, { name: 'sales-order', label: 'Dup' }, { name: 'plain' }] },
];

describe('buildMenuEntryBySpec', () => {
  it('maps each spec to its first visible sidebar entry', () => {
    const map = buildMenuEntryBySpec(MENU);
    assert.deepEqual(map.get('sales-order'), { group: 'Sales', label: 'Order' });
    assert.deepEqual(map.get('purchase-order'), { group: 'Purchases', label: 'Order' });
  });

  it('skips hidden items and hidden groups, and falls back to the name as label', () => {
    const map = buildMenuEntryBySpec(MENU);
    assert.equal(map.has('hidden-win'), false);
    assert.equal(map.has('in-hidden-group'), false);
    assert.equal(map.get('plain').label, 'plain');
  });

  it('tolerates a missing menu', () => {
    assert.equal(buildMenuEntryBySpec(undefined).size, 0);
  });
});

describe('isCustomFieldTarget', () => {
  it('requires a non blank spec and specId', () => {
    assert.equal(isCustomFieldTarget({ spec: 'a', specId: 'b' }), true);
    assert.equal(isCustomFieldTarget({ spec: 'a', specId: ' ' }), false);
    assert.equal(isCustomFieldTarget({ spec: 'a' }), false);
    assert.equal(isCustomFieldTarget(null), false);
  });
});

describe('groupTargets', () => {
  const entries = buildMenuEntryBySpec(MENU);
  const targets = [
    { spec: 'unknown', specId: 'U', label: 'AD Window' },
    { spec: 'purchase-order', specId: 'P' },
    { spec: 'sales-order', specId: 'S' },
    { spec: 'broken' },
  ];

  it('groups in sidebar order with the unlisted windows last', () => {
    const groups = groupTargets(targets, entries);
    assert.deepEqual(groups.map(g => g.group), ['Sales', 'Purchases', OTHER_GROUP]);
  });

  it('drops rows that are not valid targets', () => {
    const all = groupTargets(targets, entries).flatMap(g => g.windows.map(w => w.spec));
    assert.equal(all.includes('broken'), false);
  });

  it('translates group and window labels', () => {
    const groups = groupTargets(targets, entries, label => `t:${label}`);
    assert.equal(groups[0].label, 't:Sales');
    assert.equal(groups[0].windows[0].label, 't:Order');
  });

  it('falls back to the raw label when the translator returns nothing', () => {
    const groups = groupTargets(targets, entries, () => '');
    assert.equal(groups[0].label, 'Sales');
    assert.equal(groups[0].windows[0].label, 'Order');
  });

  it('keeps the backend label for a window the sidebar does not list, with no group prefix', () => {
    const other = groupTargets(targets, entries).at(-1);
    assert.equal(other.label, '');
    assert.deepEqual(other.windows[0], { spec: 'unknown', specId: 'U', label: 'AD Window', fullLabel: 'AD Window' });
  });

  it('uses the spec name when the unlisted window has no label', () => {
    const other = groupTargets([{ spec: 'zzz', specId: 'Z' }], entries)[0];
    assert.equal(other.windows[0].label, 'zzz');
  });

  it('tells same named windows apart through fullLabel', () => {
    const groups = groupTargets(targets, entries);
    assert.equal(groups[0].windows[0].fullLabel, 'Sales › Order');
    assert.equal(groups[1].windows[0].fullLabel, 'Purchases › Order');
  });

  it('handles null targets', () => {
    assert.deepEqual(groupTargets(null, entries), []);
  });
});
