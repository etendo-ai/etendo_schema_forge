// @covers tools/app-shell/src/components/contract-ui/ReportDrawer.jsx
import { describe, it, expect } from 'vitest';
import Handlebars from 'handlebars';
import { CSV_TEMPLATE } from '../../../../../../templates/reports/listingTemplate.js';
import { buildJsreportHelpersString } from '../../../../../../templates/reports/helpers/report-html-helpers.js';

// ETP-5032 / SEC-04 — the list "Print → CSV" export.
//
// This template is reachable from EVERY list (the printer button in ListView), Contacts
// included, and it used to interpolate raw values with `{{ }}`: no formula neutralization
// and no RFC 4180 quoting at all. So a Contact named `=HYPERLINK("http://x","Click")`
// exported as an active formula (CWE-1236), and any value containing a comma silently
// split into two cells.
//
// The template is compiled here with the SAME helper string the report server sends to jsreport
// (`buildJsreportHelpersString`), so these tests exercise the real render path rather
// than a re-implementation of it. Asserting on the compiled output — not on the
// component's source text — is what makes them catch an unreachable code path.
const HELPERS = buildJsreportHelpersString();

/** Compiles CSV_TEMPLATE with the drawer's real helper set. */
const NAMES = [...HELPERS.matchAll(/^function\s+(\w+)\s*\(/gm)].map((m) => m[1]);
const EMITTED = new Function(`${HELPERS}\nreturn { ${NAMES.join(', ')} };`)();
const BOM = '\uFEFF';

/** Raw render, BOM included (ETP-6719). `meta` carries the locale and numericTypes the drawer sends. */
function renderRaw(columns, rows, meta = {}) {
  const hb = Handlebars.create();
  for (const [name, fn] of Object.entries(EMITTED)) hb.registerHelper(name, fn);
  return hb.compile(CSV_TEMPLATE)({ columns, rows, meta });
}

/** Compiles CSV_TEMPLATE with the drawer's real helper set; the BOM is asserted on its own below. */
function renderCsv(columns, rows, meta) {
  return renderRaw(columns, rows, meta).replace(BOM, '');
}

const COLUMNS = [
  { key: 'name', label: 'Name', type: 'string' },
  { key: 'city', label: 'City', type: 'string' },
];

/** The data line of a one-row render. */
function dataLine(name, city = 'Barcelona') {
  return renderCsv(COLUMNS, [{ name, city }]).split('\n')[1];
}

describe('ReportDrawer CSV_TEMPLATE — formula neutralization', () => {
  it('exports the HYPERLINK payload as literal text in a single cell', () => {
    expect(dataLine('=HYPERLINK("http://example.com","Click aqui")')).toBe(
      '"\'=HYPERLINK(""http://example.com"",""Click aqui"")";Barcelona',
    );
  });

  it('neutralizes each classic trigger', () => {
    expect(dataLine('=1+1')).toBe("'=1+1;Barcelona");
    expect(dataLine('+SUM(A1:A2)')).toBe("'+SUM(A1:A2);Barcelona");
    expect(dataLine('-CMD')).toBe("'-CMD;Barcelona");
    expect(dataLine('@SUM(A1:A2)')).toBe("'@SUM(A1:A2);Barcelona");
  });

  it('neutralizes the DDE payload', () => {
    expect(dataLine("+cmd|' /C calc'!A0")).toBe("'+cmd|' /C calc'!A0;Barcelona");
  });

  it('neutralizes a trigger hidden behind leading whitespace', () => {
    expect(dataLine('   =1+1')).toBe("'   =1+1;Barcelona");
  });

  it('neutralizes a formula-shaped column LABEL too', () => {
    const csv = renderCsv([{ key: 'name', label: '=1+1' }], []);
    expect(csv.split('\n')[0]).toBe("'=1+1");
  });

  it('leaves ordinary values untouched', () => {
    expect(dataLine('Talleres Molina')).toBe('Talleres Molina;Barcelona');
  });
});

describe('ReportDrawer CSV_TEMPLATE — RFC 4180 correctness', () => {
  it('keeps a value containing a comma in one cell', () => {
    expect(dataLine('Molina, S.L.')).toBe('"Molina, S.L.";Barcelona');
  });

  it('doubles an embedded quote instead of breaking the cell', () => {
    expect(dataLine('He said "hi"')).toBe('"He said ""hi""";Barcelona');
  });

  it('quotes a value containing a line break, so the embedded newline stays inside the cell', () => {
    const csv = renderCsv(COLUMNS, [{ name: 'line one\nline two', city: 'Barcelona' }]);
    expect(csv.trim()).toBe('Name;City\n"line one\nline two";Barcelona');
  });

  it('never HTML-escapes its own quotes (the triple-stash requirement)', () => {
    const csv = renderCsv(COLUMNS, [{ name: 'He said "hi"', city: 'A, B' }]);
    expect(csv).not.toContain('&quot;');
    expect(csv).not.toContain('&#x27;');
    expect(csv).not.toContain('&amp;');
  });

  it('emits one header line and one line per row, semicolon separated', () => {
    const csv = renderCsv(COLUMNS, [{ name: 'A', city: 'B' }, { name: 'C', city: 'D' }]);
    expect(csv.trim().split('\n')).toEqual(['Name;City', 'A;B', 'C;D']);
  });
});

// ETP-6719 — the export never depends on the UI locale: BOM, ';' separator, decimal comma, typed number columns.
describe('ReportDrawer CSV_TEMPLATE — locale, BOM and number columns (ETP-6719)', () => {
  const NUMERIC = { number: true, price: true, quantity: true, decimal: true, integer: true };
  const COLS = [
    { key: 'name', label: 'Name', type: 'string' },
    { key: 'total', label: 'Total', type: 'amount' },
    { key: 'qty', label: 'Qty', type: 'quantity' },
  ];
  const meta = (locale) => ({ locale, numericTypes: NUMERIC });
  const line = (rows, locale) => renderCsv(COLS, rows, meta(locale)).split('\n')[1];

  it('starts with the UTF-8 BOM, once', () => {
    const csv = renderRaw(COLS, [], meta('en_US'));
    expect(csv.startsWith(BOM + 'Name')).toBe(true);
    expect(csv.indexOf(BOM, 1)).toBe(-1);
  });

  it('es_ES separates with ";" and writes the decimal with a comma, amounts at two decimals', () => {
    expect(renderCsv(COLS, [{ name: 'A', total: 1234.5, qty: 2.5 }], meta('es_ES')).split('\n')).toEqual(['Name;Total;Qty', 'A;1234,50;2,5', '']);
  });

  it('es_AR behaves as Spanish too', () => {
    expect(line([{ name: 'A', total: 10, qty: 1 }], 'es_AR')).toBe('A;10,00;1');
  });

  it('en_US and a missing locale write the same ";" and decimal comma', () => {
    expect(line([{ name: 'A', total: 1234.5, qty: 2.5 }], 'en_US')).toBe('A;1234,50;2,5');
    expect(line([{ name: 'A', total: 1234.5, qty: 2.5 }], undefined)).toBe('A;1234,50;2,5');
  });

  it('a negative amount stays a number: no apostrophe, in es and en alike', () => {
    expect(line([{ name: 'A', total: -57.27, qty: -3 }], 'es_ES')).toBe('A;-57,27;-3');
    expect(line([{ name: 'A', total: -57.27, qty: -3 }], 'en_US')).toBe('A;-57,27;-3');
  });

  it('a text cell containing ";" is quoted, and a text cell that looks like a negative formula is still neutralized', () => {
    expect(line([{ name: 'Molina; S.L.', total: 1, qty: 1 }], 'es_ES')).toBe('"Molina; S.L.";1,00;1');
    expect(line([{ name: '-1+1', total: 1, qty: 1 }], 'es_ES')).toBe("'-1+1;1,00;1");
  });

  it('a non-numeric value in a number column goes through csvField, a null one is empty', () => {
    expect(line([{ name: 'A', total: null, qty: '=1+1' }], 'en_US')).toBe("A;;'=1+1");
    expect(line([{ name: 'A', total: null, qty: '' }], 'es_ES')).toBe('A;;');
  });

  it('price, decimal and integer columns are number cells as well, written unrounded', () => {
    const cols = [{ key: 'p', label: 'P', type: 'price' }, { key: 'd', label: 'D', type: 'decimal' }, { key: 'i', label: 'I', type: 'integer' }];
    expect(renderCsv(cols, [{ p: 9.999, d: -0.125, i: 7 }], meta('es_ES')).split('\n')[1]).toBe('9,999;-0,125;7');
  });

  it('a generated `number` column with a negative fraction is an unquoted number cell with a decimal comma, in es and en', () => {
    const cols = [{ key: 'n', label: 'N', type: 'number' }];
    expect(renderCsv(cols, [{ n: -3.5 }], meta('es_ES')).split('\n')[1]).toBe('-3,5');
    expect(renderCsv(cols, [{ n: -3.5 }], meta('en_US')).split('\n')[1]).toBe('-3,5');
  });
});
