import { forwardRef } from 'react';
import { DataTable, InlineLinesPanel } from '@/components/contract-ui';

// @sf-generated-start columns:taxCategory
const columns = [
  { key: 'name', column: 'Name', type: 'string', label: 'Name', required: true, maxLength: 60 },
  { key: 'default', column: 'IsDefault', type: 'boolean', label: 'Default', required: true },
];
// @sf-generated-end columns:taxCategory

const filters = ['name'];

// @sf-generated-start component:TaxCategoryTable
const TaxCategoryTable = forwardRef(function TaxCategoryTable(props, ref) {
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
TaxCategoryTable.listColumns = columns;

export default TaxCategoryTable;
// @sf-generated-end component:TaxCategoryTable
