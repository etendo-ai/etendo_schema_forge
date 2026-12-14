// @covers cli/src/data-fixes/sql/20261214T120000Z__R62-cogs-ipv-expense-under-pg4.sql
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFix } from '../src/data-fixes/parse-fix.js';

/**
 * Static + parse validation for the R62 corrective data-fix: the Memo cost-of-sales and
 * invoice-price-variance default accounts become Expense accounts under P.G.4. The row-level
 * behaviour needs a real tenant; this guards what can silently drift (tenant scope, the
 * AC-element scope, the re-parent-before-re-type ordering, the leaf-only Memo predicate).
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const FILE = '20261214T120000Z__R62-cogs-ipv-expense-under-pg4.sql';
const fix = parseFix(readFileSync(join(__dirname, '..', 'src', 'data-fixes', 'sql', FILE), 'utf8'), basename(FILE, '.sql'));
const norm = (s) => s.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ').trim();
const check = norm(fix.check);
const apply = norm(fix.apply);
const report = norm(fix.report);

describe('R62-cogs-ipv-expense-under-pg4', () => {
  it('parses into check / apply / report with its @id and @gap', () => {
    assert.equal(fix.id, 'R62-cogs-ipv-expense-under-pg4');
    assert.equal(fix.gap, 'A12');
    assert.ok(check && apply && report, 'all three sections are present');
  });

  it('is scoped by :client_id and by the wired accounting element (elementtype AC) in every section', () => {
    for (const [name, sql] of Object.entries({ check, apply })) {
      assert.ok(sql.includes('ase.ad_client_id = :client_id'), `${name}: tenant scope`);
      assert.ok(sql.includes("ase.elementtype = 'AC'"), `${name}: only the wired account element`);
    }
    assert.ok(report.includes('d.ad_client_id = :client_id') && report.includes('f.ad_client_id = :client_id'));
  });

  it('only touches Memo LEAF accounts, in @check and @apply alike', () => {
    for (const [name, sql] of Object.entries({ check, apply })) {
      assert.ok(sql.includes("ev.accounttype = 'M'") && sql.includes("ev.issummary = 'N'"), name);
      assert.ok(sql.includes("'99900000', '99904000', '99900', '99904'"), `${name}: the codes`);
    }
  });

  it('re-parents under the P.G.4 summary account before it re-types to Expense', () => {
    assert.ok(apply.includes("h.value = 'P.G.4' AND h.issummary = 'Y'"));
    const reparent = apply.indexOf('UPDATE ad_treenode');
    const retype = apply.indexOf("SET accounttype = 'E'");
    assert.ok(reparent > -1 && retype > -1 && reparent < retype, 're-parent runs first (its target is "still Memo")');
  });

  it('@check returns a row only while a default leaf is still Memo (idempotent: Expense leaves do not match)', () => {
    assert.ok(check.startsWith('WITH ac AS'));
    assert.ok(check.endsWith('LIMIT 1;'));
    assert.doesNotMatch(check, /accounttype = 'E'/);
  });

  it('@report lists Expense defaults left outside P.G.4 and Memo accounts that still hold a balance', () => {
    assert.ok(report.includes("'not under P.G.4'"));
    assert.ok(report.includes("COALESCE(p.value, '') <> 'P.G.4'"));
    assert.ok(report.includes("'memo balance blocks year close'"));
    assert.ok(report.includes('HAVING SUM(f.amtacctdr - f.amtacctcr) <> 0'));
  });
});
