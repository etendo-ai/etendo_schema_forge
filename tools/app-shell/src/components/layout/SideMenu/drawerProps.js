// ETP-6655 — pure props for the SideMenu drawer variant (off-canvas phone menu).
// The app runs React 18, which passes unknown attributes through: `inert=""` sets the boolean
// attribute (React 19 would need `inert: !open`).
export function sideMenuNavProps({ isDrawer, open, onClose, onNavigate }) {
  if (!isDrawer) return {};
  return {
    id: 'sidebar-drawer',
    'data-testid': 'sidebar-drawer',
    'aria-hidden': !open || undefined,
    inert: open ? undefined : '',
    // A tap on any link closes the drawer, even when it points at the current route. It goes
    // through `onNavigate` (no focus return to the hamburger: focus belongs to the new page).
    onClickCapture: (e) => { if (e.target.closest?.('a[href]')) (onNavigate ?? onClose)?.(); },
  };
}

export function sideMenuNavClass({ isDrawer, open }) {
  if (!isDrawer) return 'z-40 transition-[width] duration-200 ease-in-out';
  return `z-50 shadow-xl transition-transform duration-200 ease-in-out ${open ? 'translate-x-0' : '-translate-x-full'}`;
}

export function collapseButtonProps({ isDrawer, onClose, onToggle, ui }) {
  return {
    onClick: isDrawer ? onClose : onToggle,
    'aria-label': isDrawer ? ui('closeNavigation') : ui('collapseMenu'),
    'data-testid': isDrawer ? 'sidebar-drawer-close' : 'sidebar-collapse',
  };
}
