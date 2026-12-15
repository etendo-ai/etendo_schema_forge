// @covers cli/src/data-fixes/sql/20261214T150000Z__R61-sii-cause-exemption-dedupe.sql
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFix } from '../src/data-fixes/parse-fix.js';

/**
 * Static + parse validation for R61, which deactivates the per-client copies of the SII exemption
 * causes that duplicate the System rows. What can silently drift: the (key, name, taxtype) table
 * repeated in three blocks, its match with what R17 inserted per client and R40 at System, the
 * tenant scope, and @check / guard / UPDATE no longer selecting the same rows.
 */

const SQL_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data-fixes', 'sql');
const load = (fixId) => parseFix(readFileSync(join(SQL_DIR, `${fixId}.sql`), 'utf8'), fixId);
const norm = (s) => s.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ').trim();

const fix = load('20261214T150000Z__R61-sii-cause-exemption-dedupe');
const check = norm(fix.check);
const apply = norm(fix.apply);
const report = norm(fix.report);
const guardEnd = apply.indexOf('END $$;') + 'END $$;'.length;
const guard = apply.slice(0, guardEnd);
const update = apply.slice(guardEnd).trim();

const causes = (sql) => [...sql.matchAll(/\('(E\d)', '([^']+)', '(\w+)'\)/g)].map((m) => m.slice(1, 4).join('|'));
/** The (key, name, taxtype) rows a seeding fix inserts. */
const seeded = (fixId) => [...norm(load(fixId).apply).matchAll(/'(E\d)', '([^']+)', 'N', '(\w+)' WHERE/g)]
  .map((m) => m.slice(1, 4).join('|'));

const MATCH = 's.key = e.key AND s.name = e.name AND s.taxtype = e.taxtype';
const CANDIDATE = "e.ad_client_id = :client_id AND e.ad_client_id <> '0' AND e.isactive = 'Y' AND e.isdefault = 'N'";
const SYSTEM_TWIN = "EXISTS ( SELECT 1 FROM aeatsii_cause_exemption sys WHERE sys.ad_client_id = '0' AND sys.isactive = 'Y'"
  + ' AND sys.key = e.key AND sys.name = e.name AND sys.taxtype = e.taxtype)';

describe('R61 SII exemption cause dedupe — parse', () => {
  it('parses as an ordinary sql chain fix with @check, @apply and @report', () => {
    assert.equal(fix.id, 'R61-sii-cause-exemption-dedupe');
    assert.equal(fix.type, 'sql');
    assert.equal(fix.optIn, false);
    for (const section of [check, apply, report]) assert.ok(section.length > 0);
  });
});

describe('R61 SII exemption cause dedupe — the six standard causes', () => {
  it('repeats the same six causes in @check, the guard and the UPDATE', () => {
    assert.deepEqual(causes(check).map((c) => c.slice(0, 2)), ['E1', 'E2', 'E3', 'E4', 'E5', 'E6']);
    assert.deepEqual(causes(guard), causes(check));
    assert.deepEqual(causes(update), causes(check));
  });

  it('matches exactly what R17 seeded per client and R40 seeded at System', () => {
    assert.deepEqual(seeded('20260803T120000Z__R17-sii-cause-exemption'), causes(check));
    assert.deepEqual(seeded('20260924T120000Z__R40-aeatsii-cause-exemption-catalog'), causes(check));
  });
});

describe('R61 SII exemption cause dedupe — row selection and safety', () => {
  it('selects the same client rows in @check, the guard and the UPDATE', () => {
    for (const [name, sql] of Object.entries({ check, guard, update })) {
      assert.ok(sql.includes(MATCH), `${name}: matches the standard cause by key, name and taxtype`);
      assert.ok(sql.includes(CANDIDATE), `${name}: active, non-default, tenant-scoped, never System`);
    }
  });

  it('does not make @check depend on the System rows', () => {
    assert.doesNotMatch(check, /ad_client_id = '0'/);
  });

  it('raises before the UPDATE when an active System twin is missing', () => {
    assert.ok(guard.startsWith('DO $$ BEGIN IF EXISTS ('), 'the guard is the first statement');
    assert.ok(guard.includes(`${CANDIDATE} AND NOT ${SYSTEM_TWIN}`));
    assert.match(guard, /THEN RAISE EXCEPTION 'R61: [^']*R40-aeatsii-cause-exemption-catalog[^']*'; END IF;/);
  });

  it('deactivates only rows that have an active System twin', () => {
    assert.ok(update.includes("UPDATE aeatsii_cause_exemption e SET isactive = 'N', updated = now(), updatedby = '0'"));
    assert.ok(update.includes(`${CANDIDATE} AND ${SYSTEM_TWIN}`));
  });

  it('never deletes, and writes to no table but the catalog', () => {
    assert.doesNotMatch(apply, /\b(DELETE|INSERT|TRUNCATE)\b/i);
    assert.deepEqual([...apply.matchAll(/\bUPDATE (\w+)/g)].map((m) => m[1]), ['aeatsii_cause_exemption']);
    assert.doesNotMatch(apply, /c_invoice|c_tax\b/i);
  });

  it('reports every row of the client left active (the ones it customised)', () => {
    assert.ok(report.includes("WHERE e.ad_client_id = :client_id AND e.ad_client_id <> '0' AND e.isactive = 'Y'"));
    assert.doesNotMatch(report, /\b(UPDATE|DELETE|INSERT)\b/i);
  });
});
