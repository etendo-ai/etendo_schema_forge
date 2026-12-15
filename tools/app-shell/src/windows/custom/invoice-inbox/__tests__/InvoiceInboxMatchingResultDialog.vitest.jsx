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
const rcpt = (documentNo, lineNo, qty) => ({ kind: 'receipt', documentNo, lineNo, qty });
const ord = (documentNo, lineNo, qty) => ({ kind: 'order', documentNo, lineNo, qty });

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

  it('shows the product, the invoiced quantity and the linked receipt/order rows', () => {
    setup([raw(10, [rcpt('R1', 20, 4), ord('O1', 30, 6)], 0)]);
    expect(tid('invoice-inbox-match-product-10')).toHaveTextContent('Product 10');
    expect(tid('invoice-inbox-match-invoiced-10')).toHaveTextContent('Facturado: 10');
    // Receipt + order on one line: two rows, each with its own wording.
    expect(tid('invoice-inbox-match-link-10-0')).toHaveTextContent('Albarán R1 línea 20 - 4');
    expect(tid('invoice-inbox-match-link-10-1')).toHaveTextContent('Pedido O1 línea 30 - 6');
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

  it('formats quantities with the instance separators and never rounds fractions to an integer', () => {
    setup([raw(10, [rcpt('R1', 20, 1234.25)], 0.5, { invoicedQty: 1234.75 })]);
    expect(tid('invoice-inbox-match-invoiced-10')).toHaveTextContent('Facturado: 1.234,75');
    expect(tid('invoice-inbox-match-link-10-0')).toHaveTextContent('1.234,25');
    expect(tid('invoice-inbox-match-unlinked-10')).toHaveTextContent('Sin vincular: 0,5');
  });

  it('a product with no name still renders the line', () => {
    setup([{ lineNo: 10, invoicedQty: 1, links: [], unlinkedQty: 1 }]);
    expect(tid('invoice-inbox-match-line-10')).toHaveAttribute('data-state', 'unlinked');
    expect(tid('invoice-inbox-match-product-10')).toBeInTheDocument();
  });

  it('a line with many links renders one row per link', () => {
    setup([raw(10, Array.from({ length: 6 }, (_, i) => rcpt(`R${i}`, i, 1)), 4)]);
    for (let i = 0; i < 6; i += 1) expect(tid(`invoice-inbox-match-link-10-${i}`)).toHaveTextContent(`Albarán R${i}`);
    expect(maybe('invoice-inbox-match-link-10-6')).toBeNull();
    expect(within(tid('invoice-inbox-match-line-10')).getAllByRole('listitem')).toHaveLength(6);
  });

  it.each([['empty string', ''], ['null', null], ['whitespace', '   '], ['undefined', undefined]])(
    'a link with a %s document number uses the no-number wording: no token, no double space, no invented number',
    (_name, documentNo) => {
      setup([raw(10, [rcpt(documentNo, 10, 60), ord(documentNo, 11, 40)], 0)]);
      const receipt = tid('invoice-inbox-match-link-10-0');
      const order = tid('invoice-inbox-match-link-10-1');
      expect(receipt.textContent).toBe('Albarán línea 10 - 60');
      expect(order.textContent).toBe('Pedido línea 11 - 40');
      for (const el of [receipt, order]) {
        expect(el.textContent).not.toMatch(/ {2}/);
        expect(el.textContent).not.toMatch(/undefined|null|\{/);
      }
    },
  );

  it('a link with a number keeps the wording with the number, for both kinds, next to a numberless one', () => {
    setup([raw(10, [rcpt('R1', 10, 60), ord('O9', 11, 40), rcpt('', 12, 5)], 0)]);
    expect(tid('invoice-inbox-match-link-10-0').textContent).toBe('Albarán R1 línea 10 - 60');
    expect(tid('invoice-inbox-match-link-10-1').textContent).toBe('Pedido O9 línea 11 - 40');
    expect(tid('invoice-inbox-match-link-10-2').textContent).toBe('Albarán línea 12 - 5');
  });

  it('Close calls onClose', () => {
    const { onClose } = setup([raw(10, [], 1)]);
    fireEvent.click(tid('invoice-inbox-matching-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('es_AR uses the voseo wording the key parity guarantees (different from es_ES)', () => {
    const ar = labelsOf('es_AR');
    for (const key of ['invoiceInboxMatchNotLinked', 'invoiceInboxMatchLinkReceipt']) {
      expect(ar[key]).toBeTruthy();
      expect(ar[key]).not.toEqual(labels[key]);
    }
  });
});
