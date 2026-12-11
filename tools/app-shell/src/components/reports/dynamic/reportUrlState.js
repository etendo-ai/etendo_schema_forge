import { parseCalendarDate, todayCalendarISO } from '@/lib/dateOnly.js';
import { stockCompareModes } from './stockReport.js';

/**
 * ETP-6239 — the interactive reports' selections in the URL, so F5, a bookmark or a shared link
 * restores them. Engine-level and pure (state ⇄ query string): nothing here names a report. What a
 * report persists is derived from its own definition (`report.parameters`, the contract's):
 *
 *   - `orgId`                    when it declares an org parameter;
 *   - `dateFrom` + `dateTo`      when it declares both as date parameters (written and read as a pair);
 *   - each picker                every visible `search` parameter on a selector the panel offers
 *                                (`PICKER_SELECTORS`), its ids comma-joined;
 *   - `columns`                  when it declares a `columns` parameter (Mes / Trimestre);
 *   - `compare`                  when it declares `compareTo`;
 *   - `splitBy`                  when it declares `splitBy`.
 *
 * ETP-6084: a chart-tree report also persists `groupBy`, its option toggles and `compareMovements` (see `chartSpec`).
 * ETP-6417: a grouped-listing report (`tree: 'groups'`, the Stock report) persists the same `groupBy` and toggles, plus its
 *   single date (`dateTo`), the comparison (`compare` + `compareDate`), `thenBy`, `measure` and the sort (see `groupsSpec`).
 * ETP-6513: every visible `list` parameter (its values comma-joined, each one of its `options`) and `number`
 * parameter (digits only).
 *
 * Only what differs from the default is written, so an untouched period stays out and tomorrow still
 * opens on "1 January to today". The URL is user input: every value is checked and an invalid one is
 * ignored (its default stays). Names of picked items are NOT in the URL (they would be unchecked text
 * shown as a label and printed in the export header): the view resolves them by id.
 */

// ETP-6618: `tax` and `tax-category` (the Tax Report's filters; ReportSelectorsServlet resolves both by `ids`).
export const PICKER_SELECTORS = Object.freeze(['bpartner', 'bpartner-customer', 'bpartner-vendor', 'product', 'product-all', 'project', 'costcenter', 'account', 'warehouse', 'product-category', 'tax', 'tax-category']);
const ENUMS = {
  compare: ['same-last-year', 'previous'],
  // ETP-6417: the Stock report's display options (its comparisons are the contract's `compareDate.compareModes`).
  measure: ['units', 'value'], // 'both' is the default, never written
  sortBy: ['name', 'qty', 'value'],
  sortDir: ['asc', 'desc'],
  columns: ['month', 'quarter'], // 'total' is the default, never written
  splitBy: ['org', 'bpartner', 'product'],
};
const ID = /^[A-Za-z0-9_-]{1,64}$/;
// Mirrors ReportSelectorsServlet MAX_IDS: the `ids` lookup resolves at most this many, so a filter holds at most this many.
export const MAX_PICKER_IDS = 100;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER = /^\d{1,9}$/;

/**
 * The controls `report` offers (the panel shows exactly these, and the URL persists exactly these):
 * ETP-6084: Columnas (month / quarter, ETP-6293) has its own marker, the `columns` parameter, apart from the
 * comparison (`compareTo`): a report can offer the comparison without the period columns. The split is `splitBy`.
 */
export function reportOffers(report) {
  const has = (name) => (report?.parameters || []).some((p) => p.name === name);
  return { columns: has('columns'), compare: has('compareTo'), splitBy: has('splitBy') };
}

/**
 * ETP-6084: what a chart-tree report adds to the URL: its option toggles (with their defaults), the grouping (the
 * values it accepts) and "Comparar también movimientos". Also the General Ledger's (`body: 'ledger'`, ETP-6512).
 * Empty for any other report, so the P&L's URL is unchanged.
 */
