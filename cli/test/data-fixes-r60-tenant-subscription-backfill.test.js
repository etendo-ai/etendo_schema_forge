// @covers cli/src/data-fixes/sql/20261202T180000Z__R60-tenant-subscription-backfill.sql
// @covers cli/src/data-fixes/retired.json
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFix, parseFixTimestamp } from '../src/data-fixes/parse-fix.js';
import { loadCatalogWithRetirement } from '../src/data-fixes/run.js';

/**
 * Static + parse validation for R60, the chain successor of the retired opt-in R37
 * (ETP-6515). R60 backfills one open ETGO_SUBSCRIPTION row for every tenant still answering from
 * the ETGO_TenantPlan marker, like R37, with two differences this file pins:
 *   - it is an ordinary chain fix dated after every other fix, so a full run applies it;
 *   - the row's plan is resolved from the checkout (checkout plan, else the plan of its Stripe
 *     price, else 'legacy-productive'), because tenants that bought a catalog plan while the
 *     subscription-model switch was still OFF (2026-11-06 to 2026-11-24 in production) also carry
 *     only the marker.
 * The tenant scoping, guards and retirement are R37's and are checked here at the level that
 * would break silently: every statement scoped, the backfill guarded on "no row at all", the
 * marker retirement scoped by visibleat_client_id.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const SQL_DIR = join(__dirname, '..', 'src', 'data-fixes', 'sql');
const FIX_FILE = '20261202T180000Z__R60-tenant-subscription-backfill.sql';
const FIX_ID = basename(FIX_FILE, '.sql');
const R37_ID = '20261005T180000Z__R37-tenant-subscription-backfill';

const rawText = readFileSync(join(SQL_DIR, FIX_FILE), 'utf8');
const fix = parseFix(rawText, FIX_ID);

/** Strip `--` comments and collapse whitespace, so assertions read the executed SQL only. */
const norm = sql => sql.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').trim();
const apply = norm(fix.apply);
const check = norm(fix.check);
const report = norm(fix.report);

/** The executed @apply split into its statements (no `;` inside the SQL literals here). */
const statements = apply.split(';').map(s => s.trim()).filter(Boolean);

describe('R60 tenant subscription backfill — header and catalog position', () => {
  it('carries the expected metadata and is an ordinary chain fix, not opt-in', () => {
    assert.equal(fix.id, 'R60-tenant-subscription-backfill');
    assert.equal(fix.type, 'sql');
    assert.equal(fix.optIn, false);
    assert.match(rawText, /^-- @gap: S1$/m);
  });

  it('sorts after every fix it landed with, R1..R59 (the watermark trap); later fixes may sort after it', () => {
    const ts = parseFixTimestamp(FIX_FILE).getTime();
    const rNumber = (f) => Number(/__R(\d+)-/.exec(f)?.[1] ?? Infinity);
    const landedWith = readdirSync(SQL_DIR).filter(f => f.endsWith('.sql') && f !== FIX_FILE && rNumber(f) < 60);
    const newer = landedWith.filter(f => parseFixTimestamp(f) && parseFixTimestamp(f).getTime() >= ts);
    assert.deepEqual(newer, [], 'R60 must be strictly newer than every earlier-numbered fix');
  });

  it('retires R37 in the same change, superseded by R60', async () => {
    const catalog = await loadCatalogWithRetirement();
    const r37 = catalog.find(f => f.fixId === R37_ID);
    const r60 = catalog.find(f => f.fixId === FIX_ID);
    assert.equal(r37.retired, true, 'R37 must be retired, or both backfills could run');
    assert.equal(r60.retired, false);
    const retired = JSON.parse(readFileSync(join(SQL_DIR, '..', 'retired.json'), 'utf8'));
    const entry = retired.find(e => e.fixId === R37_ID);
    assert.deepEqual(entry.supersededBy, [FIX_ID]);
    assert.equal(entry.retiredBy, 'ETP-6515');
  });
});

