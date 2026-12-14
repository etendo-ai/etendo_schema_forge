/**
 * GT-69 — the commercial reading of the plan catalog (`GET /sws/go/plans`), shared by the plan
 * chooser of the trial-expired screen and the /upgrade checkout. Pure: no React, no fetch, so
 * plain `node --test` can load it.
 *
 * The catalog sells one row per price: a "Pro" monthly row and a "Pro" yearly row are two plans
 * with their own `planKey`. The storefront (etendo.ai/precios) pairs them by name to show the
 * yearly saving, so this module pairs them the same way and never invents a price the catalog
 * does not state.
 */

/** Links of the plan chooser's header. External ones open in a new tab. */
export const PRICING_LINKS = [
  { key: 'features', labelKey: 'upgradeHeaderFeatures', href: 'https://etendo.ai/producto/' },
  { key: 'faq', labelKey: 'upgradeHeaderPricingFaq', href: 'https://etendo.ai/precios/#faq' },
  { key: 'help', labelKey: 'upgradeHeaderHelp', href: 'https://help.etendo.ai/' },
];

/**
 * "Talk to sales" (Enterprise and the header). Until GT-71 decides where an in-app Enterprise
 * request lands in HubSpot, it is the storefront's booking page, tagged with UTM parameters so
 * Growth tells a request from the product trial apart from a pre-account demo. No personal data
 * travels in the URL.
 */
export const SALES_CONTACT_URL = 'https://etendo.ai/agendar-demo/'
  + '?utm_source=etendo_app&utm_medium=plan_selection&utm_campaign=prueba_producto';

/** The months in a year, the unit every yearly saving is stated in. */
const MONTHS_PER_YEAR = 12;

function priceOf(plan) {
  const value = Number(plan?.displayPrice);
  return Number.isFinite(value) ? value : NaN;
}

/** The monthly plan sold under the same name as `plan`, or null. */
export function monthlyCounterpart(plans, plan) {
  if (!plan || !Array.isArray(plans)) return null;
  return plans.find(candidate => candidate?.billingInterval === 'month'
    && candidate.name === plan.name
    && candidate.currency === plan.currency) || null;
}

/**
 * The whole months a yearly plan saves against twelve monthly payments of its monthly
 * counterpart ("pay 10, get 12" saves 2), or null when it has no counterpart, either price is
 * unreadable or it saves nothing.
 */
export function yearlySavedMonths(plans, plan) {
  if (plan?.billingInterval !== 'year') return null;
  const monthly = priceOf(monthlyCounterpart(plans, plan));
  const yearly = priceOf(plan);
  if (Number.isNaN(monthly) || monthly <= 0 || Number.isNaN(yearly)) return null;
  const saved = Math.round(MONTHS_PER_YEAR - yearly / monthly);
  return saved > 0 ? saved : null;
}

/**
 * The months every yearly plan of the catalog saves, when they all agree on one whole number.
 * Null when they disagree, do not pair up or save nothing: a banner then stays hidden rather than
 * state a saving the catalog does not back.
 */
export function yearlySavingsMonths(plans) {
  const yearlyPlans = (Array.isArray(plans) ? plans : []).filter(p => p?.billingInterval === 'year');
  if (yearlyPlans.length === 0) return null;
  const savings = new Set(yearlyPlans.map(plan => yearlySavedMonths(plans, plan)));
  const [months] = savings;
  return savings.size === 1 && months ? months : null;
}

/** Whether any monthly plan of the catalog starts with a free trial for this account. */
export function catalogFreeTrialDays(plans) {
  const days = (Array.isArray(plans) ? plans : [])
    .filter(plan => plan?.billingInterval === 'month')
    .map(plan => Number(plan.freeTrialDays) || 0);
  return days.length > 0 ? Math.max(...days) : 0;
}

function pad(value) {
  return String(value).padStart(2, '0');
}

/** A local calendar day as `yyyy-MM-dd`, the form `formatCalendarDate` reads. */
export function toCalendarDay(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * What the Payment step promises for `plan`, bought on `today`:
 *   - a monthly plan with a free trial: nothing today, the first monthly charge when the trial
 *     ends (`HostedCheckoutService` sends `trial_period_days`, counted in whole days);
 *   - any other plan: its full price today.
 * Amounts are the catalog's own strings (sin IVA), never recomputed.
 */
export function firstChargeSummary(plan, today = new Date()) {
  if (!plan) return null;
  const trialDays = plan.billingInterval === 'month' ? Number(plan.freeTrialDays) || 0 : 0;
  if (trialDays > 0) {
    const firstCharge = new Date(today.getFullYear(), today.getMonth(), today.getDate() + trialDays);
    return {
      todayAmount: '0',
      firstChargeAmount: plan.displayPrice,
      firstChargeDay: toCalendarDay(firstCharge),
      trialDays,
    };
  }
  return {
    todayAmount: plan.displayPrice,
    firstChargeAmount: plan.displayPrice,
    firstChargeDay: toCalendarDay(today),
    trialDays: 0,
  };
}

/**
 * The catalog plan a deep link (`/upgrade?plan=<key>`) names, or null when the catalog does not
 * sell it any more — the checkout then opens on the Plan step as usual.
 */
export function planFromDeepLink(plans, planKey) {
  const wanted = String(planKey ?? '').trim();
  if (!wanted || !Array.isArray(plans)) return null;
  return plans.find(plan => plan?.planKey === wanted) || null;
}
