// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxEmailSettings.jsx
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';
import InvoiceInboxEmailSettings, { InvoiceMailHistoryPage } from '../InvoiceInboxEmailSettings.jsx';

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => apiFetch }));
vi.mock('@/components/layout/PageMetaContext', () => ({ useSetPageMeta: vi.fn() }));
vi.mock('@/i18n', () => ({ useLocaleSwitch: () => ({ locale: 'es_ES' }), useMenuLabel: () => (key) => key, useUI: () => (key) => key }));

const settings = {
  orgId: 'org-1',
  domain: 'example.org', suggestedLocalPart: 'north',
  address: 'invoices@example.org',
  enabled: true,
  deliveryReady: true,
  orgName: 'North',
  senders: [],
  history: [{
    id: 'mail-1', sender: 'supplier@example.org', receivedAt: '2026-12-10T12:00:00Z',
    state: 'REJECTED_INVOICE', reason: 'sender_not_allowed', attachments: [],
  }],
};

function result(body) {
  return { ok: true, json: async () => body };
}

async function finishWrite(pending, outcome) {
  await act(async () => {
    if (outcome === 'success') pending.resolve();
    else pending.reject(new Error('denied'));
  });
}

afterEach(() => {
  cleanup();
  apiFetch.mockReset();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('organization email settings', () => {
  it('copies only the saved address and keeps the organization name in the dialog', async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers();
    const writeText = navigator.clipboard.writeText.bind(navigator.clipboard);
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementationOnce(async (value) => {
      await pending.promise;
      return writeText(value);
    });
    apiFetch.mockResolvedValueOnce(result(settings));
    render(<InvoiceInboxEmailSettings />);

    const card = within(screen.getByTestId('invoice-inbox-email-card'));
    expect(await card.findByText(settings.address)).toBeVisible();
    expect(card.queryByText(settings.orgName)).toBeNull();
    expect(card.queryByRole('alert')).toBeNull();
    await user.click(card.getByRole('button', { name: 'copy' }));
    expect(toast.success).not.toHaveBeenCalled();
    pending.resolve();
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(await navigator.clipboard.readText()).toBe(settings.address);
    expect(toast.success).toHaveBeenCalledWith('invoiceMailCopied',
      expect.objectContaining({ duration: 6000, closeButton: true }));
    expect(toast.error).not.toHaveBeenCalled();
    expect(card.queryByText('invoiceMailCopied')).toBeNull();

    await user.click(card.getByRole('button', { name: 'invoiceMailConfigure' }));
    expect(within(screen.getByRole('dialog')).getByText(settings.orgName)).toBeVisible();
  });

  it('shows only an error toast when the clipboard rejects the write', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
    apiFetch.mockResolvedValueOnce(result(settings));
    render(<InvoiceInboxEmailSettings />);
    const card = within(screen.getByTestId('invoice-inbox-email-card'));
    await user.click(await card.findByRole('button', { name: 'copy' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.error).toHaveBeenCalledWith('invoiceMailCopyError',
      expect.objectContaining({ duration: 10000, closeButton: true }));
    expect(toast.success).not.toHaveBeenCalled();
    expect(card.queryByText('invoiceMailCopied')).toBeNull();
    expect(card.queryByText('invoiceMailCopyError')).toBeNull();
  });

  it.each([
    ['success', 'error'],
    ['error', 'success'],
  ])('keeps the latest copy %s when an earlier write finishes with %s', async (latest, stale) => {
    const user = userEvent.setup();
    const first = Promise.withResolvers();
    const second = Promise.withResolvers();
    const write = vi.spyOn(navigator.clipboard, 'writeText')
      .mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    apiFetch.mockResolvedValueOnce(result(settings));
    render(<InvoiceInboxEmailSettings />);
    const copy = await screen.findByRole('button', { name: 'copy' });
    await user.click(copy);
    await user.click(copy);
    expect(write).toHaveBeenCalledTimes(2);

    await finishWrite(second, latest);
    expect(toast[latest]).toHaveBeenCalledTimes(1);
    await finishWrite(first, stale);
    expect(toast[stale]).not.toHaveBeenCalled();
    expect(toast[latest]).toHaveBeenCalledTimes(1);
  });

  it.each(['success', 'error'])('skips copy feedback after unmount on a late %s', async (outcome) => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers();
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockReturnValueOnce(pending.promise);
    apiFetch.mockResolvedValueOnce(result(settings));
    const view = render(<InvoiceInboxEmailSettings />);
    await user.click(await screen.findByRole('button', { name: 'copy' }));
    expect(write).toHaveBeenCalledWith(settings.address);
    view.unmount();
    await finishWrite(pending, outcome);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('lets an enabled organization recheck a missing delivery identity without changing the alias', async () => {
    apiFetch.mockResolvedValueOnce(result({ ...settings, deliveryReady: false }))
      .mockResolvedValueOnce(result(settings));
    render(<InvoiceInboxEmailSettings />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('invoiceMailPendingIdentity');
    fireEvent.click(within(alert).getByRole('button', { name: 'invoiceMailCheckDelivery' }));
    expect(await screen.findByText(settings.address)).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(apiFetch).toHaveBeenLastCalledWith('/invoice-mail-settings', { signal: expect.anything() });
  });

  it.each([
    { enabled: true, deliveryReady: undefined, label: settings.address },
    { enabled: false, deliveryReady: false, label: 'invoiceMailDisabled' },
  ])('does not report a delivery fault for enabled=$enabled and deliveryReady=$deliveryReady',
    async ({ enabled, deliveryReady, label }) => {
      apiFetch.mockResolvedValueOnce(result({ ...settings, enabled, deliveryReady }));
      render(<InvoiceInboxEmailSettings />);
      expect(await screen.findByText(label)).toBeVisible();
      expect(screen.queryByText('invoiceMailPendingIdentity')).toBeNull();
      expect(screen.queryByRole('button', { name: 'invoiceMailCheckDelivery' })).toBeNull();
    });

  it('edits the alias and saves the allowlist for the active organization', async () => {
    apiFetch.mockResolvedValueOnce(result(settings))
      .mockResolvedValueOnce(result({ ...settings, enabled: false, history: [] }));
    render(<InvoiceInboxEmailSettings apiBaseUrl="/sws/neo/invoice-inbox" />);

    expect(await screen.findByText('invoices@example.org')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByText('invoiceMailConfigure'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('@example.org')).toBeVisible();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(apiFetch).toHaveBeenCalledWith('/invoice-mail-settings', expect.anything());
    expect(screen.queryByText('supplier@example.org')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('invoiceMailAlias'), { target: { value: 'South.Co' } });
    fireEvent.change(screen.getByRole('textbox', { name: /invoiceMailSenders/ }), { target: { value: ' sender@example.org\n' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/invoice-mail-settings?orgId=org-1',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ enabled: false, localPart: 'south.co', senders: ['sender@example.org'] }),
      })));
    expect(await screen.findByText('invoiceMailSaved')).toBeInTheDocument();
  });

  it('hides settings when the backend denies access', async () => {
    apiFetch.mockResolvedValue({ ok: false, status: 403 });
    render(<InvoiceInboxEmailSettings apiBaseUrl="/sws/neo/invoice-inbox" />);
    await waitFor(() => expect(screen.queryByTestId('invoice-inbox-email-card')).not.toBeInTheDocument());
  });
});

it('prefills a new alias and keeps the dialog open for invalid and taken aliases', async () => {
  apiFetch.mockResolvedValueOnce(result({ ...settings, address: null }))
    .mockResolvedValueOnce({ status: 409, json: async () => ({ code: 'alias_taken' }) });
  render(<InvoiceInboxEmailSettings />);
  fireEvent.click(await screen.findByText('invoiceMailConfigure'));
  const input = screen.getByLabelText('invoiceMailAlias');
  expect(input).toHaveValue('north');
  fireEvent.change(input, { target: { value: 'x..y' } });
  fireEvent.click(screen.getByText('save'));
  expect(screen.getByRole('alert')).toHaveTextContent('invoiceMailInvalid');
  expect(apiFetch).toHaveBeenCalledTimes(1);
  fireEvent.change(input, { target: { value: 'north' } });
  fireEvent.click(screen.getByText('save'));
  expect(await screen.findByText('invoiceMailTaken')).toBeVisible();
  expect(input).toHaveValue('north');
});

it('opens history for the active organization', async () => {
  const onHistory = vi.fn();
  apiFetch.mockResolvedValue(result(settings));
  render(<InvoiceInboxEmailSettings onHistory={onHistory} />);
  fireEvent.click(await screen.findByText('invoiceMailHistory'));
  expect(onHistory).toHaveBeenCalledWith();
});

it('pages through deliveries and rejection reasons in the standalone settings table', async () => {
  apiFetch.mockResolvedValueOnce(result({ ...settings, hasMore: true }))
    .mockResolvedValueOnce(result({ ...settings, history: [{ ...settings.history[0],
      state: 'DELIVERED', reason: null, attachments: [{ part: '1', fileName: 'bill.pdf', documentId: 'd' }] }] }));
  render(<InvoiceMailHistoryPage />);
  expect(await screen.findByText('supplier@example.org')).toBeInTheDocument();
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.getByText('10/12/2026')).toBeVisible();
  expect(screen.getByText('North')).toBeInTheDocument();
  expect(apiFetch).toHaveBeenCalledWith('/invoice-mail-settings?historyOffset=0', expect.anything());
  expect(screen.getByText('invoiceMailSenderRejected')).toBeInTheDocument();
  fireEvent.click(screen.getByText('invoiceMailNext'));
  expect(await screen.findByText(/bill.pdf/)).toBeInTheDocument();
  expect(apiFetch).toHaveBeenLastCalledWith('/invoice-mail-settings?historyOffset=50', expect.anything());
  expect(screen.getByText('invoiceMailNext')).toBeDisabled();
  expect(screen.getByRole('table')).toBeVisible();
  expect(screen.getAllByRole('columnheader')).toHaveLength(5);
  expect(screen.queryByRole('heading')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});

it('retains the saved address and discards manual edits on cancel', async () => {
  apiFetch.mockResolvedValue(result(settings));
  render(<InvoiceInboxEmailSettings />);
  fireEvent.click(await screen.findByText('invoiceMailConfigure'));
  expect(screen.getByLabelText('invoiceMailAlias')).toHaveValue('invoices');
  expect(screen.queryByRole('button', { name: /north/i })).toBeNull();
  fireEvent.change(screen.getByLabelText('invoiceMailAlias'), { target: { value: 'north' } });
  expect(screen.getByLabelText('invoiceMailAlias')).toHaveValue('north');
  expect(screen.getByText('invoiceMailRename')).toBeVisible();
  fireEvent.click(screen.getByText('cancel'));
  expect(screen.getByText('invoices@example.org')).toBeVisible();
  expect(apiFetch).toHaveBeenCalledTimes(1);
});

it('opens the same alias configuration from the history page', async () => {
  apiFetch.mockResolvedValue(result(settings));
  render(<InvoiceMailHistoryPage apiBaseUrl="/sws/neo/invoice-mail-history" />);
  fireEvent.click(await screen.findByText('invoiceMailConfigure'));
  expect(screen.getByRole('dialog')).toBeVisible();
  expect(screen.getByLabelText('invoiceMailAlias')).toHaveValue('invoices');
  expect(screen.queryByRole('combobox')).toBeNull();
});
