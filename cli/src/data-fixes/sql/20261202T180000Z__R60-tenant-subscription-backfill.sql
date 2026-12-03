-- @id: R60-tenant-subscription-backfill
-- @gap: S1
-- @risk: medium
-- @type: sql
-- @description: Backfill one open ETGO_SUBSCRIPTION row for every tenant carrying the AD_Preference ETGO_TenantPlan='productive' marker but no subscription row at all, on the plan its checkout actually bought (checkout plan, else the plan of its Stripe price, else the grandfathered legacy-productive plan), and retire the ETGO_TenantPlan preference of every tenant that has any ETGO_SUBSCRIPTION row, in the same transaction. Chain successor of the opt-in R37 (ETP-6515).

-- WHY THIS FILE EXISTS -- R37 is retired, this is its chain successor (ETP-6515)
-- --------------------------------------------------------------------------------------------
-- 20261005T180000Z__R37-tenant-subscription-backfill.sql did the same job, but:
--   1. It is OPT-IN (decided 2026-10-14, while the switch to the subscription model was still
--      ahead): a full run never applies it, so it only ran where an operator ran FIX= by hand.
--      Production never did. On 2026-12-02 the production read replica had ZERO
--      legacy-productive rows and 67 tenants still answered from the marker: none of them can
--      change plan (PlanChangeService refuses NO_SUBSCRIPTION) and the account page hides the
--      action. Removing `@optIn` from R37 would not help: R37 is dated 2026-10-05, every
--      production tenant's watermark is past it (data-fixes job #28, 2026-11-18, watermark
--      2026-11-06), and run.js skips a fix at or before the watermark with no ledger row and no
--      log line. A new file dated after the newest fix in the catalog is the only way into a
--      full run.
--   2. It put EVERY backfilled tenant on 'legacy-productive'. That was true when it was written,
--      not any more. The priced catalog plans were configured in production on 2026-11-06, but
--      the ETGO_SubscriptionModel switch was set to 'Y' only on 2026-11-24. The switch decides a
--      tenant's FIRST row: while it was OFF, a tenant that bought Start, Core or Core annual
--      through the catalog still got the marker and no row. Production had 7 such tenants
--      (TECFRAN IT SERVICES and La Paulina Uruguay on Start; the rest internal QA).
--      R37 would have put them on the grandfathered plan: no quotas, plan changes offered from
--      the wrong plan, and nothing would ever correct it, because the row's PROVIDER_PRICE_ID
--      (copied from the checkout) already equals the price Stripe sends, so
--      SubscriptionPlanRollover never sees a change.
-- R37 is retired in ../retired.json in the same change, so no environment can apply both.
--
-- Everything else is R37's design, unchanged. Its header is the reference for the parts this
-- one only summarises: the tenant scoping of the three System-owned tables, the target schema
-- and the open-row unique index, the BACKFILL GUARD, the WIDENED RETIREMENT, the lifecycle
-- preference seeding, and the ORDERING INVARIANT against R31/R32/R42.

-- WHICH PLAN THE ROW GETS -- first match wins
-- --------------------------------------------------------------------------------------------
-- The checkout request is the tenant's most recent paid one with a Stripe subscription (the same
-- LATERAL pick as R37). Then:
--   1. ETGO_CHECKOUT_REQUEST.ETGO_PLAN_ID, when it names a plan row. The plan the buyer picked,
--      active or not: a plan deactivated later is still what this tenant pays for.
--   2. Else the plan whose PROVIDER_PRICE_ID equals the request's STRIPE_PRICE_ID, active plans
--      first. Covers a request that recorded the price but not the plan.
--   3. Else the active 'legacy-productive' plan. The legacy price fallback (no catalog plan
--      carries it), a tenant with no usable checkout request (made productive by hand, QA), or a
--      request older than both columns.
-- Step 3 needs the legacy plan row, so @apply ABORTS when it is missing, exactly as R37 did: an
-- error records FAILED, which never advances the watermark, so the tenant is retried on the next
-- run once the row exists. Inserting nothing would record APPLIED and leave a paying tenant with
-- no subscription. The guard fires on the missing legacy row even for a tenant that steps 1-2
-- would have resolved: one rule, and the legacy plan ships with com.etendoerp.go
-- (EnsureLegacyPlanScript), so in practice it never fires.
--
-- PROVIDER_PRICE_ID is the request's STRIPE_PRICE_ID, as in R37. SNAPSHOT_AMOUNT and
-- SNAPSHOT_CURRENCY stay NULL: the billing reconciliation fills them from the subscription's
-- Stripe price on every open row where they are NULL (SubscriptionReconciler.fillMissingPrice).
-- ETGO_ACCOUNT_ID is now copied from the request (R37 left it NULL, written before the request
-- carried the account).

