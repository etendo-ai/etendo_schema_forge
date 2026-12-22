// @covers artifacts/inventory-stock-report/helpers.js
// @covers artifacts/inventory-stock-report/template-csv.hbs
// @covers artifacts/inventory-stock-report/template-excel.hbs
// @covers artifacts/inventory-stock-report/template.hbs
// @covers artifacts/inventory-stock-report/template-groups.hbs
// @covers artifacts/inventory-stock-report/template-groups-excel.hbs
// @covers artifacts/inventory-stock-report/template-groups-csv.hbs
// @covers artifacts/inventory-stock-report/report-contract.json
// @covers artifacts/inventory-stock-movements/report-contract.json
// @covers artifacts/inventory-stock-movements/template.hbs
// @covers artifacts/inventory-stock-document/template.hbs
/**
 * ETP-5013 follow-up — the grouped ("Agrupar por") layout used to show a
 * plain group-break row (a single <td> with the group's name) inside ONE
 * continuous <tbody>, sharing a single <thead> for the whole table. Once the
 * band's fill became the same muted gray as every other row (the grayscale
 * redesign earlier this session), the break barely stood out ("no se llega
 * a diferenciar bien").
 *
 * Now matches report-general-ledger's own grouped layout: one bordered
 * `.stock-card` per group, each with its OWN `<table>`/`<thead>` — a card
 * opens right before the FIRST row of its group and closes right after the
 * LAST row of the PREVIOUS group, using the existing `isGroupBreak` helper
 * plus `{{#unless @first}}` to skip closing a card that was never opened,
 * with the trailing card closed once, unconditionally, after the loop.
 *
 * The ungrouped (flat) layout — no `meta.dimensionField` — is untouched: a
 * single table, no cards, exactly as before.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Handlebars from 'handlebars';
import { registerReportHelpers, createReportHelpers } from '../../../templates/reports/helpers/report-html-helpers.js';
import { expandBrandingPartial } from './reportBrandingPartialHelper.js';
import { loadReportCli } from '../vite-plugins/report-cli.js';

const ARTIFACT_DIR = resolve(import.meta.dirname, '../../../artifacts/inventory-stock-report');

const LABELS = {
  productSearchKey: 'Clave', product: 'Producto', warehouse: 'Almacen', category: 'Categoría',
  uom: 'UdM', qtyOnHand: 'Stock Disponible', unitCost: 'Coste Unitario', totalValuation: 'Valoración',
  groupsNoHistory: 'Sin historial de stock',
};

function row(overrides) {
  return {
    productSearchKey: 'SK-000', product: 'X', warehouse: 'Y', category: 'Z', uom: 'Unit',
    qtyOnHand: 1, unitCost: 1, totalValuation: 1,
    ...overrides,
  };
}

function render(meta, rows) {
  const hb = Handlebars.create();
  const helpersCode = readFileSync(resolve(ARTIFACT_DIR, 'helpers.js'), 'utf8');
  // The browser preview registers ONLY the canonical helper set (helpers.js is read
  // for number-format options, never executed), so template.hbs must render with
  // nothing else. Registering a per-report helper here would mask a "Missing helper".
  registerReportHelpers(hb, helpersCode);
  const templateSrc = readFileSync(resolve(ARTIFACT_DIR, 'template.hbs'), 'utf8');
  const template = hb.compile(expandBrandingPartial(templateSrc));
  return template({ meta: { labels: LABELS, filters: [], ...meta }, rows });
}

describe('inventory-stock-report — grouped layout renders one card per group (ETP-5013 follow-up)', () => {
  const rows = [
    row({ productSearchKey: 'SK-001', product: 'Artículo A', warehouse: 'Almacen A' }),
    row({ productSearchKey: 'SK-001', product: 'Artículo A', warehouse: 'Almacen B' }),
    row({ productSearchKey: 'SK-002', product: 'Artículo B', warehouse: 'Almacen A' }),
    row({ productSearchKey: 'SK-003', product: 'Artículo C', warehouse: 'Almacen B' }),
  ];

  it('wraps every group in its own bordered .stock-card, inside .stock-cards', () => {
    const html = render({ dimensionField: 'product' }, rows);
    assert.ok(html.includes('class="stock-cards"'), 'expected a .stock-cards wrapper');
    const cardOccurrences = [...html.matchAll(/class="stock-card"/g)];
    assert.equal(cardOccurrences.length, 3, 'expected one .stock-card per distinct product (Artículo A, Artículo B, Artículo C)');
  });

  it('each card carries its OWN <thead>, not a header shared across groups', () => {
    const html = render({ dimensionField: 'product' }, rows);
    const theadOccurrences = [...html.matchAll(/<thead>/g)];
    assert.equal(theadOccurrences.length, 3, 'expected one <thead> per group, not one shared thead');
  });

  it('the group name renders as the value, with a dimensionLabel chip appearing FIRST (matching report-general-ledger, ETP-5128)', () => {
    const html = render({ dimensionField: 'product', dimensionLabel: 'Producto' }, rows);
    // Order is chip-then-value since ETP-5013 (template.hbs line 57); the names are
    // neutral because ETP-5079 deleted the demo products this used to name.
    assert.match(html, /<span class="chip">Producto<\/span><span class="value">Artículo A<\/span>/);
    assert.match(html, /<span class="chip">Producto<\/span><span class="value">Artículo B<\/span>/);
    assert.match(html, /<span class="chip">Producto<\/span><span class="value">Artículo C<\/span>/);
  });

  it('no longer renders the old flat group-header row', () => {
    const html = render({ dimensionField: 'product' }, rows);
    assert.doesNotMatch(html, /class="group-header"/);
  });

  it('produces well-formed HTML: every opened <table> and <div class="stock-card"> is closed the same number of times', () => {
    const html = render({ dimensionField: 'product' }, rows);
    const openTables = (html.match(/<table class="report-table"[^>]*>/g) || []).length;
    const closeTables = (html.match(/<\/table>/g) || []).length;
    assert.equal(openTables, 3);
    assert.equal(closeTables, 3);
    const openCards = (html.match(/<div class="stock-card">/g) || []).length;
    // Every stock-card div closes with a plain </div> right after </table> —
    // count matched <div class="stock-card"> opens against total row count
    // context instead of a blind global </div> count (too many unrelated
    // closing divs in the rest of the page to count meaningfully).
    assert.equal(openCards, 3);
  });

  it('the last group\'s card is properly closed (no dangling content after the report-container)', () => {
    const html = render({ dimensionField: 'product' }, rows);
    assert.match(html, /<\/tbody>\s*<\/table>\s*<\/div>\s*<\/div>\s*(<div class="print-only-footer-note">.*<\/div>\s*)?<\/div><\/body><\/html>/s);
  });
});

describe('inventory-stock-report — flat (ungrouped) layout is untouched (ETP-5013 follow-up)', () => {
  it('renders a single table, no .stock-card wrapper', () => {
    const html = render({ dimensionField: '' }, [row({ productSearchKey: 'SK-001', product: 'Artículo A' })]);
    // The .stock-card* rules are always present in the inlined <style> block
    // (CSS declarations aren't conditional) — check the MARKUP usage, not
    // the stylesheet, is absent from the flat/ungrouped body.
    assert.doesNotMatch(html, /class="stock-cards?"/);
    const tableOccurrences = [...html.matchAll(/<table class="report-table"[^>]*>/g)];
    assert.equal(tableOccurrences.length, 1);
  });

  it('shows all 3 dimension columns (product, warehouse, category) when ungrouped', () => {
    const html = render({ dimensionField: '' }, [row({ product: 'Artículo A', warehouse: 'Almacen A', category: 'Otros' })]);
    assert.match(html, /<th style="width: 18%">Producto<\/th>/);
    assert.match(html, /<th style="width: 14%">Almacen<\/th>/);
    assert.match(html, /<th style="width: 14%">Categoría<\/th>/);
  });
});

// ---------------------------------------------------------------------------
// A product with no cost reaches the report as unitCost/totalValuation = null.
// It must render the "\u2014" placeholder (same as Warehouse > Products) in every
// output — never 0, never an empty cell, never the literal NaN html-to-xlsx writes
// for a data-cell-type="number" cell holding no number.
// ---------------------------------------------------------------------------
function loadHelperFns() {
  const code = readFileSync(resolve(ARTIFACT_DIR, 'helpers.js'), 'utf8');
  // round2 / numCellType are canonical (ETP-6084); only dashIfBlank is this report's own.
  const { round2, numCellType } = createReportHelpers();
  return { round2, numCellType, ...new Function(`${code}; return { dashIfBlank };`)() };
}

function renderTemplate(file, rows) {
  const hb = Handlebars.create();
  registerReportHelpers(hb, readFileSync(resolve(ARTIFACT_DIR, 'helpers.js'), 'utf8'));
  // Report-specific helpers (loaded by jsreport from helpers.js) registered explicitly.
  const { round2, numCellType, dashIfBlank } = loadHelperFns();
  hb.registerHelper('round2', round2);
  hb.registerHelper('dashIfBlank', dashIfBlank);
  hb.registerHelper('numCellType', numCellType);
  const tpl = hb.compile(readFileSync(resolve(ARTIFACT_DIR, file), 'utf8'));
  return tpl({ meta: { labels: LABELS }, rows });
}

const COST_ROWS = [
  row({ productSearchKey: 'P1', product: 'With cost', qtyOnHand: 10, unitCost: 9.56, totalValuation: 95.6 }),
  row({ productSearchKey: 'P2', product: 'No cost', qtyOnHand: 5, unitCost: null, totalValuation: null }),
  row({ productSearchKey: 'P3', product: 'Zero cost', qtyOnHand: 3, unitCost: 0, totalValuation: 0 }),
];

describe('inventory-stock-report helpers — round2 / numCellType with missing cost', () => {
  const { round2, numCellType } = loadHelperFns();

  it('round2 returns an empty string for null, undefined and empty string', () => {
    assert.equal(round2(null), '');
    assert.equal(round2(undefined), '');
    assert.equal(round2(''), '');
  });

  it('round2 keeps a real zero as 0 and rounds numbers to 2 decimals', () => {
    assert.equal(round2(0), 0);
    assert.equal(round2(9.56), 9.56);
    assert.equal(round2(12.345), Math.round(12.345 * 100) / 100);
    assert.equal(round2(1.2), 1.2);
  });

  it('round2 returns an empty cell for a non-numeric string (canonical)', () => {
    assert.equal(round2('abc'), '');
  });

  it('numCellType is string for null, undefined and empty string', () => {
    assert.equal(numCellType(null), 'string');
    assert.equal(numCellType(undefined), 'string');
    assert.equal(numCellType(''), 'string');
  });

  it('numCellType is number for a value, including a real zero', () => {
    assert.equal(numCellType(0), 'number');
    assert.equal(numCellType(9.56), 'number');
    assert.equal(numCellType('abc'), 'string');
  });
});

describe('inventory-stock-report helpers — dashIfBlank', () => {
  const { dashIfBlank } = loadHelperFns();

  it('returns the em dash for null, undefined and empty string', () => {
    assert.equal(dashIfBlank(null, ''), '\u2014');
    assert.equal(dashIfBlank(undefined, ''), '\u2014');
    assert.equal(dashIfBlank('', ''), '\u2014');
  });

  it('returns the shown value unchanged for a real value and for a real zero', () => {
    assert.equal(dashIfBlank(9.56, '9,56 EUR'), '9,56 EUR');
    assert.equal(dashIfBlank(0, '0,00 EUR'), '0,00 EUR');
    assert.equal(dashIfBlank(0, 0), 0);
  });
});

describe('inventory-stock-report — template.hbs (HTML/PDF) with a product that has no cost', () => {
  for (const [label, meta] of [['grouped cards', { dimensionField: 'product' }], ['ungrouped table', { dimensionField: '' }]]) {
    describe(label, () => {
      const html = render(meta, COST_ROWS);
      // Rows are located by search key: the product column is hidden when grouped by product.
      const amountCells = (key) => {
        const tr = html.split('<tr').find((r) => r.includes(`>${key}<`));
        return [...tr.matchAll(/<td class="cell-amount">([^<]*)<\/td>/g)].map((m) => m[1].trim()).slice(-2);
      };

      it('null cost and valuation render the em dash, not an empty cell', () => {
        assert.deepEqual(amountCells('P2'), ['\u2014', '\u2014']);
      });

      it('a real cost renders the formatCurrency output (no dash)', () => {
        const cells = amountCells('P1');
        for (const c of cells) {
          assert.notEqual(c, '');
          assert.notEqual(c, '\u2014');
        }
        assert.match(cells[0], /9[.,]56/);
        assert.match(cells[1], /95[.,]6/);
      });

      it('a zero cost renders the formatted zero, not the dash', () => {
        const cells = amountCells('P3');
        for (const c of cells) {
          assert.notEqual(c, '\u2014');
          assert.match(c, /0/);
        }
      });
    });
  }
});

describe('inventory-stock-report — template-csv.hbs with a product that has no cost', () => {
  const lines = renderTemplate('template-csv.hbs', COST_ROWS).split('\n');

  it('a row with cost keeps both amounts', () => {
    assert.ok(lines.find((l) => l.includes('With cost')).endsWith(';10;9,56;95,6'));
  });

  it('a null-cost row ends with an em dash in both amount columns (no empty trailing fields)', () => {
    const l = lines.find((x) => x.includes('No cost'));
    assert.ok(l.endsWith(';5;\u2014;\u2014'), l);
    assert.equal(l.split(';').length, 8);
  });

  it('stays one line per row (header + 3 rows)', () => {
    assert.equal(lines.filter((x) => x.trim() !== '').length, 4);
  });

  it('a real zero cost renders 0, not blank', () => {
    const l = lines.find((x) => x.includes('Zero cost'));
    assert.ok(l.endsWith(';3;0;0'), l);
  });
});

describe('inventory-stock-report — template-excel.hbs with a product that has no cost', () => {
  const html = renderTemplate('template-excel.hbs', COST_ROWS);
  const rowHtml = (name) => html.split('<tr>').find((r) => r.includes(name));

  it('never emits NaN anywhere', () => {
    assert.doesNotMatch(html, /NaN/);
  });

  it('null-cost cells are string-typed cells holding the em dash', () => {
    const cells = [...rowHtml('No cost').matchAll(/<td data-cell-type="(\w+)"(?: data-cell-format-str="([^"]*)")?>([^<]*)<\/td>/g)];
    const [unit, total] = cells.slice(-2);
    assert.deepEqual([unit[1], unit[3]], ['string', '\u2014']);
    assert.deepEqual([total[1], total[3]], ['string', '\u2014']);
  });

  it('zero-cost cells are number-typed with 0', () => {
    const cells = [...rowHtml('Zero cost').matchAll(/<td data-cell-type="(\w+)"(?: data-cell-format-str="([^"]*)")?>([^<]*)<\/td>/g)];
    const [unit, total] = cells.slice(-2);
    assert.deepEqual([unit[1], unit[3]], ['number', '0']);
    assert.deepEqual([total[1], total[3]], ['number', '0']);
  });

  it('cells with a cost are number-typed with the rounded amount', () => {
    const cells = [...rowHtml('With cost').matchAll(/<td data-cell-type="(\w+)"(?: data-cell-format-str="([^"]*)")?>([^<]*)<\/td>/g)];
    const [unit, total] = cells.slice(-2);
    assert.deepEqual([unit[1], unit[3]], ['number', '9.56']);
    assert.deepEqual([total[1], total[3]], ['number', '95.6']);
  });

  it('the unit-cost and valuation cells carry the #,##0.00 number format (ETP-6719)', () => {
    for (const name of ['With cost', 'No cost', 'Zero cost']) {
      const cells = [...rowHtml(name).matchAll(/<td data-cell-type="(\w+)"(?: data-cell-format-str="([^"]*)")?>([^<]*)<\/td>/g)];
      assert.deepEqual(cells.slice(-2).map((c) => c[2]), ['#,##0.00', '#,##0.00'], name);
    }
  });
});

describe('inventory-stock-report — template.hbs uses only canonical helpers (browser preview)', () => {
  const helpersSrc = readFileSync(resolve(ARTIFACT_DIR, 'helpers.js'), 'utf8');
  const templateSrc = readFileSync(resolve(ARTIFACT_DIR, 'template.hbs'), 'utf8');
  const reportHelperNames = [...helpersSrc.matchAll(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);

  it('helpers.js declares the per-report helpers this guard checks', () => {
    assert.ok(reportHelperNames.includes('dashIfBlank'));
    for (const n of ['round2', 'numCellType']) assert.ok(!reportHelperNames.includes(n), `${n} is canonical`);
  });

  it('template.hbs does not call any helper defined in the report helpers.js', () => {
    for (const name of reportHelperNames) {
      const call = new RegExp(`(\\{\\{[#~/^]?\\s*|\\()${name.replace(/\$/g, '\\$')}(?=[\\s})])`);
      assert.doesNotMatch(
        templateSrc,
        call,
        `template.hbs uses "${name}" from helpers.js, but the browser preview registers only the canonical helpers `
          + '(registerReportHelpers) and never loads a report\'s helpers.js — jsreport does that only for the Excel/CSV templates. '
          + 'Use canonical helpers in template.hbs.',
      );
    }
  });
});

// ---------------------------------------------------------------------------
// ETP-6417 — the interactive view of the Stock report: an `sql` block and `tree: 'groups'` ADDED to the NEO
// contract (the old viewer and the MCP keep the NEO path), its own templates and the movements drill contract.
// ---------------------------------------------------------------------------
const CONTRACT = JSON.parse(readFileSync(resolve(ARTIFACT_DIR, 'report-contract.json'), 'utf8'));
const MOVES_CONTRACT = JSON.parse(readFileSync(resolve(ARTIFACT_DIR, '../inventory-stock-movements/report-contract.json'), 'utf8'));
const paramNames = (c) => (c.parameters || []).map((p) => p.name);
const placeholdersOf = (sql) => [...new Set([...sql.matchAll(/__([A-Z0-9_]+)__/g)].map((m) => m[1]))];

describe('inventory-stock-report — the dynamic view is added to the contract, the NEO path is not touched (ETP-6417)', () => {
  it('opts the flat Excel into autofilter and a frozen header row, and only that template (ETP-6711)', () => {
    assert.deepEqual(CONTRACT.xlsxSheet, { 'template-groups-excel.hbs': { autoFilter: true, freezeHeaderRow: true } });
    assert.equal(CONTRACT.xlsxSheet['template-excel.hbs'], undefined);
  });
  it('stays a NEO report for the old viewer and the MCP, and declares the groups tree and its SQL', () => {
    assert.equal(CONTRACT.source, 'neo');
    assert.equal(CONTRACT.neo.endpoint, '/sws/neo/inventory-stock-report');
    assert.equal(CONTRACT.neo.handler, undefined); // ETP-6711: the handler is bound by @NeoExtension now, no qualifier
    assert.equal(CONTRACT.tree, 'groups');
    assert.equal(typeof CONTRACT.sql.query, 'string');
  });

  it('keeps the parameters the old viewer shows exactly as they were (no new options on groupBy)', () => {
    const legacy = CONTRACT.parameters.filter((p) => !p.dynamicOnly);
    assert.deepEqual(legacy.map((p) => p.name), ['M_Product_ID', 'M_Warehouse_ID', 'M_Product_Category_ID', 'includeZeroStock', 'groupBy']);
    const groupBy = legacy.find((p) => p.name === 'groupBy');
    assert.equal(groupBy.options, undefined);
    assert.equal(groupBy.default, 'warehouse');
  });

  it('every parameter and section added for the dynamic view is `dynamicOnly`, so the old viewer never shows or seeds it', () => {
    const added = ['orgId', 'dateTo', 'compareDate', 'thenBy', 'expandedNodeIds'];
    for (const name of added) assert.equal(CONTRACT.parameters.find((p) => p.name === name)?.dynamicOnly, true, name);
    for (const id of ['fecha', 'comparacion']) assert.equal(CONTRACT.sections.find((x) => x.id === id)?.dynamicOnly, true, id);
    assert.deepEqual(CONTRACT.sections.filter((x) => !x.dynamicOnly).map((x) => x.id), ['alcance', 'agrupacion']);
    assert.deepEqual(CONTRACT.parameters.find((p) => p.name === 'dateTo').shortcuts, ['today', 'lastMonthEnd', 'lastQuarterEnd', 'lastFiscalYearEnd']);
  });

  it('every placeholder of the SQL is a declared parameter (or one the engine fills), so none reaches the database raw', () => {
    const declared = new Set(paramNames(CONTRACT).map((n) => n.toUpperCase()));
    const engine = new Set(['CLIENT_ID', 'REPORT_LOCALE']);
    for (const name of placeholdersOf(CONTRACT.sql.query)) assert.ok(declared.has(name) || engine.has(name), `__${name}__ is not declared`);
  });

  it('reads stock from the transaction ledger up to the date, never from the current-stock table', () => {
    const sql = CONTRACT.sql.query;
    assert.match(sql, /FROM m_transaction t/);
    assert.doesNotMatch(sql, /m_storage_detail/);
    assert.match(sql, /t\.movementdate < c\.lim_to/);
    assert.match(sql, /etgo_product_cost_at\(pr\.m_product_id, c\.d_to::timestamp\)/);
    assert.doesNotMatch(sql, /etgo_product_cost\(/); // the cost is the one at the date, not the current one
  });

  it('computes the cost once per product and date (a materialized CTE), never per leaf', () => {
    const sql = CONTRACT.sql.query;
    assert.match(sql, /costs AS MATERIALIZED/);
    assert.equal((sql.match(/etgo_product_cost_at\(/g) || []).length, 2); // the stock date and the compared one
  });

  it('limits the warehouses, products and movements to the requested org subtree, and to the session client', () => {
    const sql = CONTRACT.sql.query;
    assert.ok((sql.match(/ad_isorgincluded\(o\.ad_org_id, '__ORGID__', '__CLIENT_ID__'\) <> -1/g) || []).length >= 3);
    // The natural tree, like the NEO handler's getNaturalTree: the org's parents count too, not only its descendants.
    assert.equal((sql.match(/ad_isorgincluded\('__ORGID__', o\.ad_org_id, '__CLIENT_ID__'\) <> -1/g) || []).length, (sql.match(/ad_isorgincluded\(o\.ad_org_id, '__ORGID__', '__CLIENT_ID__'\) <> -1/g) || []).length);
    assert.match(sql, /t\.ad_client_id IN \('__CLIENT_ID__'\)/);
    assert.match(sql, /wh\.ad_client_id IN \('__CLIENT_ID__'\)/);
    assert.match(sql, /p\.ad_client_id IN \('__CLIENT_ID__'\)/);
  });

  it('keeps the exclusions of the NEO handler: inactive rows and the system categories', () => {
    const sql = CONTRACT.sql.query;
    assert.match(sql, /wh\.isactive = 'Y'/);
    assert.match(sql, /p\.isactive = 'Y'/);
    assert.match(sql, /COALESCE\(pc\.em_etgo_issystemcategory, 'N'\) <> 'Y'/);
  });

  // ETP-6711: a stockable product with no m_transaction at all is a leaf of its own, and the movements are no longer cut at the dates.
  it('lists the never-moved stockable products as no_history leaves, and no longer cuts the movements at the later date', () => {
    const sql = CONTRACT.sql.query;
    const neverMoved = sql.slice(sql.indexOf('never_moved AS ('), sql.indexOf('costs AS MATERIALIZED'));
    assert.match(neverMoved, /p\.isstocked = 'Y'/);
    assert.match(neverMoved, /p\.producttype = 'I'/);
    assert.match(neverMoved, /NOT EXISTS \(SELECT 1 FROM m_transaction t WHERE t\.m_product_id = p\.m_product_id\)/);
    assert.match(sql, /true AS no_history FROM never_moved n/);
    assert.match(sql, /false AS no_history FROM scoped x/);
    const tx = sql.slice(sql.indexOf('tx AS ('), sql.indexOf('scoped AS ('));
    assert.doesNotMatch(tx, /lim_max/);
  });

  it('costs the never-moved products only when the zero stock is listed, and answers their value as 0 x cost (null without a cost)', () => {
    const sql = CONTRACT.sql.query;
    // `costs` reads `never_moved`, so that CTE has to be declared first.
    assert.ok(sql.indexOf('never_moved AS (') < sql.indexOf('costs AS MATERIALIZED'));
    assert.match(sql, /UNION SELECT n\.m_product_id FROM never_moved n WHERE '__INCLUDEZEROSTOCK__' = 'true'\) pr/);
    const leaves = sql.slice(sql.indexOf("UNION ALL SELECT ''::varchar"));
    assert.match(leaves, /cs\.cost AS unit_cost, 0::numeric \* cs\.cost AS value,/);
    assert.match(leaves, /cs\.cost_ref AS unit_cost_ref, 0::numeric \* cs\.cost_ref AS value_ref,/);
    assert.match(leaves, /LEFT JOIN costs cs ON cs\.m_product_id = n\.m_product_id/);
  });

  it('has no unguarded cast of an optional date (a blank compare date must not break the plan)', () => {
    assert.doesNotMatch(CONTRACT.sql.query, /'__COMPAREDATE__'::date/);
    assert.match(CONTRACT.sql.query, /to_date\(NULLIF\(regexp_replace\('__COMPAREDATE__'/);
  });

  it('declares the labels the groups templates print, in both languages', () => {
    for (const key of ['groupsConcept', 'groupsUnits', 'groupsUom', 'groupsMixedUom', 'groupsAvgCost', 'groupsValue', 'groupsTotal', 'groupsSoldOut', 'groupsNoStock', 'groupsNoCategory', 'groupsNoHistory', 'groupsNoHistoryNote', 'groupsKpiNoHistory', 'groupsAvgCostRef', 'hdrWarehouse', 'hdrCategory', 'hdrCode', 'hdrProduct']) {
      assert.ok(CONTRACT.labels[key]?.en_US && CONTRACT.labels[key]?.es_ES, key);
    }
    // CP-27: the column is "Coste" / "Cost" (the PO's wording), not "Coste medio".
    assert.deepEqual([CONTRACT.labels.groupsAvgCost.es_ES, CONTRACT.labels.groupsAvgCost.en_US], ['Coste', 'Cost']);
    // CP-34: the flat exports compare the cost at both dates ("Coste" and "Coste comparado") and carry no depth / type / group columns.
    assert.equal(CONTRACT.labels.groupsAvgCostRef.es_ES, 'Coste comparado');
    for (const gone of ['hdrGroup', 'hdrDepth', 'hdrType', 'hdrName', 'groupsTypeGroup', 'groupsTypeProduct']) assert.equal(CONTRACT.labels[gone], undefined, gone);
    // CP-26: "Cantidad" + "Unidad" instead of a summed "Unidades", and no units KPI card.
    assert.deepEqual([CONTRACT.labels.groupsUnits.es_ES, CONTRACT.labels.groupsUom.es_ES, CONTRACT.labels.groupsUnits.en_US], ['Cantidad', 'Unidad', 'Quantity']);
    assert.equal(CONTRACT.labels.groupsKpiUnits, undefined);
    const measure = CONTRACT.parameters.find((p) => p.name === 'measure');
    assert.deepEqual(measure.options.map((o) => [o.value, o.label.es_ES]), [['both', 'Cantidad, unidad y valor'], ['units', 'Cantidad y unidad'], ['value', 'Valor']]);
  });
});

describe('inventory-stock-movements — the drill contract of the Stock report (ETP-6417)', () => {
  it('is a SQL contract served by /query only: not listable, and governed by the Stock report access', () => {
    assert.equal(MOVES_CONTRACT.reportId, 'inventory-stock-movements');
    assert.equal(MOVES_CONTRACT.source, 'sql');
    assert.deepEqual(MOVES_CONTRACT.outputs, []); // no outputs: the report catalog never lists it
    assert.equal(MOVES_CONTRACT.accessReportId, 'inventory-stock-report');
    assert.equal(typeof MOVES_CONTRACT.sql.query, 'string');
    assert.equal(typeof MOVES_CONTRACT.sql.openingQuery, 'string');
  });

  it('every placeholder of both queries is a declared parameter or one the engine fills', () => {
    const declared = new Set(paramNames(MOVES_CONTRACT).map((n) => n.toUpperCase()));
    const engine = new Set(['CLIENT_ID', 'REPORT_LOCALE']);
    for (const sql of [MOVES_CONTRACT.sql.query, MOVES_CONTRACT.sql.openingQuery]) {
      for (const name of placeholdersOf(sql)) assert.ok(declared.has(name) || engine.has(name), `__${name}__ is not declared`);
    }
  });

  it('one product is required, and the period and the org scope are enforced in both queries', () => {
    assert.equal(MOVES_CONTRACT.parameters.find((p) => p.name === 'M_Product_ID').required, true);
    assert.doesNotMatch(MOVES_CONTRACT.sql.query, /AND \('__M_PRODUCT_ID__' = ''/); // never optional
    for (const sql of [MOVES_CONTRACT.sql.query, MOVES_CONTRACT.sql.openingQuery]) {
      assert.match(sql, /t\.ad_client_id IN \('__CLIENT_ID__'\)/);
      assert.match(sql, /ad_isorgincluded\(o\.ad_org_id, '__ORGID__', '__CLIENT_ID__'\) <> -1/);
    }
    assert.match(MOVES_CONTRACT.sql.openingQuery, /t\.movementdate < '__DATEFROM__'::date/);
  });

  it('answers calendar days as text and amounts as numbers, so no timezone can move a day', () => {
    const sql = MOVES_CONTRACT.sql.query;
    assert.match(sql, /to_char\(r\.movementdate, 'YYYY-MM-DD'\) AS movement_date/);
    assert.match(sql, /r\.running_qty::float8 AS running_qty/);
    assert.match(sql, /::float8 AS unit_cost/);
  });

  it('gives the source document and its table, so the view can open it', () => {
    for (const col of ['source_table', 'source_doc_id', 'document_no', 'doc_type_name', 'bpartner_name', 'qty_in', 'qty_out', 'running_qty', 'unit_cost']) {
      assert.match(MOVES_CONTRACT.sql.query, new RegExp(`\\b${col}\\b`), col);
    }
  });
});

const L = (extra) => ({
  warehouse: 'Almacén', category: 'Categoría', productSearchKey: 'Clave', product: 'Producto', uom: 'UdM',
  groupsConcept: 'Concepto', groupsUnits: 'Cantidad', groupsUom: 'Unidad', groupsMixedUom: 'Unidades de medida distintas', groupsAvgCost: 'Coste', groupsValue: 'Valor',
  groupsUnitsRef: 'Uds. comp.', groupsUnitsVar: 'Var. uds.', groupsUnitsVarPct: 'Var. % uds.', groupsValueRef: 'Valor comp.',
  groupsValueVar: 'Var. valor', groupsValueVarPct: 'Var. % valor', groupsAvgCostRef: 'Coste comparado',
  groupsTotal: 'Total', groupsSoldOut: 'Agotado', groupsNoStock: 'Sin stock', groupsNoCategory: 'Sin categoría', groupsComparedWith: 'Comparado con',
  groupsVar: 'Var.', groupsVarPct: 'Var. %',
  groupsKpiValue: 'Valor del stock', groupsKpiWithStock: 'Productos con stock', groupsKpiWithoutStock: 'Productos sin stock', groupsKpiOf: 'de', groupsKpiVs: 'vs',
  groupsValuationNote: 'Valoración a coste medio ponderado a la fecha del stock', groupsValuationNoteCompared: ' (y a la de comparación)',
  hdrWarehouse: 'Almacén', hdrCategory: 'Categoría', hdrCode: 'Código', hdrProduct: 'Producto', ...extra,
});
// What core's `renderVariation` adds to every row of a groups render (the templates only pick the wording).
const kindOf = (v) => (v == null || Math.abs(v) < 0.005 ? 'zero' : v > 0 ? 'up' : 'down');
const withKinds = (node) => ({
  ...node,
  qtyVarKind: node.qtyVariation == null ? 'none' : kindOf(node.qtyVariation),
  valueVarKind: node.valueVariation == null ? 'none' : kindOf(node.valueVariation),
});
const figs = (qty, value, ref) => ({
  qty, value, qty_ref: ref ? ref.qty : null, value_ref: ref ? ref.value : null,
  qtyVariation: ref ? qty - ref.qty : null, qtyVariationPct: ref && ref.qty ? ((qty - ref.qty) / ref.qty) * 100 : null,
  valueVariation: ref ? value - ref.value : null, valueVariationPct: ref && ref.value ? ((value - ref.value) / ref.value) * 100 : null,
  soldOut: Boolean(ref && ref.qty > 0 && qty === 0),
});
const GROUP_ROWS_RAW = [
  { type: 'group', groupType: 'warehouse', name: 'Almacén A', indent: 0, product_value: '', ...figs(12, 120) },
  { type: 'item', name: 'Queso', product_value: 'SK-4', indent: 1, unit_cost: 10, warehouse_name: 'Almacén A', category_name: 'Genérico', product_name: 'Queso', uom: 'Unidad', ...figs(12, 120) },
];
const GROUP_ROWS = GROUP_ROWS_RAW.map(withKinds);
const COMPARED_ROWS_RAW = [
  { type: 'group', groupType: 'warehouse', name: 'Almacén A', indent: 0, product_value: '', ...figs(12, 120, { qty: 20, value: 200 }) },
  { type: 'item', name: '=HYPERLINK("x")', product_value: 'SK-4', indent: 1, unit_cost: 10, unit_cost_ref: 10, warehouse_name: 'Almacén A', category_name: '', product_name: '=HYPERLINK("x")', uom: 'Unidad', ...figs(0, 0, { qty: 20, value: 200 }) },
];
const COMPARED_ROWS = COMPARED_ROWS_RAW.map(withKinds);
function groupsMeta(over = {}, rows = GROUP_ROWS) {
  return {
    title: 'Reporte de Stock', filters: [], labels: L(), isInteractive: false, groupsTree: true, groupsCompare: false, groupsMeasure: 'both',
    groupsGroupBy: 'warehouse', groupsThenBy: 'none', locale: 'es_ES', params: { dateTo: '2026-12-01', compareDate: '2026-10-31' }, groupsCurrencySymbol: '€',
    groupsHeaders: { unitsCur: 'Unidades (01/12/2026)', unitsRef: 'Uds. comp. (31/10/2026)', valueCur: 'Valor (01/12/2026)', valueRef: 'Valor comp. (31/10/2026)' },
    groupsKpis: { stockValue: 120, units: 12, productCount: 3, productsWithStock: 2, productsWithoutStock: 1, stockValueRef: 80, unitsRef: 8, productsWithStockRef: 2, productsWithoutStockRef: 1 },
    groupsTotals: withKinds({ ...figs(12, 120), itemCount: 1 }),
    groupsItems: rows.filter((r) => r.type === 'item'), ...over,
  };
}
function renderGroups(file, meta, rows) {
  const hb = Handlebars.create();
  registerReportHelpers(hb);
  return hb.compile(expandBrandingPartial(readFileSync(resolve(ARTIFACT_DIR, file), 'utf8')))({ css: '', meta, rows });
}
const headers = (html) => [...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]);

describe('inventory-stock-report — template-groups.hbs (HTML/PDF of the interactive view, ETP-6417)', () => {
  it('prints a group row and its indented item, the product code before the product name, and the total', () => {
    const html = renderGroups('template-groups.hbs', groupsMeta(), GROUP_ROWS);
    assert.deepEqual(headers(html), ['Concepto', 'Cantidad', 'Unidad', 'Coste', 'Valor (€)']);
    assert.match(html, /<tr class="tree-row group">\s*<td style="padding-left: calc\(4px \+ 0 \* 12px\);"><span class="row-name">Almacén A<\/span><\/td>/);
    assert.match(html, /<tr class="tree-row item">\s*<td style="padding-left: calc\(4px \+ 1 \* 12px\);">SK-4 <span class="row-name">Queso<\/span><\/td>/);
    assert.match(html, /<tr class="total-row">\s*<td>Total<\/td>/);
  });

  it('the measure picks the columns: units only, value only', () => {
    assert.deepEqual(headers(renderGroups('template-groups.hbs', groupsMeta({ groupsMeasure: 'units' }), GROUP_ROWS)), ['Concepto', 'Cantidad', 'Unidad']);
    assert.deepEqual(headers(renderGroups('template-groups.hbs', groupsMeta({ groupsMeasure: 'value' }), GROUP_ROWS)), ['Concepto', 'Valor (€)']);
  });

  // The flag is core's (no warehouse level in the grouping); the template only prints the column it is told to.
  for (const compare of [false, true]) {
    it(`${compare ? 'comparing' : 'no comparison'}: with groupsShowWarehouse an Almacén column follows the concept - the item's warehouse (an em dash when it has none), empty on a group and on the Total; without it, none`, () => {
      const wh = (warehouse_name) => withKinds({ type: 'item', name: 'Queso', product_name: 'Queso', product_value: 'SK-4', indent: 1, unit_cost: 10, uom: 'Unidad', warehouse_name, ...figs(12, 120, compare ? { qty: 20, value: 200 } : undefined) });
      const rows = [withKinds({ type: 'group', groupType: 'category', name: 'Genérico', indent: 0, product_value: '', ...figs(24, 240, compare ? { qty: 40, value: 400 } : undefined) }), wh('Almacén A'), wh('')];
      const meta = (over) => groupsMeta({ groupsCompare: compare, groupsGroupBy: 'category', groupsTotals: withKinds({ ...figs(24, 240, compare ? { qty: 40, value: 400 } : undefined), itemCount: 2, uom: 'Unidad' }), ...over }, rows);
      const html = renderGroups('template-groups.hbs', meta({ groupsShowWarehouse: true }), rows);
      assert.equal(headers(html).filter((h) => h === 'Almacén').length, 1);
      // The cell right after the concept, per row: group blank, item with its warehouse, item with none "—", Total blank.
      const afterConcept = [...html.matchAll(/<tr class="(?:tree-row \w+|total-row)">\s*<td[^>]*>.*?<\/td>\s*<td>([^<]*)<\/td>/g)].map((m) => m[1]);
      assert.deepEqual(afterConcept, ['', 'Almacén A', '—', '']);
      assert.ok(!headers(renderGroups('template-groups.hbs', meta(), rows)).includes('Almacén'));
    });
  }

  it('the product name is bold with or without stock and history (never the code or the tags), and so is the no-history group title', () => {
    const rows = [
      { type: 'group', groupType: 'warehouse', name: 'Sin historial de stock', note: 'Nunca tuvieron entradas ni salidas', noHistory: true, indent: 0, product_value: '', ...figs(0, null) },
      { type: 'item', name: 'Con', product_name: 'Con', product_value: 'SK-1', indent: 1, unit_cost: 1, ...figs(5, 5) },
      { type: 'item', name: 'Vacio', product_name: 'Vacio', product_value: 'SK-2', indent: 1, unit_cost: 1, ...figs(0, 0) },
      { type: 'item', name: 'Sofá', product_name: 'Sofá', product_value: 'SK-3', indent: 1, unit_cost: null, noHistory: true, ...figs(0, null) },
    ].map(withKinds);
    const html = renderGroups('template-groups.hbs', groupsMeta({ labels: L({ groupsNoHistory: 'Sin historial de stock' }) }, rows), rows);
    for (const name of ['Sin historial de stock', 'Con', 'Vacio', 'Sofá']) assert.match(html, new RegExp(`<span class="row-name">${name}</span>`));
    assert.match(html, />SK-3 <span class="row-name">Sofá<\/span><span class="no-history">/); // the code stays outside the bold span, the tag after it
    assert.match(html, /\.stock-tree \.row-name \{ font-weight: 600; \}/);
    assert.match(html, /\.stock-tree \.group \.row-name \{ font-weight: 700; \}/);
  });

  it('tags an item with quantity 0 as "Sin stock", unless it is sold out or never moved; a group is never tagged', () => {
    const rows = [
      { type: 'group', groupType: 'warehouse', name: 'Grupo', indent: 0, product_value: '', ...figs(0, 0) },
      { type: 'item', name: 'Vacio', product_value: 'SK-1', indent: 1, unit_cost: 1, ...figs(0, 0) },
      { type: 'item', name: 'Con', product_value: 'SK-2', indent: 1, unit_cost: 1, ...figs(5, 5) },
      { type: 'item', name: 'Vendido', product_value: 'SK-3', indent: 1, unit_cost: 1, ...figs(0, 0, { qty: 4, value: 4 }) },
      { type: 'item', name: 'Sofá', product_value: 'SK-4', indent: 1, unit_cost: 1, noHistory: true, ...figs(0, 0) },
    ].map(withKinds);
    const html = renderGroups('template-groups.hbs', groupsMeta({}, rows), rows);
    const tagsOf = (name) => [...html.split(`<span class="row-name">${name}</span>`)[1].split('</td>')[0].matchAll(/<span class="(no-stock|sold-out|no-history)">/g)].map((m) => m[1]);
    assert.deepEqual(['Grupo', 'Vacio', 'Con', 'Vendido', 'Sofá'].map(tagsOf), [[], ['no-stock'], [], ['sold-out'], ['no-history']]);
    assert.match(html, /<span class="no-stock">Sin stock<\/span>/);
  });

  it('adds the compared columns only when comparing, with an em dash where there is no percentage', () => {
    const plain = headers(renderGroups('template-groups.hbs', groupsMeta(), GROUP_ROWS));
    assert.ok(!plain.includes('Uds. comp.'));
    const html = renderGroups('template-groups.hbs', groupsMeta({ groupsCompare: true, groupsTotals: withKinds({ ...figs(12, 120, { qty: 20, value: 200 }), itemCount: 1 }) }), COMPARED_ROWS);
    // Two header rows like the screen: the dates under the measures (units, cost, value), the units % only when units is alone.
    assert.deepEqual(headers(html), ['Concepto', 'Cantidad', 'Unidad', 'Coste', 'Valor (€)', '01/12/2026', '31/10/2026', 'Var.', '01/12/2026', '31/10/2026', '01/12/2026', '31/10/2026', 'Var. €', 'Var. %']);
    assert.match(html, /Agotado/); // the sold-out item
    assert.match(html, /-100,00 %/);
    assert.ok(!plain.includes('Var. €')); // the variation columns only while comparing
  });

  it('the header filters are printed as given (core adds the compared date to them), and the units % only shows when units is the only measure', () => {
    const meta = groupsMeta({ groupsCompare: true, filters: [{ label: 'Stock a fecha', value: '01/12/2026' }, { label: 'Comparado con', value: '31/10/2026' }] });
    assert.match(renderGroups('template-groups.hbs', meta, COMPARED_ROWS), /<span>Comparado con: <\/span><strong>31\/10\/2026<\/strong>/);
    assert.deepEqual(headers(renderGroups('template-groups.hbs', { ...meta, groupsMeasure: 'units' }, COMPARED_ROWS)), ['Concepto', 'Cantidad', 'Unidad', '01/12/2026', '31/10/2026', 'Var.', 'Var. %']);
    assert.deepEqual(headers(renderGroups('template-groups.hbs', { ...meta, groupsMeasure: 'value' }, COMPARED_ROWS)), ['Concepto', 'Valor (€)', '01/12/2026', '31/10/2026', 'Var. €', 'Var. %']);
  });

  it('prints the headline cards and the valuation note, like the on-screen strip and the P&L PDF', () => {
    const plain = renderGroups('template-groups.hbs', groupsMeta(), GROUP_ROWS);
    assert.deepEqual([...plain.matchAll(/<div class="kpi-label">([^<]*)<\/div>/g)].map((m) => m[1]), ['Valor del stock', 'Productos con stock', 'Productos sin stock']);
    assert.match(plain, /<div class="kpi-value">120,00 €<\/div>/);
    assert.match(plain, /2 <span class="kpi-of">de 3<\/span>/);
    assert.doesNotMatch(plain, /class="kpi-sub"/); // the compared figures only with a comparison
    assert.match(plain, /<div class="stock-note">Valoración a coste medio ponderado a la fecha del stock\.<\/div>/);
    const cmp = renderGroups('template-groups.hbs', groupsMeta({ groupsCompare: true }), COMPARED_ROWS);
    assert.match(cmp, /<div class="kpi-sub">vs 80,00 €<\/div>/);
    // Every card compares, "Productos sin stock" included (ETP-6417 CP-22).
    assert.equal([...cmp.matchAll(/<div class="kpi-sub">vs /g)].length, 3);
    // No units card: quantities of different units of measure cannot be added up (CP-26).
    assert.doesNotMatch(cmp, /groupsKpiUnits|Unidades<\/div>/);
    assert.match(cmp, /<div class="kpi-label">Productos sin stock<\/div>\s*<div class="kpi-value">1<\/div>\s*<div class="kpi-sub">vs 1<\/div>/);
    assert.match(cmp, /stock \(y a la de comparación\)\.<\/div>/);
  });

  it('reads the change in amount like the screen (signed, an em dash for none) and prints the % the P&L way: signed, 2 decimals, empty without a base', () => {
    const rows = [
      { type: 'item', name: 'Up', product_value: '', indent: 0, unit_cost: 1, ...figs(30, 300, { qty: 20, value: 200 }) },
      { type: 'item', name: 'Same', product_value: '', indent: 0, unit_cost: 1, ...figs(20, 200, { qty: 20, value: 200 }) },
      { type: 'item', name: 'Fresh', product_value: '', indent: 0, unit_cost: 1, ...figs(5, 50, { qty: 0, value: 0 }) },
    ].map(withKinds);
    const html = renderGroups('template-groups.hbs', groupsMeta({ groupsCompare: true, groupsMeasure: 'units' }), rows);
    const cells = (name) => [...html.split(`>${name}</span></td>`)[1].split('</tr>')[0].matchAll(/<td class="cell-amount[^"]*">([^<]*)<\/td>/g)].map((m) => m[1]);
    assert.deepEqual(cells('Up'), ['30', '20', '+10', '50,00 %']);
    assert.deepEqual(cells('Same'), ['20', '20', '—', '—']); // no change: "—" in Var. and in Var. %, never "0,00 %" (CP-27 QA)
    assert.deepEqual(cells('Fresh'), ['5', '0', '+5', '']);
  });

  it('names a blank category, and escapes a product name (no markup injection)', () => {
    const rows = [{ type: 'group', groupType: 'category', name: '', indent: 0, product_value: '', ...figs(1, 1) },
      { type: 'item', name: '<b>x</b>', product_value: '', indent: 1, unit_cost: 1, ...figs(1, 1) }];
    const html = renderGroups('template-groups.hbs', groupsMeta({ groupsGroupBy: 'category' }), rows);
    assert.match(html, /Sin categoría/);
    assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
    assert.doesNotMatch(html, /<b>x<\/b>/);
  });

  it('does not repeat the product code when the product is itself a group level', () => {
    const rows = [{ type: 'group', groupType: 'product', name: 'Queso', product_value: 'SK-4', indent: 0, ...figs(12, 120) },
      { type: 'item', name: 'Almacén A', product_value: 'SK-4', indent: 1, unit_cost: 10, ...figs(12, 120) }];
    const html = renderGroups('template-groups.hbs', groupsMeta({ groupsGroupBy: 'product', groupsThenBy: 'warehouse' }), rows);
    assert.match(html, />SK-4 <span class="row-name">Queso<\/span><\/td>/);
    assert.match(html, /<span class="row-name">Almacén A<\/span><\/td>/); // the item is named by the warehouse, without the code
    assert.doesNotMatch(html, /SK-4 <span class="row-name">Almacén A/);
  });

  it('a null value or cost is an em dash, never 0 or empty', () => {
    const rows = [{ type: 'item', name: 'NoCost', product_value: 'P', indent: 0, unit_cost: null, ...figs(5, null) }];
    const html = renderGroups('template-groups.hbs', groupsMeta({ groupsTotals: withKinds({ ...figs(5, null), itemCount: 1 }) }), rows.map(withKinds));
    const cells = [...html.split('<tr class="tree-row item">')[1].split('</tr>')[0].matchAll(/<td class="cell-amount">([^<]*)<\/td>/g)].map((m) => m[1].trim());
    assert.deepEqual(cells.slice(1), ['—', '—']);
  });
});

describe('inventory-stock-report — template-groups-excel.hbs and -csv.hbs (FLAT exports of the interactive view, ETP-6417 CP-34)', () => {
  const item = (over) => withKinds({ type: 'item', node_id: over.product_value, parentId: 'g', indent: 1, ...over });
  const A = item({ warehouse_name: 'Almacén A', category_name: 'Genérico', product_value: 'SK-4', product_name: '=HYPERLINK("x")', uom: 'Unidad', unit_cost: 10, unit_cost_ref: 8, ...figs(12, 120, { qty: 8, value: 80 }) });
  const B = item({ warehouse_name: 'Almacén B', category_name: '', product_value: 'SK-2', product_name: 'Pan', uom: 'Kg', unit_cost: 1, unit_cost_ref: 1, ...figs(10, 10, { qty: 10, value: 10 }) });
  const C = item({ warehouse_name: 'Almacén A', category_name: 'Genérico', product_value: 'SK-9', product_name: 'Nuevo', uom: 'Ud', unit_cost: 10, unit_cost_ref: null, ...figs(5, 50, { qty: 0, value: 0 }) });
  // ETP-6711: a never-moved product as the SQL delivers it (no warehouse, quantity 0, no cost / value, compared quantity 0 and so its variation when comparing).
  const D = item({ warehouse_name: '', category_name: 'Genérico', product_value: 'SK-3', product_name: 'Sofá', uom: 'Ud', noHistory: true, unit_cost: null, unit_cost_ref: null,
    qty: 0, value: null, qty_ref: 0, value_ref: null, qtyVariation: 0, valueVariation: null, valueVariationPct: null });
  const GROUP = withKinds({ type: 'group', node_id: 'g', parentId: null, groupType: 'warehouse', name: 'GRUPO-ROW', indent: 0, ...figs(27, 180, { qty: 18, value: 90 }) });
  // The tree rows (a group and its items) are what the screen shows; the flat exports print `meta.groupsItems` only.
  const ROWS = [GROUP, A, B, C, D];
  const flatMeta = (over) => groupsMeta({ groupsCompare: true, groupsTotals: withKinds({ ...figs(27, 180, { qty: 18, value: 90 }), itemCount: 3 }), ...over }, ROWS);
  const lines = (csv) => csv.split('\n').filter((l) => l.trim() !== '');
  const csvOf = (meta) => lines(renderGroups('template-groups-csv.hbs', meta, ROWS));
  const xlsxOf = (meta) => renderGroups('template-groups-excel.hbs', meta, ROWS);
  // The cells of the i-th <tr> of the sheet (0 = header): their text and their data-cell-type.
  const cellsOf = (html, i) => [...html.split('<tr>')[i + 1].split('</tr>')[0].matchAll(/<t[dh]([^>]*)>([^<]*)<\/t[dh]>/g)]
    .map((m) => ({ text: m[2], type: (m[1].match(/data-cell-type="(\w+)"/) || [])[1] ?? null }));
  const FIRST3 = ['Almacén', 'Código', 'Producto'];
  const UNITS_CMP = ['Unidades (01/12/2026)', 'Uds. comp. (31/10/2026)', 'Var. uds.'];
  const COST_CMP = ['Coste (01/12/2026)', 'Coste comparado (31/10/2026)'];
  const VALUE_CMP = ['Valor (01/12/2026)', 'Valor comp. (31/10/2026)', 'Var. valor', 'Var. % valor'];
  const COLUMNS = [
    [false, 'both', [...FIRST3, 'Cantidad', 'Unidad', 'Coste', 'Valor']],
    [false, 'units', [...FIRST3, 'Cantidad', 'Unidad']],
    [false, 'value', [...FIRST3, 'Valor']],
    [true, 'both', [...FIRST3, 'Unidad', ...UNITS_CMP, ...COST_CMP, ...VALUE_CMP]],
    [true, 'units', [...FIRST3, 'Unidad', ...UNITS_CMP]],
    [true, 'value', [...FIRST3, ...VALUE_CMP]],
  ];

  for (const [compare, measure, expected] of COLUMNS) {
    it(`CSV and Excel, ${compare ? 'comparing' : 'no comparison'}, Mostrar ${measure}: the columns are ${expected.length}, one flat row per product (no-history one included) and no group, Total, depth or type`, () => {
      const meta = flatMeta({ groupsCompare: compare, groupsMeasure: measure });
      const csv = csvOf(meta);
      assert.equal(csv[0], expected.join(';'));
      assert.deepEqual(headers(xlsxOf(meta)), expected);
      assert.equal(csv.length, 1 + 4); // the header and the four products: the group and the Total of the tree are not printed
      const html = xlsxOf(meta);
      assert.equal((html.match(/<tr>/g) || []).length, 1 + 4);
      for (const out of [csv.join('\n'), html]) assert.doesNotMatch(out, /GRUPO-ROW|Total|Profundidad|Tipo|NaN/);
      const cols = (l) => l.replace(/"[^"]*"/g, 'x').split(';').length;
      for (const l of csv.slice(1)) assert.equal(cols(l), expected.length, l);
      for (let i = 1; i <= 4; i += 1) assert.equal(cellsOf(html, i).length, expected.length, `xlsx row ${i}`);
    });
  }

  it('grouping by category: the category is the first column, the warehouse its own column right after it, and each row prints its own of both', () => {
    const meta = flatMeta({ groupsGroupBy: 'category', groupsMeasure: 'value' });
    const csv = csvOf(meta);
    assert.match(csv[0], /^Categoría;Almacén;Código;Producto;/);
    assert.match(csv[1], /^Genérico;Almacén A;SK-4;/);
    assert.match(csv[2], /^;Almacén B;SK-2;Pan;/); // a product with no category: an empty cell, not another product's
    assert.match(csv[4], /^Genérico;;SK-3;Sofá;/); // no history: category kept, warehouse empty
    assert.deepEqual(headers(xlsxOf(meta)).slice(0, 4), ['Categoría', 'Almacén', 'Código', 'Producto']);
    assert.deepEqual(cellsOf(xlsxOf(meta), 1).slice(0, 2).map((c) => c.text), ['Genérico', 'Almacén A']);
    assert.equal(cellsOf(xlsxOf(meta), 4)[1].text, '');
    // The header stays the first row of the sheet: the contract's xlsxSheet opt-in (autofilter, frozen row) reads it there.
    assert.deepEqual(cellsOf(xlsxOf(meta), 0).slice(0, 2).map((c) => c.text), ['Categoría', 'Almacén']);
  });

  const CSV_ROWS = [
    [true, 'both', 0, 'Almacén A;SK-4;"\'=HYPERLINK(""x"")";Unidad;12,00;8,00;4,00;10,00;8,00;120,00;80,00;40,00;50,0'], // a formula in a text cell is neutralized (CWE-1236)
    [true, 'both', 1, 'Almacén B;SK-2;Pan;Kg;10,00;10,00;0,00;1,00;1,00;10,00;10,00;0,00;0,0'], // no change: Var. % valor is 0,0, never empty
    [true, 'both', 2, 'Almacén A;SK-9;Nuevo;Ud;5,00;0,00;5,00;10,00;;50,00;0,00;50,00;'], // compared value 0: no %; no compared cost: empty
    [true, 'units', 0, 'Almacén A;SK-4;"\'=HYPERLINK(""x"")";Unidad;12,00;8,00;4,00'],
    [true, 'value', 0, 'Almacén A;SK-4;"\'=HYPERLINK(""x"")";120,00;80,00;40,00;50,0'],
    [false, 'both', 0, 'Almacén A;SK-4;"\'=HYPERLINK(""x"")";12,00;Unidad;10,00;120,00'],
    [false, 'units', 0, 'Almacén A;SK-4;"\'=HYPERLINK(""x"")";12,00;Unidad'],
    [false, 'value', 0, 'Almacén A;SK-4;"\'=HYPERLINK(""x"")";120,00'],
    // ETP-6711: no stock history = quantity 0 (compared quantity and its variation 0 too); warehouse, cost, value, compared value, value variation and % EMPTY; never 0 for them and never "—"
    [true, 'both', 3, ';SK-3;Sofá;Ud;0,00;0,00;0,00;;;;;;'],
    [true, 'units', 3, ';SK-3;Sofá;Ud;0,00;0,00;0,00'],
    [true, 'value', 3, ';SK-3;Sofá;;;;'],
    [false, 'both', 3, ';SK-3;Sofá;0,00;Ud;;'],
    [false, 'units', 3, ';SK-3;Sofá;0,00;Ud'],
    [false, 'value', 3, ';SK-3;Sofá;'],
  ];
  for (const [compare, measure, idx, expected] of CSV_ROWS) {
    it(`CSV, ${compare ? 'comparing' : 'no comparison'}, Mostrar ${measure}: row ${idx + 1} prints ${expected.slice(0, 24)}…`, () => {
      const csv = csvOf(flatMeta({ groupsCompare: compare, groupsMeasure: measure }));
      assert.equal(csv[1 + idx], expected);
      assert.doesNotMatch(csv.join('\n'), /&quot;|—/);
    });
  }

  it('Excel, comparing with cost: number-typed cells, the % with one decimal, empty string cells where there is no figure, a formula left as text (xlsx is exempt from the CSV neutralization)', () => {
    const html = xlsxOf(flatMeta({ groupsMeasure: 'both' }));
    const num = (t) => ({ text: t, type: 'number' });
    const str = { text: '', type: 'string' };
    assert.deepEqual(cellsOf(html, 1), [
      { text: 'Almacén A', type: null }, { text: 'SK-4', type: null }, { text: '&#x3D;HYPERLINK(&quot;x&quot;)', type: null }, { text: 'Unidad', type: null },
      num('12'), num('8'), num('4'), num('10'), num('8'), num('120'), num('80'), num('40'), num('50.0'),
    ]);
    assert.deepEqual(cellsOf(html, 2).slice(-1), [num('0.0')]);
    assert.deepEqual(cellsOf(html, 3).slice(4), [num('5'), num('0'), num('5'), num('10'), str, num('50'), num('0'), num('50'), str]);
    assert.match(html, /<td data-cell-type="number" data-cell-format-str="0\.0">50\.0<\/td>/);
  });

  it('Excel, no-history product: number cells 0 for the quantities only; empty cells for warehouse, cost, value, compared value, variation and %, never "—" (ETP-6711)', () => {
    const num0 = { text: '0', type: 'number' };
    const str = { text: '', type: 'string' };
    const cmp = xlsxOf(flatMeta({ groupsMeasure: 'both' }));
    assert.deepEqual(cellsOf(cmp, 4), [
      { text: '', type: null }, { text: 'SK-3', type: null }, { text: 'Sofá', type: null }, { text: 'Ud', type: null },
      num0, num0, num0, str, str, str, str, str, str,
    ]);
    const plain = xlsxOf(flatMeta({ groupsCompare: false, groupsMeasure: 'both' }));
    assert.deepEqual(cellsOf(plain, 4).slice(3), [num0, { text: 'Ud', type: null }, str, str]);
    for (const html of [cmp, plain]) assert.doesNotMatch(html, /—|NaN/);
  });

  it('Excel, no comparison: quantity, unit, cost and value cells of each product', () => {
    const html = xlsxOf(flatMeta({ groupsCompare: false, groupsMeasure: 'both' }));
    assert.deepEqual(cellsOf(html, 2).slice(3), [{ text: '10', type: 'number' }, { text: 'Kg', type: null }, { text: '1', type: 'number' }, { text: '10', type: 'number' }]);
  });

  it('en_US uses the same ";" and "," decimal in the CSV, a negative variation and its % stay numbers with one decimal (ETP-6719)', () => {
    const down = item({ warehouse_name: 'Almacén A', product_value: 'SK-1', product_name: 'X', uom: 'Ud', unit_cost: 1, ...figs(8, 8, { qty: 10, value: 10 }) });
    const meta = groupsMeta({ groupsCompare: true, groupsMeasure: 'value', locale: 'en_US', groupsTotals: withKinds({ ...figs(8, 8, { qty: 10, value: 10 }), itemCount: 1 }) }, [down]);
    const en = lines(renderGroups('template-groups-csv.hbs', meta, [down]));
    assert.equal(en[1], 'Almacén A;SK-1;X;8,00;10,00;-2,00;-20,0');
    const es = lines(renderGroups('template-groups-csv.hbs', { ...meta, locale: 'es_ES' }, [down]));
    assert.equal(es[1], 'Almacén A;SK-1;X;8,00;10,00;-2,00;-20,0');
    assert.doesNotMatch(es.join('\n'), /'-/);
  });

  it('use only canonical helpers, none of the report\'s own helpers.js', () => {
    const helpersSrc = readFileSync(resolve(ARTIFACT_DIR, 'helpers.js'), 'utf8');
    const own = [...helpersSrc.matchAll(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
    for (const file of ['template-groups.hbs', 'template-groups-excel.hbs', 'template-groups-csv.hbs']) {
      const src = readFileSync(resolve(ARTIFACT_DIR, file), 'utf8');
      for (const name of own) {
        assert.doesNotMatch(src, new RegExp(`(\\{\\{[#~/^]?\\s*|\\()${name}(?=[\\s})])`), `${file} uses ${name}`);
      }
    }
  });
});

// CP-26 — the quantity is never summed across units of measure: each product row prints its unit, a group (or the total) whose
// items mix units has `uom` null and prints no quantity (the value, in money, still sums). Same rule in the PDF, Excel and CSV.
describe('inventory-stock-report — the unit of measure in the groups templates (ETP-6417 CP-26)', () => {
  const MIXED_RAW = [
    { node_id: 'w', parentId: null, type: 'group', groupType: 'warehouse', name: 'Almacén A', indent: 0, product_value: '', uom: null, ...figs(3725.5, 3748, { qty: 8, value: 80 }) },
    { node_id: 'w|a', parentId: 'w', type: 'item', name: 'Pan', warehouse_name: 'Almacén A', product_name: 'Pan', product_value: 'SK-1', indent: 1, unit_cost: 1, uom: 'Ud', ...figs(3723, 3723, { qty: 5, value: 50 }) },
    { node_id: 'w|b', parentId: 'w', type: 'item', name: 'Queso', warehouse_name: 'Almacén A', product_name: 'Queso', product_value: 'SK-2', indent: 1, unit_cost: 10, uom: 'Kg', ...figs(2.5, 25, { qty: 3, value: 30 }) },
    { node_id: 'v', parentId: null, type: 'group', groupType: 'warehouse', name: 'Almacén B', indent: 0, product_value: '', uom: 'Ud', ...figs(15, 20, { qty: 9, value: 10 }) },
  ];
  const MIXED = MIXED_RAW.map(withKinds).map((r) => ({ ...r, group: r.name, printCode: r.product_value, printName: r.name }));
  const TOTALS_MIXED = withKinds({ ...figs(3740.5, 3768, { qty: 17, value: 90 }), itemCount: 3, uom: null });
  const TOTALS_ONE = withKinds({ ...figs(15, 20, { qty: 9, value: 10 }), itemCount: 1, uom: 'Ud' });
  const lines = (csv) => csv.split('\n').filter((l) => l.trim() !== '');
  const metaOf = (over) => groupsMeta({ groupsTotals: TOTALS_MIXED, ...over }, MIXED);
  const rowHtml = (html, name) => html.split(new RegExp(`${name}(?:</span>)?</td>`))[1].split('</tr>')[0];

  for (const measure of ['both', 'units']) {
    it(`PDF, measure ${measure}: a mixed group prints "—" for the quantity and no unit, a one-unit group its quantity and unit, the value sums`, () => {
      const html = renderGroups('template-groups.hbs', metaOf({ groupsMeasure: measure }), MIXED);
      const a = rowHtml(html, 'Almacén A');
      assert.match(a, /<td class="cell-amount" title="Unidades de medida distintas">—<\/td>\s*<td><\/td>/);
      assert.doesNotMatch(a, /3\.?725/);
      if (measure === 'both') assert.match(a, /3\.748,00/); // the value still sums
      assert.match(rowHtml(html, 'Pan'), /<td class="cell-amount">3\.723<\/td>\s*<td>Ud<\/td>/);
      assert.match(rowHtml(html, 'Queso'), /<td class="cell-amount">2,5<\/td>\s*<td>Kg<\/td>/);
      assert.match(rowHtml(html, 'Almacén B'), /<td class="cell-amount">15<\/td>\s*<td>Ud<\/td>/);
      const total = html.split('<tr class="total-row">')[1].split('</tr>')[0];
      assert.match(total, /<td class="cell-amount" title="Unidades de medida distintas">—<\/td>\s*<td><\/td>/);
      assert.doesNotMatch(total, /3\.740/);
    });
  }

  it('PDF with a comparison: the whole quantity block of a mixed row is "—" (current, compared, change, and the % when it is shown)', () => {
    const cmp = (measure) => renderGroups('template-groups.hbs', metaOf({ groupsCompare: true, groupsMeasure: measure }), MIXED);
    const dashes = (tr) => (tr.match(/<td class="cell-amount[^"]*"[^>]*>—<\/td>/g) || []).length;
    // both: current, compared, change = 3 dashes; the value block has real figures (Var. € of the group is +3.668,00).
    assert.equal(dashes(rowHtml(cmp('both'), 'Almacén A').split('<td class="cell-amount">3.748')[0]), 3);
    // units alone: the % too = 4.
    assert.equal(dashes(rowHtml(cmp('units'), 'Almacén A')), 4);
    // The one-unit group keeps all its figures.
    assert.doesNotMatch(rowHtml(cmp('units'), 'Almacén B'), /—/);
    assert.match(cmp('both').split('<tr class="total-row">')[1], /<td class="cell-amount" title="Unidades de medida distintas">—<\/td>/);
  });

  it('PDF, value only: no quantity and no unit column at all', () => {
    const html = renderGroups('template-groups.hbs', metaOf({ groupsMeasure: 'value' }), MIXED);
    assert.deepEqual(headers(html), ['Concepto', 'Valor (€)']);
    assert.doesNotMatch(html, /<td>Ud<\/td>|<td>Kg<\/td>|Unidades de medida distintas/);
  });

  it('PDF: the total of a single-unit answer prints its quantity and unit', () => {
    const html = renderGroups('template-groups.hbs', metaOf({ groupsTotals: TOTALS_ONE }), MIXED);
    const total = html.split('<tr class="total-row">')[1].split('</tr>')[0];
    assert.match(total, /<td class="cell-amount">15<\/td>\s*<td>Ud<\/td>/);
  });

  it('CSV and Excel: every product prints its own quantity and unit, and the mixed-unit groups and totals of the tree are not printed at all', () => {
    const csv = lines(renderGroups('template-groups-csv.hbs', metaOf({ groupsMeasure: 'both' }), MIXED));
    assert.deepEqual(csv, [
      'Almacén;Código;Producto;Cantidad;Unidad;Coste;Valor',
      'Almacén A;SK-1;Pan;3723,00;Ud;1,00;3723,00',
      'Almacén A;SK-2;Queso;2,50;Kg;10,00;25,00',
    ]);
    const html = renderGroups('template-groups-excel.hbs', metaOf({ groupsMeasure: 'both' }), MIXED);
    const trs = html.split('<tr>');
    assert.equal(trs.length - 1, 3);
    assert.match(trs[2], /<td data-cell-type="number" data-cell-format-str="#,##0.00">3723<\/td>\s*<td>Ud<\/td>/);
    assert.match(trs[3], /<td data-cell-type="number" data-cell-format-str="#,##0.00">2\.5<\/td>\s*<td>Kg<\/td>/);
    // Never a bare sum of units of measure, nor a dash, in a numeric column.
    assert.doesNotMatch(csv.join('\n') + html, /—|3725|3740|3748|3768|NaN/);
  });
});

// CP-27 — a product with no stock still shows what it costs: the cost cell is only blank on group rows (and the Total row).
describe('inventory-stock-report — the cost of a product with no stock in the groups templates (ETP-6417 CP-27)', () => {
  const zeroItem = (name, cost) => ({ node_id: name, parentId: 'w', type: 'item', name, product_value: `SK-${name}`, indent: 1, unit_cost: cost, uom: 'Ud', ...figs(0, cost === null ? null : 0) });
  const ROWS_Z = [
    { node_id: 'w', parentId: null, type: 'group', groupType: 'warehouse', name: 'Almacén A', indent: 0, product_value: '', uom: 'Ud', ...figs(5, 50) },
    { node_id: 'a', parentId: 'w', type: 'item', name: 'Con', product_value: 'SK-C', indent: 1, unit_cost: 10, uom: 'Ud', ...figs(5, 50) },
    zeroItem('Vacio', 12.5),
    zeroItem('Sincoste', null),
  ].map(withKinds).map((r) => ({ ...r, group: 'Almacén A', printCode: r.product_value, printName: r.name, warehouse_name: 'Almacén A', product_name: r.name }));
  const meta = groupsMeta({ groupsTotals: withKinds({ ...figs(5, 50), itemCount: 3, uom: 'Ud' }) }, ROWS_Z);
  const lines = (csv) => csv.split('\n').filter((l) => l.trim() !== '');
  // A zero-stock item carries the "Sin stock" tag between its name and the end of the cell.
  const cells = (html, name) => [...html.split(new RegExp(`${name}(?:</span>)?(?:<span class="no-stock">Sin stock</span>)?</td>`))[1].split('</tr>')[0].matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);

  it('PDF: the zero-stock item prints its cost and a 0,00 value, one with no cost prints "—", the group and the Total stay blank', () => {
    const html = renderGroups('template-groups.hbs', meta, ROWS_Z);
    assert.deepEqual(cells(html, 'Vacio'), ['0', 'Ud', '12,50', '0,00']);
    assert.deepEqual(cells(html, 'Sincoste'), ['0', 'Ud', '—', '—']);
    assert.deepEqual(cells(html, 'Almacén A'), ['5', 'Ud', '', '50,00']); // a group: no cost
    assert.deepEqual(cells(html, 'Total'), ['5', 'Ud', '', '50,00']);
    assert.ok(headers(html).includes('Coste'));
  });

  it('CSV: the zero-stock item has its cost, one with no cost an empty cell; the group and the Total are not printed', () => {
    const out = lines(renderGroups('template-groups-csv.hbs', meta, ROWS_Z));
    assert.deepEqual(out, [
      'Almacén;Código;Producto;Cantidad;Unidad;Coste;Valor',
      'Almacén A;SK-C;Con;5,00;Ud;10,00;50,00',
      'Almacén A;SK-Vacio;Vacio;0,00;Ud;12,50;0,00',
      'Almacén A;SK-Sincoste;Sincoste;0,00;Ud;;',
    ]);
  });

  it('Excel: the zero-stock item has a number-typed cost, one with no cost an empty string cell; no group or Total row', () => {
    const html = renderGroups('template-groups-excel.hbs', meta, ROWS_Z);
    const trs = html.split('<tr>');
    assert.equal(trs.length - 1, 4);
    assert.match(trs[3], /<td>Ud<\/td>\s*<td data-cell-type="number" data-cell-format-str="#,##0.00">12\.5<\/td>\s*<td data-cell-type="number" data-cell-format-str="#,##0.00">0<\/td>/);
    assert.match(trs[4], /<td>Ud<\/td>\s*<td data-cell-type="string"(?: data-cell-format-str="[^"]*")?><\/td>\s*<td data-cell-type="string"(?: data-cell-format-str="[^"]*")?><\/td>/);
    assert.ok(headers(html).includes('Coste'));
  });
});

// QA 2026-12-04 — the headline card keeps the currency's decimals, and a row with no change says "—" in Var. % as in Var.
describe('inventory-stock-report — headline decimals and the % of a zero change in the groups templates (ETP-6417 QA)', () => {
  it('PDF: the stock value card and its "vs" line keep two decimals (37,50 €, never 38 €)', () => {
    const meta = groupsMeta({ groupsCompare: true, groupsKpis: { stockValue: 37.5, units: 1, productCount: 1, productsWithStock: 1, productsWithoutStock: 0, stockValueRef: 105076.28, unitsRef: 1, productsWithStockRef: 1, productsWithoutStockRef: 0 } });
    const html = renderGroups('template-groups.hbs', meta, COMPARED_ROWS);
    assert.match(html, /<div class="kpi-value">37,50 €<\/div>/);
    assert.match(html, /<div class="kpi-sub">vs 105\.076,28 €<\/div>/);
  });

  const row = (name, ref) => withKinds({ type: 'item', name, warehouse_name: 'Almacén A', product_name: name, product_value: '', indent: 0, unit_cost: 1, ...figs(20, 200, ref) });
  const SAME = [row('Same', { qty: 20, value: 200 })];
  const UP = [row('Up', { qty: 10, value: 100 })];
  const flatOf = (rows) => rows.map((r, i) => ({ ...r, node_id: `n${i}`, parentId: null, group: '', printCode: '', printName: r.name }));
  const metaFor = (rows, over) => groupsMeta({ groupsCompare: true, groupsTotals: withKinds({ ...figs(20, 200, { qty: 20, value: 200 }), itemCount: 1 }), ...over }, rows);

  it('PDF: a zero change is "—" in Var. % for units and for value, a real change keeps its signed %', () => {
    for (const measure of ['units', 'value']) {
      const same = renderGroups('template-groups.hbs', metaFor(SAME, { groupsMeasure: measure }), SAME);
      assert.doesNotMatch(same, /<td class="cell-amount">0,00 %<\/td>/, measure);
      assert.match(same.split('Same</span></td>')[1].split('</tr>')[0], /<td class="cell-amount var-zero">—<\/td><td class="cell-amount">—<\/td>/, measure);
      const up = renderGroups('template-groups.hbs', metaFor(UP, { groupsMeasure: measure }), UP);
      assert.match(up, /<td class="cell-amount">100,00 %<\/td>/, measure);
    }
  });

  it('CSV and Excel: a zero change prints Var. % valor as 0.0 (one decimal, no sign) next to its Var. of 0, a real change its %; units alone has no %', () => {
    const csvOf = (rows, measure) => renderGroups('template-groups-csv.hbs', metaFor(rows, { groupsMeasure: measure }), rows).split('\n').filter(Boolean);
    const xlsxOf = (rows, measure) => renderGroups('template-groups-excel.hbs', metaFor(rows, { groupsMeasure: measure }), rows);
    const same = flatOf(SAME);
    const up = flatOf(UP);
    assert.equal(csvOf(same, 'value')[1], 'Almacén A;;Same;200,00;200,00;0,00;0,0');
    assert.equal(csvOf(up, 'value')[1], 'Almacén A;;Up;200,00;100,00;100,00;100,0');
    assert.match(xlsxOf(same, 'value'), /<td data-cell-type="number" data-cell-format-str="#,##0.00">0<\/td><td data-cell-type="number" data-cell-format-str="0\.0">0\.0<\/td>/);
    assert.match(xlsxOf(up, 'value'), /<td data-cell-type="number" data-cell-format-str="0\.0">100\.0<\/td>/);
    assert.equal(csvOf(same, 'units')[1], 'Almacén A;;Same;;20,00;20,00;0,00'); // no unit on this row; no % column for units
    assert.equal(csvOf(same, 'units').length, 2); // no Total line
  });
});

// ---------------------------------------------------------------------------
// ETP-6417 — the drill artifacts print their own mock rows with the canonical helpers only, and the groups CSV
// never double-stashes `csvField` (it would HTML-escape the helper's own `""`).
// ---------------------------------------------------------------------------
const DRILL_LABELS = {
  movement_date: 'Fecha', doc_type_name: 'Tipo', document_no: 'Documento', bpartner_name: 'Tercero', warehouse_name: 'Almacén',
  qty_in: 'Entrada', qty_out: 'Salida', running_qty: 'Saldo', unit_cost: 'Coste unit.',
  document_date: 'Fecha', product_value: 'Referencia', product_name: 'Producto', qty: 'Cantidad',
};

function renderDrill(artifact) {
  const dir = resolve(ARTIFACT_DIR, `../${artifact}`);
  const hb = Handlebars.create();
  registerReportHelpers(hb); // the canonical set only: a per-report helper would mask a "Missing helper"
  const rows = JSON.parse(readFileSync(resolve(dir, 'mock-data.json'), 'utf8'));
  const html = hb.compile(expandBrandingPartial(readFileSync(resolve(dir, 'template.hbs'), 'utf8')))({
    css: '', meta: { title: 'Titulo', filters: [], labels: DRILL_LABELS }, rows,
  });
  return { html, rows };
}

describe('inventory-stock-movements — template.hbs renders its mock rows (ETP-6417)', () => {
  const { html, rows } = renderDrill('inventory-stock-movements');

  it('prints one body row per movement with its document, partner and warehouse', () => {
    assert.equal((html.match(/<tbody>[\s\S]*<\/tbody>/)[0].match(/<tr>/g) || []).length, rows.length);
    for (const text of ['10000003', 'Acme', 'Main warehouse', 'Goods Receipt']) assert.match(html, new RegExp(text));
  });

  it('names every column with its label and leaves no unresolved placeholder or NaN', () => {
    assert.deepEqual(headers(html), ['Fecha', 'Tipo', 'Documento', 'Tercero', 'Almacén', 'Entrada', 'Salida', 'Saldo', 'Coste unit.']);
    assert.doesNotMatch(html, /NaN|\{\{|undefined/);
  });
});

describe('inventory-stock-document — template.hbs renders its mock rows (ETP-6417)', () => {
  const { html, rows } = renderDrill('inventory-stock-document');

  it('prints one body row per document line with its reference and product', () => {
    assert.equal((html.match(/<tbody>[\s\S]*<\/tbody>/)[0].match(/<tr>/g) || []).length, rows.length);
    for (const text of ['10000003', 'SK-001', 'Water']) assert.match(html, new RegExp(text));
  });

  it('names every column with its label and leaves no unresolved placeholder or NaN', () => {
    assert.deepEqual(headers(html), ['Documento', 'Fecha', 'Referencia', 'Producto', 'Cantidad', 'Coste unit.']);
    assert.doesNotMatch(html, /NaN|\{\{|undefined/);
  });
});

// ETP-6711 — a never-moved product reaches the templates with no warehouse (null) and `noStockHistory` (classic) / `noHistory` (groups).
describe('inventory-stock-report — products with no stock history in the templates (ETP-6711)', () => {
  const NH_ROW = row({ productSearchKey: 'NH-1', product: 'Sofá', warehouse: null, noStockHistory: true, qtyOnHand: 0, unitCost: null, totalValuation: null });
  const TAG = 'Sin historial de stock';
  const rowOf = (html, key) => html.split(/<tr[ >]/).find((r) => r.includes(key));

  for (const [name, meta, expected] of [
    ['ungrouped table', { dimensionField: '' }, /<td>Sin historial de stock<\/td>/],
    ['grouped by product (warehouse column)', { dimensionField: 'product' }, /<td>Sin historial de stock<\/td>/],
    ['grouped by warehouse (card head)', { dimensionField: 'warehouse' }, /<span class="value">Sin historial de stock<\/span>/],
  ]) {
    it(`template.hbs, ${name}: the missing warehouse prints the no-history label, never null or undefined`, () => {
      const html = render(meta, [NH_ROW]);
      assert.match(html, expected);
      assert.doesNotMatch(rowOf(html, 'NH-1'), /null|undefined/);
    });
  }

  it('template-csv.hbs and template-excel.hbs print the label in the warehouse cell and never null or undefined', () => {
    const csvLine = renderTemplate('template-csv.hbs', [NH_ROW]).split('\n').find((l) => l.includes('NH-1'));
    assert.match(csvLine, /^NH-1;Sofá;Sin historial de stock;/);
    assert.doesNotMatch(csvLine, /null|undefined/);
    const excelRow = rowOf(renderTemplate('template-excel.hbs', [NH_ROW]), 'NH-1');
    assert.match(excelRow, /<td>Sin historial de stock<\/td>/);
    assert.doesNotMatch(excelRow, /null|undefined/);
  });

  describe('template-groups.hbs (PDF)', () => {
    // What the builder hands the template for a never-moved leaf and its synthetic group: quantity 0, and the value 0 with a
    // cost (also at the compared date), null without one.
    const rowsFor = (cost, compare) => {
      const value = cost === null ? null : 0;
      const figures = figs(0, value, compare ? { qty: 0, value } : undefined);
      return [
        { type: 'group', groupType: 'warehouse', name: 'Sin historial de stock', note: 'Nunca tuvieron entradas ni salidas', indent: 0, product_value: '', noHistory: true, uom: 'Ud', ...figures },
        { type: 'item', name: 'Sofá', product_value: 'SK-3', indent: 1, unit_cost: cost, unit_cost_ref: compare ? cost : null, noHistory: true, uom: 'Ud', ...figures },
      ].map((r) => withKinds(cost === null ? { ...r, valueVariation: null } : r));
    };
    const render6711 = (cost, compare) => {
      const rows = rowsFor(cost, compare);
      const totals = withKinds({ ...figs(0, cost === null ? null : 0), itemCount: 1, uom: 'Ud' });
      return renderGroups('template-groups.hbs', groupsMeta({ labels: L({ groupsNoHistory: TAG }), groupsTotals: totals, groupsCompare: compare }, rows), rows);
    };
    const cellsOf = (html, name) => [...html.split(`${name}`)[1].split('</tr>')[0].matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);

    for (const [name, cost, compare, itemCells, groupValue] of [
      ['with a cost', 12.5, false, ['12,50', '0,00'], '0,00'],
      ['without a cost', null, false, ['—', '—'], '—'],
      // Comparing: cost, compared cost, value, compared value, Var. ("—" for no change) and Var. % (no base).
      ['with a cost, comparing', 12.5, true, ['12,50', '12,50', '0,00', '0,00', '—', '—'], null],
      ['without a cost, comparing', null, true, ['—', '—', '—', '—', '—', ''], null],
    ]) {
      it(`a never-moved product ${name}: tagged, the group prints its note, cost and value read ${itemCells[0]}`, () => {
        const html = render6711(cost, compare);
        assert.match(html, /<span class="no-history">Sin historial de stock<\/span>/);
        assert.match(html, /<div class="row-note">Nunca tuvieron entradas ni salidas<\/div>/);
        assert.deepEqual(cellsOf(html, '>SK-3 <span class="row-name">Sofá').slice(-itemCells.length), itemCells);
        if (groupValue) assert.equal(cellsOf(html, '>Sin historial de stock').at(-1), groupValue);
      });
    }
  });
});

// ETP-6711 — the seam between the contract SQL (`no_history`) and what the groups templates read (`noHistory`): the mapping lives in core's
// report-groups.js, so the test runs the REAL builder. It skips on a core that predates the flag (the published one until it is bumped).
const groupsCore = await loadReportCli('report-groups').catch(() => ({}));
const sqlShaped = { warehouse_id: '', warehouse_name: null, category_id: 'c1', category_name: 'Genérico', product_id: 'P3', product_value: 'SK-3', product_name: 'Sofá', uom: 'Ud', qty: 0, unit_cost: null, value: null, no_history: true };
const CORE_NO_HISTORY_SKIP = typeof groupsCore.buildGroupedTree !== 'function'
  || groupsCore.buildGroupedTree([sqlShaped], { groupBy: 'none' }).rows[0]?.noHistory !== true
  && 'core without the no_history mapping (ETP-6711; run with LOCAL_CORE=1 or bump the core)';

describe('inventory-stock-report — contract SQL no_history reaches the groups templates through the core builder (ETP-6711)', { skip: CORE_NO_HISTORY_SKIP }, () => {
  const items = groupsCore.buildGroupedTree([sqlShaped], { groupBy: 'none' }).rows.filter((r) => r.type === 'item').map((r) => withKinds({ ...r, ...groupsCore.renderVariation?.(r) }));
  const meta = (over) => groupsMeta({ groupsCompare: false, groupsMeasure: 'both', groupsTotals: withKinds({ ...figs(0, 0), itemCount: 1, uom: 'Ud' }), ...over }, items);

  it('the contract SQL emits the column the builder reads', () => {
    assert.match(JSON.parse(readFileSync(resolve(ARTIFACT_DIR, 'report-contract.json'), 'utf8')).sql.query, /AS no_history\b/);
  });

  it('CSV and Excel print the never-moved leaf with no cost as quantity 0 with an empty warehouse, cost and value, never "—"', () => {
    const csv = renderGroups('template-groups-csv.hbs', meta(), items).split('\n').filter((l) => l.includes('SK-3'));
    assert.deepEqual(csv, [';SK-3;Sofá;0,00;Ud;;']);
    const xlsx = renderGroups('template-groups-excel.hbs', meta(), items);
    assert.doesNotMatch(xlsx, /—|NaN/);
    assert.match(xlsx, /<td data-cell-type="number" data-cell-format-str="#,##0\.00">0<\/td>/);
  });
});

describe('inventory-stock-report — template-groups-csv.hbs wires csvField as a triple-stash only (ETP-6417)', () => {
  const src = readFileSync(resolve(ARTIFACT_DIR, 'template-groups-csv.hbs'), 'utf8');

  it('never double-stashes csvField, and declares none of its own', () => {
    assert.match(src, /\{\{\{csvField /);
    assert.doesNotMatch(src.replace(/\{\{\{csvField [^}]*\}\}\}/g, ''), /\{\{\s*csvField/);
    assert.doesNotMatch(readFileSync(resolve(ARTIFACT_DIR, 'helpers.js'), 'utf8'), /function\s+csvField/);
  });
});
