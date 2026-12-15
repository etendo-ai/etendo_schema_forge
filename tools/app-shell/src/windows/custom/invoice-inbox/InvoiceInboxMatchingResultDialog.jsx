import { CheckIcon } from '@phosphor-icons/react';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog.jsx';
import { Button } from '@/components/ui/button.jsx';
import { useUI } from '@/i18n';
import { formatGroupedNumber } from '@/lib/formatCurrency.js';
import { matchingLineState, matchingSummaryText } from './invoiceInboxConfirmModel.js';

/** Quantities are not money: grouped with the instance separators, up to two decimals. */
const formatQty = (value) => formatGroupedNumber(value, { maximumFractionDigits: 2 });

function LinkRow({ link, index, lineKey, ui }) {
  // A document without a number (some receipts have an empty documentno) uses the variant with no number token.
  const base = link.kind === 'receipt' ? 'invoiceInboxMatchLinkReceipt' : 'invoiceInboxMatchLinkOrder';
  const key = String(link.documentNo ?? '').trim() ? base : `${base}NoNumber`;
  return (
    <li data-testid={`invoice-inbox-match-link-${lineKey}-${index}`}>
      {ui(key, { documentNo: link.documentNo, line: link.lineNo ?? '', qty: formatQty(link.qty) })}
    </li>
  );
}

function MatchingLine({ line, index, ui }) {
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
 * @param {{ open: boolean, documentNo?: string|null, matching: object[], onClose: () => void }} props
 *   `matching` is `normalizeMatching(answer.matching)`
 */
export default function InvoiceInboxMatchingResultDialog({ open, documentNo = null, matching, onClose }) {
  const ui = useUI();
  if (!matching?.length) return null;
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
          {matching.map((line, index) => <MatchingLine key={`${line.lineNo}-${index}`} line={line} index={index} ui={ui} data-testid="MatchingLine__invoice-inbox-matching" />)}
        </ul>
        <DialogFooter data-testid="DialogFooter__invoice-inbox-matching">
          <Button type="button" size="sm" onClick={onClose} data-testid="invoice-inbox-matching-close">
            <CheckIcon aria-hidden="true" data-testid="CheckIcon__invoice-inbox-matching" />
            {ui('close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
