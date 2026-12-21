import { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useUI, useMenuLabel } from '@/i18n';
import SendDocumentModal from '@/components/contract-ui/SendDocumentModal';
import { ConfirmResultModal } from '@/components/contract-ui';
import { incrementSurveyCounter } from '@/lib/surveys/survey-state.js';
import { emitSurveyTrigger } from '@/lib/surveys/survey-engine.js';
import { usePurchaseOrderPdf } from '@/windows/custom/shared/usePurchaseOrderPdf.js';
import { readOrderPendingDocs } from '@/windows/custom/shared/orderPendingDocs.js';
import { trackTransactionPosted, trackDocumentCreated } from '@/lib/observability/health-events.js';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { extractBackendMessageKeys, translateBackendError, translateBackendErrorBody } from '@/lib/backendErrors.js';
import { periodNotAvailableToastOptions } from '@/lib/periodNotAvailable.js';
import { todayCalendarISO } from '@/lib/dateOnly.js';
import { PeriodRecoveryLink } from '@/components/contract-ui/PeriodRecoveryLink.jsx';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { isCompletedStatus, isDraftStatus } from '@/lib/docStatus.js';
import { useInvoiceSifStep, InvoiceSifStepModal, withSifFields } from '@/windows/custom/shared/InvoiceSifStep.jsx';
import { orderSummary, selectedDocIds } from '@/windows/custom/shared/orderSummary.js';
import ActionChoiceModal from '@/components/contract-ui/ActionChoiceModal.jsx';
import { InfoBanner } from '@/components/InfoBanner.jsx';
import { PackageIcon, ReceiptIcon, WarningIcon } from '@phosphor-icons/react';

export { ConfirmResultModal as PoConfirmResultModal };

// ── Helpers ────────────────────────────────────────────────────────────────────

const CRITERIA = (field, value) =>
  encodeURIComponent(JSON.stringify([{ fieldName: field, operator: 'equals', value }]));

const fmtNum = (v, decimals = 2) =>
  v != null && v !== '' && !isNaN(Number(v))
    ? Number(v).toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    : '0';

// ETP-6760 — option ids of the two document cards (ActionChoiceModal, multiple mode). The receipt
// is the Purchase counterpart of Sales' shipment.
const OPTION_RECEIPT = 'receipt';
const OPTION_INVOICE = 'invoice';
const purchaseDocIds = (receipt, invoice) => selectedDocIds(receipt, invoice, OPTION_RECEIPT, OPTION_INVOICE);
// Purchase records may carry the gross total as `grandTotal` too (see orderSummaryAmounts).
const PURCHASE_SUMMARY_OPTIONS = { grossFallbackKey: 'grandTotal' };

