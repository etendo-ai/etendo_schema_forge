// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxPaymentMethod.js
// New file justification: the helpers module is new and pure; no existing test file covers it (the model test
// is about invoiceInboxReviewModel.js, the component behaviour lives in InvoiceInboxReviewEditing.vitest.jsx).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_SHOWN_SIMILARITY, PAYMENT_METHOD_SOURCE_LABEL, paymentMethodSimilarityOf, paymentMethodSourceOf,
  paymentMethodSuggestionsOf, unresolvedPaymentMethodText,
} from '../invoiceInboxPaymentMethod.js';

describe('paymentMethodSimilarityOf', () => {
  it('returns the rounded percent only for a method chosen by similarity', () => {
    assert.equal(paymentMethodSimilarityOf({ paymentMethodSource: 'similar', paymentMethodSimilarity: 88 }), 88);
    assert.equal(paymentMethodSimilarityOf({ paymentMethodSource: 'similar', paymentMethodSimilarity: 87.6 }), 88);
    assert.equal(paymentMethodSimilarityOf({ paymentMethodSource: 'printed', paymentMethodSimilarity: 88 }), null);
  });
  it('is null when the answer has no usable number, and never throws', () => {
    for (const value of [null, undefined, 'abc', NaN, {}]) {
      assert.equal(paymentMethodSimilarityOf({ paymentMethodSource: 'similar', paymentMethodSimilarity: value }), null);
    }
    assert.equal(paymentMethodSimilarityOf(null), null);
    assert.equal(paymentMethodSimilarityOf(undefined), null);
    assert.equal(paymentMethodSimilarityOf({}), null);
  });
});

describe('paymentMethodSuggestionsOf', () => {
  it('uses paymentMethodSuggestions in the backend order, with percents', () => {
    const header = {
      paymentMethodSuggestions: [{ id: 'B', name: 'Beta', similarity: 88 }, { id: 'A', name: 'Alfa', similarity: 52.4 }],
      paymentMethodCandidates: [{ id: 'Z', name: 'Zeta' }],
    };
    assert.deepEqual(paymentMethodSuggestionsOf(header), [
      { id: 'B', name: 'Beta', similarity: 88 }, { id: 'A', name: 'Alfa', similarity: 52 },
    ]);
  });
  it('an empty suggestions list wins over candidates (the new key is present)', () => {
    assert.deepEqual(paymentMethodSuggestionsOf({ paymentMethodSuggestions: [], paymentMethodCandidates: [{ id: 'Z', name: 'Zeta' }] }), []);
  });
  it('falls back to paymentMethodCandidates without percents when the new key is absent', () => {
    assert.deepEqual(
      paymentMethodSuggestionsOf({ paymentMethodCandidates: [{ id: 'Z', name: 'Zeta' }, { id: 'Y', name: 'Ye' }] }),
      [{ id: 'Z', name: 'Zeta', similarity: null }, { id: 'Y', name: 'Ye', similarity: null }],
    );
  });
  it(`a similarity below ${MIN_SHOWN_SIMILARITY} becomes null (no percent); the floor itself is shown`, () => {
    assert.equal(MIN_SHOWN_SIMILARITY, 40);
    const out = paymentMethodSuggestionsOf({ paymentMethodSuggestions: [
      { id: 'A', name: 'A', similarity: 39 }, { id: 'B', name: 'B', similarity: 40 }, { id: 'C', name: 'C', similarity: 0 },
    ] });
    assert.deepEqual(out.map((item) => item.similarity), [null, 40, null]);
  });
  it('malformed or missing values never throw: items without id are dropped, a bad similarity is null', () => {
    assert.deepEqual(paymentMethodSuggestionsOf(null), []);
    assert.deepEqual(paymentMethodSuggestionsOf({}), []);
    assert.deepEqual(paymentMethodSuggestionsOf({ paymentMethodSuggestions: 'x', paymentMethodCandidates: 7 }), []);
    assert.deepEqual(
      paymentMethodSuggestionsOf({ paymentMethodSuggestions: [null, {}, { name: 'no id' }, { id: 'A', name: 'A', similarity: 'abc' }, { id: 'B', name: 'B' }] }),
      [{ id: 'A', name: 'A', similarity: null }, { id: 'B', name: 'B', similarity: null }],
    );
  });
});

describe('paymentMethodSourceOf and the source -> label mapping', () => {
  it('maps every contract source to its own genericLabels key', () => {
    assert.deepEqual(PAYMENT_METHOD_SOURCE_LABEL, {
      similar: 'invoiceInboxReviewProductMatchSuggested',
      printed: 'invoiceInboxReviewSourceOcr',
      history: 'invoiceInboxReviewPaymentMethodSourceHistory',
      vendor: 'invoiceInboxReviewPaymentMethodSourceVendor',
      default: 'invoiceInboxReviewSourceDefault',
      manual: 'invoiceInboxReviewSourceManual',
    });
    for (const source of Object.keys(PAYMENT_METHOD_SOURCE_LABEL)) {
      assert.equal(paymentMethodSourceOf({ paymentMethod: { id: 'M' }, paymentMethodSource: source }), source);
    }
  });
  it('is null without a method, with a null/unknown source, or with a prototype key (no tag)', () => {
    assert.equal(paymentMethodSourceOf({ paymentMethod: null, paymentMethodSource: 'printed' }), null);
    assert.equal(paymentMethodSourceOf({ paymentMethod: { id: 'M' }, paymentMethodSource: null }), null);
    assert.equal(paymentMethodSourceOf({ paymentMethod: { id: 'M' }, paymentMethodSource: 'bogus' }), null);
    assert.equal(paymentMethodSourceOf({ paymentMethod: { id: 'M' }, paymentMethodSource: 'toString' }), null);
    assert.equal(paymentMethodSourceOf(undefined), null);
  });
});

describe('unresolvedPaymentMethodText', () => {
  it('is the trimmed printed text while no method is resolved', () => {
    assert.equal(unresolvedPaymentMethodText({ paymentMethod: null, paymentMethodRaw: '  Bizum  ' }), 'Bizum');
  });
  it('is empty when a method is resolved, or the raw text is missing or not a string', () => {
    assert.equal(unresolvedPaymentMethodText({ paymentMethod: { id: 'M' }, paymentMethodRaw: 'Bizum' }), '');
    assert.equal(unresolvedPaymentMethodText({ paymentMethod: null, paymentMethodRaw: null }), '');
    assert.equal(unresolvedPaymentMethodText({ paymentMethod: null, paymentMethodRaw: 5 }), '');
    assert.equal(unresolvedPaymentMethodText({ paymentMethod: null, paymentMethodRaw: '   ' }), '');
    assert.equal(unresolvedPaymentMethodText(null), '');
  });
});
