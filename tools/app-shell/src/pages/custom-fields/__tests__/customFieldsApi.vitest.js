// @covers tools/app-shell/src/pages/custom-fields/customFieldsApi.js
import { describe, it, expect, vi } from 'vitest';
import {
  createField, fieldSearchKey, hasValues, listFields, listOptions, nextSequence, optionKey, saveOptions,
  sortFields, swapOrder, toField, valueCountOf,
} from '../customFieldsApi.js';

const ui = (key) => key;
const ok = (rows = []) => ({ ok: true, status: 200, json: async () => ({ response: { status: 0, data: rows } }) });
const refused = (message, status = 422) => ({ ok: false, status, json: async () => ({ error: { message } }) });

/** An apiFetch that answers by a handler and records every call as { path, method, body }. */
function fakeFetch(handler) {
  const calls = [];
  const apiFetch = vi.fn(async (path, init = {}) => {
    const call = { path, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    return handler(call);
  });
  return { apiFetch, calls };
}

describe('optionKey', () => {
  it('upper-cases, strips accents and collapses separators to underscores', () => {
    expect(optionKey('Ámbar claro!')).toBe('AMBAR_CLARO');
  });

  it('adds a numeric suffix on collision, skipping every taken key', () => {
    expect(optionKey('Rojo', new Set(['ROJO']))).toBe('ROJO_2');
    expect(optionKey('Rojo', new Set(['ROJO', 'ROJO_2']))).toBe('ROJO_3');
  });

  it('falls back to OPTION when nothing usable remains', () => {
    expect(optionKey('')).toBe('OPTION');
    expect(optionKey('¡¡¡')).toBe('OPTION');
    expect(optionKey(null)).toBe('OPTION');
  });

  it('leaves room for the collision suffix inside the 60 character column', () => {
    expect(optionKey('x'.repeat(100)).length).toBe(56);
  });
});

describe('fieldSearchKey', () => {
  it('is CF_<slug>_<base36 timestamp>, stable for a given clock', () => {
    expect(fieldSearchKey('Número de serie', 36 * 36)).toBe('CF_NUMERO_DE_SERIE_100');
  });

  it('uses FIELD for an empty name and truncates the slug to 40', () => {
    expect(fieldSearchKey('', 0)).toBe('CF_FIELD_0');
    expect(fieldSearchKey('a'.repeat(80), 0)).toBe(`CF_${'A'.repeat(40)}_0`);
  });
});

describe('nextSequence', () => {
  it('places a new field 10 after the highest one', () => {
    expect(nextSequence([{ sequenceNumber: 10 }, { sequenceNumber: 30 }, { sequenceNumber: 20 }])).toBe(40);
  });

  it('starts at 10 for an empty window and ignores non numeric values', () => {
    expect(nextSequence([])).toBe(10);
    expect(nextSequence([{ sequenceNumber: 'x' }])).toBe(10);
  });
});

describe('sortFields', () => {
  it('orders by sequence number, then by name, without mutating the input', () => {
    const input = [
      { name: 'b', sequenceNumber: 10 }, { name: 'z', sequenceNumber: 5 }, { name: 'a', sequenceNumber: 10 },
    ];
    expect(sortFields(input).map(f => f.name)).toEqual(['z', 'a', 'b']);
    expect(input[0].name).toBe('b');
  });
});

describe('valueCountOf', () => {
  it.each([
    [3, 3], [0, 0], ['4', 4], ['0', 0],
    [-1, null], ['-2', null], [NaN, null], ['abc', null], ['', null], ['  ', null],
    [undefined, null], [null, null], [Infinity, null],
  ])('maps %p to %p', (raw, expected) => {
    expect(valueCountOf(raw)).toBe(expected);
  });
});

describe('hasValues', () => {
  it('is true only for a known positive count', () => {
    expect(hasValues({ valueCount: 2 })).toBe(true);
    expect(hasValues({ valueCount: 0 })).toBe(false);
    expect(hasValues({ valueCount: null })).toBe(false);
    expect(hasValues({})).toBe(false);
    expect(hasValues(undefined)).toBe(false);
  });
});

describe('toField', () => {
  it('keeps valueCount unknown (null) when the backend does not send it', () => {
    expect(toField({ id: '1', name: 'A', dataType: 'T', spec: { id: 'S1' } })).toMatchObject({
      valueCount: null, active: true, specId: 'S1', sequenceNumber: 0,
    });
  });

  it('reads an inactive flag, a plain spec id and a numeric string count', () => {
    expect(toField({ id: '1', active: false, spec: 'S2', valueCount: '5' })).toMatchObject({
      active: false, specId: 'S2', valueCount: 5,
    });
  });

  it('reads mandatory, false unless the backend says true (ETP-6693)', () => {
    expect(toField({ id: '1', mandatory: true }).mandatory).toBe(true);
    expect(toField({ id: '1' }).mandatory).toBe(false);
  });
});

describe('listFields / listOptions', () => {
  it('lists the definitions mapped to fields', async () => {
    const { apiFetch, calls } = fakeFetch(() => ok([{ id: '1', name: 'A', dataType: 'T', spec: 'S', valueCount: 1 }]));
    const fields = await listFields(apiFetch, ui);
    expect(fields).toHaveLength(1);
    expect(fields[0].valueCount).toBe(1);
    expect(calls[0].path).toContain('/attribute-definition/attributeDefinition?');
  });

  it('filters options with an equals criteria on the definition and keeps only that definition, in order', async () => {
    const { apiFetch, calls } = fakeFetch(() => ok([
      { id: 'o2', value: 'B', name: 'B', sequenceNumber: 20, attributeDefinition: { id: 'F1' } },
      { id: 'o1', value: 'A', name: 'A', sequenceNumber: 10, attributeDefinition: 'F1' },
      { id: 'x', value: 'X', name: 'X', sequenceNumber: 1, attributeDefinition: { id: 'OTHER' } },
    ]));
    const options = await listOptions(apiFetch, ui, 'F1');
    expect(options.map(o => o.id)).toEqual(['o1', 'o2']);
    const url = new URL(calls[0].path, 'http://x');
    expect(url.pathname).toBe('/attribute-definition/enumOption');
    expect(JSON.parse(url.searchParams.get('criteria'))).toEqual({
      fieldName: 'attributeDefinition', operator: 'equals', value: 'F1',
    });
  });

  it('throws the backend message when the list is refused', async () => {
    const { apiFetch } = fakeFetch(() => refused('No access', 403));
    await expect(listFields(apiFetch, ui)).rejects.toMatchObject({ message: 'No access', status: 403 });
  });
});

describe('saveOptions', () => {
  const before = [
    { id: 'o1', value: 'RED', name: 'Red', sequenceNumber: 10, updated: 'u1' },
    { id: 'o2', value: 'GREEN', name: 'Green', sequenceNumber: 20, updated: 'u2' },
    { id: 'o3', value: 'BLUE', name: 'Blue', sequenceNumber: 30, updated: 'u3' },
  ];

  it('renames or moves the changed, creates the new, deletes the missing last, leaves the rest', async () => {
    const { apiFetch, calls } = fakeFetch(() => ok([{ id: 'new' }]));
    await saveOptions(apiFetch, ui, 'F1', before, [
      { id: 'o1', name: 'Red' },
      { id: 'o3', name: 'Navy' },
      { name: ' Green ' },
    ]);
    const summary = calls.map(c => `${c.method} ${c.path.split('/').pop()}`);
    // ETP-6693: deletes run last, so a mandatory list never drops to no active option.
    expect(summary).toEqual(['PUT o3', 'POST enumOption', 'DELETE o2']);
    expect(calls[0].body).toEqual({ id: 'o3', updated: 'u3', name: 'Navy', sequenceNumber: 20 });
    // The deleted key stays taken: the new "Green" label must not reuse GREEN.
    expect(calls[1].body).toEqual({ attributeDefinition: 'F1', value: 'GREEN_2', name: 'Green', sequenceNumber: 30 });
  });

  it('creates every replacement before deleting the old options (ETP-6693)', async () => {
    const { apiFetch, calls } = fakeFetch(() => ok([{ id: 'new' }]));
    await saveOptions(apiFetch, ui, 'F1', before.slice(0, 1), [{ name: 'Yellow' }]);
    expect(calls.map(c => c.method)).toEqual(['POST', 'DELETE']);
  });

  it('writes nothing when the options are unchanged', async () => {
    const { apiFetch, calls } = fakeFetch(() => ok());
    await saveOptions(apiFetch, ui, 'F1', before, before.map(({ id, name }) => ({ id, name })));
    expect(calls).toEqual([]);
  });

  it('updates only the option whose position changed', async () => {
    const { apiFetch, calls } = fakeFetch(() => ok());
    await saveOptions(apiFetch, ui, 'F1', before.slice(0, 2), [{ id: 'o2', name: 'Green' }, { id: 'o1', name: 'Red' }]);
    expect(calls.map(c => c.path.split('/').pop())).toEqual(['o2', 'o1']);
    expect(calls.every(c => c.method === 'PUT')).toBe(true);
  });

  it('throws the backend refusal as is', async () => {
    const { apiFetch } = fakeFetch(() => refused('Option in use'));
    await expect(saveOptions(apiFetch, ui, 'F1', before, [])).rejects.toMatchObject({ message: 'Option in use' });
  });
});

describe('createField', () => {
  const input = { specId: 'S1', name: 'Color', dataType: 'L', sequenceNumber: 10, options: [{ name: 'Red' }, { name: 'Blue' }] };

  it('creates a text field with a single write', async () => {
    const { apiFetch, calls } = fakeFetch(() => ok([{ id: 'F1', name: 'Serie', dataType: 'T', spec: 'S1' }]));
    const field = await createField(apiFetch, ui, { ...input, name: 'Serie', dataType: 'T', options: [] });
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toMatchObject({ spec: 'S1', dataType: 'T', mandatory: false, sequenceNumber: 10 });
    expect(field.id).toBe('F1');
  });

  it('creates the options of a list after the field', async () => {
    const { apiFetch, calls } = fakeFetch(() => ok([{ id: 'F1', spec: 'S1', dataType: 'L' }]));
    await createField(apiFetch, ui, input);
    expect(calls.map(c => c.method)).toEqual(['POST', 'POST', 'POST']);
    expect(calls[1].body).toMatchObject({ attributeDefinition: 'F1', value: 'RED', sequenceNumber: 10 });
    expect(calls[2].body).toMatchObject({ value: 'BLUE', sequenceNumber: 20 });
  });

  it('deletes the new field again and throws the refusal when an option POST fails', async () => {
    const { apiFetch, calls } = fakeFetch(({ path, method }) => {
      if (method === 'POST' && path.includes('enumOption')) return refused('Bad option');
      return ok([{ id: 'F1', spec: 'S1', dataType: 'L' }]);
    });
    await expect(createField(apiFetch, ui, input)).rejects.toMatchObject({ message: 'Bad option', partialCreate: false });
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: '/attribute-definition/attributeDefinition/F1' });
  });

  it('still throws the option refusal when the rollback delete fails too', async () => {
    const { apiFetch } = fakeFetch(({ path, method }) => {
      if (method === 'DELETE') return refused('cannot delete');
      if (path.includes('enumOption')) return refused('Bad option');
      return ok([{ id: 'F1' }]);
    });
    await expect(createField(apiFetch, ui, input)).rejects.toMatchObject({ message: 'Bad option', partialCreate: true });
  });

  it('sends mandatory on the create of a non-list field (ETP-6693)', async () => {
    const { apiFetch, calls } = fakeFetch(() => ok([{ id: 'F1', dataType: 'N', mandatory: true }]));
    const field = await createField(apiFetch, ui, { ...input, dataType: 'N', options: [], mandatory: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toMatchObject({ dataType: 'N', mandatory: true });
    expect(field.mandatory).toBe(true);
  });

  it('marks a mandatory list mandatory only after its options exist (ETP-6693)', async () => {
    const { apiFetch, calls } = fakeFetch(({ method }) => ok([{ id: 'F1', dataType: 'L', updated: 'u1', mandatory: method === 'PUT' }]));
    const field = await createField(apiFetch, ui, { ...input, mandatory: true });
    expect(calls.map(c => `${c.method} ${c.path.split('/').pop()}`)).toEqual([
      'POST attributeDefinition', 'POST enumOption', 'POST enumOption', 'PUT F1',
    ]);
    expect(calls[0].body).toMatchObject({ mandatory: false });
    expect(calls[3].body).toEqual({ id: 'F1', updated: 'u1', mandatory: true });
    expect(field.mandatory).toBe(true);
  });

  it('rolls the new list back when marking it mandatory is refused (ETP-6693)', async () => {
    const { apiFetch, calls } = fakeFetch(({ method }) => (method === 'PUT' ? refused('Needs an option')
      : ok([{ id: 'F1', dataType: 'L' }])));
    await expect(createField(apiFetch, ui, { ...input, mandatory: true }))
      .rejects.toMatchObject({ message: 'Needs an option', partialCreate: false });
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: '/attribute-definition/attributeDefinition/F1' });
  });

  it('fails when the backend answers no created row', async () => {
    const { apiFetch } = fakeFetch(() => ok([]));
    await expect(createField(apiFetch, ui, input)).rejects.toThrow('customFieldsRequestFailed');
  });

  it('treats an ok HTTP answer with a non-zero response status as a refusal', async () => {
    const { apiFetch } = fakeFetch(() => ({
      ok: true, status: 200, json: async () => ({ response: { status: -1, error: { message: 'Soft refusal' } } }),
    }));
    await expect(createField(apiFetch, ui, input)).rejects.toThrow('Soft refusal');
  });
});

