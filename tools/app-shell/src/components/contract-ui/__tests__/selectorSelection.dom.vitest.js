// @covers tools/app-shell/src/components/contract-ui/selectorSelection.js
// Real-Element path of centerOptionInPanel / layoutBorderBoxHeight (the node tests have no DOM).
import { describe, it, expect } from 'vitest';
import { centerOptionInPanel } from '../selectorSelection.js';

const def = (el, props) => {
  for (const [k, v] of Object.entries(props)) {
    Object.defineProperty(el, k, { value: v, writable: true, configurable: true });
  }
};

// Panel at top 100, option 500 px below it (in layout px), option 40 px tall, 300 px viewport.
const TARGET = 500 - (300 - 40) / 2; // 370

function setup({ style = {}, layoutHeight, offsetHeight, scale = 1 }) {
  const panel = document.createElement('div');
  Object.assign(panel.style, style);
  const option = document.createElement('div');
  def(panel, {
    getBoundingClientRect: () => ({ top: 100, height: layoutHeight * scale }),
    offsetHeight, clientHeight: 300, scrollHeight: 5000, scrollTop: 0,
  });
  def(option, { getBoundingClientRect: () => ({ top: 100 + 500 * scale, height: 40 * scale }) });
  return { panel, option };
}

describe('centerOptionInPanel (real Element)', () => {
  it('uses the fractional computed height, not the rounded offsetHeight', () => {
    const { panel, option } = setup({ style: { height: '385.7px', boxSizing: 'border-box' }, layoutHeight: 385.7, offsetHeight: 386 });
    expect(centerOptionInPanel(panel, option)).toBe(true);
    expect(panel.scrollTop).toBe(TARGET);
  });

  it('adds padding and border for content-box panels', () => {
    const { panel, option } = setup({
      style: { height: '200px', paddingTop: '4px', paddingBottom: '4px', borderStyle: 'solid', borderTopWidth: '1px', borderBottomWidth: '1px' },
      layoutHeight: 210, offsetHeight: 999,
    });
    centerOptionInPanel(panel, option);
    expect(panel.scrollTop).toBe(TARGET);
  });

  it('uses the computed height as-is for border-box panels', () => {
    const { panel, option } = setup({
      style: { height: '210px', boxSizing: 'border-box', paddingTop: '4px', paddingBottom: '4px' },
      layoutHeight: 210, offsetHeight: 999,
    });
    centerOptionInPanel(panel, option);
    expect(panel.scrollTop).toBe(TARGET);
  });

  it('reaches the unscaled target while a 0.97 transform is applied', () => {
    const { panel, option } = setup({ style: { height: '385.7px', boxSizing: 'border-box' }, layoutHeight: 385.7, offsetHeight: 386, scale: 0.97 });
    centerOptionInPanel(panel, option);
    expect(panel.scrollTop).toBeCloseTo(TARGET, 6);
  });

  it('falls back to offsetHeight when the computed height is not a number', () => {
    const { panel, option } = setup({ layoutHeight: 400, offsetHeight: 400 });
    centerOptionInPanel(panel, option);
    expect(panel.scrollTop).toBe(TARGET);
  });
});
