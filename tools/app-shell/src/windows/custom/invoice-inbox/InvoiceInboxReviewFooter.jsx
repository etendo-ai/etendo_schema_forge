import { useUI } from '@/i18n';
import { STATUS } from './invoiceInboxFilters.js';
import { pendingCount } from './invoiceInboxReviewModel.js';

/** The pending counter, or "Revisada por ti" (a READY document with nothing pending). */
function CounterText({ pending }) {
  const ui = useUI();
  if (pending > 0) {
    return (
      <span className="min-w-[120px] flex-1 truncate text-right text-xs font-medium text-destructive" role="status" data-testid="invoice-inbox-review-pending">
        {ui(pending === 1 ? 'invoiceInboxReviewPendingOne' : 'invoiceInboxReviewPendingMany', { count: pending })}
      </span>
    );
  }
  return (
    <span className="min-w-[120px] flex-1 truncate text-right text-xs font-medium text-muted-foreground" role="status" data-testid="invoice-inbox-review-reviewed">
      {ui('invoiceInboxReviewReviewedByYou')}
    </span>
  );
}

/**
 * ETP-6050 F8 — the fixed footer of the review panel: the "{n} obligatorios pendientes" counter from
 * `validation.missing` (destructive while pending), or "Revisada por ti" as muted text on a READY document.
 *
 * ETP-6361: the action buttons are NOT here any more. "Confirmar factura" and "Marcar como revisada" moved to the
 * header, and so did the icon-only Descartar (next to "Reprocesar"): see `InvoiceInboxReviewHeader`. The footer
 * renders nothing when it has nothing to show: a confirmed or discarded document, a `locked` one (`editable: false`)
 * and a document with no pending field that is not READY.
 *
 * @param {{review: object, locked?: boolean}} props
 */
export default function InvoiceInboxReviewFooter({ review, locked = false }) {
  if (review.status === STATUS.CONFIRMED || review.status === STATUS.DISCARDED || locked) return null;
  const ready = review.status === STATUS.READY;
  const pending = pendingCount(review.document);
  if (pending === 0 && !ready) return null;
  // `pr-[76px]`: the app's floating chat bubble (about 48px, bottom right) must never cover the counter, which sits at the right edge.
  return (
    <footer
      className="flex flex-none flex-wrap items-center gap-2 border-t border-border py-3 pl-5 pr-[76px]"
      data-testid="invoice-inbox-review-footer">
      <CounterText pending={pending} data-testid="CounterText__review" />
    </footer>
  );
}
