// @covers tools/app-shell/src/components/custom-fields/customFieldsRecord.js
import { describe, it, expect } from 'vitest';
import {
  buildWritePayload, draftRefusals, sortedDefinitions, storedValues, toFormFields,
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
    expect(fields[2].required).toBe(true);
  });

  it('normalizes stored values: date-only prefix, number as string', () => {
    expect(storedValues(record, defs)).toEqual({ L1: '', D2: '2026-12-10', N3: '12.5' });
  });

  it('sends only changed keys; blank becomes null, numbers as JSON numbers', () => {
    const stored = storedValues(record, defs);
    expect(buildWritePayload(stored, { L1: 'A', D2: '2026-12-10', N3: '7' }, defs)).toEqual({ L1: 'A', N3: 7 });
    expect(buildWritePayload(stored, { D2: '' }, defs)).toEqual({ D2: null });
  });

  it('refuses clearing a mandatory value but not an already-empty one', () => {
    const stored = storedValues(record, defs);
    expect(draftRefusals(stored, { N3: '' }, defs)).toEqual({ N3: 'fieldRequired' });
    expect(draftRefusals({ ...stored, N3: '' }, { N3: '' }, defs)).toEqual({});
  });
});
