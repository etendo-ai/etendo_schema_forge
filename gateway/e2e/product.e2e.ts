// @covers gateway/src/public-api/public-api.controller.ts
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { api, createRecord, expectErrorDocument, expectStatus, MISSING_ID, resource } from './support/client.ts';
import { cleanupCreated, scoped } from './support/cleanup.ts';
import { RUN_PREFIX } from './support/env.ts';
import { createProduct, createProductCategory } from './support/fixtures.ts';
import {
  expectClearingRefused, expectDeleted, expectListed, expectMissingIfMatchRefused, expectPatchWithEtag, expectPutWithEtag, expectStaleEtagRefused,
  readWithEtag, type LifecycleSpec,
} from './support/lifecycle.ts';

after(cleanupCreated);

describe('product', () => {
  let product: LifecycleSpec;

  it('creates a product and reads it back with an ETag', async () => {
    const created = await createProduct('product', { description: 'initial' });
    product = { collection: 'product', type: 'product', id: created.id, firstPatch: { description: 'changed' }, secondPatch: { name: 'renamed' } };
    const { res } = await readWithEtag(`product/${product.id}`);
    assert.equal(res.json.data.attributes.search_key, created.data.attributes.search_key);
    assert.equal(res.json.data.attributes.description, 'initial');
  });

  it('lists the product', async () => {
    await expectListed(product);
  });

  it('PATCH with the ETag from the read updates only the sent field', async () => {
    const before = (await readWithEtag(`product/${product.id}`)).res.json.data.attributes;
    await expectPatchWithEtag(product);
    const after = (await readWithEtag(`product/${product.id}`)).res.json.data.attributes;
    assert.equal(after.description, 'changed');
    assert.equal(after.name, before.name);
  });

  it('a stale ETag is 412 and a missing If-Match is 428', async () => {
    await expectStaleEtagRefused(product);
    await expectMissingIfMatchRefused(product);
  });

  it('PUT is exposed: the current ETag applies it, none or * is 428, a stale one is 412', async () => {
    await expectPutWithEtag(product, { description: 'put' }, { name: 'stale put must not land' }, ['search_key', 'name']);
  });

  it('active is writable, as in the app: a deactivated product reads back inactive and is listed by filter[active]=false', async () => {
    const path = `product/${product.id}`;
    const setActive = async (active: boolean) => {
      const { etag } = await readWithEtag(path);
      expectStatus(await api('PATCH', path, { body: resource('product', { active }, undefined, product.id), headers: { 'If-Match': etag } }), 200);
      assert.equal((await readWithEtag(path)).res.json.data.attributes.active, active, `reads back active=${active}`);
    };
    await setActive(false);
    const listed = await api('GET', `product?filter[id]=${product.id}&filter[active]=false`);
    expectStatus(listed, 200);
    assert.deepEqual(listed.json.data.map((r: any) => r.id), [product.id], 'filter[active]=false lists the deactivated product');
    await setActive(true);
  });

  it('deletes the product and it answers 404 afterwards', async () => {
    await expectDeleted(product);
  });
});

