// @covers gateway/src/public-api/custom-fields.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpException } from '@nestjs/common';
import {
  CODE_PATTERN,
  CUSTOM_FIELDS_DISABLED_DETAIL,
  customFieldsDisabled,
  VERSION_PATTERN,
  customFieldOperators,
  customFieldRefusal,
  isCalendarDate,
  isCustomFieldRefusal,
  neoCustomFieldParams,
  rewriteRows,
  splitCustomFieldQuery,
  toNeoCustomFields,
  toPublicCustomFields,
  type CustomFieldDefinition,
  type CustomFieldFilter,
} from '../src/public-api/custom-fields.ts';

const def = (id: string, code: string, dataType: CustomFieldDefinition['dataType'], extra: Partial<CustomFieldDefinition> = {}): CustomFieldDefinition => ({
  id, code, name: code, dataType, mandatory: false, active: true, sequenceNumber: null, options: [], ...extra,
});

const DEFS: CustomFieldDefinition[] = [
  def('D1', 'CF_NOTE', 'T'),
  def('D2', 'CF_QTY', 'N'),
  def('D3', 'CF_DUE', 'D'),
  def('D4', 'CF_COLOR', 'L', { options: [{ code: 'RED', label: 'Red' }, { code: 'BLUE', label: 'Blue' }] }),
  def('D5', 'CF_OLD', 'T', { active: false }),
];

/** The JSON:API errors of a thrown HttpException, with its status. */
function refusal(action: () => unknown) {
  try {
    action();
  } catch (error) {
    assert.ok(error instanceof HttpException, `expected an HttpException, got ${String(error)}`);
    return { status: error.getStatus(), errors: (error.getResponse() as { errors: Array<Record<string, any>> }).errors };
  }
  assert.fail('expected a refusal');
}

// ── toNeoCustomFields: the write trust boundary ──────────────────────────────

test('toNeoCustomFields keys valid values by definition id and keeps null as a clear', () => {
  assert.deepEqual(
    toNeoCustomFields({ CF_NOTE: 'hello', CF_QTY: 2.5, CF_DUE: '2024-02-29', CF_COLOR: 'RED' }, DEFS),
    { D1: 'hello', D2: 2.5, D3: '2024-02-29', D4: 'RED' },
  );
  assert.deepEqual(
    toNeoCustomFields({ CF_NOTE: null, CF_QTY: null, CF_DUE: null, CF_COLOR: null }, DEFS),
    { D1: null, D2: null, D3: null, D4: null },
  );
});

test('toNeoCustomFields refuses a body that is not an object with 400 invalid_custom_fields on the container', () => {
  for (const input of [null, 'x', 3, ['CF_NOTE']]) {
    const { status, errors } = refusal(() => toNeoCustomFields(input, DEFS));
    assert.equal(status, 400, String(input));
    assert.equal(errors[0].code, 'invalid_custom_fields');
    assert.equal(errors[0].source.pointer, '/data/attributes/custom_fields');
  }
});

test('toNeoCustomFields refuses an unknown, foreign or malformed code with a pointer at that code', () => {
  // A code of another tenant is simply not among this window's definitions.
  for (const code of ['CF_MISSING', 'OTHER_TENANT_CF', 'bad-code', 'a'.repeat(61)]) {
    const { status, errors } = refusal(() => toNeoCustomFields({ [code]: 'x' }, DEFS));
    assert.equal(status, 400, code);
    assert.equal(errors[0].code, 'unknown_custom_field', code);
    assert.equal(errors[0].source.pointer, `/data/attributes/custom_fields/${code}`, code);
  }
});

