// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxConfirmModel.js
// New file justification: invoiceInboxConfirmModel.js is a new module; no existing test covers it
// (invoiceInboxReviewModel.test.js and invoiceInboxFilters.test.js are about other units).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  summarizeConfirm, contiguousRange, numberingText, confirmToastText, nextPendingRow, singleConfirmResult,
  isTotalMismatch, rowCurrencyCode, TOAST_LISTED_NUMBERS, countNewPaymentTerms, countReactivatedPaymentTerms,
  normalizeMatching, matchingCounts, matchingLineState, hasMatchingLinks, matchingSummaryText,
} from '../invoiceInboxConfirmModel.js';

/** ui stub: the key plus its params, so the tests assert the key and the numbers the toast passes. */
const ui = (key, params) => (params ? `${key}(${Object.entries(params).map(([k, v]) => `${k}=${v}`).join(',')})` : key);

const row = (id, status, extra = {}) => ({ id, status, ...extra });

describe('rowCurrencyCode / isTotalMismatch', () => {
  it('reads an ISO string, an isoCode object, the identifier, else null', () => {
    assert.equal(rowCurrencyCode({ currency: 'USD' }), 'USD');
    assert.equal(rowCurrencyCode({ currency: { isoCode: 'GBP' } }), 'GBP');
    assert.equal(rowCurrencyCode({ currency: '102', 'currency$_identifier': 'EUR' }), 'EUR');
    assert.equal(rowCurrencyCode({ currency: '102', 'currency$_identifier': ' EUR ' }), 'EUR');
    assert.equal(rowCurrencyCode({ currency: '102' }), null);
    assert.equal(rowCurrencyCode({}), null);
    assert.equal(rowCurrencyCode(null), null);
    assert.equal(rowCurrencyCode({ 'currency$_identifier': 'Euro' }), null);
  });
  it('is true for true, Y and "true" only', () => {
    for (const v of [true, 'Y', 'true']) assert.equal(isTotalMismatch(v), true, String(v));
    for (const v of [null, undefined, '', 'N', 'false', false, 0, 1, 'y']) assert.equal(isTotalMismatch(v), false, String(v));
  });
});

describe('summarizeConfirm', () => {
  it('sums per currency in integer micro-units (0.1 + 0.2 is 0.3)', () => {
    const s = summarizeConfirm([
      row('1', 'READY', { grandTotalAmount: 0.1, currency: 'EUR' }),
      row('2', 'READY', { grandTotalAmount: 0.2, currency: 'EUR' }),
    ], 'EUR');
    assert.deepEqual(s.totals, [{ currency: 'EUR', amount: 0.3 }]);
    assert.equal(s.confirmable.length, 2);
  });
  it('keeps one entry per currency in order of first appearance', () => {
    const s = summarizeConfirm([
      row('1', 'READY', { grandTotalAmount: 10, currency: 'USD' }),
      row('2', 'PENDING_REVIEW', { grandTotalAmount: 5, currency: 'EUR' }),
      row('3', 'READY', { grandTotalAmount: 7, currency: 'USD' }),
    ], 'EUR');
    assert.deepEqual(s.totals, [{ currency: 'USD', amount: 17 }, { currency: 'EUR', amount: 5 }]);
  });
  it('falls back to the organization currency for a row with none', () => {
    const s = summarizeConfirm([row('1', 'READY', { grandTotalAmount: 3 })], 'ARS');
    assert.deepEqual(s.totals, [{ currency: 'ARS', amount: 3 }]);
  });
  it('counts skipped rows and ignores their amounts, products and mismatch', () => {
    const s = summarizeConfirm([
      row('1', 'READY', { grandTotalAmount: 10, newProducts: 2, totalMismatch: 'Y' }),
      row('2', 'CONFIRMED', { grandTotalAmount: 99, newProducts: 9, totalMismatch: 'Y' }),
      row('3', 'ERROR', { errorCode: 'UNREADABLE', grandTotalAmount: 50 }),
      row('4', 'PROCESSING'),
      row('5', 'DISCARDED'),
    ], 'EUR');
    assert.equal(s.confirmable.length, 1);
    assert.equal(s.skipped, 4);
    assert.equal(s.newProducts, 2);
    assert.equal(s.mismatches, 1);
    assert.deepEqual(s.totals, [{ currency: 'EUR', amount: 10 }]);
  });
  it('treats CONFIRM_FAILED and MISSING_FIELDS errors as confirmable', () => {
    const s = summarizeConfirm([
      row('1', 'ERROR', { errorCode: 'CONFIRM_FAILED', grandTotalAmount: 1 }),
      row('2', 'ERROR', { errorCode: 'MISSING_FIELDS', grandTotalAmount: 1 }),
      row('3', 'ERROR', { errorCode: 'SERVICE_FAILURE', grandTotalAmount: 1 }),
    ], 'EUR');
    assert.deepEqual(s.confirmable.map((r) => r.id), ['1', '2']);
    assert.equal(s.skipped, 1);
  });
  it('ignores a non-numeric or negative newProducts and a non-numeric amount', () => {
    const s = summarizeConfirm([
      row('1', 'READY', { grandTotalAmount: 'abc', newProducts: 'x' }),
      row('2', 'READY', { grandTotalAmount: null, newProducts: -3 }),
      row('3', 'READY', { grandTotalAmount: 4, newProducts: '3' }),
    ], 'EUR');
    assert.equal(s.newProducts, 3);
    assert.deepEqual(s.totals, [{ currency: 'EUR', amount: 4 }]);
  });
  it('is empty for no rows', () => {
    assert.deepEqual(summarizeConfirm(undefined, 'EUR'), { confirmable: [], skipped: 0, totals: [], newProducts: 0, mismatches: 0 });
  });
});

