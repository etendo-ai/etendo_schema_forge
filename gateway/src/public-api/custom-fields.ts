import { BadRequestException, HttpException } from '@nestjs/common';
import type { PublicApiEntity } from '@etendo-ai/api-gateway-core';
import { invalidQueryParameter, isRecord, parseUpstreamError, upstreamException, type JsonApiError } from './json-api-http.ts';

// Custom fields of the public API (ETP-6584). The manifest declares one container per
// resource whose window opts in (`custom_fields` -> `_customFields`, `dataType.customFields`);
// its content is the tenant's own definitions, which only Etendo knows. The gateway keys the
// values by the definition CODE; NEO keys them by definition id. Every translation between the
// two lives here, from the definitions NEO returns with `attrValues=true` on the record's own
// window (`response.customFields`), so access follows the resource and the gateway never calls
// the Settings window's spec.

export const CUSTOM_FIELDS = 'custom_fields';
/** Body and row member of the values in NEO, keyed by definition id. */
export const CUSTOM_FIELDS_PATH = '_customFields';
/** Row member of the custom-fields version in NEO; also the write member it is checked against. */
export const CUSTOM_FIELDS_VERSION_PATH = '_customFieldsVersion';
/** The prefix of a custom field in `filter[...]` and `sort`. */
export const CUSTOM_FIELD_PREFIX = `${CUSTOM_FIELDS}.`;
/** A definition code, as Etendo enforces it on create (ETP-6584). */
export const CODE_PATTERN = /^\w{1,60}$/;
/** The version NEO computes: 22 URL-safe characters. */
export const VERSION_PATTERN = /^[\w-]{22}$/;
/** The NEO query parameter that asks for the values and the definitions of the window. */
export const ATTR_VALUES_PARAM = 'attrValues=true';

const CONTAINER_POINTER = `/data/attributes/${CUSTOM_FIELDS}`;
const MAX_IN_VALUES = 100;

export type CustomFieldType = 'T' | 'N' | 'D' | 'L';

export interface CustomFieldDefinition {
  id: string;
  code: string;
  name: string;
  dataType: CustomFieldType;
  mandatory: boolean;
  active: boolean;
  sequenceNumber: number | null;
  options: Array<{ code: string; label: string }>;
}

/** A custom-field filter of a list, as the client wrote it; translated once the definitions are known. */
export interface CustomFieldFilter { code: string; operator: string; value: string; parameter: string }
/** The custom-field sort key of a list (one at most, and first). */
export interface CustomFieldSort { code: string; descending: boolean }

/** Whether a resource carries the custom fields container. */
export function hasCustomFields(entity: PublicApiEntity | undefined): boolean {
  const field = entity?.fields?.[CUSTOM_FIELDS] as { dataType?: { customFields?: unknown } } | undefined;
  return Boolean(entity && Object.hasOwn(entity.fields, CUSTOM_FIELDS) && field?.dataType?.customFields === true);
}

const TYPE_NAMES: Record<CustomFieldType, string> = { T: 'text', N: 'number', D: 'date', L: 'list' };

/** The public name of a definition type. */
export function publicDataType(type: CustomFieldType): string {
  return TYPE_NAMES[type];
}

/**
 * The definitions NEO returned with `attrValues=true` (`response.customFields.definitions`), or
 * `undefined` when the member is absent: the `custom-fields` flag is off for the tenant (or the
 * window does not accept custom fields), so the resource carries none.
 */
export function definitionsOf(envelope: unknown): CustomFieldDefinition[] | undefined {
  const payload = isRecord(envelope) && isRecord(envelope.customFields) ? envelope.customFields : undefined;
  if (!payload || !Array.isArray(payload.definitions)) return undefined;
  const definitions: CustomFieldDefinition[] = [];
  for (const raw of payload.definitions) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.value !== 'string') continue;
    const type = raw.dataType;
    if (type !== 'T' && type !== 'N' && type !== 'D' && type !== 'L') continue;
    definitions.push({
      id: raw.id,
      code: raw.value,
      name: typeof raw.name === 'string' ? raw.name : raw.value,
      dataType: type,
      mandatory: raw.mandatory === true,
      active: raw.active !== false,
      sequenceNumber: typeof raw.sequenceNumber === 'number' ? raw.sequenceNumber : null,
      options: Array.isArray(raw.options)
        ? raw.options.filter(isRecord).filter((option) => typeof option.value === 'string')
          .map((option) => ({ code: String(option.value), label: typeof option.label === 'string' ? option.label : String(option.value) }))
        : [],
    });
  }
  return definitions;
}