test('toNeoCustomFields treats a __proto__ key as an unknown code and never touches the prototype', () => {
  const input = JSON.parse('{"__proto__": {"polluted": true}}');
  const { status, errors } = refusal(() => toNeoCustomFields(input, DEFS));
  assert.equal(status, 400);
  assert.equal(errors[0].code, 'unknown_custom_field');
  assert.equal(errors[0].source.pointer, '/data/attributes/custom_fields/__proto__');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test('toNeoCustomFields refuses an inactive definition with inactive_custom_field', () => {
  const { status, errors } = refusal(() => toNeoCustomFields({ CF_OLD: 'x' }, DEFS));
  assert.equal(status, 400);
  assert.equal(errors[0].code, 'inactive_custom_field');
  assert.equal(errors[0].source.pointer, '/data/attributes/custom_fields/CF_OLD');
});

test('toNeoCustomFields refuses a value of the wrong type for each data type', () => {
  const wrong: Array<[string, unknown]> = [
    ['CF_NOTE', ''], ['CF_NOTE', '   '], ['CF_NOTE', 5], ['CF_NOTE', true],
    ['CF_QTY', '5'], ['CF_QTY', Number.NaN], ['CF_QTY', Number.POSITIVE_INFINITY], ['CF_QTY', {}],
    ['CF_DUE', '2024/01/01'], ['CF_DUE', '2024-1-1'], ['CF_DUE', '2024-01-01T00:00:00Z'], ['CF_DUE', 20240101],
    ['CF_COLOR', 'GREEN'], ['CF_COLOR', ''], ['CF_COLOR', 'red'], ['CF_COLOR', 1],
  ];
  for (const [code, value] of wrong) {
    const { status, errors } = refusal(() => toNeoCustomFields({ [code]: value }, DEFS));
    assert.equal(status, 400, `${code}=${String(value)}`);
    assert.equal(errors[0].code, 'invalid_custom_field_value', `${code}=${String(value)}`);
    assert.equal(errors[0].source.pointer, `/data/attributes/custom_fields/${code}`);
  }
});

test('toNeoCustomFields names the options of a list field when the value is not one of them', () => {
  const { errors } = refusal(() => toNeoCustomFields({ CF_COLOR: 'GREEN' }, DEFS));
  assert.match(errors[0].detail, /RED, BLUE/);
});

test('toNeoCustomFields refuses impossible calendar dates', () => {
  for (const value of ['2023-02-29', '2024-02-30', '2024-04-31', '2024-13-01', '2024-00-10', '2024-01-00']) {
    const { errors } = refusal(() => toNeoCustomFields({ CF_DUE: value }, DEFS));
    assert.equal(errors[0].code, 'invalid_custom_field_value', value);
  }
  assert.equal(isCalendarDate('2024-02-29'), true);
  assert.equal(isCalendarDate('2023-02-28'), true);
});

test('toNeoCustomFields reports every bad key at once', () => {
  const { errors } = refusal(() => toNeoCustomFields({ CF_MISSING: 'x', CF_QTY: 'x', CF_NOTE: 'ok' }, DEFS));
  assert.deepEqual(errors.map((error) => error.code), ['unknown_custom_field', 'invalid_custom_field_value']);
});

// ── splitCustomFieldQuery ────────────────────────────────────────────────────

test('splitCustomFieldQuery takes the custom filters out and leaves the ordinary query', () => {
  const split = splitCustomFieldQuery({
    filter: { name: 'Acme', 'custom_fields.CF_NOTE': 'x', 'custom_fields.CF_QTY': { gte: '2', lt: '9' } },
    page: { size: '10' },
  }, 20);
  assert.deepEqual(split.rest, { filter: { name: 'Acme' }, page: { size: '10' } });
  assert.deepEqual(split.filters, [
    { code: 'CF_NOTE', operator: 'eq', value: 'x', parameter: 'filter[custom_fields.CF_NOTE]' },
    { code: 'CF_QTY', operator: 'gte', value: '2', parameter: 'filter[custom_fields.CF_QTY][gte]' },
    { code: 'CF_QTY', operator: 'lt', value: '9', parameter: 'filter[custom_fields.CF_QTY][lt]' },
  ]);
  assert.deepEqual(split.linkParams, [
    ['filter[custom_fields.CF_NOTE]', 'x'],
    ['filter[custom_fields.CF_QTY][gte]', '2'],
    ['filter[custom_fields.CF_QTY][lt]', '9'],
  ]);
  assert.equal(split.sort, undefined);
});

test('splitCustomFieldQuery drops the filter member when every filter is custom', () => {
  const split = splitCustomFieldQuery({ filter: { 'custom_fields.CF_NOTE': 'x' } }, 20);
  assert.equal('filter' in split.rest, false);
});

test('splitCustomFieldQuery caps the filters at the limit, counting custom and ordinary together', () => {
  const custom = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`custom_fields.CF_${i}`, 'x']));
  assert.equal(splitCustomFieldQuery({ filter: custom(20) }, 20).filters.length, 20);
  for (const filter of [custom(21), { ...custom(19), name: 'a', tax_id: 'b' }, { ...custom(18), 'custom_fields.CF_R': { gte: '1', lte: '2', ne: '3' } }]) {
    const { status, errors } = refusal(() => splitCustomFieldQuery({ filter }, 20));
    assert.equal(status, 400);
    assert.equal(errors[0].source.parameter, 'filter');
  }
});

