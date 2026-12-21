// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxMatchingResultDialog.jsx
// New file justification: InvoiceInboxMatchingResultDialog.jsx is a new component with no test; the
// sibling InvoiceInboxConfirmDialog.vitest.jsx is about the pre-confirm dialog (different copy and behavior).
import { render, screen, fireEvent, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const labelsOf = (locale) => JSON.parse(readFileSync(join(process.cwd(), 'src', 'locales', `${locale}.json`), 'utf8')).genericLabels;
const labels = labelsOf('es_ES');
vi.mock('@/i18n', () => ({ useUI: () => (key, p) => String(globalThis.__labels[key] ?? key).replace(/\{\{?\s*(\w+)\s*\}?\}/g, (_, k) => p?.[k] ?? '') }));
globalThis.__labels = labels;

import InvoiceInboxMatchingResultDialog from '../InvoiceInboxMatchingResultDialog.jsx';
import { normalizeMatching } from '../invoiceInboxConfirmModel.js';

const raw = (lineNo, links, unlinkedQty, extra = {}) => ({
  lineNo, product: { id: `p${lineNo}`, name: `Product ${lineNo}` }, invoicedQty: 10, links, unlinkedQty, ...extra,
});
const rcpt = (documentNo, lineNo, qty, documentId) => ({ kind: 'receipt', documentNo, lineNo, qty, ...(documentId ? { documentId } : {}) });
const ord = (documentNo, lineNo, qty, documentId) => ({ kind: 'order', documentNo, lineNo, qty, ...(documentId ? { documentId } : {}) });

const setup = (matching, props = {}) => {
  const onClose = vi.fn();
  const utils = render(<InvoiceInboxMatchingResultDialog open documentNo="FC1" matching={normalizeMatching(matching)} onClose={onClose} {...props} />);
  return { onClose, ...utils };
};
const tid = (id) => screen.getByTestId(id);
const maybe = (id) => screen.queryByTestId(id);

describe('InvoiceInboxMatchingResultDialog', () => {
  it('renders nothing without lines (older backend)', () => {
    setup([]);
    expect(maybe('invoice-inbox-matching-dialog')).toBeNull();
  });

  it('title carries the invoice number; without it falls back to the plain title', () => {
    const { unmount } = setup([raw(10, [rcpt('R1', 20, 10)], 0)]);
    expect(tid('invoice-inbox-matching-title')).toHaveTextContent('Resultado del emparejamiento de la factura FC1');
    unmount();
    setup([raw(10, [rcpt('R1', 20, 10)], 0)], { documentNo: null });
    expect(tid('invoice-inbox-matching-title')).toHaveTextContent(labels.invoiceInboxMatchTitle);
    expect(tid('invoice-inbox-matching-title')).not.toHaveTextContent('FC1');
  });

  it('marks each line linked / partial / unlinked and summarizes the counts', () => {
    setup([raw(10, [rcpt('R1', 20, 10)], 0), raw(20, [ord('O1', 30, 6)], 4), raw(30, [], 10)]);
    expect(tid('invoice-inbox-match-line-10')).toHaveAttribute('data-state', 'linked');
    expect(tid('invoice-inbox-match-line-20')).toHaveAttribute('data-state', 'partial');
    expect(tid('invoice-inbox-match-line-30')).toHaveAttribute('data-state', 'unlinked');
    expect(tid('invoice-inbox-matching-summary')).toHaveTextContent('2 líneas vinculadas a albaranes/pedidos · 2 líneas con unidades sin vincular');
    expect(tid('invoice-inbox-matching-lines').children).toHaveLength(3);
  });

  it('shows the product and the linked receipt/order rows as native related-document pills, with no invoiced quantity', () => {
    setup([raw(10, [rcpt('R1', 20, 4), ord('O1', 30, 6)], 0)]);
    expect(tid('invoice-inbox-match-product-10')).toHaveTextContent('Product 10');
    expect(maybe('invoice-inbox-match-invoiced-10')).toBeNull();
    expect(tid('invoice-inbox-match-line-10')).not.toHaveTextContent('Facturado');
    // Receipt + order on one line: two rows, "<Type> #<number>" + a completed badge, no line, no quantity.
    for (const [id, text] of [['invoice-inbox-match-link-10-0', 'Recibo #R1'], ['invoice-inbox-match-link-10-1', 'Pedido #O1']]) {
      const row = tid(id);
      expect(row.textContent).toBe(`${text}${labels.statusCompleted}`);
      expect(row.textContent).not.toMatch(/línea|·/);
      expect(within(row).getByText(labels.statusCompleted)).toBeInTheDocument();
    }
    expect(maybe('invoice-inbox-match-unlinked-10')).toBeNull();
    expect(maybe('invoice-inbox-match-none-10')).toBeNull();
  });

  it('a partial line highlights the unlinked quantity; an unlinked line shows the neutral not-linked text', () => {
    setup([raw(10, [rcpt('R1', 20, 6)], 4), raw(20, [], 10)]);
    expect(tid('invoice-inbox-match-unlinked-10')).toHaveTextContent('Sin vincular: 4');
    expect(maybe('invoice-inbox-match-none-10')).toBeNull();
    expect(tid('invoice-inbox-match-none-20')).toHaveTextContent(labels.invoiceInboxMatchNotLinked);
    expect(maybe('invoice-inbox-match-unlinked-20')).toBeNull();
    expect(maybe('invoice-inbox-match-link-20-0')).toBeNull();
  });

  it('formats the unlinked quantity with the instance separators and never rounds fractions to an integer; the pill carries no quantity', () => {
    setup([raw(10, [rcpt('R1', 20, 1234.25)], 0.5, { invoicedQty: 1234.75 })]);
    expect(tid('invoice-inbox-match-line-10')).not.toHaveTextContent('1.234');
    expect(tid('invoice-inbox-match-link-10-0')).not.toHaveTextContent('1.234,25');
    expect(tid('invoice-inbox-match-unlinked-10')).toHaveTextContent('Sin vincular: 0,5');
  });

  it('a product with no name still renders the line', () => {
    setup([{ lineNo: 10, invoicedQty: 1, links: [], unlinkedQty: 1 }]);
    expect(tid('invoice-inbox-match-line-10')).toHaveAttribute('data-state', 'unlinked');
    expect(tid('invoice-inbox-match-product-10')).toBeInTheDocument();
  });

  it('a line with many links renders one row per link', () => {
    setup([raw(10, Array.from({ length: 6 }, (_, i) => rcpt(`R${i}`, i, 1)), 4)]);
    for (let i = 0; i < 6; i += 1) expect(tid(`invoice-inbox-match-link-10-${i}`)).toHaveTextContent(`Recibo #R${i}`);
    expect(maybe('invoice-inbox-match-link-10-6')).toBeNull();
    expect(within(tid('invoice-inbox-match-line-10')).getAllByRole('listitem')).toHaveLength(6);
  });

  it.each([['empty string', ''], ['null', null], ['undefined', undefined]])(
    'a link with a %s document number renders the native chip with an empty number: no invented text, no line or quantity',
    (_name, documentNo) => {
      setup([raw(10, [rcpt(documentNo, 10, 60), ord(documentNo, 11, 40)], 0)]);
      const receipt = tid('invoice-inbox-match-link-10-0');
      const order = tid('invoice-inbox-match-link-10-1');
      expect(receipt.textContent).toBe(`Recibo #${labels.statusCompleted}`);
      expect(order.textContent).toBe(`Pedido #${labels.statusCompleted}`);
      for (const el of [receipt, order]) expect(el.textContent).not.toMatch(/undefined|null|\{|línea/);
    },
  );

  it('pills never show the line or the quantity, whatever the link carries', () => {
    setup([raw(10, [rcpt('R1', 10, 60), ord('O9', 11, 40)], 0)]);
    expect(tid('invoice-inbox-match-link-10-0').textContent).toBe(`Recibo #R1${labels.statusCompleted}`);
    expect(tid('invoice-inbox-match-link-10-1').textContent).toBe(`Pedido #O9${labels.statusCompleted}`);
  });

  it('Close calls onClose', () => {
    const { onClose } = setup([raw(10, [], 1)]);
    fireEvent.click(tid('invoice-inbox-matching-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  describe('navigation (ETP-6520)', () => {
    const rows = () => [raw(10, [rcpt('R1', 20, 4, 'rid1'), ord('O1', 30, 6, 'oid1'), rcpt('R2', 21, 2)], 0)];

    it('a link with documentId is a clickable pill; without it a plain pill (no navigation)', () => {
      setup(rows());
      expect(tid('invoice-inbox-match-pill-10-0')).toHaveAttribute('data-navigable', 'true');
      expect(tid('invoice-inbox-match-pill-10-1')).toHaveAttribute('data-navigable', 'true');
      expect(tid('invoice-inbox-match-pill-10-2')).toHaveAttribute('data-navigable', 'false');
      expect(within(tid('invoice-inbox-match-pill-10-0')).getByRole('button')).toBeInTheDocument();
      expect(within(tid('invoice-inbox-match-pill-10-2')).queryByRole('button')).toBeNull();
    });

    it('a plain click closes the dialog and then navigates to the receipt / order route', () => {
      const calls = [];
      const onClose = vi.fn(() => calls.push('close'));
      const onNavigate = vi.fn((path) => calls.push(path));
      setup(rows(), { onClose, onNavigate });
      fireEvent.click(within(tid('invoice-inbox-match-pill-10-0')).getByRole('button'));
      fireEvent.click(within(tid('invoice-inbox-match-pill-10-1')).getByRole('button'));
      expect(calls).toEqual(['close', '/goods-receipt/rid1', 'close', '/purchase-order/oid1']);
    });

    it('Ctrl/Cmd click and the middle button open the same route in a new tab and keep the dialog', () => {
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      const { onClose } = setup(rows(), { onNavigate: vi.fn() });
      const button = within(tid('invoice-inbox-match-pill-10-0')).getByRole('button');
      fireEvent.click(button, { ctrlKey: true });
      fireEvent.click(button, { metaKey: true });
      fireEvent(button, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
      expect(open).toHaveBeenCalledTimes(3);
      expect(open.mock.calls[0][0]).toMatch(/\/goods-receipt\/rid1$/);
      expect(open.mock.calls[0][1]).toBe('_blank');
      expect(onClose).not.toHaveBeenCalled();
      open.mockRestore();
    });

    it('"Ver factura" shows only with an invoice id, and goes to the purchase invoice', () => {
      const { unmount } = setup(rows());
      expect(maybe('invoice-inbox-matching-view-invoice')).toBeNull();
      unmount();
      const onNavigate = vi.fn();
      const { onClose } = setup(rows(), { invoiceId: 'inv9', onNavigate });
      expect(tid('invoice-inbox-matching-view-invoice')).toHaveTextContent('Ver factura FC1');
      fireEvent.click(tid('invoice-inbox-matching-view-invoice'));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onNavigate).toHaveBeenCalledWith('/purchase-invoice/inv9');
    });
  });

  it('the removed per-line keys are gone from every locale', () => {
    for (const locale of ['en_US', 'es_ES', 'es_AR']) {
      const keys = Object.keys(labelsOf(locale));
      expect(keys.filter((k) => /^invoiceInboxMatch(Invoiced|Link)/.test(k))).toEqual([]);
    }
  });

  it('es_AR uses the voseo wording the key parity guarantees (different from es_ES)', () => {
    const ar = labelsOf('es_AR');
    for (const key of ['invoiceInboxMatchNotLinked']) {
      expect(ar[key]).toBeTruthy();
      expect(ar[key]).not.toEqual(labels[key]);
    }
  });
});
