import { resolveBackendSort } from '@etendo-ai/app-shell-core/lib/gridQuery.js';
import { getDateBounds, toDateParam } from '@/lib/dateRangeBounds.js';
import { formatCalendarDate } from '@/lib/dateOnly.js';
import { formatDateTimeParts } from '@/lib/formatDateTime.js';
import { parseInstant } from '@/lib/instant.js';

// ETP-5889 — pure helpers behind the Product "Movements" tab: how a view (direction, period, warehouse,
// sort) becomes a NEO list query, and how a transaction row becomes its type label and colour.

export const MOVEMENTS_PAGE_SIZE = 50;

// Request parameter carrying the order of the type buckets (contract: neo-headless.md §5.3.4.a).
export const TYPE_ORDER_PARAM = 'typeLabelOrder';

// The designer's final call (ETP-5889) opens on the last 7 days (the 30-day default was reverted). The side
// panel keeps its own 12-month window; "Ver movimientos" still prefilters the period it was opened with.
export const DEFAULT_MOVEMENTS_PERIOD = Object.freeze({ presetId: 'last7' });

/** The opt-in presets of the movements period picker, on top of the default ones (shared with the stock report's drill). */
export const MOVEMENTS_EXTRA_PRESETS = Object.freeze(['last3m', 'last6m']);

// Minimum height (px) of the movements table box. The box takes the room left below it, never less than
// this: when that room is smaller the whole form column scrolls and the table keeps this height. Shared by
// the tab (inline minHeight) and the `useRemainingHeight` default so the two cannot drift apart.
export const MOVEMENTS_TABLE_MIN_HEIGHT = 340;
// Floor of the table box once its rows are loaded: the box fills the room left (so the Total stays at the card bottom)
// and, with less room, shrinks down to this (or to its content when shorter) and scrolls inside, instead of making the
// form column scroll as well. The skeleton, error, empty and pre-measure states keep MOVEMENTS_TABLE_MIN_HEIGHT.
export const MOVEMENTS_TABLE_COMPACT_MIN_HEIGHT = 200;
// A table box whose content is at most this many px taller than the box shows no vertical scrollbar (it would only
// clip the last row's border/padding), unless more pages can still be loaded by scrolling.
export const MOVEMENTS_TABLE_SCROLL_TOLERANCE_PX = 4;

// Opt-in query parameter: the backend answers `response.totals` ({ netQuantity, count }) over ALL the records
// matching the filters. Only the first page of a view asks for it.
export const TOTALS_PARAM = 'etgoTotals';

// Sortable columns -> backend column. The foreign key is sorted by its identifier (the warehouse name),
// not by its id; every other key is a physical column of M_Transaction, so the backend can order by it.
// `etgoWarehouse` and `etgoDocKind` are stored computed columns (EM_Etgo_*), for that reason.
const SORT_COLUMNS = Object.freeze({
  // The date of the feature is M_Transaction.TrxProcessDate (date and time), not MovementDate (ETP-5908).
  date: { key: 'transactionProcessDate' },
  type: { key: 'etgoDocKind' },
  warehouse: { key: 'etgoWarehouse', sortMode: 'identifier' },
  quantity: { key: 'movementQuantity' },
  cost: { key: 'transactionCost' },
});

export const MOVEMENTS_DEFAULT_SORT = Object.freeze({ key: 'date', direction: 'desc' });

export function isMovementsSortKey(key) {
  return Object.hasOwn(SORT_COLUMNS, key);
}

/** The Movements tab only applies to stocked items: a service, expense or resource has no stock. */
export function isStorableProduct(product) {
  if (!product?.id) return false;
  const stocked = product.stocked;
  const notStocked = stocked === false || stocked === 'N';
  return product.productType === 'I' && !notStocked;
}

/**
 * Whether the tab is offered at all. A saved product that is not stocked has no use for it, so it is
 * hidden; an unsaved one is offered, because DetailView shows a tab that `requiresSavedRecord`
 * disabled with its hint (ETP-5309) instead of making it disappear.
 */
export function shouldShowMovementsTab(product) {
  return product?.id ? isStorableProduct(product) : true;
}

