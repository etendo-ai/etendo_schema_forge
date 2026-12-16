import { useRef, useState } from 'react';
import {
  CopyIcon,
  FilePdfIcon,
  FileTextIcon,
  ImageIcon,
  LinkSimpleIcon,
  EnvelopeSimpleIcon,
  MagnifyingGlassIcon,
  UserPlusIcon,
  SpinnerIcon,
  UploadSimpleIcon,
} from '@phosphor-icons/react';
import { Skeleton } from '@/components/ui/skeleton';
import { TruncatedText } from '@/components/ui/truncated-text';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { StatusTag } from '@/components/ui/status-tag';
import { formatCalendarDate } from '@/lib/dateOnly.js';
import { formatDateTimeParts } from '@/lib/formatDateTime.js';
import { parseInstant } from '@/lib/instant.js';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { STATUS, isProcessingRow } from './invoiceInboxFilters.js';
import { errorCodeLabelKey, processingStageLabelKey, statusLabelKey, STATUS_TONES } from './invoiceInboxMessages.js';
import { fileExtension } from './invoiceInboxUploadPolicy.js';
import InvoiceInboxInvoiceLink from './InvoiceInboxInvoiceLink.jsx';
import { rowCurrencyCode } from './invoiceInboxConfirmModel.js';

const EMPTY = '—';
/**
 * 12 px / 16 px, letter-spacing -0.06 px (the design's small text): a 20 px first line + this = 36 px, plus the cell's 10 px padding twice
 * (and the row's 1 px border) = the 57 px row (the design's is 56, see the guide).
 */
const SUBLINE_CLASS = 'text-xs leading-4 tracking-[-0.06px]';
/**
 * The design's secondary greys (Figma gray/500 and gray/600), which the app has no token for: the time, the origin and the status sublines
 * are gray/500, the tax id gray/600; the shared `muted-foreground` (#6C6C89) is a purple-ish grey. Dark mode keeps the muted token.
 */
/** The 2 px between the tag and its subline. */
const SUBLINE_GAP = 'mt-0.5';
const GRAY_500 = 'text-[#6B7280] dark:text-muted-foreground';
const GRAY_600 = 'text-[#555B6D] dark:text-muted-foreground';

/** ETP-6361: placeholder widths of a PROCESSING row, the design's proportions (vendor longest, total at the right). */
const VENDOR_SHIMMER_PX = 224;
const NUMBER_SHIMMER_PX = 110;
const DATE_SHIMMER_PX = 72;
const TOTAL_SHIMMER_PX = 110;

/** Animated placeholder for a value the background reader has not produced yet. */
function Shimmer({ width }) {
  return (
    <Skeleton
      className="inline-block h-3.5 max-w-full rounded-full bg-muted align-middle"
      style={{ width }}
      data-testid="Skeleton__85f13c" />
  );
}

/**
 * One line of cell text that ellipsises when the column is too narrow and then shows the full
 * value in a tooltip, on hover and on keyboard focus (`tabIndex` 0; the shared `TruncatedText`
 * only opens it when the text is really clipped). The tooltip is Radix's, so the trigger gets
 * `aria-describedby` while it is open. Row selection is unaffected: the checkbox owns it (a row
 * click opens the review panel, ETP-6050). `focusable={false}` (ETP-6361) keeps the hover tooltip but takes the text out of the
 * Tab order, for a text that is also in the review panel (the error reason): one tab stop less before the row's buttons.
 */
function CellText({ text, className, testId, focusable = true }) {
  return <TruncatedText text={text} className={className} tabIndex={focusable ? 0 : undefined} data-testid={testId} />;
}

function Muted({ children, className = '' }) {
  return <span className={`text-muted-foreground ${className}`}>{children}</span>;
}

/**
 * An audit instant (`created`, `discardedAt`: a real moment, serialized with the server's offset, or with no zone by an
 * older backend, which `parseInstant` reads as UTC) as `{date, time}` in the VIEWER's zone, the same way the Product
 * Movements tab does since ETP-6620. Null when it is missing or unreadable.
 */
