// @covers tools/app-shell/src/components/contract-ui/ListToolbarLinks.jsx
// @covers tools/app-shell/src/lib/listToolbarLinks.js
//
// The list toolbar's declarative navigation buttons (`listViewOptions.toolbarLinks`). The link resolves
// its route, capability and window access from the real menu.json entry (`invoice-inbox`), so only the
// auth maps, the router and i18n are stubbed here.

const { navigate, access } = vi.hoisted(() => ({
  navigate: vi.fn(),
  access: { capabilities: {}, windowAccess: {} },
}));

vi.mock('@/i18n', () => ({ useUI: () => (key) => key }));
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));
vi.mock('@/hooks/useCapabilitiesSafe.js', () => ({
  useCapabilitiesSafe: () => access.capabilities,
  useWindowAccessSafe: () => access.windowAccess,
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ListToolbarLinks from '../ListToolbarLinks.jsx';
import menuConfig from '@/menu.json';

const INBOX_ITEM = menuConfig.menu.flatMap((group) => group.items || []).find((item) => item.name === 'invoice-inbox');

const LINK = {
  key: 'go-to-inbox',
  menuItem: 'invoice-inbox',
  icon: 'tray',
  labelKey: 'listToolbarInvoiceInbox',
  tooltipKey: 'listToolbarInvoiceInboxTooltip',
  testId: 'purchase-invoice-go-to-inbox',
};

function grant(tier = 'full') {
  access.capabilities = { invoiceInbox: true };
  access.windowAccess = { [INBOX_ITEM.windowId]: tier };
}

beforeEach(() => {
  navigate.mockClear();
  grant();
});

describe('ListToolbarLinks', () => {
  it('renders the button with its label, the tooltip as title and the declared test id', () => {
    render(<ListToolbarLinks links={[LINK]} />);
    const button = screen.getByTestId('purchase-invoice-go-to-inbox');
    expect(button).toHaveTextContent('listToolbarInvoiceInbox');
    expect(button).toHaveAttribute('title', 'listToolbarInvoiceInboxTooltip');
    expect(button).toHaveAttribute('type', 'button');
  });

  it('draws the tray icon as a decorative svg with its own test id', () => {
    render(<ListToolbarLinks links={[LINK]} />);
    const icon = screen.getByTestId('purchase-invoice-go-to-inbox-icon');
    expect(icon).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('purchase-invoice-go-to-inbox')).toContainElement(icon);
  });

  it('draws the funnel icon (a different glyph from the tray) when the link names it', () => {
    const { unmount } = render(<ListToolbarLinks links={[LINK]} />);
    const trayMarkup = screen.getByTestId('purchase-invoice-go-to-inbox-icon').innerHTML;
    unmount();

    render(<ListToolbarLinks links={[{ ...LINK, icon: 'funnel' }]} />);
    const icon = screen.getByTestId('purchase-invoice-go-to-inbox-icon');
    expect(icon.tagName.toLowerCase()).toBe('svg');
    expect(icon).toHaveAttribute('aria-hidden', 'true');
    expect(icon.innerHTML).not.toBe('');
    expect(icon.innerHTML).not.toBe(trayMarkup);
  });

  it('uses the label as the title when no tooltip key is declared', () => {
    render(<ListToolbarLinks links={[{ ...LINK, tooltipKey: undefined }]} />);
    expect(screen.getByTestId('purchase-invoice-go-to-inbox')).toHaveAttribute('title', 'listToolbarInvoiceInbox');
  });

  it('defaults the test id to list-toolbar-link-<key>, then to the menu item name', () => {
    render(<ListToolbarLinks links={[{ ...LINK, testId: undefined }, { ...LINK, key: undefined, testId: undefined }]} />);
    expect(screen.getByTestId('list-toolbar-link-go-to-inbox')).toBeInTheDocument();
    expect(screen.getByTestId('list-toolbar-link-invoice-inbox')).toBeInTheDocument();
  });

  it('omits the icon when the icon name is unknown', () => {
    render(<ListToolbarLinks links={[{ ...LINK, icon: 'not-an-icon' }]} />);
    expect(screen.getByTestId('purchase-invoice-go-to-inbox')).toBeInTheDocument();
    expect(screen.queryByTestId('purchase-invoice-go-to-inbox-icon')).toBeNull();
  });

  it('navigates to the menu.json route of the menu item on click', () => {
    render(<ListToolbarLinks links={[LINK]} />);
    fireEvent.click(screen.getByTestId('purchase-invoice-go-to-inbox'));
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('/invoice-inbox');
  });

  it('is visible for the read-only window tier too', () => {
    grant('read-only');
    render(<ListToolbarLinks links={[LINK]} />);
    expect(screen.getByTestId('purchase-invoice-go-to-inbox')).toBeInTheDocument();
  });

  it.each([
    ['the capability is off', () => { access.capabilities = { invoiceInbox: false }; }],
    ['the capability is absent', () => { access.capabilities = {}; }],
    ['the window tier is none', () => { grant('none'); }],
    ['the maps are still loading', () => { access.capabilities = {}; access.windowAccess = {}; }],
  ])('renders nothing when %s', (_name, arrange) => {
    arrange();
    const { container } = render(<ListToolbarLinks links={[LINK]} />);
    expect(container).toBeEmptyDOMElement();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('renders nothing for a menu item that does not exist', () => {
    const { container } = render(<ListToolbarLinks links={[{ ...LINK, menuItem: 'ghost-window' }]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it.each([[undefined], [null], [[]]])('renders nothing for links = %j', (links) => {
    const { container } = render(<ListToolbarLinks links={links} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders each reachable link and skips the hidden ones', () => {
    render(<ListToolbarLinks links={[LINK, { ...LINK, key: 'ghost', menuItem: 'ghost-window', testId: 'ghost-link' }]} />);
    expect(screen.getByTestId('purchase-invoice-go-to-inbox')).toBeInTheDocument();
    expect(screen.queryByTestId('ghost-link')).toBeNull();
  });
});