describe('contiguousRange / numberingText', () => {
  it('detects a contiguous run, in any order', () => {
    assert.deepEqual(contiguousRange(['FC1000143', 'FC1000144', 'FC1000145']), { from: 'FC1000143', to: 'FC1000145' });
    assert.deepEqual(contiguousRange(['FC1000145', 'FC1000143', 'FC1000144']), { from: 'FC1000143', to: 'FC1000145' });
  });
  it('is null for a gap, a different prefix, a different width, no digits and a single number', () => {
    assert.equal(contiguousRange(['FC1', 'FC3']), null);
    assert.equal(contiguousRange(['FC1', 'FD2']), null);
    assert.equal(contiguousRange(['FC9', 'FC10']), null);
    assert.equal(contiguousRange(['FC1', 'ABC']), null);
    assert.equal(contiguousRange(['FC1']), null);
    assert.equal(contiguousRange([]), null);
  });
  it('keeps the zero padding across a width-preserving boundary (FC0999 -> FC1000)', () => {
    assert.deepEqual(contiguousRange(['FC0999', 'FC1000']), { from: 'FC0999', to: 'FC1000' });
  });
  it('splits the trailing digit run: digit-only numbers, null/empty, trailing non-digit, line terminators', () => {
    assert.deepEqual(contiguousRange(['7', '8', '9']), { from: '7', to: '9' });
    assert.deepEqual(contiguousRange(['A1B007', 'A1B008']), { from: 'A1B007', to: 'A1B008' });
    assert.equal(contiguousRange(['', '']), null);
    assert.equal(contiguousRange([null, undefined]), null);
    assert.equal(contiguousRange(['FC1 ', 'FC2 ']), null);
    assert.equal(contiguousRange(['FC\n1', 'FC\n2']), null);
    assert.equal(contiguousRange(['FC1\n2', 'FC1\n3']), null);
    assert.equal(contiguousRange(['FC1\u20282', 'FC1\u20283']), null);
  });
  it('a repeated number is not a run', () => {
    assert.equal(contiguousRange(['FC1', 'FC1']), null);
  });
  it('numberingText: one number, a range, a short list, a long list with an ellipsis, empty', () => {
    assert.equal(numberingText(['FC1'], ui), 'FC1');
    assert.equal(numberingText(['FC1', 'FC2', 'FC3'], ui), 'invoiceInboxConfirmRange(from=FC1,to=FC3)');
    assert.equal(numberingText(['FC1', 'FC5', 'FC9'], ui), 'FC1, FC5, FC9');
    const many = ['A1', 'A3', 'A5', 'A7', 'A9', 'A11'];
    assert.ok(many.length > TOAST_LISTED_NUMBERS);
    assert.equal(numberingText(many, ui), 'A1, A3, A5, A7, A9, …');
    assert.equal(numberingText(['A1', 'A3', 'A5', 'A7', 'A9'], ui), 'A1, A3, A5, A7, A9');
    assert.equal(numberingText([null, undefined], ui), '');
    assert.equal(numberingText([], ui), '');
  });
  it('numberingText drops empty numbers before choosing the form', () => {
    assert.equal(numberingText([null, 'FC7'], ui), 'FC7');
  });
});

