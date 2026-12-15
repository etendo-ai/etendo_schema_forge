/**
 * ETP-6591 — columns a list surface adds to the table it renders, without knowing which table that is: the custom
 * fields of the window, handed by ListView as `gridView.extraColumns` (hidden by default; the personal column view
 * shows them). They are appended after the table's own columns, and a key the table already declares keeps the
 * table's definition. A custom table only has to forward ListView's props (`gridView` included) to DataTable.
 *
 * @param {Array<object>} columns the table's own columns
 * @param {Array<object>|null|undefined} extraColumns the columns the surface adds
 * @returns {Array<object>} `columns` itself when there is nothing to add, otherwise a new array
 */
export function appendExtraColumns(columns, extraColumns) {
  if (!Array.isArray(extraColumns) || extraColumns.length === 0) return columns;
  const own = new Set(columns.map((col) => col.key));
  const extra = extraColumns.filter((col) => !own.has(col.key));
  return extra.length > 0 ? [...columns, ...extra] : columns;
}
