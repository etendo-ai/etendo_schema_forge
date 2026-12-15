import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useMenuLabel, useUI } from '@/i18n';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { useSetPageMeta } from '@/components/layout/PageMetaContext';
import { useFavorites } from '@/components/layout/FavoritesContext';
import { ListProgressBar } from '@/components/contract-ui/ListProgressBar.jsx';
import { Button } from '@/components/ui/button';
import {
  DEFAULT_FILTER, DEFAULT_SORT, EMPTY_VIEW, isConfirmableRow, isProcessingRow, isViewActive, nextSort, STATUS, workCount,
} from './invoiceInboxFilters.js';
import { confirmToastText, hasMatchingLinks, nextPendingRow, normalizeMatching, singleConfirmResult } from './invoiceInboxConfirmModel.js';
import { fetchRowsByIdChunked, REPROCESS_MAX } from './invoiceInboxApi.js';
import { reprocessToast } from './invoiceInboxMessages.js';
import { selectionWarnings, validateInboxSelection } from './invoiceInboxUploadPolicy.js';
import { useInvoiceInboxList } from './useInvoiceInboxList.js';
import { useInvoiceInboxUpload } from './useInvoiceInboxUpload.js';
import { discardToast, useInvoiceInboxDiscard } from './useInvoiceInboxDiscard.js';
import { reprocessableRows, useInvoiceInboxReprocess } from './useInvoiceInboxReprocess.js';
import { useInvoiceInboxConfirm } from './useInvoiceInboxConfirm.js';
import { useInvoiceInboxConfirmPreview } from './useInvoiceInboxConfirmPreview.js';
import { useDocumentHidden, useProcessingRowsPoll } from './useProcessingRowsPoll.js';
import { useInvoiceInboxReviewNav } from './useInvoiceInboxReviewNav.js';
import { useInvoiceInboxReviewTimer } from './useInvoiceInboxReviewTimer.js';
import { createReviewClock } from './invoiceInboxReviewClock.js';
import { useInboxFileDrop } from './useInboxFileDrop.js';
import { useInvoiceInboxOpenedTracking } from './useInvoiceInboxOpenedTracking.js';
import InvoiceInboxDropZone, { InvoiceInboxFileInput } from './InvoiceInboxDropZone.jsx';
import InvoiceInboxDragOverlay from './InvoiceInboxDragOverlay.jsx';
import InvoiceInboxUploadTray from './InvoiceInboxUploadTray.jsx';
import InvoiceInboxToolbar from './InvoiceInboxToolbar.jsx';
import InvoiceInboxViewBar from './InvoiceInboxViewBar.jsx';
import InvoiceInboxTable from './InvoiceInboxTable.jsx';
import InvoiceInboxSelectionBar from './InvoiceInboxSelectionBar.jsx';
import InvoiceInboxDiscardDialog from './InvoiceInboxDiscardDialog.jsx';
import InvoiceInboxReprocessDialog from './InvoiceInboxReprocessDialog.jsx';
import InvoiceInboxConfirmDialog from './InvoiceInboxConfirmDialog.jsx';
import InvoiceInboxMatchingResultDialog from './InvoiceInboxMatchingResultDialog.jsx';
import InvoiceInboxReviewDrawer from './InvoiceInboxReviewDrawer.jsx';

const NO_IDS = Object.freeze([]);
/** Id the batch-confirm dialog's clock keeps its time under (one document at a time: this dialog). */
const DIALOG_CLOCK_ID = 'confirm-dialog';

/** Menu key of the window (`menu.json` label), also the favorites name. */
export const INVOICE_INBOX_MENU_LABEL = 'Invoice Inbox';
/** The `menu.json` group the item lives in (Compras), first level of the breadcrumb. */
const PARENT_MENU_GROUP = 'Purchases';
const FAVORITE_KEY = 'invoice-inbox';
/** Accepted uploads arrive in bursts: one list refresh for the burst, not one per file. */
const REFRESH_AFTER_UPLOAD_MS = 500;

