/**
 * The list "print" export: fetch every row of the list, resolve the grid texts and ask the report
 * service for the file. Shared by `ReportDrawer` (preview and format buttons) and `ListDownloadMenu`
 * (direct download from the list toolbar) so both produce the same output (ETP-6745).
 */
import { useRef } from 'react';
import { createGridDateFormatter, gridCellText } from '@/lib/gridCellText.js';
import { useCurrency } from '@/hooks/useCurrency.jsx';
import { useUI, useLocale, useLocaleSwitch, useMenuLabel } from '@/i18n';
import { requestPrintable } from '@/lib/printables.js';
import { saveBlobAsFile } from '@/lib/portal/portalDownload.js';
import { loadDocTemplateConfig } from '@/windows/custom/shared/docTemplateConfig.js';

const MAX_REPORT_ROWS = 10000;
const BATCH = 200;

// Column types Excel and CSV take as numbers; any other cell travels as the text the grid shows.
const NUMERIC_TYPES = new Set(['amount', 'number', 'price', 'quantity', 'decimal', 'integer']);
// The report service validates the same scalar column types. Hidden fields, lookup objects and custom
// CSS are never sent to the renderer. A date travels as formatted text, so it is a `string` column.
const LIST_TYPES = new Set([...NUMERIC_TYPES, 'boolean']);
const DATA_FORMATS = new Set(['xlsx', 'csv']);

// ETP-6745, ETP-6834: the grid's own query (useEntity `buildListQuery`), so the print holds the records of
// the list in the list's order, custom-field sort included. Only `attrGrid` goes: the print has no
// custom-field columns.
export function printListQuery(buildListQuery) {
  const query = new URLSearchParams(buildListQuery?.());
  query.delete('attrGrid');
  return query.toString();
}

/**
 * `shouldContinue` is asked between pages: false stops the walk (the caller drops the partial rows).
 * `filterRows` narrows the complete result, for a list that filters in the browser.
 */
export async function fetchAllRecords(
  apiFetch, entity, listQuery, { shouldContinue = () => true, filterRows = (rows) => rows } = {},
) {
  let allRows = [];
  let start = 0;
  let hasMore = true;

  while (hasMore) {
    const rowWindow = `_startRow=${start}&_endRow=${start + BATCH - 1}`;
    const path = `/${entity}?${[rowWindow, listQuery].filter(Boolean).join('&')}`;
    // ETP-5424 — a report export: opts out of apiFetch's default timeout like every other
    // export, so a slow page on a loaded backend fails the report only on a real error.
    const res = await apiFetch(path, { timeout: 0 });
    if (!res.ok) throw new Error(`API error ${res.status}`);
    const data = await res.json();
    const rows = data?.response?.data ?? (Array.isArray(data) ? data : []);
    allRows = allRows.concat(rows);
    start += rows.length;
    if (rows.length < BATCH || allRows.length >= MAX_REPORT_ROWS || !shouldContinue()) hasMore = false;
  }

  return filterRows(allRows);
}

/** What `gridCellText` needs to print a cell as the grid shows it; read at resolve time. */
export function useListingCellContext() {
  const ui = useUI();
  const { locale } = useLocaleSwitch();
  const sessionCurrency = useCurrency();
  const cellContext = useRef(null);
  cellContext.current = {
    locale, ui, sessionCurrency, tMenu: useMenuLabel(), dictionary: useLocale(),
    dateFormatter: createGridDateFormatter(locale || 'en_US'),
  };
  return cellContext;
}

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// ETP-6745: the value a data file (Excel, CSV) gets for a cell. A number where there is one to write: a
// numeric column's value, or what `exportValue` gives for a column drawing its own words. Otherwise the
// words on screen.
function dataValue(row, col, shown) {
  if (col.exportText) return toFiniteNumber(col.exportValue?.(row)) ?? shown;
  if (!NUMERIC_TYPES.has(col.type)) return shown;
  const raw = row[col.key];
  return toFiniteNumber(raw) ?? (typeof raw === 'string' ? raw : '');
}

// The report service accepts one entry per key.
function uniqueColumns(columns) {
  const unique = new Map();
  for (const col of columns) if (!unique.has(col.key)) unique.set(col.key, col);
  return [...unique.values()];
}

// ETP-6745: each row twice, `shown` (the grid's text, `gridCellText`) for preview, PDF and the offline
// preview, and `data` for Excel and CSV. Only scalars keyed by column: the service rejects anything else.
export function resolveRows(rawRows, columns, ctx) {
  const listed = uniqueColumns(columns);
  return rawRows.map(row => {
    const shown = {};
    const data = {};
    for (const col of listed) {
      shown[col.key] = String(gridCellText(row, col, ctx));
      data[col.key] = dataValue(row, col, shown[col.key]);
    }
    return { shown, data };
  });
}

function listingColumns(columns, isDataFile) {
  return uniqueColumns(columns).map(({ key, label, type, exportValue }) => {
    // Money a column draws by hand is an amount in data files, typed and at two decimals.
    if (isDataFile && exportValue) return { key, label: label || key, type: 'amount' };
    return { key, label: label || key, type: LIST_TYPES.has(type) ? type : 'string' };
  });
}

/** One console line naming the list-print design in use, so "the style is not applied" is diagnosable. */
function describeListingDesign(config) {
  if (!config) return 'no saved design (nothing saved or not readable): the current print';
  const color = config.color ? ` ${config.color}` : '';
  return `saved design: ${config.variant}${color}`;
}

/** The organization's saved listing design, or null. */
export function loadListingConfig(apiBaseUrl, token) {
  // `apiBaseUrl` is the WINDOW's url (`.../sws/neo/sales-order`); the configuration lives on the NEO
  // base, one segment up — the same strip `usePdfGenerator` does before it calls a data builder.
  const neoBase = (apiBaseUrl || '').replace(/\/[^/]+$/, '');
  return loadDocTemplateConfig('listing', neoBase, token);
}

export function logListingDesign(config) {
  console.info(`[list-print] ${describeListingDesign(config)}`);
}

/** Asks the report service for the listing. `rows` are the ones `resolveRows` returned. */
export function requestListing(
  { format, spec, title, filters, columns, rows, settings },
  { apiFetch, ui },
) {
  const isDataFile = DATA_FORMATS.has(format);
  return requestPrintable({
    kind: 'listing', spec, format, settings,
    meta: {
      title: title || ui('report'),
      filters: (filters || []).map(({ label, value }) => ({ label, value: String(value ?? '') })),
    },
    columns: listingColumns(columns || [], isDataFile),
    rows: rows.map(row => (isDataFile ? row.data : row.shown)),
  }, { fetchReport: apiFetch, translate: ui });
}

export function saveListingFile(blob, windowName, extension) {
  saveBlobAsFile(blob, `${windowName || 'report'}.${extension}`);
}
