// @covers artifacts/remittance/custom/RemittanceSentDialog.jsx
// @covers artifacts/remittance/custom/RemittanceStatusChange.jsx
// @covers artifacts/remittance/custom/remittanceFileApi.js
// @covers artifacts/remittance/custom/RemittancePendingSendDialog.jsx
//
// ETP-6247 «Pasar a Enviada al banco» (markSent): the status change as two chips plus the effect,
// posted by the dialog itself. Real ActionChoiceModal, StatusTag and remittanceFileApi; only
// useApiFetch and the toasts are mocked.
const mockApiFetch = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => mockApiFetch }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
const mockDictionary = {
  'backendError.remittanceMarkSentNotAllowed': 'T:notAllowed',
  'backendError.remittanceMarkPendingSendNotAllowed': 'T:backNotAllowed',
};
const mockUi = (key, params) => mockDictionary[key] ?? (params ? `${key}:${JSON.stringify(params)}` : key);
vi.mock('@/i18n', () => ({ useUI: () => mockUi, useLocale: () => ({}) }));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { toast } from 'sonner';
import RemittanceSentDialog from '@generated/remittance/custom/RemittanceSentDialog.jsx';
import RemittancePendingSendDialog from '@generated/remittance/custom/RemittancePendingSendDialog.jsx';
import { RemittanceStatusChip } from '@generated/remittance/custom/RemittanceStatusChange.jsx';
import { markRemittancePendingSend, markRemittanceSent } from '@generated/remittance/custom/remittanceFileApi.js';
import { clearRemittanceDirectionCache } from '@generated/remittance/custom/remittanceDirection.js';

const json = (body, { ok = true, status = 200 } = {}) => ({ ok, status, json: async () => body });
const sentCalls = () => mockApiFetch.mock.calls.filter(([url]) => url.endsWith('/action/markSent'));

async function renderDialog() {
  const onRefresh = vi.fn();
  const onClose = vi.fn();
  render(<RemittanceSentDialog record={{ id: 'rem-1' }} apiBaseUrl="/api" onRefresh={onRefresh} onClose={onClose} />);
  await act(async () => {});
  return { onRefresh, onClose };
}

beforeEach(() => { vi.clearAllMocks(); clearRemittanceDirectionCache(); mockApiFetch.mockReset(); mockApiFetch.mockResolvedValue(json({ response: { data: { status: 'SB' } } })); });

describe('markRemittanceSent', () => {
  it('posts an empty body and reads the status; a refusal throws with its body', async () => {
    await expect(markRemittanceSent(mockApiFetch, 'a b')).resolves.toEqual({ status: 'SB' });
    expect(mockApiFetch).toHaveBeenCalledWith('/remittance/a%20b/action/markSent', { method: 'POST', body: '{}' });
    mockApiFetch.mockResolvedValue(json({ error: { messageKeys: ['ETGO_RemittanceMarkSentNotAllowed'] } }, { ok: false, status: 422 }));
    await expect(markRemittanceSent(mockApiFetch, 'a')).rejects.toMatchObject({ status: 422 });
  });
});

