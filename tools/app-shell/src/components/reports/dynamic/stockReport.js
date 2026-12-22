/**
 * ETP-6417 — the pure parts of the interactive Stock report (`tree: 'groups'`): the comparison dates, the
 * request the view sends, the drill-down targets and the movements summary. No React and no report name:
 * what the report offers (labels, options, defaults) comes from its contract; the names below are the
 * answer's own (`/query` of a `tree: 'groups'` report, core `report-groups.js`).
 *
 * Every date is a local calendar day `yyyy-MM-dd` built through `dateOnly.js` (never `new Date(string)`).
 */
import { parseCalendarDate, todayCalendarISO } from '@/lib/dateOnly.js';
import { parseInstant } from '@/lib/instant.js';
import { BUCKET_LABELS, resolveMovementBucket } from '@/windows/custom/product/productMovements.js';

/** `report.tree` of a grouped-listing report: the groups view opens it, not the account-tree view. */
export const isGroupsReport = (report) => report?.tree === 'groups';

/** "Mostrar": which measures the table shows. */
export const STOCK_MEASURES = Object.freeze(['both', 'units', 'value']);

/** The comparisons the code can compute (`compareDateOf`): the end of the previous month, the same date one year back, or a date picked by hand. */
export const STOCK_COMPARE_MODES = Object.freeze(['previous-month', 'same-last-year', 'custom']);

/**
 * The comparisons a report offers: the ones its contract declares on `compareDate` (`compareModes`, in the contract's order, like
 * the Balance's `compareTo.compareModes`), limited to the ones `compareDateOf` can compute. None declared, none offered.
 */
export function stockCompareModes(params) {
  const declared = (params || []).find((p) => p.name === 'compareDate')?.compareModes;
  return Array.isArray(declared) ? declared.filter((m) => STOCK_COMPARE_MODES.includes(m)) : [];
}

/** The columns the table can be sorted by, as core's `sortBy` names them. */
export const STOCK_SORT_FIELDS = Object.freeze(['name', 'qty', 'value']);

const iso = (y, m, d) => todayCalendarISO(new Date(y, m, d));
const parts = (day) => {
  const d = parseCalendarDate(day);
  return [d.getFullYear(), d.getMonth(), d.getDate()];
};

/** `day` moved by `n` calendar days (negative = back), through the local-time constructor, so DST never skips a day. */
export function addDays(day, n) {
  const [y, m, d] = parts(day);
  return iso(y, m, d + n);
}

/** The last day of the month before the one `day` is in: 15/11/2026 → 31/10/2026. */
export function previousMonthEnd(day) {
  const [y, m] = parts(day);
  return iso(y, m, 0);
}

/** The same date one year back; a day the earlier year does not have falls on its last day (29/02/2028 → 28/02/2027). */
export function sameDateLastYear(day) {
  const [y, m, d] = parts(day);
  const monthLength = new Date(y - 1, m + 1, 0).getDate();
  return iso(y - 1, m, Math.min(d, monthLength));
}

/** The date a comparison `mode` stands for, '' for none (or for a custom mode with no valid date yet). */
export function compareDateOf(mode, dateTo, custom = '') {
  if (!dateTo) return '';
  if (mode === 'previous-month') return previousMonthEnd(dateTo);
  if (mode === 'same-last-year') return sameDateLastYear(dateTo);
  // A compared date is never after the stock date (nor in the future): then there is no comparison.
  if (mode === 'custom') return custom && custom <= dateTo && custom <= todayCalendarISO() ? custom : '';
  return '';
}

/**
 * The compared date a custom comparison keeps once `patch` is applied over `state`: never after the stock date. `clamped` is the
 * date it was brought back to (for the inline hint), '' when nothing changed.
 */
export function clampCompareDate({ compare, compareDate, dateTo }, patch = {}) {
  const nextDateTo = patch.dateTo ?? dateTo;
  const nextCompare = patch.compare ?? compare;
  const nextDate = 'compareDate' in patch ? patch.compareDate : compareDate;
  if (nextCompare !== 'custom' || !nextDate || !nextDateTo || nextDate <= nextDateTo) return { compareDate: nextDate, clamped: '' };
  return { compareDate: nextDateTo, clamped: nextDateTo };
}

