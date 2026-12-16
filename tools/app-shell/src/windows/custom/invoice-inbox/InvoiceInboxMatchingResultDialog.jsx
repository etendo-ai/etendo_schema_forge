import { useInRouterContext, useNavigate } from 'react-router-dom';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog.jsx';
import { PopupButton, PopupFooter } from '@/components/contract-ui/PopupButton.jsx';
import { useUI } from '@/i18n';
import { formatGroupedNumber } from '@/lib/formatCurrency.js';
import DocChip from '@/components/related-documents/DocChip.jsx';
import { DOCUMENT_CHIP_TYPES, docChipProps } from '@/components/related-documents/docChipTypes.jsx';
import { getRouterBase } from '@/lib/deploymentBasePath.js';
import { matchingLineState, matchingSummaryText } from './invoiceInboxConfirmModel.js';
import { purchaseInvoicePath } from './InvoiceInboxInvoiceLink.jsx';

/** Quantities are not money: grouped with the instance separators, up to two decimals. */
const formatQty = (value) => formatGroupedNumber(value, { maximumFractionDigits: 2 });

const NOOP = () => {};

/** The related-documents chip type of a link kind (its icon, colour and route prefix come from there). */
const CHIP_TYPE = { receipt: 'receipt', order: 'order' };

/** A modified click (Ctrl, Cmd, Shift) or the middle button asks for a new tab. */
const wantsNewTab = (event) => Boolean(event && (event.ctrlKey || event.metaKey || event.shiftKey || event.button === 1));

function LinkRow({ link, index, lineKey, ui, go }) {
  // A document without a number (some receipts have an empty documentno) uses the variant with no number token.
  const base = link.kind === 'receipt' ? 'invoiceInboxMatchLinkReceipt' : 'invoiceInboxMatchLinkOrder';
  const key = String(link.documentNo ?? '').trim() ? base : `${base}NoNumber`;
  const title = ui(key, { documentNo: link.documentNo, line: link.lineNo ?? '', qty: formatQty(link.qty) });
  const type = CHIP_TYPE[link.kind];
  // The existing pill (icon, colour, shape) is reused as is; without a documentId it stays a plain, non-clickable pill.
  const chip = docChipProps({ type, doc: { id: link.documentId, documentNo: link.documentNo }, ui, navigate: NOOP, title });
  const path = link.documentId ? `${DOCUMENT_CHIP_TYPES[type].routePrefix}/${encodeURIComponent(link.documentId)}` : null;
  return (
    <li data-testid={`invoice-inbox-match-link-${lineKey}-${index}`}>
      <span
        className="inline-flex max-w-full"
        data-testid={`invoice-inbox-match-pill-${lineKey}-${index}`}
        data-navigable={path ? 'true' : 'false'}
        onAuxClick={path ? (event) => { if (event.button === 1) go(path, event); } : undefined}>
        <DocChip {...chip} onClick={path ? (event) => go(path, event) : undefined} data-testid="DocChip__invoice-inbox-matching" />
      </span>
    </li>
  );
}

function MatchingLine({ line, index, ui, go }) {
  const state = matchingLineState(line);
  const lineKey = line.lineNo ?? index;
  return (
    <li
      className="flex flex-col gap-1 rounded-lg border border-border px-3 py-2 text-sm"
      data-testid={`invoice-inbox-match-line-${lineKey}`}
      data-state={state}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium" data-testid={`invoice-inbox-match-product-${lineKey}`}>
          {line.lineNo != null ? `${line.lineNo} · ` : ''}{line.productName}
        </span>
        <span className="tabular-nums text-muted-foreground" data-testid={`invoice-inbox-match-invoiced-${lineKey}`}>
          {ui('invoiceInboxMatchInvoiced', { qty: formatQty(line.invoicedQty) })}
        </span>
      </div>
      {line.links.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-muted-foreground">
          {line.links.map((link, i) => (
            <LinkRow
              key={`${link.kind}-${link.documentNo}-${link.lineNo}-${i}`}
              link={link}
              index={i}
              lineKey={lineKey}
              ui={ui}
              go={go}
              data-testid="LinkRow__invoice-inbox-matching" />
          ))}
        </ul>
      )}
      {state === 'unlinked' && (
        <p className="text-muted-foreground" data-testid={`invoice-inbox-match-none-${lineKey}`}>{ui('invoiceInboxMatchNotLinked')}</p>
      )}
      {line.unlinkedQty > 0 && state !== 'unlinked' && (
        <p className="font-medium text-status-warning-foreground" data-testid={`invoice-inbox-match-unlinked-${lineKey}`}>
          {ui('invoiceInboxMatchUnlinkedQty', { qty: formatQty(line.unlinkedQty) })}
        </p>
      )}
    </li>
  );
}

