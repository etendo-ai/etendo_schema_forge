// @covers tools/app-shell/src/components/custom-fields/customFieldColumns.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTR_LIST_PARAMS,
  buildCustomFieldColumns,
  customFieldQueryColumn,
  customFieldExtraColumnsProp,
  customFieldValue,
  hasOrJunctionCustomFieldCondition,
  hiddenColumnsWithCustomFields,
  isCustomFieldKey,
  isCustomFieldsWindow,
  mergeAttrFilterSegments,
  resolveCustomFieldsAccess,
  resolvePrintableSort,
  toAttrFilter,
} from '../customFieldColumns.js';
import { CUSTOM_FIELDS_CAPABILITY } from '../../../lib/capabilityVisibility.js';

const DEFINITIONS = [
  { id: 'T1', dataType: 'T', name: 'Notes' },
  { id: 'N1', dataType: 'N', name: 'Weight' },
  { id: 'D1', dataType: 'D', name: 'Due' },
  {
    id: 'L1',
    dataType: 'L',
    name: 'Color',
    options: [{ value: 'R', label: 'Red' }, { value: 'G' }, { label: 'no value' }, null],
  },
];

const row = (id, value) => ({ _attributes: { [id]: { value } } });

/** The param a column's `toQueryParams` emits, decoded back to its filter list. */
function decodedAttrFilters(segment) {
  const [key, value] = segment.split('=');
  assert.equal(key, 'attrFilters');
  return JSON.parse(decodeURIComponent(value));
}

describe('buildCustomFieldColumns', () => {
  const columns = buildCustomFieldColumns(DEFINITIONS, 'es_ES');
  const byId = Object.fromEntries(columns.map(c => [c.customFieldId, c]));

  it('builds one column per known data type, in the backend order, keyed cf:<id>', () => {
    assert.deepEqual(columns.map(c => c.key), ['cf:T1', 'cf:N1', 'cf:D1', 'cf:L1']);
  });

  it('maps each data type to its grid type and filter mode', () => {
    assert.deepEqual(columns.map(c => [c.type, c.filterMode]), [
      ['string', 'text'],
      ['decimal', 'numeric'],
      ['date', 'date'],
      ['string', 'enumLabel'],
    ]);
  });

  it('marks every column hidden by default and AND-only', () => {
    for (const column of columns) {
      assert.equal(column.gridDefaultHidden, true);
      assert.equal(column.andOnly, true);
    }
  });

  it('pins the admin-typed name for the current locale and en_US', () => {
    assert.equal(byId.T1.label, 'Notes');
    assert.deepEqual(byId.T1.labels, { es_ES: 'Notes', en_US: 'Notes' });
  });

  it('sorts and filters by its definition id', () => {
    assert.equal(byId.N1.attrSortDef, 'N1');
    assert.deepEqual(decodedAttrFilters(byId.N1.toQueryParams({ operator: 'equals', value: 3 })), [
      { definitionId: 'N1', operator: 'equals', value: 3 },
    ]);
  });

  it('keys list option labels by option.value, falling back to the value, skipping options without one', () => {
    assert.deepEqual(byId.L1.enumLabels, { R: 'Red', G: 'G' });
    assert.equal(byId.T1.enumLabels, undefined);
  });

  it('drops a definition of unknown data type or without id', () => {
    const built = buildCustomFieldColumns([
      { id: 'X', dataType: 'B', name: 'Bool' },
      { dataType: 'T', name: 'No id' },
      null,
      { id: 'OK', dataType: 'T', name: 'Kept' },
    ], 'en_US');
    assert.deepEqual(built.map(c => c.key), ['cf:OK']);
  });

  it('returns no column when definitions is not an array', () => {
    assert.deepEqual(buildCustomFieldColumns(null, 'en_US'), []);
    assert.deepEqual(buildCustomFieldColumns({}, 'en_US'), []);
  });

  describe('cell rendering', () => {
    it('renders text as is and an absent or empty value as an empty cell', () => {
      assert.equal(byId.T1.render(row('T1', 'hello')), 'hello');
      assert.equal(byId.T1.render(row('T1', '')), '');
      assert.equal(byId.T1.render({}), '');
      assert.equal(byId.T1.render(null), '');
    });

    it('renders a list value through its option label, and an unknown option as its raw value', () => {
      assert.equal(byId.L1.render(row('L1', 'R')), 'Red');
      assert.equal(byId.L1.render(row('L1', 'Z')), 'Z');
    });

    it('renders a date as a calendar day in the locale (no timezone shift)', () => {
      assert.equal(byId.D1.render(row('D1', '2026-08-10')), '10/08/2026');
    });

    it('renders a number grouped, with exactly the decimals it has', () => {
      assert.equal(byId.N1.render(row('N1', -1234567.891)), '-1.234.567,891');
      assert.equal(byId.N1.render(row('N1', 0)), '0');
    });

    it('counts the decimals of the exponent form', () => {
      assert.equal(byId.N1.render(row('N1', 1e-7)), '0,0000001');
      assert.equal(byId.N1.render(row('N1', '1e-7')), '0,0000001');
      assert.equal(byId.N1.render(row('N1', 1.5e2)), '150');
      assert.equal(byId.N1.render(row('N1', '1.5e2')), '150');
    });

    it('never rounds a stored decimal string', () => {
      assert.equal(byId.N1.render(row('N1', '12.300')), '12,3');
      assert.equal(byId.N1.render(row('N1', '0.125')), '0,125');
    });

    it('caps the decimals at 20', () => {
      const text = byId.N1.render(row('N1', `0.${'1'.repeat(25)}`));
      assert.equal(text.split(',')[1].length, 20);
    });
  });
});