/** The stock date is never in the future: an empty or later day is today. */
export function clampStockDate(day, today) {
  if (!day || day > today) return today;
  return day;
}

/**
 * The movements period of a product's drill-down: from the day after the compared date when comparing (so the opening
 * stock is the compared column and the closing stock the current one), otherwise from 1 January of the stock date's year,
 * to the stock date. A compared date that is not before the stock date has nothing between them: the year then.
 */
export function drillPeriod({ dateTo, compareDate }) {
  if (compareDate && compareDate < dateTo) return { dateFrom: addDays(compareDate, 1), dateTo, sinceCompare: true };
  return { dateFrom: `${dateTo.slice(0, 4)}-01-01`, dateTo, sinceCompare: false };
}

/**
 * The selector a picker of the Stock report really queries. The contract keeps `product` (the classic viewer's picker), the interactive
 * view always lists the stockable products instead, plus any product with stock rows in scope, so a product that never moved can be
 * picked (ETP-6711). One place for the panel, the restore of a link and the pruning to categories.
 */
export const STOCKABLE_PRODUCT_SELECTOR = 'product-stockable';
export const stockSelectorFor = (selector) => (selector === 'product' ? STOCKABLE_PRODUCT_SELECTOR : selector);

/** What a product is called in a crumb or an aria-label: "reference name". The screen shows the reference apart (`stockRowLabel`). */
export const productLabel = (row) => (row?.product_value ? `${row.product_value} ${row.product_name ?? row.name ?? ''}` : (row?.product_name ?? row?.name ?? ''));

/**
 * What a row of the table shows, as `{ sku, name }`: a product (an item, or a product group) as its reference and its name
 * apart, any other group by its name alone. An item's warehouse is never part of its name: it has a column of its own (ETP-6711).
 */
export function stockRowLabel(row) {
  if (row.type === 'item') {
    // An item named by something other than its product (product is a group level) shows that name.
    if (row.name !== row.product_name && row.name !== '') return { sku: '', name: row.name };
    return { sku: row.product_value ?? '', name: row.product_name ?? '' };
  }
  return row.groupType === 'product' ? { sku: row.product_value ?? '', name: row.name } : { sku: '', name: row.name };
}

/** The same label as one string ("reference name"): the aria-label of a row's toggle. */
export function stockRowName(row) {
  const { sku, name } = stockRowLabel(row);
  return sku ? `${sku} ${name}` : name;
}

/** How many group levels a grouping has: `groupBy` (none = 0) and a `thenBy` that is not the same dimension. */
export function stockGroupDepth({ groupBy, thenBy }) {
  if (!groupBy || groupBy === 'none') return 0;
  return thenBy && thenBy !== 'none' && thenBy !== groupBy ? 2 : 1;
}

/** The levels the "Nivel" control offers: one per group level plus the items. */
export const stockLevelCount = (grouping) => stockGroupDepth(grouping) + 1;

/** The level a grouping opens on: the first group level open (two levels shown), or the only one there is. */
export const defaultStockLevel = (grouping) => Math.min(2, stockLevelCount(grouping));

/**
 * The open groups of a fold `{ level, flipped }` over the answer's `rows` (each with `level`, `parentId`): level k opens every
 * group above the k-th level (level 1 = only the top groups, the last level = everything); `flipped` are the rows the user
 * opened or closed by hand since. A row with nothing under it is never "open".
 */
export function stockExpansion(rows, { level, flipped }) {
  const parents = new Set((rows || []).filter((r) => r.parentId != null).map((r) => r.parentId));
  const open = new Set((rows || []).filter((r) => r.type === 'group' && parents.has(r.node_id) && r.level < level - 1).map((r) => r.node_id));
  for (const id of flipped || []) {
    if (!parents.has(id)) continue;
    if (open.has(id)) open.delete(id); else open.add(id);
  }
  return open;
}