/** Filters of the view as the criteria NEO understands (the same shape `buildBackendFilter` emits). */
export function buildMovementsCriteria({ direction = 'all', dateRange = null, warehouseId = null } = {}) {
  const criteria = [];
  if (direction === 'in') criteria.push({ fieldName: 'movementQuantity', operator: 'greaterThan', value: 0 });
  if (direction === 'out') criteria.push({ fieldName: 'movementQuantity', operator: 'lessThan', value: 0 });

  const { from, to } = getDateBounds(dateRange);
  // TrxProcessDate carries a time. A date-only value is read by the backend as the whole day: `greaterOrEqual`
  // from its start, `lessOrEqual` up to its end, so the last day of the range is included in full. That day is
  // the USER's: each criterion carries the client's UTC offset (`minutesTimezoneOffset`) so the backend turns
  // the day into the right server-side interval (ETP-6620).
  const fromCriterion = processDateCriterion('greaterOrEqual', from);
  const toCriterion = processDateCriterion('lessOrEqual', to);
  if (fromCriterion) criteria.push(fromCriterion);
  if (toCriterion) criteria.push(toCriterion);

  if (warehouseId) criteria.push({ fieldName: 'etgoWarehouse', operator: 'equals', value: warehouseId });
  return criteria;
}

// The DAL property of M_Transaction.TrxProcessDate: the one date the tab filters, sorts and displays by.
const MOVEMENT_DATE_FIELD = 'transactionProcessDate';

// Two movements can share a process timestamp, so the date alone leaves their order to the database. The
// stock after each movement is summed by (process date, id); ordering by the same keys keeps the list
// reading in the order the stock was computed, and keeps the pages stable. Another column leaves its ties
// to the most recent movement first.
function tieBreakers(sortKey, direction) {
  const dir = sortKey === 'date' && direction === 'asc' ? '' : '-';
  return sortKey === 'date' ? [`${dir}id`] : [`-${MOVEMENT_DATE_FIELD}`, '-id'];
}

/**
 * One `transactionProcessDate` criterion of a date bound: the bound's LOCAL calendar day (date-only, the
 * shared `toDateParam` semantics, ETP-5449) plus `minutesTimezoneOffset`, the client's offset east of UTC in
 * minutes (`-getTimezoneOffset()`: Cordoba is -180) at that very bound, so a DST change inside the range is
 * right per bound. Core's AdvancedQueryBuilder reads the key to convert the client's day into the server's
 * wall clock; without it the day is taken in the server zone and the row near midnight lands on the wrong
 * day. A trailing `Z`/offset on the value would be ignored by core, which is why the offset travels apart.
 * Null for a missing or invalid bound. The offset of the server is read by core at "now", so across a
 * server DST change a bound on the far side of it can be off by that shift (documented limitation).
 */
function processDateCriterion(operator, bound) {
  const value = toDateParam(bound);
  if (!value) return null;
  // `0 - x`, not `-x`: a UTC client gets 0, never -0.
  return { fieldName: MOVEMENT_DATE_FIELD, operator, value, minutesTimezoneOffset: 0 - bound.getTimezoneOffset() };
}

/**
 * What the table shows for the movement's date and time: `{ date, time }`, both in the browser's zone.
 *
 * The moment is the backend's `etgoProcessTime`, an instant with the server's offset
 * (`2026-12-05T01:30:00+00:00`, ETP-6620), read by `parseInstant` (`lib/instant.js`): the same moment whatever
 * zone the browser is in, so its local day and time are the user's. A value with no zone (a backend older than
 * ETP-6620) follows that module's convention and is read as UTC.
 *
 * `time` is `HH:mm` (24 h); it is null, with no gap, when the row has no usable `etgoProcessTime` and only its
 * `movementDate` (a calendar day, no time) can be shown. `date` is `'—'` when there is nothing at all.
 * `locale` orders the date; it defaults to `en-GB` (DD/MM/YYYY), the format the tab has always used.
 */
export function formatMovementDateTime(row, locale = 'en-GB') {
  const parts = formatDateTimeParts(parseInstant(row?.etgoProcessTime), locale);
  if (parts) return parts;
  return { date: formatCalendarDate(row?.movementDate, locale), time: null };
}

// A list of sort criteria is read with one convention: a `-` prefix for descending, none for ascending.
// `resolveBackendSort` answers `<column> <direction>` for a plain column, so it is put in that convention
// before the tie-breakers are appended; the two forms are not mixed in one `_sortBy`.
function prefixed(sortBy) {
  const [, column, direction] = /^(\S+) (asc|desc)$/.exec(sortBy) ?? [];
  if (!column) return sortBy;
  return direction === 'desc' ? `-${column}` : column;
}