describe('R60 — @check', () => {
  it('selects the backfill branch (active productive marker, no subscription row at all)', () => {
    assert.match(check, /tp\.isactive = 'Y' AND upper\(trim\(tp\.value\)\) = 'PRODUCTIVE'/);
    assert.match(check, /NOT EXISTS \( SELECT 1 FROM etgo_subscription s WHERE s\.environment_client_id = :client_id \)/);
  });

  it('selects the retirement branch (any marker next to any subscription row)', () => {
    assert.match(check, /OR \( EXISTS \( SELECT 1 FROM ad_preference tp WHERE tp\.attribute = 'ETGO_TenantPlan' AND tp\.visibleat_client_id = :client_id \) AND EXISTS \( SELECT 1 FROM etgo_subscription s WHERE s\.environment_client_id = :client_id \)/);
  });

  it('is anchored on the target tenant', () => {
    assert.match(check, /FROM ad_client c WHERE c\.ad_client_id = :client_id/);
  });
});

describe('R60 — @apply', () => {
  it('has three statements: abort guard, backfill, marker retirement', () => {
    assert.equal(statements.length, 3);
    assert.match(statements[0], /^SELECT CAST\(/);
    assert.match(statements[1], /^INSERT INTO etgo_subscription/);
    assert.match(statements[2], /^DELETE FROM ad_preference tp/);
  });

  it('scopes every statement to the tenant', () => {
    for (const sql of statements) {
      assert.ok(/:client_id/.test(sql), `unscoped statement: ${sql.slice(0, 80)}`);
    }
    assert.match(statements[2], /tp\.visibleat_client_id = :client_id/);
    assert.doesNotMatch(statements[2], /tp\.ad_client_id/);
  });

  it('aborts with a non-constant cast when the legacy plan row is missing', () => {
    assert.match(statements[0], /'R60 ABORT: [^']*'/);
    assert.match(statements[0], /\|\| c\.ad_client_id \|\|/);
    assert.match(statements[0], /NOT EXISTS \( SELECT 1 FROM etgo_plan p WHERE p\.value = 'legacy-productive' AND p\.isactive = 'Y' \)/);
  });

  it('inserts only for a tenant with no subscription row at all', () => {
    assert.match(statements[1], /AND NOT EXISTS \( SELECT 1 FROM etgo_subscription s WHERE s\.environment_client_id = :client_id \)$/);
  });

  it('resolves the plan from the checkout plan, then its Stripe price, then legacy-productive', () => {
    const coalesce = statements[1].match(/COALESCE\( \(SELECT p\.etgo_plan_id[\s\S]*?LIMIT 1\) \)/);
    assert.ok(coalesce, 'expected a three-way COALESCE for the plan');
    const branches = coalesce[0];
    const byId = branches.indexOf('WHERE p.etgo_plan_id = cr.etgo_plan_id');
    const byPrice = branches.indexOf('WHERE p.provider_price_id = cr.stripe_price_id');
    const legacy = branches.indexOf("WHERE p.value = 'legacy-productive' AND p.isactive = 'Y'");
    assert.ok(byId > -1 && byPrice > byId && legacy > byPrice, 'order must be plan id, price, legacy');
    // The checkout's own plan wins even when inactive: it is what the tenant pays for.
    assert.doesNotMatch(branches.slice(byId, byPrice), /isactive/);
    // Among plans sharing a price, an active one wins, deterministically.
    assert.match(branches.slice(byPrice, legacy), /ORDER BY CASE WHEN p\.isactive = 'Y' THEN 0 ELSE 1 END, p\.value LIMIT 1/);
  });

  it('reads the plan, price, account and Stripe ids from the latest paid checkout of the tenant', () => {
    assert.match(statements[1], /SELECT r\.stripe_customer_id, r\.stripe_subscription_id, r\.stripe_price_id, r\.paid_at, r\.etgo_plan_id, r\.etgo_account_id FROM etgo_checkout_request r WHERE r\.created_client_id = :client_id AND r\.isactive = 'Y' AND r\.stripe_subscription_id IS NOT NULL ORDER BY r\.paid_at DESC NULLS LAST, r\.created DESC LIMIT 1/);
    assert.match(statements[1], /cr\.etgo_account_id, cr\.stripe_price_id, NULL, NULL/);
  });

  it('keeps the access the tenant has today: status seeded from ETGO_SubscriptionStatus', () => {
    assert.match(statements[1], /CASE st\.status_value WHEN 'PAST_DUE' THEN 'past_due' WHEN 'EXPIRED' THEN 'canceled' WHEN 'NONE' THEN 'canceled' ELSE 'active' END/);
    for (const attr of ['ETGO_SubscriptionStatus', 'ETGO_SubscriptionDueAt', 'ETGO_SubscriptionEventAt']) {
      assert.match(statements[1], new RegExp(`attribute = '${attr}' AND \\w+\\.ad_client_id = :client_id`));
    }
  });

  it('retires the marker only when a subscription row exists', () => {
    assert.match(statements[2], /AND EXISTS \( SELECT 1 FROM etgo_subscription s WHERE s\.environment_client_id = :client_id \)$/);
  });
});

describe('R60 — @report', () => {
  it('is read-only', () => {
    assert.doesNotMatch(fix.report, /\b(INSERT|UPDATE|DELETE)\b/i);
  });

  it('reports the plan and where it came from for every open subscription', () => {
    assert.match(report, /SELECT 'open-subscription' AS item, 'plan=' \|\| p\.value/);
    assert.match(report, /grandfathered fallback: no catalog plan matched the checkout/);
    assert.match(report, /WHERE s\.environment_client_id = :client_id AND s\.isactive = 'Y' AND s\.end_date IS NULL/);
  });

  it('always emits the marker retirement line, driven by ad_client', () => {
    assert.match(report, /SELECT 'tenant-plan-preference' AS item, CASE/);
    assert.match(report, /FROM ad_client c WHERE c\.ad_client_id = :client_id ORDER BY 1, 3;?$/);
  });

  it('drops R37\'s stale operator attestation about production checkout', () => {
    assert.doesNotMatch(report, /manual-pre-check/);
  });
});
