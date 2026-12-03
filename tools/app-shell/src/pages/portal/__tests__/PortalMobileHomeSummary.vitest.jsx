// @covers tools/app-shell/src/pages/portal/PortalMobileHomeSummary.jsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// The key plus its variables, so an assertion sees which values reached the copy.
function t(key, vars) {
  return vars ? `${key} ${JSON.stringify(vars)}` : key;
}
vi.mock('@/i18n', () => ({
  useUI: () => t,
  useLocaleSwitch: () => ({ locale: 'es_ES', setLocale: vi.fn() }),
  useLocale: () => ({ genericLabels: {}, statuses: {} }),
}));

import PortalMobileHomeSummary from '../PortalMobileHomeSummary.jsx';

const balance = (over = {}) => ({
  currency: 'EUR', outstanding: 100, overdue: 0, overdueSince: null, pendingCount: 1, ...over,
});

function renderSummary(props = {}) {
  const onNavigate = vi.fn();
  render(
    <PortalMobileHomeSummary
      identity={{ tenantName: 'Acme Corp', businessPartnerName: 'Ana' }}
      logoUrl={null}
      balances={[balance()]}
      onSearch={vi.fn()}
      onNavigate={onNavigate}
      {...props}
    />,
  );
  return { onNavigate };
}

describe('PortalMobileHomeSummary', () => {
  it.each([
    [0, 'portalNothingPending'],
    [1, 'portalPendingInvoicesSentence_one {"count":1}'],
    [3, 'portalPendingInvoicesSentence_plural {"count":3}'],
  ])('words %i pending invoices as the right sentence', (pendingCount, sentence) => {
    renderSummary({ balances: [balance({ pendingCount })] });
    expect(screen.getByTestId('portal-mobile-greeting')).toHaveTextContent(sentence);
  });

  it('shows the overdue badge and its "Desde el" date only when there is an overdue amount', () => {
    renderSummary({ balances: [balance({ overdue: 40, overdueSince: '2026-08-10' })] });
    expect(screen.getByTestId('portal-pending-hero-overdue')).toBeInTheDocument();
    expect(screen.getByTestId('portal-pending-hero-since')).toHaveTextContent('portalSinceDate');
  });

  it('hides the overdue badge when nothing is overdue', () => {
    renderSummary({ balances: [balance({ overdue: 0, overdueSince: '2026-08-10' })] });
    expect(screen.queryByTestId('portal-pending-hero-overdue')).not.toBeInTheDocument();
    expect(screen.queryByTestId('portal-pending-hero-since')).not.toBeInTheDocument();
  });

  it('opens the pending invoices list from "Ver facturas pendientes"', async () => {
    const user = userEvent.setup();
    const { onNavigate } = renderSummary();
    await user.click(screen.getByTestId('portal-view-pending-invoices'));
    expect(onNavigate).toHaveBeenCalledWith({ view: 'list', kind: 'INVOICE', group: 'pending' });
  });

  it('offers no "Ver facturas pendientes" when nothing is pending', () => {
    renderSummary({ balances: [balance({ pendingCount: 0 })] });
    expect(screen.queryByTestId('portal-view-pending-invoices')).not.toBeInTheDocument();
  });

  it('falls back to the tenant initials when there is no logo', () => {
    renderSummary();
    expect(screen.queryByTestId('portal-logo')).not.toBeInTheDocument();
    expect(screen.getByTestId('portal-logo-tile')).toHaveTextContent('AC');
  });

  it('renders the logo image when a logoUrl is given', () => {
    renderSummary({ logoUrl: 'https://cdn.test/logo.png' });
    expect(screen.getByTestId('portal-logo')).toHaveAttribute('src', 'https://cdn.test/logo.png');
  });
});
