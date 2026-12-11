// @covers tools/app-shell/src/components/layout/SideMenu/drawerProps.js
import { describe, it, expect, vi } from 'vitest';
import { sideMenuNavProps, sideMenuNavClass, collapseButtonProps } from '../drawerProps.js';

describe('drawerProps', () => {
  it('adds nothing for the rail', () => {
    expect(sideMenuNavProps({ isDrawer: false, open: true })).toEqual({});
    expect(sideMenuNavClass({ isDrawer: false })).toContain('z-40');
  });
  it('is inert and hidden while closed, interactive while open', () => {
    expect(sideMenuNavProps({ isDrawer: true, open: false })).toMatchObject({ id: 'sidebar-drawer', inert: '', 'aria-hidden': true });
    const open = sideMenuNavProps({ isDrawer: true, open: true });
    expect(open.inert).toBeUndefined();
    expect(open['aria-hidden']).toBeUndefined();
    expect(sideMenuNavClass({ isDrawer: true, open: true })).toContain('translate-x-0');
    expect(sideMenuNavClass({ isDrawer: true, open: false })).toContain('-translate-x-full');
  });
  it('closes on a link click only', () => {
    const onClose = vi.fn();
    const { onClickCapture } = sideMenuNavProps({ isDrawer: true, open: true, onClose });
    onClickCapture({ target: { closest: () => null } });
    expect(onClose).not.toHaveBeenCalled();
    onClickCapture({ target: { closest: () => ({}) } });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('picks the close or collapse control', () => {
    const ui = (k) => k;
    expect(collapseButtonProps({ isDrawer: true, ui })['data-testid']).toBe('sidebar-drawer-close');
    expect(collapseButtonProps({ isDrawer: false, ui })['aria-label']).toBe('collapseMenu');
  });
});
