// @covers tools/app-shell/src/windows/custom/financial-account/EditAccountBankConnection.jsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/components/financial-accounts/LastSyncLabel.jsx', () => ({
  LastSyncLabel: ({ date }) => <span data-testid="bank-connection-last-sync">{date}</span>,
}));
vi.mock('@/components/financial-accounts/BankSyncIcon.jsx', () => ({
  BankSyncIcon: () => <i data-testid="sync-icon" />,
}));
vi.mock('../BankImportSettingsFields.jsx', () => ({
  BankImportSettingsFields: ({ children }) => <div data-testid="import-settings">{children}</div>,
}));
vi.mock('../LegacyBankImportSettings.jsx', () => ({
  LegacyBankImportSettings: () => <div data-testid="legacy-settings" />,
}));
vi.mock('../BankSyncBanner.jsx', () => ({
  BankSyncBanner: () => <div data-testid="sync-banner" />,
}));

import { BankConnectionSection, BankConnectionStatusBadge } from '../EditAccountBankConnection.jsx';

const ui = (key) => key;

const baseConnection = (over = {}) => ({
  connected: false, reconnectable: false, hasBankLink: false, loading: false, syncing: false,
  status: null, form: { importFromDate: '', importToDate: '', statementGrouping: 'x' },
  setForm: vi.fn(), importSettingsEnabled: true, settingsDirty: false, rangeInvalid: false,
  syncingAccounts: [], handleSync: vi.fn(), handleReconnect: vi.fn(), ...over,
});

function setup(connection, props = {}) {
  const handlers = { onConnect: vi.fn(), onReconnect: vi.fn() };
  render(
    <BankConnectionSection
      ui={ui} bankConnection={connection} busy={false} connectEligible {...handlers} {...props} />,
  );
  return handlers;
}

describe('BankConnectionStatusBadge', () => {
  it.each([
    [{ connected: true }, 'financeAccountsBankConnectionStatusConnected', 'success'],
    [{ deactivated: true }, 'financeAccountsBankConnectionStatusDeactivated', 'gray'],
    [{ hasBankLink: true }, 'financeAccountsBankConnectionStatusDisconnected', 'gray'],
    [{}, 'financeAccountsBankConnectionStatusDisconnected', 'peach'],
  ])('maps %j to its label and tone', (flags, label, toneToken) => {
    render(<BankConnectionStatusBadge ui={ui} connected={false} deactivated={false} hasBankLink={false} {...flags} />);
    const badge = screen.getByTestId('edit-account-connection-status-badge');
    expect(badge).toHaveTextContent(label);
    expect(badge.className).toContain(`--status-${toneToken}-bg`);
  });
});

describe('BankConnectionSection', () => {
  it('not connected: shows Connect, enabled when eligible', async () => {
    const user = userEvent.setup();
    const h = setup(baseConnection());
    const btn = screen.getByTestId('edit-account-connect-bank');
    expect(btn).toBeEnabled();
    expect(screen.queryByTestId('edit-account-connect-country-hint')).not.toBeInTheDocument();
    expect(screen.queryByTestId('bank-connection-panel')).not.toBeInTheDocument();
    await user.click(btn);
    expect(h.onConnect).toHaveBeenCalledTimes(1);
  });

  it('not connected and not eligible: disables Connect and shows the Spain-only hint', () => {
    setup(baseConnection(), { connectEligible: false });
    expect(screen.getByTestId('edit-account-connect-bank')).toBeDisabled();
    expect(screen.getByTestId('edit-account-connect-country-hint')).toHaveTextContent('financeAccountsBankConnectionSpainOnly');
  });

  it('connected: shows provider, last sync, badge, sync button and the settings panel', async () => {
    const user = userEvent.setup();
    const conn = baseConnection({
      connected: true, hasBankLink: true,
      status: { providerName: 'Santander', lastSyncDate: '2026-12-01T10:00:00Z' },
    });
    setup(conn);
    expect(screen.getByTestId('edit-account-connection-provider')).toHaveTextContent('Santander');
    expect(screen.getByTestId('bank-connection-last-sync')).toBeInTheDocument();
    expect(screen.getByTestId('edit-account-connection-status-badge')).toHaveTextContent('financeAccountsBankConnectionStatusConnected');
    expect(screen.getByTestId('bank-connection-panel')).toBeInTheDocument();
    expect(screen.getByTestId('import-settings')).toBeInTheDocument();
    expect(screen.queryByTestId('edit-account-connect-bank')).not.toBeInTheDocument();
    const sync = screen.getByTestId('bank-connection-edit-sync');
    expect(sync).toBeEnabled();
    expect(sync).toHaveTextContent('financeAccountsMenuSyncNow');
    await user.click(sync);
    expect(conn.handleSync).toHaveBeenCalledTimes(1);
  });

  it('connected and syncing: the sync button is disabled, busy and hides the last sync', () => {
    setup(baseConnection({ connected: true, hasBankLink: true, syncing: true, status: { providerName: 'B' } }));
    const sync = screen.getByTestId('bank-connection-edit-sync');
    expect(sync).toBeDisabled();
    expect(sync).toHaveAttribute('aria-busy', 'true');
    expect(sync).toHaveTextContent('financeAccountsBankSyncBadge');
    expect(screen.queryByTestId('bank-connection-last-sync')).not.toBeInTheDocument();
  });

  it('linked but not live: keeps the panel with the sync button disabled', () => {
    setup(baseConnection({ hasBankLink: true }));
    expect(screen.getByTestId('bank-connection-panel')).toBeInTheDocument();
    expect(screen.getByTestId('bank-connection-edit-sync')).toBeDisabled();
  });

  it('deactivated: shows Reconnect and the hint instead of the panel', async () => {
    const user = userEvent.setup();
    const h = setup(baseConnection({ hasBankLink: true, reconnectable: true }));
    expect(screen.getByTestId('edit-account-deactivated-hint')).toBeInTheDocument();
    expect(screen.queryByTestId('bank-connection-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('edit-account-connect-bank')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('edit-account-reconnect-bank'));
    expect(h.onReconnect).toHaveBeenCalledTimes(1);
  });

  it('uses the legacy settings when import settings are disabled', () => {
    setup(baseConnection({ connected: true, hasBankLink: true, importSettingsEnabled: false }));
    expect(screen.getByTestId('legacy-settings')).toBeInTheDocument();
  });

  it('renders the re-auth notice with its tone and wires the link', async () => {
    const user = userEvent.setup();
    const conn = baseConnection({ connected: true, hasBankLink: true });
    setup(conn, { reauthMessage: 'expires soon', reauthTone: 'warning' });
    const banner = screen.getByTestId('bank-connection-edit-reauth-banner');
    expect(banner).toHaveTextContent('expires soon');
    expect(banner).toHaveAttribute('data-tone', 'warning');
    await user.click(screen.getByTestId('bank-connection-edit-reauth-link'));
    expect(conn.handleReconnect).toHaveBeenCalledTimes(1);
  });

  it('omits the re-auth notice without a message', () => {
    setup(baseConnection({ connected: true, hasBankLink: true }));
    expect(screen.queryByTestId('bank-connection-edit-reauth-banner')).not.toBeInTheDocument();
  });
});
