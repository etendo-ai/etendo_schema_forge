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
import { useUI, useLocale, useLocaleSwitch, useMenuLabel } from '@/i18n';
import { requestPrintable } from '@/lib/printables.js';
import { REPORT_CSS } from '../../../../../templates/reports/listingCss.js';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { loadDocTemplateConfig } from '@/windows/custom/shared/docTemplateConfig.js';
import { resolveListingCss } from '@/windows/custom/shared/printableStyle.js';
import { resolveBackendSort } from '@etendo-ai/app-shell-core/lib/gridQuery.js';
import { ATTR_NON_FILTER_PARAMS } from '@/components/custom-fields/customFieldColumns.js';

// ---------------------------------------------------------------------------
// Labels are resolved at render time via useUI() (see FORMATS usage below).
// ---------------------------------------------------------------------------
const FORMATS = [
  { id: 'preview', labelKey: 'preview', icon: EyeIcon },
  { id: 'pdf', labelKey: 'pdf', icon: DownloadSimpleIcon, ext: 'pdf' },
  { id: 'xlsx', labelKey: 'excel', icon: FileXlsIcon, ext: 'xlsx' },
  { id: 'csv', labelKey: 'csv', icon: FileTextIcon, ext: 'csv' },
];

// ---------------------------------------------------------------------------
// Data fetching
// ---------------------------------------------------------------------------
const MAX_REPORT_ROWS = 10000;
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

// Column types Excel and CSV take as numbers; any other cell travels as the text the grid shows.
const NUMERIC_TYPES = new Set(['amount', 'number', 'price', 'quantity', 'decimal', 'integer']);

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// ETP-6745: the value a data file (Excel, CSV) gets for a cell. A number where there is one to write: a numeric
// column's value, or what `exportValue` gives for a column drawing its own words. Otherwise the words on screen.
function dataValue(row, col, shown) {
  if (col.exportText) return toFiniteNumber(col.exportValue?.(row)) ?? shown;
  if (!NUMERIC_TYPES.has(col.type)) return shown;
  const raw = row[col.key];
  return toFiniteNumber(raw) ?? (typeof raw === 'string' ? raw : '');
}

// The report service accepts one entry per key.
function uniqueColumns(columns) {
  const unique = new Map();
  for (const col of columns) if (!unique.has(col.key)) unique.set(col.key, col);
  return [...unique.values()];
}

// ETP-6745: each row twice, `shown` (the grid's text, `gridCellText`) for preview, PDF and the offline preview,
// and `data` for Excel and CSV. Only scalars keyed by column: the report service rejects anything else.
function resolveRows(rawRows, columns, ctx) {
  const listed = uniqueColumns(columns);
  return rawRows.map(row => {
    const shown = {};
    const data = {};
    for (const col of listed) {
      shown[col.key] = String(gridCellText(row, col, ctx));
      data[col.key] = dataValue(row, col, shown[col.key]);
    }
    return { shown, data };
  });
}

/** One console line naming the list-print design in use, so "the style is not applied" is diagnosable. */
function describeListingDesign(config) {
  if (!config) return 'no saved design (nothing saved or not readable): the current print';
  const color = config.color ? ` ${config.color}` : '';
  return `saved design: ${config.variant}${color}`;
}

// ---------------------------------------------------------------------------
// The report service validates the same scalar column types. Hidden fields,
// lookup objects and custom CSS are never sent to the renderer.
// A date travels as the text already formatted, so it is a `string` column for the service.
const LIST_TYPES = new Set([...NUMERIC_TYPES, 'boolean']);
const DATA_FORMATS = new Set(['xlsx', 'csv']);

