// @covers cli/src/data-fixes/sql/20261221T120000Z__R64-retained-earning-acct.sql
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFix, parseFixTimestamp } from '../src/data-fixes/parse-fix.js';

/**
 * Static + parse validation for R64: set C_AcctSchema_GL.RetainedEarning_Acct to account 120 where it is empty.
 * Same stance as the sibling suites (R61, R63): the repo has no DB harness for data-fixes, so this guards the
 * SQL the fix ships. NOT exercisable here (verify on a tenant): which valid combination is picked, the
 * second-run no-op and that another tenant's schemas are untouched.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const FILE = '20261221T120000Z__R64-retained-earning-acct.sql';
const FIX_ID = basename(FILE, '.sql');
const fix = parseFix(readFileSync(join(__dirname, '..', 'src', 'data-fixes', 'sql', FILE), 'utf8'), FIX_ID);
const strip = (s) => s.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const norm = (s) => strip(s).replace(/\s+/g, ' ').trim();
const check = norm(fix.check);
const apply = norm(fix.apply);
const report = norm(fix.report);

describe('R64-retained-earning-acct: metadata', () => {
  it('parses with id, gap, type, risk and all three sections, sorted after R63', () => {
    assert.equal(fix.id, 'R64-retained-earning-acct');
    assert.equal(fix.gap, 'ETP-6405');
    assert.equal(fix.type, 'sql');
    assert.equal(fix.risk, 'low');
    assert.ok(check && apply && report, 'check / apply / report must all be present');
    assert.ok(parseFixTimestamp(FIX_ID).getTime() > parseFixTimestamp('20261217T150000Z__R63-summary-tax-line-gross').getTime());
  });
});

describe('R64-retained-earning-acct: tenant scoping and idempotency', () => {
  it('scopes @check, @apply (inner and outer) and @report to :client_id', () => {
    assert.ok(check.includes('gl.ad_client_id = :client_id'));
    assert.ok(report.includes('gl.ad_client_id = :client_id'));
    assert.ok(apply.includes('g.ad_client_id = :client_id'), 'picker subquery');
    assert.ok(apply.includes('gl.ad_client_id = :client_id'), 'outer UPDATE');
    assert.ok(apply.includes('ev.ad_client_id = :client_id'), 'the chart accounts of the tenant');
  });

  it('@check, @apply and @report select the same empty rows, and a set value is never touched', () => {
    for (const sql of [check, report]) assert.ok(sql.includes('gl.retainedearning_acct IS NULL'));
    assert.equal(apply.split('retainedearning_acct IS NULL').length - 1, 2, 'picker and outer UPDATE both guard on NULL');
  });

  it('picks only an active, non-summary 12000000 / 12000 account with an active combination, never a NULL pick', () => {
    for (const clause of ["ev.value IN ('12000000', '12000')", "ev.issummary = 'N'", "ev.isactive = 'Y'", "vc.isactive = 'Y'", 'vc.c_acctschema_id = g.c_acctschema_id', 'pick.vc_id IS NOT NULL']) {
      assert.ok(apply.includes(clause), `missing: ${clause}`);
    }
    assert.ok(apply.includes('ORDER BY length(ev.value) DESC'), 'prefers the 12000000 leaf over the short code');
  });
});
