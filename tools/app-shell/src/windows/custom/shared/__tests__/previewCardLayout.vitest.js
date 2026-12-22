// @covers tools/app-shell/src/windows/custom/shared/previewCardLayout.js
import { describe, it, expect } from 'vitest';
import { previewCardLayout, DOCUMENT_TAB_KEY } from '../previewCardLayout.js';

const tabs = [{ key: 'general', label: 'G', content: 'x' }];

describe('previewCardLayout', () => {
  it('desktop: side panel, no document tab, wide card only with a left panel', () => {
    const l = previewCardLayout({ isMobile: false, hasLeftPanel: true, tabs, activeTab: 'general' });
    expect(l.showSidePanel).toBe(true);
    expect(l.hasDocumentTab).toBe(false);
    expect(l.cardStyle.width).toContain('1400px');
    expect(previewCardLayout({ isMobile: false, hasLeftPanel: false, tabs, activeTab: 'general' }).cardStyle.width).toBe(380);
  });
  it('phone: full-screen card and a leading document tab', () => {
    const l = previewCardLayout({ isMobile: true, hasLeftPanel: true, tabs, activeTab: 'general', documentLabel: 'Doc' });
    expect(l.cardStyle.width).toBe('100vw');
    expect(l.visibleTabs.map((t) => t.key)).toEqual([DOCUMENT_TAB_KEY, 'general']);
    expect(l.visibleTabs[0].label).toBe('Doc');
    expect(l.documentWrapperClass).toBe('hidden');
    expect(previewCardLayout({ isMobile: true, hasLeftPanel: true, tabs, activeTab: DOCUMENT_TAB_KEY }).documentWrapperClass).not.toContain('hidden');
  });
  it('falls back to the first visible tab when the active key is gone', () => {
    expect(previewCardLayout({ isMobile: true, hasLeftPanel: true, tabs: [], activeTab: null }).shownTab).toBe(DOCUMENT_TAB_KEY);
    expect(previewCardLayout({ isMobile: false, hasLeftPanel: true, tabs, activeTab: DOCUMENT_TAB_KEY }).shownTab).toBe('general');
  });
});
