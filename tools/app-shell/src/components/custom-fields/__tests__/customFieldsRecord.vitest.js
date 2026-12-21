// @covers tools/app-shell/src/components/custom-fields/customFieldsRecord.js
import { describe, it, expect } from 'vitest';
import {
  buildWritePayload, CUSTOM_FIELD_TEXT_MAX_LENGTH, keepUnchangedDrafts, sortedDefinitions, storedValues, textFieldsAtLimit,
  toFormFields,
} from '../customFieldsRecord.js';

const record = {
  id: 'R1', editable: true,
  definitions: [
    { id: 'D2', name: 'Due', dataType: 'D', sequenceNumber: 20 },
    { id: 'L1', name: 'Kind', dataType: 'L', sequenceNumber: 10, options: [{ value: 'A', label: 'Alpha' }] },
    { id: 'N3', name: 'Qty', dataType: 'N', sequenceNumber: 30, mandatory: true },
    { id: 'X9', name: 'Odd', dataType: 'Z', sequenceNumber: 1 },
  ],
  _attributes: { D2: { value: '2026-12-10T00:00:00' }, N3: { value: 12.5 } },
};

describe('customFieldsRecord (ETP-6590)', () => {
  const defs = sortedDefinitions(record);

  it('orders by sequenceNumber and skips unknown data types', () => {
    expect(defs.map((d) => d.id)).toEqual(['L1', 'D2', 'N3']);
  });

  it('maps types and pins user labels to the locale', () => {
    const fields = toFormFields(defs, 'es_ES');
    expect(fields.map((f) => f.type)).toEqual(['select', 'date', 'decimal']);
    expect(fields[0].labels.es_ES).toBe('Kind');
    expect(fields[0].options[0]).toMatchObject({ value: 'A', labels: { es_ES: 'Alpha' } });
    expect(fields[2].requiredVisual).toBe(true);
    expect(fields[2].required).toBeUndefined();
  });

  it('normalizes stored values: date-only prefix, number as string', () => {
    expect(storedValues(record, defs)).toEqual({ L1: '', D2: '2026-12-10', N3: '12.5' });
  });

  it('sends only changed keys; blank becomes null, numbers as JSON numbers', () => {
    const stored = storedValues(record, defs);
    expect(buildWritePayload(stored, { L1: 'A', D2: '2026-12-10', N3: '7' }, defs)).toEqual({ L1: 'A', N3: 7 });
    expect(buildWritePayload(stored, { D2: '' }, defs)).toEqual({ D2: null });
    // No client-side mandatory rule: clearing a mandatory value is sent; the backend decides.
    expect(buildWritePayload(stored, { N3: '' }, defs)).toEqual({ N3: null });
  });
});

describe('keepUnchangedDrafts (ETP-6747)', () => {
  const before = { T1: 'abc', N1: '5', D1: '' };

  it('drops a draft whose server value changed and keeps the ones it did not', () => {
    const next = keepUnchangedDrafts({ T1: 'mine', N1: '7' }, before, { T1: 'theirs', N1: '5', D1: '' });
    expect(next).toEqual({ N1: '7' });
  });

  it('returns the same draft object when no server value changed', () => {
    const draft = { T1: 'mine' };
    expect(keepUnchangedDrafts(draft, before, { ...before })).toBe(draft);
  });

  it('compares trimmed strings: whitespace or null/empty on the server is not a change', () => {
    const draft = { T1: 'mine', D1: '2026-01-01' };
    expect(keepUnchangedDrafts(draft, before, { T1: ' abc ', N1: '5', D1: null })).toBe(draft);
  });

  it('a field absent from the re-read (definition removed or inactive) drops the draft only if it had a value', () => {
    // T1 had 'abc' and is gone now → a change; D1 was empty and is gone → no change.
    expect(keepUnchangedDrafts({ T1: 'mine', D1: '2026-01-01' }, before, { N1: '5' })).toEqual({ D1: '2026-01-01' });
  });

  it('a draft key unknown to both reads is kept', () => {
    const draft = { GONE: 'x' };
    expect(keepUnchangedDrafts(draft, before, before)).toBe(draft);
  });

  it('an empty draft stays empty whatever the server changed', () => {
    const draft = {};
    expect(keepUnchangedDrafts(draft, before, { T1: 'theirs' })).toBe(draft);
  });

  it('does not mutate the draft it drops keys from', () => {
    const draft = { T1: 'mine', N1: '7' };
    keepUnchangedDrafts(draft, before, { T1: 'theirs', N1: '5' });
    expect(draft).toEqual({ T1: 'mine', N1: '7' });
  });
});

// ETP-6747: the value column (ETGO_ATTR_RECORD_VALUE.VALUE_TEXT) holds 2000 characters; NEO refuses more.
describe('text length limit (ETP-6747)', () => {
  it('caps a text field at the value column length and no other type', () => {
    const fields = toFormFields([{ id: 'T1', name: 'Note', dataType: 'T' }, ...sortedDefinitions(record)], 'en_US');
    expect(CUSTOM_FIELD_TEXT_MAX_LENGTH).toBe(2000);
    expect(fields[0].maxLength).toBe(CUSTOM_FIELD_TEXT_MAX_LENGTH);
    expect(fields.slice(1).map((f) => f.maxLength)).toEqual([undefined, undefined, undefined]);
  });

  it('lists the text fields whose value reached the limit', () => {
    const fields = toFormFields([{ id: 'T1', name: 'Note', dataType: 'T' }, { id: 'T2', name: 'Ref', dataType: 'T' }], 'en_US');
    const full = 'x'.repeat(CUSTOM_FIELD_TEXT_MAX_LENGTH);
    expect(textFieldsAtLimit(fields, { T1: full, T2: 'short' }).map((f) => f.key)).toEqual(['T1']);
    expect(textFieldsAtLimit(fields, { T1: full.slice(1) })).toEqual([]);
    expect(textFieldsAtLimit(fields, {})).toEqual([]);
  });
});
