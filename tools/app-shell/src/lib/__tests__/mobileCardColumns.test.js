// @covers tools/app-shell/src/lib/mobileCardColumns.js
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { pickMobileCardColumns } from '../mobileCardColumns.js';

const INVOICE_COLUMNS = [
  { key: 'invoiceDate', type: 'date' },
  { key: 'documentNo', type: 'string' },
  { key: 'businessPartner', type: 'selector' },
  { key: 'documentStatus', type: 'status' },
  { key: 'grandTotalAmount', type: 'amount' },
  { key: 'outstandingAmount', type: 'amount' },
];

const keys = (picked) => Object.fromEntries(Object.entries(picked).map(([k, c]) => [k, c?.key ?? null]));

describe('pickMobileCardColumns', () => {
  it('picks number, contact, first amount, status and date for an invoice list', () => {
    assert.deepEqual(keys(pickMobileCardColumns(INVOICE_COLUMNS)), {
      title: 'documentNo', subtitle: 'businessPartner', amount: 'grandTotalAmount',
      status: 'documentStatus', date: 'invoiceDate',
    });
  });

  it('falls back to the first text columns for a list with no document number (contacts)', () => {
    const picked = pickMobileCardColumns([
      { key: 'firstName', type: 'string' },
      { key: 'lastName', type: 'string' },
      { key: 'email', type: 'string' },
    ]);
    assert.deepEqual(keys(picked), {
      title: 'firstName', subtitle: 'lastName', amount: null, status: null, date: null,
    });
  });

  it('never picks a presentational custom column that has no AD column', () => {
    const picked = pickMobileCardColumns([
      { key: '_actions', type: 'custom' },
      { key: 'documentNo', type: 'string' },
      { key: '_badge', type: 'custom', column: undefined },
    ]);
    assert.equal(picked.title.key, 'documentNo');
    assert.equal(picked.subtitle, null);
  });

  it('keeps a custom column that is backed by an AD column', () => {
    const picked = pickMobileCardColumns([{ key: 'transactionDocument', type: 'custom', column: 'C_DocTypeTarget_ID' }]);
    assert.equal(picked.title.key, 'transactionDocument');
  });

  it('uses each column once', () => {
    const picked = pickMobileCardColumns([{ key: 'name', type: 'string' }]);
    assert.equal(picked.title.key, 'name');
    assert.equal(picked.subtitle, null);
  });

  it('returns an all-null pick for no columns or bad input', () => {
    for (const input of [[], undefined, null]) {
      assert.deepEqual(keys(pickMobileCardColumns(input)), {
        title: null, subtitle: null, amount: null, status: null, date: null,
      });
    }
  });
});
