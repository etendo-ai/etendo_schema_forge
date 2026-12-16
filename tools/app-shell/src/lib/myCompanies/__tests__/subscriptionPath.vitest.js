// @covers tools/app-shell/src/lib/myCompanies/subscriptionPath.js
import { describe, expect, it } from 'vitest';

import { MY_COMPANIES_PATH, subscriptionPath } from '../subscriptionPath.js';

// ETP-6060 — where "see / manage the subscription" leads: "Mis empresas" (unconditional since
// ETP-6731 retired the my-companies-page flag).
describe('subscriptionPath', () => {
  it("opens the company's row on My companies", () => {
    expect(subscriptionPath('CLIENT 1')).toBe('/companies?subscription=CLIENT+1');
  });

  it('names the CTA that opened the page, for the visit attribution', () => {
    expect(subscriptionPath('C1', 'billing_banner'))
      .toBe('/companies?subscription=C1&from=billing_banner');
  });

  it('opens My companies folded when no company is known', () => {
    expect(subscriptionPath(null)).toBe(MY_COMPANIES_PATH);
    expect(subscriptionPath(null, 'blocked_screen')).toBe('/companies?from=blocked_screen');
  });
});