describe('RemittanceSentDialog', () => {
  it('shows «Pendiente de envío → Enviada al banco», the effect, and names the step on the primary', async () => {
    await renderDialog();
    const change = screen.getByTestId('remittance-status-change');
    // ETP-6516: the two chips are larger than the shared StatusTag default (important size overrides).
    expect(change.querySelector('.\\!text-sm')).not.toBeNull();
    expect(change).toHaveAttribute('data-from', 'PR');
    expect(change).toHaveAttribute('data-to', 'SB');
    expect(change).toHaveTextContent('remittanceStatusPr');
    expect(change).toHaveTextContent('remittanceStatusSb');
    expect(screen.getByTestId('remittance-sent-effect')).toHaveTextContent('remittanceSentEffect');
    expect(screen.getByRole('dialog')).toHaveTextContent('remittanceSentTitle');
    expect(screen.getByTestId('action-confirm-modal')).toHaveTextContent('remittanceConfirmChange');
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  it('posts markSent, toasts, refreshes and closes', async () => {
    const { onRefresh, onClose } = await renderDialog();
    await act(async () => { fireEvent.click(screen.getByTestId('action-confirm-modal')); });
    expect(sentCalls()).toHaveLength(1);
    expect(toast.success).toHaveBeenCalledWith('remittanceSentSuccess');
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a refusal toasts the translated message and keeps the dialog open and usable', async () => {
    mockApiFetch.mockResolvedValue(json({ error: { message: 'raw', messageKeys: ['ETGO_RemittanceMarkSentNotAllowed'] } }, { ok: false, status: 422 }));
    const { onRefresh, onClose } = await renderDialog();
    await act(async () => { fireEvent.click(screen.getByTestId('action-confirm-modal')); });
    expect(toast.error).toHaveBeenCalledWith('T:notAllowed');
    expect(onRefresh).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('action-confirm-modal')).toBeEnabled();
  });

  it('Cancelar closes without posting', async () => {
    const { onClose } = await renderDialog();
    fireEvent.click(screen.getByText('cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(sentCalls()).toHaveLength(0);
  });
});

// ETP-6247 CP-14 — on a payment remittance the effect names «Pagada», read from the type's direction.
describe('RemittanceSentDialog — payment remittance', () => {
  it('words the effect for a payment (remittanceSentEffectPayment)', async () => {
    mockApiFetch.mockImplementation((url) => Promise.resolve(url.includes('/selectors/remittanceType')
      ? json({ items: [{ id: 'type-pay', direction: 'payment' }] })
      : json({ response: { data: { status: 'SB' } } })));
    render(<RemittanceSentDialog record={{ id: 'rem-1', remittanceStatus: 'PR', financialAccount: 'acc-1', remittanceType: 'type-pay' }} apiBaseUrl="/api" />);
    expect(await screen.findByText('remittanceSentEffectPayment')).toBeInTheDocument();
  });

  it('words the back-to-pending effect for a payment (remittancePendingSendEffectPayment)', async () => {
    mockApiFetch.mockImplementation((url) => Promise.resolve(url.includes('/selectors/remittanceType')
      ? json({ items: [{ id: 'type-pay', direction: 'payment' }] })
      : json({ response: { data: { status: 'PR' } } })));
    render(<RemittancePendingSendDialog record={{ id: 'rem-1', remittanceStatus: 'SB', financialAccount: 'acc-1', remittanceType: 'type-pay' }} apiBaseUrl="/api" />);
    expect(await screen.findByText('remittancePendingSendEffectPayment')).toBeInTheDocument();
  });
});

// ETP-6247 — «Volver a pendiente de envío» (markPendingSend, SB -> PR): same shape as the sent dialog.
describe('markRemittancePendingSend', () => {
  it('posts an empty body to markPendingSend and reads the status; a refusal throws with its body', async () => {
    mockApiFetch.mockResolvedValue(json({ response: { data: { status: 'PR' } } }));
    await expect(markRemittancePendingSend(mockApiFetch, 'a b')).resolves.toEqual({ status: 'PR' });
    expect(mockApiFetch).toHaveBeenCalledWith('/remittance/a%20b/action/markPendingSend', { method: 'POST', body: '{}' });
    mockApiFetch.mockResolvedValue(json({ error: { messageKeys: ['ETGO_RemittanceMarkPendingSendNotAllowed'] } }, { ok: false, status: 422 }));
    await expect(markRemittancePendingSend(mockApiFetch, 'a')).rejects.toMatchObject({ status: 422 });
  });
});

describe('RemittancePendingSendDialog', () => {
  const backCalls = () => mockApiFetch.mock.calls.filter(([url]) => url.endsWith('/action/markPendingSend'));
  async function renderBack() {
    const onRefresh = vi.fn();
    const onClose = vi.fn();
    render(<RemittancePendingSendDialog record={{ id: 'rem-1', remittanceStatus: 'SB' }} apiBaseUrl="/api" onRefresh={onRefresh} onClose={onClose} />);
    await act(async () => {});
    return { onRefresh, onClose };
  }

  it('shows «Enviada al banco → Pendiente de envío», the effect, and names the step on the primary', async () => {
    await renderBack();
    const change = screen.getByTestId('remittance-status-change');
    expect(change).toHaveAttribute('data-from', 'SB');
    expect(change).toHaveAttribute('data-to', 'PR');
    expect(screen.getByTestId('remittance-pending-send-effect')).toHaveTextContent('remittancePendingSendEffect');
    expect(screen.getByRole('dialog')).toHaveTextContent('remittancePendingSendTitle');
    expect(screen.getByTestId('action-confirm-modal')).toHaveTextContent('remittanceConfirmChange');
  });

  it('posts markPendingSend, toasts, refreshes and closes', async () => {
    mockApiFetch.mockResolvedValue(json({ response: { data: { status: 'PR' } } }));
    const { onRefresh, onClose } = await renderBack();
    await act(async () => { fireEvent.click(screen.getByTestId('action-confirm-modal')); });
    expect(backCalls()).toHaveLength(1);
    expect(toast.success).toHaveBeenCalledWith('remittancePendingSendSuccess');
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a refusal toasts the translated message and keeps the dialog open and usable', async () => {
    mockApiFetch.mockResolvedValue(json({ error: { message: 'raw', messageKeys: ['ETGO_RemittanceMarkPendingSendNotAllowed'] } }, { ok: false, status: 422 }));
    const { onRefresh, onClose } = await renderBack();
    await act(async () => { fireEvent.click(screen.getByTestId('action-confirm-modal')); });
    expect(toast.error).toHaveBeenCalledWith('T:backNotAllowed');
    expect(onRefresh).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('action-confirm-modal')).toBeEnabled();
  });

  it('Cancelar closes without posting', async () => {
    const { onClose } = await renderBack();
    fireEvent.click(screen.getByText('cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(backCalls()).toHaveLength(0);
  });
});

describe('RemittanceStatusChip', () => {
  it.each([['PR', 'remittanceStatusPr'], ['SB', 'remittanceStatusSb'], ['CT', 'remittanceStatusCt'], ['PT', 'remittanceStatusPt']])('%s reads as the header chip does', (status, key) => {
    const { unmount } = render(<RemittanceStatusChip status={status} />);
    expect(screen.getByText(key)).toBeInTheDocument();
    unmount();
  });

  // ETP-6516 (Figma): the chip is plain, without the tone icon.
  it('renders no tone icon', () => {
    render(<RemittanceStatusChip status="CT" />);
    expect(screen.getByTestId('remittance-status-chip-CT')).toHaveAttribute('data-show-icon', 'false');
    expect(screen.getByTestId('remittance-status-chip-CT').querySelector('svg')).toBeNull();
  });

  it('is the detail\'s standard status pill (same component as every window\'s header), toned by the status field\'s variants', () => {
    const { unmount } = render(<RemittanceStatusChip status="SB" />);
    const pill = screen.getByTestId('remittance-status-chip-SB');
    expect(pill).toHaveAttribute('data-tone', 'blue');
    expect(pill).toHaveStyle({ fontSize: '14px', borderRadius: '8px', padding: '4px 8px' });
    unmount();
    render(<RemittanceStatusChip status="CT" />);
    expect(screen.getByTestId('remittance-status-chip-CT')).toHaveAttribute('data-tone', 'success');
  });
});
