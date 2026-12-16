/**
 * ETP-6049 — Invoice Inbox list filters, as NEO `criteria` (pure, no React, no `@/` imports, so
 * plain `node --test` can cover it).
 *
 * The status codes are the `ETGO_INCOMING_DOCUMENT.Status` reference list. The status tabs are
 * fixed views, not user-built conditions:
 *   - all        every status except DISCARDED (ONE request, `status inSet` of the five)
 *   - pending    PROCESSING + PENDING_REVIEW + READY (work in progress, not yet failed)
 *   - error      ERROR
 *   - confirmed  CONFIRMED
 *   - discarded  DISCARDED
 *
 * ETP-6361: the order is the server's (`_sortBy`, see `sortParam`): PROCESSING rows first, then the
 * requested sort with the empty values last, newest first by default. "ERROR first" is gone with its
 * two-stream workaround. On top of the tab the user can narrow the list with a VIEW (vendor,
 * upload date range, origin: `EMPTY_VIEW`, `composeCriteria`), all of it server side.
 */

export const STATUS = Object.freeze({
  PROCESSING: 'PROCESSING',
  PENDING_REVIEW: 'PENDING_REVIEW',
  ERROR: 'ERROR',
  READY: 'READY',
  CONFIRMED: 'CONFIRMED',
  DISCARDED: 'DISCARDED',
});

const STATUS_FIELD = 'status';
const PENDING_STATUSES = [STATUS.PROCESSING, STATUS.PENDING_REVIEW, STATUS.READY];
const ALL_STATUSES = [...PENDING_STATUSES, STATUS.CONFIRMED, STATUS.ERROR];

/** Newest first. `created` is always readable on a NEO entity (alias of creationDate). */
export const SORT_NEWEST_FIRST = '-created';

/**
 * The sortable API keys (contract ETP-6361 1.1; an unknown key is ignored by the server). They are
 * also the column keys of the table, so a header click is `onSort(key)`.
 */
export const SORT_KEYS = Object.freeze([
  'created', 'fileName', 'source', 'sender', 'businessPartner', 'extractedName', 'orderReference',
  'invoiceDate', 'grandTotalAmount', 'status', 'errorCode',
]);

/** The sort of an untouched list: the upload date, newest first. */
export const DEFAULT_SORT = Object.freeze({ key: 'created', dir: 'desc' });

/** Columns whose first click sorts descending (newest / biggest first); the others start ascending. */
const DESC_FIRST_KEYS = new Set(['created', 'invoiceDate', 'grandTotalAmount']);

/** `_sortBy` value of a sort: the key, `-` prefixed when descending. */
export function sortParam(sort) {
  const key = SORT_KEYS.includes(sort?.key) ? sort.key : DEFAULT_SORT.key;
  const dir = SORT_KEYS.includes(sort?.key) ? sort.dir : DEFAULT_SORT.dir;
  return dir === 'desc' ? `-${key}` : key;
}