/** Path + query string of one page of the product's transactions (`start` is the first row, 0-based). */
export function buildMovementsQuery({ productId, filters = {}, sort = MOVEMENTS_DEFAULT_SORT, start = 0, pageSize = MOVEMENTS_PAGE_SIZE, typeOrder = null, withTotals = false }) {
  // An unknown column falls back to the default sort, tie-breakers included.
  const sortKey = isMovementsSortKey(sort?.key) ? sort.key : MOVEMENTS_DEFAULT_SORT.key;
  const column = SORT_COLUMNS[sortKey];
  const params = new URLSearchParams();
  params.append('parentId', productId);
  const direction = sort?.direction ?? MOVEMENTS_DEFAULT_SORT.direction;
  params.append('_sortBy', [prefixed(resolveBackendSort(column, direction)), ...tieBreakers(sortKey, direction)].join(','));
  // The Type column is sorted by what the user reads (the translated label), which no column holds: the
  // order of the label buckets in the active language travels with the sort, the backend ranks by it. A
  // backend that does not know the parameter ignores it and keeps ordering by the stored code.
  if (sortKey === 'type' && typeOrder) params.append(TYPE_ORDER_PARAM, typeOrder);
  params.append('_startRow', String(start));
  params.append('_endRow', String(start + pageSize - 1));
  const criteria = buildMovementsCriteria(filters);
  if (criteria.length) params.append('criteria', JSON.stringify(criteria));
  // Totals only ride on the first page: later pages and the one-record probe never ask for them.
  if (withTotals && start === 0) params.append(TOTALS_PARAM, 'true');
  return `/transactions?${params.toString()}`;
}

/**
 * The period totals of a list response: `{ netQuantity, count }`, or null when the backend did not send
 * them (older backend, flag off, aggregate failure) or sent something unusable. Strict on purpose: a
 * partial or non-numeric answer must hide the total row, never show a wrong sum.
 */
export function extractMovementTotals(json) {
  const totals = json?.response?.totals ?? json?.totals;
  const { netQuantity, count } = totals ?? {};
  if (typeof netQuantity !== 'number' || !Number.isFinite(netQuantity)) return null;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) return null;
  return { netQuantity, count };
}

/** True when the filters (period, direction, warehouse) leave the product's movements untouched. */
export function isUnfilteredMovements(filters = {}) {
  return buildMovementsCriteria(filters).length === 0;
}

/** Path + query string of the probe: ONE record of the product, no period/direction/warehouse criteria. */
export function buildAnyMovementQuery({ productId, sort = MOVEMENTS_DEFAULT_SORT }) {
  return buildMovementsQuery({ productId, filters: {}, sort, start: 0, pageSize: 1 });
}

/**
 * Which empty state an empty page deserves.
 *  - 'none'      the product has no movement at all (the design's empty state);
 *  - 'filtered'  it has movements, the filters match none of them;
 *  - 'checking'  the probe is still in flight (nothing is shown yet).
 * `probe` is the answer of the probe: 'any', 'none', 'failed' or absent. A failed probe falls back to 'filtered'.
 */
export function resolveMovementsEmptyKind({ filters, probe }) {
  if (isUnfilteredMovements(filters)) return 'none';
  if (probe === 'none') return 'none';
  if (probe === 'any' || probe === 'failed') return 'filtered';
  return 'checking';
}

// The visible type of a movement is one of eight BUCKETS, one per distinct label. The rule that picks it is
// mirrored in SQL by `ProductMovementTypeOrder#bucketCase` (com.etendoerp.go), which ranks rows for the Type
// sort; both are covered by the same table of cases (BUCKET_CASES in productMovements.vitest.js and
// ProductTransactionsHandlerTest), so a change to the rule has to change both sides and both tests.
export const MOVEMENT_BUCKETS = Object.freeze([
  'vendor-receipt', 'vendor-return', 'customer-shipment', 'customer-return',
  'transfer', 'internal-consumption', 'inventory-in', 'inventory-out',
]);

export const BUCKET_LABELS = {
  'vendor-receipt': 'productMovementsTypeVendorReceipt',
  'vendor-return': 'movTypeVendorReturn',
  'customer-shipment': 'productMovementsTypeCustomerShipment',
  'customer-return': 'movTypeCustomerReturn',
  transfer: 'productMovementsTypeTransfer',
  'internal-consumption': 'movTypeInternalConsumption',
  'inventory-in': 'productMovementsTypeInventoryIn',
  'inventory-out': 'productMovementsTypeInventoryOut',
};

