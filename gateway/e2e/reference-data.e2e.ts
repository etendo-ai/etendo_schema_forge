// @covers gateway/src/public-api/public-api.controller.ts
// Read-only reference data published from windows outside the default categories:
// taxes, tax categories and conversion rates. GET and LIST only; a write is an
// operation the resource does not expose, which the gateway answers 404 without
// calling Etendo (docs/public-api.md 4.2).
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RUN_PREFIX } from './support/env.ts';
import { api, expectErrorDocument, expectStatus, resource } from './support/client.ts';
import { cleanupCreated } from './support/cleanup.ts';
import { itemPath, patch, readWithEtag } from './support/lifecycle.ts';

after(cleanupCreated);

// `attributes` is a plausible write body; `change` a one-field PATCH. Both must be refused before
// anything reaches Etendo.
const resources: Array<{ name: string; attributes: Record<string, unknown>; change: Record<string, unknown> }> = [
  { name: 'tax', attributes: { name: `${RUN_PREFIX}-tax`, rate: 1 }, change: { name: `${RUN_PREFIX}-renamed` } },
  { name: 'tax-category', attributes: { name: `${RUN_PREFIX}-tax-category` }, change: { name: `${RUN_PREFIX}-renamed` } },
  { name: 'conversion-rates', attributes: { multiple_rate_by: 1, divide_rate_by: 1 }, change: { multiple_rate_by: 2 } },
];

for (const { name, attributes, change } of resources) {
  describe(`${name} (read-only)`, () => {
    let firstId: string | undefined;

    it(`lists ${name}`, async () => {
      const res = await api('GET', `${name}?page[size]=5`);
      expectStatus(res, 200);
      assert.ok(Array.isArray(res.json.data), 'list data is an array');
      for (const row of res.json.data) assert.equal(row.type, name);
      firstId = res.json.data[0]?.id;
    });

    it(`reads one ${name} record`, async (t) => {
      if (!firstId) {
        t.skip(`the tenant has no ${name} record to read`);
        return;
      }
      const res = await api('GET', `${name}/${firstId}`);
      expectStatus(res, 200);
      assert.equal(res.json.data.type, name);
      assert.equal(res.json.data.id, firstId);
      assert.ok(res.headers.get('etag'), 'a read carries an ETag');
    });

    it(`refuses a write on ${name} with 404: POST is not exposed`, async () => {
      const error = expectErrorDocument(await api('POST', name, { body: resource(name, attributes) }), 404);
      assert.match(error.detail, new RegExp(`Operation POST is not exposed for ${name}`));
    });

    it(`refuses PATCH and DELETE on one ${name} record with 404, and the record is unchanged`, async (t) => {
      if (!firstId) {
        t.skip(`the tenant has no ${name} record to write to`);
        return;
      }
      const spec = { collection: name, type: name, id: firstId, firstPatch: change, secondPatch: change };
      const { res: before, etag } = await readWithEtag(itemPath(spec));
      // A current ETag, so the only thing wrong with the request is the operation.
      const patched = expectErrorDocument(await patch(spec, change, etag), 404);
      assert.match(patched.detail, new RegExp(`Operation PATCH is not exposed for ${name}`));
      const deleted = expectErrorDocument(await api('DELETE', itemPath(spec)), 404);
      assert.match(deleted.detail, new RegExp(`Operation DELETE is not exposed for ${name}`));
      const { res: after } = await readWithEtag(itemPath(spec));
      assert.deepEqual(after.json.data.attributes, before.json.data.attributes, 'a refused write leaves the record as it was');
    });
  });
}

describe('tax (relationships)', () => {
  it('links a tax to its tax category', async (t) => {
    const res = await api('GET', 'tax?page[size]=1');
    expectStatus(res, 200);
    const tax = res.json.data[0];
    if (!tax) {
      t.skip('the tenant has no tax to read');
      return;
    }
    const link = tax.relationships?.tax_category?.data;
    assert.ok(link, 'a tax carries its tax category as a relationship');
    assert.equal(link.type, 'tax-category');
    expectStatus(await api('GET', `tax-category/${link.id}`), 200, 'the related tax category is readable');
  });
});

// Response language (docs/public-api.md 4.13): the same read answers in the language asked for.
describe('response language (Accept-Language)', () => {
  const lookupPath = 'contacts/lookups/payment_method?page[size]=100';
  const asLanguage = (language: string) => ({ headers: { 'Accept-Language': language } });

  it('labels a lookup in the language asked for and says which one it used', async (t) => {
    const english = await api('GET', lookupPath, asLanguage('en-US'));
    const spanish = await api('GET', lookupPath, asLanguage('es-ES'));
    expectStatus(english, 200);
    expectStatus(spanish, 200);
    assert.equal(english.headers.get('content-language'), 'en-US');
    assert.equal(spanish.headers.get('content-language'), 'es-ES');
    assert.match(english.headers.get('vary') ?? '', /Accept-Language/i);
    assert.match(spanish.headers.get('vary') ?? '', /Accept-Language/i);
    const spanishById = new Map<string, string>(spanish.json.data.map((row: any) => [row.id, row.attributes.label]));
    const translated = english.json.data.filter((row: any) => spanishById.has(row.id) && spanishById.get(row.id) !== row.attributes.label);
    if (translated.length === 0) {
      t.skip('this instance has no es_ES translation for any payment method: the labels cannot differ');
      return;
    }
    const sample = translated[0];
    assert.notEqual(sample.attributes.label, spanishById.get(sample.id), 'the same record is labelled in each language');
  });

  it('answers 200 with the key owner\'s language when the language is not active in Etendo', async () => {
    const res = await api('GET', lookupPath, asLanguage('xx-XX'));
    expectStatus(res, 200);
    const fallback = res.headers.get('content-language');
    assert.match(fallback ?? '', /^[a-z]{2,3}-[A-Z]{2}$/, 'Content-Language names the language Etendo used');
    assert.notEqual(fallback, 'xx-XX');
    const withoutHeader = await api('GET', lookupPath);
    assert.equal(fallback, withoutHeader.headers.get('content-language'), 'the fallback is the key owner\'s language');
  });

  it('a list of a translated reference answers with Content-Language', async () => {
    const res = await api('GET', 'tax?page[size]=1', asLanguage('es-ES'));
    expectStatus(res, 200);
    assert.equal(res.headers.get('content-language'), 'es-ES');
  });
});