function Spinner() {
  return (
    <>
      <svg style={{ width: 14, height: 14, animation: 'spin 1s linear infinite', flexShrink: 0 }}
        viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
      </svg>
      <style>{`@keyframes spin { from { transform:rotate(0deg) } to { transform:rotate(360deg) } }`}</style>
    </>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

export default function PurchaseOrderActions({ data, recordId, token, apiBaseUrl, onProcess, onRefresh, onSave, windowReadOnly = false }) {
  const navigate = useNavigate();
  const ui = useUI();
  const tMenu = useMenuLabel();
  const [showConfirm,   setShowConfirm]   = useState(false);
  const [showSend,      setShowSend]      = useState(false);
  const [showActions,   setShowActions]   = useState(false);
  const [actionsScroll, setActionsScroll] = useState(null); // 'receipt'|'invoice'|null
  const [fetched,       setFetched]       = useState(null);
  const [refreshKey,    setRefreshKey]    = useState(0);
  const [confirmedDocs,  setConfirmedDocs]  = useState(null);
  const [confirmedTitle, setConfirmedTitle] = useState(null); // null = "PO confirmed", string = custom title

  const status      = data?.documentStatus;
  const isDraft     = isDraftStatus(status);
  const isCompleted = isCompletedStatus(status);

  const base    = useMemo(() => (apiBaseUrl || '').replace(/\/[^/]+$/, ''), [apiBaseUrl]);
  // ETP-4576 - the credential belongs to apiFetch, not to the component: it picks the
  // active scheme's headers, and the CSRF proof on every unsafe method.
  // Empty base ON PURPOSE: every URL below is already absolute, and several address a
  // DIFFERENT spec than this window's. resolveApiUrl only skips the prefix when the path
  // starts with that same base, so a configured base turns a cross-spec call into
  // /sws/neo/<this>/sws/neo/<other>/... and a 404.
  const apiFetch = useApiFetch('');

  // ETP-4372 — source the same client-rendered PDF the OrderPreview panel uses
  // so the form-view topbar Send modal shows the document instead of the
  // "PDF not configured" fallback. Hook is called unconditionally (rules of hooks).
  // Only fetch once the Send modal is actually open.
  const { pdfUrl, loading: pdfLoading, error: pdfError } = usePurchaseOrderPdf(showSend ? recordId : null, apiBaseUrl, token);
  // Hook's loading flag lags one render behind showSend; treat the gap as loading too.
  const sendPdfLoading = pdfLoading || (showSend && !pdfUrl && !pdfError);

  // draftMode confirm button (DetailView) dispatches this event to open the confirm modal
  useEffect(() => {
    // ETP-5255 — `isDraft` gates OPENING the modal, never keeping it mounted. Confirming the
    // order flips the record to CO, and the modal has to outlive that: it is where the result of
    // the receipt/invoice steps is reported.
    const handler = () => { if (isDraft && !windowReadOnly) setShowConfirm(true); };
    window.addEventListener('purchase-order:open-confirm-modal', handler);
    return () => window.removeEventListener('purchase-order:open-confirm-modal', handler);
    // `isDraft` is read inside the handler, so an empty dep array would pin the value this effect
    // first saw and the modal would stop opening after any status change.
  }, [isDraft, windowReadOnly]);

  // PurchaseOrderDraftChips (topbarExtra) dispatches this event when a grouped chip is clicked
  useEffect(() => {
    const handler = (e) => {
      if (windowReadOnly) return;
      setActionsScroll(e.detail?.scrollTo ?? null);
      setShowActions(true);
    };
    window.addEventListener('purchase-order:open-actions-modal', handler);
    return () => window.removeEventListener('purchase-order:open-actions-modal', handler);
  }, [windowReadOnly]);

  // ETP-5315 — the confirm/create-docs flows below dispatch this same event on success
  // (ConfirmModal.handleConfirm, ConfirmModal.handleClose, CreateDocsModal.handleCreate), but
  // this component never listened for it itself. `fetched` (receipts/invoices/orderLines) was
  // therefore only ever loaded once on mount, so `buttonLabel` kept showing "Gestionar
  // recepción y factura" after the user had just created the receipt/invoice through it —
  // letting them reopen the modal and create duplicates. Mirrors the `refreshKey` pattern
  // already used by the sibling topbarExtra component (PurchaseOrderDraftChips.jsx) for the
  // same event: bump a counter and include it in the fetch effect's deps below to force a
  // refetch without touching that effect's cancellation/early-return guards.
  useEffect(() => {
    const handler = () => setRefreshKey(k => k + 1);
    window.addEventListener('purchase-order:document-created', handler);
    return () => window.removeEventListener('purchase-order:document-created', handler);
  }, []);

  // ETP-5260 — the Send button now lives in the topbarSecondary slot
  // (PurchaseOrderSecondaryActions), while this modal (with its pdf/documentType
  // context) stays here in topbarRight; the button dispatches this event to open it.
  useEffect(() => {
    const handler = () => { if (!windowReadOnly) setShowSend(true); };
    window.addEventListener('purchase-order:open-send-modal', handler);
    return () => window.removeEventListener('purchase-order:open-send-modal', handler);
  }, [windowReadOnly]);

  useEffect(() => {
    // ETP-5205 — nothing to manage under read-only, so do not fetch (avoids 403 noise on
    // goods-receipt for a role that cannot read it).
    if (!isCompleted || !recordId || windowReadOnly) return;
    let cancelled = false;

    (async () => {
      try {
        const [receiptRes, linesRes, invoiceRes] = await Promise.all([
          apiFetch(`${base}/goods-receipt/goodsReceipt?criteria=${CRITERIA('salesOrder', recordId)}&_limit=50`),
          apiFetch(`${apiBaseUrl}/lines?parentId=${recordId}&_startRow=0&_endRow=999`),
          apiFetch(`${base}/purchase-invoice/header?criteria=${CRITERIA('salesOrder', recordId)}&_limit=50`),
        ]);
        if (cancelled) return;

        const receipts   = receiptRes.ok ? ((await receiptRes.json())?.response?.data ?? []) : [];
        const orderLines = linesRes.ok   ? ((await linesRes.json())?.response?.data  ?? []) : [];
        const invoices   = invoiceRes.ok ? ((await invoiceRes.json())?.response?.data ?? []) : [];

        if (!cancelled) setFetched({ receipts, invoices, orderLines, linesLoaded: linesRes.ok });
      } catch {
        if (!cancelled) setFetched({ receipts: [], invoices: [], orderLines: [], linesLoaded: false });
      }
    })();

    return () => { cancelled = true; };
  }, [isCompleted, recordId, base, apiFetch, apiBaseUrl, refreshKey, windowReadOnly]);

  // ETP-5063 — a confirm that created neither a receipt nor an invoice has
  // nothing worth a blocking modal for; only render it when at least one
  // related document actually exists.
  const hasConfirmedDoc = Boolean(confirmedDocs?.receipt?.id || confirmedDocs?.invoice?.id);

  const confirmedPanel = confirmedDocs && hasConfirmedDoc
    ? createPortal(
        <ConfirmResultModal
          docs={[
            confirmedDocs?.receipt?.id && { type: 'entrada', num: confirmedDocs.receipt.documentNo, route: `/goods-receipt/${confirmedDocs.receipt.id}` },
            confirmedDocs?.invoice?.id && { type: 'facturaCompra', num: confirmedDocs.invoice.documentNo, documentStatus: confirmedDocs.invoice.documentStatus, route: `/purchase-invoice/${confirmedDocs.invoice.id}` },
          ].filter(Boolean)}
          navigate={navigate}
          onClose={() => { setConfirmedDocs(null); setConfirmedTitle(null); emitSurveyTrigger(); onRefresh?.(); }}
          data-testid="ConfirmResultModal__8b5323" />,
        document.body,
      )
    : null;

  // ETP-5063 — when confirming created no related document, skip the modal
  // and communicate success via an auto-dismissing toast instead, matching
  // the UX used everywhere else success is communicated.
  useEffect(() => {
    if (confirmedDocs && !hasConfirmedDoc) {
      toast.success(confirmedTitle || ui('poConfirmedTitle'));
      emitSurveyTrigger();
      onRefresh?.();
      setConfirmedDocs(null);
      setConfirmedTitle(null);
    }
  }, [confirmedDocs, hasConfirmedDoc, confirmedTitle, onRefresh, ui]);

  // ETP-5255 — gated on `showConfirm` ALONE, and hoisted above the early return below, because
  // both of those unmounted it at the exact moment it had something to say. Confirming the order
  // moves it DR→CO, so `isDraft` goes false and `fetched` resets to null while the CO effect
  // reloads; the modal then vanished mid-flow and the failure of a receipt/invoice step was
  // reported nowhere at all — no error, no toast, and no way to retry, since the draft Confirm
  // button is not rendered in CO either. That is strictly worse than the 409 it replaced: a
  // recoverable conflict traded for a silent failure. `onClose` is the only thing that may close
  // it.
  const confirmPortal = showConfirm ? createPortal(
    <ConfirmModal
      orderId={recordId}
      data={data}
      apiBaseUrl={apiBaseUrl}
      onSave={onSave}
      onRefresh={onRefresh}
      onClose={() => setShowConfirm(false)}
      onConfirmed={(docs) => { setShowConfirm(false); setConfirmedDocs(docs); }}
      data-testid="ConfirmModal__8b5323" />,
    document.body,
  ) : null;

  // ── COMPLETED (loading) ────────────────────────────────────────────────────
  // `!showConfirm` (ETP-5255) — an open modal must never cross between this return and the main
  // one. Rendering it from BOTH is not enough and was the second wrong fix: the portal sits at a
  // different child index in each fragment, so React reconciles it as a new element and REMOUNTS
  // `ConfirmModal`, wiping `error`, `orderConfirmed`, `receiptResult` and `invoiceResult`. The
  // modal then came back blank with both checkboxes cleared, and pressing Confirm re-ran
  // `documentAction` on an order already in CO (`@AlreadyPosted@`) while the receipt — the step
  // that actually failed — was never retried. Staying on ONE return path keeps the element's
  // position, and therefore its state, stable. Safe because everything below that needs `fetched`
  // is guarded on it.
  // ETP-5260 — Copy link now renders unconditionally via the sibling topbarSecondary slot, so this
  // loading state no longer needs to render it here.
  // ETP-5205 — Solo-Lectura tier (DetailView's `windowReadOnly`): "Gestionar recepción y
  // factura" and its modals create documents, so render nothing. Must stay before this loading
  // return: the fetch is skipped under read-only, so `fetched` stays null and the "…"
  // placeholder would otherwise show forever.
  if (windowReadOnly) return null;

  if (isCompleted && !fetched && !showConfirm) {
    return <>{confirmedPanel}{confirmPortal}<span style={{ fontSize: 12, color: 'hsl(var(--muted-foreground))', padding: '4px 8px' }}>…</span></>;
  }

  // ── COMPLETED — compute derived values ─────────────────────────────────────
  let buttonLabel = null;
  let derived = null;
  let currency = '';
  // `fetched` can be null here now that the loading return above yields to an open modal.
  if (isCompleted && fetched) {
    const { receipts, invoices, orderLines, linesLoaded } = fetched;

    const receiptsDraft    = receipts.filter(r => isDraftStatus(r.documentStatus));
    const receiptsComplete = receipts.filter(r => isCompletedStatus(r.documentStatus));
    const invoiceDraft     = invoices.find(i => isDraftStatus(i.documentStatus)) ?? null;
    const invoicesComplete = invoices.filter(i => isCompletedStatus(i.documentStatus));

    const qtyOrdered   = orderLines.reduce((s, l) => s + (Number(l.orderedQuantity)   || 0), 0);
    const qtyDelivered = orderLines.reduce((s, l) => s + (Number(l.deliveredQuantity) || 0), 0);
    const qtyPending   = qtyOrdered - qtyDelivered;

    const totalOrder    = Number(data?.grandTotalAmount) || 0;
    const totalInvoiced = invoicesComplete.reduce((s, i) => s + (Number(i.grandTotalAmount) || 0), 0);
    const totalPending  = totalOrder - totalInvoiced;

    currency = data?.['currency$_identifier'] || '';

    // Pending action = there is pending qty/amount AND no draft document already covering it
    // (when a draft exists the topbar chip already covers it — the Manage button leaves it out).
    //
    // ETP-5295 — that rule now has ONE owner: the backend annotations `needsPrimaryDoc` (the
    // receipt, for this window) / `needsInvoiceDoc` on the order GET record, computed server-side
    // with exactly the formula written out below. The list row kebab (`useOrderWindow.jsx`) reads
    // the same two flags, so the kebab can no longer offer work this button considers done, nor
    // hide work it offers. The local derivation is kept as the fallback for a record that carries
    // no annotation (legacy backend / unannotated spec): unlike the kebab, this component has
    // already fetched the real receipts, invoices and lines, so falling back costs nothing and
    // keeps both the label AND the modal's sections (`derived.needsReceipt` /
    // `derived.needsInvoice` below) working.
    const { needsPrimaryDoc, needsInvoiceDoc } = readOrderPendingDocs(data);
    const needsReceipt = needsPrimaryDoc ?? (qtyPending !== 0 && receiptsDraft.length === 0);
    const needsInvoice = needsInvoiceDoc ?? (totalPending !== 0 && !invoiceDraft);

    buttonLabel = poManageDocsLabel(ui, needsReceipt, needsInvoice);

    derived = {
      receiptsComplete, invoicesComplete,
      qtyOrdered, qtyDelivered, qtyPending,
      totalOrder, totalInvoiced, totalPending,
      needsReceipt, needsInvoice,
      // ETP-6760 — the popup's «Líneas» column; null (pending placeholder) when the fetch failed.
      lineCount: linesLoaded ? orderLines.length : null,
    };
  }

  return (
    <>
      {isCompleted && buttonLabel && (
        <button
          type="button"
          data-testid="purchase-order-manage-docs"
          onClick={() => setShowActions(true)}
          // ETP-5601 — record-toolbar primary button (Figma): 40px, 8px radius, text-sm/leading-6,
          // #121217. Own classes (the popups below are the shared ActionChoiceModal).
          className="inline-flex items-center justify-center gap-2 h-10 px-3 rounded-lg bg-[#121217] text-white text-sm leading-6 font-medium hover:bg-[#121217]/90 transition-colors"
        >
          {buttonLabel}
        </button>
      )}
      {/* ETP-5260 — Clone/Copy-link/Send moved to the topbarSecondary slot
          (PurchaseOrderSecondaryActions). This component now only renders the
          PRIMARY flow button above and the modals below. `confirmPortal` is
          hoisted above (ETP-5255) so the same portal instance is reused across
          this return and the loading-state early return — see the comment there. */}
      {confirmPortal}
      {isCompleted && showActions && createPortal(
        <CreateDocsModal
          orderId={recordId}
          data={data}
          base={base}
          currency={currency}
          derived={derived}
          onClose={() => setShowActions(false)}
          onCreated={(docs) => { setShowActions(false); setConfirmedTitle(ui('soDocsCreatedTitle')); setConfirmedDocs(docs); }}
          data-testid="CreateDocsModal__8b5323" />,
        document.body,
      )}
      {isCompleted && showSend && createPortal(
        <SendDocumentModal
          documentType={tMenu('Purchase Order')}
          documentNo={data?.documentNo}
          bpName={data?.['businessPartner$_identifier']}
          bPartnerId={data?.businessPartner}
          apiBaseUrl={apiBaseUrl}
          documentId={recordId}
          windowName="purchase-order"
          token={token}
          pdfBlobUrl={pdfUrl}
          pdfBlobLoading={sendPdfLoading}
          onClose={() => setShowSend(false)}
          data-testid="SendDocumentModal__8b5323" />,
        document.body,
      )}
      {confirmedPanel}
    </>
  );
}

// ── ConfirmModal ───────────────────────────────────────────────────────────────

export function ConfirmModal({ orderId, data, apiBaseUrl, onClose, onConfirmed, onSave, onRefresh }) {
  const apiFetch = useApiFetch('');
  const ui      = useUI();
  const [createReceipt,  setCreateReceipt]  = useState(false);
  const [createInvoice,  setCreateInvoice]  = useState(false);
  const [loading,        setLoading]        = useState(false);
  const [error,          setError]          = useState(null);
  const [errorRecovery,  setErrorRecovery]  = useState({});
  const [freshData,      setFreshData]      = useState(null);
  const [lineCount,      setLineCount]      = useState(null);
  const [orderConfirmed, setOrderConfirmed] = useState(false);
  const [receiptResult,  setReceiptResult]  = useState(null);
  const [invoiceResult,  setInvoiceResult]  = useState(null);

  const orderUrl = `${apiBaseUrl}/header`;
  // ETP-6179: the invoice's mandatory "Datos fiscales" step, BEFORE the order is confirmed.
  const sif = useInvoiceSifStep({
    enabled: createInvoice && !invoiceResult,
    apiFetch,
    defaultsUrl: `${orderUrl}/${orderId}/action/sifDefaults`,
  });

  // Fetch fresh record + line count on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [recRes, linesRes] = await Promise.all([
          apiFetch(`${orderUrl}/${orderId}`),
          apiFetch(`${apiBaseUrl}/lines?parentId=${orderId}&_startRow=0&_endRow=999`),
        ]);
        if (cancelled) return;
        if (recRes.ok) {
          const json = await recRes.json();
          const rec = json?.response?.data?.[0] ?? json;
          if (!cancelled) setFreshData(rec);
        }
        if (linesRes.ok) {
          const json = await linesRes.json();
          if (!cancelled) setLineCount(json?.response?.data?.length ?? 0);
        }
      } catch { /* silent */ }
    })();
    return () => { cancelled = true; };
  }, [orderId, orderUrl, apiBaseUrl, apiFetch]);

  // ETP-4468 — the in-memory `data` prop (which already reflects any unsaved
  // header edit the user made before clicking Confirm) must win over the
  // server-fetched `freshData` (stale because nothing was saved yet). The
  // fresh fetch is only a fallback for the very first render before `data`
  // arrives, or if `data` is genuinely empty.
  const d              = data || freshData || {};
  const documentNo     = d.documentNo || '';

  const handleConfirm = async () => {
    if (loading) return;
    setLoading(true);
    setError(null);
    setErrorRecovery({});

    // ETP-4468 — force-save any unsaved header edit before confirming. Without
    // this, an edit made right before clicking Confirm (without hitting Save
    // first) would be silently discarded — the order gets confirmed with the
    // OLD header values. Abort the whole confirm flow if the save fails.
    //
    // ETP-4940 — the same guard now also runs centrally in DetailView's Confirm
    // button (maybeSaveBeforeConfirm, detailViewHelpers.jsx) BEFORE the
    // `draftMode.onConfirm` event that opens this modal even fires, so in the
    // normal flow this call is a no-op (isDirtyHeader is already false) and this
    // branch is effectively unreachable (a failed central save aborts before the
    // modal opens at all). Kept as defense-in-depth for this modal's own submit
    // action, and because PurchaseOrderActions.test.js pins this exact
    // poSaveBeforeConfirmError behavior — removing it would require updating
    // that test too, for no behavioral gain.
    if (onSave) {
      const saved = await onSave();
      if (!saved?.id) {
        setError(ui('poSaveBeforeConfirmError'));
        setLoading(false);
        return;
      }
    }

    // Step 1: Confirm the order — must succeed before anything else.
    // If this fails the order is still in DR, so the rest of the flow makes no sense.
    if (!orderConfirmed) {
      try {
        // ETP-5424 — synchronous document process: opt out of the default timeout, a cut-off
        // completion that still commits server-side invites a double submit.
        const processRes = await apiFetch(
          `${orderUrl}/${orderId}/action/documentAction`,
          { method: 'POST', body: JSON.stringify({ docAction: 'CO' }), timeout: 0 },
        );
        if (!processRes.ok) {
          const e = await processRes.json().catch(() => null);
          const rawMsg = e?.error?.message || e?.response?.message || e?.message || `Error (${processRes.status})`;
          // ETP-5840 — translated from the refusal's identity (e.g. the missing exchange rate);
          // an unkeyed refusal still shows the backend's own sentence.
          throw new Error(rawMsg.includes('@OrderWithoutLines@')
            ? ui('soNoLinesError')
            : translateBackendErrorBody(e, ui, rawMsg));
        }
        setOrderConfirmed(true);
        incrementSurveyCounter('order');
        trackTransactionPosted();
      } catch (e) {
        setError(e.message || ui('poErrorOccurred'));
        setLoading(false);
        return;
      }
    }

    // Steps 2 and 3 are independent: the invoice uses order quantities, not
    // receipt quantities. A failure in one must NOT prevent the other from
    // running. Errors are accumulated and shown together at the end.
    const errors = [];

    // Step 2: Create goods receipt if checked and not already done
    let currentReceipt = null;
    if (createReceipt && !receiptResult) {
      try {
        const res = await apiFetch(`${orderUrl}/${orderId}/action/createGoodsReceipt`,
          { method: 'POST', body: JSON.stringify({}) });
        if (!res.ok) {
          const e = await res.json().catch(() => null);
          throw new Error(ui('poOrderConfirmedReceiptError') + ' ' + translateBackendError(e?.error?.message || e?.response?.message || e?.message || `Error (${res.status})`, ui));
        }
        const doc = (await res.json())?.response?.data;
        const docObj = Array.isArray(doc) ? doc[0] : doc;
        currentReceipt = {
          id:         docObj?.id ?? null,
          documentNo: docObj?.documentNo ?? '',
          amount:     docObj?.grandTotalAmount ?? null,
        };
        setReceiptResult(currentReceipt);
        trackDocumentCreated('goods-receipt');
      } catch (e) {
        errors.push(e.message || ui('poErrorOccurred'));
      }
    }

    // Step 3: Create purchase invoice if checked and not already done
    let currentInvoice = null;
    if (createInvoice && !invoiceResult) {
      try {
        const res = await apiFetch(`${orderUrl}/${orderId}/action/createPurchaseInvoice`,
          { method: 'POST', body: JSON.stringify(withSifFields({}, sif)), timeout: 0 });
        if (!res.ok) {
          const e = await res.json().catch(() => null);
          // ETP-5381: mirrors the sales twin — this was the only branch here not translating the
          // backend message, so the new duplicate-invoice and completion messages would have
          // surfaced in English.
          throw invoiceRefusal(e, res.status, ui, ui('poOrderConfirmedInvoiceError') + ' ');
        }
        const doc = (await res.json())?.response?.data;
        const docObj = Array.isArray(doc) ? doc[0] : doc;
        currentInvoice = {
          id:         docObj?.id ?? null,
          documentNo: docObj?.documentNo ?? '',
          amount:     docObj?.grandTotalAmount ?? null,
          // ETP-5381: carry documentStatus so the result modal badges the invoice as Confirmada
          // instead of defaulting to Borrador — it is confirmed on creation now.
          documentStatus: docObj?.documentStatus ?? null,
        };
        setInvoiceResult(currentInvoice);
        trackDocumentCreated('purchase-invoice');
      } catch (e) {
        errors.push(e.message || ui('poErrorOccurred'));
        setErrorRecovery(invoiceRefusalRecovery(e, ui));
      }
    }

    // If any step failed, surface all errors and keep the modal open so the
    // user can retry. The successful steps are already locked via state, so
    // the next attempt will skip them.
    if (errors.length > 0) {
      // ETP-5255 — reload the record before letting the user retry. Reaching here means the order
      // was confirmed (step 1 returned, or had already succeeded in an earlier attempt) and only a
      // document step failed, so the row on the server is NOT what this window is showing any
      // more: `documentAction=CO` moved it out of draft and recalculated its totals.
      //
      // Two things were broken by not doing this, and the second is why the retry could never
      // work. The window kept displaying the pre-confirmation order — a screen that lies. And the
      // `updated` token cached for the record was the pre-action one, so `onSave()` at the top of
      // the retry PATCHed with a superseded token and the server refused it 409 `stale_record`,
      // surfaced to the user as "somebody else edited this record" — about a change they had just
      // made themselves, on a retry that would fail identically forever.
      //
      // Awaited on purpose: the retry's very first act is `onSave()`, so the reload has to have
      // landed before the user can press the button again.
      // Errors are shown FIRST: the reload is best-effort, and the user must not be left staring
      // at a spinner while it happens, nor lose the message if it throws.
      setError(errors.join('\n'));
      setLoading(false);
      try {
        await onRefresh?.();
      } catch {
        // A failed reload must not replace the process errors with its own. The user still needs
        // to read which document step failed; a stale screen is the lesser problem.
      }
      return;
    }

    // All requested steps succeeded — close the modal with whatever was created.
    const result = {};
    const finalReceipt = currentReceipt ?? receiptResult;
    const finalInvoice = currentInvoice ?? invoiceResult;
    if (finalReceipt) result.receipt = finalReceipt;
    if (finalInvoice) result.invoice = finalInvoice;
    // ETP-4779 — dispatch AFTER the receipt/invoice POSTs above have actually
    // resolved (not right after Step 1's docAction=CO, as before). Dispatching
    // immediately after Step 1 fired the event before createGoodsReceipt /
    // createPurchaseInvoice even ran, so RelatedDocuments.jsx's refetch raced
    // ahead of document creation, found nothing, and — since no later event
    // fired to catch up — the "Documentos" panel stayed empty until some
    // unrelated action (e.g. a later "Gestionar factura" call) happened to
    // dispatch the event again. Only fire when a document actually exists to
    // show, mirroring CreateDocsModal.handleCreate below.
    if (finalReceipt || finalInvoice) {
      window.dispatchEvent(new CustomEvent('purchase-order:document-created'));
    }
    onConfirmed(result);
  };

  // ETP-6760 — same wording as Sales' primary (no trailing arrow: the primary carries the check icon).
  const primaryLabel = (() => {
    if (createReceipt && createInvoice) return ui('poConfirmOrderActionBoth');
    if (createReceipt)                  return ui('poConfirmOrderActionReceipt');
    if (createInvoice)                  return ui('soConfirmOrderActionInvoice');
    return ui('soConfirmOrderActionOnly');
  })();

  // If the user closes the modal AFTER step 1 succeeded (or any document was
  // already created), route the close through `onConfirmed` so the result
  // modal opens with whatever exists and the page reloads on its own close.
  // Otherwise the order is silently in CO state but the UI keeps showing DR,
  // and reopening the modal would re-attempt step 1 → @AlreadyPosted@.
  const handleClose = () => {
    if (orderConfirmed || receiptResult || invoiceResult) {
      const result = {};
      if (receiptResult) result.receipt = receiptResult;
      if (invoiceResult) result.invoice = invoiceResult;
      // ETP-4779 — covers the partial-failure path: e.g. the receipt POST
      // succeeded (receiptResult set) but the invoice POST then failed, and
      // the user closes instead of retrying. handleConfirm's own dispatch
      // (above) never runs in that case since it errors out first, so the
      // successfully-created receipt would otherwise never notify
      // RelatedDocuments.jsx.
      if (receiptResult || invoiceResult) {
        window.dispatchEvent(new CustomEvent('purchase-order:document-created'));
      }
      onConfirmed(result);
      return;
    }
    onClose();
  };

  // ETP-5577 — the error plus the way out of a period refusal («Ir al calendario»). Both
  // ActionChoiceModal and InvoiceSifStepModal render `error` as a node.
  const errorNode = error ? (
    <>
      {error}
      <PeriodRecoveryLink recovery={errorRecovery} onBeforeGo={onClose} />
    </>
  ) : null;

  // ETP-6760 — the "Datos fiscales" step is a dialog of its own (same as Sales and the quotation),
  // not a body swapped inline. «Atrás» (sif.back) returns to the choice popup below; the checked
  // cards survive because they live in this component's state.
  if (sif.active) {
    return (
      <InvoiceSifStepModal
        sif={sif}
        confirmLabel={primaryLabel}
        loading={loading}
        error={errorNode}
        onConfirm={handleConfirm}
        onClose={handleClose}
        data-testid="InvoiceSifStepModal__8b5323" />
    );
  }

  const summary = orderSummary(ui, d, lineCount, 'purchase-order-confirm-grand-total', PURCHASE_SUMMARY_OPTIONS);
  const options = [
    {
      id: OPTION_RECEIPT,
      label: ui('poCreateReceiptTitle'),
      description: receiptResult ? ui('soAlreadyCreated') : ui('poCreateReceiptCheckDesc'),
      icon: PackageIcon,
      locked: Boolean(receiptResult),
      testId: 'purchase-order-confirm-receipt-card',
    },
    {
      id: OPTION_INVOICE,
      label: ui('soCreateInvoiceTitle'),
      description: invoiceResult ? ui('soAlreadyCreated') : ui('poCreateInvoiceCheckDesc'),
      icon: ReceiptIcon,
      locked: Boolean(invoiceResult),
      testId: 'purchase-order-confirm-invoice-card',
    },
  ];

  return (
    <ActionChoiceModal
      title={ui('poConfirmTitle', { number: documentNo })}
      summaryColumns={summary.columns}
      summaryData={summary.data}
      aboveOptions={(
        <InfoBanner
          tone="warning"
          icon={WarningIcon}
          dismissible={false}
          data-testid="purchase-order-confirm-warning">
          {ui('poConfirmWarning')}
        </InfoBanner>
      )}
      question={ui('soGenerateDocs')}
      options={options}
      selectionMode="multiple"
      selectedIds={purchaseDocIds(createReceipt, createInvoice)}
      onSelectionChange={(ids) => {
        setCreateReceipt(ids.includes(OPTION_RECEIPT));
        setCreateInvoice(ids.includes(OPTION_INVOICE));
      }}
      onCancel={handleClose}
      onContinue={() => sif.start(handleConfirm)}
      loading={loading || sif.loading}
      error={errorNode}
      primaryLabel={primaryLabel}
      loadingLabel={ui('poProcessing')}
      primaryIcon="check"
      testId="purchase-order-confirm-modal"
      data-testid="ActionChoiceModal__po6760-confirm" />
  );
}