/** The sort after a click on a column header: the same column flips, another one starts in its natural direction. */
export function nextSort(sort, key) {
  if (sort?.key === key) return { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' };
  return { key, dir: DESC_FIRST_KEYS.has(key) ? 'desc' : 'asc' };
}

/** Rows per page of the list. */
export const PAGE_SIZE = 50;

/**
 * Extra properties of a list read: the linked vendor's tax id (`businessPartner$taxID`) and the
 * created invoice's and the possible duplicate's plain document numbers (`invoice$documentNo`,
 * `duplicateOfInvoice$documentNo`; the `$_identifier` of an invoice is "no - date - amount").
 */
export const EXTRA_PROPERTIES = 'businessPartner.taxID,invoice.documentNo,duplicateOfInvoice.documentNo';

function equalsStatus(value) {
  return { fieldName: STATUS_FIELD, operator: 'equals', value };
}

function statusIn(values) {
  return { fieldName: STATUS_FIELD, operator: 'inSet', value: values };
}

/** The filter tabs, in display order. `labelKey` is a `genericLabels` key. */
export const INBOX_FILTERS = Object.freeze([
  { key: 'all', labelKey: 'invoiceInboxFilterAll', streams: [[statusIn(ALL_STATUSES)]] },
  { key: 'pending', labelKey: 'invoiceInboxFilterPending', streams: [[statusIn(PENDING_STATUSES)]] },
  { key: 'error', labelKey: 'invoiceInboxFilterError', streams: [[equalsStatus(STATUS.ERROR)]] },
  { key: 'confirmed', labelKey: 'invoiceInboxFilterConfirmed', streams: [[equalsStatus(STATUS.CONFIRMED)]] },
  { key: 'discarded', labelKey: 'invoiceInboxFilterDiscarded', streams: [[equalsStatus(STATUS.DISCARDED)]] },
]);

export const DEFAULT_FILTER = 'all';

/** The filter definition for a key; unknown keys fall back to `all`. */
export function filterByKey(key) {
  return INBOX_FILTERS.find((f) => f.key === key) ?? INBOX_FILTERS[0];
}

/**
 * Whether a row (by its `status`) belongs to a filter tab: the tab's status criterion, the only part of the query a status change can break
 * (the vendor / date / origin view does not depend on it). A row with no status is taken as belonging (nothing to compare).
 */
export function rowInFilter(row, key) {
  const status = row?.status;
  if (!status) return true;
  return filterByKey(key).streams.every((stream) => stream.every((leaf) => {
    if (leaf.fieldName !== STATUS_FIELD) return true;
    return leaf.operator === 'inSet' ? leaf.value.includes(status) : leaf.value === status;
  }));
}

/**
 * The counter requests: one per filter except `all`, which is their sum (every status but
 * DISCARDED is in exactly one of pending/error/confirmed).
 */
export const COUNT_QUERIES = Object.freeze({
  pending: [statusIn(PENDING_STATUSES)],
  error: [equalsStatus(STATUS.ERROR)],
  confirmed: [equalsStatus(STATUS.CONFIRMED)],
  discarded: [equalsStatus(STATUS.DISCARDED)],
});

/** Adds the derived `all` counter. Returns null while any counter is unknown. */
export function withAllCount(counts) {
  if (!counts) return null;
  const { pending, error, confirmed } = counts;
  if ([pending, error, confirmed].some((n) => typeof n !== 'number')) return null;
  return { ...counts, all: pending + error + confirmed };
}

/** The number next to the page title: what still needs work (pending + with errors). */
export function workCount(counts) {
  if (!counts || typeof counts.pending !== 'number' || typeof counts.error !== 'number') return null;
  return counts.pending + counts.error;
}

/** Rows that can be checked for a batch action. PROCESSING, CONFIRMED and DISCARDED cannot. */
const SELECTABLE_STATUSES = new Set([STATUS.PENDING_REVIEW, STATUS.READY, STATUS.ERROR]);

export function isSelectableRow(row) {
  return SELECTABLE_STATUSES.has(row?.status);
}

/** The stored `Error_Code` of a failed confirm: the document can be confirmed again (ETP-6051). */
export const CONFIRM_FAILED_CODE = 'CONFIRM_FAILED';
/**
 * `Error_Code` of a document with required data missing. Confirm accepts it too: the server
 * recomputes the verdict after the claim, so a document the user completed meanwhile succeeds and a
 * still incomplete one is refused with its missing codes.
 */
const MISSING_FIELDS_CODE = 'MISSING_FIELDS';
export const CONFIRMABLE_ERROR_CODES = new Set([CONFIRM_FAILED_CODE, MISSING_FIELDS_CODE]);

const CONFIRMABLE_STATUSES = new Set([STATUS.PENDING_REVIEW, STATUS.READY]);

/**
 * Rows that can be confirmed (ETP-6051): PENDING_REVIEW and READY, plus an ERROR row whose error is
 * a failed confirm (a retry) or missing fields (it may have been completed since). Any other ERROR
 * (unreadable, service failure, foreign receiver…), PROCESSING, CONFIRMED and DISCARDED are not.
 */
export function isConfirmableRow(row) {
  if (!row) return false;
  return CONFIRMABLE_STATUSES.has(row.status)
    || (row.status === STATUS.ERROR && CONFIRMABLE_ERROR_CODES.has(row.errorCode));
}

export function isProcessingRow(row) {
  return row?.status === STATUS.PROCESSING;
}

/**
 * The view the user builds on top of a status tab (ETP-6361): one vendor, the upload date
 * range and the origin. `from` / `to` are date-only values (`yyyy-mm-dd`, the whole `to` day is
 * included); `dateRange` is the value of the shared date-range popover the two were resolved from
 * (kept only to draw its label); `vendorName` is the label of the vendor shown in the selector.
 */
export const EMPTY_VIEW = Object.freeze({
  vendorId: '', vendorName: '', origin: '', dateRange: null, from: '', to: '',
});

/** True when the view narrows the list (a vendor, an origin or an upload date range). */
export function isViewActive(view) {
  if (!view) return false;
  return Boolean(view.vendorId || view.origin || view.from || view.to);
}

/** The ORIGIN values of the filter: `ETGO_INCOMING_DOCUMENT.Source`. */
export const ORIGINS = Object.freeze(['UPLOAD', 'EMAIL']);

/** The leaves of the view that are ANDed with the tab (vendor, origin, upload date range). */
function viewLeaves(view) {
  const leaves = [];
  if (view.vendorId) leaves.push({ fieldName: 'businessPartner', operator: 'equals', value: view.vendorId });
  if (ORIGINS.includes(view.origin)) leaves.push({ fieldName: 'source', operator: 'equals', value: view.origin });
  // The upload date is `creationDate` (a `created` criterion is silently ignored by the server).
  // ETP-6361 (as ETP-6620 for Product Movements): the picked day is the USER's, so each bound carries the client's UTC
  // offset at that day (`minutesTimezoneOffset`, east of UTC: Cordoba is -180) and core turns it into the server's interval.
  const from = uploadDateLeaf('greaterOrEqual', view.from);
  const to = uploadDateLeaf('lessOrEqual', view.to);
  if (from) leaves.push(from);
  if (to) leaves.push(to);
  return leaves;
}

/** One `creationDate` criterion of a date-only bound (`yyyy-mm-dd`), with the viewer's UTC offset on that very day. */
function uploadDateLeaf(operator, day) {
  if (!day) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(day));
  // `0 - x`, not `-x`: a UTC client gets 0, never -0. An unreadable day is sent as before, without an offset.
  const offset = match ? 0 - new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTimezoneOffset() : null;
  return offset === null ? { fieldName: 'creationDate', operator, value: day } : { fieldName: 'creationDate', operator, value: day, minutesTimezoneOffset: offset };
}