describe('swapOrder', () => {
  it('swaps the two sequence numbers with two guarded writes', async () => {
    const { apiFetch, calls } = fakeFetch(() => ok());
    await swapOrder(apiFetch, ui, { id: 'a', sequenceNumber: 10, updated: 'ua' }, { id: 'b', sequenceNumber: 20, updated: 'ub' });
    expect(calls.map(c => c.body)).toEqual([
      { id: 'a', updated: 'ua', sequenceNumber: 20 },
      { id: 'b', updated: 'ub', sequenceNumber: 10 },
    ]);
  });

  it('keeps the two apart when both share a sequence number', async () => {
    const { apiFetch, calls } = fakeFetch(() => ok());
    await swapOrder(apiFetch, ui, { id: 'a', sequenceNumber: 10 }, { id: 'b', sequenceNumber: 10 });
    expect(calls[0].body.sequenceNumber).toBe(11);
    expect(calls[1].body.sequenceNumber).toBe(10);
  });
});

describe('request failures without a backend message', () => {
  const statusOnly = status => ({ ok: false, status, json: async () => ({}) });

  it('says the fields could not be loaded instead of a bare status', async () => {
    const { apiFetch } = fakeFetch(() => statusOnly(500));
    await expect(listFields(apiFetch, ui)).rejects.toThrow('customFieldsLoadFailed');
  });

  it('says the options could not be loaded instead of a bare status', async () => {
    const { apiFetch } = fakeFetch(() => statusOnly(500));
    await expect(listOptions(apiFetch, ui, 'f1')).rejects.toThrow('customFieldsOptionsLoadFailed');
  });

  it('keeps the backend message when there is one', async () => {
    const { apiFetch } = fakeFetch(() => refused('Sin permiso', 403));
    await expect(listFields(apiFetch, ui)).rejects.toThrow('Sin permiso');
  });

  it('turns a duplicate option conflict into a translated message, never the raw database text', async () => {
    const { apiFetch } = fakeFetch(({ method }) => (method === 'POST'
      ? refused('Enum Option con valor RED debe ser único', 409) : ok()));
    await expect(saveOptions(apiFetch, ui, 'f1', [], [{ name: 'Red' }])).rejects.toThrow('customFieldsOptionDuplicate');
  });
});
