// @covers artifacts/remittance/custom/RemittanceCollectDialog.jsx
// @covers artifacts/remittance/custom/remittanceFileApi.js
// @covers artifacts/remittance/custom/remittanceDirection.js
//
// ETP-6247 «Marcar como cobrada»: the dialog warns what it does, posts markCollected itself and
// refreshes. Real ActionChoiceModal, InfoBanner, remittanceFileApi, formatCurrency / dateOnly;
// only useApiFetch and the toasts are mocked.
const mockApiFetch = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => mockApiFetch }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/hooks/useCurrency', () => ({ useCurrency: () => 'EUR' }));
const mockDictionary = { 'backendError.remittanceMarkCollectedNotAllowed': 'T:notAllowed' };
const mockUi = (key, params) => mockDictionary[key] ?? (params ? `${key}:${JSON.stringify(params)}` : key);
vi.mock('@/i18n', () => ({ useUI: () => mockUi, useLocaleSwitch: () => ({ locale: 'es-ES' }) }));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { toast } from 'sonner';
import RemittanceCollectDialog from '@generated/remittance/custom/RemittanceCollectDialog.jsx';
import { markRemittanceCollected } from '@generated/remittance/custom/remittanceFileApi.js';
import {
  clearRemittanceDirectionCache, directionalKey, resolveRemittanceDirection, settledStatusFor,
} from '@generated/remittance/custom/remittanceDirection.js';
import { formatCalendarDate } from '@/lib/dateOnly.js';

const json = (body, { ok = true, status = 200 } = {}) => ({ ok, status, json: async () => body });
const data = (payload) => json({ response: { data: payload } });

function routes({ collect = data({ status: 'CT', settledOn: '2026-12-15' }), direction = null } = {}) {
  mockApiFetch.mockImplementation((url) => {
    if (url.endsWith('/action/markCollected')) return Promise.resolve(collect);
    if (url.includes('/selectors/remittanceType')) return Promise.resolve(json({ items: [{ id: 'type-1', direction }] }));
    if (url.startsWith('/lines?')) return Promise.resolve(data([{ amount: 1202.3, id: 4, isGridSummary: true }]));
    return Promise.reject(new Error(`unexpected ${url}`));
  });
}
const collectCalls = () => mockApiFetch.mock.calls.filter(([url]) => url.endsWith('/action/markCollected'));

async function renderDialog(record = {}) {
  const onRefresh = vi.fn();
  const onClose = vi.fn();
  render(<RemittanceCollectDialog record={{ id: 'rem-1', dueDate: '2026-12-15', ...record }} apiBaseUrl="/api" onRefresh={onRefresh} onClose={onClose} />);
  await act(async () => {});
  return { onRefresh, onClose };
}

beforeEach(() => { vi.clearAllMocks(); clearRemittanceDirectionCache(); mockApiFetch.mockReset(); });

describe('markRemittanceCollected', () => {
  it('posts an empty body and reads status and settledOn', async () => {
    routes();
    await expect(markRemittanceCollected(mockApiFetch, 'a b')).resolves.toEqual({ status: 'CT', settledOn: '2026-12-15' });
    expect(mockApiFetch).toHaveBeenCalledWith('/remittance/a%20b/action/markCollected', { method: 'POST', body: '{}' });
  });

  it('a null settledOn stays null; a refusal throws with its body', async () => {
    routes({ collect: data({ status: 'PT', settledOn: null }) });
    await expect(markRemittanceCollected(mockApiFetch, 'a')).resolves.toEqual({ status: 'PT', settledOn: null });
    routes({ collect: json({ error: { messageKeys: ['ETGO_RemittanceMarkCollectedNotAllowed'] } }, { ok: false, status: 422 }) });
    await expect(markRemittanceCollected(mockApiFetch, 'a')).rejects.toMatchObject({ status: 422 });
  });
});

