/**
 * ETP-6511 — the base layout (template) every dynamic report renders in.
 *
 * `REPORT_LAYOUT` is the one place the arrangement is decided, for every report at once: flipping
 * `filtersSide` to 'right' puts "Personalizar informe" on the right of the report everywhere.
 * It is a code constant on purpose (not a user or tenant setting).
 *
 * A report can opt out of parts of the template through its contract's `layout` key (forwarded by
 * core's `buildReportDescriptor`). `resolveReportLayout` merges it over the defaults, which are
 * exactly today's behaviour, so a contract without `layout` renders as before.
 */
export const REPORT_LAYOUT = Object.freeze({
  filtersSide: 'left', // 'left' | 'right'
});

const FILTER_MODES = Object.freeze(['collapsible', 'fixed', 'none']);
const EXPORT_FORMATS = Object.freeze(['pdf', 'xlsx', 'csv', 'html']);
const AUTO_COLLAPSE_KEYS = Object.freeze(['columns', 'compare']);

export const DEFAULT_REPORT_LAYOUT = Object.freeze({
  filters: 'collapsible', // 'collapsible' | 'fixed' (always open) | 'none' (no panel)
  chips: true,
  exports: Object.freeze(['pdf', 'xlsx', 'csv']),
  autoCollapseOn: Object.freeze(['columns']), // what folds the panel by itself (Mes/Trimestre today)
  drill: true, // the shared side drill-down (ledger and result sheets)
  drillWidth: null, // px the side drill-down opens at (ETP-6711); null = the panel's own width. The user can still drag it
});

const listOf = (value, allowed, fallback) => (Array.isArray(value) ? allowed.filter((v) => value.includes(v)) : fallback);
const boolOf = (value, fallback) => (typeof value === 'boolean' ? value : fallback);

/**
 * The template features `report` keeps. Unknown keys and invalid values fall back to the default
 * (a contract typo must not break the view). Exports keep the template's order and are limited to
 * the contract's `outputs` when it declares them.
 */
export function resolveReportLayout(report) {
  const raw = report?.layout && typeof report.layout === 'object' ? report.layout : {};
  const d = DEFAULT_REPORT_LAYOUT;
  const outputs = Array.isArray(report?.outputs) ? report.outputs : null;
  return {
    filters: FILTER_MODES.includes(raw.filters) ? raw.filters : d.filters,
    chips: boolOf(raw.chips, d.chips),
    exports: listOf(raw.exports, EXPORT_FORMATS, d.exports).filter((f) => !outputs || outputs.includes(f)),
    autoCollapseOn: listOf(raw.autoCollapseOn, AUTO_COLLAPSE_KEYS, d.autoCollapseOn),
    drill: boolOf(raw.drill, d.drill),
    drillWidth: Number.isFinite(raw.drillWidth) && raw.drillWidth > 0 ? Math.round(raw.drillWidth) : d.drillWidth,
  };
}
