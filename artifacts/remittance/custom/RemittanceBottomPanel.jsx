import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PlusIcon } from '@phosphor-icons/react';
import { LinesEmptyState } from '@/components/contract-ui';
import { Tag } from '@/components/ui/tag';
import { useUI } from '@/i18n';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { ACTION_SLOT_WIDTH_PX } from '@/lib/linesActionSlot.js';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { resolveRowCurrency } from '@/lib/rowCurrency.js';
import { useCurrency } from '@/hooks/useCurrency';
import { REFRESHING_IMPORT_SAVE_OPTIONS } from '@/windows/custom/shared/importSaveOptions.js';
import { useSingleFlight } from '@/windows/custom/shared/useSingleFlight.js';
import SelectDueItemsModal from './SelectDueItemsModal';
import { recheckReadiness, refreshRemittanceInPlace } from './dueSettledLinesStore.js';
import { fetchLinesTotal } from './remittanceDueItemsApi.js';

/**
 * ETP-6148 — «Seleccionar desde factura» is offered on a remittance that is not processed and has
 * both its type and its account (the due items on offer depend on both). The record must also be
 * saved: the empty state saves it first (`onSave`), the with-lines trigger only renders for a
 * record that already has an id and saves its unsaved header edits first.
 */
export function canSelectDueItems(data) {
  return Boolean(data && !isProcessed(data) && data.remittanceType && data.financialAccount);
}

/** «R-0012 · Remesa marzo»: the picker's subtitle, the remittance being filled. */
export function remittanceSubtitle(data) {
  return [data?.documentNo, data?.name].filter(Boolean).join(' · ');
}

function isProcessed(data) {
  return data?.processed === true || data?.processed === 'Y';
}

// ETP-6516 (Figma): «+ Añadir facturas» is the primary (blue) button of the empty state; once there
// are lines it is a plain blue text link under the total row (14/20, no outline, left aligned).
const BUTTON_BASE = 'inline-flex items-center gap-1.5 self-start transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring';
const BUTTON_PRIMARY = `${BUTTON_BASE} h-8 rounded-lg px-3 text-sm leading-6 font-medium bg-primary text-primary-foreground hover:bg-primary/90`;
const BUTTON_LINK = `${BUTTON_BASE} rounded-md px-1 text-sm leading-5 font-medium text-primary hover:underline`;

function SelectFromInvoicesButton({ onClick, testId, primary = false }) {
  const ui = useUI();
  return (
    <button type="button" data-testid={testId} onClick={onClick} className={primary ? BUTTON_PRIMARY : BUTTON_LINK}>
      <PlusIcon size={14} weight="bold" aria-hidden="true" data-testid="FileInput__remittance" />
      {ui('remittanceSelectFromInvoices')}
    </button>
  );
}

/**
 * ETP-6516 (Figma «Fila Total») — the total is the LAST ROW of the lines table: full width, 36px, the
 * muted band with a top border, «Total» (14/20, 600) + a neutral badge with the line count on the
 * left, and the amount (14/20, 600) right-aligned under the last column. It lives in `bottomSection`,
 * outside the grid, so its insets mirror the grid's own chrome: the checkbox column's `px-2` on the
 * left and, on the right, whatever sits between the «A remesar» amount (the LAST column, product-owner
 * decision: this row sums it) and the row end. Read-only: the cell's 12px padding + the 48px right
 * spacer of every grid line (`LINE_RIGHT_SPACER_PX` in InlineLinesPanel; a test pins the value), the
 * trailing amount takes the action slot's place (`resolveTrailingColumn`). Editable: the amount is the
 * always-visible input of `ResettableAmountInput` (3px cell padding + 1px border + the `pr-8` that
 * keeps the number clear of the reset icon = 36px from the cell edge), then the 158px action slot and
 * the 48px spacer.
 *
 * Every line of the remittance, from the lines list's grid summary (falls back to the loaded lines).
 * Re-read whenever DetailView hands over a new lines array (after a selection, a delete, a process or
 * a reactivation). The currency is the lines' own (REM's `Currency` column, the financial account's).
 */
const LINE_CURRENCY_COLUMN = { currencyField: 'currency' };
export const LINES_GRID_CELL_PADDING_PX = 12;
export const LINES_GRID_RIGHT_SPACER_PX = 48;
export const LINES_GRID_LEFT_INSET_PX = 8;
/** Editable «A remesar» input: 3px cell padding + 1px border + 32px `pr-8` (reset icon room). */
export const LINES_GRID_IN_PLACE_INPUT_INSET_PX = 36;