function instantParts(raw, locale) {
  const date = parseInstant(raw);
  return date ? formatDateTimeParts(date, locale) : null;
}

/** Reception date and time ("dd/mm/yyyy, hh:mm" in the viewer's zone; `created` is an instant). */
export function formatReceived(raw, locale) {
  const parts = instantParts(raw, locale);
  return parts ? `${parts.date}, ${parts.time}` : '';
}

/**
 * ETP-6361: "new row" marker, a 3px bar in the primary colour on the row's left edge, full row height. It is
 * absolutely positioned against the table row (the shared `DataTable` row is `relative`, and no cell between
 * is), so it sits at the row's edge whatever column draws it. Decorative for sight (`aria-hidden`); screen
 * readers get the translated label.
 */
function NewRowBar({ id, label }) {
  return (
    <>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-[3px] bg-primary"
        data-testid={`invoice-inbox-row-new-${id}`} />
      {label && <span className="sr-only">{label}</span>}
    </>
  );
}

/**
 * Upload date ("Fecha de carga", the first column, ETP-6361): the day and, under it, the time. `created` is
 * an instant shown in the viewer's zone (day AND time). Nothing while the date is unknown.
 */
export function UploadDateCell({ row, locale, ui, fresh = false }) {
  const parts = instantParts(row.created, locale);
  const day = parts?.date ?? '';
  const bar = fresh ? <NewRowBar
    id={row.id}
    label={ui?.('invoiceInboxRowNew')}
    data-testid="NewRowBar__85f13c" /> : null;
  if (!day) return <>{bar}<Muted data-testid="Muted__85f13c">{EMPTY}</Muted></>;
  const time = parts?.time ?? '';
  return (
    <div className="whitespace-nowrap" data-testid={`invoice-inbox-upload-date-${row.id}`}>
      {bar}
      <div className="font-semibold tabular-nums" data-testid={`invoice-inbox-received-${row.id}`}>{day}</div>
      {time && <div className={`tabular-nums ${SUBLINE_CLASS} ${GRAY_500}`} data-testid={`invoice-inbox-upload-time-${row.id}`}>{time}</div>}
    </div>
  );
}

const FILE_KIND_BY_EXTENSION = Object.freeze({ pdf: 'pdf', jpg: 'image', jpeg: 'image', png: 'image' });

/**
 * ETP-6361: which icon a document gets, `'pdf'`, `'image'` or `'generic'`. Decided by the file-name extension
 * and, when the name says nothing, by the row's content type if it carries one (`mimeType` / `contentType`;
 * the list answer does not today, the review panel's stored file does).
 */
export function documentFileKind(row) {
  const byName = FILE_KIND_BY_EXTENSION[fileExtension(row?.fileName)];
  if (byName) return byName;
  const mime = String(row?.mimeType ?? row?.contentType ?? '').toLowerCase();
  if (mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('image/')) return 'image';
  return 'generic';
}

const FILE_KIND_ICONS = Object.freeze({ pdf: FilePdfIcon, image: ImageIcon, generic: FileTextIcon });

const FILE_NAME_CLASS = 'font-semibold';
/** The file name as the review opener: a real button, plain looking, with a visible keyboard focus ring (inset: the table cell clips anything outside it). */
const FILE_NAME_BUTTON_CLASS = `${FILE_NAME_CLASS} block w-full truncate rounded-sm text-left hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring`;

/**
 * ETP-6361: the file name of a row that can be opened, a `<button type="button">` (the keyboard and screen-reader
 * way into the review, also below 768px where the hover pencil does not exist). The click does not reach the row's
 * own click (`stopPropagation`), so the review opens once. Enter / Space are the button's native activation. The
 * accessible name is "Open review of {name}" (it contains the visible text). A clipped name shows its full text in
 * a tooltip, on hover and on focus, like `TruncatedText` does for the other cells.
 */