function chartSpec(report) {
  const params = report?.parameters || [];
  // ETP-6512: the General Ledger view persists its toggles and its grouping the same way; ETP-6417: so does a grouped listing.
  if (report?.tree !== 'chart' && report?.tree !== 'groups' && report?.body !== 'ledger') return { toggles: [], groupBy: null, movements: false };
  const declared = params.find((p) => p.name === 'groupBy');
  const declaredValues = declared && (declared.options ?? params.filter((p) => p.groupByValue).map((p) => ({ value: p.groupByValue }))).map((o) => o.value).filter(Boolean);
  // A grouped listing can also be shown flat ('none', "Sin agrupar"): the value its `groupBy` takes for no grouping.
  const values = report.tree === 'groups' && declaredValues ? [...declaredValues, 'none'] : declaredValues;
  return {
    toggles: params.filter((p) => p.type === 'toggle' && !p.hidden && p.name !== 'compareTo').map((p) => ({ name: p.name, default: p.default === true || p.default === 'true' })),
    groupBy: values ?? null,
    movements: (report.amountColumns || []).some((a) => a.compare === 'optional'),
  };
}

/**
 * ETP-6417: what a grouped-listing report (`tree: 'groups'`) adds: the single date (a report with `dateTo` and no `dateFrom`),
 * the comparison (declared by `compareDate`), the second grouping level (`thenBy`'s options), the display measure (`measure`'s
 * options) and the sort. Empty for any other report, so the accounting reports' URLs are unchanged.
 */
function groupsSpec(report) {
  const none = { date: false, compare: false, thenBy: null, measure: false, sort: false };
  // ETP-6631: the aging report (`body: 'aging'`) is a balance at one date: its `currentDate` is persisted as `dateTo`, nothing else of a grouped listing.
  if (report?.body === 'aging') return { ...none, date: (report.parameters || []).some((p) => p.name === 'currentDate' && p.type === 'date') };
  if (report?.tree !== 'groups') return none;
  const params = report.parameters || [];
  return {
    date: params.some((p) => p.name === 'dateTo' && p.type === 'date') && !params.some((p) => p.name === 'dateFrom'),
    // The comparisons the contract offers (`compareDate.compareModes`, in its order): false for a report with no comparison.
    compare: params.some((p) => p.name === 'compareDate') ? stockCompareModes(params) : false,
    thenBy: params.find((p) => p.name === 'thenBy' && !p.hidden)?.options?.map((o) => o.value).filter(Boolean) ?? null,
    measure: params.some((p) => p.name === 'measure'),
    sort: true,
  };
}

/** What `report` persists, derived from its parameters. */
export function urlStateSpec(report) {
  const params = report?.parameters || [];
  const has = (name) => params.some((p) => p.name === name);
  const isDate = (name) => params.some((p) => p.name === name && p.type === 'date');
  return {
    org: has('orgId'),
    period: isDate('dateFrom') && isDate('dateTo'),
    pickers: params.filter((p) => p.type === 'search' && !p.hidden && PICKER_SELECTORS.includes(p.selector)).map((p) => ({ name: p.name, selector: p.selector, ...(p.multi ? { multi: true } : {}) })),
    controls: Object.entries(reportOffers(report)).filter(([, on]) => on).map(([key]) => key),
    chart: chartSpec(report),
    groups: groupsSpec(report),
    lists: params.filter((p) => p.type === 'list' && !p.hidden && Array.isArray(p.options)).map((p) => ({ name: p.name, values: p.options.map((o) => o.value) })),
    numbers: params.filter((p) => p.type === 'number' && !p.hidden).map((p) => p.name),
    // ETP-6631: a number with a declared default can be emptied on purpose (an aging bracket: empty = no more brackets), so an empty value is written and read explicitly.
    emptiable: params.filter((p) => p.type === 'number' && !p.hidden && p.default != null).map((p) => p.name),
  };
}

/** Every query-string key `report` owns: what a write clears (and sets back when it differs from the default). */
export function reportUrlKeys(report) {
  const spec = urlStateSpec(report);
  const { toggles, groupBy, movements } = spec.chart;
  const { date, compare, thenBy, measure, sort } = spec.groups;
  return [...(spec.org ? ['orgId'] : []), ...(spec.period ? ['dateFrom', 'dateTo'] : []), ...spec.controls, ...spec.pickers.map((p) => p.name),
    ...(groupBy ? ['groupBy'] : []), ...toggles.map((t) => t.name), ...(movements ? ['compareMovements'] : []),
    ...(date ? ['dateTo'] : []), ...(compare ? ['compare', 'compareDate'] : []), ...(thenBy ? ['thenBy'] : []), ...(measure ? ['measure'] : []), ...(sort ? ['sortBy', 'sortDir'] : []),
    ...spec.lists.map((l) => l.name), ...spec.numbers,
    // `_display_*` names are neither written nor read (see above); listing them only lets a write drop one an old link carried.
    ...spec.pickers.map((p) => `_display_${p.name}`)];
}