-- STATUS -- the tenant keeps the access it has today
-- --------------------------------------------------------------------------------------------
-- Seeded from the ETGO_SubscriptionStatus preference, as in R37:
--     CURRENT -> 'active'   PAST_DUE -> 'past_due'   EXPIRED / NONE -> 'canceled'
--     absent, blank or any other value -> 'active' (the reader's own LEGACY_ENTITLEMENT fallback)
-- GRACE_ANCHOR comes from ETGO_SubscriptionDueAt and LAST_EVENT_AT from ETGO_SubscriptionEventAt,
-- each only when it has the ISO-8601 UTC shape Instant.toString() writes. Production check on
-- 2026-12-02: 25 tenants become 'active' (23 CURRENT, 2 with no status preference), 20
-- 'past_due', 22 'canceled', so nobody gains or loses access. 8 of the 'active' ones have no
-- Stripe subscription; all are internal QA tenants.

-- ORDERING -- why a chain fix is safe here
-- --------------------------------------------------------------------------------------------
-- R31 and R32 (2026-09-01) and R42 (2026-09-29) key on the ETGO_TenantPlan marker. This file sorts
-- after all three, so for any tenant the runner has applied or skipped them before it reaches
-- this one, and never runs them again afterwards (strict watermark). That is the ORDERING
-- INVARIANT of R37, now held by the chain itself instead of the opt-in gate. It also closes R37's
-- open R42 residual: a tenant that reaches R42 in its chain and gets a marker next to an existing
-- subscription row reaches this fix later in the same chain, and @check branch (B) retires it.
-- New tenants have no marker (the switch is ON), so @check is a cheap SKIPPED_NOT_NEEDED for them.

-- @check
-- Returns >=1 row when the fix IS needed, on either ground (same as R37):
--   (A) BACKFILL   -- an active 'productive' marker and NO subscription row at all;
--   (B) RETIREMENT -- ANY ETGO_TenantPlan row and ANY subscription row.
-- Converges to 0 after a successful @apply.
SELECT 1
FROM ad_client c
WHERE c.ad_client_id = :client_id
  AND (
    (
      EXISTS (
        SELECT 1 FROM ad_preference tp
        WHERE tp.attribute = 'ETGO_TenantPlan'
          AND tp.visibleat_client_id = :client_id
          AND tp.isactive = 'Y'
          AND upper(trim(tp.value)) = 'PRODUCTIVE'
      )
      AND NOT EXISTS (
        SELECT 1 FROM etgo_subscription s
        WHERE s.environment_client_id = :client_id
      )
    )
    OR (
      EXISTS (
        SELECT 1 FROM ad_preference tp
        WHERE tp.attribute = 'ETGO_TenantPlan'
          AND tp.visibleat_client_id = :client_id
      )
      AND EXISTS (
        SELECT 1 FROM etgo_subscription s
        WHERE s.environment_client_id = :client_id
      )
    )
  )
LIMIT 1;

-- @apply

-- Statement 1 of 3 -- ABORT GUARD. Raises only for a tenant that would be backfilled below, and
-- only when the grandfathered plan row is absent. The client id is concatenated into the message
-- so PostgreSQL cannot constant-fold the cast at plan time and raise it unconditionally.
SELECT CAST(
         'R60 ABORT: etgo_plan has no active row with value = ''legacy-productive''. '
         || 'Refusing to backfill tenant ' || c.ad_client_id
         || ' without a fallback plan. Create the grandfathered plan row, then re-run this fix.'
         AS integer
       ) AS abort_missing_legacy_plan
FROM ad_client c
WHERE c.ad_client_id = :client_id
  AND EXISTS (
    SELECT 1 FROM ad_preference tp
    WHERE tp.attribute = 'ETGO_TenantPlan'
      AND tp.visibleat_client_id = :client_id
      AND tp.isactive = 'Y'
      AND upper(trim(tp.value)) = 'PRODUCTIVE'
  )
  AND NOT EXISTS (
    SELECT 1 FROM etgo_subscription s
    WHERE s.environment_client_id = :client_id
  )
  AND NOT EXISTS (
    SELECT 1 FROM etgo_plan p
    WHERE p.value = 'legacy-productive'
      AND p.isactive = 'Y'
  );

-- Statement 2 of 3 -- the backfill. One open row, on the plan resolved as described in the
-- header, guarded by the same "no row at all" NOT EXISTS as @check branch (A).
INSERT INTO etgo_subscription (
  etgo_subscription_id, ad_client_id, ad_org_id, isactive,
  created, createdby, updated, updatedby,
  environment_client_id, etgo_plan_id, status,
  start_date, end_date, current_period_start, current_period_end,
  stripe_customer_id, stripe_subscription_id,
  etgo_account_id, provider_price_id, snapshot_amount, snapshot_currency,
  pending_plan_id, pending_effective_date,
  grace_anchor, last_event_at
)
SELECT
  '@uuid_ETGOSUB@',
  '0', '0', 'Y',
  now(), '0', now(), '0',
  c.ad_client_id,
  COALESCE(
    (SELECT p.etgo_plan_id FROM etgo_plan p
      WHERE p.etgo_plan_id = cr.etgo_plan_id),
    (SELECT p.etgo_plan_id FROM etgo_plan p
      WHERE p.provider_price_id = cr.stripe_price_id
      ORDER BY CASE WHEN p.isactive = 'Y' THEN 0 ELSE 1 END, p.value
      LIMIT 1),
    (SELECT p.etgo_plan_id FROM etgo_plan p
      WHERE p.value = 'legacy-productive' AND p.isactive = 'Y'
      LIMIT 1)
  ),
  CASE st.status_value
    WHEN 'PAST_DUE' THEN 'past_due'
    WHEN 'EXPIRED' THEN 'canceled'
    WHEN 'NONE' THEN 'canceled'
    ELSE 'active'
  END,
  COALESCE(cr.paid_at, c.created, now()),
  NULL, NULL, NULL,
  cr.stripe_customer_id, cr.stripe_subscription_id,
  cr.etgo_account_id, cr.stripe_price_id, NULL, NULL,
  NULL, NULL,
  CASE
    WHEN du.due_at_value ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,9})?)?Z$'
      THEN CAST(du.due_at_value AS timestamptz)
  END,
  CASE
    WHEN ev.event_at_value ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,9})?)?Z$'
      THEN CAST(ev.event_at_value AS timestamptz)
  END
