// @covers tools/app-shell/src/lib/capabilityVisibility.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  ACCOUNTING_CAPABILITY,
  filterPostingActions,
  isCapabilityVisible,
  isPostingAction,
} from '../capabilityVisibility.js';
import * as capabilityVisibility from '../capabilityVisibility.js';

// Namespace read: while the constant is not exported yet only its own tests fail, not the whole file.
const { PRODUCT_MOVEMENTS_CAPABILITY } = capabilityVisibility;

describe('isCapabilityVisible', () => {
  it('returns true when no key is given (opt-in, default visible)', () => {
    assert.equal(isCapabilityVisible({}, undefined), true);
    assert.equal(isCapabilityVisible({}, null), true);
    assert.equal(isCapabilityVisible({}, ''), true);
    assert.equal(isCapabilityVisible(undefined, undefined), true);
  });

  it('returns true when the capability resolves to exactly true', () => {
    assert.equal(isCapabilityVisible({ showAccountingFields: true }, 'showAccountingFields'), true);
  });

  it('fails closed when the capability is explicitly false', () => {
    assert.equal(isCapabilityVisible({ showAccountingFields: false }, 'showAccountingFields'), false);
  });

  it('fails closed when the key is missing from the map', () => {
    assert.equal(isCapabilityVisible({ otherFlag: true }, 'showAccountingFields'), false);
  });

  it('fails closed when the map has not loaded yet ({} or null/undefined)', () => {
    assert.equal(isCapabilityVisible({}, 'showAccountingFields'), false);
    assert.equal(isCapabilityVisible(null, 'showAccountingFields'), false);
    assert.equal(isCapabilityVisible(undefined, 'showAccountingFields'), false);
  });

  it('fails closed for truthy-but-not-strictly-true values (defensive)', () => {
    assert.equal(isCapabilityVisible({ showAccountingFields: 'true' }, 'showAccountingFields'), false);
    assert.equal(isCapabilityVisible({ showAccountingFields: 1 }, 'showAccountingFields'), false);
  });
});

describe('ACCOUNTING_CAPABILITY', () => {
  it('names the capability served by SFWindowAccessMap', () => {
    assert.equal(ACCOUNTING_CAPABILITY, 'showAccountingFields');
  });
});

describe('isPostingAction', () => {
  it('recognizes a menu/row descriptor by its neoAction', () => {
    assert.equal(isPostingAction({ key: 'post', neoAction: 'post' }), true);
    assert.equal(isPostingAction({ key: 'unpost', neoAction: 'unpost' }), true);
  });

  it('recognizes a bulk descriptor by its value', () => {
    assert.equal(isPostingAction({ value: 'post', labelKey: 'post' }), true);
    assert.equal(isPostingAction({ value: 'unpost', labelKey: 'unpost' }), true);
  });

  it('does not match other actions, even when their key says post', () => {
    assert.equal(isPostingAction({ key: 'post', documentAction: 'CO' }), false);
    assert.equal(isPostingAction({ value: 'CO' }), false);
    assert.equal(isPostingAction({ neoAction: 'void' }), false);
    assert.equal(isPostingAction(null), false);
    assert.equal(isPostingAction(undefined), false);
  });
});

describe('filterPostingActions', () => {
  const post = { key: 'post', neoAction: 'post' };
  const unpost = { value: 'unpost' };
  const complete = { key: 'complete', documentAction: 'CO' };

  it('keeps the same array when accounting is visible', () => {
    const actions = [post, unpost, complete];
    assert.equal(filterPostingActions(actions, { showAccountingFields: true }), actions);
  });

  it('drops post and unpost when the capability is false', () => {
    assert.deepEqual(filterPostingActions([post, unpost, complete], { showAccountingFields: false }), [complete]);
  });

  it('fails closed when the capability map has not loaded', () => {
    assert.deepEqual(filterPostingActions([post, complete], {}), [complete]);
    assert.deepEqual(filterPostingActions([post, complete], undefined), [complete]);
  });

  it('passes a non-array through unchanged', () => {
    assert.equal(filterPostingActions(undefined, {}), undefined);
    assert.equal(filterPostingActions(null, {}), null);
  });
});

