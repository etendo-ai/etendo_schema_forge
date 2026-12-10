import { useState } from 'react';
import { ArrowUpRightIcon, CheckCircleIcon, CheckIcon, CircleNotchIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { getStoredLocale } from '@/i18n';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { formatCurrency, formatGroupedNumber } from '@/lib/formatCurrency.js';
import { formatCalendarDate } from '@/lib/dateOnly.js';
import { quotaResourceLabel, quotaUnitLabel } from '@/lib/planQuotas.js';
import {
  PRICING_LINKS,
  SALES_CONTACT_URL,
  catalogFreeTrialDays,
  firstChargeSummary,
  monthlyCounterpart,
  yearlySavedMonths,
  yearlySavingsMonths,
} from '@/lib/upgrade/pricing.js';

/**
 * The plan chooser (ETP-5049, redesigned for GT-69 after etendo.ai/precios). Shared by the
 * trial-expired screen (AppLayout's BlockedAccessScreen) and the Plan step of /upgrade, so the
 * buyer sees the same plans, prices and promotion wherever the offer appears.
 *
 * Everything a card says about a plan comes from the catalog (`GET /sws/go/plans`). Only what
 * every plan shares (all functions, MCP, the perks under the plans) and the Enterprise block are
 * fixed copy.
 */

/** GT-69 design — the lime call to action of the plan cards. */
const PLAN_CTA_CLASSES =
  'rounded-full bg-accent-highlight text-accent-highlight-foreground hover:bg-accent-highlight/85';

/** Billing interval as the catalog spells it, mapped to the i18n key that phrases the price. */
const PRICE_LABEL_KEYS = { month: 'upgradePlanPriceMonthly', year: 'upgradePlanPriceYearly' };

/** Billing interval as the catalog spells it, mapped to the i18n key of its toggle option. */
const INTERVAL_LABEL_KEYS = { month: 'upgradePlanIntervalMonthly', year: 'upgradePlanIntervalYearly' };

/**
 * The selected toggle option's colours (GT-69 design: the active option in ink, the other on the
 * card). Kept per interval so a later design can tell them apart again. Semantic tokens only.
 */
const INTERVAL_ACTIVE_CLASSES = {
  month: 'bg-foreground text-background',
  year: 'bg-foreground text-background',
};

/** Catalog `highlight` value to the i18n key of its badge; anything else shows no badge. */
const HIGHLIGHT_LABEL_KEYS = { popular: 'upgradePlanHighlightPopular', recommended: 'upgradePlanHighlightRecommended' };

/**
 * Formats a catalog plan's price for display.
 *
 * `formatCurrency` is the canonical formatter (see CLAUDE.md § Currency & Amount Formatting): a
 * hand-rolled `Intl.NumberFormat`/`toLocaleString` here would pin a locale and silently drop the
 * thousands separator. The server sends the amount as a STRING so no float rounding happens in
 * transit; `formatCurrency` coerces it.
 */
export function formatPlanPrice(ui, plan) {
  const amount = formatCurrency(plan?.currency, plan?.displayPrice);
  const key = PRICE_LABEL_KEYS[plan?.billingInterval];
  // An interval the catalog grows later renders as the bare amount rather than as a wrong
  // "per month" — an unknown cadence must not be asserted.
  return key ? ui(key, { amount }) : amount;
}

/**
 * A plan amount as the storefront writes it: whole amounts without decimals ("11 €"), anything
 * else with two ("9,17 €"). Still `formatCurrency`, only the fraction digits change.
 */
export function formatPlanAmount(currency, value) {
  const whole = Number.isInteger(Number(value));
  return formatCurrency(currency, value, whole
    ? { minimumFractionDigits: 0, maximumFractionDigits: 0 }
    : undefined);
}

/** Resources whose quota counts both sides of the business (GT-69 design: "venta y compra"). */
const BOTH_SIDES_RESOURCES = new Set(['SALES_INVOICES']);

/**
 * The feature list of a plan card, in the order of the GT-69 design: the seats, the quotas as the
 * catalog states them (an amount per subscription year), what every plan includes, and API access
 * where the plan carries it. A plan with no quotas is unlimited, so it simply lists no amounts.
 * What is the same for every plan and is not a product feature (Verifactu, no commitment...) is
 * not repeated per card: it sits once under the plans ({@link PlanPerks}).
 */
export function planFeatures(ui, plan) {
  const quotas = Array.isArray(plan.quotas) ? plan.quotas : [];
  const amount = quota => formatGroupedNumber(quota.includedQty);
  const features = quotas.filter(quota => quota.kind === 'seats').map(quota => ({
    key: `quota-${quota.resourceKey}`,
    label: ui(Number(quota.includedQty) === 1 ? 'upgradePlanFeatureSeatsOne' : 'upgradePlanFeatureSeats',
      { amount: amount(quota) }),
  }));
  quotas.filter(quota => quota.kind !== 'seats').forEach(quota => features.push({
    key: `quota-${quota.resourceKey}`,
    label: ui('upgradePlanFeaturePerYear', {
      amount: amount(quota), unit: quotaUnitLabel(quota, ui) || quotaResourceLabel(quota, ui),
    }),
    detail: BOTH_SIDES_RESOURCES.has(quota.resourceKey) ? ui('upgradePlanFeatureInvoicesBothSides') : null,
  }));
  features.push({ key: 'all', label: ui('upgradePlanFeatureAllFeatures') });
  features.push({ key: 'mcp', label: ui('upgradePlanFeatureMcp') });
  if (plan.includesApi) features.push({ key: 'api', label: ui('upgradePlanFeatureApi') });
  return features;
}

/**
 * The first-charge line of a monthly card with a free trial: "Primer mes gratis · Primer cobro el
 * 18/12/2026." — the same date the Payment step promises (`firstChargeSummary`).
 */
function trialChargeNote(ui, plan) {
  const summary = plan.billingInterval === 'month' ? firstChargeSummary(plan) : null;
  if (!summary?.trialDays) return null;
  return ui('upgradePlanFirstChargeNote', {
    date: formatCalendarDate(summary.firstChargeDay, getStoredLocale(),
      { day: '2-digit', month: '2-digit', year: 'numeric' }),
  });
}

/**
 * One purchasable plan, as the GT-69 design draws it: name and badge, the price, the price note,
 * the lime "Elegir <plan>" button, the first-charge line, then the features.
 *
 * A yearly plan leads with its monthly equivalent, with its monthly counterpart's price struck
 * through above it and the months it saves ("Pay 10 months, get 12"), and states the single
 * yearly payment below — as the storefront does. A monthly plan leads with its monthly price.
 *
 * The card holds a plan KEY only. The provider price behind it never reaches the browser; the
 * checkout resolves it server-side from the key.
 */
export function PlanCard({ plan, plans = [], selected, onSelect, ui, disabled = false }) {
  const recommended = plan.highlight === 'recommended';
  const highlightKey = HIGHLIGHT_LABEL_KEYS[plan.highlight];
  const yearly = plan.billingInterval === 'year';
  const headline = yearly
    ? formatCurrency(plan.currency, Number(plan.displayPrice) / 12)
    : formatPlanAmount(plan.currency, plan.displayPrice);
  const monthly = yearly ? monthlyCounterpart(plans, plan) : null;
  const savedMonths = yearly ? yearlySavedMonths(plans, plan) : null;
  const chargeNote = trialChargeNote(ui, plan);
  const muted = recommended ? 'text-background/70' : 'text-muted-foreground';
  const ring = selected ? 'ring-2 ring-primary ring-offset-2 ring-offset-page-bg' : '';
  const highlightBadge = recommended
    ? 'bg-background/15 text-accent-highlight hover:bg-background/15'
    : 'bg-accent-highlight text-accent-highlight-foreground hover:bg-accent-highlight';
  return (
    <Card
      className={`relative flex w-full flex-col rounded-2xl border-0 shadow-none ${ring} ${recommended ? 'bg-foreground text-background' : 'bg-card'}`}
      data-selected={selected ? 'true' : 'false'}
      data-highlight={plan.highlight || undefined}
      data-testid={`upgrade-plan-card-${plan.planKey}`}
    >
      <CardHeader className="space-y-5 p-5" data-testid="CardHeader__58bad7">
        {/* Fixed height: a badge must not push this card's price below its neighbours'. */}
        <div className="flex h-7 items-center justify-between gap-3">
          <CardTitle className="text-xl font-normal leading-7" data-testid="upgrade-plan-name">{plan.name}</CardTitle>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
            {highlightKey && (
              <Badge className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${highlightBadge}`}
                data-testid="upgrade-plan-highlight">
                {ui(highlightKey)}
              </Badge>
            )}
            {selected && (
              <Badge variant="secondary" data-testid="upgrade-plan-selected-badge">
                {ui('upgradePlanSelectedBadge')}
              </Badge>
            )}
          </div>
        </div>
        <div>
          {monthly && savedMonths && (
            <p className={`text-base ${muted}`} data-testid="upgrade-plan-price-struck">
              <s>{formatPlanAmount(monthly.currency, monthly.displayPrice)}</s>
              <span>{ui('upgradePlanPerMonthSuffix')}</span>
            </p>
          )}
          <p className="text-4xl font-normal tracking-tight" data-testid="upgrade-plan-price">
            {headline}
            {yearly && <span className={`text-base font-normal ${muted}`}>{ui('upgradePlanPerMonthSuffix')}</span>}
          </p>
          {/* An interval the catalog grows later gets no note rather than a wrong "monthly". */}
          {(yearly || plan.billingInterval === 'month') && (
            <p className={`mt-2 text-[11px] ${muted}`} data-testid="upgrade-plan-price-note">
              {yearly
                ? ui('upgradePlanYearlyNote', { amount: formatPlanAmount(plan.currency, plan.displayPrice) })
                : ui('upgradePlanMonthlyNote')}
            </p>
          )}
          {savedMonths && (
            <p className={`mt-1 text-xs font-semibold ${recommended ? 'text-accent-highlight' : 'text-primary'}`}
              data-testid="upgrade-plan-yearly-saving">
              {ui('upgradePlanYearlySaving', { paid: 12 - savedMonths })}
            </p>
          )}
        </div>
        <div className="space-y-3">
          <Button
            type="button"
            className={`w-full ${PLAN_CTA_CLASSES}`}
            aria-pressed={selected}
            disabled={disabled}
            onClick={onSelect}
            data-testid="upgrade-plan-select"
          >
            {ui('upgradePlanChoose', { plan: plan.name })}
          </Button>
          {chargeNote && (
            <p className={`text-[11px] ${muted}`} data-testid="upgrade-plan-charge-note">{chargeNote}</p>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex-1 p-5 pt-0" data-testid="CardContent__58bad7">
        <ul className="space-y-2.5 text-sm" data-testid="upgrade-plan-features">
          {planFeatures(ui, plan).map(feature => (
            <li key={feature.key} className="flex items-start gap-2" data-testid={`upgrade-plan-feature-${feature.key}`}>
              <CheckCircleIcon
                weight="fill"
                className={`mt-0.5 h-4 w-4 shrink-0 ${recommended ? 'text-background' : 'text-foreground'}`}
                data-testid="Check__58bad7" />
              <span>
                {feature.label}
                {feature.detail && <span className="block">{feature.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/**
 * GT-69 — Enterprise, apart from the four self-serve plans: it is not bought here, it is agreed
 * with sales. Opens the booking page in a new tab (see SALES_CONTACT_URL).
 *
 * `compact` is the slim version for the /upgrade header, beside the title: one row, smaller type,
 * so the header keeps the title's height.
 */
export function EnterprisePlanCard({ ui, onContactSales, compact = false, className = '' }) {
  const layout = compact
    ? 'flex-row items-center gap-3 rounded-xl border bg-card px-4 py-2'
    : 'flex-col items-start gap-4 rounded-2xl bg-muted px-6 py-5 md:flex-row md:items-center';
  return (
    <div className={`flex justify-between ${layout} ${className}`} data-testid="upgrade-plan-enterprise">
      <div>
        <p className={compact ? 'text-sm font-medium' : 'text-lg font-semibold'}>{ui('upgradePlanEnterpriseTitle')}</p>
        <p className={compact ? 'text-xs text-muted-foreground' : 'text-sm text-muted-foreground'}>{ui('upgradePlanEnterpriseBody')}</p>
      </div>
      <Button asChild size={compact ? 'sm' : 'default'} className="shrink-0 rounded-full px-6" data-testid="upgrade-plan-enterprise-cta">
        <a href={SALES_CONTACT_URL} target="_blank" rel="noopener noreferrer" onClick={() => onContactSales?.('enterprise')}>
          {ui('upgradePlanEnterpriseCta')}
        </a>
      </Button>
    </div>
  );
}

/** GT-69 — what every plan shares, once under the plans instead of on every card. */
const PLAN_PERK_KEYS = [
  'upgradePlanPerkNoCommitment',
  'upgradePlanFeatureVerifactu',
  'upgradePlanPerkSpanishSupport',
  'upgradePlanPerkOwnData',
];

export function PlanPerks({ ui }) {
  return (
    <ul className="flex flex-wrap justify-center gap-2" data-testid="upgrade-plan-perks">
      {PLAN_PERK_KEYS.map(key => (
        <li key={key}
          className="flex items-center gap-1.5 rounded-md bg-[hsl(var(--brand-lavender)/0.45)] px-3 py-1 text-xs font-medium"
          data-testid={`upgrade-plan-perk-${key}`}>
          <CheckIcon className="h-3.5 w-3.5" data-testid="Check__perk" />
          {ui(key)}
        </li>
      ))}
    </ul>
  );
}

/**
 * GT-69 — quick links back to the storefront (features, pricing FAQ, help, sales), so the buyer can
 * check what a plan includes and come back. All external, all in a new tab; the storefront pages
 * carry the "leaves the app" arrow, sales does not.
 */
export function PricingLinksNav({ ui, onContactSales, className = '' }) {
  const link = 'flex items-center gap-1 text-foreground/80 hover:text-foreground';
  return (
    <nav className={`flex flex-wrap items-center gap-x-6 gap-y-2 text-sm ${className}`}
      aria-label={ui('upgradeHeaderLinksLabel')} data-testid="upgrade-header-links">
      {PRICING_LINKS.map(item => (
        <a key={item.key} href={item.href} target="_blank" rel="noopener noreferrer" className={link}
          data-testid={`upgrade-header-link-${item.key}`}>
          {ui(item.labelKey)}
          <ArrowUpRightIcon className="h-3.5 w-3.5" aria-hidden="true" data-testid="ArrowUpRight__58bad7" />
        </a>
      ))}
      <a href={SALES_CONTACT_URL} target="_blank" rel="noopener noreferrer" className={link}
        onClick={() => onContactSales?.('header')}
        data-testid="upgrade-header-link-sales">
        {ui('upgradeHeaderSales')}
      </a>
    </nav>
  );
}

/**
 * The plan catalog's non-ready states, shared by the Plan step and the Payment summary so both
 * read the one state machine: 'loading' | 'ready' | 'unavailable' | 'no-session'. Renders nothing
 * once the catalog is ready with at least one plan — the caller shows the plans then.
 *
 * The catalog is the ONLY source of a plan key and of a price. There is no hardcoded fallback key
 * and no second quote source (the legacy `GET /sws/go/billing/offers` preview is gone, ETP-5049): a
 * guess here would be a purchase nobody reviewed, or a price the checkout does not charge.
 */
export function PlanCatalogStatus({ state, plans, onRetry, onSignInAgain, ui }) {
  if (state === 'ready' && plans.length > 0) return null;

  if (state === 'loading') {
    return (
      <p
        className="flex items-center gap-2 text-sm text-muted-foreground"
        data-testid="upgrade-plans-loading"
      >
        <CircleNotchIcon className="h-4 w-4 animate-spin" data-testid="Loader2__58bad7" />
        {ui('upgradePlansLoading')}
      </p>
    );
  }

  // A missing session is not an empty or unreadable catalog, and saying so would be misleading:
  // the accurate answer is that the session expired, and retrying the same request cannot help.
  let messageKey = 'upgradePlansEmpty';
  if (state === 'no-session') messageKey = 'upgradeSessionExpired';
  else if (state === 'unavailable') messageKey = 'upgradePlansUnavailable';

  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-md border p-3 text-sm"
      // Semantic status tokens, not palette literals — see
      // src/lib/__tests__/semanticThemeUsage.test.js.
      style={{
        background: 'var(--status-warning-bg)',
        color: 'var(--status-warning-fg)',
        borderColor: 'var(--status-warning-border)',
      }}
      data-testid={state === 'no-session' ? 'upgrade-plans-session-expired' : 'upgrade-plans-unavailable'}
    >
      <WarningCircleIcon className="mt-0.5 h-4 w-4 shrink-0" data-testid="CircleAlert__58bad7" />
      <div className="space-y-2">
        <p>{ui(messageKey)}</p>
        {state === 'unavailable' && onRetry && (
          <Button type="button" variant="outline" size="sm" onClick={onRetry} data-testid="upgrade-plans-retry">
            {ui('upgradePlansRetry')}
          </Button>
        )}
        {/* The message says "sign in again", so the state offers it — the same exit as
            AccountSettings' expired session (ETP-5049). */}
        {state === 'no-session' && onSignInAgain && (
          <Button type="button" variant="outline" size="sm" onClick={onSignInAgain} data-testid="upgrade-plans-sign-in-again">
            {ui('accountSignInAgain')}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * GT-69 — the promotion of the interval on show, stated where the plans are chosen and again on
 * the Payment step: the monthly plan's free first month (only while the catalog still offers this
 * account a trial) and the yearly plan's single payment of fewer months.
 */
function IntervalPromotion({ interval, plans, ui }) {
  const banner = 'flex flex-wrap items-center justify-center gap-3 rounded-xl bg-[hsl(var(--brand-lavender)/0.45)] px-4 py-2.5 text-sm';
  const pill = 'rounded-md bg-card px-3 py-1 text-xs font-medium text-foreground';
  if (interval === 'month') {
    const trialDays = catalogFreeTrialDays(plans);
    if (!trialDays) return null;
    return (
      <div className={banner} data-testid="upgrade-plan-monthly-promotion">
        <span className={pill}>{ui('upgradePlanMonthlyPromotionBadge')}</span>
        <span>{ui('upgradePlanMonthlyPromotion')}</span>
      </div>
    );
  }
  const savedMonths = interval === 'year' ? yearlySavingsMonths(plans) : null;
  if (!savedMonths) return null;
  return (
    <div className={banner} data-testid="upgrade-plan-yearly-banner">
      <span className={pill} data-testid="Badge__58bad7">
        {ui('upgradePlanYearlyBadge', { months: savedMonths })}
      </span>
      <span>{ui('upgradePlanYearlyPromotion', { paid: 12 - savedMonths, months: savedMonths })}</span>
    </div>
  );
}

/** The toggle option's label; the yearly one carries the months it saves ("Anual · 2 meses gratis"). */
function intervalLabel(ui, value, plans) {
  const key = INTERVAL_LABEL_KEYS[value];
  if (!key) return value;
  const savedMonths = value === 'year' ? yearlySavingsMonths(plans) : null;
  return savedMonths
    ? ui('upgradePlanIntervalYearlyWithSaving', { months: savedMonths })
    : ui(key);
}

/**
 * The plan chooser: one card per catalog plan of the billing interval picked in the
 * Monthly/Yearly toggle, then Enterprise apart. Choosing a card hands its key to `onSelect`.
 *
 * The toggle appears only when the catalog sells more than one interval, and opens on the interval
 * of the plan already chosen (a return from the next steps), monthly otherwise.
 */
export function PlanCatalog({
  state, plans, selectedPlanKey, onSelect, onRetry, onSignInAgain, onContactSales, ui,
  showEnterprise = true, disabled = false,
}) {
  // Known intervals in their natural order (monthly, yearly), any other after them.
  const rank = value => {
    const index = Object.keys(INTERVAL_LABEL_KEYS).indexOf(value);
    return index < 0 ? Number.MAX_SAFE_INTEGER : index;
  };
  const intervals = [...new Set(plans.map(plan => plan.billingInterval || ''))]
    .sort((a, b) => rank(a) - rank(b));
  const selectedInterval = plans.find(plan => plan.planKey === selectedPlanKey)?.billingInterval;
  const [pickedInterval, setPickedInterval] = useState(null);
  let interval = pickedInterval;
  if (!intervals.includes(interval)) {
    interval = intervals.includes(selectedInterval) ? selectedInterval : intervals[0];
  }

  if (state !== 'ready' || plans.length === 0) {
    return (
      <PlanCatalogStatus
        state={state}
        plans={plans}
        onRetry={onRetry}
        onSignInAgain={onSignInAgain}
        ui={ui}
        data-testid="PlanCatalogStatus__58bad7" />
    );
  }
  const shown = plans.filter(plan => (plan.billingInterval || '') === interval);
  // One card does not stretch across a wide grid: it keeps a card's width.
  const columns = { 1: 'max-w-md', 2: 'md:grid-cols-2', 3: 'md:grid-cols-3' }[shown.length]
    || 'sm:grid-cols-2 lg:grid-cols-4';
  return (
    <div className="space-y-4">
      {intervals.length > 1 && (
        <div
          role="radiogroup"
          aria-label={ui('upgradePlanIntervalLabel')}
          className="grid grid-cols-2 gap-1 rounded-full border bg-card p-1"
          data-testid="upgrade-plan-interval"
        >
          {intervals.map(value => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={value === interval}
              onClick={() => setPickedInterval(value)}
              className={value === interval
                ? `rounded-full px-4 py-2.5 text-sm font-medium ${INTERVAL_ACTIVE_CLASSES[value] || INTERVAL_ACTIVE_CLASSES.month}`
                : 'rounded-full px-4 py-2.5 text-sm text-muted-foreground hover:text-foreground'}
              data-testid={`upgrade-plan-interval-${value}`}
            >
              {intervalLabel(ui, value, plans)}
            </button>
          ))}
        </div>
      )}
      <IntervalPromotion
        interval={interval}
        plans={plans}
        ui={ui}
        data-testid="IntervalPromotion__556d20" />
      <div
        role="group"
        aria-label={ui('upgradePlanChoiceLabel')}
        className={`grid gap-2 ${columns}`}
        data-testid="upgrade-plan-catalog"
      >
        {shown.map(plan => (
          <PlanCard
            key={plan.planKey}
            plan={plan}
            plans={plans}
            selected={plan.planKey === selectedPlanKey}
            onSelect={() => onSelect(plan.planKey)}
            disabled={disabled}
            ui={ui}
            data-testid="PlanCard__58bad7" />
        ))}
      </div>
      {showEnterprise && <EnterprisePlanCard
        ui={ui}
        onContactSales={onContactSales}
        data-testid="EnterprisePlanCard__556d20" />}
      <PlanPerks ui={ui} data-testid="PlanPerks__556d20" />
      <p className="text-center text-xs text-muted-foreground" data-testid="upgrade-plan-footnote">
        {ui('upgradePlanFootnote')}
      </p>
    </div>
  );
}
