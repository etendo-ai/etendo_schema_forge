// @covers gateway/src/public-api/public-api.controller.ts
// @covers gateway/src/public-api/custom-fields.ts
// Completing a sales order while a mandatory custom field is empty (docs/public-api.md 4.14).
// The tenant has no mandatory definition, so the suite seeds one on sales-order through the app's own
// NEO endpoint (support/definitions.ts) and removes it afterwards; without a way to seed it the case
// skips with the reason.
//
// SERIAL: a mandatory definition binds EVERY sales order the tenant completes, including the ones the
// other e2e files complete in parallel. This file is named *.serial.ts so the parallel glob
// (`npm run test:e2e`) skips it and `npm run test:e2e:serial` runs it alone, after the parallel pass
// (scripts/public-api-e2e-ci.mjs does both; `make public-api-e2e` too). The whole file is serial, seed
// and cleanup included: while a sales-order definition is active the custom-fields version (the second
// part of the composite ETag) of every sales order changes, so a PATCH/PUT in another file with an
// ETag read before the seed would get 409/412.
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

describe('custom fields — a mandatory field blocks completing a sales order', () => {
  let seeded: SeededDefinition | undefined;
  let skipReason = '';

  before(async () => {
    const probe = await createProduct('cf-mandatory-flag');
    const { res } = await readWithEtag(`product/${probe.id}`);
    if (!('custom_fields' in res.json.data.attributes)) { skipReason = 'the custom-fields flag is off for this account'; return; }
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

    // Mandatory only for the requests that need it.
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
