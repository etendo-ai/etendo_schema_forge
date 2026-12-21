import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFix, parseFixTimestamp } from '../src/data-fixes/parse-fix.js';

/**
 * @covers cli/src/data-fixes/sql/20261217T150000Z__R63-summary-tax-line-gross.sql
 *
 * Static + parse validation for the R63 corrective data-fix: recompute the stored line gross
 * (C_OrderLine / C_InvoiceLine.Line_Gross_Amount) of lines taxed with a SUMMARY tax.
 *
 * Like every other data-fix suite here (R50, R62, ...), this guards the SQL the fix ships, not
 * its rows: the repo has no DB harness for data-fixes. NOT exercisable without a live database
 * (verify on a tenant, read-only first): the rounded values (135 at -3% -> 130.95, 100 at +6% ->
 * 106.00, -13.50 -> -13.10, plain 21% unchanged, inactive child counted), that only
 * line_gross_amount changes and the triggers are back on, the second-run no-op, that another
 * tenant's rows are untouched, and that @check does not error when the optional fiscal tables
 * (verifactu / SII / TicketBAI) are absent. Here those are guarded through the predicate text.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const FILE = '20261217T150000Z__R63-summary-tax-line-gross.sql';
const FIX_ID = basename(FILE, '.sql');
const fix = parseFix(readFileSync(join(__dirname, '..', 'src', 'data-fixes', 'sql', FILE), 'utf8'), FIX_ID);
const strip = (s) => s.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const norm = (s) => strip(s).replace(/\s+/g, ' ').trim();
const check = norm(fix.check);
const report = norm(fix.report);
const stmts = strip(fix.apply).split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
const [createStmt, insOrder, insInvoice, disableStmt, updOrder, updInvoice, enableStmt] = stmts;

const CORRECT = 'round(l.linenetamt + l.linenetamt * tx.srate / 100, cur.stdprecision::int)';
const SIMPLE_TAX = [
  "HAVING NOT BOOL_OR(c.cascade = 'Y' OR COALESCE(c.baseamount, 'LNA') <> 'LNA'",
  "OR c.issummary = 'Y' OR c.c_taxbase_id IS NOT NULL)",
];
const COMMON_PREDICATE = [
  'l.line_gross_amount <> 0',
  `l.line_gross_amount <> ${CORRECT}`,
  'COALESCE(l.gross_unit_price, 0) = 0',
  "COALESCE(pl.istaxincluded, 'N') <> 'Y'",
];
const FISCAL_TABLES = ['etvfac_c_invoice_verifactu', 'aeatsii_facturas', 'tbai_syncinvoice'];

describe('R63-summary-tax-line-gross: metadata', () => {
  it('parses with id, gap, type, risk and all three sections, sorted after R62', () => {
    assert.equal(fix.id, 'R63-summary-tax-line-gross');
    assert.equal(fix.gap, 'N11');
    assert.equal(fix.type, 'sql');
    assert.equal(fix.risk, 'medium');
    assert.ok(check && fix.apply && report, 'check / apply / report must all be present');
    assert.ok(
      parseFixTimestamp(FIX_ID).getTime() > parseFixTimestamp('20261215T120000Z__R62-cogs-ipv-expense-under-pg4').getTime(),
    );
  });
});

describe('R63-summary-tax-line-gross: tenant scoping and correct value', () => {
  it('scopes @check, @report and both sides of every join/update to :client_id', () => {
    for (const [name, sql] of [['@check', check], ['@report', report]]) {
      for (const alias of ['l', 'o', 'i']) {
        assert.ok(sql.includes(`${alias}.ad_client_id = :client_id`), `${name} misses ${alias} tenant filter`);
      }
    }
    for (const [name, sql] of [['order backup', insOrder], ['invoice backup', insInvoice]]) {
      assert.ok(sql.includes('l.ad_client_id = :client_id'), `${name} misses line tenant filter`);
    }
    for (const [name, sql] of [['order update', updOrder], ['invoice update', updInvoice]]) {
      assert.ok(sql.includes('b.ad_client_id = :client_id'), `${name} misses backup tenant filter`);
      assert.ok(sql.includes('l.ad_client_id = :client_id'), `${name} misses line tenant filter`);
    }
  });

  it('uses the same rounded formula (children rate sum, document-currency precision) everywhere', () => {
    for (const [name, sql] of [['@check', check], ['order backup', insOrder], ['invoice backup', insInvoice]]) {
      assert.ok(sql.includes(CORRECT), `${name} misses the shared formula`);
      assert.ok(sql.includes('SUM(c.rate) AS srate'), `${name} must sum the CHILD rates`);
      assert.ok(sql.includes('c.parent_tax_id = p.c_tax_id'), `${name} misses the parent/child join`);
    }
    // An inactive child must still count in the rate (core triggers loop them with no IsActive filter).
    assert.doesNotMatch(`${check} ${insOrder} ${insInvoice}`, /c\.isactive/i);
    assert.doesNotMatch(`${check} ${insOrder} ${insInvoice}`, /round\([^)]*,\s*2\s*\)/i, 'precision must not be hard-coded');
  });
});

describe('R63-summary-tax-line-gross: exclusions are in every predicate', () => {
  it('limits the fix to simple summary taxes (no cascade, tax-on-tax, tax base or nested summary)', () => {
    for (const [name, sql] of [['@check', check], ['order backup', insOrder], ['invoice backup', insInvoice]]) {
      for (const clause of SIMPLE_TAX) assert.ok(sql.includes(clause), `${name} misses: ${clause}`);
    }
  });

  it('skips stored 0, an already-correct gross, tax-included lines and tax-included price lists', () => {
    for (const [name, sql] of [['@check', check], ['order backup', insOrder], ['invoice backup', insInvoice]]) {
      for (const clause of COMMON_PREDICATE) assert.ok(sql.includes(clause), `${name} misses: ${clause}`);
    }
  });

  it('skips posting-in-progress and fiscally registered invoices, but only for invoices', () => {
    for (const [name, sql] of [['@check', check], ['invoice backup', insInvoice]]) {
      assert.ok(sql.includes("COALESCE(i.posted, 'N') <> 'i'"), `${name} misses the posted='i' guard`);
      assert.ok(sql.includes('i.c_invoice_id NOT IN ('), `${name} misses the fiscal exclusion`);
    }
    assert.doesNotMatch(insOrder, /posted|fiscal|verifactu/i);
  });

  it('reads the optional fiscal tables only through to_regclass-guarded dynamic SQL', () => {
    for (const [name, sql] of [['@check', check], ['invoice backup', insInvoice], ['@report', report]]) {
      for (const table of FISCAL_TABLES) {
        assert.ok(sql.includes(`to_regclass('${table}') IS NOT NULL THEN 'SELECT c_invoice_id FROM ${table}'`),
          `${name}: ${table} must be guarded by to_regclass`);
      }
      assert.ok(sql.includes("'SELECT NULL::varchar AS c_invoice_id WHERE false'"), `${name} misses the all-absent fallback`);
    }
    // No static reference to an optional table outside the guarded string.
    for (const table of FISCAL_TABLES) {
      assert.doesNotMatch(check.replaceAll(`to_regclass('${table}')`, '').replaceAll(`FROM ${table}'`, ''),
        new RegExp(`\\b${table}\\b`), `${table} referenced unguarded in @check`);
    }
  });
});

describe('R63-summary-tax-line-gross: apply is a bypassed, backed-up, idempotent single-column update', () => {
  it('runs exactly: backup table, two backups, triggers off, two updates, triggers on', () => {
    assert.equal(stmts.length, 7);
    assert.match(createStmt, /^CREATE TABLE IF NOT EXISTS etgo_r63_line_gross_backup/);
    assert.match(insOrder, /^INSERT INTO etgo_r63_line_gross_backup/);
    assert.match(insInvoice, /^INSERT INTO etgo_r63_line_gross_backup/);
    assert.equal(disableStmt, 'SELECT ad_disable_triggers()');
    assert.match(updOrder, /^UPDATE c_orderline l /);
    assert.match(updInvoice, /^UPDATE c_invoiceline l /);
    assert.equal(enableStmt, 'SELECT ad_enable_triggers()');
  });

  it('keeps old and new values in the backup, keyed per line, and survives a re-run', () => {
    assert.ok(createStmt.includes('old_gross') && createStmt.includes('new_gross'));
    assert.ok(createStmt.includes('PRIMARY KEY (table_name, line_id)'));
    for (const sql of [insOrder, insInvoice]) {
      assert.ok(sql.includes('ON CONFLICT (table_name, line_id) DO UPDATE'));
      assert.ok(sql.includes("l.line_gross_amount, "), 'old value saved');
    }
    assert.ok(insOrder.includes("SELECT 'c_orderline'") && insInvoice.includes("SELECT 'c_invoiceline'"));
    assert.doesNotMatch(strip(fix.apply), /\b(DROP|TRUNCATE|DELETE FROM)\b/i, 'backup must never be dropped or purged');
  });

  it('writes only line_gross_amount, from the backup, and only while the stored value is still the old one', () => {
    for (const sql of [updOrder, updInvoice]) {
      assert.match(sql, /SET line_gross_amount = b\.new_gross FROM etgo_r63_line_gross_backup b/);
      assert.equal((sql.match(/\bSET\b/g) || []).length, 1);
      assert.equal(sql.split(' WHERE ')[0].match(/=/g).length, 1, 'only one column assigned');
      assert.ok(sql.includes('l.line_gross_amount = b.old_gross'));
      assert.ok(sql.includes('b.backed_up = now()'), 'only this run\'s backup rows may be applied (stale rows excluded)');
      assert.ok(sql.includes('l.line_gross_amount <> b.new_gross'), 'second run must be a no-op');
    }
    assert.doesNotMatch(strip(fix.apply), /\b(linenetamt|updated|updatedby|c_orderlinetax|c_invoicelinetax)\s*=/i);
    assert.doesNotMatch(strip(fix.apply), /UPDATE\s+c_(order|invoice)\s/i, 'headers are not touched');
  });

  it('scopes each update to its own table through the backup row', () => {
    assert.ok(updOrder.includes("b.table_name = 'c_orderline' AND b.line_id = l.c_orderline_id"));
    assert.ok(updInvoice.includes("b.table_name = 'c_invoiceline' AND b.line_id = l.c_invoiceline_id"));
  });
});

describe('R63-summary-tax-line-gross: @report lists each exclusion reason', () => {
  it('names every reason it leaves a line alone', () => {
    for (const reason of [
      'NOT recomputed: complex summary tax',
      'left alone: stored gross is 0',
      'NOT fixed: tax-included line',
      'NOT fixed: tax-included price list',
      'NOT fixed: invoice posting in progress',
      'NOT fixed: invoice already registered with a fiscal system',
    ]) {
      assert.ok(report.includes(reason), `@report misses: ${reason}`);
    }
  });

  it('is read-only and only selects the excluded lines', () => {
    assert.doesNotMatch(report, /\b(INSERT|UPDATE|DELETE|DROP|CREATE)\b/);
    assert.ok(report.includes('WHERE complex OR g = 0 OR (g <> c AND (has_gup OR tax_incl OR posting OR fiscal_sent))'));
  });
});
