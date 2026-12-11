// ETP-6655 — every phone-vs-desktop decision of the TopBar, resolved once (pure, node-testable).
export function topBarLayout(isMobile, { title, onBack, hasMenu }) {
  return {
    headerMode: isMobile ? 'flex gap-2 px-2' : null,
    showLeftBlock: isMobile ? Boolean(onBack || hasMenu) : Boolean(title || onBack),
    leftBlockClass: isMobile ? '' : 'col-start-1',
    titleBlockClass: isMobile ? 'shrink-0' : '',
    showTitleText: !isMobile,
    searchSlotClass: isMobile ? 'flex-1' : 'col-start-2',
    searchClass: isMobile ? 'w-full min-w-0' : 'w-[392px] max-w-full',
    actionsClass: isMobile ? 'pr-0' : 'col-start-3 pr-6',
    placeholderKey: isMobile ? 'searchPlaceholderShort' : 'searchPlaceholder',
  };
}
