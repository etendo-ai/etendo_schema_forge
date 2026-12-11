import { useEffect, useRef } from 'react';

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

export function sideMenuNavWidth({ isDrawer, expandedWidth, width }) {
  return isDrawer ? expandedWidth : width;
}

// Escape closes an open drawer (unless another handler already consumed the key).
export function useDrawerEscape({ isDrawer, open, onClose }) {
  useEffect(() => {
    if (!isDrawer || !open || typeof onClose !== 'function') return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isDrawer, open, onClose]);
}

// Moves focus to the returned ref's element (the close button) each time the drawer opens.
// follow-up: Focus trap for the mobile navigation drawer (Tab can still leave the open drawer).
export function useDrawerInitialFocus({ isDrawer, open }) {
  const ref = useRef(null);
  useEffect(() => {
    if (isDrawer && open) ref.current?.focus();
  }, [isDrawer, open]);
  return ref;
}
