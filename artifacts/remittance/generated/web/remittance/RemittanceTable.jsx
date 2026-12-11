import { forwardRef } from 'react';
import { DataTable, InlineLinesPanel } from '@/components/contract-ui';

// @sf-generated-start columns:remittance
const columns = [
  { key: 'documentNo', column: 'DocumentNo', type: 'multiField', title: 'documentNo', parts: [{"key":"documentNo","column":"DocumentNo","type":"string","label":"Document No."}] },
  { key: 'name', column: 'Name', type: 'string', label: 'Name', display: 'singleLine', required: true, maxLength: 60, minWidth: 200 },
  { key: 'remittanceType', column: 'REM_Remittance_Type_ID', type: 'selector', label: 'Remittance Type', display: 'singleLine', required: true, minWidth: 240 },
  { key: 'financialAccount', column: 'FIN_Financial_Account_ID', type: 'selector', label: 'Financial Account', display: 'singleLine', required: true, grow: true },
  { key: 'transactionDate', column: 'Datetrx', type: 'date', label: 'Transaction Date', required: true, minWidth: 120, dot: false },
  { key: 'dueDate', column: 'Duedate', type: 'date', label: 'Expected Date', required: true, minWidth: 120, dot: false },
  { key: 'remittanceStatus', column: 'Remittance_Status', type: 'status', label: 'Status', enumLabels: { 'PE': 'remittanceStatusPe', 'PR': 'remittanceStatusPr', 'SB': 'remittanceStatusSb', 'CT': 'remittanceStatusCt', 'PT': 'remittanceStatusPt', 'CP': 'remittanceStatusCp', 'PP': 'remittanceStatusPp', 'AN': 'remittanceStatusAn' }, enumVariants: {"PE":"neutral","PR":"warning","SB":"blue","CT":"success","PT":"success","CP":"caution","PP":"caution","AN":"destructive"}, required: true, minWidth: 170 },
  { key: 'etgoLineCount', column: 'EM_Etgo_Line_Count', type: 'number', labels: {"es_ES":"Documentos","es_AR":"Documentos","en_US":"Documents"}, label: 'Documents', minWidth: 110, computed: {"mode":"stored","refresh":"synchronous"} },
  { key: 'etgoTotalAmt', column: 'EM_Etgo_Total_Amt', type: 'amount', labels: {"es_ES":"Total","es_AR":"Total","en_US":"Total"}, label: 'Total', summable: false, minWidth: 120, computed: {"mode":"stored","refresh":"synchronous"} },
];
// @sf-generated-end columns:remittance

const filters = ['documentNo'];

// @sf-generated-start component:RemittanceTable
const RemittanceTable = forwardRef(function RemittanceTable(props, ref) {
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

// ETP-6654 — the module-level columns, readable before the table renders: ListView seeds its
// column state from it, so a restored sort/filter is resolved against the real backend keys
// (and permissions gating) in the FIRST list request instead of after onColumnsReady.
RemittanceTable.listColumns = columns;

export default RemittanceTable;
// @sf-generated-end component:RemittanceTable
