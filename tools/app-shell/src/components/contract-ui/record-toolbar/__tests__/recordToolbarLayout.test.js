// @covers tools/app-shell/src/components/contract-ui/record-toolbar/recordToolbarLayout.js
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { computeRecordToolbarLayout, overflowCandidates } from '../recordToolbarLayout.js';

const action = (id, kind, beforeKebab, width = 40) => ({ id, kind, beforeKebab, width });

// Sales invoice, completed: utility icons left of ⋮; Save, the primary and the payment indicator
// right of it (Figma 1280 frame).
const INVOICE_ACTIONS = [
  action('documentPreview', 'secondary', true),
  action('copyLink', 'secondary', true),
  action('clone', 'secondary', true),
  action('sendEmail', 'secondary', true),
  action('save', 'secondary', false, 100),
  action('followUpDocument', 'primary', false, 140),
  action('paymentStatus', 'indicator', false, 170),
];

describe('overflowCandidates', () => {
  it('moves secondaries left of the kebab first, then the rest, each right to left', () => {
    assert.deepEqual(overflowCandidates(INVOICE_ACTIONS).map((a) => a.id),
      ['sendEmail', 'clone', 'copyLink', 'documentPreview', 'save']);
  });
});

describe('computeRecordToolbarLayout', () => {
  it('caps primary + secondary buttons at 4 at the breakpoint; indicator and kebab do not count', () => {
    const { hiddenActions } = computeRecordToolbarLayout({ rowWidth: 0, actions: INVOICE_ACTIONS, capActive: true });
    // 6 buttons → 2 move; kept in page order in the result.
    assert.deepEqual(hiddenActions, ['clone', 'sendEmail']);
  });

  it('caps buttons at 5 above the breakpoint and ignores the width there', () => {
    const { hiddenActions } = computeRecordToolbarLayout({ rowWidth: 300, actions: INVOICE_ACTIONS, capActive: false });
    // 6 buttons → 1 moves (the rightmost secondary left of the kebab); no width safety net.
    assert.deepEqual(hiddenActions, ['sendEmail']);
  });

  it('moves nothing above the breakpoint when 5 buttons or fewer', () => {
    const actions = INVOICE_ACTIONS.filter((a) => a.id !== 'sendEmail');
    assert.deepEqual(computeRecordToolbarLayout({ rowWidth: 300, actions, capActive: false }).hiddenActions, []);
  });

  it('moves more secondaries when the capped toolbar still does not fit, never the primary', () => {
    const { hiddenActions } = computeRecordToolbarLayout({
      rowWidth: 700, leftFixed: [80], badges: [{ id: 'b1', width: 100 }], actions: INVOICE_ACTIONS, capActive: true,
    });
    assert.ok(!hiddenActions.includes('followUpDocument') && !hiddenActions.includes('paymentStatus'));
    assert.deepEqual(hiddenActions, ['documentPreview', 'copyLink', 'clone', 'sendEmail']);
  });

  it('keeps every badge when they fit and collapses all but the first two when they do not', () => {
    const badges = [1, 2, 3, 4].map((n) => ({ id: `b${n}`, width: 100 }));
    const fits = computeRecordToolbarLayout({ rowWidth: 2000, leftFixed: [80], badges, plusPillWidth: 40 });
    assert.deepEqual(fits.hiddenBadges, []);
    const tight = computeRecordToolbarLayout({ rowWidth: 500, leftFixed: [80], badges, plusPillWidth: 40, rightFixed: [100] });
    assert.deepEqual(tight.hiddenBadges, ['b3', 'b4']);
  });

  it('changes nothing when the geometry is unknown and the cap is off (jsdom)', () => {
    const actions = INVOICE_ACTIONS.filter((a) => a.id !== 'sendEmail');
    const result = computeRecordToolbarLayout({ rowWidth: 0, actions, badges: [{ id: 'a', width: 0 }] });
    assert.deepEqual(result, { hiddenActions: [], hiddenBadges: [] });
  });
});

describe('computeRecordToolbarLayout minBadges (phone)', () => {
  const badges = [1, 2, 3].map((n) => ({ id: `b${n}`, width: 100 }));

  it('collapses every badge after the first when minBadges is 1 and they do not fit', () => {
    const tight = computeRecordToolbarLayout({
      rowWidth: 300, leftFixed: [80], badges, plusPillWidth: 40, rightFixed: [100], minBadges: 1,
    });
    assert.deepEqual(tight.hiddenBadges, ['b2', 'b3']);
  });

  it('keeps the default of two visible badges when minBadges is omitted', () => {
    const tight = computeRecordToolbarLayout({
      rowWidth: 300, leftFixed: [80], badges, plusPillWidth: 40, rightFixed: [100],
    });
    assert.deepEqual(tight.hiddenBadges, ['b3']);
  });
});