FROM ad_client c
LEFT JOIN LATERAL (
  SELECT r.stripe_customer_id, r.stripe_subscription_id, r.stripe_price_id, r.paid_at,
         r.etgo_plan_id, r.etgo_account_id
  FROM etgo_checkout_request r
  WHERE r.created_client_id = :client_id
    AND r.isactive = 'Y'
    AND r.stripe_subscription_id IS NOT NULL
  ORDER BY r.paid_at DESC NULLS LAST, r.created DESC
  LIMIT 1
) cr ON TRUE
LEFT JOIN LATERAL (
  SELECT upper(trim(sp.value)) AS status_value
  FROM ad_preference sp
  WHERE sp.attribute = 'ETGO_SubscriptionStatus'
    AND sp.ad_client_id = :client_id
    AND sp.isactive = 'Y'
  ORDER BY sp.updated DESC
  LIMIT 1
) st ON TRUE
LEFT JOIN LATERAL (
  SELECT trim(dp.value) AS due_at_value
  FROM ad_preference dp
  WHERE dp.attribute = 'ETGO_SubscriptionDueAt'
    AND dp.ad_client_id = :client_id
    AND dp.isactive = 'Y'
  ORDER BY dp.updated DESC
  LIMIT 1
) du ON TRUE
LEFT JOIN LATERAL (
  SELECT trim(ep.value) AS event_at_value
  FROM ad_preference ep
  WHERE ep.attribute = 'ETGO_SubscriptionEventAt'
    AND ep.ad_client_id = :client_id
    AND ep.isactive = 'Y'
  ORDER BY ep.updated DESC
  LIMIT 1
) ev ON TRUE
WHERE c.ad_client_id = :client_id
  AND EXISTS (
    SELECT 1 FROM ad_preference tp
    WHERE tp.attribute = 'ETGO_TenantPlan'
      AND tp.visibleat_client_id = :client_id
      AND tp.isactive = 'Y'
      AND upper(trim(tp.value)) = 'PRODUCTIVE'
  )
  AND NOT EXISTS (
    SELECT 1 FROM etgo_subscription s
    WHERE s.environment_client_id = :client_id
  );

