// @covers tools/app-shell/src/components/contract-ui/shouldRenderMobileCards.js
import { describe, it, expect } from 'vitest';
import { shouldRenderMobileCards } from '../shouldRenderMobileCards.js';

describe('shouldRenderMobileCards', () => {
  it('is on only for a plain data table in mobile layout', () => {
    expect(shouldRenderMobileCards({ mobileLayout: true })).toBe(true);
    expect(shouldRenderMobileCards({})).toBe(false);
    expect(shouldRenderMobileCards({ mobileLayout: true, hideHeader: true })).toBe(false);
    expect(shouldRenderMobileCards({ mobileLayout: true, hideDataRows: true })).toBe(false);
    expect(shouldRenderMobileCards({ mobileLayout: true, linesLayout: 'inlineEditable' })).toBe(false);
  });
});