function FileNameButton({ row, ui, onOpen }) {
  const ref = useRef(null);
  const [tipOpen, setTipOpen] = useState(false);
  const onTipChange = (next) => {
    const el = ref.current;
    setTipOpen(next && !!el && el.scrollWidth > el.clientWidth + 1);
  };
  return (
    <TooltipProvider data-testid="TooltipProvider__file-name">
      <Tooltip open={tipOpen} onOpenChange={onTipChange} delayDuration={200} data-testid="Tooltip__file-name">
        <TooltipTrigger asChild data-testid="TooltipTrigger__file-name">
          <button
            ref={ref}
            type="button"
            className={FILE_NAME_BUTTON_CLASS}
            aria-label={ui('invoiceInboxOpenReviewAria', { name: row.fileName })}
            onClick={(event) => { event.stopPropagation(); onOpen(row); }}
            data-testid={`invoice-inbox-file-name-${row.id}`}
          >
            {row.fileName}
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-sm whitespace-normal break-words" data-testid={`invoice-inbox-file-name-${row.id}-tooltip`}>
          {row.fileName}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * Document: type icon (PDF document, image or generic document, `documentFileKind`), file name, and a second
 * line with the origin (the design: "Correo" with the envelope, "Carga manual" with the upload arrow). The
 * upload date has its own column since ETP-6361. The line is always rendered, at the same text-xs height, so
 * rows keep one height whatever the origin.
 *
 * ETP-6361: with `onOpen` the file name is a focusable button that opens the review (see `FileNameButton`).
 * A PROCESSING row cannot be opened, so its name stays plain text (no button, no `onOpen`).
 */
export function DocumentCell({ row, ui, onOpen }) {
  const kind = documentFileKind(row);
  const FileIcon = FILE_KIND_ICONS[kind];
  const byEmail = row.source === 'EMAIL';
  const OriginIcon = byEmail ? EnvelopeSimpleIcon : UploadSimpleIcon;
  const openable = typeof onOpen === 'function' && !isProcessingRow(row);
  return (
    <div className="flex min-w-0 items-center gap-2.5" data-testid={`invoice-inbox-document-${row.id}`}>
      <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-muted text-muted-foreground" data-testid={`invoice-inbox-doctype-icon-${row.id}`}>
        <FileIcon className="h-[18px] w-[18px]" aria-hidden="true" data-file-kind={kind} data-testid="FileIcon__85f13c" />
      </span>
      <div className="min-w-0">
        {openable ? (
          <FileNameButton row={row} ui={ui} onOpen={onOpen} data-testid="FileNameButton__85f13c" />
        ) : (
          <CellText
            text={row.fileName}
            className={FILE_NAME_CLASS}
            testId={`invoice-inbox-file-name-${row.id}`}
            data-testid="CellText__85f13c" />
        )}
        <div className={`flex h-4 items-center gap-1.5 whitespace-nowrap ${SUBLINE_CLASS} ${GRAY_500}`}>
          <span className="inline-flex items-center gap-1.5" data-testid={`invoice-inbox-source-${row.id}`}>
            <OriginIcon className="h-3 w-3" aria-hidden="true" data-testid={`invoice-inbox-source-icon-${row.id}`} />
            {ui(byEmail ? 'invoiceInboxSourceEmail' : 'invoiceInboxReviewManualUpload')}
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * The vendor line under the name, the design's three variants (12 px, 4 px gap, 12 px icon): a linked / known vendor's tax id with the link
 * icon (gray/600); a NEW vendor, "Proveedor nuevo" with the user-plus icon (blue/600); an AMBIGUOUS one, "N Coincidencias" with the
 * magnifier (red/700). `vendorState` / `vendorCandidates` come from the list (`InvoiceInboxVendorState` on the server). Without a state the
 * plain tax id (a row confirmed before the partner was stored, whose state is unknowable, a DISCARDED row, which never shows the badges, or an
 * older answer); nothing when there is none.
 */
const VENDOR_NEW_CLASS = 'text-[#2F55E8] dark:text-primary';
const VENDOR_AMBIGUOUS_CLASS = 'text-[#D50B3E] dark:text-destructive';

/**
 * The text key of a candidate count: "1 Coincidencia", "N Coincidencias", or "N+ Coincidencias" when the server says the count reached the
 * matcher's cap (`vendorCandidatesCapped`, `InboxDocument.VENDOR_CANDIDATE_LIMIT`: there may be more than it kept).
 */
function matchesKey(count, capped) {
  if (capped) return 'invoiceInboxVendorMatchesCapped';
  return count === 1 ? 'invoiceInboxVendorMatchesOne' : 'invoiceInboxVendorMatchesMany';
}

function VendorSubline({ row, taxId, linked, ui }) {
  const base = `flex min-w-0 items-center gap-1 tabular-nums ${SUBLINE_CLASS}`;
  // The match badges belong to a document still pending review (the design): a discarded one shows the plain tax id, as a state-less row.
  const state = row.status === STATUS.DISCARDED ? null : row.vendorState;
  if (state === 'new') {
    return (
      <div className={`${base} ${VENDOR_NEW_CLASS}`} data-testid={`invoice-inbox-vendor-new-${row.id}`}>
        <UserPlusIcon className="h-3 w-3 flex-none" aria-hidden="true" data-testid="UserPlus__85f13c" />
        <span className="min-w-0 flex-1 truncate">{ui('invoiceInboxVendorNew')}</span>
      </div>
    );
  }
  const count = Number(row.vendorCandidates);
  if (state === 'ambiguous' && count > 0) {
    return (
      <div className={`${base} ${VENDOR_AMBIGUOUS_CLASS}`} data-testid={`invoice-inbox-vendor-ambiguous-${row.id}`}>
        <MagnifyingGlassIcon className="h-3 w-3 flex-none" aria-hidden="true" data-testid="Search__85f13c" />
        <span className="min-w-0 flex-1 truncate">{ui(matchesKey(count, row.vendorCandidatesCapped === true), { count })}</span>
      </div>
    );
  }
  if (!taxId) return null;
  return (
    <div className={`${base} ${GRAY_600}`}>
      {linked && <LinkSimpleIcon
        className="h-3 w-3 flex-none"
        aria-hidden="true"
        data-testid="Link2__85f13c" />}
      <span className="min-w-0 flex-1">
        <CellText
          text={taxId}
          testId={`invoice-inbox-vendor-tax-id-${row.id}`}
          data-testid="CellText__85f13c" />
      </span>
    </div>
  );
}

/** Vendor name and, under it, the vendor line (`VendorSubline`). */
function VendorLines({ row, name, taxId, linked = false, ui }) {
  return (
    <div className="min-w-0">
      <CellText
        text={name}
        className="font-normal"
        testId={`invoice-inbox-vendor-name-${row.id}`}
        data-testid="CellText__85f13c" />
      <VendorSubline row={row} taxId={taxId} linked={linked} ui={ui} data-testid="VendorSubline__85f13c" />
    </div>
  );
}

/**
 * Vendor: the linked business partner (name + its tax id), else what the reader extracted with the state of its match (new vendor /
 * N matches, from the list), else "No data".
 */
export function VendorCell({ row, ui }) {
  if (isProcessingRow(row)) return <Shimmer width={VENDOR_SHIMMER_PX} data-testid="Shimmer__85f13c" />;
  if (row.businessPartner) {
    return (
      <VendorLines
        row={row}
        name={row['businessPartner$_identifier']}
        taxId={row['businessPartner$taxID']}
        linked
        ui={ui}
        data-testid="VendorLines__85f13c" />
    );
  }
  if (row.extractedName) {
    return (
      <VendorLines
        row={row}
        name={row.extractedName}
        taxId={row.extractedTaxID}
        ui={ui}
        data-testid="VendorLines__85f13c" />
    );
  }
  return <Muted data-testid="Muted__85f13c">{ui('invoiceInboxVendorNoData')}</Muted>;
}

const SETTLED_STATUSES = new Set([STATUS.CONFIRMED, STATUS.DISCARDED]);

export function NumberCell({ row, ui }) {
  if (isProcessingRow(row)) return <Shimmer width={NUMBER_SHIMMER_PX} data-testid="Shimmer__85f13c" />;
  const duplicate = row.duplicateOfInvoice && !SETTLED_STATUSES.has(row.status);
  const duplicateTitle = duplicate
    ? ui('invoiceInboxPossibleDuplicate', { doc: row['duplicateOfInvoice$documentNo'] || row['duplicateOfInvoice$_identifier'] || '' })
    : null;
  return (
    <span className="whitespace-nowrap tabular-nums">
      {row.orderReference || <Muted data-testid="Muted__85f13c">{EMPTY}</Muted>}
      {duplicate && (
        <span
          role="img"
          aria-label={duplicateTitle}
          title={duplicateTitle}
          className="ml-1.5 inline-flex align-[-2px] text-status-warning-foreground"
          data-testid={`invoice-inbox-duplicate-${row.id}`}
        >
          <CopyIcon className="h-3.5 w-3.5" aria-hidden="true" data-testid="Copy__85f13c" />
        </span>
      )}
    </span>
  );
}

export function InvoiceDateCell({ row, locale }) {
  if (isProcessingRow(row)) return <Shimmer width={DATE_SHIMMER_PX} data-testid="Shimmer__85f13c" />;
  if (!row.invoiceDate) return <span className="text-destructive">{EMPTY}</span>;
  return <span className="whitespace-nowrap">{formatCalendarDate(row.invoiceDate, locale)}</span>;
}

/**
 * Total in the document's own currency (the row's `currency`, ETP-6051); `currency` is the
 * organization's, used only for a row that carries none (an older answer).
 */
export function TotalCell({ row, currency }) {
  if (isProcessingRow(row)) return <Shimmer width={TOTAL_SHIMMER_PX} data-testid="Shimmer__85f13c" />;
  if (row.grandTotalAmount == null) return <Muted data-testid="Muted__85f13c">{EMPTY}</Muted>;
  return (
    <span className="whitespace-nowrap font-semibold tabular-nums">
      {formatCurrency(rowCurrencyCode(row) ?? currency, row.grandTotalAmount)}
    </span>
  );
}

/**
 * Days a discarded document is kept before the server purges it (ETP-6361: the Log Clean Up
 * configuration of `ETGO_INCOMING_DOCUMENT.DISCARDED_AT`, a fixed 90 days). Display only: the purge
 * itself runs server-side.
 */
export const DISCARD_PURGE_DAYS = 90;

/**
 * Day a discarded document will be deleted: its `discardedAt` (an instant, like `created`) plus {@link DISCARD_PURGE_DAYS} calendar days,
 * shown as the day in the VIEWER's zone (a discard at 23:30 in Argentina is already the next day in UTC). Empty when the
 * discard date is missing or unreadable (the sub-line is then not shown).
 */
export function formatPurgeDay(raw, locale, days = DISCARD_PURGE_DAYS) {
  const instant = parseInstant(raw);
  if (!instant) return '';
  const date = new Date(instant);
  // Local calendar arithmetic (the viewer's zone), so a DST change in between does not move the day.
  date.setDate(date.getDate() + days);
  return formatDateTimeParts(date, locale)?.date ?? '';
}

/**
 * The line under the status tag: the error reason, the created invoice, or the day it will be
 * going to be deleted (discard date + 90 days). Full text in a tooltip.
 */
function StatusSubline({ row, ui, locale }) {
  if (row.status === STATUS.ERROR) {
    // ETP-6361: the reason line uses the destructive tag's own text colour in the design (`TONE_STYLES.destructive`).
    return (
      <CellText
        text={ui(errorCodeLabelKey(row.errorCode))}
        className={`${SUBLINE_CLASS} ${SUBLINE_GAP} text-[#D50B3E]`}
        testId={`invoice-inbox-status-reason-${row.id}`}
        focusable={false}
        data-testid="CellText__85f13c" />
    );
  }
  // ETP-6615: what a PROCESSING document is doing (queued / reading); transient, an unknown stage shows nothing.
  const stageKey = isProcessingRow(row) ? processingStageLabelKey(row.processingStage) : null;
  if (stageKey) {
    return (
      <CellText
        text={ui(stageKey)}
        className={`${SUBLINE_CLASS} ${SUBLINE_GAP} ${GRAY_500}`}
        testId={`invoice-inbox-status-stage-${row.id}`}
        focusable={false}
        data-testid="CellText__85f13c" />
    );
  }
  // The plain document number; the DAL identifier ("no - date - amount") only when it is absent.
  const invoiceDoc = row['invoice$documentNo'] || row['invoice$_identifier'];
  if (row.status === STATUS.CONFIRMED && invoiceDoc) {
    // The document number and "Completada" as a link to the purchase invoice it created.
    const text = ui('invoiceInboxConfirmedAs', { doc: invoiceDoc });
    return (
      <InvoiceInboxInvoiceLink
        invoiceId={row.invoice}
        className={`${SUBLINE_CLASS} ${SUBLINE_GAP} block truncate tabular-nums ${GRAY_500} hover:text-primary hover:underline`}
        testId={`invoice-inbox-status-reason-${row.id}`}
        data-testid="InvoiceInboxInvoiceLink__85f13c">
        <span title={text}>{text}</span>
      </InvoiceInboxInvoiceLink>
    );
  }
  const purgeDay = row.status === STATUS.DISCARDED ? formatPurgeDay(row.discardedAt, locale) : '';
  if (purgeDay) {
    return (
      <CellText
        text={ui('invoiceInboxPurgeAt', { date: purgeDay })}
        className={`${SUBLINE_CLASS} ${SUBLINE_GAP} ${GRAY_500}`}
        testId={`invoice-inbox-discarded-at-${row.id}`}
        data-testid="CellText__85f13c" />
    );
  }
  return null;
}

/**
 * The tag text. A document still being read (PROCESSING) carries a small spinning loader before it (the design);
 * the shared `StatusTag` takes any node as `label`, so no shared change is needed. The spin stops under
 * `prefers-reduced-motion`.
 */
function StatusLabel({ row, text }) {
  if (!isProcessingRow(row)) return text;
  return (
    <span className="inline-flex items-center gap-1.5">
      <SpinnerIcon
        className="h-3.5 w-3.5 flex-none animate-spin motion-reduce:animate-none"
        aria-hidden="true"
        data-testid={`invoice-inbox-status-spinner-${row.id}`} />
      {text}
    </span>
  );
}

export function StatusCell({ row, ui, locale }) {
  const key = statusLabelKey(row.status);
  return (
    <div className="min-w-0" data-testid={`invoice-inbox-status-${row.id}`}>
      {/* The tag is the design's 24 px; with its 2 px gap and the 16 px subline the stack is 42 px, 6 px over the 36 px of the other cells, so
          it hangs 3 px out of the cell's padding on each side (centred, so the tag sits where the design puts it) instead of making the
          row 6 px taller. The inner flex row, not a line box: an inline-flex tag in a block adds a strut. */}
      <div className="-my-[3px]">
        <div className="flex">
          <StatusTag
            tone={STATUS_TONES[row.status] ?? 'neutral'}
            label={<StatusLabel row={row} text={key ? ui(key) : row.status} data-testid="StatusLabel__85f13c" />}
            data-testid="StatusTag__85f13c" />
        </div>
        <StatusSubline row={row} ui={ui} locale={locale} data-testid="StatusSubline__85f13c" />
      </div>
    </div>
  );
}
