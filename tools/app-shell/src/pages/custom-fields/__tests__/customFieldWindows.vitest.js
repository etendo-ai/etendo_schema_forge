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

  it('answers an empty list for no targets', async () => {
    expect(await keepTargetsWithTab([])).toEqual([]);
  });
});
