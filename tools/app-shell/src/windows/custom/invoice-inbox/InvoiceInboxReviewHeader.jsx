import {
  ArrowsClockwiseIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CheckIcon,
  CircleNotchIcon,
  EyeIcon,
  FileTextIcon,
  ImageIcon,
  TrashIcon,
  XIcon,
} from '@phosphor-icons/react';
import { useLocaleSwitch, useUI } from '@/i18n';
import { Button } from '@/components/ui/button';
import { SheetClose, SheetTitle } from '@/components/ui/sheet';
import { StatusTag } from '@/components/ui/status-tag';
import { formatReceived } from './InvoiceInboxCells.jsx';
import { statusLabelKey, STATUS_TONES } from './invoiceInboxMessages.js';
import { isImageFileName } from './invoiceInboxUploadPolicy.js';
import { isSelectableRow, STATUS } from './invoiceInboxFilters.js';
import { canConfirm, canMarkReviewed, isConfirmRetry } from './invoiceInboxReviewModel.js';

/** The header actions never wrap their label; under 1100px they collapse to the icon (the label stays for assistive tech). */
const ACTION_CLASS = 'flex-none whitespace-nowrap max-[1100px]:w-8 max-[1100px]:px-0';
const ACTION_LABEL_CLASS = 'max-[1100px]:sr-only';

function IconButton({ label, onClick, disabled, testId, variant = 'outline', children }) {
  return (
    <Button
      type="button"
      variant={variant}
      size="icon"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="h-8 w-8 flex-none"
      data-testid={testId}>
      {children}
    </Button>
  );
}

/** A disabled action with its "coming soon" tooltip on the wrapper (a disabled button gets no pointer events). */
function SoonButton({ label, icon: Icon, variant, testId }) {
  const ui = useUI();
  return (
    <span title={ui('comingSoon')} className="inline-flex flex-none" data-testid={`${testId}-wrapper`}>
      <Button type="button" variant={variant} size="sm" disabled className={ACTION_CLASS} data-testid={testId}>
        <Icon className="h-4 w-4" aria-hidden="true" data-testid={`Icon__${testId}`} />
        <span className={ACTION_LABEL_CLASS}>{label}</span>
      </Button>
    </span>
  );
}

/**
 * ETP-6361 — the review actions on the right of the header, left to right: "Confirmar factura" (primary),
 * "Marcar como revisada" (outline), "Reprocesar" (outline) and Descartar (icon, destructive), then the close X.
 * "Confirmar" and "Marcar" moved here from the footer with the same rules: none on a confirmed or discarded
 * document, while the review has not arrived (`review` null) or on a `locked` one (`editable: false`); "Marcar como
 * revisada" is hidden on a READY document; without `onConfirm` / `onMarkReviewed` the button is the disabled
 * "Próximamente" one. A save in flight never disables them (the click handlers `flush` first). "Reprocesar" shows
 * while the document can be reprocessed (`isSelectableRow`) and the page gave an `onReprocess`. Descartar (also moved
 * from the footer) shows once the review arrived, while the document can be discarded, locked or not. Under 1100px
 * the labelled buttons collapse to the icon (the label stays as the accessible name and the tooltip) so the title
 * keeps its room; Reprocesar goes under 480px (a phone has no room for it).
 */
