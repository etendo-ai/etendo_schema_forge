// @covers artifacts/inventory-stock-report/template-groups.hbs
// @covers artifacts/inventory-stock-report/template-groups-csv.hbs
// @covers artifacts/inventory-stock-report/template-groups-excel.hbs
// @covers artifacts/inventory-stock-movements/template.hbs
// @covers artifacts/inventory-stock-document/template.hbs
/**
 * The deployed report server registers its Handlebars helpers from the CORE package
 * (`registerReportHelpers` in @etendo-ai/schema-forge-cli), not from this repo's copy.
 * A helper a Stock template calls that only exists in the functional copy renders
 * fine in the SPA preview and breaks the PDF in production ("Missing helper").
 *
 * Core is resolved the same way the report plugin does (`loadReportCli`: the published
 * package, or the sibling core under LOCAL_CORE). An unresolvable core FAILS this file
 * on purpose — it never skips. A new helper a Stock template needs must be added to core first: this file fails until the
 * published core carries it.
 */
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Handlebars from 'handlebars';
import { loadReportCli } from '../vite-plugins/report-cli.js';
import { expandBrandingPartial } from './reportBrandingPartialHelper.js';

const ROOT = resolve(import.meta.dirname, '../../..');
const TEMPLATES = [
  'artifacts/inventory-stock-report/template-groups.hbs',
  'artifacts/inventory-stock-report/template-groups-csv.hbs',
  'artifacts/inventory-stock-report/template-groups-excel.hbs',
  'artifacts/inventory-stock-movements/template.hbs',
  'artifacts/inventory-stock-document/template.hbs',
];
// ETP-6719: the guard covers EVERY artifact template, not only Stock: a helper only this repo's
// templates/reports/helpers copy defines (csvSep, csvNum, pctRatio, sheetName) renders locally and
// breaks the deployed report server. A report's own helpers.js is registered as its extras, as the server does.
const ALL_TEMPLATES = readdirSync(resolve(ROOT, 'artifacts'), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) => readdirSync(resolve(ROOT, 'artifacts', d.name))
    .filter((f) => /^template.*\.hbs$/.test(f))
    .map((f) => `artifacts/${d.name}/${f}`))
  .sort();
const BUILTINS = new Set(['if', 'unless', 'each', 'with', 'lookup', 'log']);

function calledHelpers(src) {
  const names = new Set();
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk);
    const isCall = n.type === 'SubExpression' || n.type === 'BlockStatement'
      || (n.type === 'MustacheStatement' && (n.params?.length || n.hash));
    if (isCall && n.path?.original && n.path.type === 'PathExpression') names.add(n.path.original);
    for (const k of Object.keys(n)) if (k !== 'loc') walk(n[k]);
  };
  walk(Handlebars.parse(src));
  return [...names].filter((x) => !BUILTINS.has(x));
}

describe('Stock report templates only call helpers registered by the core helper set', () => {
  let core;
  let hb;

  before(async () => {
    try {
      core = await loadReportCli('report-html-helpers');
    } catch (err) {
      assert.fail(`Cannot resolve @etendo-ai/schema-forge-cli report-html-helpers (published package, `
        + `or ../schema_forge_core with LOCAL_CORE=1): ${err.message}. The Stock templates cannot be `
        + 'verified against the report server helper set; this test does not skip.');
    }
    assert.equal(typeof core.registerReportHelpers, 'function', 'core must export registerReportHelpers');
    hb = Handlebars.create();
    core.registerReportHelpers(hb, '');
  });

  it('globs every artifact template, including the Stock ones', () => {
    assert.ok(ALL_TEMPLATES.length > TEMPLATES.length);
    for (const rel of TEMPLATES) assert.ok(ALL_TEMPLATES.includes(rel), rel);
  });

  for (const rel of ALL_TEMPLATES) {
    it(`${rel}: every helper it calls is registered by core`, () => {
      const used = calledHelpers(readFileSync(resolve(ROOT, rel), 'utf8'));
      const helpersFile = resolve(ROOT, rel, '..', 'helpers.js');
      // Core's own emitted string: its canonical set plus only the functions the report's helpers.js declares.
      const built = core.buildJsreportHelpersString(existsSync(helpersFile) ? readFileSync(helpersFile, 'utf8') : '');
      const emitted = new Set([...built.matchAll(/^(?:async\s+)?function\s+(\w+)\s*\(/gm)].map((m) => m[1]));
      const missing = used.filter((name) => typeof hb.helpers[name] !== 'function' && !emitted.has(name));
      assert.deepEqual(missing, [], `helpers missing from core registerReportHelpers: ${missing.join(', ')}`);
    });
  }

  it('template-groups.hbs renders with core helpers for groupsCompare, each measure and each variation kind', () => {
    const src = expandBrandingPartial(readFileSync(resolve(ROOT, TEMPLATES[0]), 'utf8'));
    const kinds = ['up', 'down', 'zero', 'new'];
    const rows = kinds.map((kind, i) => ({
      qty: 5 + i, qty_ref: 4, qtyVariation: 1, qtyVarKind: kind, qtyVariationPct: kind === 'new' ? null : 12.34,
      value: 10, value_ref: 8, valueVariation: 2, valueVarKind: kind, valueVariationPct: kind === 'zero' ? 0 : 25,
    }));
    const totals = { ...rows[0] };
    for (const groupsMeasure of ['units', 'value', 'both']) {
      for (const groupsCompare of [true, false]) {
        const meta = { labels: {}, filters: [], groupsCompare, groupsMeasure, groupsTotals: totals,
          groupsKpis: { stockValue: 10, stockValueRef: 8, units: 5, unitsRef: 4 } };
        assert.doesNotThrow(() => hb.compile(src)({ meta, rows }),
          `render failed (measure=${groupsMeasure}, groupsCompare=${groupsCompare})`);
      }
    }
  });
});