/** TopBar title, breadcrumb, the "needs work" counter next to the title, and favorites. */
function useInboxPageMeta(counts) {
  const tMenu = useMenuLabel();
  const { toggleFavorite, isFavorite } = useFavorites();
  const title = tMenu(INVOICE_INBOX_MENU_LABEL);
  // "Compras / Bandeja de facturas", like the other Purchases windows.
  const breadcrumb = `${tMenu(PARENT_MENU_GROUP)} / ${title}`;
  const favorite = isFavorite(FAVORITE_KEY);
  const recordCount = workCount(counts) ?? undefined;
  useSetPageMeta({
    title,
    breadcrumb,
    recordCount,
    onAddToFavorites: () => toggleFavorite(FAVORITE_KEY, INVOICE_INBOX_MENU_LABEL),
    isFavorite: favorite,
  }, [favorite, recordCount]);
}

/**
 * Re-reads the PROCESSING rows on screen until the background reader finishes them, in chunks of
 * 50 ids (URL length). It also watches the documents delivered by uploads of this page session
 * (`acceptedIds`) until they leave PROCESSING, even when their rows are not in the current view (another
 * tab, a vendor / date filter): only the counters refresh for those (`replaceRows` swaps rows already on
 * screen, it never adds one). Memory only: a reload forgets them.
 */
function useInboxPolling(apiFetch, list, resetKey, acceptedIds, panelOpenRef) {
  // Accepted documents already seen out of PROCESSING (or gone): no longer watched.
  const [settled, setSettled] = useState(() => new Set());
  const ids = useMemo(() => {
    const watched = [...acceptedIds].filter((id) => !settled.has(id));
    return [...new Set([...list.rows.filter(isProcessingRow).map((row) => row.id), ...watched])];
  }, [list.rows, acceptedIds, settled]);
  const { replaceRows, reloadCounts, reloadIfLeftTab } = list;
  const poll = useCallback(async (requested) => {
    const fresh = await fetchRowsByIdChunked(apiFetch, requested);
    replaceRows(fresh);
    const stillProcessing = new Set(fresh.filter((row) => row.status === STATUS.PROCESSING).map((row) => row.id));
    const left = requested.filter((id) => !stillProcessing.has(id));
    if (left.length) setSettled((prev) => new Set([...prev, ...left]));
    const changed = left.length > 0;
    // While the review panel is open the list must not be reset to page 1 (it would shift the panel's previous / next walk):
    // only the counters refresh, and the panel's close reconciles the list (`refreshReviewed`).
    // A row that finished into another tab's status (PROCESSING -> ERROR in Pendientes) leaves the tab: refetch it (this also reloads the counters).
    // `reloadIfLeftTab` is only asked while the panel is closed, as before.
    if (changed && (panelOpenRef.current || !reloadIfLeftTab(fresh))) reloadCounts();
    return changed;
  }, [apiFetch, replaceRows, reloadCounts, reloadIfLeftTab, panelOpenRef]);
  useProcessingRowsPoll({ ids, poll, resetKey });
}

/** Validates a selection, warns about what is refused and queues the rest. */
function useInboxFileIntake(enqueue, ui) {
  return useCallback((files) => {
    const result = validateInboxSelection(files);
    for (const warning of selectionWarnings(result)) {
      toast.error(ui(warning.key, warning.params));
    }
    if (result.accepted.length) enqueue(result.accepted);
  }, [enqueue, ui]);
}

/** Long enough to read a result: success 6 s, warning and error 10 s (the global default is ~4 s), dismissable. */
const TOAST_SUCCESS_MS = 6000;
const TOAST_PROBLEM_MS = 10000;
function toastOptions(tone) {
  return { duration: tone === 'success' ? TOAST_SUCCESS_MS : TOAST_PROBLEM_MS, closeButton: true };
}

/** Shows the outcome of a discard batch. `reasonText` is already translated (a network error). */
function showDiscardToast(result, ui) {
  if (!result.total) return;
  const { tone, key, params, reason } = discardToast(result);
  const reasonParam = reason ? { reason: reason.reasonText ?? ui(reason.reasonKey) } : {};
  // `tone` is a sonner method name: success, warning or error.
  toast[tone](ui(key, { ...params, ...reasonParam }), toastOptions(tone));
}

/**
 * The discard flow: which rows the confirmation is open for (the selection, or one row from its
 * hover trash), the batch, its toast, then `onDone(result)` (clear the selection, reload list + counters).
 * The dialog stays open while the batch runs; an answer after leaving the page does nothing.
 */