function ReviewActions({
  document, review, locked, onConfirm, onMarkReviewed, onReprocess, reprocessDisabled, onDiscard, marking, confirming, discarding,
}) {
  const ui = useUI();
  const settled = !review || review.status === STATUS.CONFIRMED || review.status === STATUS.DISCARDED;
  const showMain = !settled && !locked;
  const ready = review?.status === STATUS.READY;
  const showReprocess = Boolean(onReprocess) && isSelectableRow(document);
  const showDiscard = !settled && Boolean(onDiscard) && isSelectableRow({ status: review.status });
  if (!showMain && !showReprocess && !showDiscard) return null;
  const confirmLabel = ui(review && isConfirmRetry(review) ? 'invoiceInboxReviewRetryConfirm' : 'invoiceInboxReviewConfirm');
  const markLabel = ui('invoiceInboxReviewMarkReviewed');
  const reprocessLabel = ui('invoiceInboxBulkReprocess');
  const discardLabel = ui('invoiceInboxBulkDiscard');
  return (
    <div className="flex flex-none items-center gap-2" data-testid="invoice-inbox-review-header-actions">
      {showMain && !onConfirm && (
        <SoonButton label={ui('invoiceInboxReviewConfirm')} icon={CheckIcon} variant="default" testId="invoice-inbox-review-confirm" data-testid="SoonButton__822e07" />
      )}
      {showMain && onConfirm && (
        <Button
          type="button"
          variant="default"
          size="sm"
          disabled={!canConfirm(review) || marking || confirming || discarding}
          onClick={onConfirm}
          aria-label={confirmLabel}
          title={confirmLabel}
          className={ACTION_CLASS}
          data-testid="invoice-inbox-review-confirm">
          {confirming
            ? <CircleNotchIcon className="h-4 w-4 animate-spin" aria-hidden="true" data-testid="Loader2__review-confirming" />
            : <CheckIcon className="h-4 w-4" aria-hidden="true" data-testid="Check__review-confirm" />}
          <span className={ACTION_LABEL_CLASS}>{confirmLabel}</span>
        </Button>
      )}
      {showMain && !ready && !onMarkReviewed && (
        <SoonButton label={markLabel} icon={EyeIcon} variant="outline" testId="invoice-inbox-review-mark-reviewed" data-testid="SoonButton__822e07" />
      )}
      {showMain && !ready && onMarkReviewed && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!canMarkReviewed(review) || marking || confirming}
          onClick={onMarkReviewed}
          aria-label={markLabel}
          title={markLabel}
          className={ACTION_CLASS}
          data-testid="invoice-inbox-review-mark-reviewed">
          {marking
            ? <CircleNotchIcon className="h-4 w-4 animate-spin" aria-hidden="true" data-testid="Loader2__review-marking" />
            : <EyeIcon className="h-4 w-4" aria-hidden="true" data-testid="Eye__review-mark-reviewed" />}
          <span className={ACTION_LABEL_CLASS}>{markLabel}</span>
        </Button>
      )}
      {showReprocess && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={reprocessDisabled}
          onClick={onReprocess}
          aria-label={reprocessLabel}
          title={ui('invoiceInboxReprocessHeaderTitle')}
          className={`${ACTION_CLASS} max-[480px]:hidden`}
          data-testid="invoice-inbox-review-reprocess">
          <ArrowsClockwiseIcon className="h-4 w-4" aria-hidden="true" data-testid="RefreshCw__review-header" />
          <span className={ACTION_LABEL_CLASS}>{reprocessLabel}</span>
        </Button>
      )}
      {showDiscard && (
        <Button
          type="button"
          variant="outline"
          size="icon"
          disabled={discarding || confirming}
          onClick={onDiscard}
          aria-label={discardLabel}
          title={discardLabel}
          className="h-8 w-8 flex-none border-destructive/30 bg-[var(--status-destructive-bg)] text-destructive hover:bg-[var(--status-destructive-bg)] hover:text-destructive"
          data-testid="invoice-inbox-review-discard">
          <TrashIcon className="h-4 w-4" aria-hidden="true" data-testid="Trash2__review-discard" />
        </Button>
      )}
    </div>
  );
}

/** "Correo de {sender} · {date time}" for e-mail, "Carga manual · {date time}" for uploads. */
function originLine(document, ui, received) {
  const origin = document.source === 'EMAIL'
    ? ui('invoiceInboxReviewFromEmail', { sender: document.sender ?? '' })
    : ui('invoiceInboxReviewManualUpload');
  return received ? `${origin} · ${received}` : origin;
}

/**
 * ETP-6050 F3 — the drawer header (60px): the file-type icon, the file name (the dialog title), previous / next
 * (ETP-6361: right after the name, the status tag and the origin line under it), the status tag, the origin line
 * and the reception date/time (in the viewer's zone), a save-status slot (`aria-live` so "Guardando… /
 * Guardado" is announced), the review actions (see `ReviewActions`) and the close X (the Sheet's own absolute close
 * button is not drawn: this one sits in the row). The "{n} de {total}" position counter was removed (ETP-6361).
 *
 * `document` is the answer of the review read when it has arrived, else the list row: the header
 * never waits for the read.
 *
 * ETP-6361: `review` is the answer of the review read (null while it has not arrived: no confirm / mark / discard
 * then); `locked`, `onConfirm`, `onMarkReviewed`, `onReprocess`, `onDiscard`, `marking`, `confirming` and `discarding`
 * drive the buttons as they drove the footer's and the old header's; `reprocessDisabled` blocks Reprocesar while a
 * confirm or another run is in flight.
 *
 * @param {{document: {fileName?: string, status?: string, source?: string, sender?: string,
 *   created?: string}, canPrev: boolean, canNext: boolean,
 *   onPrev: () => void, onNext: () => void, saveStatus?: import('react').ReactNode,
 *   onReprocess?: (() => void)|null, reprocessDisabled?: boolean, review?: object|null, locked?: boolean,
 *   onConfirm?: (() => void)|null, onMarkReviewed?: (() => void)|null, onDiscard?: (() => void)|null,
 *   marking?: boolean, confirming?: boolean, discarding?: boolean}} props
 */