/** The telemetry type of a change to `level` of `levels`. */
export function levelToggleType(level, levels) {
  if (level === 1) return 'collapse_all';
  return level === levels ? 'expand_all' : 'expand';
}

/** The sort a measure keeps: hiding the column the table is sorted by moves the sort to the one that stays (`sortBy` '' = the name). */
export function sortForMeasure(sortBy, measure) {
  if (measure === 'units' && sortBy === 'value') return 'qty';
  if (measure === 'value' && sortBy === 'qty') return 'value';
  return sortBy;
}

/** "Otra fecha…" starts on the end of the month before the stock date. */
export const defaultCustomCompareDate = (dateTo) => (dateTo ? previousMonthEnd(dateTo) : '');

// ETP-6711: the type of a movement is the SAME one of eight the product's Movements tab names (`resolveMovementBucket`, one list, one set of
// labels), so a receipt, a return, a sale, a transfer, a consumption or an inventory in / out reads alike in both places.
const SOURCE_BUCKETS = Object.freeze({ M_Movement: 'transfer', M_Internal_Consumption: 'internal-consumption' });

/**
 * The kind of a movement, for its badge and the type filter: one of the product tab's eight buckets (`MOVEMENT_BUCKETS`), told by the document
 * kind, the movement type code and the sign of the quantity. A row none of them covers (a production line, a legacy row with no document kind)
 * keeps the plain direction: 'in' or 'out'.
 */
export function movementKind(movement) {
  const qty = Number(movement?.qty);
  const bucket = resolveMovementBucket({ etgoDocKind: movement?.doc_kind || null, movementQuantity: qty, movementType: movement?.movement_type });
  if (bucket) return bucket;
  if (SOURCE_BUCKETS[movement?.source_table]) return SOURCE_BUCKETS[movement.source_table];
  if (movement?.source_table === 'M_Inventory') return qty < 0 ? 'inventory-out' : 'inventory-in';
  // `|| 0` keeps the old `!(qty_in > 0)` for a missing value (NaN counts as "no quantity in").
  const noQtyIn = (Number(movement?.qty_in) || 0) <= 0;
  return qty < 0 || (Number(movement?.qty_out) > 0 && noQtyIn) ? 'out' : 'in';
}

/** The i18n key that names a kind: the product tab's label of its bucket, or "Entrada" / "Salida" for the plain direction. */
export const movementKindLabelKey = (kind) => BUCKET_LABELS[kind] ?? (kind === 'out' ? 'stockReportOut' : 'stockReportIn');

/** The tone of a movement's badge: a transfer is neutral, everything else follows the sign of its quantity (the product tab's rule). */
export function movementTone(movement) {
  if (movementKind(movement) === 'transfer') return 'neutral';
  return Number(movement?.qty) < 0 ? 'out' : 'in';
}

/** The name of the nearest category group above `row` (walking up the parents), or undefined. */
function categoryAbove(row, byId) {
  let p = row.parentId ? byId.get(row.parentId) : null;
  while (p && p.groupType !== 'category') {
    p = p.parentId ? byId.get(p.parentId) : null;
  }
  return p?.name;
}

/**
 * What a row's drill-down opens: the product (and warehouse) behind it, or null when the row is no single product.
 * An item is one warehouse × product; a product group takes its warehouse from the warehouse group above it, if any.
 * `scopeWarehouses` (the comma-joined ids of the Almacenes filter, '' for none) applies when no row pins a warehouse.
 * A row (item or group) that stands for products with no stock history has no movements to drill into: null (ETP-6711).
 */
