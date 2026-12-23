import { buildJsreportHelpersString } from './helpers/report-html-helpers.js';

export function buildListingHelpers(separators) {
  return buildJsreportHelpersString(undefined, undefined, separators) + `
function formatDate(value) {
  if (value == null || value === '') return '';
  var d = new Date(value);
  if (isNaN(d.getTime())) return String(value);
  return new Intl.DateTimeFormat('en-US', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
`;
}

// Shared listing layout for preview, PDF and Excel.
export const LISTING_TEMPLATE = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><style>{{{css}}}</style></head>
<body><div class="report-container">
  <div class="report-header">
    <div class="report-brand">{{#if meta.logo}}<img class="report-logo" src="{{meta.logo}}" alt="">{{/if}}<div class="report-title">{{meta.title}}</div></div>
    <div class="report-meta"><div>{{formatDate meta.generatedAt}}</div><div>{{meta.recordCount}} {{meta.recordsLabel}}</div></div>
  </div>
  {{#if meta.filters.length}}
  <div class="report-filters"><strong>{{meta.filtersLabel}}:</strong>
    {{#each meta.filters}}<span> {{this.label}}: {{this.value}} &nbsp;</span>{{/each}}
  </div>
  {{/if}}
  <table class="report-table">
    <thead><tr>{{#each columns}}<th>{{this.label}}</th>{{/each}}</tr></thead>
    <tbody>
      {{#each rows}}<tr>
        {{#each ../columns}}
          {{#ifCond this.type '===' 'boolean'}}
            <td class="cell-boolean">{{#if (lookup ../this this.key)}}<span class="yes">{{../../meta.yesLabel}}</span>{{else}}<span class="no">{{../../meta.noLabel}}</span>{{/if}}</td>
          {{else}}{{#ifCond this.type '===' 'amount'}}{{#if @root.meta.isXlsx}}
            <td class="cell-amount" data-cell-type="{{numCellType (lookup ../this this.key)}}" data-cell-format-str="#,##0.00">{{round2 (lookup ../this this.key)}}</td>{{else}}
            <td class="cell-amount">{{formatCurrency (lookup ../this this.key)}}</td>{{/if}}
          {{else}}{{#ifCond this.type '===' 'date'}}
            <td>{{formatDate (lookup ../this this.key)}}</td>
          {{else}}
            <td{{#if @root.meta.isXlsx}}{{#if (lookup @root.meta.numericTypes this.type)}} data-cell-type="{{numCellType (lookup ../this this.key)}}"{{/if}}{{/if}}>{{lookup ../this this.key}}</td>
          {{/ifCond}}{{/ifCond}}{{/ifCond}}
        {{/each}}
      </tr>{{/each}}
    </tbody>
  </table>
  <div class="report-footer">
    <div class="report-summary">{{meta.totalLabel}}: {{meta.recordCount}} {{meta.recordsLabel}}</div>
    <div>{{meta.generatedByLabel}}</div>
  </div>
</div></body></html>`;

// CSV template (text recipe).
//
// Every label and every cell goes through `csvField` (ETP-5032), the canonical
// helper `buildHelpersCode()` already ships — it neutralizes spreadsheet formula
// injection (a Contact whose name is `=HYPERLINK(...)` must export as literal
// text, CWE-1236) and applies RFC 4180 quoting, which this template previously
// did not do at all: a value containing a comma silently split into two cells.
//
// TRIPLE-stash is mandatory ({{{ }}}, never {{ }}): Handlebars HTML-escapes
// double-stash output, which turns csvField's own escaped `""` into
// `&quot;&quot;` and corrupts the file. Same rule as the reports'
// template-csv.hbs.
//
// ETP-6719: starts with the UTF-8 BOM (Excel reads accents), separates with {{csvSep}} and writes an amount column
// through csvNum (fixed2 x), any other numeric column through csvNum unrounded: ';' and ',' decimal for a Spanish
// `meta.locale`, ',' and '.' otherwise.
export const CSV_TEMPLATE = `\uFEFF{{#each columns}}{{{csvField this.label}}}{{#unless @last}}{{csvSep}}{{/unless}}{{/each}}
{{#each rows}}{{#each ../columns}}{{#ifCond this.type '===' 'amount'}}{{{csvNum (fixed2 (lookup ../this this.key))}}}{{else}}{{#if (lookup @root.meta.numericTypes this.type)}}{{{csvNum (lookup ../this this.key)}}}{{else}}{{{csvField (lookup ../this this.key)}}}{{/if}}{{/ifCond}}{{#unless @last}}{{csvSep}}{{/unless}}{{/each}}
{{/each}}`;

export const SAMPLE_ROWS = [
  { documentNo: 'F-2026/0001', date: '2026-01-15', partner: 'Cliente de ejemplo S.A.', status: 'CO', amount: 1815 },
  { documentNo: 'F-2026/0002', date: '2026-01-18', partner: 'Distribuciones Norte S.L.', status: 'CO', amount: 920.5 },
  { documentNo: 'F-2026/0003', date: '2026-01-22', partner: 'Comercial Sur S.A.', status: 'DR', amount: 4310 },
  { documentNo: 'F-2026/0004', date: '2026-02-03', partner: 'Servicios Levante S.L.', status: 'CO', amount: 275.9 },
  { documentNo: 'F-2026/0005', date: '2026-02-09', partner: 'Cliente de ejemplo S.A.', status: 'CO', amount: 1260 },
  { documentNo: 'F-2026/0006', date: '2026-02-14', partner: 'Talleres Centro S.L.', status: 'DR', amount: 745.3 },
];