describe('PRODUCT_MOVEMENTS_CAPABILITY', () => {
  it('is the key the backend publishes in SFWindowAccessMap', () => {
    assert.equal(PRODUCT_MOVEMENTS_CAPABILITY, 'productMovements');
  });

  it('fails closed: only an explicit true shows the Movements tab', () => {
    assert.equal(isCapabilityVisible({ productMovements: true }, PRODUCT_MOVEMENTS_CAPABILITY), true);
    assert.equal(isCapabilityVisible({ productMovements: false }, PRODUCT_MOVEMENTS_CAPABILITY), false);
    assert.equal(isCapabilityVisible({}, PRODUCT_MOVEMENTS_CAPABILITY), false);
    assert.equal(isCapabilityVisible(undefined, PRODUCT_MOVEMENTS_CAPABILITY), false);
  });
});

describe('isHiddenByCapability', () => {
  const { isHiddenByCapability } = capabilityVisibility;

  it('shows an item with no capability axis', () => {
    assert.equal(isHiddenByCapability({}, {}), false);
    assert.equal(isHiddenByCapability(undefined, null), false);
  });

  it('single string capability keeps the fail-closed behaviour', () => {
    assert.equal(isHiddenByCapability({ capability: 'a' }, { a: true }), false);
    assert.equal(isHiddenByCapability({ capability: 'a' }, { a: false }), true);
    assert.equal(isHiddenByCapability({ capability: 'a' }, null), true);
    assert.equal(isHiddenByCapability({ capability: 'a' }, { a: 'true' }), true);
  });

  it('list capability shows the item only when every key is true', () => {
    const item = { capability: ['customFields', 'isAdminOrClientAdmin'] };
    assert.equal(isHiddenByCapability(item, { customFields: true, isAdminOrClientAdmin: true }), false);
    assert.equal(isHiddenByCapability(item, { customFields: true, isAdminOrClientAdmin: false }), true);
    assert.equal(isHiddenByCapability(item, { customFields: true }), true);
    assert.equal(isHiddenByCapability(item, { isAdminOrClientAdmin: true }), true);
    assert.equal(isHiddenByCapability(item, {}), true);
    assert.equal(isHiddenByCapability(item, null), true);
  });

  it('an empty list requires nothing', () => {
    assert.equal(isHiddenByCapability({ capability: [] }, null), false);
  });

  it('hideWhenCapability hides on true and shows while loading or off, combined with a list', () => {
    assert.equal(isHiddenByCapability({ hideWhenCapability: 'v2' }, { v2: true }), true);
    assert.equal(isHiddenByCapability({ hideWhenCapability: 'v2' }, null), false);
    assert.equal(isHiddenByCapability({ hideWhenCapability: 'v2' }, { v2: false }), false);
    assert.equal(isHiddenByCapability({ capability: ['a', 'b'], hideWhenCapability: 'v2' }, { a: true, b: true, v2: true }), true);
  });
});

describe('custom-fields menu entry (menu.json)', () => {
  const menu = JSON.parse(readFileSync(new URL('../../menu.json', import.meta.url), 'utf8'));
  const item = menu.menu.flatMap(group => group.items).find(entry => entry.name === 'custom-fields');

  it('is hidden unless customFields and isAdminOrClientAdmin are both true', () => {
    assert.ok(item, 'menu.json declares the custom-fields entry');
    assert.equal(capabilityVisibility.isHiddenByCapability(item, null), true);
    assert.equal(capabilityVisibility.isHiddenByCapability(item, { customFields: true }), true);
    assert.equal(capabilityVisibility.isHiddenByCapability(item, { isAdminOrClientAdmin: true }), true);
    assert.equal(
      capabilityVisibility.isHiddenByCapability(item, { customFields: true, isAdminOrClientAdmin: true }),
      false,
    );
  });
});