export function drillTarget(row, rows, scopeWarehouses = '') {
  if (!row || row.noHistory) return null;
  if (row.type === 'item') {
    return {
      productId: row.product_id, productName: productLabel(row), productValue: row.product_value ?? '', productTitle: row.product_name ?? '',
      categoryName: row.category_name ?? '', warehouseId: row.warehouse_id ?? '', warehouseName: row.warehouse_name ?? '', unitCost: row.unit_cost ?? null,
    };
  }
  if (row.groupType !== 'product') return null;
  const byId = new Map((rows || []).map((r) => [r.node_id, r]));
  let warehouse = null;
  for (let p = row.parentId ? byId.get(row.parentId) : null; p && !warehouse; p = p.parentId ? byId.get(p.parentId) : null) {
    if (p.groupType === 'warehouse') warehouse = p;
  }
  const unitCost = row.qty && row.value != null ? row.value / row.qty : null;
  // The category: the first item under the product, else the category group above it.
  const category = (rows || []).find((r) => r.parentId === row.node_id && r.type === 'item')?.category_name
    ?? categoryAbove(row, byId) ?? '';
  return {
    productId: row.id, productName: productLabel(row), productValue: row.product_value ?? '', productTitle: row.name, categoryName: category, unitCost,
    warehouseId: warehouse ? String(warehouse.id) : scopeWarehouses, warehouseName: warehouse?.name ?? '',
  };
}

/**
 * The request the view sends to `/query` (and the export, which adds its own keys). Optional filters are sent as
 * '' when empty, the toggle as 'true' / 'false'. `measure` is not here: it only changes which columns show.
 */
export function stockQueryParams({ state, orgId, compareDate }) {
  return {
    orgId,
    dateTo: state.dateTo,
    compareDate: compareDate || '',
    groupBy: state.groupBy,
    thenBy: state.thenBy,
    sortBy: state.sortBy || '',
    sortDir: state.sortBy ? state.sortDir : '',
    includeZeroStock: String(Boolean(state.includeZeroStock)),
    M_Warehouse_ID: state.M_Warehouse_ID || '',
    M_Product_Category_ID: state.M_Product_Category_ID || '',
    M_Product_ID: state.M_Product_ID || '',
  };
}

/** The next sort after a click on the header of `field`: a new column starts ascending (a figure, descending: biggest first). */
export function nextSort(current, field) {
  if (current.sortBy === field) return { sortBy: field, sortDir: current.sortDir === 'asc' ? 'desc' : 'asc' };
  return { sortBy: field, sortDir: field === 'name' ? 'asc' : 'desc' };
}

const num = (v) => Number(v) || 0;
const round = (v) => Math.round(v * 1e6) / 1e6;

/** The moment a movement is shown at: its process instant, else its calendar day; null when it has neither. */
const movementAt = (movement) => parseInstant(movement?.process_date) ?? parseCalendarDate(movement?.movement_date);

/** Whether a movement happened before `limit`; one with no date at all never did. */
const isBefore = (movement, limit) => {
  const at = movementAt(movement);
  return at !== null && at < limit;
};

/** Whether a movement falls in `range` (`{ from, to }` local-day bounds, a null side or no range = no limit): by its process instant, as the row shows it. */
function inRange(movement, range) {
  if (!range?.from && !range?.to) return true;
  const at = movementAt(movement);
  if (!at) return false;
  return (!range.from || at >= range.from) && (!range.to || at <= range.to);
}

/**
 * The date filter of the movements (`bounds` = `getDateBounds`) intersected with the panel's `period`, the only movements that
 * are loaded. A side that does not cut inside the period is dropped, so a range covering the whole period keeps every row.
 * `outside`: the range shares no day with the period, so nothing loaded can answer for it (`from` / `to` are then the raw
 * bounds, for the table). `dateFrom` / `dateTo` are the calendar days the figures stand for.
 */
export function scopeRange(bounds, period) {
  const { from = null, to = null } = bounds ?? {};
  const fromDay = from ? todayCalendarISO(from) : '';
  const toDay = to ? todayCalendarISO(to) : '';
  const active = Boolean(from || to);
  const outside = Boolean((fromDay && fromDay > period.dateTo) || (toDay && toDay < period.dateFrom));
  const cutsStart = !outside && fromDay > period.dateFrom;
  const cutsEnd = !outside && toDay !== '' && toDay < period.dateTo;
  return {
    active,
    outside,
    cutsStart,
    from: outside || cutsStart ? from : null,
    to: outside || cutsEnd ? to : null,
    dateFrom: cutsStart ? fromDay : period.dateFrom,
    dateTo: cutsEnd ? toDay : period.dateTo,
  };
}