test('splitCustomFieldQuery refuses an empty operator object or a repeated value', () => {
  assert.equal(refusal(() => splitCustomFieldQuery({ filter: { 'custom_fields.CF_NOTE': {} } }, 20)).errors[0].source.parameter, 'filter[custom_fields.CF_NOTE]');
  assert.equal(refusal(() => splitCustomFieldQuery({ filter: { 'custom_fields.CF_NOTE': ['a', 'b'] } }, 20)).status, 400);
  assert.equal(
    refusal(() => splitCustomFieldQuery({ filter: { 'custom_fields.CF_NOTE': { eq: ['a', 'b'] } } }, 20)).errors[0].source.parameter,
    'filter[custom_fields.CF_NOTE][eq]',
  );
});

test('splitCustomFieldQuery takes a custom sort key listed first, ascending or descending', () => {
  const descending = splitCustomFieldQuery({ sort: '-custom_fields.CF_DUE,name' }, 20);
  assert.deepEqual(descending.sort, { code: 'CF_DUE', descending: true });
  assert.equal(descending.rest.sort, 'name');
  const alone = splitCustomFieldQuery({ sort: 'custom_fields.CF_DUE' }, 20);
  assert.deepEqual(alone.sort, { code: 'CF_DUE', descending: false });
  assert.equal('sort' in alone.rest, false);
  assert.equal(splitCustomFieldQuery({ sort: 'name,-updated' }, 20).rest.sort, 'name,-updated');
});

test('splitCustomFieldQuery refuses a custom sort key that is not first, or two of them', () => {
  for (const sort of ['name,custom_fields.CF_DUE', 'custom_fields.CF_DUE,-custom_fields.CF_QTY']) {
    const { status, errors } = refusal(() => splitCustomFieldQuery({ sort }, 20));
    assert.equal(status, 400, sort);
    assert.equal(errors[0].source.parameter, 'sort');
  }
});

// ── neoCustomFieldParams / customFieldOperators ──────────────────────────────

const filter = (code: string, operator: string, value: string): CustomFieldFilter => ({ code, operator, value, parameter: `filter[custom_fields.${code}][${operator}]` });
const attrFilters = (params: string[]) => JSON.parse(decodeURIComponent(params.find((param) => param.startsWith('attrFilters='))!.slice('attrFilters='.length)));

test('customFieldOperators lists the operators of each type; in only on lists, contains only on texts', () => {
  assert.deepEqual(customFieldOperators('T'), ['eq', 'ne', 'contains']);
  assert.deepEqual(customFieldOperators('N'), ['eq', 'ne', 'gt', 'gte', 'lt', 'lte']);
  assert.deepEqual(customFieldOperators('D'), ['eq', 'gt', 'gte', 'lt', 'lte']);
  assert.deepEqual(customFieldOperators('L'), ['eq', 'ne', 'in']);
});

test('neoCustomFieldParams translates each type and operator to a NEO attrFilters entry by definition id', () => {
  const params = neoCustomFieldParams([
    filter('CF_NOTE', 'contains', 'ab'),
    filter('CF_QTY', 'gt', '-1.5'),
    filter('CF_DUE', 'gte', '2024-01-01'),
    filter('CF_DUE', 'lte', '2024-12-31'),
    filter('CF_COLOR', 'in', 'RED,BLUE'),
    filter('CF_COLOR', 'ne', 'RED'),
  ], undefined, DEFS);
  assert.deepEqual(attrFilters(params), [
    { definitionId: 'D1', operator: 'iContains', value: 'ab' },
    { definitionId: 'D2', operator: 'greaterThan', value: -1.5 },
    { definitionId: 'D3', operator: 'greaterOrEqual', value: '2024-01-01' },
    { definitionId: 'D3', operator: 'lessOrEqual', value: '2024-12-31' },
    { definitionId: 'D4', operator: 'equals', value: ['RED', 'BLUE'] },
    { definitionId: 'D4', operator: 'notEqual', value: 'RED' },
  ]);
  assert.equal(params.some((param) => param.startsWith('attrSort')), false);
});

