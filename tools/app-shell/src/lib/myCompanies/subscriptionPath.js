export const MY_COMPANIES_PATH = '/companies';
/** Query parameter that unfolds one owned company's subscription on "Mis empresas". */
export const SUBSCRIPTION_QUERY_PARAM = 'subscription';
/** Query parameter naming the CTA that opened "Mis empresas", for `my_companies_viewed.source`. */
export const FROM_QUERY_PARAM = 'from';

/**
 * ETP-6060 — where "see / manage the subscription" leads: each owned company's subscription lives
 * on "Mis empresas", so the link opens that page with the company's row unfolded. `from` names the
 * CTA (a `MY_COMPANIES_SOURCES` value) so the visit is attributed to it. Unconditional since
 * ETP-6731 retired the `my-companies-page` flag; before, the flag-off destination was `/account`.
 */
export function subscriptionPath(clientId, from = null) {
  const query = new URLSearchParams();
  if (clientId) query.set(SUBSCRIPTION_QUERY_PARAM, clientId);
  if (from) query.set(FROM_QUERY_PARAM, from);
  const search = query.toString();
  return search ? `${MY_COMPANIES_PATH}?${search}` : MY_COMPANIES_PATH;
}
