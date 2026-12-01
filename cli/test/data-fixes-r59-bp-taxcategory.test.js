// @covers cli/src/data-fixes/sql/20261130T120000Z__R59-bp-taxcategory-system.sql
// @covers cli/src/data-fixes/sql/20261130T120100Z__R59-bp-taxcategory-tenant-remap.sql
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFix } from '../src/data-fixes/parse-fix.js';

/**
 * Static + parse validation for the two R59 data-fixes that move the 23 BP tax categories to System
 * and remap every tenant onto them. The fixes repeat the same (id, name) table in nine VALUES blocks
 * and the System ids are the ones the localization dataset ships, so what can silently drift is: a
 * pair diverging between blocks, a statement losing its tenant scope, @check and @apply no longer
 * matching the same rows (the fix would never converge), and the missing-System-twin guard.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const SQL_DIR = join(__dirname, '..', 'src', 'data-fixes', 'sql');
const SYSTEM_FILE = '20261130T120000Z__R59-bp-taxcategory-system.sql';
const REMAP_FILE = '20261130T120100Z__R59-bp-taxcategory-tenant-remap.sql';
// The dataset lives in a sibling module checkout (not part of this repo's CI checkout), so the
// cross-check against it runs only where that checkout exists.
const DATASET_XML = join(__dirname, '..', '..', '..', 'modules', 'com.etendoerp.go.localization.es.data',
  'referencedata', 'standard', 'Spanish_Fiscal_Taxes_Go.xml');

const load = (file) => parseFix(readFileSync(join(SQL_DIR, file), 'utf8'), basename(file, '.sql'));
const stripComments = (s) => s.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const norm = (s) => stripComments(s).replace(/\s+/g, ' ').trim();

/** Every `(VALUES ...)` block of a section, with the CTE/alias text that precedes it. */
function valuesBlocks(sql) {
  const blocks = [];
  const re = /(\w+)?\s*(\([^()]*\))?\s*AS\s*\(VALUES|JOIN\s*\(VALUES/g;
  let m;
  while ((m = re.exec(sql)) !== null) {
    const start = re.lastIndex;
    const close = /\n\s*\)/.exec(sql.slice(start));
    const body = sql.slice(start, close ? start + close.index : sql.length);
    const tuples = [...body.matchAll(/^\s*\((.*)\),?\s*$/gm)]
      .map((t) => [...t[1].matchAll(/'([^']*)'/g)].map((v) => v[1]));
    blocks.push({ cte: m[1] ?? 'join', tuples });
  }
  return blocks;
}

const pairKey = ([id, name]) => `${id}|${name}`;
const sortedPairs = (tuples) => tuples.map((t) => pairKey([t[0], t[1]])).sort();

/** Split @apply into statements, keeping the DO $$ ... $$ block whole. */
function statements(sql) {
  const clean = stripComments(sql);
  const out = [];
  const doBlock = clean.match(/DO \$\$[\s\S]*?END \$\$;/);
  let rest = clean;
  if (doBlock) {
    out.push(doBlock[0]);
    rest = clean.replace(doBlock[0], '');
  }
  for (const s of rest.split(/;\s*(?:\n|$)/)) if (s.trim()) out.push(s.trim());
  return { out, doFirst: !!doBlock && clean.trim().startsWith('DO $$') };
}

const ID_RE = /^[0-9A-F]{32}$/;

const system = load(SYSTEM_FILE);
const remap = load(REMAP_FILE);

// The canonical 23 pairs: the first block of the remap @check.
const CANONICAL = sortedPairs(valuesBlocks(remap.check)[0].tuples);
const CANONICAL_IDS = new Set(CANONICAL.map((p) => p.split('|')[0]));

describe('R59 BP tax category fixes — parse', () => {
  it('parses the System fix with @check and @apply and no @report', () => {
    assert.equal(system.id, 'R59-bp-taxcategory-system');
    assert.equal(system.type, 'sql');
    assert.ok(system.check.trim().length > 0, 'system @check');
    assert.ok(system.apply.trim().length > 0, 'system @apply');
    assert.equal(system.report.trim(), '');
  });

  it('parses the tenant remap with @check, @apply and @report', () => {
    assert.equal(remap.id, 'R59-bp-taxcategory-tenant-remap');
    assert.equal(remap.type, 'sql');
    for (const name of ['check', 'apply', 'report']) {
      assert.ok(remap[name].trim().length > 0, `remap @${name}`);
    }
  });

  it('orders the System fix before the tenant remap (lexical == chronological)', () => {
    assert.ok(SYSTEM_FILE < REMAP_FILE);
  });
});

describe('R59 BP tax category fixes — the 23 (id, name) pairs', () => {
  it('has 23 distinct ids and 23 distinct names in the canonical table', () => {
    assert.equal(CANONICAL.length, 23);
    assert.equal(CANONICAL_IDS.size, 23);
    assert.equal(new Set(CANONICAL.map((p) => p.split('|')[1])).size, 23);
    for (const id of CANONICAL_IDS) assert.match(id, ID_RE);
  });

  it('carries the identical pairs in every VALUES block of the tenant remap', () => {
    const blocks = ['check', 'apply', 'report'].flatMap((s) => valuesBlocks(remap[s]));
    // 1 @check + 1 guard + 4 @apply statements + 1 @report.
    assert.equal(blocks.length, 7);
    for (const [i, b] of blocks.entries()) {
      assert.deepEqual(sortedPairs(b.tuples), CANONICAL, `remap VALUES block #${i + 1}`);
    }
  });

  it('carries the identical pairs in both cats blocks of the System fix', () => {
    const cats = ['check', 'apply'].flatMap((s) => valuesBlocks(system[s])).filter((b) => b.cte === 'cats');
    assert.equal(cats.length, 2);
    for (const b of cats) {
      assert.ok(b.tuples.every((t) => t.length === 4), 'cats tuple = (id, name, description, declarable)');
      assert.deepEqual(sortedPairs(b.tuples), CANONICAL);
      assert.ok(b.tuples.every((t) => t[3] === 'Y' || t[3] === 'N'), 'declarable is Y/N');
    }
  });

  it('links taxes only to one of the 23 System ids, with the same links in @check and @apply', () => {
    const links = ['check', 'apply'].map((s) => valuesBlocks(system[s]).find((b) => b.cte === 'links'));
    assert.ok(links[0] && links[1], 'a links block in @check and in @apply');
    const asKeys = (b) => b.tuples.map((t) => `${t[0]}|${t[1]}`).sort();
    assert.deepEqual(asKeys(links[0]), asKeys(links[1]));
    assert.ok(links[0].tuples.length > 0);
    const taxIds = new Set();
    for (const [taxId, catId] of links[0].tuples) {
      assert.match(taxId, ID_RE);
      assert.ok(CANONICAL_IDS.has(catId), `tax ${taxId} links unknown category ${catId}`);
      assert.ok(!taxIds.has(taxId), `tax ${taxId} linked twice`);
      taxIds.add(taxId);
    }
  });

  it('matches the BP tax categories of the Spanish_Fiscal_Taxes_Go dataset', {
    skip: !existsSync(DATASET_XML) && 'sibling com.etendoerp.go.localization.es.data checkout not present',
  }, () => {
    const xml = readFileSync(DATASET_XML, 'utf8');
    const decode = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const pairs = [...xml.matchAll(
      /<BusinessPartnerTaxCategory id="([0-9A-F]{32})"[^>]*>[\s\S]*?<name>([^<]*)<\/name>[\s\S]*?<\/BusinessPartnerTaxCategory>/g,
    )].map((m) => pairKey([m[1], decode(m[2])])).sort();
    assert.deepEqual(pairs, CANONICAL);
  });
});

describe('R59-bp-taxcategory-system — System scope', () => {
  const check = norm(system.check);
  const apply = norm(system.apply);

  it('creates categories only when run for the System client', () => {
    assert.ok(check.includes("WHERE cl.ad_client_id = :client_id AND cl.ad_client_id = '0'"), '@check');
    assert.ok(apply.includes("WHERE cl.ad_client_id = :client_id AND cl.ad_client_id = '0'"), '@apply INSERT');
    assert.ok(apply.includes("SELECT c.id, cl.ad_client_id, '0', 'Y',"), 'inserted rows are System-owned');
  });

  it('links a tax only of the run client and only to a category of that same client', () => {
    assert.ok(apply.includes('AND t.ad_client_id = :client_id'));
    assert.ok(apply.includes('WHERE b.c_bp_taxcategory_id = l.cat_id AND b.ad_client_id = :client_id'));
  });

  it('never deletes and never overwrites a category set by hand', () => {
    assert.doesNotMatch(stripComments(system.apply), /\bDELETE\b/i);
    assert.ok(apply.includes('AND t.c_bp_taxcategory_id IS NULL'));
  });

  it('uses the same matching predicates in @check and @apply', () => {
    const missingCat = 'NOT EXISTS (SELECT 1 FROM c_bp_taxcategory b WHERE b.c_bp_taxcategory_id = c.id)';
    assert.ok(check.includes(missingCat) && apply.includes(missingCat), 'missing-category predicate');
    assert.ok(check.includes('JOIN links l ON l.tax_id = t.c_tax_id WHERE t.ad_client_id = :client_id'
      + ' AND t.c_bp_taxcategory_id IS NULL'), '@check unlinked-tax predicate');
    assert.ok(apply.includes('WHERE t.c_tax_id = l.tax_id AND t.ad_client_id = :client_id'
      + ' AND t.c_bp_taxcategory_id IS NULL'), '@apply unlinked-tax predicate');
  });
});

describe('R59-bp-taxcategory-tenant-remap — tenant scope and safety', () => {
  const { out: applyStmts, doFirst } = statements(remap.apply);

  it('scopes every table it reads or writes by :client_id (the System twin lookup by \'0\')', () => {
    const sections = { check: [stripComments(remap.check)], apply: applyStmts, report: [stripComments(remap.report)] };
    for (const [name, stmts] of Object.entries(sections)) {
      for (const stmt of stmts) {
        const refs = [...stmt.matchAll(/\b(?:FROM|JOIN|UPDATE)\s+(c_bp_taxcategory|c_bpartner|c_tax)\s+(\w+)/g)];
        assert.ok(refs.length > 0 || !/\b(SELECT|UPDATE)\b/.test(stmt), `${name}: statement touches no table`);
        for (const [, table, alias] of refs) {
          const scope = alias === 'sb' ? `${alias}.ad_client_id = '0'` : `${alias}.ad_client_id = :client_id`;
          assert.ok(stmt.includes(scope), `${name}: ${table} ${alias} must be scoped by ${scope}`);
        }
      }
    }
  });

  it('has the four UPDATEs plus the guard in @apply, and no DELETE anywhere', () => {
    const updates = applyStmts.filter((s) => /\bUPDATE\s+\w+/.test(s) && !s.startsWith('DO $$'));
    assert.deepEqual(updates.map((s) => s.match(/\bUPDATE\s+(\w+)/)[1]),
      ['c_bpartner', 'c_bpartner', 'c_tax', 'c_bp_taxcategory']);
    for (const name of ['check', 'apply', 'report']) {
      assert.doesNotMatch(stripComments(remap[name]), /\bDELETE\b/i, `${name}: no DELETE`);
    }
  });

  it('deactivates the per-client copies with isactive = \'N\' (never deletes them)', () => {
    const deactivate = norm(applyStmts.find((s) => /UPDATE c_bp_taxcategory b/.test(s)));
    assert.ok(deactivate.includes("SET isactive = 'N'"));
    assert.ok(deactivate.includes("WHERE b.ad_client_id = :client_id AND b.name = s.name AND b.isactive = 'Y'"));
  });

  it('raises before any UPDATE when a System twin is missing', () => {
    assert.ok(doFirst, 'the guard is the first statement of @apply');
    const guard = norm(applyStmts[0]);
    assert.ok(guard.includes('IF EXISTS ('));
    assert.ok(guard.includes('WHERE b.ad_client_id = :client_id AND NOT EXISTS (SELECT 1 FROM c_bp_taxcategory sb'
      + " WHERE sb.c_bp_taxcategory_id = s.id AND sb.ad_client_id = '0')"));
    assert.match(guard, /THEN RAISE EXCEPTION 'R59: [^']*R59-bp-taxcategory-system[^']*'; END IF;/);
  });

  it('reports only the active per-client categories that are not one of the 23 names', () => {
    const report = norm(remap.report);
    assert.ok(report.includes("WHERE b.ad_client_id = :client_id AND b.isactive = 'Y'"
      + ' AND NOT EXISTS (SELECT 1 FROM sys s WHERE s.name = b.name)'));
  });
});

describe('R59-bp-taxcategory-tenant-remap — @check and @apply match the same rows', () => {
  const check = norm(remap.check);
  const apply = norm(remap.apply);

  it('matches per-client copies by name to the 23 System ids in both sections', () => {
    assert.ok(check.includes('FROM c_bp_taxcategory b JOIN sys s ON s.name = b.name WHERE b.ad_client_id = :client_id'));
    const mapCte = 'm AS ( SELECT b.c_bp_taxcategory_id AS old_id, s.id AS new_id FROM c_bp_taxcategory b'
      + ' JOIN sys s ON s.name = b.name WHERE b.ad_client_id = :client_id )';
    assert.equal(apply.split(mapCte).length - 1, 3, 'the same old->new map feeds the three remap UPDATEs');
  });

  it('every condition @check fires on is cleared by an @apply statement', () => {
    // active copy -> deactivated
    assert.ok(check.includes("b.isactive = 'Y'"));
    assert.ok(apply.includes("SET isactive = 'N'"));
    // referenced as SO / PO category by a business partner of the tenant -> remapped
    assert.ok(check.includes('bp.ad_client_id = :client_id AND (bp.so_bp_taxcategory_id = b.c_bp_taxcategory_id'
      + ' OR bp.po_bp_taxcategory_id = b.c_bp_taxcategory_id)'));
    assert.ok(apply.includes('SET so_bp_taxcategory_id = m.new_id'));
    assert.ok(apply.includes('WHERE bp.ad_client_id = :client_id AND bp.so_bp_taxcategory_id = m.old_id'));
    assert.ok(apply.includes('SET po_bp_taxcategory_id = m.new_id'));
    assert.ok(apply.includes('WHERE bp.ad_client_id = :client_id AND bp.po_bp_taxcategory_id = m.old_id'));
    // referenced by a client-level tax -> remapped
    assert.ok(check.includes('t.ad_client_id = :client_id AND t.c_bp_taxcategory_id = b.c_bp_taxcategory_id'));
    assert.ok(apply.includes('SET c_bp_taxcategory_id = m.new_id'));
    assert.ok(apply.includes('WHERE t.ad_client_id = :client_id AND t.c_bp_taxcategory_id = m.old_id'));
  });
});