const sumOf = (rows, key) => rows.reduce((s, r) => s + num(r[key]), 0);

/**
 * The summary of a product's movements: opening stock, what came in, what went out and the closing stock, which is always
 * opening + ins - outs. `openingRows[0].opening_qty` is the stock before the period; `scope` (`scopeRange`) narrows the figures
 * to a date range: the period's rows before it move into the opening, those after it are left out. All null when the range is
 * outside the period.
 */
export function movementsSummary(rows, openingRows, scope = null) {
  if (scope?.outside) return { opening: null, ins: null, outs: null, closing: null };
  const list = rows || [];
  const earlier = scope?.from ? list.filter((r) => isBefore(r, scope.from)) : [];
  const inside = list.filter((r) => inRange(r, scope));
  const opening = num(openingRows?.[0]?.opening_qty) + sumOf(earlier, 'qty_in') - sumOf(earlier, 'qty_out');
  const ins = sumOf(inside, 'qty_in');
  const outs = sumOf(inside, 'qty_out');
  return { opening: round(opening), ins: round(ins), outs: round(outs), closing: round(opening + ins - outs) };
}

/**
 * The movements that match the direction ('in' = quantity above 0, 'out' = below 0, the product tab's rule) and the date `range`
 * (`{ from, to }` local-day `Date`s from `getDateBounds`, a null side = no limit): the filter bar of the movements.
 */
export function filterMovements(rows, { range = null, direction = 'all' } = {}) {
  return (rows || []).filter((r) => {
    if (!inRange(r, range)) return false;
    if (direction === 'in') return Number(r.qty) > 0;
    if (direction === 'out') return Number(r.qty) < 0;
    return true;
  });
}

// The i18n key that names a document whose source has no document type of its own: the movement's own `doc_type_name` is the AD
// name of its movement type ("Mover desde"), never something to show.
const DOC_NAME_KEY_BY_SOURCE = Object.freeze({ M_Movement: 'stockReportDocKindMovement', M_Inventory: 'stockReportDocKindInventory', M_Internal_Consumption: 'stockReportDocKindConsumption', M_Production: 'stockReportDocKindProduction' });

/** The i18n key of a movement's document name when its source dictates one (a transfer, an inventory, an internal consumption), else null. */
export const movementDocNameKey = (movement) => DOC_NAME_KEY_BY_SOURCE[movement?.source_table] ?? null;

// `doc_kind` of a movement is the GO window of its document; the source table covers a movement that has none.
const KNOWN_DOC_WINDOWS = new Set(['goods-receipt', 'goods-shipment', 'return-material-receipt', 'return-to-vendor-shipment', 'goods-movements', 'physical-inventory', 'internal-consumption', 'bom-production']);
const WINDOW_BY_SOURCE_TABLE = Object.freeze({ M_Movement: 'goods-movements', M_Inventory: 'physical-inventory', M_Internal_Consumption: 'internal-consumption', M_Production: 'bom-production' });

/** `{ docWindow, recordId }` for the document a movement came from (the `reportDocumentUrl` input), or null when none can open. */
export function movementDocument(movement) {
  const docWindow = KNOWN_DOC_WINDOWS.has(movement?.doc_kind) ? movement.doc_kind : WINDOW_BY_SOURCE_TABLE[movement?.source_table];
  return docWindow && movement?.source_doc_id ? { docWindow, recordId: movement.source_doc_id } : null;
}

// The sources whose document `inventory-stock-document` can read in full (a production has plan lines of its own: not yet).
const DOCUMENT_SOURCES = new Set(['M_InOut', 'M_Movement', 'M_Inventory', 'M_Internal_Consumption']);

/** The request of the source document of a movement, or null when its source cannot be read in full. */
export function documentParams({ orgId, movement }) {
  if (!DOCUMENT_SOURCES.has(movement?.source_table) || !movement?.source_doc_id) return null;
  return { orgId, sourceTable: movement.source_table, docId: movement.source_doc_id };
}
