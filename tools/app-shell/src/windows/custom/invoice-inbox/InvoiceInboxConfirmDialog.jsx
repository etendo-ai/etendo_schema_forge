import { useMemo, useRef } from 'react';
import { CheckCircleIcon, CircleNotchIcon, WarningIcon } from '@phosphor-icons/react';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog.jsx';
import { Button } from '@/components/ui/button.jsx';
import { InfoBanner } from '@/components/InfoBanner.jsx';
import { useUI } from '@/i18n';
import { useCurrency } from '@/hooks/useCurrency';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { summarizeConfirm } from './invoiceInboxConfirmModel.js';
import { PopupCloseButton } from '@/components/contract-ui/PopupButton.jsx';

/** Radix dismissal events (Escape, click outside) are cancelled outright while the batch runs. */
function preventWhile(locked) {
  return locked ? (event) => event.preventDefault() : undefined;
}

/**
 * The only note the batch popup keeps: how many selected documents cannot be confirmed and are skipped. It is the
 * same warning banner the Sales Order confirm popup uses (shared `InfoBanner`, warning tone, left accent bar,
 * triangle icon, left-aligned text).
 */
function SkippedNote({ skipped, ui }) {
  if (skipped <= 0) return null;
  return (
    <InfoBanner
      tone="warning"
      icon={WarningIcon}
      dismissible={false}
      role="status"
      className="mt-3.5"
      data-testid="invoice-inbox-confirm-skipped"
    >
      {ui(skipped === 1 ? 'invoiceInboxConfirmSkippedOne' : 'invoiceInboxConfirmSkippedMany', { count: skipped })}
    </InfoBanner>
  );
}

/**
 * The "Resumen de la factura" block of the single variant (design): a muted container with its title row and,
 * under it, a white bordered card with two equal cells (vendor, total) split by a vertical divider. The vendor
 * name wraps (never an ellipsis) and the cell grows with it.
 */
function SingleSummary({ ui, vendorName, total }) {
  return (
    <section className="mt-3.5 rounded-xl bg-muted p-1" data-testid="invoice-inbox-confirm-single-summary">
      <h3 className="flex min-h-[38px] items-center px-3 text-sm font-medium" data-testid="invoice-inbox-confirm-single-summary-title">{ui('invoiceInboxConfirmSingleSummary')}</h3>
      <dl className="grid min-h-[62px] grid-cols-2 divide-x divide-border rounded-lg border border-border bg-card shadow-sm">
        <div className="flex min-w-0 flex-col justify-center gap-0.5 px-6 py-3 max-[480px]:px-4" data-testid="invoice-inbox-confirm-single-vendor">
          <dt className="text-xs text-muted-foreground">{ui('invoiceInboxConfirmSingleVendor')}</dt>
          <dd className="break-words text-sm font-semibold" data-testid="invoice-inbox-confirm-single-vendor-value">{vendorName || '—'}</dd>
        </div>
        <div className="flex min-w-0 flex-col justify-center gap-0.5 px-6 py-3 max-[480px]:px-4" data-testid="invoice-inbox-confirm-single-total">
          <dt className="text-xs text-muted-foreground">{ui('invoiceInboxConfirmSingleTotal')}</dt>
          <dd className="break-words text-sm font-semibold tabular-nums" data-testid="invoice-inbox-confirm-single-total-value">{total || '—'}</dd>
        </div>
      </dl>
    </section>
  );
}

/**
 * The title block shared by both modes (ETP-6361, the design): a light green circle with a check-in-circle, the title and
 * the body text (a fixed text for one document, "Confirmando n de m…" while a batch runs, the preview's loading / failed text).
 */
function ConfirmHeader({ title, body }) {
  // `space-y-0` zeroes the margin-top of every child with a selector that beats `mt-*`: spacing inside this header is padding.
  return (
    <DialogHeader className="items-center space-y-0 text-center sm:text-center" data-testid="DialogHeader__invoice-inbox-confirm">
      <span
        className="flex h-[52px] w-[52px] flex-none items-center justify-center rounded-full bg-status-success text-status-success-foreground"
        data-testid="invoice-inbox-confirm-single-icon">
        <CheckCircleIcon className="h-[26px] w-[26px]" weight="regular" aria-hidden="true" data-testid="Check__invoice-inbox-confirm-single" />
      </span>
      <DialogTitle className="mt-3 text-xl font-semibold leading-tight" data-testid="invoice-inbox-confirm-dialog-title">{title}</DialogTitle>
      {body && <DialogDescription className="pt-3.5 text-sm text-foreground/80" aria-live="polite" data-testid="invoice-inbox-confirm-dialog-body">{body}</DialogDescription>}
    </DialogHeader>
  );
}

