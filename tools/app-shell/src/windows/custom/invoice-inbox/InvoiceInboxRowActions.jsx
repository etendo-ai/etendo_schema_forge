import { ArrowsClockwiseIcon, PencilSimpleIcon, TrashIcon } from '@phosphor-icons/react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { ROW_ACTION_BUTTON_DESTRUCTIVE, ROW_ACTION_BUTTON_NEUTRAL } from '@/components/contract-ui/rowVisuals.js';
import { useUI } from '@/i18n';
import { isProcessingRow, isSelectableRow } from './invoiceInboxFilters.js';

/** Buttons the widest row shows (edit, reprocess, trash; the design's "Fila bandeja" hover state has no kebab). */
export const INVOICE_INBOX_ROW_ACTION_COUNT = 3;
/** Width of the widest band: `h-8 w-8` buttons (the shared row-action visuals) and the 2px gap between them. */
export const INVOICE_INBOX_ROW_ACTIONS_WIDTH_PX = INVOICE_INBOX_ROW_ACTION_COUNT * 32 + (INVOICE_INBOX_ROW_ACTION_COUNT - 1) * 2;

/** Whether a row shows hover actions at all: every row but a PROCESSING one (it cannot be opened, reprocessed or discarded). */
export function hasRowActions(row) {
  return !isProcessingRow(row);
}

/**
 * ETP-6361 (the design's "Fila bandeja" hover state): on row hover the TOTAL AMOUNT IS REPLACED, in the same right-aligned
 * slot, by these buttons. The band is absolutely positioned at the right edge of the Total cell's `relative` wrapper
 * (`InvoiceInboxTable.jsx`), over the amount, which the table hides at the same moment (`opacity-0`, it stays in the DOM and
 * in flow, so nothing shifts and screen readers still read it). Hidden at rest (`opacity-0`), shown on row hover and while
 * focus is anywhere in the row (`group-focus-within/row`), and also when it holds the focus itself, so every button is
 * reachable with Tab and visible when focused. While hidden it is also `pointer-events-none`, so a tap or click on the amount
 * (e.g. a touch tablet wider than 768 px) never hits an invisible button; it reaches the row and opens the review. No background: the row's own (lifted, white) hover card is behind it.
 */
const ACTIONS_CLASS = 'absolute inset-y-0 right-0 z-10 flex flex-row items-center justify-end gap-0.5 opacity-0 pointer-events-none group-hover/row:opacity-100 group-hover/row:pointer-events-auto group-focus-within/row:opacity-100 group-focus-within/row:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto';

function stop(event) {
  event.stopPropagation();
}

/** A button with a Radix tooltip (it also opens on keyboard focus). */
function ActionButton({ label, tooltip, className, onClick, testId, children }) {
  return (
    <Tooltip delayDuration={0} data-testid="Tooltip__invoice-inbox-row">
      <TooltipTrigger asChild data-testid="TooltipTrigger__invoice-inbox-row">
        <button
          type="button"
          aria-label={label}
          className={className}
          onClick={(event) => { stop(event); onClick?.(); }}
          data-testid={testId}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent data-testid="TooltipContent__invoice-inbox-row">{tooltip}</TooltipContent>
    </Tooltip>
  );
}

/**
 * ETP-6049 — the hover actions of an inbox row, rendered inside the Total cell (ETP-6361, see `ACTIONS_CLASS`), with the shared
 * row-action visuals (`rowVisuals.js`) and icons of `RowQuickActions`. The canonical `RowQuickActions` cannot
 * express this row: its Edit always runs `onEdit` under an "Edit" title and its trash is "Delete".
 *
 * - Edit (pencil): opens the review panel (ETP-6050, `onOpen(row)`), like a click on the row. Every non-PROCESSING row.
 * - Reprocess (circular arrows, ETP-6361): only on rows that can be reprocessed (`isSelectableRow`, the
 *   same set as discard); opens the reprocess confirmation for this row.
 * - Discard (red trash): only on rows that can be discarded (`isSelectableRow`: PENDING_REVIEW,
 *   ERROR, READY); opens the same confirmation as the batch bar, for this row.
 * - PROCESSING rows show no action (`hasRowActions`).
 * There is no "More" kebab (the design has none; the inert one is gone).
 */
export default function InvoiceInboxRowActions({ row, onDiscard, onReprocess, onOpen }) {
  const ui = useUI();
  if (!hasRowActions(row)) return null;
  const discardLabel = ui('invoiceInboxBulkDiscard');
  const reprocessLabel = ui('invoiceInboxReprocessAction');
  return (
    <TooltipProvider data-testid="TooltipProvider__invoice-inbox-row">
      <div className={ACTIONS_CLASS} onClick={stop} data-testid={`invoice-inbox-row-actions-${row.id}`}>
        <ActionButton
          label={ui('quickAction.edit')}
          tooltip={ui('quickAction.edit')}
          className={ROW_ACTION_BUTTON_NEUTRAL}
          onClick={() => onOpen?.(row)}
          testId={`invoice-inbox-row-edit-${row.id}`}
          data-testid="ActionButton__invoice-inbox-row">
          <PencilSimpleIcon className="h-5 w-5" aria-hidden="true" data-testid="IconicEditIcon__invoice-inbox-row" />
        </ActionButton>
        {isSelectableRow(row) && onReprocess && (
          <ActionButton
            label={reprocessLabel}
            tooltip={reprocessLabel}
            className={ROW_ACTION_BUTTON_NEUTRAL}
            onClick={() => onReprocess(row)}
            testId={`invoice-inbox-row-reprocess-${row.id}`}
            data-testid="ActionButton__invoice-inbox-row">
            <ArrowsClockwiseIcon className="h-5 w-5" aria-hidden="true" data-testid="IconicRefreshIcon__invoice-inbox-row" />
          </ActionButton>
        )}
        {isSelectableRow(row) && (
          <ActionButton
            label={discardLabel}
            tooltip={discardLabel}
            className={ROW_ACTION_BUTTON_DESTRUCTIVE}
            onClick={() => onDiscard?.(row)}
            testId={`invoice-inbox-row-discard-${row.id}`}
            data-testid="ActionButton__invoice-inbox-row">
            <TrashIcon className="h-5 w-5" aria-hidden="true" data-testid="IconicTrashIcon__invoice-inbox-row" />
          </ActionButton>
        )}
      </div>
    </TooltipProvider>
  );
}
