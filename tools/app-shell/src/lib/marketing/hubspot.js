/**
 * ETP-6736 — tells HubSpot's tracking code which contact is signed in, so the visits of this
 * browser land on the contact instead of an anonymous visitor.
 *
 * The sign-up sends the `hubspotutk` cookie of the browser it ran in (ETP-6363), and that is the
 * only browser HubSpot ties to the contact. Whoever opens the "environment ready" mail on another
 * device or browser, or signs in there with a password, stays anonymous: the mail is sent by our
 * backend, so its link carries no HubSpot tracking parameters. HubSpot's own answer is the
 * `identify` call of its tracking code, which ties the current browser to the contact with the
 * given address; it is sent with the next tracking request, so a `trackPageView` follows it.
 *
 * Rules, all enforced here:
 *   - only where GTM loaded (the production host, never a portal page), since GTM is what loads
 *     HubSpot's tracking code, and never in a support session, even one started after the page
 *     loaded: the browser is the support agent's, not the customer's;
 *   - only after the visitor accepts the Analytics category of the cookie banner, and the address
 *     goes only to HubSpot: never to the dataLayer, Google Analytics or Mixpanel (see dataLayer.js);
 *   - once per address and page load.
 */

import { isGtmInstalled } from './gtm.js';
import { onAnalyticsConsent } from './consent.js';
import { getSupportSessionState, isSupportModeActive } from '../supportSession.js';

function inSupportSession() {
  try {
    return isSupportModeActive(getSupportSessionState());
  } catch {
    return true;
  }
}

/**
 * A plain shape check: one `@` with something before it, and a dot inside the domain.
 * Index arithmetic instead of a regex, so the check stays linear on any input.
 */
function looksLikeEmail(address) {
  const at = address.indexOf('@');
  if (at < 1 || at !== address.lastIndexOf('@') || /\s/.test(address)) return false;
  const dot = address.lastIndexOf('.');
  return dot > at + 1 && dot < address.length - 1;
}

let identifiedEmail = null;
let stopListening = null;

/**
 * Identifies the signed-in account to HubSpot once the visitor accepts analytics cookies.
 *
 * @param {string} email the account's address
 * @param {Window} [win] the browser's, by default
 * @returns {boolean} whether the identification was scheduled
 */
export function identifyHubSpotVisitor(email, win = globalThis.window) {
  const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!win || !isGtmInstalled(win) || inSupportSession() || !looksLikeEmail(address) || address === identifiedEmail) {
    return false;
  }
  forgetHubSpotVisitor();
  identifiedEmail = address;
  let sent = false;
  stopListening = onAnalyticsConsent((granted) => {
    if (!granted || sent || identifiedEmail !== address || inSupportSession()) return;
    sent = true;
    try {
      win._hsq = win._hsq || [];
      win._hsq.push(['identify', { email: address }]);
      // The path only: the query string may hold a login link or invitation token.
      win._hsq.push(['setPath', win.location?.pathname || '/']);
      win._hsq.push(['trackPageView']);
    } catch {
      // Attribution must never break the sign-in.
    }
  }, win);
  return true;
}

/** Forgets the identified account (sign-out), so the next one of this tab is identified too. */
export function forgetHubSpotVisitor() {
  if (stopListening) stopListening();
  stopListening = null;
  identifiedEmail = null;
}
