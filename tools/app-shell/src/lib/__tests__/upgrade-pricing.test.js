// @covers tools/app-shell/src/lib/upgrade/pricing.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SALES_CONTACT_URL,
  catalogFreeTrialDays,
  firstChargeSummary,
  monthlyCounterpart,
  planFromDeepLink,
  toCalendarDay,
  yearlySavedMonths,
  yearlySavingsMonths,
} from '../upgrade/pricing.js';

// GT-69 — the commercial reading of the plan catalog, as etendo.ai/precios states it.

const CORE = { planKey: 'core', name: 'Core', displayPrice: '25.0000', currency: 'EUR', billingInterval: 'month', freeTrialDays: 30 };
const CORE_ANNUAL = { ...CORE, planKey: 'core-annual', displayPrice: '250.0000', billingInterval: 'year', freeTrialDays: 0 };
const PRO = { ...CORE, planKey: 'pro', name: 'Pro', displayPrice: '45.0000' };
const PRO_ANNUAL = { ...PRO, planKey: 'pro-annual', displayPrice: '450.0000', billingInterval: 'year', freeTrialDays: 0 };
const CATALOG = [CORE, PRO, CORE_ANNUAL, PRO_ANNUAL];

describe('monthlyCounterpart / yearlySavedMonths', () => {
  it('pairs a yearly plan with the monthly plan of the same name and currency', () => {
    assert.equal(monthlyCounterpart(CATALOG, PRO_ANNUAL), PRO);
    assert.equal(monthlyCounterpart(CATALOG, { ...PRO_ANNUAL, currency: 'USD' }), null);
    assert.equal(monthlyCounterpart(CATALOG, { ...PRO_ANNUAL, name: 'Other' }), null);
  });

  it('counts the whole months a yearly plan saves ("pay 10, get 12")', () => {
    assert.equal(yearlySavedMonths(CATALOG, PRO_ANNUAL), 2);
    assert.equal(yearlySavedMonths(CATALOG, CORE_ANNUAL), 2);
  });

  it('states no saving for a monthly plan, an unpaired one, or one that saves nothing', () => {
    assert.equal(yearlySavedMonths(CATALOG, PRO), null);
    assert.equal(yearlySavedMonths([PRO_ANNUAL], PRO_ANNUAL), null);
    const savesNothing = { ...PRO_ANNUAL, displayPrice: '540' };
    assert.equal(yearlySavedMonths([PRO, savesNothing], savesNothing), null);
    assert.equal(yearlySavedMonths([{ ...PRO, displayPrice: 'n/a' }, PRO_ANNUAL], PRO_ANNUAL), null);
  });
});

describe('yearlySavingsMonths', () => {
  it('answers the saving every yearly plan agrees on', () => {
    assert.equal(yearlySavingsMonths(CATALOG), 2);
  });

  it('answers nothing when the yearly plans disagree, or there are none', () => {
    assert.equal(yearlySavingsMonths([CORE, PRO, CORE_ANNUAL, { ...PRO_ANNUAL, displayPrice: '400' }]), null);
    assert.equal(yearlySavingsMonths([CORE, PRO]), null);
    assert.equal(yearlySavingsMonths(undefined), null);
  });
});

describe('catalogFreeTrialDays', () => {
  it('reads the monthly trial the catalog offers this account', () => {
    assert.equal(catalogFreeTrialDays(CATALOG), 30);
    assert.equal(catalogFreeTrialDays([{ ...CORE, freeTrialDays: 0 }, CORE_ANNUAL]), 0);
    assert.equal(catalogFreeTrialDays([CORE_ANNUAL]), 0);
  });
});

describe('firstChargeSummary', () => {
  const TODAY = new Date(2026, 10, 27, 23, 30);

  it('charges nothing today and the monthly price when the free trial ends', () => {
    assert.deepEqual(firstChargeSummary(PRO, TODAY), {
      todayAmount: '0', firstChargeAmount: '45.0000', firstChargeDay: '2026-12-27', trialDays: 30,
    });
  });

  it('charges a yearly plan, or a monthly one without a trial, in full today', () => {
    assert.deepEqual(firstChargeSummary(PRO_ANNUAL, TODAY), {
      todayAmount: '450.0000', firstChargeAmount: '450.0000', firstChargeDay: '2026-11-27', trialDays: 0,
    });
    assert.equal(firstChargeSummary({ ...PRO, freeTrialDays: 0 }, TODAY).todayAmount, '45.0000');
  });

  it('ignores a trial on a yearly plan, which the checkout never grants', () => {
    assert.equal(firstChargeSummary({ ...PRO_ANNUAL, freeTrialDays: 30 }, TODAY).trialDays, 0);
  });

  it('answers nothing without a plan', () => {
    assert.equal(firstChargeSummary(null, TODAY), null);
  });
});

describe('toCalendarDay', () => {
  it('writes the LOCAL calendar day, zero-padded', () => {
    assert.equal(toCalendarDay(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  });
});

describe('planFromDeepLink', () => {
  it('resolves only a key the catalog sells', () => {
    assert.equal(planFromDeepLink(CATALOG, 'pro-annual'), PRO_ANNUAL);
    assert.equal(planFromDeepLink(CATALOG, ' pro '), PRO);
    assert.equal(planFromDeepLink(CATALOG, 'retired'), null);
    assert.equal(planFromDeepLink(CATALOG, null), null);
    assert.equal(planFromDeepLink(undefined, 'pro'), null);
  });
});

describe('SALES_CONTACT_URL', () => {
  it('tags the request as coming from the product trial and carries no personal data', () => {
    const url = new URL(SALES_CONTACT_URL);
    assert.equal(url.searchParams.get('utm_source'), 'etendo_app');
    assert.equal(url.searchParams.get('utm_campaign'), 'prueba_producto');
    assert.equal(url.searchParams.has('email'), false);
  });
});
