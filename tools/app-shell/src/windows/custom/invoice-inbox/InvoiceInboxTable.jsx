import { useMemo } from 'react';
import { DataTable } from '@/components/contract-ui';
import { useLocaleSwitch } from '@/i18n';
import { useCurrency } from '@/hooks/useCurrency';
import useMediaQuery from '@/hooks/useMediaQuery';
import { DEFAULT_SORT, isSelectableRow } from './invoiceInboxFilters.js';

/** Whether `sort` is the page's default order (`DEFAULT_SORT`); a missing sort counts as the default. */
export function isDefaultSort(sort) {
  return !sort || (sort.key === DEFAULT_SORT.key && sort.dir === DEFAULT_SORT.dir);
}
import InvoiceInboxRowActions, { hasRowActions } from './InvoiceInboxRowActions.jsx';
import {
  DocumentCell, InvoiceDateCell, NumberCell, StatusCell, TotalCell, UploadDateCell, VendorCell,
} from './InvoiceInboxCells.jsx';

const NO_FRESH_IDS = new Set();
/**
 * Below Tailwind's `md` the hover actions are not offered: on a 360-420 px screen the band would take most of the
 * Total cell, and touch screens have no hover either. A row click (or the file-name button) still opens the review
 * panel, and discard / reprocess stay reachable from the selection bar (select the row's checkbox).
 */
const NARROW_QUERY = '(max-width: 767px)';

/**
 * ETP-6361: the designer's column widths (Figma "Bandeja de facturas", 1440 frame, a 1376 px table body; the checkbox column is
 * 32 px there, 40 px in the shared table) and the floors this table uses. The content area of a 1440 px screen is ~1343 px, so
 * the Figma sum (1376) does not fit and the floors take the difference. What the shared `DataTable` allows: each column is
 * floored at `max(minWidth, its rendered header)` (131 px "Fecha de carga" + sort arrow, 122 px "Fecha factura"), and the one growing
 * column (Documento) at 320 px (`GROW_COLUMN_MIN_PX`), above its Figma 264. Floors: 40 + 131 + 320 + 280 + 132 + 122 + 164 + 148 = 1337.
 */
export const FIGMA_COLUMN_PX = Object.freeze({
  checkbox: 32, created: 124, fileName: 264, businessPartner: 300, orderReference: 172, invoiceDate: 124, status: 190, total: 170,
});
export const COLUMN_FLOOR_PX = Object.freeze({
  created: 124, fileName: 320, businessPartner: 280, orderReference: 132, invoiceDate: 112, status: 164,
});

/**
 * The Total column. On row hover its amount is replaced by the row's actions in the same right-aligned slot (the design's
 * "Fila bandeja" hover state), so it needs no room for a band: just the widest realistic amount and the cell's 12 px padding
 * on both sides. Measured (Inter bold 14 px): "-12.345.678,90 €" 124 px, "-1.234.567,89 €" 115 px. The three buttons
 * (3 x 32 + 2 x 2 = 100 px) fit that slot.
 */
const TOTAL_AMOUNT_PX = 124;
const TOTAL_CELL_PADDING_PX = 24;
export const TOTAL_MIN_WIDTH_PX = TOTAL_AMOUNT_PX + TOTAL_CELL_PADDING_PX;
/** Below 768 px there are no hover actions and the column only needs a short amount. */
export const NARROW_TOTAL_MIN_WIDTH_PX = 120;

/**
 * The Total cell. The amount stays in flow and in the DOM (screen readers read it, nothing shifts); when the row is hovered or has
 * focus inside it, it turns transparent (`group-hover/row` / `group-focus-within/row`, the row is `group/row`) and the row's
 * actions, absolutely positioned at the cell's right edge, show in its place. A row without actions (PROCESSING) keeps its amount.
 */
function TotalWithActions({ row, currency, actions }) {
  const swapped = Boolean(actions) && hasRowActions(row);
  return (
    <div className="relative flex min-h-8 w-full items-center justify-end">
      <span
        className={swapped ? 'group-hover/row:opacity-0 group-focus-within/row:opacity-0' : undefined}
        data-testid={`invoice-inbox-total-${row.id}`}
      >
        <TotalCell row={row} currency={currency} data-testid="TotalCell__2b9513" />
      </span>
      {swapped && actions(row)}
    </div>
  );
}

/**
 * ETP-6049 — the inbox grid on the shared `DataTable`.
 *
 * Every column is backed by a real `ETGO_INCOMING_DOCUMENT` column (`column:`) — the cells only
 * compose values the row already carries. `filterable: false`: this page filters through its
 * status tabs and its view bar, not per column. ETP-6361: every header sorts on the SERVER
 * (`sort` / `onSort(key)`, the column key is the API sort key); the shared table only draws the
 * arrow and never reorders the rows. A row click opens the review panel (ETP-6050, `onOpenRow(row)`;
 * the page ignores PROCESSING rows). PROCESSING, CONFIRMED and DISCARDED rows cannot be checked
 * (`isRowSelectable`).
 *
 * ETP-6361: `freshIds` (a `Set` of row ids, optional) are the documents delivered by uploads of this page
 * session: their first data cell draws a thin blue bar on the row's left edge (`UploadDateCell`).
 *
 * Row hover actions (edit, reprocess, discard, no kebab; wide screens only, see `NARROW_QUERY`) are drawn by `InvoiceInboxRowActions`
 * in the Total cell, in the slot of the amount, which they replace while the row is hovered or focused (the design's "Fila bandeja"
 * state; the shared `rowQuickActions` slot is not used: its reserved end-of-row column cost ~160 px). `onDiscardRow(row)` opens the
 * discard confirmation and the pencil calls `onOpenRow(row)`.
 *
 * Column widths: see `FIGMA_COLUMN_PX` / `COLUMN_FLOOR_PX` above (the floors add up to 1337 px, so the table fits a 1440 px screen, a
 * 1343 px scroller, without a horizontal scrollbar; Documento is the one growing column and keeps the leftover at wider screens).
 */