export default function InvoiceInboxReviewHeader({
  document, canPrev, canNext, onPrev, onNext, saveStatus = null, onReprocess = null, reprocessDisabled = false,
  review = null, locked = false, onConfirm = null, onMarkReviewed = null, onDiscard = null, marking = false, confirming = false, discarding = false,
}) {
  const ui = useUI();
  const { locale } = useLocaleSwitch();
  const statusKey = statusLabelKey(document.status);
  const FileIcon = isImageFileName(document.fileName) ? ImageIcon : FileTextIcon;
  return (
    <header
      className="flex h-[60px] flex-none items-center gap-3 border-b border-border pl-5 pr-4 max-[480px]:gap-2 max-[480px]:pl-3 max-[480px]:pr-2"
      data-testid="invoice-inbox-review-header">
      <FileIcon className="h-[18px] w-[18px] flex-none text-muted-foreground max-[480px]:hidden" aria-hidden="true" data-testid="FileIcon__review-header" />
      <div className="min-w-0 shrink">
        {/* Under 480px (a phone: the drawer is the whole viewport) the tag wraps under the name, and the origin line and the file icon go: there is no room for them next to prev / next and the actions. */}
        <div className="flex items-center gap-2.5 max-[480px]:flex-wrap max-[480px]:gap-y-0.5">
          <SheetTitle className="min-w-0 truncate text-[17px] font-bold leading-tight tracking-tight max-[480px]:basis-full" title={document.fileName ?? ''} data-testid="invoice-inbox-review-title">
            {document.fileName ?? ''}
          </SheetTitle>
          {document.status && (
            <span className="inline-flex flex-none" data-testid="invoice-inbox-review-status">
              <StatusTag
                tone={STATUS_TONES[document.status] ?? 'neutral'}
                label={statusKey ? ui(statusKey) : document.status}
                data-testid="StatusTag__review-header" />
            </span>
          )}
        </div>
        <p className="truncate text-xs leading-snug text-muted-foreground max-[480px]:hidden" data-testid="invoice-inbox-review-origin">
          {originLine(document, ui, formatReceived(document.created, locale))}
        </p>
      </div>
      <IconButton
        label={ui('invoiceInboxReviewPrevious')}
        onClick={onPrev}
        disabled={!canPrev}
        testId="invoice-inbox-review-prev"
        data-testid="IconButton__abf2a4">
        <CaretLeftIcon className="h-4 w-4" aria-hidden="true" data-testid="ChevronLeft__review-header" />
      </IconButton>
      <IconButton
        label={ui('next')}
        onClick={onNext}
        disabled={!canNext}
        testId="invoice-inbox-review-next"
        data-testid="IconButton__abf2a4">
        <CaretRightIcon className="h-4 w-4" aria-hidden="true" data-testid="ChevronRight__review-header" />
      </IconButton>
      <span className="flex-1" />
      <span
        className="min-h-4 min-w-0 max-w-[40%] shrink overflow-hidden whitespace-nowrap text-xs font-medium text-muted-foreground max-[480px]:max-w-[88px]"
        aria-live="polite"
        data-testid="invoice-inbox-review-save-status">
        {saveStatus}
      </span>
      <ReviewActions
        document={document}
        review={review}
        locked={locked}
        onConfirm={onConfirm}
        onMarkReviewed={onMarkReviewed}
        onReprocess={onReprocess}
        reprocessDisabled={reprocessDisabled}
        onDiscard={onDiscard}
        marking={marking}
        confirming={confirming}
        discarding={discarding}
        data-testid="ReviewActions__review-header" />
      <SheetClose asChild data-testid="SheetClose__review-header">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={ui('close')}
          title={ui('close')}
          className="h-8 w-8 flex-none"
          data-testid="invoice-inbox-review-close">
          <XIcon className="h-4 w-4" aria-hidden="true" data-testid="X__review-header" />
        </Button>
      </SheetClose>
    </header>
  );
}
