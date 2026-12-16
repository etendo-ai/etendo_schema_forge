// @covers gateway/src/public-api/public-api.controller.ts
// @covers gateway/src/public-api/custom-fields.ts
// Custom fields on `product` (docs/public-api.md 4.14). The API cannot create definitions, so the
// suite uses the ones the account already has (Settings -> Custom fields) and adapts to the flag:
// - flag off (the product read carries no custom_fields): the flag-off shape is checked;
// - flag on: values are written, cleared, filtered and sorted with the first active, non-mandatory
//   definition of each type; a type the account has no definition of skips its cases;
// - flag on, mandatory field: the tenant has no mandatory definition, so the suite seeds one on
//   sales-order through the app's own NEO endpoint (support/definitions.ts) and removes it afterwards;
//   without a way to seed it the case skips with the reason.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { api, createRecord, expectErrorDocument, expectStatus, resource } from './support/client.ts';
import { cleanupCreated, keepAsLeftover } from './support/cleanup.ts';
import { seedDefinition, type SeededDefinition } from './support/definitions.ts';
import { RUN_PREFIX } from './support/env.ts';
import { createAddress, createContact, createProduct, firstPaymentMethodId, firstWarehouseId } from './support/fixtures.ts';
import { readWithEtag } from './support/lifecycle.ts';
import { createDraftOrder } from './support/orders.ts';

after(cleanupCreated);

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
  const list = await api('GET', 'custom-fields?filter[resource]=product');
  expectStatus(list, 200);
  definitions = list.json.data;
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

describe('custom fields — a mandatory field blocks completing a sales order', () => {
  let seeded: SeededDefinition | undefined;
  let skipReason = '';

  before(async () => {
    if (!enabled) { skipReason = 'the custom-fields flag is off for this account'; return; }
    const result = await seedDefinition('sales-order', {
      code: `CF_E2E_${Date.now().toString(36).toUpperCase()}`, name: `${RUN_PREFIX} mandatory`, dataType: 'T',
    });
    if ('skipReason' in result) skipReason = result.skipReason; else seeded = result;
  });

  // Whatever happened, the definition must stop being mandatory and active: it would refuse every
  // sales order the tenant completes afterwards.
  after(async () => { await seeded?.cleanup(); });

  it('completing with the field empty is 422 business_rule pointing at its code, and the order stays a draft; filling it lets it complete', async (t) => {
    if (!seeded) return t.skip(skipReason);
    const contact = await createContact('cf-mandatory-partner', { is_customer: true });
    const addressId = (await createAddress(contact.id)).id;
    const lineProduct = await createProduct('cf-mandatory-item');
    const order = await createDraftOrder('sales-order', {
      contactId: contact.id, addressId, warehouseId: await firstWarehouseId('sales-order'),
    }, { payment_method: await firstPaymentMethodId('sales-order') });
    await createRecord(
      `sales-order/${order.id}/lines`,
      resource('sales-order-lines', { ordered_quantity: 1, list_price: 10, discount: 0 }, { product: ['product', lineProduct.id] }),
    );
    const orderPath = `sales-order/${order.id}`;
    const code = seeded.code;
    const definitionId = seeded.id;

    // Mandatory only for the few requests that need it: it binds every sales order the tenant
    // completes, including the ones other e2e files complete in parallel.
    await seeded.setMandatory(true);
    let completed: Awaited<ReturnType<typeof api>>;
    try {
      const refused = await api('POST', `${orderPath}/actions/complete`);
      const error = expectErrorDocument(refused, 422, 'business_rule');
      assert.equal(error.source?.pointer, `/data/attributes/custom_fields/${code}`);
      assert.ok(!refused.text.includes(definitionId), 'the body never carries the definition id');
      const { res, etag } = await readWithEtag(orderPath);
      assert.equal(res.json.data.attributes.document_status, 'DR', 'a refused completion leaves a draft');

      expectStatus(await patchOrderCustom(orderPath, { [code]: `${RUN_PREFIX}-filled` }, etag), 200);
      completed = await api('POST', `${orderPath}/actions/complete`);
      // A completed order cannot be deleted: declare it before any assertion can throw.
      if (completed.status < 400 || completed.status >= 500) keepAsLeftover(orderPath, 'completed order: Etendo cannot delete it and the API publishes no void action');
    } finally {
      await seeded.cleanup();
    }
    expectStatus(completed, 200);
    assert.equal(completed.json.data.attributes.document_status, 'CO');
  });
});

const patchOrderCustom = (orderPath: string, customFields: Record<string, unknown>, etag: string) => api('PATCH', orderPath, {
  body: resource('sales-order', { custom_fields: customFields }, undefined, orderPath.split('/')[1]),
  headers: { 'If-Match': etag },
});