describe('customFieldValue', () => {
  it('reads the stored value and treats undefined or empty as null', () => {
    assert.equal(customFieldValue(row('A', 0), 'A'), 0);
    assert.equal(customFieldValue(row('A', ''), 'A'), null);
    assert.equal(customFieldValue({ _attributes: {} }, 'A'), null);
    assert.equal(customFieldValue(undefined, 'A'), null);
  });
});

describe('toAttrFilter', () => {
  it('sends a scalar value', () => {
    assert.deepEqual(toAttrFilter('D', { operator: 'iContains', value: 'x' }), {
      definitionId: 'D', operator: 'iContains', value: 'x',
    });
  });

  it('sends an array value as is', () => {
    assert.deepEqual(toAttrFilter('D', { operator: 'inSet', value: ['R', 'G'] }), {
      definitionId: 'D', operator: 'inSet', value: ['R', 'G'],
    });
  });

  it('splits between into start and end, with no value', () => {
    assert.deepEqual(toAttrFilter('D', { operator: 'between', value: ['2026-01-01', '2026-12-31'] }), {
      definitionId: 'D', operator: 'between', start: '2026-01-01', end: '2026-12-31',
    });
  });

  it('leaves start and end undefined for a between without an array value', () => {
    const filter = toAttrFilter('D', { operator: 'between', value: 'oops' });
    assert.equal(filter.start, undefined);
    assert.equal(filter.end, undefined);
    assert.equal('value' in filter, false);
  });

  it('sends isNull and isNotNull without a value', () => {
    for (const operator of ['isNull', 'isNotNull']) {
      assert.deepEqual(toAttrFilter('D', { operator, value: 'ignored' }), { definitionId: 'D', operator });
    }
  });
});

describe('customFieldQueryColumn (a restored filter or sort before the definitions arrive)', () => {
  const column = customFieldQueryColumn('cf:ABC');

  it('builds the sort and filter side from the cf:<id> key alone', () => {
    assert.equal(column.key, 'cf:ABC');
    assert.equal(column.customFieldId, 'ABC');
    assert.equal(column.attrSortDef, 'ABC');
    assert.deepEqual(decodedAttrFilters(column.toQueryParams({ operator: 'between', value: [1, 5] })), [
      { definitionId: 'ABC', operator: 'between', start: 1, end: 5 },
    ]);
  });

  it('carries no grid rendering', () => {
    assert.equal(column.render, undefined);
    assert.equal(column.gridDefaultHidden, undefined);
  });
});