function useInboxDiscardFlow({ apiFetch, ui, mountedRef, onDone }) {
  const { discard, running } = useInvoiceInboxDiscard(apiFetch);
  const [targets, setTargets] = useState(null);
  const close = useCallback(() => setTargets(null), []);
  const confirm = useCallback(async () => {
    const result = await discard(targets ?? []);
    if (!result || !mountedRef.current) return;
    showDiscardToast(result, ui);
    setTargets(null);
    onDone(result);
  }, [discard, targets, ui, mountedRef, onDone]);
  return { targets, open: setTargets, close, confirm, running };
}

/**
 * Shows the outcome of a reprocess: all queued (success), some left alone with their reasons (warning), or the
 * whole request refused (error). The texts are already resolved here; a network error brings `reasonText`.
 */
function showReprocessToast(result, ui) {
  if (!result.total && !result.failed) return;
  const { tone, key, params, reasonKeys, reason } = reprocessToast(result);
  const extra = {};
  if (reasonKeys.length) extra.reasons = reasonKeys.map((reasonKey) => ui(reasonKey)).join('; ');
  if (reason) extra.reason = reason.reasonText ?? ui(reason.reasonKey, { max: REPROCESS_MAX });
  // `tone` is a sonner method name: success, warning or error.
  toast[tone](ui(key, { ...params, ...extra }), toastOptions(tone));
}

/**
 * The reprocess flow (ETP-6361): which rows the confirmation is open for (the selection, one row's action or
 * the review panel's button), the request, its toast, then `onDone(result)` (clear the selection, close the panel
 * on a document that went back to PROCESSING, reload list + counters). The dialog stays open while it runs;
 * an answer after leaving the page does nothing.
 */
function useInboxReprocessFlow({ apiFetch, ui, mountedRef, onDone }) {
  const { reprocess, running } = useInvoiceInboxReprocess(apiFetch);
  const [targets, setTargets] = useState(null);
  const close = useCallback(() => setTargets(null), []);
  const confirm = useCallback(async () => {
    const result = await reprocess(targets ?? []);
    if (!result || !mountedRef.current) return;
    showReprocessToast(result, ui);
    setTargets(null);
    onDone(result);
  }, [reprocess, targets, ui, mountedRef, onDone]);
  return { targets, open: setTargets, close, confirm, running };
}

/** Shows the outcome of a confirm run: invoices created (numbering), products created, failures. */
function showConfirmToast(result, ui) {
  if (!result.total) return;
  const { tone, text } = confirmToastText(result, ui);
  // `tone` is a sonner method name: success, warning or error.
  toast[tone](text, toastOptions(tone));
}

/**
 * The batch confirm flow (ETP-6051): which rows the dialog is open for (the selection), the
 * sequential run, its toast, then `onDone(result)` (clear the selection, reload list + counters).
 * The dialog stays open, with the progress, while the run goes; an answer after leaving the page
 * does nothing.
 *
 * ETP-6615: the time the user spent in the dialog follows the review clock's idle rule (D5b, decided 2026-12-14 for
 * this phase too): a second `createReviewClock` starts when the dialog opens; a click, key, wheel or scroll inside
 * the dialog is an activity; a gap of at most 120 s counts entirely and a longer one is discarded entirely; a hidden
 * tab pauses it. Pressing Confirm decides the last gap with the same rule and the decided time is `dialogMs`, split
 * among the documents by `confirm`. Closing the dialog discards the clock. `settled()` (the review-time timer) goes
 * first: the panel's closing report must land before the documents are confirmed, or the server ignores it.
 */
