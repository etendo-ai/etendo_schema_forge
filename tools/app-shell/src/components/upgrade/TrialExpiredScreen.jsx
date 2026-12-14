import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useUI } from '@/i18n';
import { detectBaseUrl } from '@/auth/api.js';
import { Button } from '@/components/ui/button';
import { fetchPlans, UPGRADE_ERROR_CODES } from '@/lib/upgrade/api.js';
import { catalogFreeTrialDays } from '@/lib/upgrade/pricing.js';
import { PlanCatalog, PricingLinksNav } from '@/components/upgrade/PlanCatalog.jsx';
import {
  PLAN_SOURCES, trackPlanSelected, trackPlansViewed, trackSalesContact,
} from '@/lib/upgrade/upgradeTracking.js';

/** Same-origin under Vite, as /upgrade does (UpgradePage's getUpgradeBaseUrl). */
function plansBaseUrl() {
  return import.meta.env?.DEV ? '' : detectBaseUrl();
}

/**
 * GT-69 design — where the buyer is: the Plan step of "Plan · Pago". Only an indicator: choosing a
 * plan opens /upgrade, whose own stepper takes over from there (the user decided to keep /upgrade's
 * steps as they are, 2026-12-09).
 */
function PlanPaymentSteps({ ui }) {
  const steps = [ui('upgradeCheckoutStepPlan'), ui('upgradeCheckoutStepPayment')];
  return (
    <ol className="flex items-center justify-center gap-3 text-[10px] font-medium uppercase tracking-[0.15em]"
      aria-label={ui('upgradeCheckoutSteps')} data-testid="trial-expired-steps">
      {steps.map((label, index) => (
        <li key={label} className="flex items-center gap-3">
          {index > 0 && <span className="h-px w-16 bg-border" aria-hidden="true" />}
          <span
            className={index === 0
              ? 'rounded-full bg-card px-3 py-1 text-foreground shadow-sm'
              : 'px-3 py-1 text-muted-foreground'}
            aria-current={index === 0 ? 'step' : undefined}>
            {`${index + 1} · ${label}`}
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * GT-69 — what a demo whose trial expired shows instead of "Your trial ended — Upgrade plan": the
 * plans themselves, as etendo.ai/precios shows them, so the decision happens on this screen.
 * Choosing a plan opens the checkout (/upgrade) on the step after the Plan step, with that plan
 * chosen (`?plan=<key>`); paying stays the hosted Stripe checkout and its return to "preparing
 * your environment".
 *
 * The catalog is read with the account's own session (`GET /sws/go/plans`), which the expired
 * tenant does not block. When it cannot be read, the screen falls back to the previous single
 * button to /upgrade, which retries the catalog there.
 *
 * `accountActions` is AppLayout's account menu (company switcher with the logout inside), placed
 * at the right of this header.
 */
export function TrialExpiredScreen({ accountActions }) {
  const ui = useUI();
  const navigate = useNavigate();
  const [state, setState] = useState('loading');
  const [plans, setPlans] = useState([]);
  const [attempt, setAttempt] = useState(0);
  const viewReported = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    fetchPlans(plansBaseUrl())
      .then(catalog => {
        if (cancelled) return;
        setPlans(Array.isArray(catalog) ? catalog.filter(plan => plan?.planKey) : []);
        setState('ready');
      })
      .catch(error => {
        if (cancelled) return;
        setPlans([]);
        setState(error?.code === UPGRADE_ERROR_CODES.sessionExpired ? 'no-session' : 'unavailable');
      });
    return () => { cancelled = true; };
  }, [attempt]);

  const showsPlans = state === 'ready' && plans.length > 0;
  useEffect(() => {
    if (!showsPlans || viewReported.current) return;
    viewReported.current = true;
    trackPlansViewed(PLAN_SOURCES.TRIAL_EXPIRED);
  }, [showsPlans]);

  const contactSales = trigger => trackSalesContact(PLAN_SOURCES.TRIAL_EXPIRED, trigger);
  const choosePlan = planKey => {
    trackPlanSelected(PLAN_SOURCES.TRIAL_EXPIRED, plans.find(plan => plan.planKey === planKey));
    navigate(`/upgrade?plan=${encodeURIComponent(planKey)}`);
  };

  // "El primer mes es gratis y no hay permanencia." only while the catalog still offers the trial.
  const subtitleKey = showsPlans && catalogFreeTrialDays(plans) > 0
    ? 'trialExpiredPlansSubtitle'
    : 'trialExpiredChoosePlanMessage';

  return (
    <div className="min-h-screen bg-page-bg" data-testid="trial-expired-screen">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b bg-card px-6 py-3 md:px-8"
        data-testid="trial-expired-header">
        <div className="flex items-center gap-2">
          <img src="/logo-etendo-ai.png" alt="" className="h-7 w-7 rounded-md" data-testid="trial-expired-logo" />
          <span className="text-lg font-semibold tracking-tight">{ui('trialExpiredBrand')}</span>
        </div>
        <PricingLinksNav ui={ui} onContactSales={contactSales} data-testid="PricingLinksNav__trialExpired" />
        <div className="flex items-center">{accountActions}</div>
      </header>
      <main className="mx-auto max-w-5xl space-y-5 px-6 py-6 md:px-8">
        <PlanPaymentSteps ui={ui} data-testid="PlanPaymentSteps__cd66ff" />
        <div className="text-center">
          <h1 className="text-3xl font-normal tracking-tight" data-testid="blocked-access-title">
            {ui('trialExpiredPlansTitle')}
          </h1>
          <p className="mx-auto mt-1 max-w-2xl text-sm text-muted-foreground" data-testid="blocked-access-message">
            {ui(subtitleKey)}
          </p>
        </div>
        <PlanCatalog
          state={state}
          plans={plans}
          selectedPlanKey=""
          onSelect={choosePlan}
          onRetry={() => setAttempt(value => value + 1)}
          onContactSales={contactSales}
          ui={ui}
          data-testid="PlanCatalog__trialExpired" />
        {!showsPlans && state !== 'loading' && (
          <div className="flex justify-center">
            <Button type="button" onClick={() => navigate('/upgrade')} data-testid="blocked-access-cta">
              {ui('blockedAccessUpgradeCta')}
            </Button>
          </div>
        )}
      </main>
    </div>
  );
}

export default TrialExpiredScreen;
