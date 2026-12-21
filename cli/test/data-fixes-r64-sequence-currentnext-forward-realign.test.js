import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFix, parseFixTimestamp } from '../src/data-fixes/parse-fix.js';

/**
 * @covers cli/src/data-fixes/sql/20261221T150000Z__R64-sequence-currentnext-forward-realign.sql
 *
 * Static + parse validation for R64, the forward-only realignment of AD_Sequence.CURRENTNEXT
 * (ETP-6876, gap N6): it moves a document series to highest issued number + 1 only when it is at
 * or below that number, never lowers it and never writes a document.
 *
 * The repo has no DB harness for data-fixes, so this guards the SQL the fix ships, not its rows.
 * NOT exercisable without a live database (verify on a tenant, read-only @check first): the real
 * max over FC1000000-FC1000002, that FCR/FVR numbers do not leak into FC/FV, the second-run no-op
 * and another tenant's series being untouched. Here those are guarded through the predicate text.
 *
 * Scope (after REVIEW): R64 repairs a series only when the tenant's ledger shows a retired fix
 * that wrote THAT series' CURRENTNEXT as APPLIED, and only counts issued numbers as wide as the
 * current counter. Quotation is deliberately absent: no retired fix touched it.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const FILE = '20261221T150000Z__R64-sequence-currentnext-forward-realign.sql';
const FIX_ID = basename(FILE, '.sql');
const SQL_DIR = join(__dirname, '..', 'src', 'data-fixes', 'sql');
const fix = parseFix(readFileSync(join(SQL_DIR, FILE), 'utf8'), FIX_ID);

const strip = (s) => s.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const norm = (s) => strip(s).replace(/\s+/g, ' ').trim();
const SECTIONS = { check: norm(fix.check), apply: norm(fix.apply), report: norm(fix.report) };

const R31 = '20260902T120000Z__R31-document-sequence-startno';
const R38 = '20260919T120000Z__R38-document-sequence-series-prefixes';
const R39 = '20260922T120000Z__R39-ap-invoice-fc-series';

// The exact series -> retired fix map R64 may repair. The six names are a subset of
// DocumentSequenceHandler.VISIBLE_SEQUENCE_NAMES (com.etendoerp.go, another repo that CI here does
// not check out, so it is not read from that path): Quotation is the seventh and is NOT here.
const SERIES_FIX_MAP = [
  ['AR Invoice', R31], ['AR Invoice', R38],
  ['Standard Order', R31], ['Standard Order', R38],
  ['Purchase Order', R31], ['Purchase Order', R38],
  ['Factura Rectificativa (Ventas)', R38],
  ['Factura Rectificativa (Compras)', R38],
  ['AP Invoice', R39],
];

/** The shared CTE block of a section: everything before the final SELECT/UPDATE statement. */
const ctes = (sql) => sql.slice(0, sql.search(/\) (SELECT 1 FROM series|UPDATE ad_sequence|SELECT sr\.name)/) + 1);
const count = (s, re) => (s.match(re) || []).length;

describe('R64-sequence-currentnext-forward-realign: metadata', () => {
  it('parses with id, gap, type, risk, not opt-in, and all three sections', () => {
    assert.equal(fix.id, 'R64-sequence-currentnext-forward-realign');
    assert.equal(fix.gap, 'N6');
    assert.equal(fix.type, 'sql');
    assert.equal(fix.risk, 'low');
    assert.ok(!fix.optIn, 'must run for every tenant: it is safe on a healthy one');
    for (const [name, sql] of Object.entries(SECTIONS)) assert.ok(sql, `@${name} must be present`);
  });

  it('sorts after R63', () => {
    assert.ok(parseFixTimestamp(FIX_ID).getTime()
      > parseFixTimestamp('20261217T150000Z__R63-summary-tax-line-gross').getTime());
  });
});

describe('R64-sequence-currentnext-forward-realign: tenant scoping', () => {
  for (const [name, sql] of Object.entries(SECTIONS)) {
    it(`@${name} filters every table by ad_client_id = :client_id`, () => {
      assert.equal(count(sql, /\bs\.ad_client_id = :client_id/g) >= 1, true, 'ad_sequence');
      assert.match(sql, /FROM c_invoice i JOIN c_doctype dt ON .*? WHERE i\.ad_client_id = :client_id AND dt\.ad_client_id = :client_id/);
      assert.match(sql, /FROM c_order o JOIN c_doctype dt ON .*? WHERE o\.ad_client_id = :client_id AND dt\.ad_client_id = :client_id/);
      // 1 ad_sequence + 2 x (document + doctype) in the CTEs, plus 1 more on the UPDATE of @apply.
      assert.equal(count(sql, /ad_client_id = :client_id/g), name === 'apply' ? 6 : 5);
    });
  }
});