-- Statement 3 of 3 -- per-tenant retirement of the legacy marker, in the same transaction as the
-- row. Scoped by VISIBLEAT_CLIENT_ID (the marker's AD_CLIENT_ID is the System pseudo-client '0').
-- Guarded on ANY subscription row, so it also retires a marker next to a row the tenant got by
-- another route (R42, a manual correction).
DELETE FROM ad_preference tp
 WHERE tp.attribute = 'ETGO_TenantPlan'
   AND tp.visibleat_client_id = :client_id
   AND EXISTS (
     SELECT 1 FROM etgo_subscription s
     WHERE s.environment_client_id = :client_id
   );

-- @report
-- Read-only, same transaction as @apply. Never empty on an APPLIED row: the last branch is driven
-- by ad_client, which always matches the target tenant.
--   * open-subscription: one line per open row -- its plan, where that plan came from, and
--     whether the Stripe ids were copied or left NULL.
--   * tenant-plan-preference: the audit trail of the marker. Statement 3 leaves no row behind,
--     so this ledger line is the only lasting record that the tenant was moved.
-- The labels avoid the bare DML keywords: the regression test scans this section for them.
SELECT 'open-subscription' AS item,
       'plan=' || p.value
       || CASE
            WHEN p.value = 'legacy-productive'
              THEN ' (grandfathered fallback: no catalog plan matched the checkout)'
            ELSE ' (from the checkout: plan or Stripe price)'
          END
       || CASE
            WHEN s.stripe_subscription_id IS NOT NULL
              THEN '; stripe ids copied from etgo_checkout_request (customer='
                   || COALESCE(s.stripe_customer_id, 'none')
                   || ', subscription=' || s.stripe_subscription_id
                   || ', price=' || COALESCE(s.provider_price_id, 'unknown') || ')'
            ELSE '; no usable etgo_checkout_request found, stripe ids left NULL'
          END
       || '; status=' || s.status AS outcome,
       s.etgo_subscription_id AS ref
FROM etgo_subscription s
JOIN etgo_plan p ON p.etgo_plan_id = s.etgo_plan_id
WHERE s.environment_client_id = :client_id
  AND s.isactive = 'Y'
  AND s.end_date IS NULL
UNION ALL
SELECT 'tenant-plan-preference' AS item,
       CASE
         WHEN EXISTS (
                SELECT 1 FROM ad_preference tp
                WHERE tp.attribute = 'ETGO_TenantPlan'
                  AND tp.visibleat_client_id = :client_id
              )
           THEN 'ETGO_TenantPlan preference STILL PRESENT for this tenant: it has no '
                || 'subscription row at all, so the per-tenant retirement did not fire. The '
                || 'transitional preference fallback keeps answering for it.'
         WHEN EXISTS (
                SELECT 1 FROM etgo_subscription s2
                WHERE s2.environment_client_id = :client_id
              )
           THEN 'ETGO_TenantPlan preference retired for this tenant: it has a subscription row '
                || '(backfilled in this same transaction, or already present); '
                || 'no row remains. The subscription is now its only plan record.'
         ELSE 'No ETGO_TenantPlan preference remains for this tenant and it has no '
              || 'subscription row either; nothing was retired.'
       END AS outcome,
       c.ad_client_id AS ref
FROM ad_client c
WHERE c.ad_client_id = :client_id
ORDER BY 1, 3;
