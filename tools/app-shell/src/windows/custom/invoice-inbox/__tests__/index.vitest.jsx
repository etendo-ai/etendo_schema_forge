import { MemoryRouter } from 'react-router-dom';
// @covers tools/app-shell/src/windows/custom/invoice-inbox/index.jsx
import { render, screen } from '@testing-library/react';

let mockCapabilities = {};
let mockTier = 'full';
let mockAuth = {};
const mockWindowIds = [];

vi.mock('@etendo-ai/app-shell-core/auth', () => ({ useAuthOptional: () => mockAuth }));
vi.mock('@/auth/AuthContext.jsx', () => ({ useWindowAccess: (id) => { mockWindowIds.push(id); return mockTier; } }));
vi.mock('@/hooks/useCapabilitiesSafe.js', () => ({ useCapabilitiesSafe: () => mockCapabilities }));
vi.mock('@/components/access/ProcessAccessGuard.jsx', () => ({
  AccessDeniedMessage: () => <div data-testid="window-access-denied" />,
}));
vi.mock('../InvoiceInboxEmailSettings.jsx', () => ({
  InvoiceMailHistoryPage: () => <div data-testid="mail-history" />,
}));
vi.mock('../InvoiceInboxPage.jsx', () => ({
  default: ({ apiBaseUrl, canManageMail }) => (
    <div data-testid="inbox-page" data-api={apiBaseUrl} data-can-manage-mail={canManageMail} />
  ),
}));

import InvoiceInboxRoute, { INVOICE_INBOX_WINDOW_ID } from '../index.jsx';

beforeEach(() => {
  mockCapabilities = { invoiceInbox: true };
  mockTier = 'full';
  mockAuth = { accessLoaded: true };
  mockWindowIds.length = 0;
});

const renderRoute = (path = '/') => render(
  <MemoryRouter initialEntries={[path]}><InvoiceInboxRoute apiBaseUrl="/sws/neo/invoice-inbox" /></MemoryRouter>,
);

describe('InvoiceInbox route guard', () => {
  it('renders the page, forwarding props, when the capability is on and the window access is granted', () => {
    renderRoute();
    expect(screen.getByTestId('inbox-page')).toHaveAttribute('data-api', '/sws/neo/invoice-inbox');
    expect(screen.getByTestId('inbox-page')).toHaveAttribute('data-can-manage-mail', 'false');
    expect(mockWindowIds).toContain(INVOICE_INBOX_WINDOW_ID);
    expect(INVOICE_INBOX_WINDOW_ID).toBe('81AC659E93504927B459E0CAE80CE923');
  });

  it('derives mail access from the current role again on a role switch within the same organization', () => {
    const route = () => <MemoryRouter><InvoiceInboxRoute canManageMail onHistory={vi.fn()} /></MemoryRouter>;
    mockCapabilities = { invoiceInbox: true, isAdminOrClientAdmin: true };
    const view = render(route());
    expect(screen.getByTestId('inbox-page')).toHaveAttribute('data-can-manage-mail', 'true');

    mockCapabilities = { invoiceInbox: true, isAdminOrClientAdmin: false };
    view.rerender(route());
    expect(screen.getByTestId('inbox-page')).toHaveAttribute('data-can-manage-mail', 'false');
  });

  it('denies access without the invoiceInbox capability', () => {
    mockCapabilities = { invoiceInbox: false };
    renderRoute();
    expect(screen.getByTestId('window-access-denied')).toBeInTheDocument();
    expect(screen.queryByTestId('inbox-page')).toBeNull();
  });

  it('fails closed when the capability key is absent', () => {
    mockCapabilities = {};
    renderRoute();
    expect(screen.getByTestId('window-access-denied')).toBeInTheDocument();
  });

  it('denies access when the window access tier is none', () => {
    mockTier = 'none';
    renderRoute();
    expect(screen.getByTestId('window-access-denied')).toBeInTheDocument();
    expect(screen.queryByTestId('inbox-page')).toBeNull();
  });

  it('an admin without the capability is still denied (capability is its own axis)', () => {
    mockCapabilities = { isAdminOrClientAdmin: true };
    renderRoute();
    expect(screen.getByTestId('window-access-denied')).toBeInTheDocument();
  });

  it('shows a loading state, not access denied, while the access maps are loading', () => {
    mockAuth = { accessLoaded: false };
    mockCapabilities = {};
    renderRoute();
    expect(screen.getByTestId('invoice-inbox-access-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('window-access-denied')).toBeNull();
    expect(screen.queryByTestId('inbox-page')).toBeNull();
  });

  it('fails closed once loaded', () => {
    mockAuth = { accessLoaded: true };
    mockCapabilities = {};
    renderRoute();
    expect(screen.getByTestId('window-access-denied')).toBeInTheDocument();
    expect(screen.queryByTestId('invoice-inbox-access-loading')).toBeNull();
  });

  it('treats a missing accessLoaded (no AuthProvider / older core) as loaded', () => {
    mockAuth = undefined;
    renderRoute();
    expect(screen.getByTestId('inbox-page')).toBeInTheDocument();
  });
});

const historyRoute = () => (
  <MemoryRouter><InvoiceInboxRoute windowName="invoice-mail-history" apiBaseUrl="/sws/neo/invoice-mail-history" /></MemoryRouter>
);

it('opens the dedicated settings page for an authorized administrator', () => {
  mockCapabilities.isAdminOrClientAdmin = true;
  const view = render(historyRoute());
  expect(screen.getByTestId('mail-history')).toBeInTheDocument();
  expect(screen.queryByTestId('inbox-page')).toBeNull();

  mockCapabilities = { invoiceInbox: true };
  view.rerender(historyRoute());
  expect(screen.queryByTestId('mail-history')).toBeNull();
  expect(screen.getByTestId('window-access-denied')).toBeInTheDocument();
});

it.each([
  [false, true, 'full'],
  [true, false, 'full'],
  [true, true, 'none'],
])('guards direct access to history for inbox=%s, admin=%s, tier=%s', (invoiceInbox, isAdminOrClientAdmin, tier) => {
  mockCapabilities = { invoiceInbox, isAdminOrClientAdmin };
  mockTier = tier;
  render(historyRoute());
  expect(screen.getByTestId('window-access-denied')).toBeInTheDocument();
  expect(screen.queryByTestId('mail-history')).toBeNull();
});

it('resets history after a session organization switch', () => {
  mockCapabilities.isAdminOrClientAdmin = true;
  mockAuth = { accessLoaded: true, selectedOrg: { id: 'north' } };
  const view = render(historyRoute());
  const original = screen.getByTestId('mail-history');
  mockAuth = { accessLoaded: true, selectedOrg: { id: 'south' } };
  view.rerender(historyRoute());
  expect(screen.getByTestId('mail-history')).not.toBe(original);
});
