// @covers tools/app-shell/src/lib/marketing/hubspot.js
const support = vi.hoisted(() => ({ active: false }));

vi.mock('../../supportSession.js', () => ({
  getSupportSessionState: () => ({ status: support.active ? 'support' : 'none' }),
  isSupportModeActive: (current) => current?.status === 'support',
}));

import { forgetHubSpotVisitor, identifyHubSpotVisitor } from '../hubspot.js';

/**
 * ETP-6736 — the signed-in account is identified to HubSpot's tracking code, so the visits of a
 * browser other than the sign-up's land on the contact.
 */
describe('identifyHubSpotVisitor', () => {
  function productionWindow({ path = '/onboarding', search = '?loginToken=secret-token' } = {}) {
    const win = { __etendoGtmInstalled: true, location: { pathname: path, search } };
    const consent = (analytics) => {
      for (const [command, callback] of win._hsp) {
        if (command === 'addPrivacyConsentListener') callback({ categories: { analytics } });
      }
    };
    return { win, consent };
  }

  beforeEach(() => {
    support.active = false;
    forgetHubSpotVisitor();
  });

  it('identifies the account and tracks a page view once the visitor accepts analytics', () => {
    const { win, consent } = productionWindow();
    expect(identifyHubSpotVisitor(' Ana@Example.COM ', win)).toBe(true);
    expect(win._hsq).toBeUndefined();

    consent(true);
    expect(win._hsq).toEqual([
      ['identify', { email: 'ana@example.com' }],
      ['setPath', '/onboarding'],
      ['trackPageView'],
    ]);
  });

  it('never sends the query string, which may hold a login link token', () => {
    const { win, consent } = productionWindow();
    identifyHubSpotVisitor('ana@example.com', win);
    consent(true);
    expect(JSON.stringify(win._hsq)).not.toContain('secret-token');
  });

  it('sends nothing while the visitor refuses analytics, and only once after accepting', () => {
    const { win, consent } = productionWindow();
    identifyHubSpotVisitor('ana@example.com', win);
    consent(false);
    expect(win._hsq).toBeUndefined();
    consent(true);
    consent(true);
    expect(win._hsq.filter(([command]) => command === 'identify')).toHaveLength(1);
  });

  it('does nothing where GTM did not load (another host, a portal page)', () => {
    const win = { location: { pathname: '/' } };
    expect(identifyHubSpotVisitor('ana@example.com', win)).toBe(false);
    expect(win._hsp).toBeUndefined();
    expect(win._hsq).toBeUndefined();
  });

  it('does nothing in a support session, even one that starts after the identification', () => {
    support.active = true;
    const first = productionWindow();
    expect(identifyHubSpotVisitor('ana@example.com', first.win)).toBe(false);

    support.active = false;
    const second = productionWindow();
    identifyHubSpotVisitor('ana@example.com', second.win);
    support.active = true;
    second.consent(true);
    expect(second.win._hsq).toBeUndefined();
  });

  it('ignores a missing or malformed address', () => {
    const { win } = productionWindow();
    expect(identifyHubSpotVisitor(undefined, win)).toBe(false);
    expect(identifyHubSpotVisitor('not-an-email', win)).toBe(false);
    expect(identifyHubSpotVisitor('ana@bob@example.com', win)).toBe(false);
    expect(identifyHubSpotVisitor('@example.com', win)).toBe(false);
    expect(identifyHubSpotVisitor('ana@example', win)).toBe(false);
    expect(identifyHubSpotVisitor('ana@.com', win)).toBe(false);
    expect(identifyHubSpotVisitor('ana@example.', win)).toBe(false);
    expect(identifyHubSpotVisitor('ana maria@example.com', win)).toBe(false);
    expect(win._hsp).toBeUndefined();
  });

  it('identifies an address once per page load, and again after a sign-out', () => {
    const { win, consent } = productionWindow();
    expect(identifyHubSpotVisitor('ana@example.com', win)).toBe(true);
    expect(identifyHubSpotVisitor('ANA@example.com', win)).toBe(false);

    forgetHubSpotVisitor();
    expect(identifyHubSpotVisitor('ana@example.com', win)).toBe(true);
    consent(true);
    expect(win._hsq.filter(([command]) => command === 'identify')).toHaveLength(1);
  });

  it('a sign-out before the consent leaves the previous account unidentified', () => {
    const { win, consent } = productionWindow();
    identifyHubSpotVisitor('ana@example.com', win);
    forgetHubSpotVisitor();
    identifyHubSpotVisitor('bob@example.com', win);
    consent(true);
    expect(win._hsq.filter(([command]) => command === 'identify')).toEqual([
      ['identify', { email: 'bob@example.com' }],
    ]);
  });
});