test('neoCustomFieldParams sends the sort by definition id and direction', () => {
  assert.deepEqual(neoCustomFieldParams([], { code: 'CF_DUE', descending: true }, DEFS), ['attrSortDef=D3', 'attrSortDir=desc']);
  assert.deepEqual(neoCustomFieldParams([], { code: 'CF_QTY', descending: false }, DEFS), ['attrSortDef=D2', 'attrSortDir=asc']);
  assert.deepEqual(neoCustomFieldParams([], undefined, DEFS), []);
});

test('neoCustomFieldParams refuses an operator the type does not accept', () => {
  for (const [code, operator] of [['CF_QTY', 'contains'], ['CF_NOTE', 'in'], ['CF_QTY', 'in'], ['CF_DUE', 'ne'], ['CF_COLOR', 'gt'], ['CF_NOTE', 'like']]) {
    const { status, errors } = refusal(() => neoCustomFieldParams([filter(code, operator, '1')], undefined, DEFS));
    assert.equal(status, 400, `${code} ${operator}`);
    assert.equal(errors[0].source.parameter, `filter[custom_fields.${code}][${operator}]`);
  }
});

test('neoCustomFieldParams caps an in list at 100 values and refuses empty items', () => {
  const values = (count: number) => Array.from({ length: count }, (_, i) => `V${i}`).join(',');
  assert.equal(attrFilters(neoCustomFieldParams([filter('CF_COLOR', 'in', values(100))], undefined, DEFS))[0].value.length, 100);
  for (const value of [values(101), 'RED,,BLUE', 'RED,']) {
    assert.equal(refusal(() => neoCustomFieldParams([filter('CF_COLOR', 'in', value)], undefined, DEFS)).status, 400, value.slice(0, 20));
  }
});

test('neoCustomFieldParams refuses a value that does not fit the type', () => {
  for (const [code, value] of [['CF_QTY', 'abc'], ['CF_QTY', '1e5'], ['CF_QTY', ''], ['CF_DUE', '2024-02-30'], ['CF_DUE', '01/02/2024'], ['CF_NOTE', 'x'.repeat(256)]]) {
    assert.equal(refusal(() => neoCustomFieldParams([filter(code, 'eq', value)], undefined, DEFS)).status, 400, `${code}=${value.slice(0, 10)}`);
  }
  assert.deepEqual(attrFilters(neoCustomFieldParams([filter('CF_NOTE', 'eq', 'x'.repeat(255))], undefined, DEFS))[0].operator, 'iEquals');
});

test('neoCustomFieldParams refuses an unknown or inactive code in a filter or the sort', () => {
  for (const code of ['CF_MISSING', 'CF_OLD', 'bad-code']) {
    assert.equal(refusal(() => neoCustomFieldParams([filter(code, 'eq', 'x')], undefined, DEFS)).status, 400, code);
    assert.equal(refusal(() => neoCustomFieldParams([], { code, descending: false }, DEFS)).errors[0].source.parameter, 'sort', code);
  }
});

// ── rewriteRows / toPublicCustomFields ───────────────────────────────────────

test('toPublicCustomFields lists every active definition by code, null when unset, numbers as numbers', () => {
  assert.deepEqual(toPublicCustomFields({ D2: '3.5', D4: 'RED', D5: 'gone', UNKNOWN: 'x' }, DEFS), {
    CF_NOTE: null, CF_QTY: 3.5, CF_DUE: null, CF_COLOR: 'RED',
  });
  assert.deepEqual(toPublicCustomFields(undefined, DEFS), { CF_NOTE: null, CF_QTY: null, CF_DUE: null, CF_COLOR: null });
  assert.deepEqual(toPublicCustomFields({ D2: 'not a number' }, DEFS).CF_QTY, null);
});

