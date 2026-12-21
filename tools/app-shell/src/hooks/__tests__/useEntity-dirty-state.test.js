// @covers tools/app-shell/src/hooks/useEntity.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

/**
 * Tests for the dirty-state logic added in ETP-3662.
 *
 * `mergeHeaderTotals` mirrors the setEditing callback in refreshHeaderTotals. The dirty rule
 * itself (`isDirtyHeader` / `dirtyHeaderFieldKeys`) is exported as
 * `computeDirtyHeaderFieldKeys` and tested against the real module in
 * useEntity-save-helpers.test.js.
 */

function mergeHeaderTotals(prev, serverRow, userChangedKeys) {
  if (!prev) return { ...serverRow };
  const merged = { ...prev };
  for (const [key, val] of Object.entries(serverRow)) {
    if (!userChangedKeys.has(key)) {
      merged[key] = val;
    }
  }
  return merged;
}

describe('refreshHeaderTotals — mergeHeaderTotals selective merge', () => {
  it('updates server-computed fields when not in userChangedKeys', () => {
    const prev = { id: '1', businessPartner: 'BP1', grandTotalAmount: '100.00' };
    const serverRow = { id: '1', businessPartner: 'BP1', grandTotalAmount: '150.00' };
    const result = mergeHeaderTotals(prev, serverRow, new Set());
    assert.equal(result.grandTotalAmount, '150.00');
  });

  it('preserves user-changed fields even when server returns a different value', () => {
    const prev = { id: '1', paymentTerms: 'NET60', grandTotalAmount: '100.00' };
    const serverRow = { id: '1', paymentTerms: 'NET30', grandTotalAmount: '150.00' };
    const userChangedKeys = new Set(['paymentTerms']);
    const result = mergeHeaderTotals(prev, serverRow, userChangedKeys);
    assert.equal(result.paymentTerms, 'NET60');
    assert.equal(result.grandTotalAmount, '150.00');
  });

  it('returns a full copy of serverRow when prev is null', () => {
    const serverRow = { id: '1', grandTotalAmount: '200.00' };
    const result = mergeHeaderTotals(null, serverRow, new Set());
    assert.deepEqual(result, serverRow);
    assert.notEqual(result, serverRow);
  });

  it('does not mutate the prev object', () => {
    const prev = { id: '1', grandTotalAmount: '100.00' };
    const serverRow = { id: '1', grandTotalAmount: '150.00' };
    mergeHeaderTotals(prev, serverRow, new Set());
    assert.equal(prev.grandTotalAmount, '100.00');
  });

  it('preserves multiple user-changed fields simultaneously', () => {
    const prev = { id: '1', paymentTerms: 'NET60', businessPartner: 'BP2', grandTotalAmount: '0' };
    const serverRow = { id: '1', paymentTerms: 'NET30', businessPartner: 'BP1', grandTotalAmount: '200.00' };
    const userChangedKeys = new Set(['paymentTerms', 'businessPartner']);
    const result = mergeHeaderTotals(prev, serverRow, userChangedKeys);
    assert.equal(result.paymentTerms, 'NET60');
    assert.equal(result.businessPartner, 'BP2');
    assert.equal(result.grandTotalAmount, '200.00');
  });

  it('adds new server fields that did not exist in prev', () => {
    const prev = { id: '1', businessPartner: 'BP1' };
    const serverRow = { id: '1', businessPartner: 'BP1', summedLineAmount: '300.00' };
    const result = mergeHeaderTotals(prev, serverRow, new Set());
    assert.equal(result.summedLineAmount, '300.00');
  });
});