/** A stored value as the public API returns it: a number as a JSON number, anything else as is. */
function publicValue(definition: CustomFieldDefinition, value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (definition.dataType === 'N') {
    const number = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(number) ? number : null;
  }
  return value;
}

/**
 * The `custom_fields` of a record: one key per ACTIVE definition, by code, with its value or
 * `null`. `stored` is NEO's `_customFields` (by definition id).
 */
export function toPublicCustomFields(stored: unknown, definitions: CustomFieldDefinition[]): Record<string, unknown> {
  const byId = isRecord(stored) ? stored : {};
  const result: Record<string, unknown> = {};
  for (const definition of definitions) {
    if (!definition.active) continue;
    // defineProperty, not assignment: CODE_PATTERN accepts `__proto__`, which `=` would turn into the prototype.
    Object.defineProperty(result, definition.code, {
      value: publicValue(definition, byId[definition.id]), enumerable: true, writable: true, configurable: true,
    });
  }
  return result;
}

/**
 * Rewrites the NEO rows of a response for the public projection: `_customFields` by code, or
 * removed when the definitions are unknown (flag off), so the container never leaks ids.
 */
export function rewriteRows(rows: Array<Record<string, unknown>>, definitions: CustomFieldDefinition[] | undefined): void {
  for (const row of rows) {
    if (!(CUSTOM_FIELDS_PATH in row)) continue;
    if (definitions) row[CUSTOM_FIELDS_PATH] = toPublicCustomFields(row[CUSTOM_FIELDS_PATH], definitions);
    else delete row[CUSTOM_FIELDS_PATH];
  }
}

function customFieldError(code: string, detail: string, customField?: string): JsonApiError {
  return {
    status: '400',
    code,
    title: 'Bad Request',
    detail,
    source: { pointer: customField === undefined ? CONTAINER_POINTER : `${CONTAINER_POINTER}/${customField}` },
  };
}

/**
 * The detail of every refusal while custom fields are off. Etendo evaluates the flag for the
 * tenant of the key (its owner's account), never for the key's own user, so every key of a tenant
 * gets the same answer (ETP-6831).
 */
export const CUSTOM_FIELDS_DISABLED_DETAIL = 'Custom fields are not enabled for this tenant.';

