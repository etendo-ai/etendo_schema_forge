import {
  ArrowClockwiseIcon,
  CheckIcon,
  FileTextIcon,
  ImageIcon,
  WarningCircleIcon,
  XIcon,
} from '@phosphor-icons/react';
import { TruncatedText } from '@/components/ui/truncated-text';
import { useLocaleSwitch, useUI } from '@/i18n';
import { formatFileSize, isImageFileName } from './invoiceInboxUploadPolicy.js';
import {
  ITEM_ACCEPTED, ITEM_QUEUED, ITEM_REJECTED, ITEM_UNCONFIRMED, ITEM_UPLOADING,
} from './useInvoiceInboxUpload.js';

const RING_RADIUS = 8;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/** The message under a file: queued, sending, delivered, unconfirmed, or the refusal reason. */
export function itemMessage(item, ui) {
  if (item.status === ITEM_REJECTED || item.status === ITEM_UNCONFIRMED) return item.reasonText ?? ui(item.reasonKey);
  if (item.status === ITEM_ACCEPTED) return ui('invoiceInboxUploadDelivered');
  if (item.status === ITEM_QUEUED) return ui('invoiceInboxUploadQueued');
  return ui('invoiceInboxUploadSending');
}

/**
 * Progress ring: determinate (the share of the file the browser has sent) or, while no progress is known
 * (`percent` null: no event yet, an older core, a total the browser cannot compute), a spinning arc with no number.
 */
// One card is ~42 px (py-2 + a 13 px name line + borders); 3 rows + 2 gap-2 (16) + the list's p-2 (16) = 158 px.
const LIST_SCROLL_CLASS = 'max-h-[158px] overflow-y-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';

