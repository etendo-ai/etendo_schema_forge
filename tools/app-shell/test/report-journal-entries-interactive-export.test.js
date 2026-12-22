// @covers artifacts/report-journal-entries/template.hbs
// @covers artifacts/report-journal-entries/template-excel.hbs
// @covers artifacts/report-journal-entries/template-csv.hbs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Handlebars from 'handlebars';
import { registerReportHelpers, buildJsreportHelpersString } from '../../../templates/reports/helpers/report-html-helpers.js';

// ETP-6513 — the three templates have a `{{#if meta.journal}}` branch for the interactive view's export
// (meta.journal is built by the engine's buildRenderJournal in schema_forge_core); without it they render
// the flat legacy rows exactly as before. Same render paths as report-general-ledger-excel-csv-dimensions.

const DIR = resolve(import.meta.dirname, '../../../artifacts/report-journal-entries');
const read = (f) => readFileSync(resolve(DIR, f), 'utf8');
const BRANDING = readFileSync(resolve(import.meta.dirname, '../../../templates/reports/document-branding.hbs'), 'utf8');

const line = (no, name, dr, cr) => ({ account_no: no, account_name: name, amtacctdr: dr, amtacctcr: cr });
const entry = (over) => ({
  key: 'g|d', entryNo: 1, date: '2026-01-15', documentType: 'Doc', docBaseType: 'ARI', isReturn: 'N', documentNo: 'INV-1',
  bpName: 'Acme, Inc', description: 'Rent', balanced: true, expanded: true, debit: 100, credit: 100,
  lines: [line('43000', 'Clientes', 100, 0), line('70000', 'Ventas', 0, 100)], ...over,
});
const OPEN = entry({});
const CLOSED = entry({ key: 'h|d', entryNo: 2, documentNo: 'INV-2', expanded: false, balanced: false, debit: 50, credit: 40, lines: [line('1', 'X', 50, 0), line('2', 'Y', 0, 40)] });
const META = {
  title: 'Journal Entries', locale: 'es_ES', filters: [], params: {},
  ui: { total: 'TOTAL-UI', unbalanced: 'UNBAL-UI', generatedBy: 'x' },
  labels: { entryGroupBy: 'GROUP-LBL', fact_acct_group_id: 'No', dateacct: 'Fecha', document_type: 'Doc', documentno: 'DocNo', bPartnerId: 'BP', entry_description: 'Desc', account_no: 'Acct', account_name: 'AcctName', amtacctdr: 'Debe', amtacctcr: 'Haber' },
};
const journal = (by) => ({
  by,
  groups: [{ key: 'k', label: by ? 'GROUP-JAN' : '', entries: [OPEN, CLOSED], debit: 150, credit: 140 }],
  totals: { debit: 150, credit: 140, entries: 2, unbalanced: 1 },
});
const LEGACY_ROW = { entry_no: 77, dateacct: '2026-01-15', document_type: 'LEGACY-DOC', fact_acct_group_id: 'g1', account_no: 'LEG-ACCT', account_name: 'Legacy', amtacctdr: 10, amtacctcr: 0 };

function html(file, meta) {
  const hb = Handlebars.create();
  registerReportHelpers(hb, read('helpers.js'));
  return hb.compile(read(file).replace(/\{\{>\s*document-branding\s*\}\}/g, BRANDING))({ css: '', rows: [LEGACY_ROW], meta: { generatedAt: '2026-01-15', ...META, ...meta } });
}

