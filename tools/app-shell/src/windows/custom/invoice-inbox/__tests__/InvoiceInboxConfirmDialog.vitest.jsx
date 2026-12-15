// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxConfirmDialog.jsx
// New file justification: InvoiceInboxConfirmDialog.jsx is a new component with no test; the sibling
// InvoiceInboxDiscardDialog.vitest.jsx is about the discard dialog (different copy and behavior).
import { render, screen, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const labels = JSON.parse(readFileSync(join(process.cwd(), 'src', 'locales', 'es_ES.json'), 'utf8')).genericLabels;
vi.mock('@/i18n', () => ({ useUI: () => (key, p) => String(globalThis.__labels[key] ?? key).replace(/\{\{?\s*(\w+)\s*\}?\}/g, (_, k) => p?.[k] ?? '') }));
vi.mock('@/hooks/useCurrency', () => ({ useCurrency: () => 'EUR' }));
globalThis.__labels = labels;

import InvoiceInboxConfirmDialog from '../InvoiceInboxConfirmDialog.jsx';

const ready = (id, extra = {}) => ({ id, status: 'READY', grandTotalAmount: 100, currency: 'EUR', ...extra });

const setup = (props = {}) => {
  const onConfirm = vi.fn(); const onClose = vi.fn();
  const utils = render(<InvoiceInboxConfirmDialog open rows={[ready('a')]} onConfirm={onConfirm} onClose={onClose} {...props} />);
  return { onConfirm, onClose, ...utils };
};
const tid = (id) => screen.getByTestId(id);
const maybe = (id) => screen.queryByTestId(id);

describe('InvoiceInboxConfirmDialog', () => {
  it('one confirmable row: singular title and body, no amounts or summary', () => {
    setup({ rows: [ready('a', { grandTotalAmount: 1234.5 })] });
    expect(tid('invoice-inbox-confirm-dialog-title')).toHaveTextContent('¿Confirmar factura?');
    expect(tid('invoice-inbox-confirm-dialog-body')).toHaveTextContent(labels.invoiceInboxConfirmSingleBody);
    expect(maybe('invoice-inbox-confirm-totals')).toBeNull();
    expect(maybe('invoice-inbox-confirm-single-summary')).toBeNull();
    expect(screen.queryByText(/1\.234/)).toBeNull();
  });

  it('several rows: plural title with the count and the plural body', () => {
    setup({ rows: [ready('a'), ready('b'), ready('c'), ready('d', { status: 'PENDING_REVIEW' })] });
    expect(tid('invoice-inbox-confirm-dialog-title')).toHaveTextContent('¿Confirmar 4 facturas?');
    expect(tid('invoice-inbox-confirm-dialog-body')).toHaveTextContent(labels.invoiceInboxConfirmBatchBodyMany);
  });

  it('the batch buttons read Cancelar and Confirmar, without an icon', () => {
    setup();
    expect(tid('invoice-inbox-confirm-cancel')).toHaveTextContent('Cancelar');
    expect(tid('invoice-inbox-confirm-confirm')).toHaveTextContent(/^Confirmar$/);
    expect(maybe('invoice-inbox-confirm-spinner')).toBeNull();
    expect(tid('invoice-inbox-confirm-confirm').querySelector('svg')).toBeNull();
  });

  it('never shows notes about new products, payment terms or total mismatches', () => {
    setup({ rows: [ready('a', { newProducts: 2, totalMismatch: 'Y', newPaymentTerm: 30 }), ready('b', { newProducts: 1 })] });
    expect(maybe('invoice-inbox-confirm-new-products')).toBeNull();
    expect(maybe('invoice-inbox-confirm-mismatch')).toBeNull();
    expect(maybe('invoice-inbox-confirm-payment-terms')).toBeNull();
  });

  it('skipped note: the shared warning banner between body and buttons, singular and plural, absent at zero', () => {
    const { rerender, onConfirm, onClose } = setup({ rows: [ready('a'), { id: 'x', status: 'CONFIRMED' }] });
    const banner = tid('invoice-inbox-confirm-skipped');
    expect(banner).toHaveTextContent(labels.invoiceInboxConfirmSkippedOne);
    expect(banner).toHaveAttribute('role', 'status');
    expect(banner.querySelector('button')).toBeNull();
    const body = tid('invoice-inbox-confirm-dialog-body');
    const footer = tid('DialogFooter__invoice-inbox-confirm');
    expect(body.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(banner.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    rerender(<InvoiceInboxConfirmDialog open rows={[ready('a'), { id: 'x', status: 'CONFIRMED' }, { id: 'y', status: 'PROCESSING' }]} onConfirm={onConfirm} onClose={onClose} />);
    expect(tid('invoice-inbox-confirm-skipped')).toHaveTextContent('2');
    rerender(<InvoiceInboxConfirmDialog open rows={[ready('a')]} onConfirm={onConfirm} onClose={onClose} />);
    expect(maybe('invoice-inbox-confirm-skipped')).toBeNull();
  });

  it('skipped note is hidden while the preview loads or has failed', () => {
    const rows = [ready('a'), { id: 'x', status: 'CONFIRMED' }];
    const { rerender, onConfirm, onClose } = setup({ rows, preview: 'loading' });
    expect(maybe('invoice-inbox-confirm-skipped')).toBeNull();
    rerender(<InvoiceInboxConfirmDialog open rows={rows} preview="failed" onConfirm={onConfirm} onClose={onClose} />);
    expect(maybe('invoice-inbox-confirm-skipped')).toBeNull();
  });

  it('nothing confirmable but some skipped: "Ninguna factura se puede confirmar", no body, banner shown, Confirmar disabled', () => {
    const { onClose } = setup({ rows: [{ id: 'x', status: 'CONFIRMED' }, { id: 'y', status: 'PROCESSING' }] });
    expect(tid('invoice-inbox-confirm-dialog-title')).toHaveTextContent('Ninguna factura se puede confirmar');
    expect(maybe('invoice-inbox-confirm-dialog-body')).toBeNull();
    expect(tid('invoice-inbox-confirm-skipped')).toHaveTextContent('2');
    expect(tid('invoice-inbox-confirm-confirm')).toBeDisabled();
    expect(tid('invoice-inbox-confirm-cancel')).toBeEnabled();
    fireEvent.click(tid('invoice-inbox-confirm-cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('preview loading: preview title and body, Confirmar disabled; failed: retry text and Reintentar', () => {
    const { rerender, onConfirm, onClose } = setup({ preview: 'loading' });
    expect(tid('invoice-inbox-confirm-dialog-title')).toHaveTextContent(labels.invoiceInboxConfirmPreviewTitle);
    expect(tid('invoice-inbox-confirm-dialog-body')).toHaveTextContent(labels.invoiceInboxConfirmPreviewLoading);
    expect(tid('invoice-inbox-confirm-confirm')).toBeDisabled();
    const onRetryPreview = vi.fn();
    rerender(<InvoiceInboxConfirmDialog open rows={[ready('a')]} preview="failed" onRetryPreview={onRetryPreview} onConfirm={onConfirm} onClose={onClose} />);
    expect(tid('invoice-inbox-confirm-dialog-body')).toHaveTextContent(labels.invoiceInboxConfirmPreviewFailed);
    fireEvent.click(tid('invoice-inbox-confirm-confirm'));
    expect(onRetryPreview).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('count 0 with nothing skipped (empty selection): Confirmar is disabled, no summary', () => {
    setup({ rows: [] });
    expect(tid('invoice-inbox-confirm-confirm')).toBeDisabled();
    expect(maybe('invoice-inbox-confirm-skipped')).toBeNull();
  });

  describe('variant single', () => {
    it('shows the summary block with vendor and total, and the Confirmar factura button', () => {
      setup({ variant: 'single', vendorName: 'Acme SL', rows: [ready('a', { grandTotalAmount: 1234.5 })] });
      expect(tid('invoice-inbox-confirm-dialog-title')).toHaveTextContent('¿Confirmar factura?');
      expect(tid('invoice-inbox-confirm-dialog-body')).toHaveTextContent('La factura se registrará en Etendo con los datos y las asociaciones que has revisado.');
      expect(tid('invoice-inbox-confirm-single-summary-title')).toHaveTextContent('Resumen de la factura');
      expect(tid('invoice-inbox-confirm-single-vendor')).toHaveTextContent('Proveedor');
      expect(tid('invoice-inbox-confirm-single-vendor-value')).toHaveTextContent('Acme SL');
      expect(tid('invoice-inbox-confirm-single-total')).toHaveTextContent('Total');
      expect(tid('invoice-inbox-confirm-single-total-value')).toHaveTextContent('1.234,50');
      expect(tid('invoice-inbox-confirm-cancel')).toHaveTextContent('Cancelar');
      expect(tid('invoice-inbox-confirm-confirm')).toHaveTextContent('Confirmar factura');
    });

    it('is 660px wide and has no notes about new products, payment terms or a total mismatch', () => {
      setup({ variant: 'single', vendorName: 'Acme', rows: [ready('a', { newProducts: 2, totalMismatch: 'Y' })] });
      expect(tid('invoice-inbox-confirm-dialog').className).toContain('max-w-[660px]');
      expect(maybe('invoice-inbox-confirm-new-products')).toBeNull();
      expect(maybe('invoice-inbox-confirm-mismatch')).toBeNull();
      expect(maybe('invoice-inbox-confirm-skipped')).toBeNull();
    });

    it('falls back to a dash without vendor or total', () => {
      setup({ variant: 'single', rows: [{ id: 'a', status: 'READY' }] });
      expect(tid('invoice-inbox-confirm-single-vendor-value')).toHaveTextContent('—');
    });
  });

  it('opens with the focus on Cancel', async () => {
    setup();
    await vi.waitFor(() => expect(document.activeElement).toBe(tid('invoice-inbox-confirm-cancel')));
  });

  it('Cancel calls onClose and Confirmar calls onConfirm', () => {
    const { onConfirm, onClose } = setup();
    fireEvent.click(tid('invoice-inbox-confirm-cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(tid('invoice-inbox-confirm-confirm'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('Escape closes it when idle', () => {
    const { onClose } = setup();
    fireEvent.keyDown(tid('invoice-inbox-confirm-dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  describe('while running', () => {
    const running = { running: true, progress: { done: 3, total: 10 } };

    it('shows the progress, a spinner and aria-busy, and locks both buttons', () => {
      setup(running);
      expect(tid('invoice-inbox-confirm-dialog-body')).toHaveTextContent('Confirmando 3 de 10');
      expect(tid('invoice-inbox-confirm-dialog')).toHaveAttribute('aria-busy', 'true');
      expect(tid('invoice-inbox-confirm-spinner')).toBeInTheDocument();
      expect(tid('invoice-inbox-confirm-confirm')).toBeDisabled();
      expect(tid('invoice-inbox-confirm-confirm')).toHaveTextContent(labels.invoiceInboxConfirming);
      expect(tid('invoice-inbox-confirm-cancel')).toBeDisabled();
    });

    it('Escape does not close it', () => {
      const { onClose } = setup(running);
      fireEvent.keyDown(tid('invoice-inbox-confirm-dialog'), { key: 'Escape' });
      expect(onClose).not.toHaveBeenCalled();
      expect(tid('invoice-inbox-confirm-dialog')).toBeInTheDocument();
    });

    it('a click outside does not close it', () => {
      const { onClose } = setup(running);
      const overlay = document.querySelector('[data-state="open"][class*="fixed"]:not([role="dialog"])');
      if (overlay) fireEvent.pointerDown(overlay);
      fireEvent.pointerDown(document.body);
      expect(onClose).not.toHaveBeenCalled();
    });

    it('without progress yet it keeps the plain body', () => {
      setup({ running: true, progress: null });
      expect(tid('invoice-inbox-confirm-dialog-body')).toHaveTextContent(labels.invoiceInboxConfirmSingleBody);
    });
  });

  it('idle: no aria-busy and the confirm label', () => {
    setup();
    expect(tid('invoice-inbox-confirm-dialog')).not.toHaveAttribute('aria-busy');
    expect(tid('invoice-inbox-confirm-confirm')).toHaveTextContent(labels.invoiceInboxBulkConfirm);
  });

  it('closed: renders nothing', () => {
    setup({ open: false });
    expect(maybe('invoice-inbox-confirm-dialog')).toBeNull();
  });
});

describe('InvoiceInboxConfirmDialog onActivity (ETP-6615)', () => {
  it('reports a pointer, key, wheel and scroll event inside the dialog', () => {
    const onActivity = vi.fn();
    setup({ onActivity });
    const dialog = tid('invoice-inbox-confirm-dialog');
    fireEvent.pointerDown(dialog);
    fireEvent.keyDown(dialog, { key: 'a' });
    fireEvent.wheel(dialog);
    fireEvent.scroll(dialog);
    expect(onActivity).toHaveBeenCalledTimes(4);
  });

  it('works without onActivity', () => {
    setup();
    fireEvent.pointerDown(tid('invoice-inbox-confirm-dialog'));
    expect(tid('invoice-inbox-confirm-dialog')).toBeInTheDocument();
  });
});