/** The 400 of a write that sends `custom_fields` while the tenant has none (flag off). */
export function customFieldsDisabled(): HttpException {
  return new BadRequestException({
    errors: [customFieldError('custom_fields_disabled', CUSTOM_FIELDS_DISABLED_DETAIL)],
  });
}

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether a text is a calendar date `yyyy-MM-dd` that exists (no timezone is ever applied). */
export function isCalendarDate(raw: string): boolean {
  const match = CALENDAR_DATE.exec(raw);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Why a value does not fit its definition, or `undefined` when it does (`null` always fits: it clears). */
function valueProblem(definition: CustomFieldDefinition, value: unknown): string | undefined {
  if (value === null) return undefined;
  switch (definition.dataType) {
    case 'N':
      return typeof value === 'number' && Number.isFinite(value) ? undefined : 'must be a number';
    case 'D':
      return typeof value === 'string' && isCalendarDate(value) ? undefined : 'must be a date as yyyy-MM-dd';
    case 'L':
      if (typeof value !== 'string' || !value) return 'must be the code of one of its options';
      return definition.options.some((option) => option.code === value)
        ? undefined
        : `must be the code of one of its options (${definition.options.map((option) => option.code).join(', ') || 'none'})`;
    default:
      return typeof value === 'string' && value.trim() ? undefined : 'must be a text that is not empty';
  }
}

/**
 * Translates the `custom_fields` of a write (by code) to NEO's `_customFields` (by id). Every
 * problem is a 400 pointing at the code (`/data/attributes/custom_fields/<code>`): an unknown
 * code (which includes another tenant's), an inactive one, or a value of the wrong type. NEO
 * checks the same again, with its own rules (mandatory, lock), when it writes.
 */
export function toNeoCustomFields(input: unknown, definitions: CustomFieldDefinition[]): Record<string, unknown> {
  if (!isRecord(input)) {
    throw new BadRequestException({
      errors: [customFieldError('invalid_custom_fields', '"custom_fields" must be an object keyed by the code of each custom field.')],
    });
  }
  const byCode = new Map(definitions.map((definition) => [definition.code, definition]));
  const errors: JsonApiError[] = [];
  const result: Record<string, unknown> = {};
  for (const [code, value] of Object.entries(input)) {
    const definition = CODE_PATTERN.test(code) ? byCode.get(code) : undefined;
    if (!definition) {
      errors.push(customFieldError('unknown_custom_field', `"${code}" is not a custom field of this resource. GET /api/v1/custom-fields lists them.`, code));
      continue;
    }
    if (!definition.active) {
      errors.push(customFieldError('inactive_custom_field', `The custom field "${code}" is not active.`, code));
      continue;
    }
    const problem = valueProblem(definition, value);
    if (problem) {
      errors.push(customFieldError('invalid_custom_field_value', `The custom field "${code}" (${publicDataType(definition.dataType)}) ${problem}.`, code));
      continue;
    }
    result[definition.id] = value;
  }
  if (errors.length) throw new BadRequestException({ errors });
  return result;
}

// NEO refusals of a value that are about the input, not about the record: 400 for the public API.
const INPUT_REFUSALS: Record<string, string> = {
  ETGO_CustomFieldInvalidNumber: 'invalid_custom_field_value',
  ETGO_CustomFieldInvalidDate: 'invalid_custom_field_value',
  ETGO_CustomFieldValueEmpty: 'invalid_custom_field_value',
  ETGO_CustomFieldValueTypeMismatch: 'invalid_custom_field_value',
  ETGO_CustomFieldEnumValueNotOption: 'invalid_custom_field_value',
  ETGO_CustomFieldOneValueColumn: 'invalid_custom_field_value',
  // ETP-6747: a text longer than NEO's value column (2000 characters).
  ETGO_CustomFieldValueTooLong: 'invalid_custom_field_value',
  ETGO_CustomFieldUnknown: 'unknown_custom_field',
  ETGO_CustomFieldDefinitionInactive: 'inactive_custom_field',
};
const DISABLED_KEY = 'ETGO_CustomFieldsDisabled';

/** The message keys of a NEO refusal (`error.messageKeys`, or the top-level ones). */
export function messageKeysOf(body: unknown): string[] {
  const root = isRecord(body) ? body : {};
  const nested = isRecord(root.error) ? root.error : {};
  const keys = [nested.messageKeys, root.messageKeys].find(Array.isArray) ?? [];
  return keys.filter((key): key is string => typeof key === 'string');
}

/** Whether a NEO refusal is about custom fields (one of its keys is a custom-field key). */
export function isCustomFieldRefusal(body: unknown): boolean {
  return messageKeysOf(body).some((key) => key.startsWith('ETGO_CustomField'));
}

/**
 * Adapts a NEO refusal about custom fields for the public API, or `undefined` when it is not
 * one. The definition id NEO names in `error.field` becomes the code in `source.pointer` of a
 * write, so the error names what the client sent; input refusals answer 400, rules about the
 * record (mandatory, lock, record outside the window) keep their status.
 */
export function customFieldRefusal(
  status: number,
  body: unknown,
  definitions: CustomFieldDefinition[] | undefined,
  onWrite: boolean,
): HttpException | undefined {
  const keys = messageKeysOf(body);
  if (!keys.some((key) => key.startsWith('ETGO_CustomField'))) return undefined;
  if (keys.includes(DISABLED_KEY)) return onWrite ? customFieldsDisabled() : undefined;
  const base = upstreamException(status, body);
  // A status the gateway does not pass through (5xx) already became a 502 without internals.
  if (base.getStatus() !== status) return base;
  const fieldId = parseUpstreamError(body).field;
  const code = fieldId ? definitions?.find((definition) => definition.id === fieldId)?.code : undefined;
  const inputCode = onWrite ? keys.map((key) => INPUT_REFUSALS[key]).find(Boolean) : undefined;
  const finalStatus = inputCode ? 400 : status;
  const errors = (base.getResponse() as { errors: JsonApiError[] }).errors.map((error) => {
    const { field: _field, ...meta } = error.meta ?? {};
    return {
      ...error,
      ...(inputCode ? { status: '400', code: inputCode, title: 'Bad Request' } : {}),
      ...(onWrite ? { source: { pointer: code ? `${CONTAINER_POINTER}/${code}` : CONTAINER_POINTER } } : {}),
      meta: code && !onWrite ? { ...meta, customField: code } : meta,
    };
  }).map(({ meta, ...error }) => (Object.keys(meta).length ? { ...error, meta } : error));
  return new HttpException({ errors }, finalStatus);
}

/**
 * Splits the custom-field filters (`filter[custom_fields.<code>]...`) and the custom-field sort
 * key (`sort=custom_fields.<code>`, one at most and first, since NEO orders by it before the
 * list's own order) out of a list query; the rest is the ordinary query. The total number of
 * filters, both kinds, stays within `maxFilters`.
 */
export function splitCustomFieldQuery(query: Record<string, unknown>, maxFilters: number): {
  rest: Record<string, unknown>;
  filters: CustomFieldFilter[];
  sort?: CustomFieldSort;
  linkParams: Array<[string, string]>;
} {
  const rest: Record<string, unknown> = { ...query };
  const filters: CustomFieldFilter[] = [];
  const linkParams: Array<[string, string]> = [];
  if (isRecord(query.filter)) {
    const ordinary = splitCustomFilters(query.filter, maxFilters, filters, linkParams);
    if (Object.keys(ordinary).length) rest.filter = ordinary;
    else delete rest.filter;
  }
  const sort = typeof query.sort === 'string' ? splitCustomSort(query.sort, rest) : undefined;
  return { rest, filters, ...(sort ? { sort } : {}), linkParams };
}

/** Collects the custom filters (and their link parameters) and returns the ordinary ones. */
function splitCustomFilters(
  filter: Record<string, unknown>,
  maxFilters: number,
  filters: CustomFieldFilter[],
  linkParams: Array<[string, string]>,
): Record<string, unknown> {
  const ordinary: Record<string, unknown> = {};
  let total = 0;
  for (const [name, spec] of Object.entries(filter)) {
    total += isRecord(spec) ? Math.max(1, Object.keys(spec).length) : 1;
    if (!name.startsWith(CUSTOM_FIELD_PREFIX)) {
      ordinary[name] = spec;
      continue;
    }
    const code = name.slice(CUSTOM_FIELD_PREFIX.length);
    for (const [operator, value, parameter] of customFilterEntries(name, spec)) {
      if (typeof value !== 'string') throw invalidQueryParameter(parameter, 'Send one value per filter parameter; use the "in" operator with a comma-separated list for several.');
      filters.push({ code, operator, value, parameter });
      linkParams.push([parameter, value]);
    }
  }
  if (total > maxFilters) throw invalidQueryParameter('filter', `Use at most ${maxFilters} filters per request.`);
  return ordinary;
}

/** The `[operator, value, parameter]` entries of one `filter[custom_fields.<code>]` member. */
function customFilterEntries(name: string, spec: unknown): Array<[string, unknown, string]> {
  let entries: Array<[string, unknown, string]> = [];
  if (typeof spec === 'string') entries = [['eq', spec, `filter[${name}]`]];
  else if (isRecord(spec)) entries = Object.entries(spec).map(([operator, value]) => [operator, value, `filter[${name}][${operator}]`]);
  if (!entries.length) throw invalidQueryParameter(`filter[${name}]`, 'Use a single value or one operator per parameter: filter[custom_fields.<code>][<operator>]=<value>.');
  return entries;
}

/** Takes a custom sort key listed first out of `rest.sort`; refuses one listed later. */
function splitCustomSort(sortParam: string, rest: Record<string, unknown>): CustomFieldSort | undefined {
  if (!sortParam.includes(CUSTOM_FIELD_PREFIX)) return undefined;
  const items = sortParam.split(',');
  const isCustom = (item: string) => item.replace(/^-/, '').startsWith(CUSTOM_FIELD_PREFIX);
  if (items.slice(1).some(isCustom)) {
    throw invalidQueryParameter('sort', 'Sort by one custom field at most, and list it first.');
  }
  if (!isCustom(items[0])) return undefined;
  const descending = items[0].startsWith('-');
  if (items.length > 1) rest.sort = items.slice(1).join(',');
  else delete rest.sort;
  return { code: items[0].slice((descending ? 1 : 0) + CUSTOM_FIELD_PREFIX.length), descending };
}

// Public operator -> NEO attrFilters operator, per definition type.
const OPERATORS: Record<CustomFieldType, Record<string, string>> = {
  T: { eq: 'iEquals', ne: 'iNotEqual', contains: 'iContains' },
  N: { eq: 'equals', ne: 'notEqual', gt: 'greaterThan', gte: 'greaterOrEqual', lt: 'lessThan', lte: 'lessOrEqual' },
  D: { eq: 'equals', gt: 'greaterThan', gte: 'greaterOrEqual', lt: 'lessThan', lte: 'lessOrEqual' },
  L: { eq: 'equals', ne: 'notEqual', in: 'equals' },
};

/** The operators a custom field of a type accepts (also documented in the OpenAPI). */
export function customFieldOperators(type: CustomFieldType): string[] {
  return Object.keys(OPERATORS[type]);
}

function definitionForQuery(code: string, definitions: CustomFieldDefinition[], parameter: string): CustomFieldDefinition {
  const definition = CODE_PATTERN.test(code) ? definitions.find((candidate) => candidate.code === code) : undefined;
  if (!definition) throw invalidQueryParameter(parameter, `"${code}" is not a custom field of this resource. GET /api/v1/custom-fields lists them.`);
  if (!definition.active) throw invalidQueryParameter(parameter, `The custom field "${code}" is not active.`);
  return definition;
}

function filterValue(definition: CustomFieldDefinition, filter: CustomFieldFilter): unknown {
  const { value, parameter } = filter;
  if (value === '') throw invalidQueryParameter(parameter, 'The filter value must not be empty.');
  switch (definition.dataType) {
    case 'N':
      if (!/^-?\d+(\.\d+)?$/.test(value) || !Number.isFinite(Number(value))) throw invalidQueryParameter(parameter, 'The filter value must be a number.');
      return Number(value);
    case 'D':
      if (!isCalendarDate(value)) throw invalidQueryParameter(parameter, 'Use a calendar date as yyyy-MM-dd.');
      return value;
    case 'L': {
      if (filter.operator !== 'in') return value;
      const parts = value.split(',');
      if (parts.length > MAX_IN_VALUES) throw invalidQueryParameter(parameter, `Use at most ${MAX_IN_VALUES} values in a list.`);
      if (parts.some((part) => part === '')) throw invalidQueryParameter(parameter, 'The value list must not contain empty items.');
      return parts;
    }
    default:
      if (value.length > 255) throw invalidQueryParameter(parameter, 'The filter value must not exceed 255 characters.');
      return value;
  }
}

/**
 * The NEO list parameters of the custom-field filters and sort of a list (no leading `&`):
 * `attrFilters` (the operator form; every entry is ANDed with the list's own criteria) and
 * `attrSortDef` / `attrSortDir`. Codes are resolved against the window's definitions.
 */
export function neoCustomFieldParams(
  filters: CustomFieldFilter[],
  sort: CustomFieldSort | undefined,
  definitions: CustomFieldDefinition[],
): string[] {
  const params: string[] = [];
  if (filters.length) {
    const entries = filters.map((filter) => {
      const definition = definitionForQuery(filter.code, definitions, filter.parameter);
      const operator = OPERATORS[definition.dataType][filter.operator];
      if (!operator) {
        throw invalidQueryParameter(filter.parameter, `Operator "${filter.operator}" is not supported on the ${publicDataType(definition.dataType)} custom field "${filter.code}". Use ${customFieldOperators(definition.dataType).join(', ')}.`);
      }
      return { definitionId: definition.id, operator, value: filterValue(definition, filter) };
    });
    params.push(`attrFilters=${encodeURIComponent(JSON.stringify(entries))}`);
  }
  if (sort) {
    const definition = definitionForQuery(sort.code, definitions, 'sort');
    params.push(`attrSortDef=${encodeURIComponent(definition.id)}`, `attrSortDir=${sort.descending ? 'desc' : 'asc'}`);
  }
  return params;
}

/** A definition as the read-only `custom-fields` resource publishes it. */
export function toCustomFieldResource(definition: CustomFieldDefinition, resource: string) {
  return {
    type: 'custom-fields',
    id: definition.id,
    attributes: {
      code: definition.code,
      name: definition.name,
      resource,
      data_type: publicDataType(definition.dataType),
      mandatory: definition.mandatory,
      active: definition.active,
      sequence_number: definition.sequenceNumber,
      ...(definition.dataType === 'L' ? { options: definition.options.map((option) => ({ code: option.code, label: option.label })) } : {}),
    },
    links: { self: `/api/v1/custom-fields/${encodeURIComponent(definition.id)}` },
  };
}
