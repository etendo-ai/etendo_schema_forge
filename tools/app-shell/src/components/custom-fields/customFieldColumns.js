/**
 * ETP-6591 — custom fields as list columns. Pure helpers that turn `response.attributeGrid.definitions` of a header
 * list GET (`attrGrid=true`, com.etendoerp.go `AttributeGridPayload`) into runtime grid columns, and an advanced-filter
 * condition on one of them into the `attrFilters` entry the backend reads (`AttributeListRequest`).
 *
 * A column is keyed `cf:<definitionId>` and reads `row._attributes[<definitionId>].value`. It never reaches the
 * generic `criteria=` builder: its condition leaves through `toQueryParams`, and its sort through `attrSortDef`
 * (useEntity `buildListQuery`). Imports are relative so `node --test` can load this module.
 */
import { formatGroupedNumber } from '../../lib/formatCurrency.js';
import { formatCalendarDate } from '../../lib/dateOnly.js';
import { isCapabilityVisible, CUSTOM_FIELDS_CAPABILITY } from '../../lib/capabilityVisibility.js';

export const CUSTOM_FIELD_KEY_PREFIX = 'cf:';

/** Every custom-field list param. `_summary` refuses them all (400). */
export const ATTR_LIST_PARAMS = Object.freeze(['attrGrid', 'attrFilters', 'attrSortDef', 'attrSortDir']);

/**
 * ETP-6832 — the custom-field list params a `_distinct` value fetch leaves out: the grid payload and the sort shape
 * the list page only. `attrFilters` stays, so the backend narrows the dropdown values by the custom-field filter.
 */
export const ATTR_NON_FILTER_PARAMS = Object.freeze(['attrGrid', 'attrSortDef', 'attrSortDir']);

const ATTR_FILTERS = 'attrFilters';

/** Definition `dataType` → grid column `type` (cell alignment) and AdvancedFilterBuilder `filterMode`. */
const COLUMN_BY_DATA_TYPE = Object.freeze({
  T: { type: 'string', filterMode: 'text' },
  N: { type: 'decimal', filterMode: 'numeric' },
  D: { type: 'date', filterMode: 'date' },
  L: { type: 'string', filterMode: 'enumLabel' },
});

export function isCustomFieldKey(key) {
  return typeof key === 'string' && key.startsWith(CUSTOM_FIELD_KEY_PREFIX);
}

/** The stored value of a definition on a list row (`null` when absent). */
export function customFieldValue(row, definitionId) {
  const value = row?._attributes?.[definitionId]?.value;
  return value === undefined || value === '' ? null : value;
}

/** A number as the grid shows it: grouped, with exactly the decimals it has (never rounded). */
function formatNumber(value) {
  return formatGroupedNumber(value, { maximumFractionDigits: decimalCount(value) });
}

/** The decimals a number really has, exponent form included (`1e-7` has 7, `1.5e2` has 0); capped at 20. */
function decimalCount(value) {
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const fraction = (mantissa.split('.')[1] ?? '').length;
  return Math.min(20, Math.max(0, fraction - Number(exponent)));
}

function cellText(def, value, locale, optionLabels) {
  if (value == null) return '';
  if (def.dataType === 'N') return formatNumber(value);
  if (def.dataType === 'D') return formatCalendarDate(value, locale);
  if (def.dataType === 'L') return optionLabels[value] ?? String(value);
  return String(value);
}

/** One `attrFilters` entry for an advanced-filter condition (frozen contract, see the module doc). */
export function toAttrFilter(definitionId, row) {
  const filter = { definitionId, operator: row.operator };
  if (row.operator === 'isNull' || row.operator === 'isNotNull') return filter;
  if (row.operator === 'between') {
    const [start, end] = Array.isArray(row.value) ? row.value : [];
    return { ...filter, start, end };
  }
  return { ...filter, value: row.value };
}

/**
 * The query side of a custom-field column, built from its key alone: what a filter condition or a sort on `cf:<id>`
 * sends needs no definition. Lets a restored filter or sort travel in the first request, before the definitions
 * arrive with its response.
 */
export function customFieldQueryColumn(key) {
  const id = key.slice(CUSTOM_FIELD_KEY_PREFIX.length);
  return {
    key,
    customFieldId: id,
    attrSortDef: id,
    toQueryParams: condition => `${ATTR_FILTERS}=${encodeURIComponent(JSON.stringify([toAttrFilter(id, condition)]))}`,
  };
}

/**
 * The runtime columns of the window's custom fields, in the backend's display order. Hidden until the user turns them
 * on in the column chooser (`gridDefaultHidden`, decision D4). `andOnly`: the backend ANDs attribute filters with the
 * rest of the list filter (decision D1), see `hasOrJunctionCustomFieldCondition`.
 */
