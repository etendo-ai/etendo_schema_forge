// All formatting helpers now come from the canonical
// templates/reports/helpers/report-html-helpers.js (both the on-screen HTML
// preview and the jsreport PDF/XLSX render path build their helper set from
// there — see buildJsreportHelpersString()). This report has no non-default
// formatNumber options, so this file declares no helper of its own.
//
// csvField is NO LONGER declared here: ETP-5032 promoted it to that canonical
// set, because it had been hand-copied into nine reports and every copy only
// quoted the value — none of them neutralized spreadsheet formula injection
// (CWE-1236, ADR-0004). template-csv.hbs keeps calling {{{csvField x}}}
// unchanged; the canonical helper now also prefixes an apostrophe when the
// value starts with a formula trigger.

// ETP-6239 — "sep 26 Comparado": a period group's label plus a sub-column caption, for the single
// header row of the CSV export (periodLabel and the rest are canonical helpers).
function periodCaption(label, caption) {
  return label + ' ' + caption;
}

// ETP-6722 CP-15: "Sí" when the row repeats amounts listed below it (a total heading, or a row whose children are
// listed right after it), so filtering the export to "No" sums without counting anything twice.
function subtotalLabel(rows, index, labels) {
  var row = rows[index];
  var next = rows[index + 1];
  var total = (row.isFormula && row.elementlevel === 'E') || (next != null && next.indent > row.indent);
  return total ? labels.subtotalYes : labels.subtotalNo;
}