// ── CreateDocsModal (CO orders — create docs without re-confirming) ────────────

// ETP-5577 — a refused purchase invoice keeps its identity (`messageKeys`), so a period refusal
// renders in the UI locale and offers the calendar. The invoice is dated today.
function invoiceRefusal(body, status, ui, prefix = '') {
  const messageKeys = extractBackendMessageKeys(body);
  const raw = body?.error?.message || body?.response?.message || body?.message || `Error (${status})`;
  const err = new Error(prefix + translateBackendError(raw, ui, { messageKeys }));
  err.messageKeys = messageKeys;
  return err;
}

function invoiceRefusalRecovery(err, ui) {
  return periodNotAvailableToastOptions(err?.messageKeys, ui, { date: todayCalendarISO() });
}

// ETP-5688 — ONE owner for the "Gestionar …" wording: the detail button's label and the
// CreateDocsModal title it opens are the same string (mirrors manageDocsLabel in sales-order's
// OrderCreateInvoice.jsx), so a receipt-only order no longer opens a dialog titled "Generar
// factura". Follows what is PENDING, not what the user ticked. Null when nothing is pending.
export const poManageDocsLabel = (ui, needsReceipt, needsInvoice) => {
  if (needsReceipt && needsInvoice) return ui('poManageReceiptAndInvoice');
  if (needsReceipt) return ui('poManageReceipt');
  if (needsInvoice) return ui('poManageInvoice');
  return null;
};

