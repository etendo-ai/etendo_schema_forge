import { useCallback, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { CircleNotchIcon } from '@phosphor-icons/react';
import { useUI } from '@/i18n';
import { useCurrency } from '@/hooks/useCurrency';
import { Button } from '@/components/ui/button';
import {
  Sheet, SheetDescription, SheetOverlay, SheetPortal,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { canConfirm, isReviewReadOnly, reviewDocumentTotal, reviewTotalMismatch, vendorView } from './invoiceInboxReviewModel.js';
import { useInvoiceInboxReviewEditor } from './useInvoiceInboxReviewEditor.js';
import InvoiceInboxReviewHeader from './InvoiceInboxReviewHeader.jsx';
import InvoiceInboxReviewSaveStatus from './InvoiceInboxReviewSaveStatus.jsx';
import InvoiceInboxReviewViewer from './InvoiceInboxReviewViewer.jsx';
import InvoiceInboxReviewForm from './InvoiceInboxReviewForm.jsx';
import InvoiceInboxReviewFooter from './InvoiceInboxReviewFooter.jsx';
import InvoiceInboxConfirmDialog from './InvoiceInboxConfirmDialog.jsx';

/**
 * The shell of the review panel (the design's drawer), flush to the right edge and the full
 * viewport height: width `min(1340px, 100vw - 48px)`, 16px radius on the left corners, a 260ms
 * slide-in, over a veil of `rgba(27, 26, 31, .45)` with a 200ms fade. Built from the shared
 * `Sheet` pieces (root, portal, overlay, title, close) with the Radix content directly, because
 * `SheetContent` always draws its own absolute close button and its fixed overlay tint; the
 * close X lives in the header row instead. Used only by this window.
 */
const VEIL_CLASS = 'bg-[rgba(27,26,31,.45)]';
const DRAWER_CLASS = [
  'fixed inset-y-0 right-0 z-50 flex h-full w-[min(1340px,calc(100vw-48px))] flex-col',
  'overflow-hidden rounded-l-2xl bg-card shadow-2xl outline-none',
  'data-[state=open]:[animation:slide-in-from-right_260ms_ease-out]',
  'data-[state=closed]:[animation:slide-out-to-right_200ms_ease-in_forwards]',
].join(' ');
/** The form pane: `min(652px, 55%)`, never under 420px (nor wider than the drawer: a 420px viewport leaves a 372px drawer). */
const FORM_PANE_CLASS = 'flex w-[min(652px,55%)] min-w-[min(420px,100%)] flex-none flex-col border-l border-border bg-card';

function FormSkeleton() {
  return (
    <div className="space-y-4" data-testid="invoice-inbox-review-loading" aria-busy="true">
      <Skeleton className="h-16 w-full" data-testid="Skeleton__review-1" />
      <Skeleton className="h-24 w-full" data-testid="Skeleton__review-2" />
      <Skeleton className="h-40 w-full" data-testid="Skeleton__review-3" />
    </div>
  );
}

function ReviewError({ errorKey, errorText, onRetry }) {
  const ui = useUI();
  return (
    <div
      className="flex flex-col items-start gap-3 rounded-lg border border-destructive/30 bg-[var(--status-destructive-bg)] p-4 text-sm text-destructive"
      role="alert"
      data-testid="invoice-inbox-review-error">
      <p data-testid="invoice-inbox-review-error-text">{errorText ?? ui(errorKey)}</p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry} data-testid="invoice-inbox-review-retry">
        {ui('retry')}
      </Button>
    </div>
  );
}

/**
 * ETP-6050 F3 — the review panel: a drawer on the shared `Sheet` pieces (see `DRAWER_CLASS`) with
 * the original document on the left (the remaining width) and the form on the right
 * (`min(652px, 55%)`, own scroll and a fixed footer). It closes on an outside click, on the X of
 * its header and on Escape (Radix defaults).
 *
 * `row` is the list row of the open document (its file name and status fill the header while the
 * review read is in flight); the read and the edits are `useInvoiceInboxReviewEditor` (S2: autosave
 * over the `apply` action). The form is editable unless the document is not (`editable: false`:
 * confirmed, discarded, foreign receiver); the viewer has no write operations. ETP-6051: "Confirmar
 * factura" (in the header since ETP-6361) opens the single-document summary popup (`variant="single"`)
 * before running the editor's `confirm` and handing the result to the page, which closes the panel and shows
 * the success toast (it no longer moves to the next pending document); without `onConfirmed` the button stays
 * the disabled "Próximamente" one. Closing, moving to another document and discarding first wait for
 * the pending saves (`flush`) and stay put when one failed. Discard goes through the page's
 * ETP-6049 flow (`onDiscard`).
 *
 * @param {{id: string|null, row: object|null, nav: object, apiFetch: Function, apiBaseUrl: string,
 *   token?: string|null, onClose: () => void, onDiscard: (row: object) => void,
 *   discarding?: boolean, onConfirmed?: (result: object, document: object) => void,
 *   onReprocess?: (row: object) => void, onActivity?: () => void,
 *   onBeforeConfirm?: () => Promise<void>}} props `nav` is the object `useInvoiceInboxReviewNav` returns; `onReprocess`
 *   (ETP-6361) opens the page's reprocess confirmation for the open document. ETP-6615: `onActivity` is called
 *   on every click, key, scroll and wheel inside the panel (capture phase, so nothing inside can swallow it; the
 *   review-time clock listens), and `onBeforeConfirm` is awaited by the editor's confirm after the saves and
 *   before the request, with the panel already busy (the panel's review time is reported first, so it lands
 *   before the document is confirmed; the page's callback is capped so a hung report cannot block the user)
 */
export default function InvoiceInboxReviewDrawer({
  id, row, nav, apiFetch, apiBaseUrl, token = null, onClose, onDiscard, discarding = false, onConfirmed = null, onReprocess = null,
  onActivity = null, onBeforeConfirm = null,
}) {
  const ui = useUI();
  const orgCurrency = useCurrency();
  const editor = useInvoiceInboxReviewEditor(apiFetch, id);
  const { review, loading, errorKey, errorText, reload, flush } = editor;
  const open = Boolean(id);
  const [confirmationId, setConfirmationId] = useState(null);
  const requestConfirm = useCallback(async () => {
    if (await flush()) setConfirmationId(id);
  }, [flush, id]);
  // Closing, moving on and discarding wait for the saves; a failed save keeps the panel where it is.
  const closingRef = useRef(false);
  const requestClose = useCallback(async () => {
    // A confirm in flight cannot be left: its answer decides where the panel goes next.
    if (closingRef.current || editor.confirming) return;
    closingRef.current = true;
    try {
      if (await flush()) onClose();
    } finally {
      closingRef.current = false;
    }
  }, [flush, onClose, editor.confirming]);
  const goPrev = useCallback(async () => { if (!editor.confirming && (await flush())) nav.goPrev(); }, [flush, nav, editor.confirming]);
  const goNext = useCallback(async () => { if (!editor.confirming && (await flush())) nav.goNext(); }, [flush, nav, editor.confirming]);
  const discard = useCallback(async () => { if (!editor.confirming && (await flush())) onDiscard(review ?? row); }, [flush, onDiscard, review, row, editor.confirming]);
  // ETP-6361: reprocess the open document: the saves land first (what the user typed is kept by the server).
  const reprocess = useCallback(async () => { if (!editor.confirming && (await flush())) onReprocess?.(review ?? row); }, [flush, onReprocess, review, row, editor.confirming]);
  const confirmEditor = editor.confirm;
  const confirm = useCallback(async () => {
    // ETP-6615: the editor awaits `onBeforeConfirm` after the saves, already marked as confirming, so the
    // review time of this document is reported before it is confirmed (afterwards the server ignores it).
    const result = await confirmEditor({ beforeSend: onBeforeConfirm ?? undefined });
    setConfirmationId(null);
    if (result) onConfirmed?.(result, review ?? row);
  }, [confirmEditor, onBeforeConfirm, onConfirmed, review, row]);
  const headerDocument = review ?? row ?? {};
  const currency = review?.currency?.isoCode ?? orgCurrency;
  const locked = review ? isReviewReadOnly(review, false) : false;
  const confirmOpen = Boolean(id && id === confirmationId && canConfirm(review));
  const confirmRows = confirmOpen ? [{
    ...row,
    id,
    status: review.status,
    errorCode: review.errorCode,
    currency: review.currency?.isoCode ?? row?.currency,
    // The total the panel shows now (pending edits and global discount included), not the list row's.
    grandTotalAmount: reviewDocumentTotal(review),
    proposedPaymentTerms: review.document?.header?.proposedPaymentTerms,
    // From the document the panel holds now, as its banner does; the list row's flag may be stale.
    totalMismatch: Boolean(reviewTotalMismatch(review)),
  }] : [];

  // The vendor of the summary card: what the panel's vendor section shows now, else the list row's.
  const view = confirmOpen ? vendorView(review.document) : null;
  const confirmVendorName = confirmOpen
    ? (view.name || view.extracted.name || row?.['businessPartner$_identifier'] || row?.extractedName || '')
    : '';

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => { if (!next) requestClose(); }}
      data-testid="Sheet__invoice-inbox-review">
      <SheetPortal data-testid="SheetPortal__invoice-inbox-review">
        <SheetOverlay className={VEIL_CLASS} data-testid="invoice-inbox-review-veil" />
        <DialogPrimitive.Content
          className={DRAWER_CLASS}
          onCloseAutoFocus={(event) => { event.preventDefault(); nav.restoreFocus(); }}
          onPointerDownCapture={onActivity ?? undefined}
          onKeyDownCapture={onActivity ?? undefined}
          onWheelCapture={onActivity ?? undefined}
          onScrollCapture={onActivity ?? undefined}
          data-testid="invoice-inbox-review-drawer">
        <SheetDescription className="sr-only" data-testid="SheetDescription__b26584">{ui('invoiceInboxReviewAria')}</SheetDescription>
        <InvoiceInboxReviewHeader
          document={headerDocument}
          canPrev={nav.canPrev && !editor.confirming}
          canNext={nav.canNext && !nav.advancing && !editor.confirming}
          onPrev={goPrev}
          onNext={goNext}
          onReprocess={onReprocess ? reprocess : null}
          reprocessDisabled={editor.confirming || editor.marking}
          review={review}
          locked={locked}
          onMarkReviewed={editor.markReviewed}
          onConfirm={onConfirmed ? requestConfirm : null}
          onDiscard={discard}
          marking={editor.marking}
          confirming={editor.confirming}
          discarding={discarding}
          saveStatus={<InvoiceInboxReviewSaveStatus save={editor.save} onRetry={editor.retry} data-testid="InvoiceInboxReviewSaveStatus__drawer" />}
          data-testid="InvoiceInboxReviewHeader__drawer" />
        <div className="flex min-h-0 flex-1">
          <div
            className="flex min-h-0 min-w-0 flex-1 flex-col"
            style={{ backgroundColor: 'hsl(var(--border-subtle))' }}
            data-testid="invoice-inbox-review-left">
            {id && (
              <InvoiceInboxReviewViewer
                key={id}
                documentId={id}
                fileName={headerDocument.fileName}
                token={token}
                apiBaseUrl={apiBaseUrl}
                data-testid="InvoiceInboxReviewViewer__drawer" />
            )}
          </div>
          <div className={FORM_PANE_CLASS} data-testid="invoice-inbox-review-right">
            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-5 pb-6 pt-[18px]" data-testid="invoice-inbox-review-scroll">
              {loading && !review && <FormSkeleton data-testid="FormSkeleton__drawer" />}
              {!loading && !review && (errorKey || errorText) && (
                <ReviewError
                  errorKey={errorKey}
                  errorText={errorText}
                  onRetry={reload}
                  data-testid="ReviewError__drawer" />
              )}
              {review && (
                <InvoiceInboxReviewForm
                  key={review.id}
                  review={review}
                  currency={currency}
                  readOnly={locked}
                  locked={locked}
                  settled={locked}
                  editor={editor}
                  apiBaseUrl={apiBaseUrl}
                  data-testid="InvoiceInboxReviewForm__drawer" />
              )}
              {nav.advancing && (
                <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground" data-testid="invoice-inbox-review-advancing">
                  <CircleNotchIcon className="h-3.5 w-3.5 animate-spin" aria-hidden="true" data-testid="Loader2__review-advancing" />
                  {ui('invoiceInboxReviewLoadingNext')}
                </p>
              )}
            </div>
            {review && (
              <InvoiceInboxReviewFooter
                review={review}
                locked={locked}
                data-testid="InvoiceInboxReviewFooter__drawer" />
            )}
          </div>
        </div>
        <InvoiceInboxConfirmDialog
          variant="single"
          vendorName={confirmVendorName}
          open={confirmOpen}
          rows={confirmRows}
          running={editor.confirming}
          onConfirm={confirm}
          onClose={() => setConfirmationId(null)}
          data-testid="InvoiceInboxConfirmDialog__review" />
        </DialogPrimitive.Content>
      </SheetPortal>
    </Sheet>
  );
}