function listingColumns(columns, isDataFile) {
  return uniqueColumns(columns).map(({ key, label, type, exportValue }) => {
    // Money a column draws by hand is an amount in data files, typed and at two decimals.
    if (isDataFile && exportValue) return { key, label: label || key, type: 'amount' };
    return { key, label: label || key, type: LIST_TYPES.has(type) ? type : 'string' };
  });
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
  // The server localizes all exports. Keep the same labels for the offline preview.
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
  const [exportAvailable, setExportAvailable] = useState(null);
  // Bumped on every "Vista previa" click so the render effect below re-runs even
  // when activeFormat was already 'preview' (clicking preview a 2nd/3rd time is
  // a no-op for React state otherwise, and the panel stays blank — ETP-5300).
  const [previewNonce, setPreviewNonce] = useState(0);
  // ETP-5988 — the organization's saved list-print design: undefined while loading, null for the current one.
  const [listingConfig, setListingConfig] = useState(undefined);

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
    loadDocTemplateConfig('listing', neoBase, token).then((config) => {
      if (cancelled) return;
      // Names what the list print will use, so "the style is not applied" is diagnosable from the console.
      console.info(`[list-print] ${describeListingDesign(config)}`);
      setListingConfig(config);
    });
    return () => { cancelled = true; };
  }, [open, apiBaseUrl, token]);

  const renderListing = useCallback((format) => requestPrintable({
    kind: 'listing', spec: windowName, format, settings: listingConfig,
    meta: {
      title: title || ui('report'),
      filters: (activeFilters || []).map(({ label, value }) => ({ label, value: String(value ?? '') })),
    },
    columns: listingColumns(columns || [], DATA_FORMATS.has(format)),
    rows: reportRows.map(row => (DATA_FORMATS.has(format) ? row.data : row.shown)),
  }, { fetchReport: apiFetch, translate: ui }), [windowName, listingConfig, title, ui, activeFilters, columns, reportRows, apiFetch]);

  const previewHtmlRef = useRef('');
  const pdfUrl = useRef(null);
  const activeExport = useRef(null);
  const releasePdf = useCallback(() => {
    if (pdfUrl.current) URL.revokeObjectURL(pdfUrl.current);
    pdfUrl.current = null;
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
    // A PDF or a late export of the previous query must not outlive it either.
    blankReportFrame(iframeRef.current, Boolean(pdfUrl.current));
    releasePdf();
    previewHtmlRef.current = '';
    activeExport.current = null;
    setLoading(false);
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

  useEffect(() => {
    if (!open) setLoading(false);
    return () => {
      activeExport.current = null;
      previewHtmlRef.current = '';
      releasePdf();
    };
  }, [open, windowName, releasePdf]);

  // Render preview into iframe when data is ready
  useEffect(() => {
    if (!open || fetchingData || !reportRows || listingConfig === undefined || !iframeRef.current || activeFormat !== 'preview') return;

    // A render still in flight when its rows are replaced must not reach the frame.
    const writeToIframe = (html) => {
      if (cancelled) return;
      previewHtmlRef.current = html;
      const iframe = iframeRef.current;

      // Clicking Preview already navigated away from any native PDF viewer.
      // Write directly, since another about:blank navigation might not fire load.
      try {
        const doc = iframe.contentDocument;
        doc.open();
        doc.write(html);
        doc.close();
      } catch { /* cross-origin safety */ }
    };

    let cancelled = false;
    const renderPreview = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await renderListing('html');
        const html = await res.text();
        if (cancelled) return;
        setExportAvailable(true);
        writeToIframe(html);
      } catch (err) {
        if (cancelled) return;
        setExportAvailable(false);
        if (err.status && err.status < 500) {
          // A session or permission failure must never be masked by a local preview.
          setError(err.message);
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
          const rowCells = r => cols.map(c => `<td>${escapeHtml(r.shown[c.key] ?? '')}</td>`).join('');
          const bodyRows = reportRows.map(r => `<tr>${rowCells(r)}</tr>`).join('');
          const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>${resolveListingCss(listingConfig, REPORT_CSS)}</style></head><body><div class="report-container"><div class="report-header"><div><div class="report-title">${escapeHtml(title || ui('report'))}</div></div><div class="report-meta"><div>${now}</div><div>${reportRows.length} ${escapeHtml(reportLabels.recordsLabel)}</div></div></div>${filtersHtml}<table class="report-table"><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table><div class="report-footer"><div class="report-summary">${escapeHtml(reportLabels.totalLabel)}: ${reportRows.length} ${escapeHtml(reportLabels.recordsLabel)}</div><div>${escapeHtml(reportLabels.generatedByLabel)}</div></div></div></body></html>`;
          writeToIframe(html);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    renderPreview();
    return () => { cancelled = true; };
  }, [open, fetchingData, reportRows, activeFormat, renderListing, columns, title, activeFilters, previewNonce, ui, reportLabels, listingConfig]);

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
      if (!printWin) return;
      printWin.document.open();
      printWin.document.write(previewHtmlRef.current);
      printWin.document.close();
      printWin.onload = () => { printWin.print(); printWin.close(); };
    }
  }, [activeFormat]);

  const handleExport = useCallback(async (format) => {
    if (!reportRows || loading) return;
    const fmt = FORMATS.find(f => f.id === format);
    if (!fmt || format === 'preview') return;

    const request = {};
    activeExport.current = request;
    setLoading(true);
    setError(null);
    try {
      const res = await renderListing(format);
      const blob = await res.blob();
      if (activeExport.current !== request || !iframeRef.current) return;
      const url = URL.createObjectURL(blob);
      if (format === 'pdf') {
        releasePdf();
        pdfUrl.current = url;
        iframeRef.current.src = url;
        setActiveFormat('pdf');
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = `${windowName || 'report'}.${fmt.ext}`;
        try { a.click(); } finally { URL.revokeObjectURL(url); }
      }
    } catch (err) {
      if (activeExport.current === request) setError(err.message);
    } finally {
      if (activeExport.current === request) {
        activeExport.current = null;
        setLoading(false);
      }
    }
  }, [reportRows, loading, windowName, renderListing, releasePdf]);

  const handleFormatClick = useCallback((formatId) => {
    if (formatId === 'preview') {
      // Escape the native PDF viewer once, before writing HTML (ETP-5300).
      if (iframeRef.current) iframeRef.current.removeAttribute('src');
      releasePdf();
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
  }, [handleExport, releasePdf]);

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
              const disabled = !dataReady || loading || (fmt.id !== 'preview' && !exportAvailable);
              const label = ui(fmt.labelKey);
              return (
                <button
                  key={fmt.id}
                  onClick={() => handleFormatClick(fmt.id)}
                  disabled={disabled}
                  title={!exportAvailable && fmt.id !== 'preview' ? ui('reportServiceUnavailable') : label}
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

        {/* Service status */}
        {exportAvailable === false && !error && (
          <div className="px-4 py-1.5 bg-status-warning border-b border-status-warning-border text-xs text-status-warning-foreground">
            {ui('reportServiceUnavailable')}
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