/** Right inset, in px, that puts the total under the «A remesar» number, the last column (see above). */
export function totalRowRightInset(editable) {
  return editable
    ? LINES_GRID_IN_PLACE_INPUT_INSET_PX + ACTION_SLOT_WIDTH_PX + LINES_GRID_RIGHT_SPACER_PX
    : LINES_GRID_CELL_PADDING_PX + LINES_GRID_RIGHT_SPACER_PX;
}

const TOTAL_TEXT_STYLE = { fontSize: 14, lineHeight: '20px', fontWeight: 600, color: 'hsl(var(--foreground))' };

function RemittanceLinesTotal({ remittanceId, apiBaseUrl, lines, editable }) {
  const ui = useUI();
  const apiFetch = useApiFetch(apiBaseUrl);
  const [summary, setSummary] = useState(null);
  // The same resolution as the lines grid's amount cells. The line endpoint carries no `currency$_identifier`
  // (REM's `Currency` is a text SQL-logic column) and DetailView back-fills it with the session currency on
  // the rows it gives the grid, but hands `bottomSection` the raw `lines`; so the session currency is the
  // fallback here too (SEPA remittances are EUR only, ETP-6247).
  const sessionCurrency = useCurrency();
  useEffect(() => {
    let cancelled = false;
    fetchLinesTotal(apiFetch, remittanceId, lines).then((result) => {
      if (!cancelled) setSummary(result);
    });
    return () => { cancelled = true; };
  }, [apiFetch, remittanceId, lines]);
  if (!summary) return null;
  const currency = lines.map((l) => resolveRowCurrency(l, LINE_CURRENCY_COLUMN, sessionCurrency)).find(Boolean) ?? sessionCurrency;
  const one = summary.count === 1;
  return (
    <div
      data-testid="remittance-lines-total"
      role="group"
      aria-label={ui(one ? 'remittanceLinesTotalOne' : 'remittanceLinesTotal', { count: summary.count })}
      style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, height: 36,
        paddingLeft: LINES_GRID_LEFT_INSET_PX, paddingRight: totalRowRightInset(editable),
        background: 'hsl(var(--muted))',
        borderTop: '1px solid hsl(var(--sf-border-input))',
      }}
    >
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }} data-testid="remittance-lines-total-label">
        <span style={TOTAL_TEXT_STYLE} data-testid="remittance-lines-total-title">{ui('total')}</span>
        {/* `Tag` forwards no data-testid, hence the wrapper. */}
        <span data-testid="remittance-lines-total-count">
          <Tag
            variant="neutral"
            className="tracking-[-0.005em]"
            label={ui(one ? 'remittanceLinesCountOne' : 'remittanceLinesCount', { count: summary.count })} />
        </span>
      </span>
      <span style={{ ...TOTAL_TEXT_STYLE, fontVariantNumeric: 'tabular-nums' }} data-testid="remittance-lines-total-amount">
        {formatCurrency(currency, summary.total)}
      </span>
    </div>
  );
}

/** After adding invoices: refresh in place; without a registered record refresh, use the slot's `onRefresh`. */
function refreshAfterSelection(remittanceId, onRefresh) {
  if (refreshRemittanceInPlace(remittanceId)) return;
  onRefresh?.();
  recheckReadiness(remittanceId);
}

/**
 * Deleting a line does not move the remittance's `updated`, which is what «Antes de confirmar» re-reads
 * on, so the check is re-run here when lines disappear. Removals only: lines are added by the picker,
 * whose refresh already checks, and the first load of a record must not ask again.
 */
function useReadinessRecheckOnRemovedLines(remittanceId, lines) {
  const seen = useRef(null);
  useEffect(() => {
    const previous = seen.current;
    const switched = previous !== null && previous.id !== remittanceId;
    // Right after a record switch the previous record's lines are still handed over: not a baseline.
    const ids = switched && previous.lines === lines ? null : new Set((lines ?? []).map((line) => line.id));
    seen.current = { id: remittanceId, lines, ids };
    if (switched || !previous?.ids || !ids || ids.size >= previous.ids.size) return;
    if ([...ids].every((lineId) => previous.ids.has(lineId))) recheckReadiness(remittanceId);
  }, [remittanceId, lines]);
}

