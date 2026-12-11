// @covers tools/app-shell/src/components/layout/TopBar/topBarLayout.js
import { describe, it, expect } from 'vitest';
import { topBarLayout } from '../topBarLayout.js';

describe('topBarLayout', () => {
  it('keeps the desktop grid with a title or a back button', () => {
    expect(topBarLayout(false, { title: 'A' }).showLeftBlock).toBe(true);
    expect(topBarLayout(false, { onBack: () => {} }).showLeftBlock).toBe(true);
    expect(topBarLayout(false, {}).showLeftBlock).toBe(false);
    expect(topBarLayout(false, {}).headerMode).toBeNull();
  });
  it('on a phone shows the left block only for back or the ⋯ menu, never the title text', () => {
    expect(topBarLayout(true, { title: 'A' }).showLeftBlock).toBe(false);
    expect(topBarLayout(true, { hasMenu: true }).showLeftBlock).toBe(true);
    expect(topBarLayout(true, { onBack: () => {} }).showLeftBlock).toBe(true);
    expect(topBarLayout(true, {}).showTitleText).toBe(false);
    expect(topBarLayout(true, {}).placeholderKey).toBe('searchPlaceholderShort');
  });
});
