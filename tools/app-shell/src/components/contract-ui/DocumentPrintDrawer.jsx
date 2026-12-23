import { useRef, useEffect, useState, useMemo } from 'react';
import {
  XIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CircleNotchIcon,
  DownloadSimpleIcon,
  PrinterIcon,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { useUI } from '@/i18n';
import { useAnimatedOpen } from '@/lib/useAnimatedOpen.js';
import { hasClientPdf, buildClientPdfBlob } from '@/windows/custom/shared/documentPdfRegistry.js';

import { useApiFetch } from '@/auth/useApiFetch.js';
import { requestReportPdf } from '@/lib/printables.js';
import { isDraftStatus } from '../../lib/docStatus.js';

// A standalone print owns its temporary URL. A PDF already displayed in
// the drawer stays owned by its preview effect until navigation or close.
function printPdf(url, temporary = false) {
  let timer;
  let released = false;
  const release = () => {
    if (!temporary || released) return;
    released = true;
    window.clearTimeout(timer);
    URL.revokeObjectURL(url);
  };
  try {
    const popup = window.open(url, '_blank');
    if (!popup) return release();
    popup.onload = () => {
      try { popup.print(); } finally { release(); }
    };
    if (temporary) {
      popup.onerror = release;
      // Native PDF viewers do not always send a load or failure event.
      timer = window.setTimeout(release, 60_000);
    }
  } catch (error) {
    release();
    throw error;
  }
}

/**
 * Preview drawer: shows document preview one at a time with < > navigation.
 * Report ID convention: print-{windowName} (e.g., print-purchase-order)
 */
/*
 * ETP-4912 — which template this drawer shows.
 *
 * For a window listed in `documentPdfRegistry.js` the drawer builds the SAME
 * document PDF the preview panel and the email modal show, so all three are one
 * document. For every other window it renders that window's `print-*` artifact, exactly
 * as before.
 *
 * This changes only WHICH template a print produces — never whether the Print button is
 * offered. Visibility still comes from `hidePrint` / `hidePrintWhen` in the window's
 * decisions.json, evaluated by DetailView/ListView as it always was.
 */
export default function DocumentPrintDrawer({ open, onClose, windowName, documentIds = [], token, apiBaseUrl }) {
  const ui = useUI();
  const apiFetch = useApiFetch(apiBaseUrl);
  const { shouldRender, isClosing } = useAnimatedOpen(open, 200);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [preview, setPreview] = useState(null);
  const [pending, setPending] = useState(null);
  const activeRequest = useRef(null);
  const reportId = `print-${windowName}`;
  const total = documentIds.length;
  const currentDocId = documentIds[currentIndex];
  const registered = hasClientPdf(windowName);
  // A new request owns the preview even on a close/reopen of the same ID.
  const request = useMemo(() => open && currentDocId
    ? { windowName, documentId: currentDocId, apiBaseUrl, token, ui, apiFetch }
    : null, [open, currentDocId, windowName, apiBaseUrl, token, ui, apiFetch]);
  const current = preview?.request === request ? preview : null;
  const loading = request && !current;
  const error = current?.error;
  const canAct = Boolean(request && (!registered || current?.url));
  const downloading = pending?.request === request && pending.action === 'download';
  const printing = pending?.request === request && pending.action === 'print';

  useEffect(() => { if (!open || currentIndex >= total) setCurrentIndex(0); }, [open, currentIndex, total]);

  useEffect(() => {
    if (!request) {
      setPending(null);
      setPreview(null);
      return undefined;
    }
    activeRequest.current = request;
    let cancelled = false;
    let url;
    async function load() {
      try {
        if (registered) {
          const blob = await buildClientPdfBlob(request);
          if (cancelled) return;
          url = URL.createObjectURL(blob);
          setPreview({ request, url });
          return;
        }
        const res = await request.apiFetch(`/api/reports/${reportId}/render`, {
          method: 'POST', timeout: 0, baseUrl: '',
          body: JSON.stringify({ format: 'html', params: { documentId: request.documentId } }),
        });
        if (!res.ok) throw new Error(request.ui('actionFailed'));
        const html = await res.text();
        if (!cancelled) setPreview({ request, html });
      } catch (err) {
        if (!cancelled) setPreview({ request, error: err.message });
      }
    }
    load();
    return () => {
      cancelled = true;
      activeRequest.current = null;
      if (url) URL.revokeObjectURL(url);
    };
  }, [request, registered, reportId]);

  async function handleAction(action) {
    if (!canAct || downloading || printing) return;
    setPending({ request, action });
    try {
      let url = current?.url;
      if (!registered) {
        const blob = await requestReportPdf(reportId, [currentDocId], { fetchReport: apiFetch, translate: ui });
        if (activeRequest.current !== request) return;
        url = URL.createObjectURL(blob);
      }
      if (action === 'print') {
        printPdf(url, !registered);
        return;
      }
      const link = document.createElement('a');
      link.href = url;
      link.download = `${windowName}-${currentDocId.slice(0, 8)}.pdf`;
      document.body.appendChild(link);
      try { link.click(); } finally {
        link.remove();
        if (!registered) URL.revokeObjectURL(url);
      }
    } catch (err) {
      if (activeRequest.current === request) toast.error(err.message);
    } finally {
      if (activeRequest.current === request) setPending(null);
    }
  }

  if (!shouldRender || !reportId) return null;

  return (
    <>
      <div className={`fixed inset-0 bg-foreground/30 z-50 ${isClosing ? 'scrim-fade-out' : 'scrim-fade-in'}`} onClick={onClose} />
      <div className={`fixed top-[10%] left-[20%] right-[20%] bottom-[10%] z-50 flex flex-col bg-card rounded-xl shadow-2xl overflow-hidden ${isClosing ? 'inset-panel-exit' : 'inset-panel-enter'}`}>
        {/* Header bar */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-border/30 bg-muted shrink-0">
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold text-foreground">{ui('documentPreview')}</span>
            {total > 1 && (
              <div className="flex items-center gap-1 ml-2">
                <button onClick={() => setCurrentIndex(i => Math.max(0, i - 1))} disabled={currentIndex === 0} className="h-7 w-7 flex items-center justify-center rounded text-muted-foreground hover:text-foreground disabled:opacity-30">
                  <CaretLeftIcon className="h-4 w-4" data-testid="ChevronLeft__8d2ae7" />
                </button>
                <span className="text-xs font-medium text-muted-foreground tabular-nums">{currentIndex + 1} / {total}</span>
                <button onClick={() => setCurrentIndex(i => Math.min(total - 1, i + 1))} disabled={currentIndex === total - 1} className="h-7 w-7 flex items-center justify-center rounded text-muted-foreground hover:text-foreground disabled:opacity-30">
                  <CaretRightIcon className="h-4 w-4" data-testid="ChevronRight__8d2ae7" />
                </button>
              </div>
            )}
            {loading && <CircleNotchIcon
              className="h-4 w-4 animate-spin text-muted-foreground"
              data-testid="Loader2__8d2ae7" />}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => handleAction('print')}
              disabled={!canAct || printing || downloading}
              className="h-8 px-3 flex items-center gap-1.5 rounded-md border border-border/50 text-muted-foreground hover:text-foreground hover:bg-muted/50 bg-card text-xs font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {printing ? <CircleNotchIcon className="h-3.5 w-3.5 animate-spin" data-testid="Loader2__8d2ae7" /> : <PrinterIcon className="h-3.5 w-3.5" data-testid="Printer__8d2ae7" />}
              {printing ? ui('generating') : ui('print')}
            </button>
            <button
              onClick={() => handleAction('download')}
              disabled={!canAct || printing || downloading}
              className="h-8 px-3 flex items-center gap-1.5 rounded-md border border-border/50 text-muted-foreground hover:text-foreground hover:bg-muted/50 bg-card text-xs font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {downloading ? <CircleNotchIcon className="h-3.5 w-3.5 animate-spin" data-testid="Loader2__8d2ae7" /> : <DownloadSimpleIcon className="h-3.5 w-3.5" data-testid="Download__8d2ae7" />}
              {downloading ? ui('generating') : ui('download')}
            </button>
            <button onClick={onClose} className="h-8 w-8 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/50 ml-1">
              <XIcon className="h-4 w-4" data-testid="X__8d2ae7" />
            </button>
          </div>
        </div>
        {/* Document area */}
        <div className="flex-1 overflow-hidden bg-muted p-6 flex justify-center">
          <div className="bg-card rounded-lg shadow-lg w-full max-w-[850px] overflow-hidden relative">
            {loading && <div className="absolute inset-0 flex items-center justify-center bg-card/80 z-10 gap-2 text-muted-foreground"><CircleNotchIcon className="h-5 w-5 animate-spin" data-testid="Loader2__8d2ae7" /><span>{ui('generating')}</span></div>}
            {error && <div className="absolute inset-0 flex items-center justify-center bg-card/90 z-10 text-destructive text-sm px-8 text-center">{error}</div>}
            <iframe
              title="Document Print"
              className="w-full h-full border-0"
              src={current?.url ? `${current.url}#toolbar=0&navpanes=0` : undefined}
              srcDoc={current?.html}
              sandbox={registered ? undefined : ''}
            />
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * Print all selected documents: generates a combined PDF and opens print dialog.
 * Call this function directly — no drawer needed.
 *
 * `translate` is a `(key) => string` i18n function — this is module-scope code
 * with no hooks, so callers (e.g. `ListView`) must inject their own `useUI()`
 * result. Falls back to the raw key when no translator is passed, mirroring
 * the injected-translate convention used elsewhere for non-hook code
 * (see `windows/custom/contacts/contactsImportDescriptor.js`).
 *
 * Any failure — including a jsreport outage — is caught here and surfaced via
 * `toast.error()` instead of propagating as an unhandled promise rejection
 * (the previous behavior: this function's caller never awaits/catches it).
 *
 * `documents` items are either a bare id (for a window whose grid doesn't
 * expose `documentStatus` — see ListView's
 * `toPrintableDocument`) or `{ id, documentStatus }` (list multi-select, when the
 * window's decisions.json declares `documentStatus` with `grid: true`, the same
 * field `hidePrintWhen` already reads everywhere). ETP-5124 AC#6/AC#7: Draft
 * ('DR') documents are excluded from a multi-select print batch before rendering
 * anything — silently if some non-Draft documents remain, or with an
 * informational notice (no PDF generated at all) if every selected document was
 * Draft. A bare id (no status available) is never treated as Draft, so callers
 * that can't supply a status keep printing everything, unchanged.
 */
export async function printDocuments(windowName, documents, token, translate = (key) => key, apiBaseUrl = null) {
  const reportId = `print-${windowName}`;
  // ETP-4576: no `token` in this guard. Under the cookie session the caller holds none, so
  // gating on it would skip every print silently — apiFetch carries the credential.
  if (!reportId || !documents || documents.length === 0) return;

  const normalizedDocuments = documents.map((doc) => (
    doc && typeof doc === 'object'
      ? { id: doc.id, documentStatus: doc.documentStatus }
      : { id: doc, documentStatus: undefined }
  ));
  const printableDocuments = normalizedDocuments.filter((doc) => !isDraftStatus(doc.documentStatus));

  if (printableDocuments.length === 0) {
    console.info(`[print-documents] ${windowName}: all ${normalizedDocuments.length} selected document(s) are Draft — nothing to print`);
    toast.info(translate('printAllDraftExcluded'));
    return;
  }

  const documentIds = printableDocuments.map((doc) => doc.id);

  try {
    // The server authorizes every record and assembles one paginated PDF.
    const blob = hasClientPdf(windowName)
      ? await buildClientPdfBlob({ windowName, documentIds, apiBaseUrl, token, ui: translate })
      : await requestReportPdf(reportId, documentIds, { token, translate });
    printPdf(URL.createObjectURL(blob), true);
  } catch (err) {
    console.error('[DocumentPrintDrawer] printDocuments failed:', err);
    toast.error(err.message);
  }
}
