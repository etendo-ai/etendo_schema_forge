// @covers tools/app-shell/src/lib/listToolbarLinks.js
// New file justification: no test covers the list toolbar link helpers; capabilityVisibility.test.js owns
// isHiddenByCapability itself, this one owns how a link resolves and gates a menu.json destination.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { findMenuItem, isMenuItemReachable, menuItemRoute } from '../listToolbarLinks.js';

const readJson = (relative) => JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8'));

const INBOX = { name: 'invoice-inbox', windowId: 'WIN-INBOX', capability: 'invoiceInbox' };
const ITEMS = [
  INBOX,
  { name: 'plain-page', path: 'custom-path' },
  { name: 'no-window', capability: 'someFlag' },
];

describe('findMenuItem', () => {
  it('finds an item by its menu.json name', () => {
    assert.equal(findMenuItem('plain-page', ITEMS), ITEMS[1]);
  });

  it('returns null for an unknown name, an empty name or a missing one', () => {
    assert.equal(findMenuItem('nope', ITEMS), null);
    assert.equal(findMenuItem('', ITEMS), null);
    assert.equal(findMenuItem(undefined, ITEMS), null);
    assert.equal(findMenuItem(null, ITEMS), null);
  });

  it('resolves the real invoice-inbox entry from the app menu.json by default', () => {
    const item = findMenuItem('invoice-inbox');
    assert.equal(item?.name, 'invoice-inbox');
    assert.equal(item.capability, 'invoiceInbox');
    assert.ok(item.windowId, 'the inbox entry carries the AD window the role needs access to');
  });

  it('returns null for an unknown name against the real menu.json', () => {
    assert.equal(findMenuItem('definitely-not-a-menu-item'), null);
  });
});

describe('menuItemRoute', () => {
  it('uses the name as the path', () => {
    assert.equal(menuItemRoute({ name: 'invoice-inbox' }), '/invoice-inbox');
  });

  it('prefers an explicit path over the name (the sidebar rule)', () => {
    assert.equal(menuItemRoute({ name: 'plain-page', path: 'custom-path' }), '/custom-path');
  });
});

describe('isMenuItemReachable', () => {
  const caps = { invoiceInbox: true };

  it('is visible when the capability is on and the window tier is full', () => {
    assert.equal(isMenuItemReachable(INBOX, caps, { 'WIN-INBOX': 'full' }), true);
  });

  it('is visible for the read-only tier', () => {
    assert.equal(isMenuItemReachable(INBOX, caps, { 'WIN-INBOX': 'read-only' }), true);
  });

  it('is hidden when the capability is off or missing', () => {
    assert.equal(isMenuItemReachable(INBOX, { invoiceInbox: false }, { 'WIN-INBOX': 'full' }), false);
    assert.equal(isMenuItemReachable(INBOX, {}, { 'WIN-INBOX': 'full' }), false);
  });

  it('is hidden while the maps are still loading (null / undefined / empty), fail closed', () => {
    assert.equal(isMenuItemReachable(INBOX, null, null), false);
    assert.equal(isMenuItemReachable(INBOX, undefined, undefined), false);
    assert.equal(isMenuItemReachable(INBOX, caps, {}), false);
    assert.equal(isMenuItemReachable(INBOX, caps, null), false);
  });

  it('is hidden when the role has tier none (or any unknown tier) on the window', () => {
    assert.equal(isMenuItemReachable(INBOX, caps, { 'WIN-INBOX': 'none' }), false);
    assert.equal(isMenuItemReachable(INBOX, caps, { 'WIN-INBOX': 'weird' }), false);
  });

  it('only checks the capability when the item has no windowId', () => {
    assert.equal(isMenuItemReachable(ITEMS[2], { someFlag: true }, {}), true);
    assert.equal(isMenuItemReachable(ITEMS[2], {}, {}), false);
  });

  it('an item with neither capability nor window is always reachable', () => {
    assert.equal(isMenuItemReachable(ITEMS[1], null, null), true);
  });

  it('honours hideWhenCapability like the sidebar does', () => {
    const legacy = { name: 'legacy', hideWhenCapability: 'v2' };
    assert.equal(isMenuItemReachable(legacy, { v2: true }, {}), false);
    assert.equal(isMenuItemReachable(legacy, { v2: false }, {}), true);
  });

  it('an unresolved link (null item) is hidden', () => {
    assert.equal(isMenuItemReachable(null, { invoiceInbox: true }, {}), false);
    assert.equal(isMenuItemReachable(undefined, { invoiceInbox: true }, {}), false);
  });
});

describe('purchase-invoice decisions: window.listViewOptions.toolbarLinks', () => {
  const decisions = readJson('../../../../../artifacts/purchase-invoice/decisions.json');
  const links = decisions.window.listViewOptions.toolbarLinks;
  const locales = ['en_US', 'es_ES', 'es_AR'].map((name) => [name, readJson(`../../locales/${name}.json`).genericLabels]);

  it('declares the go-to-inbox link with the stable test id', () => {
    assert.equal(links.length, 1);
    assert.equal(links[0].key, 'go-to-inbox');
    assert.equal(links[0].menuItem, 'invoice-inbox');
    assert.equal(links[0].testId, 'purchase-invoice-go-to-inbox');
    assert.equal(links[0].icon, 'tray');
  });

  it('points at a menu.json entry that exists', () => {
    for (const link of links) assert.ok(findMenuItem(link.menuItem), `menu.json has no item named ${link.menuItem}`);
  });

  it('has its label and tooltip keys translated in every locale', () => {
    for (const link of links) {
      for (const [name, labels] of locales) {
        assert.ok(labels[link.labelKey], `${name} lacks ${link.labelKey}`);
        assert.ok(labels[link.tooltipKey], `${name} lacks ${link.tooltipKey}`);
      }
    }
  });

  it('is carried into the contract (the generated list reads the same declaration)', () => {
    const contract = readJson('../../../../../artifacts/purchase-invoice/contract.json');
    assert.deepEqual(contract.frontendContract.window.listViewOptions.toolbarLinks, links);
  });
});