describe('mergeAttrFilterSegments', () => {
  const segment = filters => `attrFilters=${encodeURIComponent(JSON.stringify(filters))}`;

  it('folds several attrFilters segments into ONE, keeping the other segments', () => {
    const merged = mergeAttrFilterSegments([
      segment([{ definitionId: 'A', operator: 'equals', value: 1 }]),
      'RoleIds=r1',
      segment([{ definitionId: 'B', operator: 'iContains', value: 'two words & more' }]),
    ].join('&'));
    const parts = merged.split('&');
    assert.equal(parts.length, 2);
    assert.equal(parts[0], 'RoleIds=r1');
    assert.deepEqual(decodedAttrFilters(parts[1]), [
      { definitionId: 'A', operator: 'equals', value: 1 },
      { definitionId: 'B', operator: 'iContains', value: 'two words & more' },
    ]);
  });

  it('passes a string without attrFilters through untouched', () => {
    assert.equal(mergeAttrFilterSegments('RoleIds=r1&NoRole=true'), 'RoleIds=r1&NoRole=true');
  });

  it('returns null for an input that has only empty segments, and passes null or empty through', () => {
    assert.equal(mergeAttrFilterSegments('&&'), null);
    assert.equal(mergeAttrFilterSegments(null), null);
    assert.equal(mergeAttrFilterSegments(''), '');
  });
});

describe('hasOrJunctionCustomFieldCondition', () => {
  const columns = [{ key: 'name' }, ...buildCustomFieldColumns([{ id: 'C', dataType: 'T', name: 'C' }], 'en_US')];
  const cf = { field: 'cf:C', operator: 'iContains', value: 'x' };
  const plain = { field: 'name', operator: 'iContains', value: 'y' };

  it('is true for an OR filter of several conditions that holds a custom-field condition', () => {
    assert.equal(hasOrJunctionCustomFieldCondition({ rowOperator: 'or', conditions: [plain, cf] }, columns), true);
  });

  it('is false for AND, for a single condition, or with no custom-field condition', () => {
    assert.equal(hasOrJunctionCustomFieldCondition({ rowOperator: 'and', conditions: [plain, cf] }, columns), false);
    assert.equal(hasOrJunctionCustomFieldCondition({ rowOperator: 'or', conditions: [cf] }, columns), false);
    assert.equal(hasOrJunctionCustomFieldCondition({ rowOperator: 'or', conditions: [plain, plain] }, columns), false);
  });

  it('is false when conditions is undefined or null', () => {
    assert.equal(hasOrJunctionCustomFieldCondition({ rowOperator: 'or' }, columns), false);
    assert.equal(hasOrJunctionCustomFieldCondition({ rowOperator: 'or', conditions: null }, columns), false);
  });

  it('is false when the field is not a known custom-field column, or with no filter', () => {
    assert.equal(hasOrJunctionCustomFieldCondition({ rowOperator: 'or', conditions: [plain, cf] }, [{ key: 'name' }]), false);
    assert.equal(hasOrJunctionCustomFieldCondition({ rowOperator: 'or', conditions: [plain, cf] }, null), false);
    assert.equal(hasOrJunctionCustomFieldCondition(null, columns), false);
  });
});

describe('isCustomFieldsWindow', () => {
  it('reads true and an object not explicitly disabled as opted in', () => {
    assert.equal(isCustomFieldsWindow({ customFields: true }), true);
    assert.equal(isCustomFieldsWindow({ customFields: {} }), true);
    assert.equal(isCustomFieldsWindow({ customFields: { enabled: true } }), true);
  });

  it('reads anything else as not opted in', () => {
    assert.equal(isCustomFieldsWindow({ customFields: { enabled: false } }), false);
    assert.equal(isCustomFieldsWindow({ customFields: false }), false);
    assert.equal(isCustomFieldsWindow({ customFields: null }), false);
    assert.equal(isCustomFieldsWindow({ customFields: 'yes' }), false);
    assert.equal(isCustomFieldsWindow({}), false);
    assert.equal(isCustomFieldsWindow(undefined), false);
  });
});

