// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxEmailSettings.jsx
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import InvoiceInboxEmailSettings from '../InvoiceInboxEmailSettings.jsx';

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => apiFetch }));
vi.mock('@/i18n', () => ({ useUI: () => (key) => key }));

const settings = {
  orgId: 'org-1',
  address: 'invoices@example.org',
  enabled: true,
  deliveryReady: true,
  organizations: [{ id: 'org-1', name: 'North' }, { id: 'org-2', name: 'South' }],
  senders: [],
  history: [{
    id: 'mail-1', sender: 'supplier@example.org', receivedAt: '2026-12-10T12:00:00Z',
    state: 'REJECTED_INVOICE', reason: 'sender_not_allowed', attachments: [],
  }],
};

function result(body) {
  return { ok: true, json: async () => body };
}

afterEach(() => {
  cleanup();
  apiFetch.mockReset();
});

describe('organization email settings', () => {
  it('loads history and saves the allowlist for the explicitly selected organization', async () => {
    apiFetch.mockResolvedValueOnce(result(settings))
      .mockResolvedValueOnce(result({ ...settings, orgId: 'org-2', history: [] }))
      .mockResolvedValueOnce(result({ ...settings, orgId: 'org-2', enabled: false, history: [] }));
    render(<InvoiceInboxEmailSettings apiBaseUrl="/sws/neo/invoice-inbox" />);

    expect(await screen.findByText('invoices@example.org')).toBeInTheDocument();
    fireEvent.click(screen.getByText('invoiceMailHistory'));
    expect(screen.getByText(/invoiceMailSenderRejected/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'org-2' } });
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue('org-2'));
    expect(screen.queryByText('supplier@example.org')).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' sender@example.org\n' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/invoice-mail-settings?orgId=org-2',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ enabled: false, senders: ['sender@example.org'] }),
      })));
    expect(await screen.findByText('invoiceMailSaved')).toBeInTheDocument();
  });

  it('hides settings when the backend denies access', async () => {
    apiFetch.mockResolvedValue({ ok: false, status: 403 });
    render(<InvoiceInboxEmailSettings apiBaseUrl="/sws/neo/invoice-inbox" />);
    await waitFor(() => expect(screen.queryByTestId('invoice-inbox-email-card')).not.toBeInTheDocument());
  });
});