/**
 * The criteria of a list read: the status tab's leaves plus the view's (vendor, origin, upload date range),
 * one flat array (implicit AND).
 *
 * @param {Array<object>} tabCriteria the leaves of the status tab (one stream)
 * @param {object} [view] `EMPTY_VIEW` shape
 * @returns {Array<object>}
 */
export function composeCriteria(tabCriteria, view = EMPTY_VIEW) {
  return [...(tabCriteria ?? []), ...viewLeaves(view ?? EMPTY_VIEW)];
}

function hasCriteria(criteria) {
  return Array.isArray(criteria) ? criteria.length > 0 : Boolean(criteria);
}

/**
 * Query string of a list read.
 *
 * @param {object} opts
 * @param {Array<object>|object} opts.criteria leaves (implicit AND) or one AdvancedCriteria
 * @param {number} opts.startRow
 * @param {number} opts.endRow
 * @param {boolean} [opts.exactCount] `_noCount=false`: core runs a real count (a counter needs
 *   it; without it totalRows is an estimate of rows read + 1)
 * @param {{key: string, dir: 'asc'|'desc'}} [opts.sort] the user's sort (default: newest first)
 * @returns {string}
 */
export function buildListQuery({ criteria, startRow, endRow, exactCount = false, sort = DEFAULT_SORT }) {
  const params = new URLSearchParams({
    _startRow: String(startRow),
    _endRow: String(endRow),
    _sortBy: sortParam(sort),
  });
  if (exactCount) params.set('_noCount', 'false');
  else params.set('_extraProperties', EXTRA_PROPERTIES);
  if (hasCriteria(criteria)) params.set('criteria', JSON.stringify(criteria));
  return params.toString();
}

/** Criteria that re-read the given rows (polling of PROCESSING rows). */
export function idsCriteria(ids) {
  return [{ fieldName: 'id', operator: 'inSet', value: ids }];
}
