// @covers gateway/src/public-api/public-api.controller.ts
// @covers gateway/src/public-api/custom-fields.ts
// Custom fields on `product` (docs/public-api.md 4.14). The API cannot create definitions, so the
// suite uses the ones the account already has (Settings -> Custom fields) and adapts to the flag:
// - flag off (the product read carries no custom_fields): the flag-off shape is checked;
// - flag on: values are written, cleared, filtered and sorted with the first active, non-mandatory
//   definition of each type; a type the account has none of is seeded through NEO (support/definitions.ts,
//   CF_E2E_* codes, deactivated or deleted in `after`); only when it cannot be seeded do its cases skip;
// The mandatory-field case lives in custom-fields-mandatory.serial.ts: it must run alone.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { api, expectErrorDocument, expectStatus, resource } from './support/client.ts';
import { cleanupCreated } from './support/cleanup.ts';
import { RUN_PREFIX } from './support/env.ts';
import { createProduct } from './support/fixtures.ts';
import { readWithEtag } from './support/lifecycle.ts';
import { seedDefinition, type SeededDefinition } from './support/definitions.ts';

const seeded: SeededDefinition[] = [];
after(async () => {
  try {
    await cleanupCreated();
  } finally {
    for (const definition of seeded) await definition.cleanup();
  }
});

type Definition = { id: string; attributes: { code: string; data_type: string; mandatory: boolean; active: boolean; options?: Array<{ code: string }> } };

const COMPOSITE_ETAG = /^"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}"$/;
const PLAIN_ETAG = /^"[A-Za-z0-9_-]+"$/;
const TEXT_VALUE = `${RUN_PREFIX}-text`;

let productId = '';
let enabled = false;
let definitions: Definition[] = [];
const usable = (type: string) => definitions.find((definition) => definition.attributes.active
  && !definition.attributes.mandatory && definition.attributes.data_type === type
  && (type !== 'list' || (definition.attributes.options?.length ?? 0) > 0));

/** NEO `dataType` → public API `data_type`. */
const DATA_TYPES = { T: 'text', N: 'number', D: 'date', L: 'list' } as const;

const path = () => `product/${productId}`;
const patchCustom = (customFields: Record<string, unknown>, etag: string | undefined, extra: Record<string, unknown> = {}) => api('PATCH', path(), {
  body: resource('product', { ...extra, custom_fields: customFields }, undefined, productId),
  headers: etag === undefined ? {} : { 'If-Match': etag },
});
const listIds = async (query: string) => {
  const res = await api('GET', `product?filter[id]=${encodeURIComponent(productId)}&${query}`);
  expectStatus(res, 200);
  return res.json.data.map((record: any) => record.id);
};

before(async () => {
  productId = (await createProduct('custom-fields')).id;
  const { res } = await readWithEtag(path());
  enabled = 'custom_fields' in res.json.data.attributes;
  const readDefinitions = async () => {
    const list = await api('GET', 'custom-fields?filter[resource]=product');
    expectStatus(list, 200);
    definitions = list.json.data;
  };
  await readDefinitions();
  if (!enabled) return;
  // Self-seeding: a fresh account has no product definitions, and every flag-on case would skip.
  const missing = (['T', 'N', 'D', 'L'] as const).filter((type) => !usable(DATA_TYPES[type]));
  for (const type of missing) {
    const result = await seedDefinition('product', {
      code: `CF_E2E_PRODUCT_${type}_${Date.now().toString(36).toUpperCase()}`,
      name: `E2E product ${DATA_TYPES[type]}`,
      dataType: type,
      options: type === 'L' ? ['Alpha', 'Beta'] : undefined,
    });
    if ('id' in result) seeded.push(result);
  }
  if (seeded.length) await readDefinitions();
});

describe('custom fields — flag off', () => {
  it('the record carries no custom_fields and a plain ETag; the definitions list is empty', async (t) => {
    if (enabled) return t.skip('the custom-fields flag is on for this account');
    const { res, etag } = await readWithEtag(path());
    assert.equal('custom_fields' in res.json.data.attributes, false);
    assert.match(etag, PLAIN_ETAG);
    assert.deepEqual(definitions, []);
  });

  it('a write of custom_fields answers 400 custom_fields_disabled and changes nothing', async (t) => {
    if (enabled) return t.skip('the custom-fields flag is on for this account');
    const { res: before, etag } = await readWithEtag(path());
    const error = expectErrorDocument(await patchCustom({ CF_ANY: 'x' }, etag, { description: 'must not land' }), 400, 'custom_fields_disabled');
    assert.equal(error.source?.pointer, '/data/attributes/custom_fields');
    const { res: after } = await readWithEtag(path());
    assert.equal(after.json.data.attributes.description, before.json.data.attributes.description);
  });

  it('a custom filter answers 400 invalid_query_parameter', async (t) => {
    if (enabled) return t.skip('the custom-fields flag is on for this account');
    expectErrorDocument(await api('GET', 'product?filter[custom_fields.CF_ANY]=x'), 400, 'invalid_query_parameter');
  });
});

