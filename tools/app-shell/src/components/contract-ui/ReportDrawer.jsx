import { useRef, useEffect, useState, useCallback, useMemo } from 'react';
import {
  XIcon,
  PrinterIcon,
  DownloadSimpleIcon,
  FileXlsIcon,
  FileTextIcon,
  CircleNotchIcon,
  EyeIcon,
} from '@phosphor-icons/react';
import { escapeHtml } from '@/lib/escapeHtml.js';
import { createGridDateFormatter, gridCellText } from '@/lib/gridCellText.js';
import { useCurrency } from '@/hooks/useCurrency.jsx';
import { useAnimatedOpen } from '@/lib/useAnimatedOpen.js';
import { useUI, useLocale, useLocaleSwitch, useMenuLabel, getStoredLocale } from '@/i18n';
import { buildJsreportHelpersString } from '../../../../../templates/reports/helpers/report-html-helpers.js';
import { getCurrencyFormatConfig } from '@/lib/currencyFormatConfig.js';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { loadCompanyLogo, loadDocTemplateConfig } from '@/windows/custom/shared/docTemplateConfig.js';
import { resolveListingCss } from '@/windows/custom/shared/printableStyle.js';
import { NetworkError } from '@etendo-ai/app-shell-core/auth';
import { resolveBackendSort } from '@etendo-ai/app-shell-core/lib/gridQuery.js';
import { ATTR_NON_FILTER_PARAMS } from '@/components/custom-fields/customFieldColumns.js';

// ---------------------------------------------------------------------------
// jsreport recipe ↔ format mapping
// Labels are resolved at render time via useUI() (see FORMATS usage below).
// ---------------------------------------------------------------------------
const FORMATS = [
  { id: 'preview', labelKey: 'preview', icon: EyeIcon, recipe: 'html' },
  { id: 'pdf', labelKey: 'pdf', icon: DownloadSimpleIcon, recipe: 'chrome-pdf', ext: 'pdf', mime: 'application/pdf' },
  { id: 'xlsx', labelKey: 'excel', icon: FileXlsIcon, recipe: 'html-to-xlsx', ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  { id: 'csv', labelKey: 'csv', icon: FileTextIcon, recipe: 'text', ext: 'csv', mime: 'text/csv' },
];

// ---------------------------------------------------------------------------
// CSS for the report (embedded in the template)
// ---------------------------------------------------------------------------
const REPORT_CSS = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 10pt; color: hsl(var(--foreground)); line-height: 1.4; }
  .report-container { padding: 20mm 15mm; }
  .report-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 4mm; padding-bottom: 4mm; border-bottom: 2px solid hsl(var(--foreground)); }
  .report-title { font-size: 16pt; font-weight: 700; color: hsl(var(--foreground)); }
  .report-meta { text-align: right; font-size: 8pt; color: hsl(var(--muted-foreground)); }
  .report-filters { margin-bottom: 4mm; padding: 2mm 3mm; background: hsl(var(--muted)); border: 1px solid hsl(var(--border-control)); border-radius: 2mm; font-size: 8pt; color: hsl(var(--muted-foreground)); }
  .report-filters strong { color: hsl(var(--foreground)); }
  .report-table { width: 100%; border-collapse: collapse; font-size: 9pt; }
  .report-table thead th { background: hsl(var(--muted)); border-bottom: 2px solid hsl(var(--border-control)); padding: 2mm 3mm; text-align: left; font-weight: 600; font-size: 8pt; text-transform: uppercase; letter-spacing: 0.5px; color: hsl(var(--muted-foreground)); white-space: nowrap; }
  .report-table tbody td { padding: 1.5mm 3mm; border-bottom: 1px solid hsl(var(--border-control)); vertical-align: top; }
  .report-table tbody tr:nth-child(even) { background: hsl(var(--muted)); }
  .cell-boolean { text-align: center; }
  .cell-boolean .yes { color: var(--status-success-fg); font-weight: 600; }
  .cell-boolean .no { color: hsl(var(--muted-foreground)); }
  .cell-amount { text-align: right; font-family: 'SF Mono', 'Fira Code', monospace; font-size: 8.5pt; }
  .report-footer { margin-top: 6mm; padding-top: 3mm; border-top: 1px solid hsl(var(--border-control)); display: flex; justify-content: space-between; font-size: 8pt; color: hsl(var(--muted-foreground)); }
  .report-summary { font-weight: 600; color: hsl(var(--foreground)); }
  @page { margin: 15mm; size: A4 landscape; }
  @media print { .report-container { padding: 0; } }
