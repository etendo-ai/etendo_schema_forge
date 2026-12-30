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
import { useAnimatedOpen } from '@/lib/useAnimatedOpen.js';
import { useUI } from '@/i18n';
import { REPORT_CSS } from '../../../../../templates/reports/listingCss.js';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { resolveListingCss } from '@/windows/custom/shared/printableStyle.js';
import {
  fetchAllRecords, loadListingConfig, logListingDesign, printListQuery,
  requestListing, resolveRows, saveListingFile, useListingCellContext,
} from './listingExport.js';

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

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
/**
 * `rows` (optional, ETP-6365): the rows to print, already filtered and ordered by the host. When
 * given, the drawer prints them as they are instead of reading every record of `entity` — for a
 * custom page whose list is a filtered, grouped view of the entity (Currency Conversion). Absent,
 * the drawer fetches exactly as before.
 * `filterRows` (optional, ETP-6745): narrows the fetched records, for a list that also filters in the browser.
 * Memoized by the host: a new one reads the records again.
 */
export default function ReportDrawer({
  open, onClose, windowName, columns, title,
  apiBaseUrl, entity, token,
  activeFilters, rows: providedRows, buildListQuery, filterRows,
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
  // A string, so the fetch below re-runs only when the filters or the sort change.
  const listQuery = open ? printListQuery(buildListQuery) : '';
  // The rows carry the grid's translated text. Read through a ref: the fetch must not re-run on a new function
  // identity, only on what changes that text (language, tracked by `locale` and `yesLabel`, and currency).
  const cellContext = useListingCellContext();
  const { locale, sessionCurrency } = cellContext.current;
  const yesLabel = ui('yes');

  // ETP-5988 — the organization's saved list design. Not behind the settings flag (it only hides the
  // page); nothing saved, or a failure, is null: printing a list never depends on this.
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    // `apiBaseUrl` is the WINDOW's url (`.../sws/neo/sales-order`); the configuration lives on the NEO
    // base, one segment up — the same strip `usePdfGenerator` does before it calls a data builder.
    loadListingConfig(apiBaseUrl, token).then((config) => {
      if (cancelled) return;
      logListingDesign(config);
      setListingConfig(config);
    });
    return () => { cancelled = true; };
  }, [open, apiBaseUrl, token]);

  const renderListing = useCallback((format) => requestListing({
    format, spec: windowName, title, filters: activeFilters, columns, rows: reportRows,
    settings: listingConfig,
  }, { apiFetch, ui }), [windowName, listingConfig, title, ui, activeFilters, columns, reportRows, apiFetch]);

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

    fetchAllRecords(apiFetch, entity, listQuery, { shouldContinue: () => !cancelled, filterRows })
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
  }, [open, apiBaseUrl, apiFetch, entity, token, columns, providedRows, listQuery, filterRows, yesLabel, locale, sessionCurrency]);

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
      if (format === 'pdf') {
        releasePdf();
        const url = URL.createObjectURL(blob);
        pdfUrl.current = url;
        iframeRef.current.src = url;
        setActiveFormat('pdf');
      } else {
        saveListingFile(blob, windowName, fmt.ext);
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
              // Preview and PDF stay shown in the frame; Excel and CSV only download. The shown one is told
              // by `aria-pressed` alone: Print is the panel's only primary button (ETP-6745).
              const isView = fmt.id === 'preview' || fmt.id === 'pdf';
              return (
                <button
                  key={fmt.id}
                  onClick={() => handleFormatClick(fmt.id)}
                  disabled={disabled}
                  title={!exportAvailable && fmt.id !== 'preview' ? ui('reportServiceUnavailable') : label}
                  aria-pressed={isView ? isActive : undefined}
                  className={[
                    'inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium transition-colors',
                    'bg-card border border-border text-foreground hover:bg-muted/50',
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