/** A real calendar day `yyyy-MM-dd` (2026-02-30 is not one), or null. */
function validDay(raw) {
  if (!DATE.test(raw ?? '')) return null;
  const d = parseCalendarDate(raw);
  return d && todayCalendarISO(d) === raw ? raw : null;
}

/**
 * The view state patch a query string carries for `report`: only valid values. `orgIds` is the list
 * the org picker can offer; a restored org outside it (unknown, or `0`/`*`) is ignored, so a link
 * can never point the report at an org the user cannot choose.
 */
export function readReportUrlState(search, report, { orgIds = [] } = {}) {
  const spec = urlStateSpec(report);
  const q = new URLSearchParams(search || '');
  return {
    ...readOrg(q, spec, orgIds),
    ...readPeriod(q, spec),
    ...readControls(q, spec, orgIds),
    ...readPickers(q, spec),
    ...readChartOptions(q, spec),
    ...readGroupsOptions(q, spec),
    ...readListsAndNumbers(q, spec),
  };
}

/** A list keeps its values only when every one is an option (deduplicated); a number only when it is digits. */
function readListsAndNumbers(q, spec) {
  const patch = {};
  for (const { name, values } of spec.lists) {
    const picked = [...new Set((q.get(name) || '').split(',').filter(Boolean))];
    if (picked.length && picked.every((v) => values.includes(v))) patch[name] = picked.join(',');
  }
  for (const name of spec.numbers) {
    if (NUMBER.test(q.get(name) ?? '')) patch[name] = q.get(name);
    else if (q.get(name) === '' && spec.emptiable.includes(name)) patch[name] = '';
  }
  return patch;
}

function readOrg(q, spec, orgIds) {
  const orgId = q.get('orgId');
  return spec.org && orgId && ID.test(orgId) && new Set(orgIds).has(orgId) ? { orgId } : {};
}

/** A period is both bounds, in order; half of one or a reversed one is ignored as a whole. */
function readPeriod(q, spec) {
  if (!spec.period) return {};
  const from = validDay(q.get('dateFrom'));
  const to = validDay(q.get('dateTo'));
  return from && to && from <= to ? { dateFrom: from, dateTo: to } : {};
}

function readControls(q, spec, orgIds) {
  const patch = {};
  for (const key of spec.controls) {
    const v = q.get(key);
    if (ENUMS[key].includes(v)) patch[key] = v;
  }
  // The Organización split only exists for a role that reaches more than one org (the panel hides it otherwise).
  if (patch.splitBy === 'org' && orgIds.length <= 1) delete patch.splitBy;
  return patch;
}

function readPickers(q, spec) {
  const patch = {};
  for (const { name } of spec.pickers) {
    // A list beyond the cap keeps its first MAX_PICKER_IDS; an invalid id drops the whole value.
    const ids = [...new Set((q.get(name) || '').split(',').filter(Boolean))].slice(0, MAX_PICKER_IDS);
    if (ids.length && ids.every((id) => ID.test(id))) patch[name] = ids.join(',');
  }
  return patch;
}

function readChartOptions(q, spec) {
  const patch = {};
  const { toggles, groupBy, movements } = spec.chart;
  const group = q.get('groupBy');
  if (groupBy && group && groupBy.includes(group)) patch.groupBy = group;
  for (const t of toggles) if (['true', 'false'].includes(q.get(t.name))) patch[t.name] = q.get(t.name) === 'true';
  if (movements && q.get('compareMovements') === 'true') patch.compareMovements = true;
  return patch;
}

/** The comparison a grouped listing offers: one of its modes; a custom one only with a valid `compareDate` (without it, no comparison at all). */
function readGroupsCompare(q, modes) {
  const mode = q.get('compare');
  if (!modes || !modes.includes(mode)) return {};
  if (mode !== 'custom') return { compare: mode };
  const custom = validDay(q.get('compareDate'));
  return custom ? { compare: mode, compareDate: custom } : {};
}