export function CreateDocsModal({ orderId, data, base, currency, derived, onClose, onCreated }) {
  const apiFetch = useApiFetch('');
  const ui = useUI();
  const {
    needsReceipt, needsInvoice,
    qtyOrdered, qtyDelivered, qtyPending,
    totalOrder, totalInvoiced, totalPending,
    lineCount,
  } = derived;

  const [createReceipt, setCreateReceipt] = useState(false);
  const [createInvoice, setCreateInvoice] = useState(false);
  const [loading,       setLoading]       = useState(false);
  const [error,         setError]         = useState(null);
  const [errorRecovery, setErrorRecovery] = useState({});

  const d          = data || {};

  // Contextual subtitles: show pending qty/amount so the user knows what's outstanding
  const receiptSubtitle = qtyOrdered !== 0
    ? (qtyDelivered > 0
        ? ui('poQtyReceivedOf', { received: fmtNum(qtyDelivered, 0), total: fmtNum(qtyOrdered, 0), pending: fmtNum(qtyPending, 0) })
        : `${fmtNum(qtyPending, 0)} ${ui('poPendingReceipt')}`)
    : ui('poCreateReceiptCheckDesc');

  const invoiceSubtitle = totalOrder !== 0
    ? (totalInvoiced > 0
        ? ui('poAmountInvoicedOf', { invoiced: formatCurrency(currency, totalInvoiced), pending: formatCurrency(currency, totalPending) })
        : `${formatCurrency(currency, totalPending)} ${ui('poPendingInvoice')}`)
    : ui('poCreateInvoiceCheckDesc');

  // ETP-5381: with only ONE action left the tick confirms a confirmation — the dialog's only
  // button already says it. The sole pending action is implied, its card drops the checkbox, and
  // the button is live on open. With BOTH pending it is a real choice, so the checkboxes stay.
  // Mirrors CreateDocsModal in sales-order's OrderCreateInvoice.jsx — same modal, other side.
  const soleAction = needsReceipt !== needsInvoice;
  const receiptWanted = soleAction ? needsReceipt : createReceipt;
  const invoiceWanted = soleAction ? needsInvoice : createInvoice;
  // ETP-6179: the invoice's mandatory "Datos fiscales" step.
  const sif = useInvoiceSifStep({
    enabled: invoiceWanted,
    apiFetch,
    defaultsUrl: `${base}/purchase-order/header/${orderId}/action/sifDefaults`,
  });

  const handleCreate = async () => {
    if (loading || (!receiptWanted && !invoiceWanted)) return;
    setLoading(true);
    setError(null);
    setErrorRecovery({});
    try {
      const result = {};

      if (receiptWanted) {
        const res = await apiFetch(`${base}/purchase-order/header/${orderId}/action/createGoodsReceipt`,
          { method: 'POST', body: JSON.stringify({}) });
        if (!res.ok) {
          const e = await res.json().catch(() => null);
          throw new Error(translateBackendError(e?.error?.message || e?.response?.message || `Error (${res.status})`, ui));
        }
        const doc = (await res.json())?.response?.data;
        const docObj = Array.isArray(doc) ? doc[0] : doc;
        result.receipt = { id: docObj?.id ?? null, documentNo: docObj?.documentNo ?? '', amount: docObj?.grandTotalAmount ?? null };
        trackDocumentCreated('goods-receipt');
      }

      if (invoiceWanted) {
        const res = await apiFetch(`${base}/purchase-order/header/${orderId}/action/createPurchaseInvoice`,
          { method: 'POST', body: JSON.stringify(withSifFields({}, sif)) });
        if (!res.ok) {
          const e = await res.json().catch(() => null);
          throw invoiceRefusal(e, res.status, ui);
        }
        const doc = (await res.json())?.response?.data;
        const docObj = Array.isArray(doc) ? doc[0] : doc;
        // ETP-5381: carry documentStatus so the result modal badges the invoice as Confirmada
        // instead of defaulting to Borrador — it is confirmed on creation now.
        result.invoice = { id: docObj?.id ?? null, documentNo: docObj?.documentNo ?? '', amount: docObj?.grandTotalAmount ?? null, documentStatus: docObj?.documentStatus ?? null };
        trackDocumentCreated('purchase-invoice');
      }

      window.dispatchEvent(new CustomEvent('purchase-order:document-created'));
      onCreated(result);
    } catch (e) {
      setError(e.message || ui('poErrorOccurred'));
      setErrorRecovery(invoiceRefusalRecovery(e, ui));
      setLoading(false);
    }
  };

  const canCreate = receiptWanted || invoiceWanted;

  // ETP-5577 — the error plus the way out of a period refusal («Ir al calendario»).
  const errorNode = error ? (
    <>
      {error}
      <PeriodRecoveryLink recovery={errorRecovery} onBeforeGo={onClose} />
    </>
  ) : null;

  // ETP-6760 — the "Datos fiscales" step is a dialog of its own; «Atrás» returns to the choice
  // popup with the checked cards kept (they live in this component's state).
  if (sif.active) {
    return (
      <InvoiceSifStepModal
        sif={sif}
        confirmLabel={ui('create')}
        loading={loading}
        error={errorNode}
        onConfirm={handleCreate}
        onClose={onClose}
        data-testid="InvoiceSifStepModal__poManageDocs" />
    );
  }

  // Only the pending actions get a card; the description shows the outstanding qty/amount.
  // With ONE card ActionChoiceModal renders its single-option mode (static card, no checkbox,
  // primary live on open); with both it is a checkbox choice.
  const options = [
    needsReceipt && {
      id: OPTION_RECEIPT,
      label: ui('poCreateReceiptTitle'),
      description: receiptSubtitle,
      icon: PackageIcon,
      testId: 'purchase-order-docs-receipt-card',
    },
    needsInvoice && {
      id: OPTION_INVOICE,
      label: ui('soCreateInvoiceTitle'),
      description: invoiceSubtitle,
      icon: ReceiptIcon,
      testId: 'purchase-order-docs-invoice-card',
    },
  ].filter(Boolean);
  const summary = orderSummary(ui, d, lineCount, undefined, PURCHASE_SUMMARY_OPTIONS);

  return (
    <ActionChoiceModal
      title={poManageDocsLabel(ui, needsReceipt, needsInvoice) ?? ui('soManageDocsTitle')}
      summaryColumns={summary.columns}
      summaryData={summary.data}
      // "(optional)" is only true while there is something to opt out of. With one action
      // left it is not optional — it is what the button does.
      question={soleAction ? ui('soGenerateDocsImplied') : ui('soGenerateDocs')}
      options={options}
      selectionMode="multiple"
      selectedIds={purchaseDocIds(createReceipt, createInvoice)}
      onSelectionChange={(ids) => {
        setCreateReceipt(ids.includes(OPTION_RECEIPT));
        setCreateInvoice(ids.includes(OPTION_INVOICE));
      }}
      primaryDisabled={!canCreate}
      onCancel={onClose}
      onContinue={() => sif.start(handleCreate)}
      loading={loading || sif.loading}
      error={errorNode}
      primaryLabel={ui('create')}
      loadingLabel={ui('poProcessing')}
      primaryIcon="check"
      testId="purchase-order-docs-modal"
      data-testid="ActionChoiceModal__po6760-manageDocs" />
  );
}