`;

// Handlebars helpers (CommonJS for jsreport). formatCurrency/formatBoolean/
// ifCond/eq come from the canonical, centralized set (same source every
// Category D report and document PDF uses — see buildJsreportHelpersString()'s
// doc comment for why jsreport can't just import it directly). formatDate is
// this report's own override: it intentionally keeps its distinct en-US
// (MM/DD/YYYY) format, unrelated to the currency-centralization this ticket
// is about — a later `function formatDate` declaration in the same combined
// string simply wins over the canonical one (plain last-declaration-wins).
// Built at call time (not module load) so it picks up whatever the currency-format
// fetch has resolved to by the time a report is actually rendered (ETP-4314).
// Never add a second currency/number Handlebars helper here — see CLAUDE.md
// § Currency & Amount Formatting.
function buildHelpersCode() {
  return buildJsreportHelpersString(undefined, undefined, getCurrencyFormatConfig()) + `
function formatDate(value) {
  if (value == null || value === '') return '';
  var d = new Date(value);
  if (isNaN(d.getTime())) return String(value);
  return new Intl.DateTimeFormat('en-US', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
`;
}

// Handlebars template for listing reports
//
// ETP-5300 (Lea's QA comment) — every string here used to be a hardcoded
// English literal ("records", "Filters:", "Yes"/"No", "Total: … records",
// "Generated by Etendo Go"), so the preview/PDF/Excel this drawer produces
// never followed the app's locale (CLAUDE.md § Internationalization: a
// hardcoded user-visible string is a bug, not a style nit). They are now
// `meta.*Label` fields the caller fills from `ui()` — see `reportLabels`
// below — because this template also runs server-side inside jsreport,
// which has no access to the React i18n context.
const LISTING_TEMPLATE = `<!DOCTYPE html>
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
    <thead><tr>{{#each columns}}<th style="width: {{this.width}}">{{this.label}}</th>{{/each}}</tr></thead>
    <tbody>
      {{#each rows}}<tr>
        {{#each ../columns}}
          {{#if (lookup ../this.__own this.key)}}{{#if @root.meta.isXlsx}}{{#if (lookup ../this.__num this.key) includeZero=true}}
            <td class="cell-amount" data-cell-type="{{numCellType (lookup ../this.__num this.key)}}" data-cell-format-str="#,##0.00">{{round2 (lookup ../this.__num this.key)}}</td>{{else}}
            <td>{{lookup ../this this.key}}</td>{{/if}}{{else}}
            <td{{#ifCond this.type '===' 'amount'}} class="cell-amount"{{/ifCond}}>{{lookup ../this this.key}}</td>{{/if}}
          {{else}}{{#ifCond this.type '===' 'boolean'}}
            <td class="cell-boolean">{{#ifCond (lookup ../this this.key) '===' @root.meta.yesLabel}}<span class="yes">{{lookup ../this this.key}}</span>{{else}}<span class="no">{{lookup ../this this.key}}</span>{{/ifCond}}</td>
          {{else}}{{#ifCond this.type '===' 'amount'}}{{#if @root.meta.isXlsx}}
            <td class="cell-amount" data-cell-type="{{numCellType (lookup ../this this.key)}}" data-cell-format-str="#,##0.00">{{round2 (lookup ../this this.key)}}</td>{{else}}
            <td class="cell-amount">{{#if (lookup ../this.__text this.key)}}{{lookup ../this.__text this.key}}{{else}}{{formatCurrency (lookup ../this this.key)}}{{/if}}</td>{{/if}}
          {{else}}{{#ifCond this.type '===' 'date'}}
            <td>{{#if (lookup ../this.__text this.key)}}{{lookup ../this.__text this.key}}{{else}}{{formatDate (lookup ../this this.key)}}{{/if}}</td>
          {{else}}
            <td{{#if @root.meta.isXlsx}}{{#if (lookup @root.meta.numericTypes this.type)}} data-cell-type="{{numCellType (lookup ../this this.key)}}"{{/if}}{{/if}}>{{lookup ../this this.key}}</td>
          {{/ifCond}}{{/ifCond}}{{/ifCond}}{{/if}}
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
// ETP-6745: a column with its own words (`exportText`) writes them, or its `exportValue` as an amount.
export const CSV_TEMPLATE = `\uFEFF{{#each columns}}{{{csvField this.label}}}{{#unless @last}}{{csvSep}}{{/unless}}{{/each}}
{{#each rows}}{{#each ../columns}}{{#if (lookup ../this.__own this.key)}}{{#if (lookup ../this.__num this.key) includeZero=true}}{{{csvNum (fixed2 (lookup ../this.__num this.key))}}}{{else}}{{{csvField (lookup ../this this.key)}}}{{/if}}{{else}}{{#ifCond this.type '===' 'amount'}}{{{csvNum (fixed2 (lookup ../this this.key))}}}{{else}}{{#if (lookup @root.meta.numericTypes this.type)}}{{{csvNum (lookup ../this this.key)}}}{{else}}{{{csvField (lookup ../this this.key)}}}{{/if}}{{/ifCond}}{{/if}}{{#unless @last}}{{csvSep}}{{/unless}}{{/each}}
{{/each}}`;

// ---------------------------------------------------------------------------
// Data fetching
// ---------------------------------------------------------------------------
const MAX_REPORT_ROWS = 10000;
// ETP-6719 — non-money numeric column types: written unrounded, a number cell in Excel (money is `amount`).
const NUMERIC_COLUMN_TYPES = { number: true, price: true, quantity: true, decimal: true, integer: true };
const BATCH = 200;

// ETP-6766 — the grid's own sort term (resolveBackendSort): a direction other than asc/desc (missing, 'none') became
// `col none`, which the NEO query parameter guard refuses with 400, and a selector column sorted by its raw UUID.
function printSortBy(sortColumn, sortDirection, columns) {
  if (!sortColumn) return 'creationDate desc';
  return resolveBackendSort(columns?.find(col => col.key === sortColumn) ?? { key: sortColumn }, sortDirection);
}

// ETP-6745: the grid's own query (useEntity `buildListQuery`) minus what only shapes the list page, so the
// print holds the records the list is filtered to. The sort is the print's own `_sortBy`.
function printFilterQuery(buildListQuery) {
  const query = new URLSearchParams(buildListQuery?.());
  for (const key of ['_sortBy', ...ATTR_NON_FILTER_PARAMS]) query.delete(key);
  return query.toString();
}

async function fetchAllRecords(apiFetch, entity, sortBy, filterQuery) {
  let allRows = [];
  let start = 0;
  let hasMore = true;

  while (hasMore) {
    const rowWindow = `_sortBy=${sortBy}&_startRow=${start}&_endRow=${start + BATCH - 1}`;
    const path = `/${entity}?${[rowWindow, filterQuery].filter(Boolean).join('&')}`;
    // ETP-5424 — a report export: opts out of apiFetch's default timeout like every other
    // export, so a slow page on a loaded backend fails the report only on a real error.
    const res = await apiFetch(path, { timeout: 0 });
    if (!res.ok) throw new Error(`API error ${res.status}`);
    const data = await res.json();
    const rows = data?.response?.data ?? (Array.isArray(data) ? data : []);
    allRows = allRows.concat(rows);
    start += rows.length;
    if (rows.length < BATCH || allRows.length >= MAX_REPORT_ROWS) hasMore = false;
  }

  return allRows;
}

// ---------------------------------------------------------------------------
// Resolve raw API data to display values
// ---------------------------------------------------------------------------
// Empties the preview frame. A PDF blob cannot be written over, so that one is navigated away instead.
function blankReportFrame(iframe, showingBlob) {
  if (!iframe) return;
  if (showingBlob) {
    iframe.src = 'about:blank';
    return;
  }
  try {
    iframe.contentDocument.open();
    iframe.contentDocument.close();
  } catch { /* cross-origin safety */ }
}

// Columns whose value stays a number in the row, so Excel and CSV get it typed; `__text` carries what the grid shows.
const KEEPS_VALUE = { amount: true, ...NUMERIC_COLUMN_TYPES };

// ETP-6745: every cell is the text the grid column shows (`gridCellText`). `__text` overrides the template's own
// formatting of amounts and dates, which the `rows` of other callers (the design preview) still go through.
// A column declaring `exportText` is marked in `__own`, and `__num` holds the number its `exportValue` gives for
// data files; where it gives none the cell is words everywhere.
function resolveRows(rawRows, columns, ctx) {
  return rawRows.map(row => {
    const resolved = { __text: {}, __own: {}, __num: {} };
    for (const col of columns) {
      const text = gridCellText(row, col, ctx);
      const value = !col.exportText && KEEPS_VALUE[col.type];
      resolved[col.key] = value ? row[col.key] ?? '' : text;
      if (col.type === 'amount' || col.type === 'date') resolved.__text[col.key] = text;
      if (!col.exportText) continue;
      resolved.__own[col.key] = true;
      const number = col.exportValue?.(row);
      if (Number.isFinite(number)) resolved.__num[col.key] = number;
    }
    return resolved;
  });
}

/** One console line naming the list-print design in use, so "the style is not applied" is diagnosable. */
function describeListingDesign(config) {
  if (!config) return 'no saved design (nothing saved or not readable): the current print';
  const color = config.color ? ` ${config.color}` : '';
  return `saved design: ${config.variant}${color}`;
}

// ---------------------------------------------------------------------------
// jsreport rendering
// ---------------------------------------------------------------------------
export async function renderViaJsreport(recipe, title, columns, rows, filters, labels, design = null) {
  const { config: templateConfig = null, logo = null } = design || {};
  const isCSV = recipe === 'text';
  const payload = {
    template: {
      content: isCSV ? CSV_TEMPLATE : LISTING_TEMPLATE,
      engine: 'handlebars',
      recipe,
      helpers: buildHelpersCode(),
    },
    data: {
      // ETP-5988 — the organization's list-print design; no config (flag off, nothing saved) is REPORT_CSS itself.
      css: resolveListingCss(templateConfig, REPORT_CSS),
      meta: {
        title,
        generatedAt: new Date().toISOString(),
        recordCount: rows.length,
        filters: filters || [],
        // ETP-6719 — the CSV separator/decimal follow the UI locale; Excel amount cells are typed numbers.
        locale: getStoredLocale(),
        isXlsx: recipe === 'html-to-xlsx',
        numericTypes: NUMERIC_COLUMN_TYPES,
        // ETP-5988 — the company logo, only when the list-print design asks for it.
        logo,
        // ETP-5300 — pre-translated (jsreport has no access to useUI()), see
        // `reportLabels` at the call site.
        ...labels,
      },
      columns: columns.map(c => ({ key: c.key, label: c.label || c.key, type: c.type || 'string', width: c.width || 'auto' })),
      rows,
    },
  };

  if (recipe === 'chrome-pdf') {
    payload.template.chrome = { landscape: true, format: 'A4', marginTop: '10mm', marginBottom: '10mm', marginLeft: '10mm', marginRight: '10mm' };
  }
  if (recipe === 'html-to-xlsx') {
    // Uses Chrome by default (same as chrome-pdf) — no htmlEngine override needed
  }

  let res;
  try {
    // raw-fetch-ok: local jsreport container proxy, unauthenticated by design (no Etendo bearer token)
    res = await fetch('/jsreport/api/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    // ETP-5424 — a raw fetch gets none of apiFetch's translation, so a dropped connection
    // would reach the error area as the browser's English 'Failed to fetch'. Same localized
    // NetworkError apiFetch throws, so the drawer's `err.message` needs no special case.
    throw err instanceof TypeError ? new NetworkError({ reason: 'offline', cause: err }) : err;
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`jsreport ${res.status}: ${text.slice(0, 200)}`);
  }

  return res;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
/**
 * `rows` (optional, ETP-6365): the rows to print, already filtered and ordered by the host. When
 * given, the drawer prints them as they are instead of reading every record of `entity` — for a
 * custom page whose list is a filtered, grouped view of the entity (Currency Conversion). Absent,
 * the drawer fetches exactly as before.
 */
export default function ReportDrawer({
  open, onClose, windowName, columns, title,
  apiBaseUrl, entity, token, sortColumn, sortDirection,
  activeFilters, rows: providedRows, buildListQuery,
}) {
  const ui = useUI();
  // ETP-5300 (Lea's QA comment) — every label LISTING_TEMPLATE and the
  // non-jsreport fallback below render was a hardcoded English literal, so
  // this drawer's preview/PDF/Excel never followed the app locale. Threaded
  // into both render paths instead of hardcoding — see the template's own
  // comment. Memoized on `ui` (stable per useUI()'s own contract — see its
  // doc comment) so it doesn't give the render effect below a fresh object
  // identity, and an extra re-render, every time this component re-renders.
  const reportLabels = useMemo(() => ({
    recordsLabel: ui('records'),
    filtersLabel: ui('filters'),
    totalLabel: ui('total'),
    generatedByLabel: ui('reportGeneratedBy'),
    yesLabel: ui('yes'),
    noLabel: ui('no'),
  }), [ui]);
  const { shouldRender, isClosing } = useAnimatedOpen(open, 250);
  const iframeRef = useRef(null);
  const [activeFormat, setActiveFormat] = useState('preview');
  const [loading, setLoading] = useState(false);
  const [fetchingData, setFetchingData] = useState(false);
  const [reportRows, setReportRows] = useState(null);
  const [error, setError] = useState(null);
  const [jsreportAvailable, setJsreportAvailable] = useState(null);
  // Bumped on every "Vista previa" click so the render effect below re-runs even
  // when activeFormat was already 'preview' (clicking preview a 2nd/3rd time is
  // a no-op for React state otherwise, and the panel stays blank — ETP-5300).
  const [previewNonce, setPreviewNonce] = useState(0);
  // ETP-5988 — the organization's saved list-print design: undefined while loading, null for the current one.
  const [listingConfig, setListingConfig] = useState(undefined);
  const [listingLogo, setListingLogo] = useState(null);

  const apiFetch = useApiFetch(apiBaseUrl);
  // A string, so the fetch below re-runs only when the filters change.
  const filterQuery = open ? printFilterQuery(buildListQuery) : '';
  // The rows carry the grid's translated text. Read through a ref: the fetch must not re-run on a new function
  // identity, only on what changes that text (language, tracked by `locale` and `yesLabel`, and currency).
  const { locale } = useLocaleSwitch();
  const sessionCurrency = useCurrency();
  const cellContext = useRef(null);
  cellContext.current = {
    locale, ui, sessionCurrency, tMenu: useMenuLabel(), dictionary: useLocale(),
    dateFormatter: createGridDateFormatter(locale || 'en_US'),
  };
  const yesLabel = ui('yes');

  // ETP-5988 — the organization's saved list design. Not behind the settings flag (it only hides the
  // page); nothing saved, or a failure, is null: printing a list never depends on this.
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    // `apiBaseUrl` is the WINDOW's url (`.../sws/neo/sales-order`); the configuration lives on the NEO
    // base, one segment up — the same strip `usePdfGenerator` does before it calls a data builder.
    const neoBase = (apiBaseUrl || '').replace(/\/[^/]+$/, '');
    loadDocTemplateConfig('listing', neoBase, token).then(async (config) => {
      // The logo is read with the config, so the preview waits for both and renders once.
      // A logo that cannot be read prints without one; it never keeps the design (and so the exports) loading.
      const logo = config?.showLogo === 'on'
        ? await loadCompanyLogo(neoBase, token).catch(() => null)
        : null;
      if (cancelled) return;
      // Names what the list print will use, so "the style is not applied" is diagnosable from the console.
      console.info(`[list-print] ${describeListingDesign(config)}`);
      setListingLogo(logo);
      setListingConfig(config);
    });
    return () => { cancelled = true; };
  }, [open, apiBaseUrl, token]);

  // Check jsreport availability on mount
  useEffect(() => {
    // raw-fetch-ok: local jsreport container proxy, unauthenticated by design (no Etendo bearer token)
    fetch('/jsreport/api/ping').then(r => setJsreportAvailable(r.ok)).catch(() => setJsreportAvailable(false));
  }, []);

  // Fetch all records when drawer opens
  useEffect(() => {
    if (open && Array.isArray(providedRows)) {
      setReportRows(resolveRows(providedRows, columns || [], cellContext.current));
      setFetchingData(false);
      setError(null);
      return;
    }
    if (!open || !apiBaseUrl || !entity) {
      setReportRows(null);
      setError(null);
      return;
    }

    let cancelled = false;
    setFetchingData(true);
    // Rows of a previous query must never be shown or exported as the current one's, nor its rendering.
    setReportRows(null);
    blankReportFrame(iframeRef.current, iframeShowingBlobRef.current);
    previewHtmlRef.current = '';
    iframeShowingBlobRef.current = false;
    setActiveFormat('preview');
    setError(null);

    fetchAllRecords(apiFetch, entity, printSortBy(sortColumn, sortDirection, columns), filterQuery)
      .then(rows => {
        if (cancelled) return;
        const resolved = resolveRows(rows, columns || [], cellContext.current);
        setReportRows(resolved);
        setFetchingData(false);
      })
      .catch(err => {
        if (cancelled) return;
        setError(err.message);
        setFetchingData(false);
      });

    return () => { cancelled = true; };
  }, [open, apiBaseUrl, apiFetch, entity, token, sortColumn, sortDirection, columns, providedRows, filterQuery, yesLabel, locale, sessionCurrency]);

  // ETP-5300 (Lea's QA comment) — the drawer is never unmounted between opens
  // (ListView always renders it; only `shouldRender` toggles), so `activeFormat`
  // survived across closes. Reopening after switching to PDF/Excel/CSV kept that
  // format active instead of defaulting back to "Vista previa".
  useEffect(() => { if (open) setActiveFormat('preview'); }, [open]);

  // Store preview HTML so we can re-render and print reliably
  const previewHtmlRef = useRef('');
  // Tracks whether the iframe currently shows a blob: URL (PDF view). Only in
  // that case would we need to navigate the iframe away (via about:blank)
  // before writing HTML again — doc.write() cannot replace a native PDF
  // viewer. Reassigning `iframe.src = 'about:blank'` when it is ALREADY
  // 'about:blank' (e.g. the 2nd/3rd consecutive preview click) is a
  // same-value navigation: some browsers do not fire a fresh `load` event for
  // it, which would leave writeToIframe waiting on an onload that never comes
  // and the panel blank forever. Using this ref instead of inspecting
  // iframe.src/getAttribute sidesteps that entirely — we simply know, from
  // our own state transitions, whether a real navigation is required.
  //
  // Invariant (ETP-5300 review follow-up): `handleFormatClick`'s 'preview'
  // branch resets this to `false` synchronously, right after the
  // `removeAttribute('src')` call that already escapes the blob. Since
  // `activeFormat` only ever becomes 'preview' through that handler, the
  // render effect below is guaranteed to see `false` by the time it runs, so
  // it always takes the direct-write branch — the about:blank+onload branch
  // is unreachable through the current call graph and kept only as a
  // defensive fallback (see the effect below).
  const iframeShowingBlobRef = useRef(false);

  // Render preview into iframe when data is ready
  useEffect(() => {
    if (!open || fetchingData || !reportRows || listingConfig === undefined || !iframeRef.current || activeFormat !== 'preview') return;

    // A render still in flight when its rows are replaced must not reach the frame.
    let stale = false;
    const writeToIframe = (html) => {
      if (stale) return;
      previewHtmlRef.current = html;
      const iframe = iframeRef.current;

      const writeDoc = () => {
        try {
          const doc = iframe.contentDocument;
          doc.open();
          doc.write(html);
          doc.close();
        } catch { /* cross-origin safety */ }
      };

      if (iframeShowingBlobRef.current) {
        // Defensive fallback only — per the invariant documented at the ref's
        // declaration, `handleFormatClick` always resets the ref to `false`
        // before `activeFormat` can become 'preview', so this branch should
        // not be reachable through the current call graph. Kept in case a
        // future code path sets `activeFormat` to 'preview' without going
        // through that handler (e.g. a new entry point), in which case the
        // iframe really could still be on a blob: URL and doc.write() would
        // silently no-op against the native PDF viewer without this.
        // This IS a genuine src change (blob: -> about:blank) when it does
        // apply, so `load` reliably fires.
        iframe.src = 'about:blank';
        iframe.onload = () => {
          iframeShowingBlobRef.current = false;
          writeDoc();
          iframe.onload = null;
        };
      } else {
        // Already showing about:blank or HTML we wrote ourselves (same
        // origin) — no navigation needed, write directly. This is what makes
        // repeated "Vista previa" clicks redisplay the report instead of
        // depending on a `load` event that a same-value src reassignment
        // might not fire.
        writeDoc();
      }
    };

    const renderPreview = async () => {
      setLoading(true);
      try {
        if (jsreportAvailable) {
          const res = await renderViaJsreport('html', title || ui('report'), columns || [], reportRows, activeFilters, reportLabels, { config: listingConfig, logo: listingLogo });
          writeToIframe(await res.text());
        } else {
          const now = new Date().toLocaleDateString('en-US', { year: 'numeric', month: '2-digit', day: '2-digit' });
          const cols = columns || [];
          // Sonar S4624 — built as a separate string first (not inlined into
          // the `filtersHtml` template below) so it isn't a template literal
          // nested inside another template literal.
          // ETP-4561 — every record/filter/label value is untrusted text written into a
          // same-origin document (and the print window): encode it for the HTML text context.
          const filtersText = activeFilters?.length
            ? activeFilters.map(f => `${escapeHtml(f.label)}: ${escapeHtml(f.value)}`).join(' | ')
            : '';
          const filtersHtml = activeFilters?.length
            ? `<div class="report-filters"><strong>${escapeHtml(reportLabels.filtersLabel)}:</strong> ${filtersText}</div>`
            : '';
          const headerCells = cols.map(c => `<th>${escapeHtml(c.label || c.key)}</th>`).join('');
          // Sonar S4624 — row cells built apart so no template literal is nested in another.
          const rowCells = r => cols.map(c => `<td>${escapeHtml(r.__text?.[c.key] ?? r[c.key])}</td>`).join('');
          const bodyRows = reportRows.map(r => `<tr>${rowCells(r)}</tr>`).join('');
          const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>${resolveListingCss(listingConfig, REPORT_CSS)}</style></head><body><div class="report-container"><div class="report-header"><div><div class="report-title">${escapeHtml(title || ui('report'))}</div></div><div class="report-meta"><div>${now}</div><div>${reportRows.length} ${escapeHtml(reportLabels.recordsLabel)}</div></div></div>${filtersHtml}<table class="report-table"><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table><div class="report-footer"><div class="report-summary">${escapeHtml(reportLabels.totalLabel)}: ${reportRows.length} ${escapeHtml(reportLabels.recordsLabel)}</div><div>${escapeHtml(reportLabels.generatedByLabel)}</div></div></div></body></html>`;
          writeToIframe(html);
        }
      } catch (err) {
        setError(err.message);
      }
      setLoading(false);
    };

    renderPreview();
    return () => { stale = true; };
  }, [open, fetchingData, reportRows, activeFormat, jsreportAvailable, columns, title, activeFilters, previewNonce, ui, reportLabels, listingConfig, listingLogo]);

  const handlePrint = useCallback(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;

    // If we're in preview mode and iframe has content, print directly
    if (activeFormat === 'preview' && iframe.contentDocument?.body?.innerHTML) {
      iframe.contentWindow.print();
      return;
    }

    // Otherwise open a new window with the preview HTML for printing
    if (previewHtmlRef.current) {
      const printWin = window.open('', '_blank', 'width=1200,height=800');
      printWin.document.open();
      printWin.document.write(previewHtmlRef.current);
      printWin.document.close();
      printWin.onload = () => { printWin.print(); printWin.close(); };
    }
  }, [activeFormat]);

  const handleExport = useCallback(async (format) => {
    if (!reportRows || loading) return;
    const fmt = FORMATS.find(f => f.id === format);
    if (!fmt || !fmt.recipe || format === 'preview') return;

    setLoading(true);
    setError(null);
    try {
      const res = await renderViaJsreport(fmt.recipe, title || ui('report'), columns || [], reportRows, activeFilters, reportLabels, { config: listingConfig, logo: listingLogo });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);

      if (format === 'pdf') {
        // Show PDF in iframe
        iframeShowingBlobRef.current = true;
        iframeRef.current.src = url;
        setActiveFormat('pdf');
      } else {
        // Download file
        const a = document.createElement('a');
        a.href = url;
        a.download = `${windowName || 'report'}.${fmt.ext}`;
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      setError(err.message);
    }
    setLoading(false);
  }, [reportRows, loading, columns, title, windowName, activeFilters, ui, reportLabels, listingConfig, listingLogo]);

  const handleFormatClick = useCallback((formatId) => {
    if (formatId === 'preview') {
      // Clear iframe src if it was showing a PDF blob. removeAttribute already
      // performs the "escape the blob" navigation, so reset the ref here too —
      // this guarantees the render effect below always finds it `false` and
      // takes the direct-write branch, eliminating the double-navigation/
      // onload-wait race by construction (ETP-5300 review follow-up).
      if (iframeRef.current) iframeRef.current.removeAttribute('src');
      iframeShowingBlobRef.current = false;
      setActiveFormat('preview');
      // Force the render effect to re-run even when activeFormat was already
      // 'preview' (e.g. clicking "Vista previa" a 2nd/3rd time) — otherwise
      // none of the effect's other dependencies change and it never re-fires,
      // leaving the panel blank until the drawer is reopened or the format is
      // switched away and back (ETP-5300).
      setPreviewNonce(n => n + 1);
    } else {
      handleExport(formatId);
    }
  }, [handleExport]);

  if (!shouldRender) return null;

  // The saved design (undefined while it loads) gates the exports as it gates the preview: a file
  // produced before it arrives would carry neither the style nor the logo.
  const dataReady = !fetchingData && reportRows && reportRows.length > 0 && listingConfig !== undefined;

  return (
    <>
      {/* Backdrop */}
      <div className={`fixed inset-0 bg-foreground/30 z-50 ${isClosing ? 'scrim-fade-out' : 'scrim-fade-in'}`} onClick={onClose} />
      {/* Drawer */}
      <div className={`fixed right-0 top-0 bottom-0 w-[70%] max-w-5xl bg-card shadow-2xl z-50 flex flex-col ${isClosing ? 'sidebar-slide-out' : 'sidebar-slide-in'}`}>
        {/* Toolbar */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border/30 bg-muted shrink-0">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold text-foreground">{title || windowName || ui('report')}</h2>
            {fetchingData ? (
              <span className="text-xs text-muted-foreground flex items-center gap-1">
                <CircleNotchIcon className="h-3 w-3 animate-spin" data-testid="Loader2__3ba698" /> {ui('loadingAllRecords')}
              </span>
            ) : reportRows ? (
              <span className="text-xs text-muted-foreground">{reportRows.length} {ui('records')}</span>
            ) : null}
          </div>

          <div className="flex items-center gap-1">
            {/* Format buttons */}
            {FORMATS.map(fmt => {
              const Icon = fmt.icon;
              const isActive = activeFormat === fmt.id;
              const disabled = !dataReady || loading || (fmt.id !== 'preview' && !jsreportAvailable);
              const label = ui(fmt.labelKey);
              return (
                <button
                  key={fmt.id}
                  onClick={() => handleFormatClick(fmt.id)}
                  disabled={disabled}
                  title={!jsreportAvailable && fmt.id !== 'preview' ? ui('jsreportNotAvailable') : label}
                  className={[
                    'inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium transition-colors',
                    isActive
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-card border border-border text-foreground hover:bg-muted/50',
                    disabled ? 'opacity-40 cursor-not-allowed' : '',
                  ].join(' ')}
                >
                  <Icon className="h-3.5 w-3.5" data-testid="Icon__3ba698" />
                  {label}
                </button>
              );
            })}

            <div className="w-px h-6 bg-border/50 mx-1" />

            {/* Print button */}
            <button
              onClick={handlePrint}
              disabled={!dataReady || loading}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
            >
              <PrinterIcon className="h-3.5 w-3.5" data-testid="Printer__3ba698" />
              {ui('print')}
            </button>

            <button
              onClick={onClose}
              className="h-8 w-8 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors ml-1"
            >
              <XIcon className="h-4 w-4" data-testid="X__3ba698" />
            </button>
          </div>
        </div>

        {/* jsreport status bar */}
        {jsreportAvailable === false && (
          <div className="px-4 py-1.5 bg-status-warning border-b border-status-warning-border text-xs text-status-warning-foreground">
            {ui('jsreportNotAvailableBanner')} <code className="bg-status-warning px-1 rounded">docker compose -f docker/jsreport/docker-compose.yml up -d</code>
          </div>
        )}

        {/* Preview area */}
        <div className="flex-1 overflow-hidden bg-muted p-4">
          <div className="bg-card rounded-lg shadow-lg h-full overflow-hidden relative">
            {(fetchingData || loading) && (
              <div className="absolute inset-0 flex items-center justify-center bg-card/80 z-10 gap-2 text-muted-foreground">
                <CircleNotchIcon className="h-5 w-5 animate-spin" data-testid="Loader2__3ba698" />
                <span>{fetchingData ? ui('fetchingAllRecords') : ui('renderingReport')}</span>
              </div>
            )}
            {error && (
              <div className="absolute inset-0 flex items-center justify-center bg-card/90 z-10 text-destructive text-sm px-8 text-center">
                {error}
              </div>
            )}
            <iframe
              ref={iframeRef}
              title="Report Preview"
              className="w-full h-full border-0"
            />
          </div>
        </div>
      </div>
    </>
  );
}