/** ETP-6417: the single date, the comparison, `thenBy`, `measure` and the sort of a grouped-listing report; only valid values. */
function readGroupsOptions(q, spec) {
  const patch = {};
  const { date, compare, thenBy, measure, sort } = spec.groups;
  const day = date ? validDay(q.get('dateTo')) : null;
  if (day) patch.dateTo = day;
  Object.assign(patch, readGroupsCompare(q, compare));
  const then = q.get('thenBy');
  if (thenBy && then && thenBy.includes(then)) patch.thenBy = then;
  if (measure && ENUMS.measure.includes(q.get('measure'))) patch.measure = q.get('measure');
  if (sort && ENUMS.sortBy.includes(q.get('sortBy'))) {
    patch.sortBy = q.get('sortBy');
    patch.sortDir = ENUMS.sortDir.includes(q.get('sortDir')) ? q.get('sortDir') : 'asc';
  }
  return patch;
}

/**
 * The query string for `state`: the current `search` with this report's keys replaced by those that
 * differ from `defaults` (`{ orgId, dateFrom, dateTo }`; an empty state date is simply not written).
 * Keys that are not the report's (`report`, `category`) are left as they are.
 */
export function writeReportUrlState(search, state, report, defaults = {}) {
  const spec = urlStateSpec(report);
  const q = new URLSearchParams(search || '');
  for (const key of reportUrlKeys(report)) q.delete(key);
  // ETP-6512: `src` says how the report was reached (read once, when it opens); dropped here so a reload is not a drill-down.
  q.delete('src');
  const put = (key, value, def = '') => { if (value && value !== def) q.set(key, value); };
  if (spec.org) put('orgId', state.orgId, defaults.orgId);
  if (periodDiffersFromDefault(spec, state, defaults)) {
    q.set('dateFrom', state.dateFrom);
    q.set('dateTo', state.dateTo);
  }
  for (const key of spec.controls) put(key, state[key], key === 'columns' ? 'total' : '');
  for (const { name } of spec.pickers) put(name, state[name]);
  writeChartState(q, spec.chart, state, put);
  writeGroupsOptions(q, spec, state, defaults);
  for (const name of spec.lists.map((l) => l.name)) put(name, state[name]);
  // ETP-6631: a number at the default its contract declares (the aging brackets, 30 / 60 / 90 / 120) is not written, like every other default.
  for (const name of spec.numbers) {
    put(name, state[name], numberDefault(report, name));
    // An emptied number whose contract default is not empty must survive a reload: written as `name=`.
    if (spec.emptiable.includes(name) && state[name] === '') q.set(name, '');
  }
  const out = q.toString();
  return out ? `?${out}` : '';
}

/** The default a `number` parameter declares, as text ('' when none). */
function numberDefault(report, name) {
  const declared = (report?.parameters || []).find((p) => p.name === name)?.default;
  return declared == null ? '' : String(declared);
}

function writeGroupsOptions(q, spec, state, defaults) {
  const { date, compare, thenBy, measure, sort } = spec.groups;
  if (date && state.dateTo && state.dateTo !== defaults.dateTo) q.set('dateTo', state.dateTo);
  if (compare && state.compare) {
    q.set('compare', state.compare);
    if (state.compare === 'custom' && state.compareDate) q.set('compareDate', state.compareDate);
  }
  if (thenBy && state.thenBy && state.thenBy !== 'none') q.set('thenBy', state.thenBy);
  if (measure && state.measure && state.measure !== 'both') q.set('measure', state.measure);
  if (sort && state.sortBy) {
    q.set('sortBy', state.sortBy);
    q.set('sortDir', state.sortDir === 'desc' ? 'desc' : 'asc');
  }
}

/** The chart-tree keys: the grouping, each option toggle that differs from its default, and `compareMovements`. */
function writeChartState(q, chart, state, put) {
  if (chart.groupBy) put('groupBy', state.groupBy);
  for (const t of chart.toggles) if (t.name in state && Boolean(state[t.name]) !== t.default) q.set(t.name, String(Boolean(state[t.name])));
  if (chart.movements && state.compareMovements) q.set('compareMovements', 'true');
}

/** Both bounds set and not the defaults: the only case in which the period is written. */
function periodDiffersFromDefault(spec, state, defaults) {
  if (!spec.period || !state.dateFrom || !state.dateTo) return false;
  return !(state.dateFrom === defaults.dateFrom && state.dateTo === defaults.dateTo);
}
