// ETP-6655 — every phone-vs-desktop decision of the TopBar, resolved once (pure, node-testable).
// `titleText` is what the left block may print next to the ⋯ menu: null on a phone, where only
// back + ⋯ remain.
export function topBarLayout(isMobile, {
  title, onBack, hasMenu, recordCount, titleExtra, breadcrumb, desktopHeaderClass,
}) {
  return {
    headerClass: isMobile ? 'flex gap-2 px-2' : desktopHeaderClass,
    showLeftBlock: isMobile ? Boolean(onBack || hasMenu) : Boolean(title || onBack),
    leftBlockClass: isMobile ? '' : 'col-start-1',
    titleBlockClass: isMobile ? 'shrink-0' : '',
    titleText: isMobile ? null : { title, recordCount, titleExtra, breadcrumb },
    searchSlotClass: isMobile ? 'flex-1' : 'col-start-2',
    searchClass: isMobile ? 'w-full min-w-0' : 'w-[392px] max-w-full',
    actionsClass: isMobile ? 'pr-0' : 'col-start-3 pr-6',
    placeholderKey: isMobile ? 'searchPlaceholderShort' : 'searchPlaceholder',
  };
}
