// @covers tools/app-shell/src/pages/custom-fields/customFieldWindows.js
import { describe, expect, it } from 'vitest';
import { keepTargetsWithTab } from '../customFieldWindows.js';

// Reads the real generated contracts (`artifacts/<spec>/contract.json`), the same ones the app ships.
describe('keepTargetsWithTab', () => {
  it('keeps only the targets whose window shows the Custom fields tab', async () => {
    const targets = [
      { spec: 'sales-order', specId: 'S1' },
      { spec: 'payment-term', specId: 'S2' }, // has a window, but does not opt into `window.customFields`
      { spec: 'return-to-vendor', specId: 'S3' }, // accepted by the backend, no SPA window at all
    ];
    expect((await keepTargetsWithTab(targets)).map(target => target.spec)).toEqual(['sales-order']);
  });

  it('hides only the window whose contract fails to load', async () => {
    const opted = async () => ({ default: { frontendContract: { window: { customFields: true } } } });
    const loaders = new Map([
      ['a', opted],
      ['broken', () => Promise.reject(new Error('chunk load failed'))],
      ['b', opted],
    ]);
    const targets = [{ spec: 'a' }, { spec: 'broken' }, { spec: 'b' }];
    expect((await keepTargetsWithTab(targets, loaders)).map(target => target.spec)).toEqual(['a', 'b']);
  });

  it('answers an empty list for no targets', async () => {
    expect(await keepTargetsWithTab([])).toEqual([]);
  });
});