/**
 * Bottom section of the remittance detail. Remittance lines are never added inline (no POST), so
 * DetailView hides its whole add-line area — and with it `detailExtraActions` / `lineMenuActions`.
 * Once the remittance has lines this panel draws the «Seleccionar desde factura» trigger itself
 * (the panel-rendered pattern, `docs/ui-customization.md`). The empty state carries the same button.
 *
 * A selection (from here or from the empty state) refreshes the remittance in place
 * (`refreshRemittanceInPlace`, which also re-runs the SEPA readiness check), falling back to the slot's
 * `onRefresh`; deleting lines re-runs the check too. `onSave` saves unsaved header edits first, since
 * the refresh replaces the header form. The window has no
 * notes or related documents, so there is no LinesBottomSection to render below it; the lines
 * total is the panel's own (RemittanceLinesTotal). The footer is a column (ETP-6516, Figma): the
 * «Fila Total» row first, then the blue «+ Añadir facturas» text link under it (editable remittances
 * only); the total row is full width whether or not the link shows.
 */
export default function RemittanceBottomPanel({ data, recordId, apiBaseUrl, lines, isDocumentReadOnly, windowReadOnly, onRefresh, onSave }) {
  const [open, setOpen] = useState(false);
  const id = data?.id || recordId;
  // Both hooks run before the early return: the panel stays mounted when the last line is deleted.
  useReadinessRecheckOnRemovedLines(id, lines);
  const openPicker = useSingleFlight(async () => {
    if (onSave && !(await onSave())) return;
    setOpen(true);
  });
  const hasLines = Array.isArray(lines) && lines.length > 0;
  if (!hasLines || !id) return null;
  const readOnly = Boolean(isDocumentReadOnly || windowReadOnly);
  const showTrigger = !readOnly && canSelectDueItems(data);
  const handleSelectionSaved = () => {
    setOpen(false);
    refreshAfterSelection(id, onRefresh);
  };
  return (
    <div data-testid="remittance-lines-footer" style={{ display: 'flex', flexDirection: 'column' }}>
      <RemittanceLinesTotal
        remittanceId={id}
        apiBaseUrl={apiBaseUrl}
        lines={lines}
        editable={!readOnly}
        data-testid="RemittanceLinesTotal__remittance" />
      {showTrigger && (
        <div style={{ padding: '6px 8px' }}>
          <SelectFromInvoicesButton
            onClick={openPicker}
            testId="action-select-due-items"
            data-testid="SelectFromInvoicesButton__20d752" />
        </div>
      )}
      {open && createPortal(
        <SelectDueItemsModal
          remittanceId={id}
          apiBaseUrl={apiBaseUrl}
          subtitle={remittanceSubtitle(data)}
          expectedDate={data?.dueDate}
          onClose={() => setOpen(false)}
          onSuccess={handleSelectionSaved}
          data-testid="SelectDueItemsModal__panel" />,
        document.body,
      )}
    </div>
  );
}

function RemittanceLinesEmptyState({ data, recordId, apiBaseUrl, onRefresh, onSave, forceOpen, onForceOpenHandled }) {
  const ui = useUI();
  const [open, setOpen] = useState(false);

  // A NEW remittance is saved before the picker opens; the save remounts the detail on the
  // record's own route and DetailView re-opens the picker through `forceOpen`.
  useEffect(() => {
    if (!forceOpen) return;
    setOpen(true);
    onForceOpenHandled?.();
  }, [forceOpen, onForceOpenHandled]);

  const handleClick = useSingleFlight(async () => {
    if (onSave) {
      // Same convention as the invoice panels: an already saved, unedited record is not saved again.
      const ok = await onSave('order', REFRESHING_IMPORT_SAVE_OPTIONS);
      if (!ok) return;
    }
    setOpen(true);
  });

  const id = data?.id || recordId;
  const button = canSelectDueItems(data)
    ? <SelectFromInvoicesButton
    onClick={handleClick}
    testId="action-select-due-items-empty-state"
    primary
    data-testid="SelectFromInvoicesButton__20d752" />
    : null;

  return (
    <>
      <LinesEmptyState
        data={data}
        canAddLine={false}
        title={ui('remittanceLinesEmptyTitle')}
        description={ui('remittanceLinesEmptyDescription')}
        secondaryAction={button}
        appearance="figma"
        data-testid="LinesEmptyState__remittance" />
      {open && id && (
        <SelectDueItemsModal
          remittanceId={id}
          apiBaseUrl={apiBaseUrl}
          subtitle={remittanceSubtitle(data)}
          expectedDate={data?.dueDate}
          onClose={() => setOpen(false)}
          onSuccess={() => { setOpen(false); refreshAfterSelection(id, onRefresh); }}
          data-testid="SelectDueItemsModal__empty" />
      )}
    </>
  );
}

RemittanceBottomPanel.linesEmptyState = RemittanceLinesEmptyState;
RemittanceBottomPanel.showLineTotals = false;