describe('RemittanceCollectDialog', () => {
  it('shows the receipts, the total and the due date, and warns that the payments are settled', async () => {
    routes();
    await renderDialog();
    expect(screen.getByRole('dialog')).toHaveTextContent('remittanceCollectTitle');
    expect(screen.getByTestId('remittance-collect-count')).toHaveTextContent('4');
    // ETP-6516 — the lines carry no currency: the total uses the session currency (symbol present).
    expect(screen.getByTestId('remittance-collect-total').textContent).toContain('€');
    expect(screen.getByTestId('remittance-collect-date')).toHaveTextContent(formatCalendarDate('2026-12-15', 'es-ES'));
    expect(screen.getByTestId('remittance-collect-warning')).toHaveTextContent('remittanceCollectWarning');
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  it('shows the status change «Enviada al banco → Cobrada» as two chips and names the step on the primary', async () => {
    routes();
    await renderDialog();
    const change = screen.getByTestId('remittance-status-change');
    expect(change).toHaveAttribute('data-from', 'SB');
    expect(change).toHaveAttribute('data-to', 'CT');
    expect(change).toHaveTextContent('remittanceStatusSb');
    expect(change).toHaveTextContent('remittanceStatusCt');
    expect(screen.getByTestId('action-confirm-modal')).toHaveTextContent('remittanceCollectAction');
  });

  it('posts markCollected, toasts, refreshes and closes', async () => {
    routes();
    const { onRefresh, onClose } = await renderDialog();
    await act(async () => { fireEvent.click(screen.getByTestId('action-confirm-modal')); });
    expect(collectCalls()).toHaveLength(1);
    expect(toast.success).toHaveBeenCalledWith('remittanceCollectedSuccess');
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a refusal toasts its translated message and keeps the dialog open and usable', async () => {
    routes({ collect: json({ error: { message: 'raw', messageKeys: ['ETGO_RemittanceMarkCollectedNotAllowed'] } }, { ok: false, status: 422 }) });
    const { onRefresh, onClose } = await renderDialog();
    await act(async () => { fireEvent.click(screen.getByTestId('action-confirm-modal')); });
    expect(toast.error).toHaveBeenCalledWith('T:notAllowed');
    expect(onRefresh).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('action-confirm-modal')).toBeEnabled();
  });

  it('Cancelar closes without posting', async () => {
    routes();
    const { onClose } = await renderDialog();
    fireEvent.click(screen.getByText('cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(collectCalls()).toHaveLength(0);
  });
});

// ETP-6247 — the step also leaves from Pendiente de envío (PR -> Cobrada), so the «from» chip is the
// remittance's current status; and (CP-14) a payment remittance reads «Pagada» everywhere.
describe('RemittanceCollectDialog — from PR, and a payment remittance', () => {
  const PAYMENT = { remittanceStatus: 'SB', financialAccount: 'acc-1', remittanceType: 'type-1' };

  it('from a PR remittance the chips read «Pendiente de envío → Cobrada»', async () => {
    routes();
    await renderDialog({ remittanceStatus: 'PR' });
    const change = screen.getByTestId('remittance-status-change');
    expect(change).toHaveAttribute('data-from', 'PR');
    expect(change).toHaveAttribute('data-to', 'CT');
  });

  it('a payment remittance is worded as a payment and moves to «Pagada» (PT)', async () => {
    routes({ direction: 'payment', collect: data({ status: 'PT', settledOn: null }) });
    await renderDialog(PAYMENT);
    expect(await screen.findByText('remittanceCollectWarningPayment')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveTextContent('remittanceCollectTitlePayment');
    expect(screen.getByRole('dialog')).toHaveTextContent('remittanceConfirmDueDate');
    expect(screen.getByTestId('action-confirm-modal')).toHaveTextContent('remittanceCollectActionPayment');
    const change = screen.getByTestId('remittance-status-change');
    expect(change).toHaveAttribute('data-to', 'PT');
    expect(change).toHaveTextContent('remittanceStatusPt');
    await act(async () => { fireEvent.click(screen.getByTestId('action-confirm-modal')); });
    expect(toast.success).toHaveBeenCalledWith('remittanceCollectedSuccessPayment');
  });

  it('a collection remittance keeps the collection wording', async () => {
    routes({ direction: 'collection' });
    await renderDialog(PAYMENT);
    await act(async () => {});
    expect(screen.getByRole('dialog')).toHaveTextContent('remittanceCollectTitle');
    expect(screen.queryByText('remittanceCollectWarningPayment')).toBeNull();
    expect(screen.getByTestId('remittance-status-change')).toHaveAttribute('data-to', 'CT');
  });
});

describe('remittanceDirection — one place to read collection vs payment (CP-14)', () => {
  it('the settled status wins, then the type direction, then `collection`, then the scheme', () => {
    expect(resolveRemittanceDirection({ status: 'PT', typeDirection: 'collection' })).toBe('payment');
    expect(resolveRemittanceDirection({ status: 'CP' })).toBe('collection');
    expect(resolveRemittanceDirection({ status: 'SB', typeDirection: 'payment', collection: true })).toBe('payment');
    expect(resolveRemittanceDirection({ status: 'PR', collection: false, scheme: 'CORE' })).toBe('payment');
    expect(resolveRemittanceDirection({ scheme: 'SCT' })).toBe('payment');
    expect(resolveRemittanceDirection({ scheme: 'CORE' })).toBe('collection');
    expect(resolveRemittanceDirection({ status: 'PR', typeDirection: 'other' })).toBeNull();
    expect(resolveRemittanceDirection()).toBeNull();
  });

  it('words a key and picks the settled chip by direction; unknown stays the collection one', () => {
    expect(directionalKey('remittanceCollectTitle', 'payment')).toBe('remittanceCollectTitlePayment');
    expect(directionalKey('remittanceCollectTitle', 'collection')).toBe('remittanceCollectTitle');
    expect(directionalKey('remittanceCollectTitle', null)).toBe('remittanceCollectTitle');
    expect(settledStatusFor('payment')).toBe('PT');
    expect(settledStatusFor(null)).toBe('CT');
  });

  it('asks the type selector once per account and type, and not at all once settled', async () => {
    routes({ direction: 'payment' });
    await renderDialog({ remittanceStatus: 'SB', financialAccount: 'acc-9', remittanceType: 'type-1' });
    await renderDialog({ remittanceStatus: 'SB', financialAccount: 'acc-9', remittanceType: 'type-1' });
    await renderDialog({ remittanceStatus: 'PT', financialAccount: 'acc-8', remittanceType: 'type-1' });
    await act(async () => {});
    expect(mockApiFetch.mock.calls.filter(([url]) => url.includes('/selectors/remittanceType'))).toHaveLength(1);
  });
});
