// ETP-6655 — phone-vs-desktop layout of GenericPreviewModal, resolved once (pure, node-testable).
export const DOCUMENT_TAB_KEY = '__document';

export function previewCardLayout({ isMobile, hasLeftPanel, tabs, activeTab, documentLabel }) {
  const hasDocumentTab = isMobile && hasLeftPanel;
  const visibleTabs = hasDocumentTab ? [{ key: DOCUMENT_TAB_KEY, label: documentLabel, content: null }, ...tabs] : tabs;
  // Fall back to the first visible tab when the current key is gone (e.g. viewport crossed 768 px).
  const shownTab = visibleTabs.some((t) => t.key === activeTab) ? activeTab : visibleTabs[0]?.key;
  let cardStyle = { top: 8, right: 8, bottom: 8, width: 380, borderRadius: 12 };
  if (isMobile) cardStyle = { top: 0, right: 0, bottom: 0, left: 0, width: '100vw', borderRadius: 0 };
  else if (hasLeftPanel) cardStyle = { ...cardStyle, width: 'min(calc(100vw - 308px), 1400px)' };
  return {
    hasDocumentTab,
    visibleTabs,
    shownTab,
    showSidePanel: hasLeftPanel && !isMobile,
    cardStyle,
    rightColumnClass: isMobile ? 'w-full min-w-0 flex-1 flex flex-col relative' : 'w-[380px] shrink-0 flex flex-col relative',
    documentWrapperClass: shownTab === DOCUMENT_TAB_KEY ? 'flex h-full min-h-[60vh] flex-col px-3 pt-3' : 'hidden',
  };
}
