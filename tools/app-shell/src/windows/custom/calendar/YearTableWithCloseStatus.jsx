import { createContext, forwardRef, useContext, useMemo } from 'react';
import { DataTable } from '@/components/contract-ui';
import { useUI, useLabel } from '@/i18n';
import { useGridView } from '@/hooks/useGridView.js';
import { GridViewControls } from '@/components/contract-ui/GridViewControls.jsx';
import { useFeatureFlag, GRID_COLUMN_VIEWS } from '@/lib/flags';
import { YEAR_PERIOD_STATUS_LABELS, YEAR_PERIOD_STATUS_VARIANTS } from './yearPeriodStatus.jsx';

// ETP-5592 CP-1/CP-2/CP-4: Año fiscal · Estado · Descripción, widths by content. Every column is
// a real AD column: the status is the stored computed `C_Year.EM_Etgo_Period_Status`, so it sorts,
// filters, and — being the list's `status` column — feeds the toolbar's "Todos los estados"
// dropdown (ListFilterBar). It replaced a synthetic per-row "Año cerrado" cell that fired one
// request per row and could not be filtered.
const columns = [
  { key: 'fiscalYear', column: 'Year', type: 'string', label: 'Fiscal Year', required: true, headClass: 'w-[160px]', cellClass: 'w-[160px]' },
  {
    key: 'etgoPeriodStatus',
    column: 'EM_Etgo_Period_Status',
    type: 'status',
    label: 'Estado',
    labels: { es_ES: 'Estado', es_AR: 'Estado', en_US: 'Status' },
    enumLabels: YEAR_PERIOD_STATUS_LABELS,
    enumVariants: YEAR_PERIOD_STATUS_VARIANTS,
    headClass: 'w-[280px]',
    cellClass: 'w-[280px]',
  },
  { key: 'description', column: 'Description', type: 'string', label: 'Description' },
];

const filters = [];

// ETP-5577: the fiscal year the First Steps card calls current (`useCalendarReview().year`, the
// year containing today), provided by CalendarWindow from the review state it already fetched.
export const CurrentFiscalYearContext = createContext(null);

// Marks the Year cell of that year so the "Ver guía" tour targets it instead of the first row,
// which is the newest year and may have no periods. A block span inside the cell, not a row
// attribute: the tour listens for clicks on it, so the row's selection checkbox cannot advance
// the step. When the current year is unknown or not in the list, the first row is marked.
function withCurrentYearMarker(currentYear, rows) {
  const list = rows ?? [];
  const marked = (list.find((r) => currentYear != null && String(r.fiscalYear) === String(currentYear))
    ?? list[0])?.id;
  return columns.map((col) => (col.key !== 'fiscalYear' ? col : {
    ...col,
    render: (row) => (
      <span className="block" {...(marked != null && row.id === marked ? { 'data-current-fiscal-year': '' } : {})}>
        {row.fiscalYear}
      </span>
    ),
  }));
}

const YearTableWithCloseStatus = forwardRef(function YearTableWithCloseStatus(props, ref) {
  const currentYear = useContext(CurrentFiscalYearContext);
  const ui = useUI();
  const t = useLabel(props.labelOverrides);
  const gridColumnViews = useFeatureFlag(GRID_COLUMN_VIEWS);
  const tableColumns = useMemo(
    () => withCurrentYearMarker(currentYear, props.data), [currentYear, props.data]);
  // Calendar composes the fiscal-calendar entity outside WindowLoader's standard list
  // rollout. An eligible ListView host retains ownership of its controller and toolbar.
  const inheritedGridView = props.gridView?.availableKeys?.length > 0;
  const gridColumns = props.columns ?? tableColumns;
  const gridView = useGridView({
    spec: 'fiscal-calendar',
    entity: 'year',
    columns: gridColumns,
    data: props.data ?? [],
    enabled: gridColumnViews && !inheritedGridView,
    apiBaseUrl: props.apiBaseUrl,
  });
  return (
    <>
      {gridView.enabled && <GridViewControls
        gridView={gridView}
        gridColumns={gridColumns}
        ui={ui}
        t={t}
        data-testid="GridViewControls__413aee" />}
      <DataTable
        ref={ref}
        columns={tableColumns}
        filters={filters}
        {...props}
        gridView={inheritedGridView ? props.gridView : gridView}
        data-testid="DataTable__413aee" />
    </>
  );
});

// Read by ListView before the table renders (sort/filter state and the status dropdown).
YearTableWithCloseStatus.listColumns = columns;

export default YearTableWithCloseStatus;