/**
 * ETP-6520 — the per-line matching result shown after confirming ONE document from the Invoice
 * Inbox: per invoice line the product, the invoiced quantity, each receipt/order link and the
 * quantity left unlinked (highlighted). A line without any link shows a neutral "not linked"
 * state. Renders nothing without lines. The page opens it only when some line has a link.
 *
 * @param {{ open: boolean, documentNo?: string|null, invoiceId?: string|null, matching: object[], onClose: () => void,
 *   onNavigate?: (path: string) => void }} props
 *   `onNavigate` receives an in-app path (`/goods-receipt/<id>`); a link without `documentId` renders as a plain pill
 *   `matching` is `normalizeMatching(answer.matching)`
 */
function InvoiceInboxMatchingResultDialogView({ open, documentNo = null, invoiceId = null, matching, onClose, onNavigate }) {
  const ui = useUI();
  if (!matching?.length) return null;
  // Plain click: close the dialog, then go in this tab. Ctrl/Cmd/Shift/middle click: the same route in a new tab, dialog kept.
  const go = (path, event) => {
    if (wantsNewTab(event)) {
      window.open(`${window.location.origin}${getRouterBase()}${path}`, '_blank', 'noopener');
      return;
    }
    onClose?.();
    onNavigate?.(path);
  };
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose?.(); }} data-testid="Dialog__invoice-inbox-matching">
      <DialogContent className="max-w-xl" data-testid="invoice-inbox-matching-dialog">
        <DialogHeader data-testid="DialogHeader__invoice-inbox-matching">
          <DialogTitle data-testid="invoice-inbox-matching-title">
            {documentNo ? ui('invoiceInboxMatchTitleWithNo', { documentNo }) : ui('invoiceInboxMatchTitle')}
          </DialogTitle>
          <DialogDescription data-testid="invoice-inbox-matching-summary">
            {matchingSummaryText(matching, ui)}
          </DialogDescription>
        </DialogHeader>
        <ul className="flex max-h-[50vh] flex-col gap-2 overflow-y-auto" data-testid="invoice-inbox-matching-lines">
          {matching.map((line, index) => <MatchingLine key={`${line.lineNo}-${index}`} line={line} index={index} ui={ui} go={go} data-testid="MatchingLine__invoice-inbox-matching" />)}
        </ul>
        <PopupFooter data-testid="PopupFooter__invoice-inbox-matching">
          {invoiceId && (
            <PopupButton
              variant="brand"
              labelOnly
              onClick={(event) => go(purchaseInvoicePath(invoiceId), event)}
              data-testid="invoice-inbox-matching-view-invoice">
              {documentNo ? ui('invoiceInboxMatchViewInvoiceWithNo', { documentNo }) : ui('invoiceInboxMatchViewInvoice')}
            </PopupButton>
          )}
          <PopupButton variant="secondary" onClick={onClose} data-testid="invoice-inbox-matching-close">
            {ui('close')}
          </PopupButton>
        </PopupFooter>
      </DialogContent>
    </Dialog>
  );
}

const RoutedView = (props) => <InvoiceInboxMatchingResultDialogView {...props} onNavigate={useNavigate()} data-testid="InvoiceInboxMatchingResultDialogView__invoice-inbox-matching" />;

/** Inside the app's router the links navigate client-side; outside it (a unit test) a plain location change. */
const plainNavigate = (path) => { window.location.assign(`${getRouterBase()}${path}`); };

export default function InvoiceInboxMatchingResultDialog(props) {
  const inRouter = useInRouterContext();
  return inRouter
    ? <RoutedView {...props} data-testid="RoutedView__invoice-inbox-matching" />
    : <InvoiceInboxMatchingResultDialogView
      {...props}
      onNavigate={props.onNavigate ?? plainNavigate}
      data-testid="InvoiceInboxMatchingResultDialogView__invoice-inbox-matching" />;
}
