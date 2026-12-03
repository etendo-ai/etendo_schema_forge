import { useCallback, useState } from 'react';
import {
  CalendarBlankIcon, CalendarCheckIcon, CalendarXIcon, DotsThreeVerticalIcon, DownloadSimpleIcon, FileTextIcon,
  FunnelIcon,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { useUI } from '@/i18n';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { DateRangePopoverContent } from '@/components/ui/date-range-popover';
import { PortalTypeSelect } from './PortalListFilters.jsx';
import { PORTAL_ERROR, fetchPortalDocumentPdf } from '@/lib/portal/portalApi.js';
import { portalPdfFileName } from '@/lib/portal/portalInvoices.js';
import { saveBlobAsFile } from '@/lib/portal/portalDownload.js';
import {
  PortalDate, PortalDocumentStatus, PortalInvoiceTypeBadge, PortalMoney, PortalRowBadge,
  PORTAL_ROW_FOCUS,
} from './PortalBits.jsx';
import { PORTAL_KIND_SUBTYPES, quotationValidity } from './portalPresentation.js';
import { isCompletedStatus } from '../../lib/docStatus.js';

/*
 * The mobile list of one document kind, as the designer's redesign draws it (2026-11-25): the card
 * with its options menu, and the funnel's quick filters. Figma hex values; the status names are the
 * app's (PO decision), through the same badges and tab labels as desktop.
 */

/**
 * The mobile funnel (QA CP-37, redesign 2026-11-25; ETP-6209 product decision): the same quick
 * filters as desktop and as the app's list toolbar — the document type of a kind that mixes types
 * as the toolbar's selector button, and the date range as the shared picker in its compact layout
 * (preset pills; "Personalizado" stacks the two calendars), so nothing is wider than the panel from
 * 320px up. The status is not here: the status tabs under the search already filter it.
 */
export function PortalMobileFilters({
  kind, subtype = null, onSubtype, range, onRange,
}) {
  const ui = useUI();
  const [open, setOpen] = useState(false);
  const section = 'px-1 pb-1 pt-2 text-xs font-semibold leading-4 text-[#6B7280]';
  return (
    <Popover open={open} onOpenChange={setOpen} data-testid="Popover__f2a7c1">
      <PopoverTrigger asChild data-testid="PopoverTrigger__f2a7c1">
        <button
          type="button"
          aria-label={ui('filters')}
          title={ui('filters')}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8.89px] border-[1.11px] border-[#C7CBD3] bg-white text-[#81848F] shadow-[0_1.11px_2.22px_rgba(27,26,31,0.05)]"
          data-testid="portal-list-filters-mobile"
        >
          <FunnelIcon size={22.22} aria-hidden="true" data-testid="Funnel__f2a7c1" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={16}
        className="max-h-[min(80vh,var(--radix-popover-content-available-height))] w-[calc(100vw-32px)] max-w-sm overflow-y-auto overflow-x-hidden p-2"
        data-testid="portal-list-filters-mobile-panel"
      >
        {PORTAL_KIND_SUBTYPES[kind] ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-[#E3E7EC] px-1 pb-2" data-testid="portal-list-filters-mobile-selects">
            <PortalTypeSelect kind={kind} subtype={subtype} onSubtype={onSubtype} suffix="-mobile" data-testid="PortalTypeSelect__f2a7c1" />
          </div>
        ) : null}
        <div role="group" aria-label={ui('portalDateRange')} data-testid="portal-list-filters-mobile-range">
          <p className={section}>{ui('portalDateRange')}</p>
          <DateRangePopoverContent
            value={range}
            onChange={onRange}
            onClose={() => setOpen(false)}
            layout="compact"
            data-testid="DateRangePopoverContent__f2a7c1" />
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * A labelled value of the card (light redesign, 2026-12-03): a 14px #81848F icon and a 12/16 #6B7280
 * label over a 14/20 #1B1A1F value; `danger` (an expired validity) turns only the value #AF0932.
 */
function CardValue({ Icon, label, children, danger = false, testId }) {
  return (
    <span className="flex min-w-0 flex-col" data-testid={testId}>
      <span className="inline-flex items-center gap-1 text-xs leading-4 tracking-[-0.005em] text-[#6B7280]">
        <Icon size={14} className="shrink-0 text-[#81848F]" aria-hidden="true" data-testid="Icon__f2a7c1" />
        <span className="truncate">{label}</span>
      </span>
      <span className={cn('truncate text-sm leading-5 tabular-nums', danger ? 'text-[#AF0932]' : 'text-[#1B1A1F]')}>{children}</span>
    </span>
  );
}

/** The card's second value: validity (or the generated order) on a quotation, the due date on an invoice. */
function SecondValue({ document }) {
  const ui = useUI();
  if (document.kind === 'QUOTATION') {
    if (document.orderNo) {
      return (
        <CardValue Icon={FileTextIcon} label={ui('portalRelatedOrderLabel')} testId="portal-card-order" data-testid="CardValue__f2a7c1">
          {document.orderNo}
        </CardValue>
      );
    }
    if (!document.validUntil) return null;
    const expired = quotationValidity(document)?.state === 'expired';
    return (
      <CardValue
        Icon={expired ? CalendarXIcon : CalendarCheckIcon}
        label={ui('portalColValidUntil')}
        danger={expired}
        testId="portal-card-valid-until"
        data-testid="CardValue__f2a7c1">
        <PortalDate value={document.validUntil} data-testid="PortalDate__f2a7c1" />
      </CardValue>
    );
  }
  if (document.kind === 'INVOICE' && document.dueDate) {
    return (
      <CardValue Icon={CalendarCheckIcon} label={ui('portalColDueDate')} testId="portal-card-due-date" data-testid="CardValue__f2a7c1">
        <PortalDate value={document.dueDate} data-testid="PortalDate__f2a7c1" />
      </CardValue>
    );
  }
  return null;
}

/**
 * The card's options (⋮): only "Descargar PDF", as the Figma draws it (user decision 2026-12-03).
 * Tapping the card opens the detail, where a quotation is accepted or rejected (its bottom bar).
 * The menu container keeps the app's dropdown look until the design's popover spec arrives.
 */
function CardMenu({ document, onDownload }) {
  const ui = useUI();
  return (
    <DropdownMenu data-testid="DropdownMenu__f2a7c1">
      <DropdownMenuTrigger asChild data-testid="DropdownMenuTrigger__f2a7c1">
        <button
          type="button"
          aria-label={ui('portalDocumentOptions')}
          title={ui('portalDocumentOptions')}
          onClick={(event) => event.stopPropagation()}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F3F5F9] text-[#81848F]"
          data-testid="portal-card-menu"
        >
          <DotsThreeVerticalIcon size={22.22} aria-hidden="true" data-testid="DotsThreeVertical__f2a7c1" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" data-testid="DropdownMenuContent__f2a7c1">
        <DropdownMenuItem onSelect={() => onDownload(document)} className="gap-2" data-testid="portal-card-menu-pdf">
          <DownloadSimpleIcon size={20} className="shrink-0 text-[#81848F]" aria-hidden="true" data-testid="DownloadSimple__f2a7c1" />
          {ui('portalDownloadPdf')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The card's status badges (Figma: 28px border-box, padding 3px 12px, 14/20 400, bordered pill). */
const CARD_BADGE = 'box-border h-7 rounded-full px-3 py-[3px] text-sm font-normal leading-5';

/**
 * One mobile card (redesign 2026-11-25, light redesign 2026-12-03), no padding of its own:
 * - header (padding 12px 16px 2px): the number (20/28 600, -0.005em) with the status badge;
 * - the reference as a 24px chip when there is one (padding 0 16px);
 * - "Fecha" and the kind's second value, two equal columns (padding 12px 16px);
 * - the footer (padding 0 16px, a top rule, 12px 0): "Importe total" and the round ⋮ menu.
 * An invoice also shows its document type and, in the footer, what is pending.
 */
export function PortalMobileCard({ document, kind, onOpen, onDownload }) {
  const ui = useUI();
  const isInvoice = kind === 'INVOICE';
  const hasAmounts = kind !== 'SHIPMENT';
  return (
    <div className="flex w-full flex-col rounded-xl border border-[#E3E7EC] bg-white" data-testid="portal-document-card">
      <button
        type="button"
        onClick={() => onOpen(document)}
        className={`flex w-full flex-col rounded-t-xl text-left ${PORTAL_ROW_FOCUS}`}
        data-testid="portal-document-card-open"
      >
        <span className="flex min-h-[42px] items-center justify-between gap-3 px-4 pb-0.5 pt-3">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-xl font-semibold leading-7 tracking-[-0.005em] text-[#1B1A1F]">{document.documentNo}</span>
            {isInvoice ? <PortalInvoiceTypeBadge document={document} data-testid="PortalInvoiceTypeBadge__f2a7c1" /> : null}
          </span>
          {/* An invoice shows its payment state; its document status too when it is not the plain
              "completed" every listed invoice shares (closed, voided), like the table. */}
          <span className="flex flex-wrap items-center justify-end gap-1">
            {isInvoice && !isCompletedStatus(document.documentStatus) ? (
              <PortalDocumentStatus
                status={document.documentStatus}
                palette="figma"
                className={CARD_BADGE}
                data-testid="PortalDocumentStatus__f2a7c1" />
            ) : null}
            <PortalRowBadge
              document={document}
              palette="figma"
              className={CARD_BADGE}
              data-testid="PortalRowBadge__f2a7c1" />
          </span>
        </span>
        {document.reference ? (
          <span className="flex h-6 min-w-0 px-4">
            <span className="max-w-full truncate rounded-lg bg-[#F3F5F9] px-2.5 py-1 text-xs leading-4 tracking-[-0.005em] text-[#40465C]" data-testid="portal-card-reference">
              {document.reference}
            </span>
          </span>
        ) : null}
        <span className="grid grid-cols-2 gap-3 px-4 py-3">
          <CardValue Icon={CalendarBlankIcon} label={ui('date')} testId="portal-card-date" data-testid="CardValue__f2a7c1">
            <PortalDate value={document.date} data-testid="PortalDate__f2a7c1" />
          </CardValue>
          <SecondValue document={document} data-testid="SecondValue__f2a7c1" />
        </span>
      </button>
      <div className="px-4">
        <div className="flex items-center justify-between gap-3 border-t border-[#E3E7EC] py-3">
          <span className="flex min-w-0 flex-col">
            {hasAmounts ? (
              <>
                <span className="text-xs leading-4 tracking-[-0.005em] text-[#6B7280]">{ui('portalSummaryTotal')}</span>
                <PortalMoney
                  currency={document.currency}
                  value={document.grandTotal}
                  className="truncate text-base font-semibold leading-6 tabular-nums text-[#1B1A1F]"
                  data-testid="PortalMoney__f2a7c1" />
              </>
            ) : null}
            {isInvoice ? (
              <span className="text-xs leading-4 text-[#6B7280]" data-testid="portal-card-outstanding">
                {ui('portalColOutstanding')}{' '}
                <PortalMoney currency={document.currency} value={document.outstandingAmount} className="tabular-nums" data-testid="PortalMoney__f2a7c1" />
              </span>
            ) : null}
          </span>
          <CardMenu document={document} onDownload={onDownload} data-testid="CardMenu__f2a7c1" />
        </div>
      </div>
    </div>
  );
}

/**
 * What the card menu does: download the printable (`purpose=download`, `origin=list`: counted as a
 * download, ETP-6209 KPIs). An expired link ends on the page's invalid state; any other failure on
 * a toast.
 */
export function usePortalCardActions({ apiFetch, token, onInvalid }) {
  const ui = useUI();
  const download = useCallback((document) => {
    fetchPortalDocumentPdf(apiFetch, token, document.kind, document.id, { purpose: 'download', origin: 'list' }).then((blob) => {
      saveBlobAsFile(new Blob([blob], { type: 'application/pdf' }), portalPdfFileName(document));
    }).catch((error) => {
      if (error?.code === PORTAL_ERROR.invalidLink) {
        onInvalid();
        return;
      }
      toast.error(ui(error?.status === 404 ? 'portalPdfUnavailable' : 'portalDownloadFailed'));
    });
  }, [apiFetch, token, onInvalid, ui]);

  return { download };
}