export function buildCustomFieldColumns(definitions, locale) {
  if (!Array.isArray(definitions)) return [];
  return definitions
    .filter(def => def?.id && Object.hasOwn(COLUMN_BY_DATA_TYPE, def.dataType))
    .map(def => {
      const name = String(def.name ?? '');
      const optionLabels = Object.fromEntries((Array.isArray(def.options) ? def.options : [])
        .filter(option => option?.value != null)
        .map(option => [option.value, String(option.label ?? option.value)]));
      return {
        ...customFieldQueryColumn(`${CUSTOM_FIELD_KEY_PREFIX}${def.id}`),
        // A name an admin typed: pinned for every locale so no dictionary lookup "translates" it.
        label: name,
        labels: { [locale]: name, en_US: name },
        ...COLUMN_BY_DATA_TYPE[def.dataType],
        ...(def.dataType === 'L' ? { enumLabels: optionLabels } : {}),
        gridDefaultHidden: true,
        andOnly: true,
        render: row => cellText(def, customFieldValue(row, def.id), locale, optionLabels),
      };
    });
}

/**
 * Folds the per-condition `attrFilters` segments of `extractQueryParamConditions` into ONE param: the servlet reads a
 * single value per key, so a second `attrFilters=` would be silently dropped. Other segments pass through untouched.
 */
export function mergeAttrFilterSegments(extraParams) {
  if (!extraParams) return extraParams;
  const others = [];
  const filters = [];
  for (const segment of extraParams.split('&')) {
    if (segment.startsWith(`${ATTR_FILTERS}=`)) {
      filters.push(...JSON.parse(decodeURIComponent(segment.slice(ATTR_FILTERS.length + 1))));
    } else if (segment) {
      others.push(segment);
    }
  }
  if (filters.length > 0) others.push(`${ATTR_FILTERS}=${encodeURIComponent(JSON.stringify(filters))}`);
  return others.length > 0 ? others.join('&') : null;
}

/** Whether an OR advanced filter holds a custom-field condition, which the backend still ANDs (D1). */
export function hasOrJunctionCustomFieldCondition(advancedFilter, columns) {
  // A single condition has no junction to break.
  // `?? 0`: a missing `conditions` reads as none, as the negated `> 1` did (undefined > 1 is false).
  if (advancedFilter?.rowOperator !== 'or' || (advancedFilter.conditions?.length ?? 0) <= 1) return false;
  const keys = new Set((columns ?? []).filter(column => column.customFieldId).map(column => column.key));
  return advancedFilter.conditions.some(condition => keys.has(condition?.field));
}

/** `window.customFields` of the frontend contract, read with the generator's rule (`resolveCustomFieldsConfig`). */
export function isCustomFieldsWindow(contractWindow) {
  const cfg = contractWindow?.customFields;
  return cfg === true || (typeof cfg === 'object' && cfg !== null && cfg.enabled !== false);
}

/**
 * Whether a list surface may show custom-field columns. `candidate`: the window opted in and the surface supports a
 * grid view (the columns only appear through its column chooser). `enabled`: the role also has the capability.
 */
export function resolveCustomFieldsAccess(customFieldsSurface, gridViewSurfaceEligible, capabilities) {
  const candidate = Boolean(customFieldsSurface && gridViewSurfaceEligible);
  return { candidate, enabled: candidate && isCapabilityVisible(capabilities, CUSTOM_FIELDS_CAPABILITY) };
}

/** The `gridView.extraColumns` entry DataTable appends after the table's own columns; none without custom fields. */
export function customFieldExtraColumnsProp(customFieldColumns) {
  return customFieldColumns.length > 0 ? { extraColumns: customFieldColumns } : {};
}

/** Custom-field columns stay hidden until the personal grid view is loaded (it decides their visibility). */
export function hiddenColumnsWithCustomFields(hiddenColumns, customFieldColumns, gridViewActive) {
  if (customFieldColumns.length === 0 || gridViewActive) return hiddenColumns;
  return [...hiddenColumns, ...customFieldColumns.map(column => column.key)];
}

/** The print fetch sorts only through `_sortBy`, which cannot name a custom field: such a sort falls back to the window's. */
export function resolvePrintableSort(sortColumn, sortDirection, windowSortColumn, windowSortDirection) {
  return isCustomFieldKey(sortColumn)
    ? { sortColumn: windowSortColumn, sortDirection: windowSortDirection }
    : { sortColumn, sortDirection };
}