describe('key helpers', () => {
  it('recognizes only string keys with the cf: prefix', () => {
    assert.equal(isCustomFieldKey('cf:1'), true);
    assert.equal(isCustomFieldKey('documentNo'), false);
    assert.equal(isCustomFieldKey(null), false);
  });

  it('lists the params a _distinct or _summary fetch must not carry, frozen', () => {
    assert.deepEqual([...ATTR_LIST_PARAMS], ['attrGrid', 'attrFilters', 'attrSortDef', 'attrSortDir']);
    assert.equal(Object.isFrozen(ATTR_LIST_PARAMS), true);
  });
});

describe('resolveCustomFieldsAccess', () => {
  const caps = { [CUSTOM_FIELDS_CAPABILITY]: true };

  it('is neither candidate nor enabled when the window did not opt in', () => {
    assert.deepEqual(resolveCustomFieldsAccess(false, true, caps), { candidate: false, enabled: false });
  });

  it('is neither candidate nor enabled when the surface is not grid-eligible', () => {
    assert.deepEqual(resolveCustomFieldsAccess(true, false, caps), { candidate: false, enabled: false });
  });

  it('is a candidate but not enabled when the capability is off or the map is unloaded', () => {
    assert.deepEqual(resolveCustomFieldsAccess(true, true, { [CUSTOM_FIELDS_CAPABILITY]: false }), { candidate: true, enabled: false });
    assert.deepEqual(resolveCustomFieldsAccess(true, true, {}), { candidate: true, enabled: false });
    assert.deepEqual(resolveCustomFieldsAccess(true, true, undefined), { candidate: true, enabled: false });
  });

  it('is a candidate and enabled when the capability is on', () => {
    assert.deepEqual(resolveCustomFieldsAccess(true, true, caps), { candidate: true, enabled: true });
  });
});

describe('customFieldExtraColumnsProp', () => {
  it('gives an empty object for no columns', () => {
    assert.deepEqual(customFieldExtraColumnsProp([]), {});
  });

  it('wraps a non-empty list as extraColumns, same reference', () => {
    const columns = [{ key: 'cf:A' }];
    assert.equal(customFieldExtraColumnsProp(columns).extraColumns, columns);
  });
});

describe('hiddenColumnsWithCustomFields', () => {
  const hidden = ['a'];
  const cfColumns = [{ key: 'cf:A' }, { key: 'cf:B' }];

  it('returns the same reference when there are no custom-field columns', () => {
    assert.equal(hiddenColumnsWithCustomFields(hidden, [], false), hidden);
  });

  it('returns the same reference when the grid view is active', () => {
    assert.equal(hiddenColumnsWithCustomFields(hidden, cfColumns, true), hidden);
  });

  it('appends the custom-field keys, without mutating the input, otherwise', () => {
    assert.deepEqual(hiddenColumnsWithCustomFields(hidden, cfColumns, false), ['a', 'cf:A', 'cf:B']);
    assert.deepEqual(hidden, ['a']);
  });
});

describe('resolvePrintableSort', () => {
  it('falls back to the window sort and direction for a cf: key', () => {
    assert.deepEqual(resolvePrintableSort('cf:A', 'desc', 'documentNo', 'asc'), {
      sortColumn: 'documentNo', sortDirection: 'asc',
    });
  });

  it('passes any other key through', () => {
    assert.deepEqual(resolvePrintableSort('name', 'desc', 'documentNo', 'asc'), {
      sortColumn: 'name', sortDirection: 'desc',
    });
  });
});