describe('confirmToastText', () => {
  const ok = (documentNo, extra = {}) => ({ id: documentNo, documentNo, createdProducts: 0, ...extra });
  const base = { total: 0, ok: [], failed: [], stopped: null, notSent: [] };

  it('success with one invoice', () => {
    const t = confirmToastText({ ...base, total: 1, ok: [ok('FC1')] }, ui);
    assert.deepEqual(t, { tone: 'success', text: 'invoiceInboxConfirmedToastOne · FC1' });
  });
  it('success with several, a range and created products', () => {
    const t = confirmToastText({ ...base, total: 2, ok: [ok('FC1', { createdProducts: 1 }), ok('FC2', { createdProducts: 2 })] }, ui);
    assert.equal(t.tone, 'success');
    assert.equal(t.text, 'invoiceInboxConfirmedToastMany(count=2) · invoiceInboxConfirmRange(from=FC1,to=FC2) · invoiceInboxConfirmProductsMany(count=3)');
  });
  it('a single created product uses the singular key', () => {
    const t = confirmToastText({ ...base, total: 1, ok: [ok('FC1', { createdProducts: 1 })] }, ui);
    assert.match(t.text, /invoiceInboxConfirmProductsOne/);
  });
  it('a mismatch note keeps the success tone, singular and plural', () => {
    const one = confirmToastText({ ...base, total: 1, ok: [ok('FC1', { totalMismatch: true })] }, ui);
    assert.equal(one.tone, 'success');
    assert.match(one.text, /invoiceInboxConfirmMismatchOne\(count=1\)/);
    const many = confirmToastText({ ...base, total: 2, ok: [ok('FC1', { totalMismatch: true }), ok('FC2', { totalMismatch: true })] }, ui);
    assert.equal(many.tone, 'success');
    assert.match(many.text, /invoiceInboxConfirmMismatchMany\(count=2\)/);
  });
  it('some ok and some failed is a warning with singular / plural partial text and the shared reason', () => {
    const one = confirmToastText({ ...base, total: 2, ok: [ok('FC1')], failed: [{ code: 'org_not_allowed', reasonKey: 'invoiceInboxConfirmReasonOrg' }] }, ui);
    assert.equal(one.tone, 'warning');
    assert.match(one.text, /invoiceInboxConfirmPartialOne\(failed=1,reason=invoiceInboxConfirmReasonOrg\)$/);
    const many = confirmToastText({ ...base, total: 3, ok: [ok('FC1')], failed: [
      { code: 'org_not_allowed', reasonKey: 'invoiceInboxConfirmReasonOrg' },
      { code: 'org_not_allowed', reasonKey: 'invoiceInboxConfirmReasonOrg' },
    ] }, ui);
    assert.match(many.text, /invoiceInboxConfirmPartialMany\(failed=2,reason=invoiceInboxConfirmReasonOrg\)$/);
  });
  it('different failure codes show the "several reasons" key', () => {
    const t = confirmToastText({ ...base, total: 3, ok: [ok('FC1')], failed: [{ code: 'not_valid' }, { code: 'duplicate_invoice' }] }, ui);
    assert.match(t.text, /reason=invoiceInboxConfirmReasonSeveral/);
  });
  it('the reason of a code derives its key when the failure carries none', () => {
    const t = confirmToastText({ ...base, total: 1, ok: [], failed: [{ code: 'duplicate_invoice' }] }, ui);
    assert.match(t.text, /reason=invoiceInboxConfirmReasonDuplicate/);
  });
  it('no success at all is an error', () => {
    const t = confirmToastText({ ...base, total: 1, failed: [{ code: 'not_valid', reasonKey: 'invoiceInboxConfirmReasonNotValid' }] }, ui);
    assert.equal(t.tone, 'error');
    assert.equal(t.text, 'invoiceInboxConfirmFailed(reason=invoiceInboxConfirmReasonNotValid)');
  });
  it('the stopping reason wins over the common one, and a network reasonText is used as is', () => {
    const stopped = { code: 'QUOTA_EXCEEDED', reasonKey: 'invoiceInboxConfirmReasonQuota' };
    const t = confirmToastText({ ...base, total: 3, ok: [ok('FC1')], failed: [{ code: 'not_valid' }, stopped], stopped, notSent: ['3'] }, ui);
    assert.match(t.text, /reason=invoiceInboxConfirmReasonQuota/);
    const net = { code: 'network', reasonText: 'Sin conexión' };
    const n = confirmToastText({ ...base, total: 2, failed: [net], stopped: net, notSent: ['2'] }, ui);
    assert.equal(n.tone, 'error');
    assert.match(n.text, /reason=Sin conexión/);
  });
  it('documents not sent after a stop are counted apart from the failed ones', () => {
    const stopped = { code: 'feature_disabled', reasonKey: 'invoiceInboxDiscardReasonFeatureDisabled' };
    const t = confirmToastText({ ...base, total: 4, ok: [ok('FC1')], failed: [stopped], stopped, notSent: ['3', '4'] }, ui);
    assert.equal(t.tone, 'warning');
    assert.match(t.text, /invoiceInboxConfirmPartialOne\(failed=1,/);
    assert.match(t.text, /invoiceInboxConfirmNotSent\(count=2\)$/);
  });
  it('nothing failed but some unsent is a warning with the unsent count only (no reason lookup)', () => {
    const t = confirmToastText({ ...base, total: 3, ok: [ok('FC1')], notSent: ['2', '3'] }, ui);
    assert.equal(t.tone, 'warning');
    assert.match(t.text, /invoiceInboxConfirmedToastOne · FC1\. invoiceInboxConfirmNotSent\(count=2\)$/);
  });
  it('nothing ok, nothing failed, only unsent is a warning', () => {
    const t = confirmToastText({ ...base, total: 2, notSent: ['1', '2'] }, ui);
    assert.deepEqual(t, { tone: 'warning', text: 'invoiceInboxConfirmNotSent(count=2)' });
  });
});

describe('confirmToastText: the reason of a confirm_failed comes from its detail', () => {
  const base = { total: 0, ok: [], failed: [], stopped: null, notSent: [] };
  const fail = (detailInfo) => ({ code: 'confirm_failed', reasonKey: 'invoiceInboxConfirmReasonFailed', detailInfo });
  const detailUi = (key, params) => (params ? `${key}(${Object.entries(params).map(([k, v]) => `${k}=${v}`).join(',')})` : key);

  it('one shared detail code shows its translated detail instead of the generic text', () => {
    const t = confirmToastText({ ...base, total: 2, failed: [fail({ code: 'no_file', params: {} }), fail({ code: 'no_file', params: {} })] }, detailUi);
    assert.equal(t.tone, 'error');
    assert.match(t.text, /invoiceInboxConfirmFailed\(reason=invoiceInboxConfirmDetailNoFile\(\)?/);
  });
  it('a step_refused_status detail reaches the toast with its step and status', () => {
    const t = confirmToastText({ ...base, total: 1, failed: [fail({ code: 'step_refused_status', params: { step: 'vendorAddress', status: 400 } })] }, detailUi);
    assert.match(t.text, /invoiceInboxConfirmDetailStepRefusedStatus\(step=invoiceInboxConfirmStepVendorAddress/);
    assert.match(t.text, /status=400/);
  });
  it('different detail codes in one run keep the several-reasons text', () => {
    const t = confirmToastText({ ...base, total: 2, ok: [{ id: 'x', documentNo: 'FC1' }], failed: [fail({ code: 'no_file', params: {} }), fail({ code: 'attach_failed', params: {} })] }, detailUi);
    assert.match(t.text, /reason=invoiceInboxConfirmReasonSeveral\)$/);
  });
  it('the same detail code with identical params still merges into one specific text', () => {
    const info = { code: 'step_failed', params: { step: 'line', n: 2, reason: 'x' } };
    const t = confirmToastText({ ...base, total: 2, failed: [fail(info), fail({ ...info, params: { reason: 'x', n: 2, step: 'line' } })] }, detailUi);
    assert.match(t.text, /reason=invoiceInboxConfirmDetailStepFailed\(/);
    assert.doesNotMatch(t.text, /Several/);
  });
  it('the same detail code with different params is several reasons (refused, total_mismatch, step_failed lines)', () => {
    const pairs = [
      [{ code: 'refused', params: { message: 'Period closed' } }, { code: 'refused', params: { message: 'No exchange rate' } }],
      [{ code: 'total_mismatch', params: { invoice: '121.02', document: '121.00' } }, { code: 'total_mismatch', params: { invoice: '50', document: '49' } }],
      [{ code: 'step_failed', params: { step: 'line', n: 2, reason: 'a' } }, { code: 'step_failed', params: { step: 'line', n: 5, reason: 'b' } }],
    ];
    for (const [one, two] of pairs) {
      const t = confirmToastText({ ...base, total: 2, failed: [fail(one), fail(two)] }, detailUi);
      assert.match(t.text, /reason=invoiceInboxConfirmReasonSeveral\)?$/, one.code);
    }
  });
  it('the same missing array in the same order merges into one specific text', () => {
    const info = () => ({ code: 'step_failed', params: { step: 'header', reason: 'missing', missing: ['documentNo', 'date'] } });
    const t = confirmToastText({ ...base, total: 2, failed: [fail(info()), fail(info())] }, detailUi);
    assert.match(t.text, /reason=invoiceInboxConfirmDetailStepFailed\(/);
    assert.doesNotMatch(t.text, /Several/);
  });
  it('a different missing array is several reasons', () => {
    const one = { code: 'step_failed', params: { step: 'header', reason: 'missing', missing: ['documentNo', 'date'] } };
    const two = { code: 'step_failed', params: { step: 'header', reason: 'missing', missing: ['date', 'documentNo'] } };
    const three = { code: 'step_failed', params: { step: 'header', reason: 'missing', missing: ['documentNo'] } };
    for (const other of [two, three]) {
      const t = confirmToastText({ ...base, total: 2, failed: [fail(one), fail(other)] }, detailUi);
      assert.match(t.text, /reason=invoiceInboxConfirmReasonSeveral\)?$/);
    }
  });
  it('a confirm_failed without detail identifier keeps the generic text', () => {
    const t = confirmToastText({ ...base, total: 1, failed: [fail(null)] }, detailUi);
    assert.match(t.text, /invoiceInboxConfirmReasonFailed/);
  });
  it('an unknown detail code with no message falls back to the generic text', () => {
    const t = confirmToastText({ ...base, total: 1, failed: [fail({ code: 'brand_new', params: {} })] }, detailUi);
    assert.match(t.text, /invoiceInboxConfirmReasonFailed/);
  });
});

describe('nextPendingRow / singleConfirmResult', () => {
  const rows = [row('a', 'READY'), row('b', 'CONFIRMED'), row('c', 'ERROR', { errorCode: 'UNREADABLE' }), row('d', 'PENDING_REVIEW'), row('e', 'READY')];
  it('is the first pending or ready row AFTER the current one, in list order', () => {
    assert.equal(nextPendingRow(rows, 'a').id, 'd');
    assert.equal(nextPendingRow(rows, 'd').id, 'e');
  });
  it('is null on the last pending, an unknown id and no rows', () => {
    assert.equal(nextPendingRow(rows, 'e'), null);
    assert.equal(nextPendingRow(rows, 'zzz'), null);
    assert.equal(nextPendingRow(undefined, 'a'), null);
  });
  it('does not look backwards', () => {
    assert.equal(nextPendingRow([row('a', 'READY'), row('b', 'CONFIRMED')], 'b'), null);
  });
  it('singleConfirmResult shapes one confirm answer for the toast', () => {
    assert.deepEqual(
      singleConfirmResult({ invoice: { documentNo: 'FC9' }, createdProducts: '2', totalMismatch: 'Y' }),
      { total: 1, ok: [{ documentNo: 'FC9', createdProducts: 2, totalMismatch: true, matching: [] }], failed: [], stopped: null, notSent: [] },
    );
    const empty = singleConfirmResult(null);
    assert.equal(empty.ok[0].documentNo, null);
    assert.equal(empty.ok[0].createdProducts, 0);
    assert.equal(empty.ok[0].totalMismatch, false);
  });
});

describe('countNewPaymentTerms', () => {
  it('counts days per client and ignores rows without a proposal', () => {
    assert.equal(countNewPaymentTerms([
      { proposedPaymentTerms: { days: 30, scopeKey: 'A' } },
      { proposedPaymentTerms: { days: 30, scopeKey: 'A', name: 'Net 30' } },
      { proposedPaymentTerms: { days: 30, scopeKey: 'B' } },
      { proposedPaymentTerms: { days: 0, scopeKey: 'A' } },
      { proposedPaymentTerms: null },
    ]), 3);
  });

  it('counts one term for sibling organizations of the same client (one simple term per days and client)', () => {
    assert.equal(countNewPaymentTerms([
      { proposedPaymentTerms: { days: 10, scopeKey: 'C1:O1' } },
      { proposedPaymentTerms: { days: 10, scopeKey: 'C1:O2' } },
      { proposedPaymentTerms: { days: 10, scopeKey: 'C2:O1' } },
      { proposedPaymentTerms: { days: 15, scopeKey: 'C1:O2' } },
    ]), 3);
  });
});

describe('reactivated payment terms (D24)', () => {
  it('counts a reactivation apart from a creation', () => {
    const rows = [
      { proposedPaymentTerms: { days: 45, scopeKey: 'C1:O1', reactivate: true } },
      { proposedPaymentTerms: { days: 45, scopeKey: 'C1:O2', reactivate: true } },
      { proposedPaymentTerms: { days: 25, scopeKey: 'C1:O1' } },
      { proposedPaymentTerms: { days: 90, scopeKey: 'C1:O1', reactivate: true } },
      { proposedPaymentTerms: { days: 7, scopeKey: 'C1:O1', reactivate: false } },
      { proposedPaymentTerms: null },
    ];
    assert.equal(countReactivatedPaymentTerms(rows), 2, 'one per client and days');
    assert.equal(countNewPaymentTerms(rows), 2, 'only the real creations: 25 and 7 days');
  });

  it('counts nothing for a batch without proposals', () => {
    assert.equal(countReactivatedPaymentTerms([{ proposedPaymentTerms: null }, {}]), 0);
    assert.equal(countNewPaymentTerms([{ proposedPaymentTerms: { days: 5, scopeKey: 'C:O', reactivate: true } }]), 0);
  });
});

describe('matching result helpers', () => {
  const line = (lineNo, links, unlinkedQty, extra = {}) => ({ lineNo, productName: 'P', invoicedQty: 10, links, unlinkedQty, ...extra });
  const link = (kind = 'receipt') => ({ kind, documentNo: 'D1', lineNo: 10, qty: 1 });

  it('normalizeMatching keeps documentId as a trimmed string and omits it when absent or blank', () => {
    const [l] = normalizeMatching([{ lineNo: 1, links: [
      { kind: 'receipt', documentNo: 'R1', documentId: ' abc ' },
      { kind: 'order', documentNo: 'O1' },
      { kind: 'order', documentNo: 'O2', documentId: '  ' },
      { kind: 'receipt', documentNo: 'R3', documentId: 123 },
    ] }]);
    assert.equal(l.links[0].documentId, 'abc');
    assert.equal('documentId' in l.links[1], false);
    assert.equal('documentId' in l.links[2], false);
    assert.equal(l.links[3].documentId, '123');
  });
  it('normalizeMatching returns [] for a missing, null or non-array value (older backend)', () => {
    for (const raw of [undefined, null, 'x', 5, {}, { links: [] }]) assert.deepEqual(normalizeMatching(raw), [], String(raw));
  });
  it('normalizeMatching drops entries that are not objects and keeps the rest', () => {
    assert.equal(normalizeMatching([null, 3, 'x', { lineNo: 10 }]).length, 1);
  });
  it('normalizeMatching shapes a well-formed line', () => {
    assert.deepEqual(normalizeMatching([{
      lineNo: 10, product: { id: 'p1', name: 'Widget' }, invoicedQty: '12.5',
      links: [{ kind: 'receipt', documentNo: 'R1', lineNo: 20, qty: 5 }, { kind: 'order', documentNo: 'O1', lineNo: 30, qty: '7.5' }],
      unlinkedQty: 0,
    }]), [{
      lineNo: 10, productName: 'Widget', invoicedQty: 12.5,
      links: [{ kind: 'receipt', documentNo: 'R1', lineNo: 20, qty: 5 }, { kind: 'order', documentNo: 'O1', lineNo: 30, qty: 7.5 }],
      unlinkedQty: 0,
    }]);
  });
  it('normalizeMatching tolerates a missing product name, non-array links and non-numeric quantities', () => {
    const [l] = normalizeMatching([{ lineNo: 10, product: null, invoicedQty: 'abc', links: 'nope', unlinkedQty: undefined }]);
    assert.deepEqual(l, { lineNo: 10, productName: '', invoicedQty: 0, links: [], unlinkedQty: 0 });
  });
  it('normalizeMatching keeps fractional quantities and drops malformed or unknown-kind links', () => {
    const [l] = normalizeMatching([{ lineNo: 1, unlinkedQty: 0.5, links: [null, { kind: 'weird', qty: 1 }, { kind: 'order', qty: 1234.25 }] }]);
    assert.equal(l.unlinkedQty, 0.5);
    assert.equal(l.links.length, 1);
    assert.deepEqual(l.links[0], { kind: 'order', documentNo: '', lineNo: null, qty: 1234.25 });
  });

  it('matchingLineState: all linked, partial (links + remainder, also fractional), unlinked', () => {
    assert.equal(matchingLineState(line(10, [link()], 0)), 'linked');
    assert.equal(matchingLineState(line(10, [link()], 2)), 'partial');
    assert.equal(matchingLineState(line(10, [link('order')], 0.5)), 'partial');
    assert.equal(matchingLineState(line(10, [], 10)), 'unlinked');
    assert.equal(matchingLineState(line(10, [], 0)), 'unlinked');
  });
  it('matchingLineState: five or more links with no remainder is still linked', () => {
    assert.equal(matchingLineState(line(10, Array.from({ length: 6 }, () => link()), 0)), 'linked');
  });

  it('matchingCounts counts linked lines and lines with units left, tolerating null', () => {
    assert.deepEqual(matchingCounts(null), { linked: 0, unlinked: 0 });
    assert.deepEqual(matchingCounts([]), { linked: 0, unlinked: 0 });
    const lines = [line(10, [link()], 0), line(20, [link()], 3), line(30, [], 5)];
    assert.deepEqual(matchingCounts(lines), { linked: 2, unlinked: 2 });
  });

  it('hasMatchingLinks is true only when at least one line has a link', () => {
    assert.equal(hasMatchingLinks([line(10, [link()], 0)]), true);
    assert.equal(hasMatchingLinks([line(10, [], 5), line(20, [link('order')], 1)]), true);
    assert.equal(hasMatchingLinks([line(10, [], 5), line(20, [], 1)]), false);
    assert.equal(hasMatchingLinks([]), false);
  });
  it('hasMatchingLinks tolerates a non-array and lines without a links array', () => {
    for (const raw of [undefined, null, 'x', {}, 3]) assert.equal(hasMatchingLinks(raw), false, String(raw));
    assert.equal(hasMatchingLinks([null, {}, { links: 'x' }]), false);
  });

  it('matchingSummaryText: singular and plural for both parts, only parts above zero', () => {
    const linked = (n) => Array.from({ length: n }, (_, i) => line(i, [link()], 0));
    const open = (n) => Array.from({ length: n }, (_, i) => line(100 + i, [], 1));
    assert.equal(matchingSummaryText(linked(1), ui), 'invoiceInboxConfirmMatchedOne(count=1)');
    assert.equal(matchingSummaryText(linked(3), ui), 'invoiceInboxConfirmMatchedMany(count=3)');
    assert.equal(matchingSummaryText(open(1), ui), 'invoiceInboxConfirmUnmatchedOne(count=1)');
    assert.equal(matchingSummaryText(open(2), ui), 'invoiceInboxConfirmUnmatchedMany(count=2)');
    assert.equal(matchingSummaryText([...linked(1), ...open(2)], ui), 'invoiceInboxConfirmMatchedOne(count=1) · invoiceInboxConfirmUnmatchedMany(count=2)');
    assert.equal(matchingSummaryText([], ui), '');
    assert.equal(matchingSummaryText([line(1, [link()], 0)].slice(1), ui), '');
  });
  it('matchingSummaryText and matchingCounts do not throw on a non-array', () => {
    for (const raw of [undefined, null, 'x', {}, 7]) {
      assert.equal(matchingSummaryText(raw, ui), '', String(raw));
      assert.deepEqual(matchingCounts(raw), { linked: 0, unlinked: 0 }, String(raw));
    }
  });

  describe('confirm toast tail', () => {
    const ok = (documentNo, matching) => ({ id: documentNo, documentNo, createdProducts: 0, matching });
    const base = { total: 1, ok: [], failed: [], stopped: null, notSent: [] };
    const linked = line(10, [link()], 0);
    const partial = line(20, [link()], 3);
    const none = line(30, [], 5);

    it('adds nothing when matching is absent or empty: the existing text is unchanged', () => {
      assert.equal(confirmToastText({ ...base, ok: [ok('FC1', undefined)] }, ui).text, 'invoiceInboxConfirmedToastOne · FC1');
      assert.equal(confirmToastText({ ...base, ok: [ok('FC1', [])] }, ui).text, 'invoiceInboxConfirmedToastOne · FC1');
    });
    it('shows only the counts above zero, singular and plural', () => {
      assert.equal(confirmToastText({ ...base, ok: [ok('FC1', [linked])] }, ui).text, 'invoiceInboxConfirmedToastOne · FC1 · invoiceInboxConfirmMatchedOne(count=1)');
      assert.equal(confirmToastText({ ...base, ok: [ok('FC1', [none])] }, ui).text, 'invoiceInboxConfirmedToastOne · FC1 · invoiceInboxConfirmUnmatchedOne(count=1)');
    });
    it('a non-array matching on an ok entry is ignored by the toast (must not throw)', () => {
      for (const bad of ['x', {}, 5, null]) {
        assert.equal(confirmToastText({ ...base, ok: [ok('FC1', bad)] }, ui).text, 'invoiceInboxConfirmedToastOne · FC1', String(bad));
      }
    });
    it('lines left unlinked without any link still show their count in the toast tail', () => {
      assert.equal(confirmToastText({ ...base, ok: [ok('FC1', [none, none])] }, ui).text, 'invoiceInboxConfirmedToastOne · FC1 · invoiceInboxConfirmUnmatchedMany(count=2)');
    });
    it('shows both counts joined, aggregated across several invoices (bulk)', () => {
      const t = confirmToastText({ ...base, total: 2, ok: [ok('FC1', [linked, partial]), ok('FC2', [linked, none])] }, ui);
      assert.equal(t.tone, 'success');
      assert.match(t.text, /invoiceInboxConfirmMatchedMany\(count=3\) · invoiceInboxConfirmUnmatchedMany\(count=2\)$/);
    });
    it('singleConfirmResult carries the normalized matching and defaults it to []', () => {
      const raw = [{ lineNo: 10, product: { name: 'W' }, invoicedQty: 1, links: [], unlinkedQty: 1 }];
      assert.deepEqual(singleConfirmResult({ invoice: { documentNo: 'F' }, matching: raw }).ok[0].matching, normalizeMatching(raw));
      assert.deepEqual(singleConfirmResult({ invoice: { documentNo: 'F' } }).ok[0].matching, []);
      assert.deepEqual(singleConfirmResult({ matching: 'garbage' }).ok[0].matching, []);
    });
  });
});