/** One document reads like the single popup; several name their count. */
function dialogTitle(ui, count, skipped) {
  if (count === 0 && skipped > 0) return ui('invoiceInboxConfirmBatchTitleNone');
  return count === 1 ? ui('invoiceInboxConfirmSingleTitle') : ui('invoiceInboxConfirmBatchTitleMany', { count });
}

function confirmTitle({ single, previewReady, ui, count, skipped }) {
  if (single) return ui('invoiceInboxConfirmSingleTitle');
  return previewReady ? dialogTitle(ui, count, skipped) : ui('invoiceInboxConfirmPreviewTitle');
}

function bodyText(ui, count, progress, skipped) {
  if (progress) return ui('invoiceInboxConfirmInProgress', { done: progress.done, total: progress.total });
  // Nothing confirmable: nothing would be registered, so the usual body would mislead (the skipped banner says why).
  if (count === 0 && skipped > 0) return null;
  return ui(count === 1 ? 'invoiceInboxConfirmSingleBody' : 'invoiceInboxConfirmBatchBodyMany');
}

/**
 * ETP-6051 — confirmation of "Confirm" in the Invoice Inbox batch bar, and (ETP-6361, `variant="single"`) of "Confirmar
 * factura" in the review panel. ONE layout (the design's 660px popup: a green check circle, the title, the body, the
 * pill buttons "Cancelar" / "Confirmar", `InvoiceInboxDiscardDialog`'s busy lock), two contents:
 *
 *  - batch (default, the selection bar): "¿Confirmar {n} facturas?" ("¿Confirmar factura?" for one), "Los documentos se
 *    registrarán en Etendo con los datos y las asociaciones que has revisado." ("La factura se registrará…" for one), NO
 *    amounts, vendors or notes about new products, payment terms or total mismatches. The one note kept: "se omitirán N
 *    documentos seleccionados…" when some selected documents cannot be confirmed (the confirmable rows are `n`). The
 *    button always reads "Confirmar" (a spinner and "Confirmando…" while it runs, "Reintentar" when the preview failed).
 *    While `preview` is loading or failed the body says so (retry through `onRetryPreview`).
 *  - single (the review panel): the same header with "¿Confirmar factura?" and the fixed text, a "Resumen de la factura"
 *    card with the vendor (`vendorName`) and the total, and the button reads "Confirmar factura". No preview, no progress.
 *
 * Opens with the focus on Cancel. While `running`: `aria-busy`, both buttons disabled, the corner X
 * hidden, Escape and clicks outside ignored, a spinner on Confirm and the `progress` ("Confirmando 3
 * de 10…") as the body; the dialog stays open until the caller closes it after the run.
 *
 * ETP-6615: `onActivity` (optional) is called on every click, key, wheel and scroll inside the dialog (capture
 * phase, portaled children included); the batch confirm's time clock listens to it.
 *
 * @param {{ open: boolean, rows: object[], running?: boolean,
 *   progress?: {done: number, total: number}|null, preview?: 'loading'|'failed'|null, onRetryPreview?: () => void,
 *   onConfirm: () => void, onClose: () => void, onActivity?: () => void,
 *   variant?: 'batch'|'single', vendorName?: string }} props
 */
function previewPendingKey(previewLoading) {
  return previewLoading ? 'invoiceInboxConfirmPreviewLoading' : 'invoiceInboxConfirmPreviewFailed';
}

function confirmBodyText({ single, previewReady, previewLoading, ui, count, bodyProgress, skipped }) {
  if (single) return ui('invoiceInboxConfirmSingleBody');
  if (previewReady) return bodyText(ui, count, bodyProgress, skipped);
  return ui(previewPendingKey(previewLoading));
}

function confirmButtonLabel({ single, previewFailed, running, ui }) {
  if (single) return ui(running ? 'invoiceInboxConfirming' : 'invoiceInboxReviewConfirm');
  return ui(confirmButtonKey({ previewFailed, running }));
}

