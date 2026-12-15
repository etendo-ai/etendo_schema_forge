import { buildJsreportHelpersString } from '../../../templates/reports/helpers/report-html-helpers.js';

// The Excel render path gets its helpers the way production does (report-api.js): the jsreport
// helper string built from the canonical set plus the report's own helpers.js, evaluated.
export function registerJsreportHelpers(hb, code) {
  const built = buildJsreportHelpersString(code);
  const names = [...built.matchAll(/^function\s+(\w+)\s*\(/gm)].map((m) => m[1]);
  // eslint-disable-next-line no-new-func
  const helpers = new Function(`${built}\nreturn { ${names.join(', ')} };`)();
  for (const [name, fn] of Object.entries(helpers)) hb.registerHelper(name, fn);
}

// ETP-6722 — an export CSV opens with the title and one "label,value" line per filter; the column header follows.
// Returns the lines from that header on (the partial-period note, when present, stays the last line). Tolerates the
// empty separator line after the filters, which the templates emit.
export function csvTableLines(csv, filterCount) {
  const lines = csv.trimEnd().split('\n').slice(1 + filterCount);
  while (lines[0] === '') lines.shift();
  return lines;
}