// ── ManageDocsLauncher ──────────────────────────────────────────────────────
// Self-contained mount point for the "Gestionar recepción/factura" flow from
// the list-view row kebab. Mirrors the fetch+derive logic in
// PurchaseOrderActions (receipts / invoices / order lines → pending qty &
// amount) and opens CreateDocsModal once derived data is ready.
//
// ETP-5295 — "if nothing is pending it closes silently" is no longer a state a user can reach by
// clicking the kebab item: the kebab only offers the item when the backend annotated this record
// as still pending, and this launcher reads those same annotations. The silent close survives
// only as the defence for the no-annotation fallback path and for a record that changed between
// the list load and the click.
export function ManageDocsLauncher({ orderId, data, apiBaseUrl, token, onClose, onCreated }) {
  const ui = useUI();
  const [fetched, setFetched] = useState(null);

  const base    = useMemo(() => (apiBaseUrl || '').replace(/\/[^/]+$/, ''), [apiBaseUrl]);
  // ETP-4576 - the credential belongs to apiFetch, not to the component: it picks the
  // active scheme's headers, and the CSRF proof on every unsafe method.
  // Empty base ON PURPOSE: every URL below is already absolute, and several address a
  // DIFFERENT spec than this window's. resolveApiUrl only skips the prefix when the path
  // starts with that same base, so a configured base turns a cross-spec call into
  // /sws/neo/<this>/sws/neo/<other>/... and a 404.
  const apiFetch = useApiFetch('');

  useEffect(() => {
    if (!orderId) return;
    let cancelled = false;
    (async () => {
      try {
        const [receiptRes, linesRes, invoiceRes] = await Promise.all([
          apiFetch(`${base}/goods-receipt/goodsReceipt?criteria=${CRITERIA('salesOrder', orderId)}&_limit=50`),
          apiFetch(`${apiBaseUrl}/lines?parentId=${orderId}&_startRow=0&_endRow=999`),
          apiFetch(`${base}/purchase-invoice/header?criteria=${CRITERIA('salesOrder', orderId)}&_limit=50`),
        ]);
        if (cancelled) return;
        const receipts   = receiptRes.ok ? ((await receiptRes.json())?.response?.data ?? []) : [];
        const orderLines = linesRes.ok   ? ((await linesRes.json())?.response?.data  ?? []) : [];
        const invoices   = invoiceRes.ok ? ((await invoiceRes.json())?.response?.data ?? []) : [];
        if (!cancelled) setFetched({ receipts, invoices, orderLines, linesLoaded: linesRes.ok });
      } catch {
        if (!cancelled) setFetched({ receipts: [], invoices: [], orderLines: [], linesLoaded: false });
      }
    })();
    return () => { cancelled = true; };
  }, [orderId, base, apiFetch, apiBaseUrl]);

  // ETP-5295 — every hook below (including the close-effect) must run unconditionally, in the same
  // order, on every render. The derivation is guarded against `fetched` being null (loading state)
  // instead of being placed after the `if (!fetched) return spinner` early return: this component
  // used to compute `nothingToManage` and its close-effect AFTER that return, which meant the effect
  // was skipped on the first (loading) render and only registered once `fetched` arrived — React
  // then saw a different number of hooks between renders ("Rendered more hooks than during the
  // previous render") and unmounted the entire app (no ErrorBoundary anywhere catches it).
  const { receipts, invoices, orderLines, linesLoaded } = fetched ?? { receipts: [], invoices: [], orderLines: [] };
  const receiptsDraft    = receipts.filter(r => isDraftStatus(r.documentStatus));
  const receiptsComplete = receipts.filter(r => isCompletedStatus(r.documentStatus));
  const invoiceDraft     = invoices.find(i => isDraftStatus(i.documentStatus)) ?? null;
  const invoicesComplete = invoices.filter(i => isCompletedStatus(i.documentStatus));

  const qtyOrdered   = orderLines.reduce((s, l) => s + (Number(l.orderedQuantity)   || 0), 0);
  const qtyDelivered = orderLines.reduce((s, l) => s + (Number(l.deliveredQuantity) || 0), 0);
  const qtyPending   = qtyOrdered - qtyDelivered;

  const totalOrder    = Number(data?.grandTotalAmount) || 0;
  const totalInvoiced = invoicesComplete.reduce((s, i) => s + (Number(i.grandTotalAmount) || 0), 0);
  const totalPending  = totalOrder - totalInvoiced;

  // ETP-5295 — same single source as the detail-page button above: the `needsPrimaryDoc` /
  // `needsInvoiceDoc` annotations the backend put on this very row, with the local derivation as
  // the no-annotation fallback. Reading the same flags the kebab used to decide to SHOW this
  // launcher is what makes "the option opens an empty flow and closes itself" impossible: both
  // ends now read one value off one record instead of two independent computations.
  // `fetched != null` still gates both: while loading, neither "needs" flag may read true off the
  // placeholder empty arrays above, or the close-effect below could fire before data ever loads.
  const { needsPrimaryDoc, needsInvoiceDoc } = readOrderPendingDocs(data);
  const needsReceipt = fetched != null && (needsPrimaryDoc ?? (qtyPending !== 0 && receiptsDraft.length === 0));
  const needsInvoice = fetched != null && (needsInvoiceDoc ?? (totalPending !== 0 && !invoiceDraft));
  const nothingToManage = fetched != null && !needsReceipt && !needsInvoice;

  // Close asynchronously when there's nothing pending — avoids the
  // "Cannot update a component while rendering" warning that occurs when a
  // child triggers parent setState during its own render.
  useEffect(() => {
    if (nothingToManage) onClose?.();
  }, [nothingToManage, onClose]);

  if (!fetched) {
    return createPortal(
      <div style={{
        position: 'fixed', inset: 0, background: 'hsl(var(--foreground) / 0.2)', zIndex: 9998,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        <div style={{ background: 'hsl(var(--card))', padding: '16px 24px', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Spinner data-testid="Spinner__8b5323" /><span style={{ fontSize: 13 }}>{ui('loading')}</span>
        </div>
      </div>,
      document.body,
    );
  }

  if (nothingToManage) return null;

  const derived = {
    receiptsComplete, invoicesComplete,
    qtyOrdered, qtyDelivered, qtyPending,
    totalOrder, totalInvoiced, totalPending,
    needsReceipt, needsInvoice,
    // ETP-6760 — the popup's «Líneas» column; null (pending placeholder) when the fetch failed.
    lineCount: linesLoaded ? orderLines.length : null,
  };

  return createPortal(
    <CreateDocsModal
      orderId={orderId}
      data={data}
      base={base}
      currency={data?.['currency$_identifier'] || ''}
      derived={derived}
      onClose={onClose}
      onCreated={onCreated}
      data-testid="CreateDocsModal__8b5323" />,
    document.body,
  );
}
