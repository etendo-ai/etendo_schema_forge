// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxSelectionBar.jsx
// New file justification: the Page suite mounts the bar through a stubbed table where rows that cannot be
// reprocessed cannot be checked, so the disabled states (nothing reprocessable, over the limit) need the bar alone.
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/i18n', () => ({ useUI: () => (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key) }));
vi.mock('@/components/contract-ui/SelectionToolbar.jsx', () => ({
  default: ({ visible, children, 'data-testid': id }) => (visible ? <div data-testid={id}>{children}</div> : null),
}));

import InvoiceInboxSelectionBar from '../InvoiceInboxSelectionBar.jsx';

const base = { count: 2, onClear: vi.fn(), onDiscard: vi.fn(), onConfirm: vi.fn(), canConfirm: true };
const bar = (over = {}) => render(<InvoiceInboxSelectionBar {...base} {...over} />);
const reprocess = () => screen.getByTestId('invoice-inbox-bulk-reprocess');

describe('InvoiceInboxSelectionBar — Reprocesar (ETP-6361)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('has no reprocess button when the page gives no handler', () => {
    bar();
    expect(screen.queryByTestId('invoice-inbox-bulk-reprocess')).toBeNull();
  });

  it('is enabled with 1 to 20 reprocessable documents and calls onReprocess', () => {
    for (const reprocessCount of [1, 20]) {
      const onReprocess = vi.fn();
      const { unmount } = bar({ onReprocess, reprocessCount });
      expect(reprocess()).not.toBeDisabled();
      fireEvent.click(reprocess());
      expect(onReprocess).toHaveBeenCalledTimes(1);
      unmount();
    }
  });

  it('is disabled with no reprocessable document, explaining why in its title', () => {
    const onReprocess = vi.fn();
    bar({ onReprocess, reprocessCount: 0 });
    expect(reprocess()).toBeDisabled();
    expect(reprocess().closest('span')).toHaveAttribute('title', 'invoiceInboxReprocessNoneReprocessable');
    fireEvent.click(reprocess());
    expect(onReprocess).not.toHaveBeenCalled();
  });

  it('is disabled over the request limit (21), with the limit in its title', () => {
    bar({ onReprocess: vi.fn(), reprocessCount: 21, reprocessMax: 20 });
    expect(reprocess()).toBeDisabled();
    expect(reprocess().closest('span')).toHaveAttribute('title', 'invoiceInboxReprocessLimit:{"max":20}');
  });

  it('a custom limit moves the threshold', () => {
    bar({ onReprocess: vi.fn(), reprocessCount: 6, reprocessMax: 5 });
    expect(reprocess()).toBeDisabled();
  });

  it.each([['discarding', { discarding: true }], ['confirming', { confirming: true }], ['reprocessing', { reprocessing: true }]])(
    'is disabled while another run is in flight (%s)', (_name, over) => {
      bar({ onReprocess: vi.fn(), reprocessCount: 2, ...over });
      expect(reprocess()).toBeDisabled();
    },
  );

  it('a reprocess in flight also locks Discard and Confirm', () => {
    bar({ onReprocess: vi.fn(), reprocessCount: 2, reprocessing: true });
    expect(screen.getByTestId('invoice-inbox-bulk-discard')).toBeDisabled();
    expect(screen.getByTestId('invoice-inbox-bulk-confirm')).toBeDisabled();
  });

  it('sits between "Mark for review" and Discard, as in the design', () => {
    bar({ onReprocess: vi.fn(), reprocessCount: 2 });
    const order = ['invoice-inbox-bulk-mark-review', 'invoice-inbox-bulk-reprocess', 'invoice-inbox-bulk-discard', 'invoice-inbox-bulk-confirm']
      .map((id) => screen.getByTestId(id));
    for (let i = 1; i < order.length; i += 1) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
});
