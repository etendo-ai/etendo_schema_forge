// @covers tools/app-shell/src/components/contract-ui/detailViewHelpers.jsx
// ETP-5116 — secondaryTabs.visibleWhenCapability gating, mirroring the
// field-level visibleWhenCapability pattern (ETP-4520). buildInitialTabs
// (detailViewHelpers.jsx, re-exported from DetailView.jsx) is the derived,
// render-facing tab list that feeds both the tab-strip nav (`tabs.map` in
// DetailView.jsx) and the `openSecondaryTab` deep-link lookup
// (`tabs.findIndex(tab => tab.key === targetTabKey)`) — filtering a
// capability-hidden secondaryTab out of THIS list (not `secondaryTabs`
// itself) hides it from the nav strip and makes the deep-link a no-op,
// without disturbing index-based (`secondaryHooks[i]`) or key-based
// (`secondaryTabs.find`) lookups elsewhere in DetailView that still index
// into the original, untouched `secondaryTabs` array.
import { describe, it, expect, vi } from 'vitest';
import { buildInitialTabs } from '../DetailView.jsx';
import {
  belowStripTabs, isActiveBelowTab, isCustomTabShown, splitCustomTabsByPlacement,
} from '../detailViewHelpers.jsx';

describe('buildInitialTabs — visibleWhenCapability gating (ETP-5116)', () => {
  const baseParams = (overrides = {}) => ({
    secondaryHooks: [{ children: [] }, { children: [] }],
    panelCounts: {},
    DetailTable: null,
    detailLabel: null,
    detailEntity: null,
    hook: {},
    detailTabIndex: undefined,
    detailTabOrder: undefined,
    CustomLines: null,
    customLinesLabel: null,
    customLinesCount: null,
    customTabsAfterBottom: false,
    tabCustomTabs: [],
    ui: (k) => k,
    customTabCounts: {},
    customTabVisibility: {},
    ...overrides,
  });

  it('includes a secondaryTab with no visibleWhenCapability declared (no regression)', () => {
    const secondaryTabs = [{ key: 'accounting', label: 'Accounting' }];
    const tabs = buildInitialTabs(baseParams({ secondaryTabs, capabilities: {} }));
    expect(tabs.map((t) => t.key)).toEqual(['accounting']);
  });

  it('excludes a secondaryTab whose visibleWhenCapability is not granted', () => {
    const secondaryTabs = [{ key: 'accounting', label: 'Accounting', visibleWhenCapability: 'showAccountingFields' }];
    const tabs = buildInitialTabs(baseParams({ secondaryTabs, capabilities: { showAccountingFields: false } }));
    expect(tabs.map((t) => t.key)).toEqual([]);
  });

  it('excludes a secondaryTab whose visibleWhenCapability is not present in the map at all (fail-closed)', () => {
    const secondaryTabs = [{ key: 'accounting', label: 'Accounting', visibleWhenCapability: 'showAccountingFields' }];
    const tabs = buildInitialTabs(baseParams({ secondaryTabs, capabilities: {} }));
    expect(tabs.map((t) => t.key)).toEqual([]);
  });

  it('includes a secondaryTab whose visibleWhenCapability IS granted', () => {
    const secondaryTabs = [{ key: 'accounting', label: 'Accounting', visibleWhenCapability: 'showAccountingFields' }];
    const tabs = buildInitialTabs(baseParams({ secondaryTabs, capabilities: { showAccountingFields: true } }));
    expect(tabs.map((t) => t.key)).toEqual(['accounting']);
  });

  it('preserves the secondaryHooks index alignment for entries after a filtered-out tab', () => {
    // secondaryHooks[1] belongs to 'lines2' by POSITION in the original secondaryTabs
    // array, regardless of 'accounting' (index 0) being filtered out of the derived
    // tabs list — this guards against a naive .filter().map() that would have
    // re-indexed and silently pulled the wrong hook's child count.
    const secondaryTabs = [
      { key: 'accounting', label: 'Accounting', visibleWhenCapability: 'showAccountingFields' },
      { key: 'lines2', label: 'Lines 2' },
    ];
    const secondaryHooks = [{ children: [{ id: 'a' }] }, { children: [{ id: 'b' }, { id: 'c' }] }];
    const tabs = buildInitialTabs(baseParams({
      secondaryTabs, secondaryHooks, capabilities: { showAccountingFields: false },
    }));
    expect(tabs).toHaveLength(1);
    expect(tabs[0].key).toBe('lines2');
    expect(tabs[0].count).toBe(2);
  });

  it('mixed windows: only the gated tab is excluded, others render normally', () => {
    const secondaryTabs = [
      { key: 'customerAccounting', label: 'Customer Accounting', visibleWhenCapability: 'showAccountingFields' },
      { key: 'vendorAccounting', label: 'Vendor Accounting', visibleWhenCapability: 'showAccountingFields' },
      { key: 'notes', label: 'Notes' },
    ];
    const secondaryHooks = [{ children: [] }, { children: [] }, { children: [] }];
    const tabs = buildInitialTabs(baseParams({
      secondaryTabs, secondaryHooks, capabilities: { showAccountingFields: false },
    }));
    expect(tabs.map((t) => t.key)).toEqual(['notes']);
  });

  it('a missing capabilities map (undefined) fails closed for a gated tab but still renders an ungated one', () => {
    const secondaryTabs = [
      { key: 'accounting', label: 'Accounting', visibleWhenCapability: 'showAccountingFields' },
      { key: 'notes', label: 'Notes' },
    ];
    const tabs = buildInitialTabs(baseParams({ secondaryTabs, capabilities: undefined }));
    expect(tabs.map((t) => t.key)).toEqual(['notes']);
  });
});