describe('product category', () => {
  let category: LifecycleSpec;

  it('creates a category and reads it back with an ETag', async () => {
    const created = await createProductCategory('category', { description: 'initial' });
    category = {
      collection: 'product-category', type: 'product-category', id: created.id,
      firstPatch: { description: 'changed' }, secondPatch: { name: 'renamed' },
    };
    const { res } = await readWithEtag(`product-category/${category.id}`);
    const attributes = res.json.data.attributes;
    assert.equal(attributes.search_key, created.data.attributes.search_key);
    assert.equal(attributes.name, created.data.attributes.name);
    assert.equal(attributes.description, 'initial');
    assert.equal(attributes.default, false);
    assert.equal(attributes.active, true, 'a new category is active');
  });

  it('lists the category', async () => {
    await expectListed(category);
  });

  it('PATCH with the ETag from the read updates only the sent field', async () => {
    const before = (await readWithEtag(`product-category/${category.id}`)).res.json.data.attributes;
    await expectPatchWithEtag(category);
    const after = (await readWithEtag(`product-category/${category.id}`)).res.json.data.attributes;
    assert.equal(after.description, 'changed');
    assert.equal(after.name, before.name);
  });

  it('a stale ETag is 412 and a missing If-Match is 428', async () => {
    await expectStaleEtagRefused(category);
    await expectMissingIfMatchRefused(category);
  });

  it('PUT is exposed: the current ETag applies it, none or * is 428, a stale one is 412', async () => {
    await expectPutWithEtag(category, { description: 'put' }, { name: 'stale put must not land' });
  });

  it('active is the one writable switch: deactivating a category reads back active=false', async () => {
    const { etag } = await readWithEtag(`product-category/${category.id}`);
    const res = await api('PATCH', `product-category/${category.id}`, {
      body: resource('product-category', { active: false }, undefined, category.id), headers: { 'If-Match': etag },
    });
    expectStatus(res, 200);
    const { res: reread } = await readWithEtag(`product-category/${category.id}`);
    assert.equal(reread.json.data.attributes.active, false);
  });

  it('refuses an attribute that is not published: 400', async () => {
    const error = expectErrorDocument(await api('POST', 'product-category', {
      body: resource('product-category', { search_key: 'x', name: 'x', no_such_field: 1 }),
    }), 400);
    assert.match(error.detail, /no_such_field/);
  });

  it('deletes the category and it answers 404 afterwards', async () => {
    await expectDeleted(category);
  });
});

// docs/public-api.md 4.10 "Inactive records": a write that SETS a link to an inactive record is refused
// with 422 inactive_reference_value naming the field; a write that leaves an inactive link untouched passes.
describe('product: links to an inactive product category', () => {
  async function deactivateCategory(id: string): Promise<void> {
    const { etag } = await readWithEtag(`product-category/${id}`);
    expectStatus(await api('PATCH', `product-category/${id}`, {
      body: resource('product-category', { active: false }, undefined, id), headers: { 'If-Match': etag },
    }), 200);
  }
  const expectInactiveReference = (error: any) => {
    assert.equal(error.code, 'inactive_reference_value');
    assert.match(`${error.meta?.field ?? ''} ${error.detail}`, /category/i, 'the refusal names the category field');
  };

  it('setting the category to an inactive one answers 422 inactive_reference_value and the product keeps its category', async () => {
    const inactive = await createProductCategory('inactive-target');
    await deactivateCategory(inactive.id);
    const product = await createProduct('inactive-link');
    const { res: before, etag } = await readWithEtag(`product/${product.id}`);
    expectInactiveReference(expectErrorDocument(await api('PATCH', `product/${product.id}`, {
      body: resource('product', {}, { category: ['product-category', inactive.id] }, product.id), headers: { 'If-Match': etag },
    }), 422));
    const { res: after, etag: afterEtag } = await readWithEtag(`product/${product.id}`);
    assert.deepEqual(after.json.data.relationships, before.json.data.relationships, 'the refused link did not land');
    assert.equal(afterEtag, etag, 'the version did not change');
  });

  it('creating a product in an inactive category answers 422 inactive_reference_value', async () => {
    const inactive = await createProductCategory('inactive-create');
    await deactivateCategory(inactive.id);
    await scoped(async () => {
      expectInactiveReference(expectErrorDocument(await api('POST', 'product', {
        body: resource('product', { search_key: `${RUN_PREFIX}-in-inactive`, name: `${RUN_PREFIX}-in-inactive` }, {
          category: ['product-category', inactive.id],
        }),
      }), 422));
    });
  });

  it('a PATCH that leaves an already-inactive category untouched answers 200', async () => {
    const category = await createProductCategory('inactive-kept');
    const product = await createProduct('inactive-kept');
    const { etag: linkEtag } = await readWithEtag(`product/${product.id}`);
    expectStatus(await api('PATCH', `product/${product.id}`, {
      body: resource('product', {}, { category: ['product-category', category.id] }, product.id), headers: { 'If-Match': linkEtag },
    }), 200);
    await deactivateCategory(category.id);
    const { etag } = await readWithEtag(`product/${product.id}`);
    expectStatus(await api('PATCH', `product/${product.id}`, {
      body: resource('product', { description: 'still in an inactive category' }, undefined, product.id), headers: { 'If-Match': etag },
    }), 200);
    const { res } = await readWithEtag(`product/${product.id}`);
    assert.equal(res.json.data.attributes.description, 'still in an inactive category');
    assert.equal(res.json.data.relationships.category.data.id, category.id, 'the inactive category is kept');
  });
});