test('toPublicCustomFields keeps a definition coded __proto__ as an own key, also when null', () => {
  const defs = [def('D9', '__proto__', 'T'), def('D1', 'CF_NOTE', 'T')];
  const set = toPublicCustomFields({ D9: 'kept', D1: 'a' }, defs);
  assert.equal(Object.hasOwn(set, '__proto__'), true);
  assert.equal(set['__proto__'], 'kept');
  assert.equal(JSON.stringify(set), '{"__proto__":"kept","CF_NOTE":"a"}');
  const unset = toPublicCustomFields({ D1: 'a' }, defs);
  assert.equal(Object.hasOwn(unset, '__proto__'), true);
  assert.equal(unset['__proto__'], null);
  assert.equal(JSON.stringify(unset), '{"__proto__":null,"CF_NOTE":"a"}');
});

test('rewriteRows keys the rows by code with definitions and drops _customFields without them (flag off)', () => {
  const withDefs = [{ id: 'r1', _customFields: { D1: 'a' } }, { id: 'r2' }];
  rewriteRows(withDefs, DEFS);
  assert.deepEqual(withDefs, [
    { id: 'r1', _customFields: { CF_NOTE: 'a', CF_QTY: null, CF_DUE: null, CF_COLOR: null } },
    { id: 'r2' },
  ]);
  const flagOff: Array<Record<string, unknown>> = [{ id: 'r1', _customFields: { D1: 'a' } }];
  rewriteRows(flagOff, undefined);
  assert.deepEqual(flagOff, [{ id: 'r1' }]);
});

// ── isCustomFieldRefusal / customFieldRefusal ────────────────────────────────

const neoRefusal = (key: string, field?: string) => ({ error: { message: `Refused: ${key}`, messageKeys: [key], ...(field ? { field } : {}) } });

test('isCustomFieldRefusal looks at the nested or top-level message keys', () => {
  assert.equal(isCustomFieldRefusal(neoRefusal('ETGO_CustomFieldInvalidNumber')), true);
  assert.equal(isCustomFieldRefusal({ messageKeys: ['ETGO_CustomFieldsDisabled'] }), true);
  assert.equal(isCustomFieldRefusal(neoRefusal('ETGO_SomethingElse')), false);
  assert.equal(isCustomFieldRefusal(null), false);
  assert.equal(customFieldRefusal(422, neoRefusal('ETGO_SomethingElse'), DEFS, true), undefined);
});

test('an input refusal on a write is a 400 pointing at the code, without the definition id', () => {
  const cases: Array<[string, string]> = [
    ['ETGO_CustomFieldInvalidNumber', 'invalid_custom_field_value'],
    ['ETGO_CustomFieldEnumValueNotOption', 'invalid_custom_field_value'],
    ['ETGO_CustomFieldUnknown', 'unknown_custom_field'],
    ['ETGO_CustomFieldDefinitionInactive', 'inactive_custom_field'],
  ];
  for (const [key, code] of cases) {
    const error = customFieldRefusal(422, neoRefusal(key, 'D2'), DEFS, true)!;
    assert.equal(error.getStatus(), 400, key);
    const [first] = (error.getResponse() as { errors: Array<Record<string, any>> }).errors;
    assert.equal(first.status, '400');
    assert.equal(first.code, code, key);
    assert.deepEqual(first.source, { pointer: '/data/attributes/custom_fields/CF_QTY' });
    assert.doesNotMatch(JSON.stringify(first), /"D2"/, `${key}: the definition id leaked`);
  }
});

// ETP-6747: NEO refuses a text longer than its value column (2000) with 422 invalid_value; before, the DAL answered a
// raw 500 that echoed the value. The public API answers it like the other value errors.
test('a text too long for the value column is a 400 invalid_custom_field_value pointing at the code', () => {
  const body = { error: { message: 'Note accepts at most 2,000 characters.', code: 'invalid_value', messageKeys: ['ETGO_CustomFieldValueTooLong'], field: 'D1' } };
  const error = customFieldRefusal(422, body, DEFS, true)!;
  assert.equal(error.getStatus(), 400);
  const [first] = (error.getResponse() as { errors: Array<Record<string, any>> }).errors;
  assert.equal(first.status, '400');
  assert.equal(first.code, 'invalid_custom_field_value');
  assert.deepEqual(first.source, { pointer: '/data/attributes/custom_fields/CF_NOTE' });
  assert.equal(first.detail, 'Note accepts at most 2,000 characters.');
  assert.doesNotMatch(JSON.stringify(first), /"D1"|ETGO_|Value too long/);
});