// ETP-6590 — custom tabs (e.g. the generator's `customFields` item) honor visibleWhenCapability
// exactly as secondary tabs do: dropped at the source so the component never mounts.
describe('custom tabs — visibleWhenCapability gating (ETP-6590)', () => {
  const Comp = () => null;
  const gated = { key: 'customFields', labelKey: 'customFields', Component: Comp, placement: 'tab', visibleWhenCapability: 'customFields' };
  const footer = { key: 'notesChip', label: 'Notes', Component: Comp, visibleWhenCapability: 'customFields' };
  const plain = { key: 'attachments', label: 'Attachments', Component: Comp, placement: 'tab' };

  it('splitCustomTabsByPlacement drops gated tab and footer items when the capability is not granted', () => {
    const { tabCustomTabs, footerCustomTabs } = splitCustomTabsByPlacement([gated, footer, plain], {});
    expect(tabCustomTabs.map((ct) => ct.key)).toEqual(['attachments']);
    expect(footerCustomTabs).toEqual([]);
  });

  it('splitCustomTabsByPlacement keeps gated items when the capability is granted', () => {
    const { tabCustomTabs, footerCustomTabs } = splitCustomTabsByPlacement([gated, footer, plain], { customFields: true });
    expect(tabCustomTabs.map((ct) => ct.key)).toEqual(['customFields', 'attachments']);
    expect(footerCustomTabs.map((ct) => ct.key)).toEqual(['notesChip']);
  });

  it('splitCustomTabsByPlacement fails closed on a missing capabilities map and tolerates undefined customTabs', () => {
    expect(splitCustomTabsByPlacement([gated], undefined).tabCustomTabs).toEqual([]);
    expect(splitCustomTabsByPlacement(undefined, {})).toEqual({ footerCustomTabs: [], tabCustomTabs: [] });
  });

  it('buildInitialTabs also drops a gated custom tab passed to it directly', () => {
    const base = {
      secondaryTabs: [], secondaryHooks: [], panelCounts: {}, DetailTable: null, hook: {},
      CustomLines: null, customTabsAfterBottom: false, ui: (k) => k, customTabCounts: {}, customTabVisibility: {},
      tabCustomTabs: [gated, plain],
    };
    expect(buildInitialTabs({ ...base, capabilities: {} }).map((t) => t.key)).toEqual(['custom:attachments']);
    expect(buildInitialTabs({ ...base, capabilities: { customFields: true } }).map((t) => t.key))
      .toEqual(['custom:customFields', 'custom:attachments']);
  });
});

// ETP-6590 — one visibility rule for both tab strips: onVisibilityChange(false) and the
// `hiddenWhileNew` static hide the tab in the main strip AND the customTabsAfterBottom strip.
describe('custom tab visibility — main and below-bottom strips (ETP-6590)', () => {
  const Plain = () => null;
  const NewHidden = () => null;
  NewHidden.hiddenWhileNew = true;
  const a = { key: 'a', label: 'A', Component: Plain, placement: 'tab' };
  const cf = { key: 'customFields', label: 'CF', Component: NewHidden, placement: 'tab' };
  const c = { key: 'c', label: 'C', Component: Plain, placement: 'tab' };

  it('isCustomTabShown: reported-hidden and hiddenWhileNew-on-new are hidden, everything else shown', () => {
    expect(isCustomTabShown(a, {}, false)).toBe(true);
    expect(isCustomTabShown(a, { a: false }, false)).toBe(false);
    expect(isCustomTabShown(cf, {}, true)).toBe(false);
    expect(isCustomTabShown(cf, {}, false)).toBe(true);
    expect(isCustomTabShown(a, {}, true)).toBe(true);
  });

  it('buildInitialTabs hides a hiddenWhileNew tab on a new record only', () => {
    const base = {
      secondaryTabs: [], secondaryHooks: [], panelCounts: {}, DetailTable: null, hook: {},
      CustomLines: null, customTabsAfterBottom: false, ui: (k) => k, customTabCounts: {}, customTabVisibility: {},
      tabCustomTabs: [a, cf], capabilities: {},
    };
    expect(buildInitialTabs({ ...base, isNew: true }).map((t) => t.key)).toEqual(['custom:a']);
    expect(buildInitialTabs({ ...base, isNew: false }).map((t) => t.key)).toEqual(['custom:a', 'custom:customFields']);
  });

  it('belowStripTabs honors onVisibilityChange(false) and hiddenWhileNew', () => {
    expect(belowStripTabs([a, cf, c], { customFields: false }, false).map((t) => t.key)).toEqual(['a', 'c']);
    expect(belowStripTabs([a, cf, c], {}, true).map((t) => t.key)).toEqual(['a', 'c']);
    expect(belowStripTabs([a, cf, c], {}, false).map((t) => t.key)).toEqual(['a', 'customFields', 'c']);
  });

  it('isActiveBelowTab matches by key over the shown tabs and falls back to the first past the end', () => {
    const shown = belowStripTabs([a, cf, c], { customFields: false }, false);
    expect(isActiveBelowTab(c, shown, 1)).toBe(true);
    expect(isActiveBelowTab(cf, shown, 1)).toBe(false);
    expect(isActiveBelowTab(a, shown, 5)).toBe(true);
    expect(isActiveBelowTab(a, [], 0)).toBe(false);
  });
});
