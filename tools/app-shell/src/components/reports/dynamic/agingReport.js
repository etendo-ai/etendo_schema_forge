/**
 * ETP-6631 — the pure part of the aging report's interactive view (`body: 'aging'`): what is sent, what the answer
 * means and what the table does with it. Nothing here names a report: Antigüedad de Cobros joins by declaring
 * `body: 'aging'` in its contract and Antigüedad de Pagos (ETP-6632) will do the same.
 *
 * The answer is the NEO handler's (`AgingReportHandler`): `response.data` is one row per contact
 * (`bPartnerId, bPartner, current, days30 … days150plus, total, credits, net`), each with its `docs[]` when asked for
 * the details (`invoiceId, docNo, dateInvoiced` and the same bucket fields), and `response.meta` carries the bracket
 * configuration (`column1..4`, `showBucket2..4`, `lastBucketLabel`). The handler's figures are shown as they come; only
 * the footer is added up here (the handler sends no totals to the SPA).
 */

/** The bracket parameters, in order: the limits of the days overdue, as typed in the panel. */
export const BRACKET_PARAMS = Object.freeze(['column1', 'column2', 'column3', 'column4']);

const BUCKET_FIELDS = Object.freeze(['current', 'days30', 'days60', 'days90', 'days120', 'days150plus']);
/** The amount columns of the contact rows, in table order (the buckets sit between `current` and `total`). */
const SUMMARY_TAIL = Object.freeze(['total', 'credits', 'net']);

/**
 * Where the view reads the report from. The descriptor forwards `neo` only once core does (it forwards `body`, `layout`
 * and `parameters` today): until then the endpoint is the NEO resource named as the report (`/sws/neo/<reportId>`, how
 * both aging contracts declare it) and the body is empty (the receivables handler answers receivables by default, the
 * payables one forces payables).
 */
export function agingSource(report) {
  return {
    url: report?.neo?.endpoint ?? `/sws/neo/${report?.id}`,
    body: report?.neo?.body ?? {},
    // The window that opens an invoice of this report: the contract's own `docWindow`, or the hidden `docWindow`
    // parameter that carries it through the descriptor.
    docWindow: report?.docWindow ?? (report?.parameters || []).find((p) => p.name === 'docWindow')?.default ?? null,
  };
}

/** The filters the view starts on, and goes back to with "Limpiar filtros": today, the contract's bracket limits, no contact. */
export function agingInitialState(orgId, today, report, pickers) {
  const params = report?.parameters || [];
  const state = { orgId: orgId || '', dateTo: today };
  for (const name of BRACKET_PARAMS) state[name] = String(params.find((p) => p.name === name)?.default ?? '');
  for (const { name } of pickers) Object.assign(state, { [name]: '', [`_display_${name}`]: '', [`_names_${name}`]: null, [`_items_${name}`]: null });
  return state;
}

/** The contract's bracket limits, `{ column1: '30', … }`: what an emptied bracket stands for (the handler falls back to the same numbers). */
export function agingBracketDefaults(report) {
  const params = report?.parameters || [];
  return Object.fromEntries(BRACKET_PARAMS.map((name) => [name, String(params.find((p) => p.name === name)?.default ?? '')]));
}

/** The limit a bracket stands for: what was typed, or the contract default when the field is empty. */
const effectiveLimit = (state, defaults, name) => {
  const typed = state?.[name];
  return typed == null || String(typed).trim() === '' ? (defaults?.[name] ?? '') : String(typed);
};

/**
 * The request params of a state: the contract's own parameter names (`currentDate` is the single date). An empty bracket
 * is sent as its contract default, so the request, the exports and the headers shown agree with what the field displays.
 */
export function agingQueryParams(state, glId = '', defaults = null) {
  return {
    orgId: state.orgId,
    glId: glId || '',
    currentDate: state.dateTo,
    bPartnerId: state.bPartnerId || '',
    ...Object.fromEntries(BRACKET_PARAMS.map((name) => [name, effectiveLimit(state, defaults, name)])),
  };
}