function csv(meta) {
  const built = buildJsreportHelpersString(read('helpers.js'));
  const names = [...built.matchAll(/^function\s+(\w+)\s*\(/gm)].map((m) => m[1]);
  // eslint-disable-next-line no-new-func
  const helpers = new Function(`${built}\nreturn { ${names.join(', ')} };`)();
  const hb = Handlebars.create();
  for (const [n, fn] of Object.entries(helpers)) hb.registerHelper(n, fn);
  return hb.compile(read('template-csv.hbs'))({ rows: [LEGACY_ROW], meta: { ...META, ...meta } });
}

describe('report-journal-entries template.hbs — meta.journal branch (ETP-6513)', () => {
  it('renders groups, entries, only the open entry lines, the translated doc type and the total with the unbalanced count', () => {
    const out = html('template.hbs', { journal: journal('month') });
    assert.match(out, /GROUP-JAN/);
    assert.match(out, /Factura de Venta INV-1/); // ARI -> es_ES override, not the raw documentType
    assert.match(out, /Clientes/);   // open entry's lines
    assert.doesNotMatch(out, />X</); // closed entry: no lines
    assert.match(out, /TOTAL-UI[\s\S]*UNBAL-UI: 1/);
    assert.doesNotMatch(out, /LEGACY-DOC/);
  });

  it('does not emit a group row when not grouped', () => {
    assert.doesNotMatch(html('template.hbs', { journal: journal('') }), /class="journal-group"/);
  });

  it('without meta.journal renders the flat legacy rows unchanged', () => {
    const out = html('template.hbs', {});
    assert.match(out, /LEGACY-DOC/);
    assert.match(out, /LEG-ACCT/);
    assert.doesNotMatch(out, /class="journal-total"/);
  });
});

describe('report-journal-entries template-excel.hbs — meta.journal branch (ETP-6513)', () => {
  it('gives one row per line for an open entry and one totals row for a closed one, raw numbers', () => {
    const out = html('template-excel.hbs', { journal: journal('') });
    assert.equal((out.match(/<tr>/g) || []).length, 1 + 2 + 1); // header + 2 lines + closed entry (header row uses <tr> too)
    assert.match(out, /<table name="Journal Entries">/, 'the sheet is named after the report (ETP-6722)');
    assert.match(out, /<td data-cell-type="number" data-cell-format-str="#,##0\.00">50<\/td>\s*<td data-cell-type="number" data-cell-format-str="#,##0\.00">40<\/td>/);
    assert.doesNotMatch(out, /LEGACY-DOC/);
    assert.doesNotMatch(out, /GROUP-LBL/);
  });

  it('adds the grouping as a first column', () => {
    const out = html('template-excel.hbs', { journal: journal('month') });
    assert.match(out, /<th>GROUP-LBL<\/th>/);
    assert.match(out, /<td>GROUP-JAN<\/td>/);
  });

  it('without meta.journal renders the legacy rows', () => {
    assert.match(html('template-excel.hbs', {}), /LEG-ACCT/);
  });
});

describe('report-journal-entries template-csv.hbs — meta.journal branch (ETP-6513)', () => {
  it('prints the interactive rows with csvField quoting and a stable column count', () => {
    const out = csv({ journal: journal('') }).trim().split('\n');
    assert.equal(out.length, 1 + 2 + 1);
    assert.match(out[1], /"Acme, Inc"/);
    assert.match(out[1], /Factura de Venta/);
    assert.match(out[3], /;;;50,00;40,00$/); // closed entry: one row, no account, its totals (es_ES: ";" and "," decimal)
  });

  it('en_US writes the same ";" and "," decimal and quotes only what needs it', () => {
    const out = csv({ locale: 'en_US', journal: journal('') }).trim().split('\n');
    assert.match(out[3], /;;;50,00;40,00$/);
    assert.match(out[1], /"Acme, Inc"/);
    assert.doesNotMatch(out[1].replace(/"Acme, Inc"/, ''), /,(?!\d)/);
  });

  it('writes a negative amount as a number (no apostrophe) and quotes a text cell holding ";"', () => {
    const NEG = entry({ bpName: 'A; B', lines: [line('43000', 'Clientes', -57.27, 0), line('70000', 'Ventas', 0, 57.27)] });
    const j = { ...journal(''), groups: [{ key: 'k', label: '', entries: [NEG], debit: 0, credit: 0 }] };
    const es = csv({ journal: j }).trim().split('\n');
    assert.match(es[1], /;-57,27;/);
    assert.match(es[1], /"A; B"/);
    assert.doesNotMatch(es[1], /'-/);
    assert.match(csv({ locale: 'en_US', journal: j }).trim().split('\n')[1], /;-57,27;/);
  });

  it('prefixes the group label column when grouped', () => {
    const out = csv({ journal: journal('month') }).trim().split('\n');
    assert.match(out[0], /^GROUP-LBL;/);
    assert.match(out[1], /^GROUP-JAN;/);
  });

  it('without meta.journal prints the legacy rows', () => {
    assert.match(csv({}), /LEG-ACCT/);
  });
});