function useInboxConfirmFlow({ apiFetch, ui, mountedRef, onDone, settled }) {
  const { confirm, running, progress } = useInvoiceInboxConfirm(apiFetch);
  const { preview, open: openPreview, close: closePreview } = useInvoiceInboxConfirmPreview(apiFetch);
  // The dialog's time clock: null while the dialog is closed (it is also what says "closed" to `run`).
  const clockRef = useRef(null);
  const hidden = useDocumentHidden();
  useEffect(() => {
    if (hidden) clockRef.current?.pause();
    else clockRef.current?.resume();
  }, [hidden]);
  // Busy from the press of Confirm (while the review-time reports settle) until the run ends: the dialog locks
  // (no Cancel, no Escape, no second click) so nothing can overtake the wait or cancel a confirm that follows it.
  const [preparing, setPreparing] = useState(false);
  const preparingRef = useRef(false);
  // "Reintentar" on the preview re-opens it: the dialog was already open, so its clock keeps running.
  const open = useCallback((rows) => {
    if (clockRef.current === null) {
      clockRef.current = createReviewClock();
      clockRef.current.start(DIALOG_CLOCK_ID);
    }
    return openPreview(rows);
  }, [openPreview]);
  const close = useCallback(() => {
    clockRef.current = null;
    closePreview();
  }, [closePreview]);
  const activity = useCallback(() => clockRef.current?.activity(), []);
  const run = useCallback(async () => {
    if (preview?.status !== 'ready' || preparingRef.current) return;
    preparingRef.current = true;
    setPreparing(true);
    try {
      // Decides the last gap (counted only if it is at most 120 s) and hands out what the clock decided.
      const clock = clockRef.current;
      clock?.switchTo(null);
      const dialogMs = clock?.take().reduce((total, entry) => total + entry.ms, 0) ?? 0;
      await settled();
      // Defensive: the dialog is locked while preparing, so `close()` cannot normally run here. The real guard for
      // leaving the page during this (at most 2 s) settle window is `isActive()` in `useInvoiceInboxConfirm`: the
      // queue sends no request, and `result.notSent` then makes the toast below warn that nothing was confirmed.
      if (clockRef.current === null) return;
      const result = await confirm(preview.rows.filter((row) => !row.confirmationBlocked), { dialogMs });
      if (!result) return;
      // The invoices exist whether or not the page is still here: the app-level toast needs no state.
      showConfirmToast(result, ui);
      if (!mountedRef.current) return;
      close();
      onDone(result);
    } finally {
      preparingRef.current = false;
      if (mountedRef.current) setPreparing(false);
    }
  }, [confirm, preview, ui, mountedRef, onDone, close, settled]);
  return { preview, open, close, run, running: running || preparing, progress, activity };
}

/**
 * After a confirm from the panel: moves to the next pending document of the current filter
 * (`nextPendingRow` over the loaded rows); when there is none loaded and the server has more pages it
 * LOADS the next page and looks again, and only when the list really ends does it call `onNone`.
 * `start(confirmedId, followPanel)`: a confirm whose answer arrived after the user left that document
 * (`followPanel` false) moves nothing.
 */
function useAdvanceAfterConfirm({ rows, hasMore, loading, loadError, loadMore, openId, goTo, onNone }) {
  const [fromId, setFromId] = useState(null);
  const start = useCallback((confirmedId, followPanel) => setFromId(followPanel ? confirmedId : null), []);
  useEffect(() => {
    if (!fromId) return;
    // The panel was closed meanwhile: do not reopen it.
    if (!openId) { setFromId(null); return; }
    if (loading) return;
    const next = nextPendingRow(rows, fromId);
    if (next) {
      setFromId(null);
      goTo(next.id);
    } else if (hasMore && !loadError) {
      loadMore();
    } else {
      setFromId(null);
      onNone();
    }
  }, [fromId, rows, hasMore, loading, loadError, loadMore, openId, goTo, onNone]);
  return { start };
}

function emptyStateFor({ loadError, filterKey, counts, ui, onRetry, viewActive, onClearView }) {
  if (loadError) {
    return {
      title: ui('invoiceInboxLoadError'),
      action: <Button type="button" variant="outline" onClick={onRetry} data-testid="invoice-inbox-retry">{ui('retry')}</Button>,
      testId: 'invoice-inbox-load-error',
    };
  }
  // ETP-6361: a view (vendor, date, origin) that matches nothing is not an empty tab.
  if (viewActive) {
    return {
      title: ui('invoiceInboxFilterEmptyTitle'),
      description: ui('invoiceInboxFilterEmptyHint'),
      action: <Button type="button" variant="outline" size="sm" onClick={onClearView} data-testid="invoice-inbox-filter-empty-clear">{ui('invoiceInboxFilterClearAll')}</Button>,
      testId: 'invoice-inbox-empty-filtered',
    };
  }
  if (filterKey === DEFAULT_FILTER && counts?.all === 0 && counts?.discarded === 0) {
    return { title: ui('invoiceInboxFirstUseTitle'), description: ui('invoiceInboxFirstUseHint'), testId: 'invoice-inbox-empty' };
  }
  return { title: ui('invoiceInboxEmptyTitle'), description: ui('invoiceInboxEmptyHint'), testId: 'invoice-inbox-empty' };
}

