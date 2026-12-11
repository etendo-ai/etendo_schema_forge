import { track } from '@/lib/observability.js';
import { buildObservabilityEvent, OBSERVABILITY_EVENTS } from '@/lib/observability/events.js';

/**
 * GT-69 — the plan funnel shared by the trial-expired screen and /upgrade:
 * plans viewed -> plan selected -> checkout submitted -> payment completed, plus the "talk to
 * sales" clicks. See docs/paid-tenant-infrastructure.md §3.6.
 */

/** Where the plans were shown. */
export const PLAN_SOURCES = Object.freeze({
  TRIAL_EXPIRED: 'trial_expired',
  UPGRADE: 'upgrade',
});

function emit(definition, properties) {
  const event = buildObservabilityEvent(definition, properties);
  track(event.name, event.properties);
}

/** The plan and interval properties of a catalog plan, or none when it is unknown. */
export function planProperties(plan) {
  if (!plan?.planKey) return {};
  return { plan: plan.planKey, billingInterval: plan.billingInterval };
}

export function trackPlansViewed(source) {
  emit(OBSERVABILITY_EVENTS.UPGRADE_PLANS_VIEWED, { source });
}

export function trackPlanSelected(source, plan) {
  emit(OBSERVABILITY_EVENTS.UPGRADE_PLAN_SELECTED, { source, ...planProperties(plan) });
}

/** `trigger`: 'enterprise' (the Enterprise block) or 'header' (the header link). */
export function trackSalesContact(source, trigger) {
  emit(OBSERVABILITY_EVENTS.UPGRADE_SALES_CONTACT_CLICKED, { source, trigger });
}

export function trackPaymentCompleted(plan) {
  emit(OBSERVABILITY_EVENTS.UPGRADE_PAYMENT_COMPLETED, planProperties(plan));
}