// product/{id}/costing: manual cost rows are read and written (docs/public-api.md 4.3); rows the costing
// engine generated are read-only (403). A product created by the suite has no cost yet.
describe('product costing (child of product)', () => {
  let productId = '';
  let costing: LifecycleSpec;
  const body = (attributes: Record<string, unknown>) => resource('product-costing', attributes);

  it('lists the costing of a product: an empty page for a new product, with the page envelope', async () => {
    productId = (await createProduct('costing')).id;
    const res = await api('GET', `product/${productId}/costing`);
    expectStatus(res, 200);
    assert.ok(Array.isArray(res.json.data), 'data is an array');
    assert.equal(res.json.data.length, 0, 'a new product has no cost');
    assert.equal(res.json.meta.page.total, res.json.data.length, 'meta.page.total counts the records');
    assert.match(res.json.links.self, new RegExp(`^/api/v1/product/${productId}/costing`), 'links.self is the child collection');
  });

  it('POST of a manual cost answers 201, reads back with the far-future default end date, and is listed', async () => {
    const row = await createRecord(`product/${productId}/costing`, body({ cost: 12.5, starting_date: '2026-01-01' }));
    costing = {
      collection: `product/${productId}/costing`, type: 'product-costing', id: row.id,
      firstPatch: { cost: 15.25 }, secondPatch: { cost: 99 },
    };
    const { res } = await readWithEtag(`product/${productId}/costing/${row.id}`);
    const attributes = res.json.data.attributes;
    assert.equal(res.json.data.type, 'product-costing');
    assert.equal(attributes.cost, 12.5);
    assert.equal(String(attributes.starting_date).slice(0, 10), '2026-01-01');
    assert.ok(attributes.ending_date, 'an omitted ending_date reads back as the far-future default');
    assert.ok(String(attributes.ending_date).slice(0, 4) >= '9999', 'the default end date is 31-12-9999');
    assert.equal(attributes.is_manual, true, 'a cost created through the API is manual');
    assert.equal(attributes.active, true, 'a new cost reads back active');
    assert.equal(attributes.cost_type, 'STA', 'a cost created through the API is a standard cost');
    assert.ok(attributes.currency, 'the currency is set by Etendo on create');
    await expectListed(costing);
  });

  it('PATCH cost with the ETag from the read persists it; a stale ETag is 412 and a missing If-Match is 428', async () => {
    await expectPatchWithEtag(costing);
    const { res } = await readWithEtag(`product/${productId}/costing/${costing.id}`);
    assert.equal(res.json.data.attributes.cost, 15.25, 'the patched cost is persisted');
    await expectStaleEtagRefused(costing);
    await expectMissingIfMatchRefused(costing);
  });

  it('POST without cost or without starting_date is 400', async () => {
    await scoped(async () => {
      expectErrorDocument(await api('POST', `product/${productId}/costing`, { body: body({ starting_date: '2026-02-01' }) }), 400);
      expectErrorDocument(await api('POST', `product/${productId}/costing`, { body: body({ cost: 3 }) }), 400);
    });
    const list = await api('GET', `product/${productId}/costing`);
    expectStatus(list, 200);
    assert.equal(list.json.data.length, 1, 'a refused create stores nothing');
  });

  it('DELETE of the manual row answers 204 and then 404', async () => {
    await expectDeleted(costing);
  });

  it('a PATCH that breaks the range or the cost is 400 and leaves the row unchanged', async () => {
    const row = await createRecord(`product/${productId}/costing`, body({ cost: 5, starting_date: '2026-04-01' }));
    const path = `product/${productId}/costing/${row.id}`;
    const { res: before, etag } = await readWithEtag(path);
    const refuse = async (attributes: Record<string, unknown>) => {
      expectErrorDocument(await api('PATCH', path, { body: resource('product-costing', attributes, undefined, row.id), headers: { 'If-Match': etag } }), 400);
      const { res: after, etag: afterEtag } = await readWithEtag(path);
      assert.deepEqual(after.json.data.attributes, before.json.data.attributes, 'a refused PATCH leaves the row unchanged');
      assert.equal(afterEtag, etag, 'the version did not change');
    };
    await scoped(async () => {
      await refuse({ ending_date: '2026-03-01' }); // earlier than starting_date
      await refuse({ cost: -1 });
    });
  });

  it('PATCH ending_date: null is 200 and reads back as the far-future default', async () => {
    const row = await createRecord(`product/${productId}/costing`, body({ cost: 6, starting_date: '2026-05-01', ending_date: '2026-12-31' }));
    const path = `product/${productId}/costing/${row.id}`;
    const { etag } = await readWithEtag(path);
    expectStatus(await api('PATCH', path, { body: resource('product-costing', { ending_date: null }, undefined, row.id), headers: { 'If-Match': etag } }), 200);
    const { res } = await readWithEtag(path);
    assert.ok(String(res.json.data.attributes.ending_date).slice(0, 4) >= '9999', 'a null end date is the far-future default');
  });

  it('[GO] refuses to clear starting_date on an update: 400 missing_required_field, and a stale ETag is 412', async () => {
    await scoped(async () => {
      const base = `product/${(await createProduct('costing-clear')).id}/costing`;
      const row = await createRecord(base, body({ cost: 7, starting_date: '2026-07-01' }));
      await expectClearingRefused(
        { collection: base, type: 'product-costing', id: row.id }, 'starting_date', { cost: 8 }, ['cost', 'starting_date'],
      );
    });
  });

  it('moving a row start only ever shortens the previous range, never extends it', async () => {
    const fresh = (await createProduct('costing-ranges')).id;
    const base = `product/${fresh}/costing`;
    const a = await createRecord(base, body({ cost: 1, starting_date: '2026-01-01' }));
    const b = await createRecord(base, body({ cost: 2, starting_date: '2026-06-01' }));
    const endOfA = async () => String((await readWithEtag(`${base}/${a.id}`)).res.json.data.attributes.ending_date).slice(0, 10);
    const moveB = async (starting_date: string) => {
      const { etag } = await readWithEtag(`${base}/${b.id}`);
      expectStatus(await api('PATCH', `${base}/${b.id}`, { body: resource('product-costing', { starting_date }, undefined, b.id), headers: { 'If-Match': etag } }), 200);
    };
    assert.equal(await endOfA(), '2026-06-01', 'creating B closes A at the start of B');
    await moveB('2026-03-01');
    assert.equal(await endOfA(), '2026-03-01', 'moving B earlier shortens A');
    await moveB('2026-09-01');
    assert.equal(await endOfA(), '2026-03-01', 'moving B later does not extend A');
  });

  it('GET of an unknown costing id is 404 and product-costing is not a top-level resource', async () => {
    expectErrorDocument(await api('GET', `product/${productId}/costing/${MISSING_ID}`), 404);
    expectErrorDocument(await api('GET', 'product-costing'), 404);
  });

  it('a row the costing engine generated is read-only: PATCH and DELETE answer 403 and the row is unchanged', async (t) => {
    const products = await api('GET', 'product?page[size]=10');
    expectStatus(products, 200);
    for (const product of products.json.data as Array<{ id: string }>) {
      if (product.id === productId) continue;
      const list = await api('GET', `product/${product.id}/costing?filter[is_manual]=false&page[size]=1`);
      expectStatus(list, 200);
      const first = list.json.data[0];
      if (!first) continue;
      assert.equal(first.attributes.is_manual, false, 'filter[is_manual]=false lists engine rows only');
      const path = `product/${product.id}/costing/${first.id}`;
      const { res: before, etag } = await readWithEtag(path);
      expectErrorDocument(await api('PATCH', path, {
        body: resource('product-costing', { cost: Number(before.json.data.attributes.cost) + 1 }, undefined, first.id),
        headers: { 'If-Match': etag },
      }), 403);
      expectErrorDocument(await api('DELETE', path), 403);
      const { res: after, etag: afterEtag } = await readWithEtag(path);
      assert.deepEqual(after.json.data.attributes, before.json.data.attributes, 'a refused write leaves the row unchanged');
      assert.equal(afterEtag, etag, 'the version did not change');
      return;
    }
    t.skip('no product among the first 10 of the tenant has an engine-generated cost: engine-row protection was not checked');
  });
});