/**
 * ETP-6049 — Invoice Inbox ("Bandeja de facturas"): upload supplier invoices (drop or pick, one
 * request per file) and follow them in a list filtered by status, with counters. Rows still being
 * read show placeholders and refresh themselves. Discard works from the batch bar and from each
 * row's hover trash, through one confirmation dialog. A row click or the row's pencil opens the
 * review panel (ETP-6050, `InvoiceInboxReviewDrawer`). Confirm (ETP-6051) works from the batch bar
 * (a dialog with the total per currency, then one request per document, one at a time) and from the
 * review panel's footer (then the panel moves to the next pending document); rows have no menu;
 * hover offers edit / reprocess / discard.
 *
 * Guide: docs/generated-custom-windows/invoice-inbox.md.
 */
export default function InvoiceInboxPage({ apiBaseUrl, token = null }) {
  const ui = useUI();
  // apiBaseUrl points to the spec (`/sws/neo/invoice-inbox`): list `/header`, upload `/upload`.
  const apiFetch = useApiFetch(apiBaseUrl);
  const [filterKey, setFilterKey] = useState(DEFAULT_FILTER);
  // ETP-6361: the view (vendor, upload date, origin) and the sort, both applied by the server.
  const [view, setView] = useState(EMPTY_VIEW);
  const [sort, setSort] = useState(DEFAULT_SORT);
  const list = useInvoiceInboxList(apiFetch, filterKey, view, sort);
  const [pollResetKey, setPollResetKey] = useState(0);
  useInboxPageMeta(list.counts);
  useInvoiceInboxOpenedTracking();

  // ── Selection (owned by DataTable; mirrored here, cleared on a filter change) ──
  const [selectedRows, setSelectedRows] = useState([]);
  const [clearSelectionTrigger, setClearSelectionTrigger] = useState(0);
  const clearSelection = useCallback(() => {
    setSelectedRows([]);
    setClearSelectionTrigger((n) => n + 1);
  }, []);
  const onSelectionChange = useCallback((selected) => setSelectedRows(selected), []);
  const changeFilter = useCallback((key) => {
    setFilterKey(key);
    clearSelection();
    // New tab, new PROCESSING rows: restart the polling backoff and its give-up clock.
    setPollResetKey((n) => n + 1);
  }, [clearSelection]);
  // A new view or sort is a new list: the checked rows may not be in it (or not at the same place).
  const changeView = useCallback((patch) => {
    setView((prev) => ({ ...prev, ...patch }));
    clearSelection();
    setPollResetKey((n) => n + 1);
  }, [clearSelection]);
  const clearView = useCallback(() => changeView(EMPTY_VIEW), [changeView]);
  const changeSort = useCallback((key) => {
    setSort((prev) => nextSort(prev, key));
    clearSelection();
    setPollResetKey((n) => n + 1);
  }, [clearSelection]);
  const viewActive = isViewActive(view);

  const { reload } = list;
  const refresh = useCallback(() => {
    reload();
    setPollResetKey((n) => n + 1);
  }, [reload]);

  // ── Upload ──
  const refreshTimerRef = useRef(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimeout(refreshTimerRef.current);
    };
  }, []);
  // An upload answered after leaving the page must not re-arm the refresh.
  const onAccepted = useCallback(() => {
    if (!mountedRef.current) return;
    clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(refresh, REFRESH_AFTER_UPLOAD_MS);
  }, [refresh]);
  // `reasonText` is already translated (a network error); only `reasonKey` goes through ui().
  const onStopped = useCallback(
    ({ reasonKey, reasonText }) => toast.error(reasonText ?? ui(reasonKey)),
    [ui],
  );
  const upload = useInvoiceInboxUpload(apiFetch, { onAccepted, onStopped });
  // Mirrors `review.openId !== null` for the poll (the review hook is built further down).
  const panelOpenRef = useRef(false);
  useInboxPolling(apiFetch, list, pollResetKey, upload.acceptedIds, panelOpenRef);
  const handleFiles = useInboxFileIntake(upload.enqueue, ui);
  const fileInputRef = useRef(null);
  const openPicker = useCallback(() => fileInputRef.current?.click(), []);

  // ── Review panel (ETP-6050): which document is open and the previous / next walk ──
  const { replaceRows, reloadCounts, reloadIfLeftTab } = list;
  // On close, re-read the rows the user opened (a review changes status, vendor, total…) and the
  // counters. An answer after leaving the page is dropped.
  const panelConfirmedRef = useRef(false);
  const refreshReviewed = useCallback(async (ids) => {
    // A document confirmed from the panel leaves its tab: reload the whole list, not just that row.
    if (panelConfirmedRef.current) {
      panelConfirmedRef.current = false;
      refresh();
      return;
    }
    try {
      const fresh = await fetchRowsByIdChunked(apiFetch, ids);
      if (!mountedRef.current) return;
      replaceRows(fresh);
      // A reviewed row that changed status (reprocessed, discarded) leaves the tab: refetch the list (and the counters) then.
      // The poll deferred its own refetch while the panel was open: reconcile every row on screen too.
      if (!(reloadIfLeftTab(fresh) || reloadIfLeftTab())) reloadCounts();
    } catch {
      // The rows keep what they showed; "Actualizar" reloads them. Rows the poll settled meanwhile still reconcile.
      reloadIfLeftTab();
    }
  }, [apiFetch, replaceRows, reloadCounts, reloadIfLeftTab, refresh]);
  const [confirmedIds, setConfirmedIds] = useState(NO_IDS);
  // ETP-6520: the per-line matching result of the document just confirmed from the panel.
  const [matchingResult, setMatchingResult] = useState(null);
  const review = useInvoiceInboxReviewNav({
    rows: list.rows,
    hasMore: list.hasMore,
    loading: list.loading,
    loadError: list.loadError,
    loadMore: list.loadMore,
    onClosed: refreshReviewed,
    serverTotal: list.totalRows ?? list.counts?.[filterKey] ?? null,
    skipIds: confirmedIds,
  });
  const panelOpen = review.openId !== null;
  // ETP-6615: the time spent in the panel, per document, reported to the server.
  const reviewTimer = useInvoiceInboxReviewTimer(review.openId, apiFetch);
  // Written during render on purpose (not in an effect): the poll only reads it inside an async callback, and moving the write
  // to an effect would let a poll slip through on the render where the panel opens, before the ref is updated.
  panelOpenRef.current = panelOpen;
  useEffect(() => { if (!panelOpen) setConfirmedIds((prev) => (prev.length ? NO_IDS : prev)); }, [panelOpen]);
  const closeReview = review.close;
  // ETP-6361: opening a document (a row click, the pencil, or the panel's previous / next) clears its "new" bar.
  const { dismissFresh } = upload;
  useEffect(() => { if (review.openId) dismissFresh(review.openId); }, [review.openId, dismissFresh]);

  // ── Discard (batch bar, row trash and the review panel's footer) ──
  // The panel closes only when the document open in it was actually discarded: a failed discard
  // (or a batch that does not involve it) keeps it open. The list and counters always reload, so a
  // failed row shows its real status.
  const openReviewId = review.openId;
  const afterDiscard = useCallback((result) => {
    clearSelection();
    if (openReviewId && result?.ok?.includes(openReviewId)) closeReview({ silent: true });
    refresh();
  }, [clearSelection, closeReview, refresh, openReviewId]);
  const discardFlow = useInboxDiscardFlow({ apiFetch, ui, mountedRef, onDone: afterDiscard });
  const openDiscard = discardFlow.open;
  const discardSelected = useCallback(() => openDiscard(selectedRows), [openDiscard, selectedRows]);
  const discardRow = useCallback((row) => openDiscard([row]), [openDiscard]);
  const openReview = review.open;

  // ── Reprocess (batch bar, row action and the review panel's header; ETP-6361) ──
  // A document that went back to PROCESSING cannot stay open in the panel (the review read answers 409).
  const afterReprocess = useCallback((result) => {
    if (result?.failed) return;
    clearSelection();
    if (openReviewId && result?.queued?.includes(openReviewId)) closeReview({ silent: true });
    refresh();
  }, [clearSelection, closeReview, refresh, openReviewId]);
  const reprocessFlow = useInboxReprocessFlow({ apiFetch, ui, mountedRef, onDone: afterReprocess });
  const openReprocess = reprocessFlow.open;
  const reprocessSelected = useCallback(() => openReprocess(selectedRows), [openReprocess, selectedRows]);
  const reprocessRow = useCallback((row) => openReprocess([row]), [openReprocess]);

  // ── Confirm (batch bar, and the review panel's footer) ──
  const afterConfirm = useCallback(() => {
    clearSelection();
    refresh();
  }, [clearSelection, refresh]);
  const confirmFlow = useInboxConfirmFlow({ apiFetch, ui, mountedRef, onDone: afterConfirm, settled: reviewTimer.settled });
  // The drop zone is off while the review panel or a dialog covers the page (ETP-6361).
  const dropEnabled = !panelOpen && discardFlow.targets === null && reprocessFlow.targets === null && confirmFlow.preview === null;
  const { dragging, dropProps } = useInboxFileDrop(handleFiles, { enabled: dropEnabled });
  const openConfirm = confirmFlow.open;
  const confirmSelected = useCallback(() => openConfirm(selectedRows), [openConfirm, selectedRows]);
  const canConfirmSelection = selectedRows.some(isConfirmableRow);
  // From the panel: toast, then the next pending document of the current filter, or close.
  const goToReview = review.goTo;
  const rows = list.rows;
  const finishPanelConfirm = useCallback(() => {
    panelConfirmedRef.current = false;
    closeReview({ silent: true });
    clearSelection();
    refresh();
  }, [closeReview, clearSelection, refresh]);
  const advance = useAdvanceAfterConfirm({
    rows, hasMore: list.hasMore, loading: list.loading, loadError: list.loadError, loadMore: list.loadMore, openId: openReviewId,
    goTo: goToReview, onNone: finishPanelConfirm,
  });
  const startAdvance = advance.start;
  const afterPanelConfirm = useCallback((answer) => {
    // The invoice exists whatever happened to the panel meanwhile: the toast always shows.
    showConfirmToast(singleConfirmResult(answer), ui);
    if (!mountedRef.current) return;
    const matching = normalizeMatching(answer?.matching);
    if (hasMatchingLinks(matching)) setMatchingResult({ documentNo: answer?.invoice?.documentNo ?? null, invoiceId: answer?.invoice?.id ?? null, matching });
    panelConfirmedRef.current = true;
    setConfirmedIds((prev) => [...prev, answer.id]);
    // Re-read the confirmed row now (cheap) so the list does not wait for the panel to close.
    fetchRowsByIdChunked(apiFetch, [answer.id]).then((fresh) => {
      if (!mountedRef.current) return;
      replaceRows(fresh);
      reloadCounts();
    }).catch(() => { /* the full reload on close covers it */ });
    startAdvance(answer.id, answer.id === openReviewId);
  }, [ui, apiFetch, replaceRows, reloadCounts, startAdvance, openReviewId]);

  const emptyState = emptyStateFor({
    loadError: list.loadError, filterKey, counts: list.counts, ui, onRetry: refresh, viewActive, onClearView: clearView,
  });

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-tl-2xl bg-card"
      {...dropProps}
      data-testid="invoice-inbox-page"
    >
      <InvoiceInboxFileInput
        ref={fileInputRef}
        onFiles={handleFiles}
        data-testid="InvoiceInboxFileInput__3ab259" />
      <div className="flex flex-col gap-2 p-2">
        <InvoiceInboxDropZone onPick={openPicker} data-testid="InvoiceInboxDropZone__3ab259" />
        <InvoiceInboxUploadTray
          items={upload.items}
          finished={upload.finished}
          pending={upload.pending}
          onClose={upload.clear}
          onRemove={upload.remove}
          onRetry={upload.retry}
          data-testid="InvoiceInboxUploadTray__3ab259" />
        <InvoiceInboxToolbar
          filterKey={filterKey}
          onFilterChange={changeFilter}
          counts={list.counts}
          data-testid="InvoiceInboxToolbar__3ab259" />
        <InvoiceInboxViewBar
          view={view}
          onChange={changeView}
          onClear={clearView}
          count={viewActive ? list.totalRows : null}
          apiBaseUrl={apiBaseUrl}
          onRefresh={refresh}
          data-testid="InvoiceInboxViewBar__3ab259" />
      </div>
      {list.loading && list.loaded ? <ListProgressBar testId="invoice-inbox-progress-bar" data-testid="ListProgressBar__3ab259" /> : null}
      <div className="min-w-0 flex-1 overflow-auto px-2 pb-24" data-testid="invoice-inbox-table-scroll">
        <InvoiceInboxTable
          rows={list.rows}
          loading={list.loading && !list.loaded}
          emptyState={emptyState}
          ui={ui}
          onSelectionChange={onSelectionChange}
          clearSelectionTrigger={clearSelectionTrigger}
          onDiscardRow={discardRow}
          onReprocessRow={reprocessRow}
          onOpenRow={openReview}
          sort={sort}
          onSort={changeSort}
          freshIds={upload.freshIds}
          data-testid="InvoiceInboxTable__3ab259" />
        {list.hasMore && (
          <div className="flex justify-center py-4">
            <Button
              type="button"
              variant="outline"
              disabled={list.loading}
              onClick={list.loadMore}
              data-testid="invoice-inbox-load-more"
            >
              {ui('invoiceInboxLoadMore')}
            </Button>
          </div>
        )}
      </div>
      <InvoiceInboxSelectionBar
        count={selectedRows.length}
        onClear={clearSelection}
        onDiscard={discardSelected}
        discarding={discardFlow.running}
        onConfirm={confirmSelected}
        canConfirm={canConfirmSelection}
        confirming={confirmFlow.running}
        onReprocess={reprocessSelected}
        reprocessCount={reprocessableRows(selectedRows).length}
        reprocessMax={REPROCESS_MAX}
        reprocessing={reprocessFlow.running}
        data-testid="InvoiceInboxSelectionBar__3ab259" />
      <InvoiceInboxConfirmDialog
        open={confirmFlow.preview !== null}
        rows={confirmFlow.preview?.rows ?? []}
        preview={confirmFlow.preview?.status}
        onRetryPreview={() => confirmFlow.open(confirmFlow.preview.rows)}
        running={confirmFlow.running}
        progress={confirmFlow.progress}
        onConfirm={confirmFlow.run}
        onClose={confirmFlow.close}
        onActivity={confirmFlow.activity}
        data-testid="InvoiceInboxConfirmDialog__3ab259" />
      <InvoiceInboxMatchingResultDialog
        open={matchingResult !== null}
        documentNo={matchingResult?.documentNo}
        invoiceId={matchingResult?.invoiceId}
        matching={matchingResult?.matching ?? []}
        onClose={() => setMatchingResult(null)}
        data-testid="InvoiceInboxMatchingResultDialog__3ab259" />
      <InvoiceInboxDiscardDialog
        open={discardFlow.targets !== null}
        count={discardFlow.targets?.length ?? 0}
        running={discardFlow.running}
        onConfirm={discardFlow.confirm}
        onClose={discardFlow.close}
        data-testid="InvoiceInboxDiscardDialog__3ab259" />
      <InvoiceInboxReprocessDialog
        open={reprocessFlow.targets !== null}
        count={reprocessableRows(reprocessFlow.targets).length}
        running={reprocessFlow.running}
        onConfirm={reprocessFlow.confirm}
        onClose={reprocessFlow.close}
        data-testid="InvoiceInboxReprocessDialog__3ab259" />
      <InvoiceInboxReviewDrawer
        id={review.openId}
        row={list.rows.find((row) => row.id === review.openId) ?? null}
        nav={review}
        apiFetch={apiFetch}
        apiBaseUrl={apiBaseUrl}
        token={token}
        onClose={closeReview}
        onDiscard={discardRow}
        discarding={discardFlow.running}
        onConfirmed={afterPanelConfirm}
        onReprocess={reprocessRow}
        onActivity={reviewTimer.activity}
        onBeforeConfirm={reviewTimer.settled}
        data-testid="InvoiceInboxReviewDrawer__3ab259" />
      <InvoiceInboxDragOverlay visible={dragging} data-testid="InvoiceInboxDragOverlay__3ab259" />
    </div>
  );
}