// Source-document kind -> bucket. A return keeps the base movement type and is told apart by the
// IsReturn flag of its document type; the backend resolves that into `etgoDocKind`.
const KIND_BUCKETS = {
  'goods-receipt': 'vendor-receipt',
  'return-to-vendor-shipment': 'vendor-return',
  'goods-shipment': 'customer-shipment',
  'return-material-receipt': 'customer-return',
  'goods-movements': 'transfer',
  'internal-consumption': 'internal-consumption',
};

// Rows with no document kind (production, work orders) fall back to the movement type code.
const CODE_BUCKETS = {
  'V+': 'vendor-receipt',
  'V-': 'vendor-return',
  'C-': 'customer-shipment',
  'C+': 'customer-return',
  'I+': 'inventory-in',
  'I-': 'inventory-out',
  'M+': 'transfer',
  'M-': 'transfer',
  'D+': 'internal-consumption',
  'D-': 'internal-consumption',
};

/**
 * The bucket (the visible type) of a transaction row, or null when nothing maps. The sign of the quantity
 * corrects a purchase receipt or sales shipment that moved the other way (a vendor return, a customer
 * return) and splits a physical inventory into in / out.
 */
export function resolveMovementBucket(row) {
  const quantity = Number(row?.movementQuantity);
  const kind = row?.etgoDocKind ?? null;

  let bucket = kind ? KIND_BUCKETS[kind] ?? null : null;
  if (kind === 'goods-receipt' && quantity < 0) bucket = 'vendor-return';
  if (kind === 'goods-shipment' && quantity > 0) bucket = 'customer-return';
  if (kind === 'physical-inventory') bucket = quantity < 0 ? 'inventory-out' : 'inventory-in';
  return bucket ?? CODE_BUCKETS[row?.movementType] ?? null;
}

/**
 * Label key and colour of a transaction. The sign decides the colour (green in, orange out) except for
 * a transfer between warehouses, which is neutral.
 *
 * @returns {{ labelKey: string|null, tone: 'in'|'out'|'neutral' }} `labelKey` is null when nothing maps
 */
export function resolveMovementType(row) {
  const bucket = resolveMovementBucket(row);
  const labelKey = bucket ? BUCKET_LABELS[bucket] : null;
  const tone = bucket === 'transfer' ? 'neutral' : quantityTone(Number(row?.movementQuantity));
  return { labelKey, tone };
}

// `es_ES` (the app's locale code) -> `es-ES` (BCP 47). An unusable code falls back to the default collation.
const toLanguageTag = (locale) => String(locale ?? '').replace('_', '-') || undefined;

/**
 * The bucket ids sorted alphabetically by their visible label in the active language, comma-separated
 * (the value of `typeLabelOrder`). `translate` is the UI dictionary lookup (`useUI()`), `locale` the app
 * locale code, so the order is the one the user sees in that language and changes with it.
 */
export function buildTypeLabelOrder(translate, locale) {
  let collator;
  try {
    collator = new Intl.Collator(toLanguageTag(locale));
  } catch {
    collator = new Intl.Collator();
  }
  return MOVEMENT_BUCKETS
    .map((bucket, index) => ({ bucket, index, label: String(translate(BUCKET_LABELS[bucket]) ?? '') }))
    .sort((a, b) => collator.compare(a.label, b.label) || a.index - b.index)
    .map(({ bucket }) => bucket)
    .join(',');
}

/** Colour of a quantity by its sign: green in, orange out, neutral for zero or not a number. */
export function quantityTone(value) {
  const quantity = Number(value);
  if (quantity > 0) return 'in';
  if (quantity < 0) return 'out';
  return 'neutral';
}

/** Quantity with its sign always visible (`+4`, `−4`), the way the design shows it. */
export function signedQuantity(value, formatNumber) {
  // A missing quantity is not a zero: Number(null) is 0, so it is ruled out first.
  if (value == null || value === '') return '—';
  const quantity = Number(value);
  if (!Number.isFinite(quantity)) return '—';
  const text = formatNumber(Math.abs(quantity));
  if (quantity > 0) return `+${text}`;
  if (quantity < 0) return `−${text}`;
  return text;
}