describe('custom fields — flag on', () => {
  it('the record has one key per active definition, null when empty, and a two-part ETag', async (t) => {
    if (!enabled) return t.skip('the custom-fields flag is off for this account');
    const { res, etag } = await readWithEtag(path());
    assert.match(etag, COMPOSITE_ETAG);
    const values = res.json.data.attributes.custom_fields;
    const active = definitions.filter((definition) => definition.attributes.active).map((definition) => definition.attributes.code).sort();
    assert.deepEqual(Object.keys(values).sort(), active);
    for (const code of active) assert.equal(values[code], null, `a new product has no value for ${code}`);
  });

  it('the definitions resource lists the product fields, reads one by id and refuses a bad query', async (t) => {
    if (!enabled || !definitions.length) return t.skip('no custom field definitions for product');
    for (const definition of definitions) assert.equal((definition.attributes as any).resource, 'product');
    const one = await api('GET', `custom-fields/${definitions[0].id}`);
    expectStatus(one, 200);
    assert.deepEqual(one.json.data.attributes, definitions[0].attributes);
    expectErrorDocument(await api('GET', 'custom-fields/not-a-valid-id!', { skipConformance: true }), 404);
    expectErrorDocument(await api('GET', 'custom-fields'), 400, 'invalid_query_parameter');
    expectErrorDocument(await api('GET', 'custom-fields?filter[resource]=product-costing'), 400, 'invalid_query_parameter');
  });

  it('a PATCH of custom fields only stores the values and changes the ETag but not updated', async (t) => {
    const text = usable('text');
    const number = usable('number');
    const date = usable('date');
    const list = usable('list');
    if (!enabled || !(text || number || date || list)) return t.skip('no usable custom field definition for product');
    const sent: Record<string, unknown> = {};
    if (text) sent[text.attributes.code] = TEXT_VALUE;
    if (number) sent[number.attributes.code] = 12.5;
    if (date) sent[date.attributes.code] = '2026-02-28';
    if (list) sent[list.attributes.code] = list.attributes.options![0].code;
    const { res: before, etag } = await readWithEtag(path());
    const res = await patchCustom(sent, etag);
    expectStatus(res, 200);
    const newEtag = res.headers.get('etag');
    assert.ok(newEtag && newEtag !== etag, 'a custom-only write changes the ETag');
    assert.match(newEtag, COMPOSITE_ETAG);
    const { res: reread } = await readWithEtag(path());
    assert.equal(reread.json.data.attributes.updated, before.json.data.attributes.updated, 'updated does not move on a custom-only write');
    for (const [code, value] of Object.entries(sent)) assert.deepEqual(reread.json.data.attributes.custom_fields[code], value, code);

    // The ETag of the read before the write is stale now, and a plain ETag never covers custom fields.
    expectErrorDocument(await patchCustom(sent, etag), 412);
    expectErrorDocument(await patchCustom(sent, `"${newEtag.slice(1, newEtag.indexOf('.'))}"`), 412, 'precondition_failed');
  });

  it('null clears a value and the codes not sent keep theirs', async (t) => {
    const text = usable('text');
    const number = usable('number');
    if (!enabled || !text || !number) return t.skip('needs a text and a number custom field on product');
    const { etag } = await readWithEtag(path());
    const set = await patchCustom({ [text.attributes.code]: TEXT_VALUE, [number.attributes.code]: 7 }, etag);
    expectStatus(set, 200);
    expectStatus(await patchCustom({ [number.attributes.code]: null }, set.headers.get('etag')!), 200);
    const values = (await readWithEtag(path())).res.json.data.attributes.custom_fields;
    assert.equal(values[number.attributes.code], null);
    assert.equal(values[text.attributes.code], TEXT_VALUE);
  });

  it('an unknown code or a value of the wrong type is a 400 pointing at the code', async (t) => {
    if (!enabled) return t.skip('the custom-fields flag is off for this account');
    const { etag } = await readWithEtag(path());
    const unknown = expectErrorDocument(await patchCustom({ [`NO_SUCH_${Date.now()}`]: 'x' }, etag), 400, 'unknown_custom_field');
    assert.match(unknown.source.pointer, /^\/data\/attributes\/custom_fields\/NO_SUCH_/);
    const number = usable('number');
    if (!number) return;
    const wrong = expectErrorDocument(await patchCustom({ [number.attributes.code]: 'twelve' }, etag), 400, 'invalid_custom_field_value');
    assert.equal(wrong.source.pointer, `/data/attributes/custom_fields/${number.attributes.code}`);
  });

  // ETP-6747: Etendo's value column holds 2000 characters; a longer text was a raw 500 that echoed the value.
  it('a text longer than 2000 characters is a 400 pointing at the code, 2000 is stored', async (t) => {
    const text = usable('text');
    if (!enabled || !text) return t.skip('needs a text custom field on product');
    const code = text.attributes.code;
    const { etag } = await readWithEtag(path());
    const tooLong = expectErrorDocument(await patchCustom({ [code]: 'x'.repeat(2001) }, etag), 400, 'invalid_custom_field_value');
    assert.equal(tooLong.source.pointer, `/data/attributes/custom_fields/${code}`);
    assert.equal(typeof tooLong.detail, 'string');
    assert.ok(tooLong.detail.length > 0, 'the refusal carries a translated detail');
    const leaked = JSON.stringify(tooLong);
    assert.doesNotMatch(leaked, /Value too long|ETGO_|textValue/);
    assert.equal(leaked.includes(text.id), false, 'the definition id does not leak');
    const longest = await patchCustom({ [code]: 'x'.repeat(2000) }, etag);
    expectStatus(longest, 200);
    assert.equal((await readWithEtag(path())).res.json.data.attributes.custom_fields[code].length, 2000);
  });

  it('filters and sorts by a custom field', async (t) => {
    const text = usable('text');
    const number = usable('number');
    if (!enabled || !text || !number) return t.skip('needs a text and a number custom field on product');
    const { etag } = await readWithEtag(path());
    expectStatus(await patchCustom({ [text.attributes.code]: TEXT_VALUE, [number.attributes.code]: 5 }, etag), 200);
    const textCode = text.attributes.code;
    const numberCode = number.attributes.code;
    assert.deepEqual(await listIds(`filter[custom_fields.${textCode}]=${encodeURIComponent(TEXT_VALUE.toUpperCase())}`), [productId], 'text eq is case-insensitive');
    assert.deepEqual(await listIds(`filter[custom_fields.${textCode}][contains]=${encodeURIComponent(RUN_PREFIX)}`), [productId]);
    assert.deepEqual(await listIds(`filter[custom_fields.${numberCode}][gte]=5&filter[custom_fields.${numberCode}][lt]=6`), [productId]);
    assert.deepEqual(await listIds(`filter[custom_fields.${numberCode}][gt]=5`), []);
    assert.deepEqual(await listIds(`sort=-custom_fields.${numberCode},name`), [productId]);
    expectErrorDocument(await api('GET', `product?sort=name,custom_fields.${numberCode}`), 400, 'invalid_query_parameter');
    expectErrorDocument(await api('GET', `product?filter[custom_fields.${numberCode}][contains]=5`), 400, 'invalid_query_parameter');
    expectErrorDocument(await api('GET', `product?filter[custom_fields.${numberCode}]=abc`), 400, 'invalid_query_parameter');
  });

  it('deleting the record removes its values: the filter that found it finds nothing', async (t) => {
    const text = usable('text');
    if (!enabled || !text) return t.skip('needs a text custom field on product');
    const { etag } = await readWithEtag(path());
    expectStatus(await patchCustom({ [text.attributes.code]: TEXT_VALUE }, etag), 200);
    const filter = `product?filter[custom_fields.${text.attributes.code}]=${encodeURIComponent(TEXT_VALUE)}`;
    const found = await api('GET', filter);
    expectStatus(found, 200);
    assert.deepEqual(found.json.data.map((record: any) => record.id), [productId]);
    expectStatus(await api('DELETE', path()), 204);
    expectStatus(await api('GET', path(), { skipConformance: true }), 404);
    const gone = await api('GET', filter);
    expectStatus(gone, 200);
    assert.deepEqual(gone.json.data, []);
  });
});