function confirmButtonKey({ previewFailed, running }) {
  if (previewFailed) return 'retry';
  return running ? 'invoiceInboxConfirming' : 'invoiceInboxBulkConfirm';
}

/** The design's 660px popup (with a viewport margin), 16px radius, white surface, 28px side padding; the busy lock hides the corner X. */
const DIALOG_CLASS = 'flex w-[calc(100%-2rem)] max-w-[660px] flex-col gap-0 rounded-2xl bg-card px-7 pb-5 pt-6 sm:rounded-2xl max-[480px]:px-5';

/** Pill buttons (40px high, content-sized: not stretched). */
const PILL_BUTTON_CLASS = 'h-10 rounded-full px-6 text-sm font-medium';
/** Cancel's outline: the design draws a clearly visible grey 1px border (the default outline token is too faint). */
const PILL_CANCEL_CLASS = `${PILL_BUTTON_CLASS} border-[hsl(218_14%_85%)] dark:border-input`;

export default function InvoiceInboxConfirmDialog({
  open, rows, running = false, progress = null, preview = null, onRetryPreview, onConfirm, onClose, onActivity = null,
  variant = 'batch', vendorName = '',
}) {
  const ui = useUI();
  const orgCurrency = useCurrency();
  const cancelRef = useRef(null);
  const lock = preventWhile(running);
  const summary = useMemo(() => summarizeConfirm(rows, orgCurrency), [rows, orgCurrency]);
  const count = summary.confirmable.length;
  const previewLoading = preview === 'loading';
  const previewFailed = preview === 'failed';
  const previewReady = !previewLoading && !previewFailed;
  const focusCancel = (event) => {
    event.preventDefault();
    cancelRef.current?.focus();
  };

  const bodyProgress = running ? progress : null;
  const single = variant === 'single';
  const singleTotal = summary.totals[0] ? formatCurrency(summary.totals[0].currency, summary.totals[0].amount) : '';

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => { if (!next && !running) onClose?.(); }}
      data-testid="Dialog__invoice-inbox-confirm">
      <DialogContent
        className={DIALOG_CLASS}
        hideClose
        aria-busy={running || previewLoading || undefined}
        onOpenAutoFocus={focusCancel}
        onEscapeKeyDown={lock}
        onPointerDownOutside={lock}
        onInteractOutside={lock}
        onPointerDownCapture={onActivity ?? undefined}
        onKeyDownCapture={onActivity ?? undefined}
        onWheelCapture={onActivity ?? undefined}
        onScrollCapture={onActivity ?? undefined}
        data-testid="invoice-inbox-confirm-dialog">
        {!running && <PopupCloseButton onClick={onClose} data-testid="invoice-inbox-confirm-dialog-close" />}
        <ConfirmHeader
          title={confirmTitle({ single, previewReady, ui, count, skipped: summary.skipped })}
          body={confirmBodyText({ single, previewReady, previewLoading, ui, count, bodyProgress, skipped: summary.skipped })}
          data-testid="ConfirmHeader__invoice-inbox-confirm" />
        {single && <SingleSummary ui={ui} vendorName={vendorName} total={singleTotal} data-testid="SingleSummary__invoice-inbox-confirm" />}
        {!single && previewReady && <SkippedNote skipped={summary.skipped} ui={ui} data-testid="SkippedNote__invoice-inbox-confirm" />}
        <DialogFooter className="mt-5 flex-row flex-wrap items-center justify-between gap-2 sm:justify-between sm:space-x-0" data-testid="DialogFooter__invoice-inbox-confirm">
          <Button
            ref={cancelRef}
            type="button"
            variant="outline"
            size="sm"
            className={PILL_CANCEL_CLASS}
            disabled={running}
            onClick={onClose}
            data-testid="invoice-inbox-confirm-cancel">
            {ui('cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            className={PILL_BUTTON_CLASS}
            disabled={running || previewLoading || (previewReady && count === 0)}
            onClick={previewFailed ? onRetryPreview : onConfirm}
            data-testid="invoice-inbox-confirm-confirm">
            {running
              ? <CircleNotchIcon
                  aria-hidden="true"
                  className="!size-3.5 animate-spin [animation-duration:0.8s]"
                  data-testid="invoice-inbox-confirm-spinner" />
              : null}
            {confirmButtonLabel({ single, previewFailed, running, ui })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