test('a mandatory or lock refusal keeps its 422 and still points at the code', () => {
  for (const key of ['ETGO_CustomFieldMandatoryMissing', 'ETGO_CustomFieldRecordProcessed']) {
    const error = customFieldRefusal(422, neoRefusal(key, 'D3'), DEFS, true)!;
    assert.equal(error.getStatus(), 422, key);
    const [first] = (error.getResponse() as { errors: Array<Record<string, any>> }).errors;
    assert.equal(first.status, '422');
    assert.deepEqual(first.source, { pointer: '/data/attributes/custom_fields/CF_DUE' });
  }
});

test('a write refusal naming no known definition points at the container', () => {
  const error = customFieldRefusal(422, neoRefusal('ETGO_CustomFieldInvalidNumber', 'FOREIGN'), DEFS, true)!;
  const [first] = (error.getResponse() as { errors: Array<Record<string, any>> }).errors;
  assert.deepEqual(first.source, { pointer: '/data/attributes/custom_fields' });
});

test('a read refusal keeps its status and names the code in meta.customField', () => {
  const error = customFieldRefusal(422, neoRefusal('ETGO_CustomFieldsOperatorNotForType', 'D1'), DEFS, false)!;
  assert.equal(error.getStatus(), 422);
  const [first] = (error.getResponse() as { errors: Array<Record<string, any>> }).errors;
  assert.equal(first.source, undefined);
  assert.deepEqual(first.meta, { customField: 'CF_NOTE' });
});

test('the disabled refusal is 400 custom_fields_disabled on a write and ignored on a read', () => {
  const onWrite = customFieldRefusal(422, neoRefusal('ETGO_CustomFieldsDisabled'), DEFS, true)!;
  assert.equal(onWrite.getStatus(), 400);
  assert.equal((onWrite.getResponse() as { errors: Array<Record<string, any>> }).errors[0].code, 'custom_fields_disabled');
  assert.equal(customFieldRefusal(422, neoRefusal('ETGO_CustomFieldsDisabled'), DEFS, false), undefined);
});

test('the disabled refusal carries the shared tenant wording as its detail', () => {
  assert.equal(CUSTOM_FIELDS_DISABLED_DETAIL, 'Custom fields are not enabled for this tenant.');
  const direct = customFieldsDisabled().getResponse() as { errors: Array<Record<string, any>> };
  assert.equal(direct.errors[0].detail, CUSTOM_FIELDS_DISABLED_DETAIL);
  const viaNeo = customFieldRefusal(422, neoRefusal('ETGO_CustomFieldsDisabled'), DEFS, true)!;
  assert.equal((viaNeo.getResponse() as { errors: Array<Record<string, any>> }).errors[0].detail, CUSTOM_FIELDS_DISABLED_DETAIL);
});

test('a 5xx custom-field refusal is a 502 without Etendo internals', () => {
  const error = customFieldRefusal(500, neoRefusal('ETGO_CustomFieldInvalidNumber', 'D2'), DEFS, true)!;
  assert.equal(error.getStatus(), 502);
  assert.doesNotMatch(JSON.stringify(error.getResponse()), /ETGO_|D2/);
});

// ── Patterns ─────────────────────────────────────────────────────────────────

test('CODE_PATTERN accepts 1 to 60 letters, digits and underscores only', () => {
  for (const code of ['A', 'cf_1', 'X'.repeat(60), '_']) assert.equal(CODE_PATTERN.test(code), true, code);
  for (const code of ['', 'X'.repeat(61), 'a-b', 'a.b', 'a b', 'ñ', 'a\n']) assert.equal(CODE_PATTERN.test(code), false, JSON.stringify(code));
});

test('VERSION_PATTERN accepts exactly 22 URL-safe characters', () => {
  for (const version of ['A'.repeat(22), 'aZ09_-'.padEnd(22, 'x')]) assert.equal(VERSION_PATTERN.test(version), true, version);
  for (const version of ['A'.repeat(21), 'A'.repeat(23), `${'A'.repeat(21)}+`, `${'A'.repeat(21)}=`, `${'A'.repeat(21)}.`]) {
    assert.equal(VERSION_PATTERN.test(version), false, version);
  }
});
