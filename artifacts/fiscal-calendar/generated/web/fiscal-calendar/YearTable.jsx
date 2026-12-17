import { forwardRef } from 'react';
import { DataTable, InlineLinesPanel } from '@/components/contract-ui';

// @sf-generated-start columns:year
const columns = [
  { key: 'fiscalYear', column: 'Year', type: 'string', label: 'Fiscal Year', required: true, maxLength: 10 },
  { key: 'etgoPeriodStatus', column: 'EM_Etgo_Period_Status', type: 'status', label: 'EM_Etgo_Period_Status', enumLabels: { 'C': 'emEtgoPeriodStatusC', 'N': 'emEtgoPeriodStatusN', 'O': 'emEtgoPeriodStatusO', 'P': 'emEtgoPeriodStatusP', 'M': 'emEtgoPeriodStatusM' }, computed: {"mode":"stored","refresh":"synchronous"} },
  { key: 'description', column: 'Description', type: 'string', label: 'Description', maxLength: 255 },
];
// @sf-generated-end columns:year

const filters = [];

// @sf-generated-start component:YearTable
const YearTable = forwardRef(function YearTable(props, ref) {
  // Inline-editable layout always uses InlineLinesPanel for existing rows so column
  // widths (flex layout) never shift when the add-row form opens. When addRow is
  // active we render a header-hidden, data-hidden DataTable below for just the
  // add-row form — it owns callouts, selectors, validation and the imperative flush
  // ref. The ref is forwarded to InlineLinesPanel so DetailView can flush pending
  // inline edits on global save.
  if (props.linesLayout === 'inlineEditable') {
    if (props.addRow?.active) {
      return (
        <>
          <InlineLinesPanel ref={ref} columns={columns} {...props} addRow={undefined} />
          <DataTable columns={columns} filters={filters} {...props} hideHeader hideDataRows />
        </>
      );
    }
    return <InlineLinesPanel ref={ref} columns={columns} {...props} />;
  }
  return <DataTable columns={columns} filters={filters} {...props} />;
});

// The module-level columns, readable before the table renders: ListView seeds its column state
// from it, so a restored sort/filter is resolved against the real backend keys (and permissions
// gating) in the FIRST list request instead of after onColumnsReady.
YearTable.listColumns = columns;

export default YearTable;
// @sf-generated-end component:YearTable