export default function InvoiceInboxTable({
  rows, loading, emptyState, ui, onSelectionChange, clearSelectionTrigger, onDiscardRow, onReprocessRow, onOpenRow,
  sort = DEFAULT_SORT, onSort, freshIds = NO_FRESH_IDS,
}) {
  const { locale } = useLocaleSwitch();
  const currency = useCurrency();
  const narrow = useMediaQuery(NARROW_QUERY);

  const rowActions = useMemo(() => (narrow ? undefined : (row) => (
    <InvoiceInboxRowActions
      row={row}
      onDiscard={onDiscardRow}
      onReprocess={onReprocessRow}
      onOpen={onOpenRow}
      data-testid="InvoiceInboxRowActions__2b9513" />
  )), [narrow, onDiscardRow, onReprocessRow, onOpenRow]);

  const columns = useMemo(() => {
    const label = (key) => ({ [locale]: ui(key) });
    return [
      {
        // Date columns: the shared table floors each column at max(minWidth, its rendered header), so the 124 / 112 px below are raised to the
        // header widths ("Fecha de carga" + sort arrow 131 px, "Fecha factura" 122 px); they only matter if a header ever gets shorter.
        key: 'created', column: 'Created', type: 'custom', filterable: false, minWidth: COLUMN_FLOOR_PX.created,
        labels: label('invoiceInboxColUploadDate'),
        render: (row) => <UploadDateCell row={row} locale={locale} ui={ui} fresh={freshIds.has(row.id)} data-testid="UploadDateCell__2b9513" />,
      },
      {
        key: 'fileName', column: 'File_Name', type: 'custom', required: true, filterable: false, grow: true, minWidth: COLUMN_FLOOR_PX.fileName,
        labels: label('invoiceInboxColDocument'),
        render: (row) => <DocumentCell row={row} ui={ui} onOpen={onOpenRow} data-testid="DocumentCell__2b9513" />,
      },
      {
        key: 'businessPartner', column: 'C_BPartner_ID', type: 'custom', filterable: false, minWidth: COLUMN_FLOOR_PX.businessPartner,
        labels: label('invoiceInboxColVendor'),
        render: (row) => <VendorCell row={row} ui={ui} data-testid="VendorCell__2b9513" />,
      },
      {
        key: 'orderReference', column: 'POReference', type: 'custom', filterable: false, minWidth: COLUMN_FLOOR_PX.orderReference,
        labels: label('invoiceInboxColNumber'),
        render: (row) => <NumberCell row={row} ui={ui} data-testid="NumberCell__2b9513" />,
      },
      {
        key: 'invoiceDate', column: 'DateInvoiced', type: 'custom', filterMode: 'date', filterable: false, minWidth: COLUMN_FLOOR_PX.invoiceDate,
        labels: label('invoiceInboxColDate'),
        render: (row) => <InvoiceDateCell row={row} locale={locale} data-testid="InvoiceDateCell__2b9513" />,
      },
      {
        key: 'status', column: 'Status', type: 'custom', required: true, filterMode: 'enumLabel', filterable: false, minWidth: COLUMN_FLOOR_PX.status,
        labels: label('invoiceInboxColStatus'),
        render: (row) => <StatusCell row={row} ui={ui} locale={locale} data-testid="StatusCell__2b9513" />,
      },
      {
        key: 'grandTotalAmount', column: 'GrandTotal', type: 'amount', filterable: false, minWidth: narrow ? NARROW_TOTAL_MIN_WIDTH_PX : TOTAL_MIN_WIDTH_PX,
        labels: label('invoiceInboxColTotal'),
        render: (row) => <TotalWithActions row={row} currency={currency} actions={rowActions} data-testid="TotalWithActions__2b9513" />,
      },
    ];
  }, [locale, ui, currency, freshIds, onOpenRow, narrow, rowActions]);

  // The wrapper is always there (the table is never remounted); its test id says whether the first-load skeleton is showing.
  return (
    <div aria-busy={loading ? 'true' : undefined} data-testid={loading ? 'invoice-inbox-table-loading' : 'invoice-inbox-table-wrap'}>
    <DataTable
      columns={columns}
      data={rows}
      loading={loading}
      showFooterTotals={false}
      selectable
      isRowSelectable={isSelectableRow}
      onSelectionChange={onSelectionChange}
      clearSelectionTrigger={clearSelectionTrigger}
      // The default order (newest upload first) draws no arrow, as in the design; any other order shows it. The server still sorts
      // either way, and the shared table never reorders the rows.
      sortColumn={isDefaultSort(sort) ? undefined : sort?.key}
      sortDirection={sort?.dir}
      onSort={onSort}
      onRowClick={onOpenRow}
      emptyState={emptyState}
      data-testid="invoice-inbox-table"
    />
    </div>
  );
}