/** `'order'` when the effective bracket limits are not strictly ascending (30 / 60 / 90 / 120 is valid, 90 / 30 is not), else `null`. */
export function agingBracketsError(state, defaults = null) {
  const limits = BRACKET_PARAMS.map((name) => effectiveLimit(state, defaults, name)).filter((v) => v !== '').map(Number);
  return limits.some((limit, i) => i > 0 && !(limit > limits[i - 1])) ? 'order' : null;
}

/** The POST body of the query: the contract's `neo.body`, the params and the documents always asked for (expanding is then instant). */
export const agingRequestBody = (source) => (params) => ({ ...source.body, ...params, showDetails: true });

/**
 * The amount columns between "Actual" and "Total", from the answer's `meta`: `[{ field, label }]`. The first bracket is
 * `1-<column1>`, each next `<previous>-<column>`, and the last one `meta.lastBucketLabel` (`>120`); a bracket the handler
 * did not activate (`showBucket2..4` false) is left out. Without `meta` (an answer from an older handler) every bracket shows.
 */
export function agingBracketColumns(meta) {
  const m = meta ?? {};
  const shown = (flag) => (meta ? m[flag] === true : true);
  const columns = [{ field: 'days30', label: `1-${m.column1 ?? ''}` }];
  if (shown('showBucket2')) columns.push({ field: 'days60', label: `${m.column1 ?? ''}-${m.column2 ?? ''}` });
  if (shown('showBucket3')) columns.push({ field: 'days90', label: `${m.column2 ?? ''}-${m.column3 ?? ''}` });
  if (shown('showBucket4')) columns.push({ field: 'days120', label: `${m.column3 ?? ''}-${m.column4 ?? ''}` });
  columns.push({ field: 'days150plus', label: m.lastBucketLabel ?? '' });
  return columns;
}

/** Every numeric column of a contact row, in the order the table shows them. */
export const agingAmountFields = (bracketColumns) => ['current', ...bracketColumns.map((c) => c.field), ...SUMMARY_TAIL];

const num = (v) => Number(v) || 0;

/** A document's own balance: the sum of its bucket amounts (the handler sends no total, credit or net per document). */
export const agingDocBalance = (doc) => BUCKET_FIELDS.reduce((sum, field) => sum + num(doc?.[field]), 0);

/** The footer: every amount column added up over `rows` (the rows shown). */
export function agingTotals(rows, fields) {
  const totals = Object.fromEntries(fields.map((field) => [field, 0]));
  for (const row of rows) for (const field of fields) totals[field] += num(row[field]);
  return totals;
}

const plain = (text) => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** The rows whose contact name, or any document number, contains `text` (case and accents ignored). Empty text keeps every row. */
export function agingFilterRows(rows, text) {
  const needle = plain(text).trim();
  if (!needle) return rows;
  return rows.filter((row) => plain(row.bPartner).includes(needle) || (row.docs || []).some((doc) => plain(doc.docNo).includes(needle)));
}

/** The rows ordered by `sort` (`{ field, direction }`): the contact by name, any amount by value. Stable; the input is not touched. */
export function agingSortRows(rows, sort) {
  const { field, direction } = sort ?? {};
  if (!field) return rows;
  const sign = direction === 'desc' ? -1 : 1;
  const byText = field === 'bPartner';
  return [...rows].sort((a, b) => sign * (byText
    ? String(a.bPartner ?? '').localeCompare(String(b.bPartner ?? ''), undefined, { sensitivity: 'base' })
    : num(a[field]) - num(b[field])));
}

/** The sort a click on `field` asks for: the first click ascending, the next one on the same column flips it. */
export const agingNextSort = (sort, field) => ({ field, direction: sort.field === field && sort.direction === 'asc' ? 'desc' : 'asc' });

/** A contact is open when the fold's base says so, flipped for the contacts the user toggled since (`foldState = { all, flipped }`). */
export const agingIsOpen = (foldState, row) => foldState.all !== foldState.flipped.has(row.bPartnerId);

/** `showDetails` of the export: with at least one contact open the documents print, otherwise only the summary. */
export const agingExportShowDetails = (rows, foldState) => rows.some((row) => agingIsOpen(foldState, row));
