import { ArrowsClockwiseIcon, CheckIcon, ClipboardTextIcon, TrashIcon } from '@phosphor-icons/react';
import SelectionToolbar from '@/components/contract-ui/SelectionToolbar.jsx';
import { useUI } from '@/i18n';

const BAR_BUTTON_CLASS = 'inline-flex items-center gap-1.5 rounded-md px-3 py-[7px] text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50';

function DisabledBarButton({ label, icon: Icon, testId, title }) {
  return (
    // A disabled button gets no pointer events, so the "coming soon" tooltip lives on the wrapper.
    <span title={title} className="inline-flex">
      <button
        type="button"
        disabled
        className={BAR_BUTTON_CLASS}
        style={{ color: 'hsl(var(--floating-toolbar-fg))' }}
        data-testid={testId}
      >
        <Icon className="h-3.5 w-3.5" aria-hidden="true" data-testid="Icon__ba835b" />
        {label}
      </button>
    </span>
  );
}

/** Discard of the selected rows: disabled while a discard batch runs (no double submit). */
function DiscardBarButton({ label, onDiscard, discarding }) {
  return (
    <button
      type="button"
      disabled={discarding}
      onClick={onDiscard}
      className={BAR_BUTTON_CLASS}
      style={{ color: 'hsl(var(--floating-toolbar-fg))' }}
      data-testid="invoice-inbox-bulk-discard"
    >
      <TrashIcon className="h-3.5 w-3.5" aria-hidden="true" data-testid="Trash2__ba835b" />
      {label}
    </button>
  );
}

/**
 * Reprocess of the selected rows (ETP-6361): enabled while at least one selected row can be reprocessed and
 * no more than the request limit are (`disabled` / `title` say which). The title explains a disabled button.
 */
function ReprocessBarButton({ label, onReprocess, disabled, title }) {
  return (
    <span title={title} className="inline-flex">
      <button
        type="button"
        disabled={disabled}
        onClick={onReprocess}
        className={BAR_BUTTON_CLASS}
        style={{ color: 'hsl(var(--floating-toolbar-fg))' }}
        data-testid="invoice-inbox-bulk-reprocess"
      >
        <ArrowsClockwiseIcon className="h-3.5 w-3.5" aria-hidden="true" data-testid="RefreshCw__ba835b" />
        {label}
      </button>
    </span>
  );
}

/**
 * Confirm of the selected rows (ETP-6051): enabled only while at least one selected row can be
 * confirmed (`canConfirm`) and no discard or confirm run is in flight.
 */
function ConfirmBarButton({ label, onConfirm, disabled, title }) {
  return (
    <span title={title} className="inline-flex">
      <button
        type="button"
        disabled={disabled}
        onClick={onConfirm}
        className={BAR_BUTTON_CLASS}
        style={{ color: 'hsl(var(--floating-toolbar-fg))' }}
        data-testid="invoice-inbox-bulk-confirm"
      >
        <CheckIcon className="h-3.5 w-3.5" aria-hidden="true" data-testid="Check__ba835b" />
        {label}
      </button>
    </span>
  );
}

/**
 * ETP-6049 / ETP-6051 / ETP-6361 — the batch bar of the inbox. Reprocess, Discard and Confirm open their
 * confirmation for the selected rows (`onReprocess`, `onDiscard`, `onConfirm`); Confirm needs at least one
 * confirmable row (`canConfirm`) and is disabled while a run is in flight; Reprocess needs at least one
 * reprocessable row and at most `reprocessMax` of them (`reprocessCount`). "Mark for review" is shown
 * DISABLED ("coming soon"): its logic belongs to a later story. Order, as in the design: Mark for
 * review, Reprocess, Discard, Confirm.
 */
export default function InvoiceInboxSelectionBar({
  count, onClear, onDiscard, discarding = false, onConfirm, canConfirm = false, confirming = false,
  onReprocess = null, reprocessCount = 0, reprocessMax = 20, reprocessing = false,
}) {
  const ui = useUI();
  const tooMany = reprocessCount > reprocessMax;
  let reprocessTitle;
  if (reprocessCount === 0) reprocessTitle = ui('invoiceInboxReprocessNoneReprocessable');
  else if (tooMany) reprocessTitle = ui('invoiceInboxReprocessLimit', { max: reprocessMax });
  return (
    <SelectionToolbar
      visible={count > 0}
      onClose={onClear}
      closeTitle={ui('invoiceInboxClearSelection')}
      data-testid="invoice-inbox-selection-bar"
    >
      <span role="status" className="text-sm font-medium" data-testid="invoice-inbox-selection-count">
        {ui(count === 1 ? 'invoiceInboxSelectedOne' : 'invoiceInboxSelectedMany', { count })}
      </span>
      <span className="inline-flex items-center gap-1">
        <DisabledBarButton
          label={ui('invoiceInboxBulkMarkReview')}
          icon={ClipboardTextIcon}
          title={ui('comingSoon')}
          testId="invoice-inbox-bulk-mark-review"
          data-testid="DisabledBarButton__mr7c21" />
        {onReprocess && (
          <ReprocessBarButton
            label={ui('invoiceInboxBulkReprocess')}
            onReprocess={onReprocess}
            disabled={reprocessCount === 0 || tooMany || reprocessing || discarding || confirming}
            title={reprocessTitle}
            data-testid="ReprocessBarButton__ba835b" />
        )}
        <DiscardBarButton
          label={ui('invoiceInboxBulkDiscard')}
          onDiscard={onDiscard}
          discarding={discarding || confirming || reprocessing}
          data-testid="DiscardBarButton__ba835b" />
        <ConfirmBarButton
          label={ui('invoiceInboxBulkConfirm')}
          onConfirm={onConfirm}
          disabled={!canConfirm || confirming || discarding || reprocessing}
          title={canConfirm ? undefined : ui('invoiceInboxConfirmNoneConfirmable')}
          data-testid="ConfirmBarButton__ba835b" />
      </span>
    </SelectionToolbar>
  );
}
