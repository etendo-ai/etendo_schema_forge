// @covers tools/app-shell/src/windows/custom/shared/orderSummary.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  LINE_COUNT_PENDING,
  orderSummaryAmounts,
  orderSummary,
  selectedDocIds,
} from '../orderSummary.js';
import { formatCurrency } from '../../../../lib/formatCurrency.js';

// The summary strip and the checked-card ids that the Sales Order and Purchase Order
// «Confirmar» / «Gestionar» popups share. One implementation, so the arithmetic below is the
// contract for both windows.

describe('orderSummaryAmounts', () => {
  // grandTotalAmount is ALREADY GET-time-compensated for a pending total discount by the backend
  // (ETP-4029/5132), so the gross is never discounted again; only the raw net line total
  // (summedLineAmount) gets the client-side factor, and only while the order is still a draft.
  const cases = [
    ['draft + pending discount: applies only to the subtotal, not the gross',
      { documentStatus: 'DR', etgoTotalDiscount: 10, grandTotalAmount: 90, summedLineAmount: 100 },
      undefined, { totalLines: 90, grandTotal: 90 }],
    ['completed order: the discount is already in the totals, nothing is applied',
      { documentStatus: 'CO', etgoTotalDiscount: 10, grandTotalAmount: 90, summedLineAmount: 100 },
      undefined, { totalLines: 100, grandTotal: 90 }],
    ['draft without a discount: subtotal is the raw net',
      { documentStatus: 'DR', etgoTotalDiscount: 0, grandTotalAmount: 121, summedLineAmount: 100 },
      undefined, { totalLines: 100, grandTotal: 121 }],
    ['subtotal is rounded to cents after the factor',
      { documentStatus: 'DR', etgoTotalDiscount: 15, grandTotalAmount: 1, summedLineAmount: 99.99 },
      undefined, { totalLines: 84.99, grandTotal: 1 }],
    ['net falls back to totalLines when summedLineAmount is absent',
      { documentStatus: 'CO', grandTotalAmount: 50, totalLines: 40 },
      undefined, { totalLines: 40, grandTotal: 50 }],
    ['net falls back to the gross when neither net key is present',
      { documentStatus: 'CO', grandTotalAmount: 50 },
      undefined, { totalLines: 50, grandTotal: 50 }],
    ['a negative order keeps its sign',
      { documentStatus: 'CO', grandTotalAmount: -46.5, summedLineAmount: -40 },
      undefined, { totalLines: -40, grandTotal: -46.5 }],
    ['without grossFallbackKey a record carrying only `grandTotal` reads gross as 0',
      { documentStatus: 'CO', grandTotal: 55 },
      undefined, { totalLines: 0, grandTotal: 0 }],
    ['grossFallbackKey grandTotal: used when grandTotalAmount is absent (Purchase)',
      { documentStatus: 'CO', grandTotal: 55 },
      { grossFallbackKey: 'grandTotal' }, { totalLines: 55, grandTotal: 55 }],
    ['grossFallbackKey grandTotal: grandTotalAmount still wins when both are present',
      { documentStatus: 'CO', grandTotalAmount: 70, grandTotal: 55 },
      { grossFallbackKey: 'grandTotal' }, { totalLines: 70, grandTotal: 70 }],
  ];

  for (const [label, record, options, expected] of cases) {
    it(label, () => {
      assert.deepEqual(orderSummaryAmounts(record, options), expected);
    });
  }
});

describe('orderSummary', () => {
  const ui = (key) => key;
  const record = {
    documentNo: 'PO-001',
    'businessPartner$_identifier': 'Acme',
    'currency$_identifier': 'EUR',
    documentStatus: 'CO',
    grandTotalAmount: 121,
    summedLineAmount: 100,
  };

  it('builds the five columns Pedido, Contacto, Líneas, Subtotal, Total and tags the total with the test id', () => {
    const { columns } = orderSummary(ui, record, 3, 'the-total');
    assert.deepEqual(columns.map(c => [c.key, c.label]), [
      ['documentNo', 'order'], ['contact', 'contact'], ['lines', 'lines'],
      ['subtotal', 'subtotal'], ['total', 'total'],
    ]);
    assert.equal(columns.find(c => c.key === 'total').testId, 'the-total');
  });

  it('fills the data row from the record, formatting both amounts through formatCurrency', () => {
    const { data } = orderSummary(ui, record, 3);
    assert.deepEqual(data, {
      documentNo: 'PO-001',
      contact: 'Acme',
      lines: 3,
      subtotal: formatCurrency('EUR', 100),
      total: formatCurrency('EUR', 121),
    });
  });

  const lineCases = [
    ['null while the count is being fetched', null, LINE_COUNT_PENDING],
    ['undefined when the count was never provided', undefined, LINE_COUNT_PENDING],
    ['a real zero is shown as 0, not as the placeholder', 0, 0],
    ['a positive count is shown as is', 7, 7],
  ];
  for (const [label, count, expected] of lineCases) {
    it(`lines column: ${label}`, () => {
      assert.equal(orderSummary(ui, record, count).data.lines, expected);
    });
  }

  it('renders empty strings for a record without document number or business partner', () => {
    const { data } = orderSummary(ui, { currency$_identifier: 'EUR' }, 1);
    assert.equal(data.documentNo, '');
    assert.equal(data.contact, '');
  });

  it('forwards the options to the amounts (Purchase gross fallback)', () => {
    const purchase = { 'currency$_identifier': 'EUR', documentStatus: 'CO', grandTotal: 55 };
    assert.equal(orderSummary(ui, purchase, 1, undefined, { grossFallbackKey: 'grandTotal' }).data.total,
      formatCurrency('EUR', 55));
    assert.equal(orderSummary(ui, purchase, 1).data.total, formatCurrency('EUR', 0));
  });
});

describe('selectedDocIds', () => {
  const cases = [
    ['nothing checked', [false, false], undefined, []],
    ['only the primary document (default shipment id)', [true, false], undefined, ['shipment']],
    ['only the invoice', [false, true], undefined, ['invoice']],
    ['both, primary first', [true, true], undefined, ['shipment', 'invoice']],
    ['custom ids (Purchase receipt)', [true, true], ['receipt', 'invoice'], ['receipt', 'invoice']],
    ['custom primary id, only the primary checked', [true, false], ['receipt', 'invoice'], ['receipt']],
  ];
  for (const [label, [primary, invoice], ids, expected] of cases) {
    it(label, () => {
      assert.deepEqual(selectedDocIds(primary, invoice, ...(ids ?? [])), expected);
    });
  }
});
