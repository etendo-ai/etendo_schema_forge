// @covers e2e/tests/helpers/mocks/records.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  orderHeader, orderLine, invoiceHeader, invoiceLine, businessPartner, product,
} from '../mocks/records.js';

const REQUIRED_ORDER_FIELDS = [
  'businessPartner', 'partnerAddress', 'warehouse', 'paymentTerms', 'paymentMethod',
  'priceList', 'currency',
];

describe('orderHeader', () => {
  it('is a draft with every required field and its $_identifier populated', () => {
    for (const kind of ['sales', 'purchase']) {
      const order = orderHeader({ kind });
      assert.equal(order.documentStatus, 'DR');
      assert.equal(order.processed, false);
      for (const field of REQUIRED_ORDER_FIELDS) {
        assert.ok(order[field], `${kind}: ${field}`);
        assert.ok(order[`${field}$_identifier`], `${kind}: ${field}$_identifier`);
      }
    }
  });

  it('defaults to sales and lets overrides win over defaults', () => {
    const order = orderHeader({ id: 'x-1', documentStatus: 'CO', 'businessPartner$_identifier': 'ACME' });
    assert.equal(order.id, 'x-1');
    assert.equal(order.documentStatus, 'CO');
    assert.equal(order['businessPartner$_identifier'], 'ACME');
    assert.equal(order.documentNo, orderHeader({ kind: 'sales' }).documentNo);
  });

  it('differs between sales and purchase where it must', () => {
    const sales = orderHeader({ kind: 'sales' });
    const purchase = orderHeader({ kind: 'purchase' });
    assert.notEqual(sales.id, purchase.id);
    assert.notEqual(sales.documentNo, purchase.documentNo);
    assert.notEqual(sales['businessPartner$_identifier'], purchase['businessPartner$_identifier']);
    assert.equal('scheduledDeliveryDate' in sales, false);
    assert.equal(typeof purchase.scheduledDeliveryDate, 'string');
  });

  it('rejects an unknown kind and returns a fresh object each call', () => {
    assert.throws(() => orderHeader({ kind: 'bogus' }), /Unknown record kind "bogus"/);
    assert.notEqual(orderHeader(), orderHeader());
  });
});

describe('orderLine', () => {
  it('is an undelivered, uninvoiced line and takes overrides', () => {
    const line = orderLine({ id: 'l-9', orderedQuantity: 3 });
    assert.equal(line.id, 'l-9');
    assert.equal(line.orderedQuantity, 3);
    assert.equal(line.deliveredQuantity, 0);
    assert.ok(line['product$_identifier']);
  });
});

describe('invoiceHeader', () => {
  it('is a draft invoice with its required references', () => {
    for (const kind of ['sales', 'purchase']) {
      const invoice = invoiceHeader({ kind });
      assert.equal(invoice.documentStatus, 'DR');
      assert.equal(invoice.documentAction, 'CO');
      assert.equal(invoice.processed, false);
      for (const field of ['businessPartner', 'partnerAddress', 'paymentMethod', 'paymentTerms', 'priceList']) {
        assert.ok(invoice[`${field}$_identifier`], `${kind}: ${field}$_identifier`);
      }
    }
  });

  it('differs by kind and lets overrides win', () => {
    const sales = invoiceHeader({ kind: 'sales' });
    const purchase = invoiceHeader({ kind: 'purchase', grandTotalAmount: 5 });
    assert.notEqual(sales.id, purchase.id);
    assert.notEqual(sales.documentNo, purchase.documentNo);
    assert.equal(purchase.grandTotalAmount, 5);
  });
});

describe('invoiceLine, businessPartner and product', () => {
  it('populate an id and an identifier, and overrides win', () => {
    assert.equal(invoiceLine({ quantity: 4 }).quantity, 4);
    assert.ok(invoiceLine()['product$_identifier']);
    assert.equal(businessPartner({ name: 'N' }).name, 'N');
    assert.ok(businessPartner()._identifier);
    assert.equal(product({ stocked: false }).stocked, false);
    assert.equal(product().productType, 'I');
  });
});