describe('R64-sequence-currentnext-forward-realign: which documents belong to a series', () => {
  for (const [name, sql] of Object.entries(SECTIONS)) {
    it(`@${name} joins on c_doctypetarget_id, never the document's c_doctype_id`, () => {
      assert.match(sql, /JOIN c_doctype dt ON dt\.c_doctype_id = i\.c_doctypetarget_id/);
      assert.match(sql, /JOIN c_doctype dt ON dt\.c_doctype_id = o\.c_doctypetarget_id/);
      assert.doesNotMatch(sql, /\b[io]\.c_doctype_id\b/);
    });

    it(`@${name} links the series through docnosequence_id`, () => {
      assert.equal(count(sql, /dt\.docnosequence_id/g), 2);
      assert.match(sql, /JOIN issued_documentno d ON d\.ad_sequence_id = sr\.ad_sequence_id/);
    });
  }
});

describe('R64-sequence-currentnext-forward-realign: number parsing', () => {
  for (const [name, sql] of Object.entries(SECTIONS)) {
    it(`@${name} matches the prefix literally and the rest as anchored digits`, () => {
      assert.match(sql, /COALESCE\(s\.prefix, ''\) AS prefix/);
      assert.match(sql, /left\(d\.documentno, length\(sr\.prefix\)\) = sr\.prefix/);
      assert.match(sql, /substr\(d\.documentno, length\(sr\.prefix\) \+ 1\) ~ '\^\[0-9\]\{1,10\}\$'/);
      // The prefix is never fed to a regex, or "F.C+/" would stop meaning those characters.
      assert.doesNotMatch(sql, /~ *sr\.prefix|\|\| *sr\.prefix|sr\.prefix *\|\|/);
    });

    it(`@${name} casts only inside CASE and bounds the overflow at 9999999998`, () => {
      const parsed = sql.match(/parsed AS \((.*?)\), issued AS/)[1];
      assert.equal(count(parsed, /::numeric/g), 2);
      // Every cast sits after the guarding WHEN ... THEN, never in a plain AND.
      assert.match(parsed, /WHEN length\(.*?\) AND left\(.*? AND substr\(.*?\) ~ '\^\[0-9\]\{1,10\}\$' THEN CASE WHEN substr\(.*?\)::numeric <= 9999999998 THEN substr\(.*?\)::numeric END END AS issued_no/);
      assert.doesNotMatch(strip(fix[name]).replace(/\s+/g, ' ').replace(/CASE WHEN .*? END END/, ''), /::numeric/);
    });
  }
});

describe('R64-sequence-currentnext-forward-realign: forward-only guard', () => {
  it('@check fires on currentnext <= max_issued', () => {
    assert.match(SECTIONS.check, /WHERE sr\.currentnext <= i\.max_issued LIMIT 1;$/);
  });

  it('@apply sets max_issued + 1 under the same guard', () => {
    assert.match(SECTIONS.apply, /SET currentnext = i\.max_issued \+ 1,/);
    assert.match(SECTIONS.apply, /AND s\.currentnext <= i\.max_issued;$/);
  });

  it('@report lists the series still at or below an issued number', () => {
    assert.match(SECTIONS.report, /WHERE sr\.currentnext <= i\.max_issued;$/);
  });

  for (const [name, sql] of Object.entries(SECTIONS)) {
    it(`@${name} never uses IS DISTINCT FROM, startno or a lowering comparison`, () => {
      assert.doesNotMatch(sql, /IS DISTINCT FROM/i);
      // The column, not the 'startno' inside the R31 fix_id literal.
      assert.doesNotMatch(sql, /(?<![-\w])startno\b/i);
      assert.doesNotMatch(sql, /currentnext\s*(>=|>|<>|!=)\s*i\.max_issued|s\.currentnext\s*=\s*i\.max_issued/);
    });
  }
});

describe('R64-sequence-currentnext-forward-realign: writes', () => {
  it('@apply is a single UPDATE of ad_sequence touching only currentnext, updated, updatedby', () => {
    assert.equal(count(SECTIONS.apply, /\bUPDATE\b/gi), 1);
    assert.doesNotMatch(SECTIONS.apply, /\b(INSERT|DELETE|TRUNCATE|MERGE)\b/i);
    assert.match(SECTIONS.apply, /UPDATE ad_sequence s SET /);
    const setList = SECTIONS.apply.match(/ SET (.*?) FROM issued i/)[1];
    const cols = setList.split(/,\s*(?=\w+ =)/).map((a) => a.split(' =')[0]);
    assert.deepEqual(cols, ['currentnext', 'updated', 'updatedby']);
    assert.equal(count(SECTIONS.apply, /;/g), 1, 'one statement only');
  });

  it('@check and @report never write', () => {
    for (const name of ['check', 'report']) {
      assert.doesNotMatch(SECTIONS[name], /\b(INSERT|UPDATE|DELETE|TRUNCATE|MERGE)\b/i, name);
    }
  });
});

describe('R64-sequence-currentnext-forward-realign: scope, ledger and width', () => {
  const pairs = (sql) => {
    const values = sql.match(/fix_series\(name, fix_id\) AS \( VALUES (.*?) \), series AS/)[1];
    return [...values.matchAll(/\('([^']*)', '([^']*)'\)/g)].map((m) => [m[1], m[2]]);
  };
  const key = (a) => a.map((p) => p.join(' | ')).sort();

  for (const [name, sql] of Object.entries(SECTIONS)) {
    it(`@${name} maps exactly the six series to the retired fixes that wrote them, no Quotation`, () => {
      assert.deepEqual(key(pairs(sql)), key(SERIES_FIX_MAP));
      assert.doesNotMatch(sql, /Quotation/);
      assert.doesNotMatch(sql, /s\.name IN \(/, 'scope comes from the map, not a name list');
    });

    it(`@${name} requires the ledger to show the fix APPLIED for this tenant, per series`, () => {
      assert.match(sql, /AND EXISTS \( SELECT 1 FROM fix_series f JOIN etgo_data_fix_history h ON h\.fix_id = f\.fix_id WHERE f\.name = s\.name AND h\.remediated_client_id = :client_id AND h\.status = 'APPLIED'\)/);
      assert.equal(count(sql, /h\.status/g), 1);
      // The ledger is System-owned: scoping it by ad_client_id would never match a tenant.
      assert.doesNotMatch(sql, /h\.ad_client_id/);
    });

    it(`@${name} only counts numbers as wide as the current counter`, () => {
      assert.match(sql, /CASE WHEN length\(d\.documentno\) = length\(sr\.prefix\) \+ length\(sr\.currentnext::text\) AND left\(/);
    });

    it(`@${name} takes the max of the issued numbers`, () => {
      assert.match(sql, /issued AS \( SELECT ad_sequence_id, max\(issued_no\) AS max_issued FROM parsed WHERE issued_no IS NOT NULL GROUP BY ad_sequence_id \)/);
      assert.doesNotMatch(sql, /\b(min|avg|sum|count)\(issued_no\)/i);
    });
  }

  it('the map agrees with the retired .sql files: each series is named where that fix writes currentnext', () => {
    const writes = (id) => strip(readFileSync(join(SQL_DIR, `${id}.sql`), 'utf8'))
      .split(';').map((x) => x.replace(/\s+/g, ' ').trim())
      .filter((x) => /^UPDATE ad_sequence\b/i.test(x) && /(\bSET|,) currentnext = /i.test(x));
    for (const id of [R31, R38, R39]) {
      const stmts = writes(id);
      assert.ok(stmts.length >= 1, `${id} must write currentnext`);
      for (const [series] of SERIES_FIX_MAP.filter((p) => p[1] === id)) {
        assert.ok(stmts.some((x) => x.includes(`'${series}'`)), `${id} must write currentnext of ${series}`);
      }
    }
  });

  it('the CTE block is identical in @check, @apply and @report', () => {
    const base = ctes(SECTIONS.check);
    assert.match(base, /^WITH fix_series\(name, fix_id\) AS .*issued AS \(.*GROUP BY ad_sequence_id \)$/);
    assert.equal(ctes(SECTIONS.apply), base);
    assert.equal(ctes(SECTIONS.report), base);
  });

  it('the final statements are exactly the guarded ones', () => {
    const tail = (name) => SECTIONS[name].slice(ctes(SECTIONS[name]).length + 1);
    assert.equal(tail('check'),
      'SELECT 1 FROM series sr JOIN issued i ON i.ad_sequence_id = sr.ad_sequence_id WHERE sr.currentnext <= i.max_issued LIMIT 1;');
    assert.equal(tail('apply'),
      "UPDATE ad_sequence s SET currentnext = i.max_issued + 1, updated = now(), updatedby = '0' FROM issued i "
      + 'WHERE s.ad_client_id = :client_id AND s.ad_sequence_id = i.ad_sequence_id AND s.currentnext <= i.max_issued;');
    assert.match(tail('report'),
      /^SELECT sr\.name AS sequence_name, .* FROM series sr JOIN issued i ON i\.ad_sequence_id = sr\.ad_sequence_id WHERE sr\.currentnext <= i\.max_issued;$/);
  });
});