function ProgressRing({ percent, index, label }) {
  const known = typeof percent === 'number';
  const value = known ? Math.max(0, Math.min(100, percent)) : 25;
  return (
    <svg
      viewBox="0 0 20 20"
      className={`h-5 w-5 flex-none text-primary ${known ? '-rotate-90' : 'animate-spin'}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      {...(known ? { 'aria-valuenow': value } : {})}
      data-indeterminate={known ? 'false' : 'true'}
      data-testid={`invoice-inbox-upload-item-ring-${index}`}
    >
      <circle cx="10" cy="10" r={RING_RADIUS} fill="none" strokeWidth="2.5" className="stroke-muted" />
      <circle
        cx="10"
        cy="10"
        r={RING_RADIUS}
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        stroke="currentColor"
        strokeDasharray={RING_LENGTH}
        strokeDashoffset={RING_LENGTH * (1 - value / 100)}
      />
    </svg>
  );
}

const CHIP = 'inline-flex flex-none items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium';

/** The card's X: cancels a queued or in-flight file, dismisses a finished (failed) one. */
function RemoveButton({ item, index, onRemove }) {
  const ui = useUI();
  const inFlight = item.status === ITEM_QUEUED || item.status === ITEM_UPLOADING;
  const label = ui(inFlight ? 'invoiceInboxUploadCancelFile' : 'invoiceInboxUploadDismissFile', { name: item.name });
  return (
    <button
      type="button"
      onClick={() => onRemove?.(item.key)}
      aria-label={label}
      title={label}
      className="flex h-6 w-6 flex-none items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
      data-testid={`invoice-inbox-upload-item-remove-${index}`}
    >
      <XIcon className="h-3.5 w-3.5" aria-hidden="true" data-testid="XIcon__fad457" />
    </button>
  );
}

/** The right side of a card, by state: queued / uploading / delivered / refused / unconfirmed. */
function ItemStatus({ item, index, onRemove, onRetry }) {
  const ui = useUI();
  const { locale } = useLocaleSwitch();
  if (item.status === ITEM_ACCEPTED) {
    return (
      <span className={`${CHIP} bg-status-success/20 text-status-success-foreground`} data-testid={`invoice-inbox-upload-item-chip-${index}`}>
        <CheckIcon className="h-3 w-3" aria-hidden="true" data-testid="CheckIcon__fad457" />
        {ui('invoiceInboxUploadChipDone')}
      </span>
    );
  }
  if (item.status === ITEM_REJECTED || item.status === ITEM_UNCONFIRMED) {
    const refused = item.status === ITEM_REJECTED;
    const tone = refused ? 'bg-destructive/10 text-destructive' : 'bg-status-warning/20 text-status-warning-foreground';
    return (
      <>
        <span className={`${CHIP} ${tone}`} data-testid={`invoice-inbox-upload-item-chip-${index}`}>
          <WarningCircleIcon
            className="h-3 w-3"
            aria-hidden="true"
            data-testid="WarningCircleIcon__fad457" />
          {ui(refused ? 'invoiceInboxUploadChipError' : 'invoiceInboxUploadChipUnconfirmed')}
        </span>
        {refused && item.retryable && (
          <button
            type="button"
            onClick={() => onRetry?.(item.key)}
            aria-label={ui('invoiceInboxUploadRetryFile', { name: item.name })}
            className="inline-flex flex-none items-center gap-1 text-xs font-medium text-foreground underline underline-offset-2 hover:text-primary"
            data-testid={`invoice-inbox-upload-item-retry-${index}`}
          >
            <ArrowClockwiseIcon
              className="h-3.5 w-3.5"
              aria-hidden="true"
              data-testid="ArrowClockwiseIcon__fad457" />
            {ui('invoiceInboxUploadRetry')}
          </button>
        )}
        <RemoveButton
          item={item}
          index={index}
          onRemove={onRemove}
          data-testid="RemoveButton__fad457" />
      </>
    );
  }
  if (item.status === ITEM_QUEUED) {
    return (
      <>
        <span className="flex-none text-xs text-muted-foreground" data-testid={`invoice-inbox-upload-item-queued-${index}`}>
          {ui('invoiceInboxUploadQueued')}
        </span>
        <RemoveButton
          item={item}
          index={index}
          onRemove={onRemove}
          data-testid="RemoveButton__fad457" />
      </>
    );
  }
  return (
    <>
      {typeof item.progress === 'number' && (
        <span className="flex-none tabular-nums text-xs text-muted-foreground" aria-hidden="true" data-testid={`invoice-inbox-upload-item-percent-${index}`}>
          {`${item.progress}%`}
        </span>
      )}
      <ProgressRing
        percent={item.progress}
        index={index}
        label={ui('invoiceInboxUploadProgressAria', { name: item.name })}
        data-testid="ProgressRing__fad457" />
      <span className="flex-none text-xs text-muted-foreground" data-testid={`invoice-inbox-upload-item-size-${index}`}>
        {formatFileSize(item.size, locale)}
      </span>
      <RemoveButton
        item={item}
        index={index}
        onRemove={onRemove}
        data-testid="RemoveButton__fad457" />
    </>
  );
}

function TrayItem({ item, index, onRemove, onRetry }) {
  const ui = useUI();
  const FileIcon = isImageFileName(item.name) ? ImageIcon : FileTextIcon;
  const hasReason = item.status === ITEM_REJECTED || item.status === ITEM_UNCONFIRMED;
  return (
    <li
      className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-lg border border-border bg-card px-3 py-2"
      data-status={item.status}
      data-testid={`invoice-inbox-upload-item-${index}`}
    >
      <FileIcon
        className="h-[18px] w-[18px] flex-none text-muted-foreground"
        aria-hidden="true"
        data-testid="FileIcon__fad457" />
      <div className="min-w-[72px] flex-1 basis-24">
        <TruncatedText
          text={item.name}
          className="text-[13px] font-medium"
          tabIndex={0}
          data-testid={`invoice-inbox-upload-item-name-${index}`} />
        {hasReason && (
          <TruncatedText
            text={itemMessage(item, ui)}
            className={`mt-0.5 text-xs ${item.status === ITEM_REJECTED ? 'text-destructive' : 'text-status-warning-foreground'}`}
            tabIndex={0}
            data-testid={`invoice-inbox-upload-item-message-${index}`} />
        )}
      </div>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-x-2.5 gap-y-1" data-testid={`invoice-inbox-upload-item-status-${index}`}>
        <ItemStatus item={item} index={index} onRemove={onRemove} onRetry={onRetry} data-testid="ItemStatus__fad457" />
      </div>
    </li>
  );
}

/** One counter chip of the panel header. */
function PanelChip({ tone, testId, children }) {
  return <span className={`${CHIP} tabular-nums`} data-tone={tone} data-testid={testId}>{children}</span>;
}

const CHIP_TONES = {
  info: 'bg-status-info/20 text-status-info-foreground',
  failed: 'bg-status-warning/20 text-status-warning-foreground',
  success: 'bg-status-success/20 text-status-success-foreground',
};

/**
 * ETP-6049 / ETP-6361 — the "Carga de facturas" panel: one card per file of the current uploads.
 *
 * Header: the title, a counter chip ("N de M cargados" while sending, "N error(es)" when a file failed,
 * "Completada" once every file is delivered) and, when finished, a close X. Each card shows the file and,
 * by state: "En cola" + X; the real percentage, a progress ring, the size and X while sending; a green
 * "Cargado" chip; a red "Error al cargar" chip with its reason, "Reintentar" (when a retry makes sense) and
 * X; an amber "Sin confirmar" chip (a session change: the document may exist). The X cancels a queued or
 * in-flight file (it leaves the queue / the request is aborted) and dismisses a failed one.
 *
 * "N" counts the delivered files; the others are read afterwards, on the server, and show as "Processing"
 * rows in the list. While files are still queued or sending, an inline notice asks not to leave the page
 * (leaving drops the queue; it does not block navigation). Names and reasons are truncated with the full
 * text in a tooltip (hover and keyboard focus). On a narrow screen (ETP-6361) the header and each card wrap: the grid
 * column is `min(340px, 100%)`, the card's status cluster drops under the name when it does not fit, and the title never breaks.
 *
 * @param {object} props
 * @param {object[]} props.items the tray items (see `useInvoiceInboxUpload`)
 * @param {boolean} props.finished every item is done
 * @param {number} [props.pending] files still queued or sending (drives the "stay" notice)
 * @param {() => void} props.onClose closes the panel (only offered once finished)
 * @param {(key: string) => void} [props.onRemove] the card's X
 * @param {(key: string) => void} [props.onRetry] the "Reintentar" link
 */
export default function InvoiceInboxUploadTray({ items, finished, pending = 0, onClose, onRemove, onRetry }) {
  const ui = useUI();
  if (!items.length) return null;
  const total = items.length;
  const delivered = items.filter((item) => item.status === ITEM_ACCEPTED).length;
  const errors = items.filter((item) => item.status === ITEM_REJECTED).length;
  const complete = finished && delivered === total;
  return (
    <section
      className="overflow-hidden rounded-xl border border-border"
      data-testid="invoice-inbox-upload-tray"
    >
      <div className="flex min-h-10 flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-border bg-muted/40 px-3 py-1.5">
        <span className="whitespace-nowrap text-[11px] font-bold uppercase tracking-[.08em]" data-testid="invoice-inbox-upload-title">
          {ui('invoiceInboxUploadPanelTitle')}
        </span>
        {/* Only the header chips are announced (counter, errors, "Completada"): the per-file percent is not. */}
        <div className="flex items-center gap-2.5" aria-live="polite">
          {!complete && (
            <span className={`${CHIP} tabular-nums ${CHIP_TONES.info}`} data-testid="invoice-inbox-upload-progress">
              {ui('invoiceInboxUploadCounter', { done: delivered, total })}
            </span>
          )}
          {errors > 0 && (
            <span className={`${CHIP} tabular-nums ${CHIP_TONES.failed}`} data-testid="invoice-inbox-upload-errors">
              {ui(errors === 1 ? 'invoiceInboxUploadErrorsOne' : 'invoiceInboxUploadErrorsMany', { count: errors })}
            </span>
          )}
          {complete && (
            <span className={`${CHIP} ${CHIP_TONES.success}`} data-testid="invoice-inbox-upload-complete">
              <CheckIcon className="h-3 w-3" aria-hidden="true" data-testid="CheckIcon__fad457" />
              {ui('invoiceInboxUploadComplete')}
            </span>
          )}
        </div>
        <span className="flex-1" />
        {finished && (
          <button
            type="button"
            onClick={onClose}
            aria-label={ui('close')}
            title={ui('close')}
            className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
            data-testid="invoice-inbox-upload-close"
          >
            <XIcon className="h-4 w-4" aria-hidden="true" data-testid="X__fad457" />
          </button>
        )}
      </div>
      {pending > 0 && (
        <p className="border-b border-border px-3 py-1.5 text-xs text-muted-foreground" data-testid="invoice-inbox-upload-stay-notice">
          {ui('invoiceInboxUploadStayNotice', { count: pending })}
        </p>
      )}
      {/* Only the cards scroll: at most 3 rows (3 x card + 2 gaps + the list padding), the header stays put. */}
      <div
        role="region"
        tabIndex={0}
        aria-label={ui('invoiceInboxUploadPanelTitle')}
        className={LIST_SCROLL_CLASS}
        data-testid="invoice-inbox-upload-tray-list"
      >
        <ul className="grid gap-2 p-2 [grid-template-columns:repeat(auto-fill,minmax(min(340px,100%),1fr))]">
          {items.map((item, index) => (
            <TrayItem key={item.key} item={item} index={index} onRemove={onRemove} onRetry={onRetry} data-testid="TrayItem__fad457" />
          ))}
        </ul>
      </div>
    </section>
  );
}
