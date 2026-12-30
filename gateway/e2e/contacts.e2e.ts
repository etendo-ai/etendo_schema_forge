// @covers gateway/src/public-api/public-api.controller.ts
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { api, createRecord, expectErrorDocument, expectStatus, MISSING_ID, resource } from './support/client.ts';
import { cleanupCreated, scoped } from './support/cleanup.ts';
import { RUN_PREFIX, STRUCTURED_ADDRESS } from './support/env.ts';
import { CONTACT_HINT, createAddress, createContact, createContactCategory, createContactPerson, personAttributes } from './support/fixtures.ts';
import {
  expectClearingRefused, expectDeleted, expectListed, expectMissingIfMatchRefused, expectPatchWithEtag, expectPutWithEtag, expectStaleEtagRefused,
  patch, readWithEtag, type LifecycleSpec,
} from './support/lifecycle.ts';

after(cleanupCreated);

const MAX_LOOKUP_PAGES = 10;

/** Every value of a lookup, following links.next; fails instead of answering a part of them. */
async function allLookupValues(path: string): Promise<Array<{ type: string; id: string }>> {
  let res = await api('GET', `${path}?page[size]=100`);
  expectStatus(res, 200);
  const values = [...res.json.data];
  for (let page = 1; res.json.links?.next; page += 1) {
    assert.ok(page < MAX_LOOKUP_PAGES, `${path} has more than ${MAX_LOOKUP_PAGES * 100} values: not all could be read`);
    res = await api('GET', res.json.links.next);
    expectStatus(res, 200);
    values.push(...res.json.data);
  }
  return values;
}

describe('contacts and their location address', () => {
  let contact: LifecycleSpec;
  let address: LifecycleSpec;

  it('creates a contact and reads it back with an ETag', async () => {
    const created = await createContact('contact');
    contact = { collection: 'contacts', type: 'contacts', id: created.id, firstPatch: { web: 'example.com' }, secondPatch: { phone: '600000002' } };
    assert.match(created.data.attributes.name, /^e2e-/);
    const { res } = await readWithEtag(`contacts/${contact.id}`);
    assert.equal(res.json.data.attributes.email, created.data.attributes.email);
  });

  it('lists the contact', async () => {
    await expectListed(contact);
  });

  it('creates a location address through its master and lists its fields', async () => {
    const created = await createAddress(contact.id);
    address = {
      collection: `contacts/${contact.id}/location-address`, type: 'contacts-location-address', id: created.id,
      firstPatch: { city_name: 'Sevilla' }, secondPatch: { city_name: 'Bilbao' },
    };
    await expectListed(address);
    const list = await api('GET', address.collection);
    expectStatus(list, 200);
    const row = list.json.data.find((r: any) => r.id === address.id);
    for (const field of ['address_line1', 'city_name', 'postal_code', 'country']) {
      assert.ok(row.attributes[field] !== undefined && row.attributes[field] !== null, `list row carries ${field}`);
    }
    assert.equal(row.attributes.country_code, 'ES', 'the address created with country ES reads back its ISO code');
    // Present only when the account has structured-address-for-sepa on; then it is the street sent.
    if (row.attributes.street_name != null) assert.equal(row.attributes.street_name, 'Calle Mayor');
  });

  it('PATCHing one address field keeps the others', async () => {
    const before = (await readWithEtag(`${address.collection}/${address.id}`)).res.json.data.attributes;
    await expectPatchWithEtag(address);
    const after = (await readWithEtag(`${address.collection}/${address.id}`)).res.json.data.attributes;
    assert.equal(after.city_name, 'Sevilla');
    // With structured-address-for-sepa on (street_name is read back), an update without `name`
    // recomputes it from the address; with the flag off the stored name is kept.
    const structured = before.street_name != null;
    const kept = structured ? ['address_line1', 'postal_code', 'country', 'street_name', 'building_number'] : ['address_line1', 'postal_code', 'country', 'name'];
    for (const field of kept) {
      assert.equal(after[field], before[field], `${field} is unchanged by a single-field PATCH`);
    }
  });

  it('address: a stale ETag is 412 and a missing If-Match is 428', async () => {
    await expectStaleEtagRefused(address);
    await expectMissingIfMatchRefused(address);
  });

  it('address: street_name matches the structured-address-for-sepa state the run declares', {
    skip: STRUCTURED_ADDRESS ? false : 'PUBLIC_API_E2E_STRUCTURED_ADDRESS is not set',
  }, async () => {
    const { attributes } = (await readWithEtag(`${address.collection}/${address.id}`)).res.json.data;
    if (STRUCTURED_ADDRESS === 'on') {
      assert.ok(attributes.street_name, 'flag on: a read returns the street_name the create sent');
    } else {
      assert.equal(attributes.street_name ?? null, null, 'flag off: a read carries no street_name');
    }
  });

  it('PATCHes the contact with the ETag from its read', async () => {
    await expectPatchWithEtag(contact);
  });

  it('PUT is exposed: the current ETag applies it, none or * is 428, a stale one is 412', async () => {
    await expectPutWithEtag(contact, { web: 'put.example.com' }, { phone: '600000009' });
  });

  it('contact: a stale ETag is 412 and a missing If-Match is 428', async () => {
    await expectStaleEtagRefused(contact);
    await expectMissingIfMatchRefused(contact);
  });

  // docs/public-api.md 4.10 "Inactive records": active is read-only everywhere but product-category and product.
  it('contact: active is read-only, a PATCH that sends it is 400 and the contact is unchanged', async () => {
    const path = `contacts/${contact.id}`;
    const { res: before, etag } = await readWithEtag(path);
    assert.equal(before.json.data.attributes.active, true, 'a contact reads back active');
    const error = expectErrorDocument(await patch(contact, { active: false }, etag), 400);
    assert.match(error.detail, /Field "active" is not writable by the public API/);
    const { res: after, etag: afterEtag } = await readWithEtag(path);
    assert.deepEqual(after.json.data.attributes, before.json.data.attributes, 'a refused write leaves the contact as it was');
    assert.equal(afterEtag, etag, 'the version did not change');
  });

  it('deletes the address and the contact, and both answer 404 afterwards', async () => {
    await expectDeleted(address);
    await expectDeleted(contact);
  });
});

// A contact is a person (is_person true: first_name and last_name, name derived) or a company
// (name). Cases marked [GO] need the person/company rules of the Etendo GO server: a server
// without them answers 201 where a 400 is expected, or leaves the derived name empty.
describe('contacts as a person or a company', () => {
  it('[GO] creates a person from first and last name and reads back is_person and the derived name', async () => {
    const attributes = personAttributes('person');
    const created = await createRecord('contacts', resource('contacts', attributes), CONTACT_HINT);
    const res = await api('GET', `contacts/${created.id}`);
    expectStatus(res, 200);
    const read = res.json.data.attributes;
    assert.equal(read.is_person, true);
    assert.equal(read.first_name, attributes.first_name);
    assert.equal(read.last_name, 'Person');
    assert.equal(read.name, `${attributes.first_name} Person`, 'name is derived from first_name and last_name');
    assert.equal(read.phone, '600000001', 'a person keeps its phone');
  });

  it('[GO] accepts a person with a name matching first_name and last_name', async () => {
    const attributes = personAttributes('matching-name');
    attributes.name = `${attributes.first_name} ${attributes.last_name}`;
    const created = await createRecord('contacts', resource('contacts', attributes), CONTACT_HINT);
    const { res } = await readWithEtag(`contacts/${created.id}`);
    const read = res.json.data.attributes;
    assert.equal(read.is_person, true);
    assert.equal(read.first_name, attributes.first_name);
    assert.equal(read.last_name, attributes.last_name);
    assert.equal(read.name, attributes.name);
  });

  it('[GO] refuses first and last name without is_person and explains how to create a person', async () => {
    const attributes = personAttributes('missing-type');
    delete attributes.is_person;
    const error = expectErrorDocument(await api('POST', 'contacts', {
      body: resource('contacts', attributes),
    }), 400);
    assert.match(error.detail, /is_person\s*:\s*true/, 'the error tells the integrator to send is_person: true');
  });

  it('[GO] switching a person to a company clears the persisted first and last name', async () => {
    const attributes = personAttributes('becomes-company');
    const created = await createRecord('contacts', resource('contacts', attributes), CONTACT_HINT);
    const { res: before, etag } = await readWithEtag(`contacts/${created.id}`);
    assert.equal(before.json.data.attributes.first_name, attributes.first_name);
    assert.equal(before.json.data.attributes.last_name, attributes.last_name);
    expectStatus(await api('PATCH', `contacts/${created.id}`, {
      body: resource('contacts', { is_person: false }, undefined, created.id),
      headers: { 'If-Match': etag },
    }), 200);
    const { res } = await readWithEtag(`contacts/${created.id}`);
    const read = res.json.data.attributes;
    assert.equal(read.is_person, false);
    for (const field of ['first_name', 'last_name']) {
      assert.ok(read[field] === null || read[field] === '', `${field} is empty in the persisted company`);
    }
    assert.equal(read.name, before.json.data.attributes.name, 'changing only the type preserves the contact name');
    assert.equal(read.phone, attributes.phone, 'changing only the type preserves the phone');
  });

  it('creates a company with name, and reads it back as not a person', async () => {
    const created = await createContact('company', { is_person: false });
    const read = (await api('GET', `contacts/${created.id}`)).json.data.attributes;
    assert.equal(read.is_person, false);
    assert.match(read.name, /-company$/);
    assert.equal(read.phone, '600000000', 'a company keeps its phone');
  });

  it('[GO] refuses a company with first_name', async () => {
    const res = await api('POST', 'contacts', {
      body: resource('contacts', { name: 'e2e-company-with-first-name', first_name: 'Ana' }),
    });
    expectErrorDocument(res, 400);
  });

  it('[GO] refuses a person without last_name', async () => {
    const attributes = personAttributes('no-last-name');
    delete attributes.last_name;
    expectErrorDocument(await api('POST', 'contacts', { body: resource('contacts', attributes) }), 400);
  });

  it('[GO] refuses a person with name', async () => {
    const attributes = { ...personAttributes('with-name'), name: 'e2e-person-with-name' };
    expectErrorDocument(await api('POST', 'contacts', { body: resource('contacts', attributes) }), 400);
  });

  it('lists the contact categories and creates a contact in one of them', async () => {
    const lookup = await api('GET', 'contacts/lookups/category?page[size]=5');
    expectStatus(lookup, 200, 'the category selector offers no value');
    const first = lookup.json.data?.[0];
    assert.ok(first, 'no contact category available');
    assert.equal(first.type, 'contact-category', 'a lookup value is sent back as the relationship as is');
    assert.equal(typeof first.attributes.label, 'string');
    const created = await createContact('category', {}, { category: [first.type, first.id] });
    const read = (await api('GET', `contacts/${created.id}`)).json.data;
    assert.deepEqual(read.relationships.category.data, { type: 'contact-category', id: first.id });
    assert.equal(read.attributes.category, undefined, 'a relationship is never an attribute');
  });

  it('refuses the category as an attribute: it is a relationship', async () => {
    const lookup = await api('GET', 'contacts/lookups/category?page[size]=1');
    expectStatus(lookup, 200);
    const error = expectErrorDocument(await api('POST', 'contacts', {
      body: resource('contacts', { name: 'e2e-category-as-attribute', category: lookup.json.data[0].id }),
    }), 400);
    assert.match(error.detail, /relationship/);
  });

  it('accepts tax_id_key with a valid NIF and reads the key back', async () => {
    const created = await createContact('tax-id-key', { tax_id_key: '1', tax_id: '12345678Z' });
    const read = (await api('GET', `contacts/${created.id}`)).json.data.attributes;
    assert.equal(read.tax_id_key, '1');
    assert.equal(read.tax_id, '12345678Z');
  });

  it('refuses an invalid NIF on create, with the key sent and [GO] with the key defaulted', async () => {
    // 12345678 takes the control letter Z; A makes the NIF invalid.
    expectErrorDocument(await api('POST', 'contacts', {
      body: resource('contacts', { name: 'e2e-invalid-nif', tax_id_key: '1', tax_id: '12345678A' }),
    }), 400);
    expectErrorDocument(await api('POST', 'contacts', {
      body: resource('contacts', { name: 'e2e-invalid-nif-default-key', tax_id: '12345678A' }),
    }), 400);
  });
});

describe('contact categories', () => {
  let category: LifecycleSpec;

  it('creates a contact category and reads it back with an ETag', async () => {
    const created = await createContactCategory('category', { description: 'initial' });
    category = {
      collection: 'contact-category', type: 'contact-category', id: created.id,
      firstPatch: { description: 'changed' }, secondPatch: { name: 'renamed' },
    };
    assert.equal(created.data.type, 'contact-category');
    const { res } = await readWithEtag(`contact-category/${category.id}`);
    const attributes = res.json.data.attributes;
    assert.equal(attributes.search_key, created.data.attributes.search_key);
    assert.equal(attributes.description, 'initial');
    assert.equal(attributes.is_customer, true);
    assert.equal(attributes.default, false);
    assert.equal(attributes.active, true, 'a new contact category reads back active');
  });

  it('lists the contact category', async () => {
    await expectListed(category);
  });

  it('PATCH with the ETag from the read updates only the sent field', async () => {
    const before = (await readWithEtag(`contact-category/${category.id}`)).res.json.data.attributes;
    await expectPatchWithEtag(category);
    const after = (await readWithEtag(`contact-category/${category.id}`)).res.json.data.attributes;
    assert.equal(after.description, 'changed');
    assert.equal(after.name, before.name);
  });

  it('a stale ETag is 412 and a missing If-Match is 428', async () => {
    await expectStaleEtagRefused(category);
    await expectMissingIfMatchRefused(category);
  });

  it('creates a contact in a new contact category and reads the relationship back', async () => {
    const own = await createContactCategory('category-of-contact');
    const contact = await createContact('in-new-category', {}, { category: ['contact-category', own.id] });
    const read = (await api('GET', `contacts/${contact.id}`)).json.data;
    assert.deepEqual(read.relationships.category.data, { type: 'contact-category', id: own.id });
    assert.equal(read.relationships.category.links.related, `/api/v1/contact-category/${own.id}`);
  });

  it('refuses a contact category linked with the type of the NEO spec', async () => {
    const own = await createContactCategory('category-wrong-type');
    const res = await api('POST', 'contacts', {
      body: resource('contacts', { name: 'e2e-category-wrong-type' }, { category: ['business-partner-category', own.id] }),
    });
    expectErrorDocument(res, 409);
  });

  it('refuses a contact category without a name: search_key and name are required', async () => {
    const res = await api('POST', 'contact-category', {
      body: resource('contact-category', { search_key: `e2e-category-no-name-${Date.now()}`, is_customer: true }),
    });
    // The gateway forwards the create; Etendo refuses the missing mandatory column (400 or 422).
    assert.ok([400, 422].includes(res.status), `expected 400 or 422, got ${res.status}: ${res.text.slice(0, 400)}`);
    expectErrorDocument(res, res.status);
  });

  it('deletes the contact category and it answers 404 afterwards', async () => {
    await expectDeleted(category);
  });
});

describe('contact roles: is_customer and is_vendor', () => {
  it('reads back the roles a contact is created with', async () => {
    const created = await createContact('vendor-only', { is_vendor: true, is_customer: false });
    const read = (await api('GET', `contacts/${created.id}`)).json.data.attributes;
    assert.equal(read.is_vendor, true);
    assert.equal(read.is_customer, false);
  });

  it('a contact created with neither role reads back as customer and not vendor', async () => {
    // The contact sends neither flag. It goes into its own customer category so the result is the same
    // with `contact-category-type` on (the flags come from that category) and off (the AD defaults apply).
    const own = await createContactCategory('role-defaults');
    const created = await createContact('role-defaults', {}, { category: ['contact-category', own.id] });
    const read = (await api('GET', `contacts/${created.id}`)).json.data.attributes;
    assert.equal(read.is_customer, true, 'an omitted is_customer is true');
    assert.equal(read.is_vendor, false, 'an omitted is_vendor is false');
  });

  it('PATCHing a role with the ETag changes it and leaves the other one alone', async () => {
    const created = await createContact('role-patch', { is_vendor: false, is_customer: true });
    const spec: LifecycleSpec = {
      collection: 'contacts', type: 'contacts', id: created.id, firstPatch: { is_vendor: true }, secondPatch: {},
    };
    const { etag } = await readWithEtag(`contacts/${created.id}`);
    expectStatus(await patch(spec, { is_vendor: true }, etag), 200);
    const read = (await readWithEtag(`contacts/${created.id}`)).res.json.data.attributes;
    assert.equal(read.is_vendor, true, 'the patched role changed');
    assert.equal(read.is_customer, true, 'the other role is untouched');
  });

  // docs/public-api.md 4.3 "Billing preferences". Cases marked [GO] need the Etendo GO server that keeps
  // on create the billing fields the caller sends.
  describe('billing preferences of each side', () => {
    /** Ids of one value of each billing lookup, filled by the lookup test. */
    const billing = { payment_method: '', price_list: '', purchase_price_list: '', payment_terms: '', purchase_payment_terms: '' };
    const attributesOf = async (id: string) => (await readWithEtag(`contacts/${id}`)).res.json.data.attributes;
    const requireLookupIds = (...fields: Array<keyof typeof billing>) => {
      for (const field of fields) assert.ok(billing[field], `the lookup test must run first: no ${field} id`);
    };
    const postContact = (label: string, attributes: Record<string, unknown>) => api('POST', 'contacts', {
      body: resource('contacts', { name: `${RUN_PREFIX}-${label}`, ...attributes }),
    });

    it('offers price lists and payment terms per side, sales and purchase price lists never mixed', async () => {
      const expected = {
        price_list: 'price-list', purchase_price_list: 'price-list',
        payment_terms: 'payment-term', purchase_payment_terms: 'payment-term', payment_method: 'payment-method',
      } as const;
      const ids: Record<string, string[]> = {};
      for (const [field, type] of Object.entries(expected)) {
        const values = await allLookupValues(`contacts/lookups/${field}`);
        assert.ok(values.length > 0, `the ${field} lookup answered no value: the test tenant needs at least one`);
        for (const value of values) {
          assert.equal(value.type, type, `${field} values are typed ${type}`);
          assert.equal(typeof value.id, 'string');
        }
        ids[field] = values.map((value) => value.id);
        billing[field as keyof typeof billing] = values[0].id;
      }
      const shared = ids.price_list.filter((id) => ids.purchase_price_list.includes(id));
      assert.deepEqual(shared, [], 'no price list is offered both for sales and for purchases');
    });

    it('[GO] keeps the customer billing fields sent on create', async () => {
      requireLookupIds('payment_method', 'price_list', 'payment_terms');
      const sent = {
        payment_method: billing.payment_method, price_list: billing.price_list, payment_terms: billing.payment_terms,
        credit_limit: 1500.5, customer_blocking: true,
      };
      const created = await createContact('billing-customer', { is_customer: true, ...sent });
      const read = await attributesOf(created.id);
      for (const [field, value] of Object.entries(sent)) assert.equal(read[field], value, `${field} reads back as sent`);
    });

    it('[GO] keeps the vendor billing fields sent on create', async () => {
      requireLookupIds('purchase_price_list', 'purchase_payment_terms');
      const sent = {
        purchase_price_list: billing.purchase_price_list, purchase_payment_terms: billing.purchase_payment_terms,
        vendor_blocking: true,
      };
      const created = await createContact('billing-vendor', { is_vendor: true, is_customer: false, ...sent });
      const read = await attributesOf(created.id);
      for (const [field, value] of Object.entries(sent)) assert.equal(read[field], value, `${field} reads back as sent`);
    });

    it('[GO] treats a null customer_blocking on create as not sent: it reads back false', async () => {
      const created = await createContact('billing-null-blocking', { customer_blocking: null });
      assert.equal((await attributesOf(created.id)).customer_blocking, false);
    });

    it('[GO] PATCHes price_list and credit_limit with If-Match, and a stale ETag is 412', async () => {
      requireLookupIds('price_list');
      // Created without billing fields, so the PATCH is an observable change even with a single price list.
      const created = await createContact('billing-patch');
      const spec: LifecycleSpec = {
        collection: 'contacts', type: 'contacts', id: created.id,
        firstPatch: { price_list: billing.price_list, credit_limit: 250 }, secondPatch: { credit_limit: 999 },
      };
      const { res: before, etag } = await readWithEtag(`contacts/${created.id}`);
      assert.equal(before.json.data.attributes.price_list, null, 'a create without price_list fills none');
      expectStatus(await patch(spec, spec.firstPatch, etag), 200);
      const read = await attributesOf(created.id);
      assert.equal(read.price_list, billing.price_list);
      assert.equal(read.credit_limit, 250);
      spec.staleEtag = etag;
      await expectStaleEtagRefused(spec);
    });

    it('[GO] creates a contact sending credit_limit null and reads back 0', async () => {
      const created = await createContact('billing-null-credit', { credit_limit: null });
      assert.equal((await attributesOf(created.id)).credit_limit, 0);
    });

    it('refuses a price list of the other side: 422 reference_not_allowed', async () => {
      requireLookupIds('price_list', 'purchase_price_list');
      const crossed = { price_list: billing.purchase_price_list, purchase_price_list: billing.price_list };
      for (const [field, id] of Object.entries(crossed)) {
        expectErrorDocument(await postContact('billing-crossed-list', { [field]: id }), 422, 'reference_not_allowed');
      }
      const created = await createContact('billing-crossed-patch');
      const spec: LifecycleSpec = { collection: 'contacts', type: 'contacts', id: created.id, firstPatch: {}, secondPatch: {} };
      const { etag } = await readWithEtag(`contacts/${created.id}`);
      expectErrorDocument(await patch(spec, { price_list: billing.purchase_price_list }, etag), 422, 'reference_not_allowed');
      assert.equal((await attributesOf(created.id)).price_list, null, 'a refused PATCH leaves the record unchanged');
    });

    it('refuses an id that does not exist on each billing lookup field: 400 unknown_reference', async () => {
      const fields = ['price_list', 'purchase_price_list', 'payment_terms', 'purchase_payment_terms'];
      for (const field of fields) {
        expectErrorDocument(await postContact('billing-unknown-reference', { [field]: MISSING_ID }), 400, 'unknown_reference');
      }
      const created = await createContact('billing-unknown-patch');
      const spec: LifecycleSpec = { collection: 'contacts', type: 'contacts', id: created.id, firstPatch: {}, secondPatch: {} };
      const { etag } = await readWithEtag(`contacts/${created.id}`);
      expectErrorDocument(await patch(spec, { payment_terms: MISSING_ID }, etag), 400, 'unknown_reference');
      assert.equal((await attributesOf(created.id)).payment_terms, null, 'a refused PATCH leaves the record unchanged');
    });

    it('refuses a PATCH that nulls a blocking flag: 400 missing_required_field pointing at it', async () => {
      const created = await createContact('billing-null-patch');
      const spec: LifecycleSpec = { collection: 'contacts', type: 'contacts', id: created.id, firstPatch: {}, secondPatch: {} };
      for (const field of ['customer_blocking', 'vendor_blocking']) {
        const { etag } = await readWithEtag(`contacts/${created.id}`);
        const error = expectErrorDocument(await patch(spec, { [field]: null }, etag), 400, 'missing_required_field');
        assert.equal(error.source?.pointer, `/data/attributes/${field}`);
        assert.equal((await attributesOf(created.id))[field], false, 'a refused PATCH leaves the flag unchanged');
      }
    });

    it('[GO] refuses to clear credit_limit on an update: 400 missing_required_field, and a stale ETag is 412', async () => {
      const created = await createContact('billing-clear-limit', { credit_limit: 100 });
      await expectClearingRefused({ collection: 'contacts', type: 'contacts', id: created.id }, 'credit_limit', { web: 'example.com' });
    });

    it('publishes no lookup for the financial account: 404 unknown_lookup', async () => {
      expectErrorDocument(await api('GET', 'contacts/lookups/account'), 404, 'unknown_lookup');
    });
  });
});

// The people of a contact: `contacts/{id}/contact` (resource contacts-contact), a child of the contact.
describe('contacts-contact: the people of a contact', () => {
  let master = '';
  let person: LifecycleSpec;

  it('creates a person under its contact and reads it back with an ETag', async () => {
    master = (await createContact('people-master')).id;
    const created = await createContactPerson(master, 'person');
    person = {
      collection: `contacts/${master}/contact`, type: 'contacts-contact', id: created.id,
      firstPatch: { position: 'Buyer' }, secondPatch: { comments: 'stale write must not land' },
    };
    assert.equal(created.data.type, 'contacts-contact');
    const { res } = await readWithEtag(`${person.collection}/${person.id}`);
    const read = res.json.data.attributes;
    assert.equal(read.first_name, created.data.attributes.first_name);
    assert.equal(read.last_name, 'Person');
    assert.equal(read.email, created.data.attributes.email);
    assert.equal(read.phone, '600000003');
  });

  it('is reachable only through its master: the top-level path is 404', async () => {
    expectErrorDocument(await api('GET', 'contacts-contact'), 404);
    expectErrorDocument(await api('GET', `contact/${person.id}`), 404);
  });

  it('lists the person under its master, with filter and sort', async () => {
    await expectListed(person);
    const byPhone = await api('GET', `${person.collection}?filter[phone][contains]=60000000&sort=-first_name`);
    expectStatus(byPhone, 200);
    assert.ok(byPhone.json.data.some((r: any) => r.id === person.id), 'the child list honors filter[...][contains]');
    const none = await api('GET', `${person.collection}?filter[last_name]=no-such-${master}`);
    expectStatus(none, 200);
    assert.deepEqual(none.json.data, []);
    assert.equal(none.json.meta.page.total, 0);
  });

  it('a person of another contact is not listed under this master', async () => {
    await scoped(async () => {
      const other = await createContact('people-other');
      const stranger = await createContactPerson(other.id, 'stranger');
      const res = await api('GET', `${person.collection}?filter[id]=${stranger.id}`);
      expectStatus(res, 200);
      assert.deepEqual(res.json.data, [], 'the master scopes the child list');
    });
  });

  it('PATCH with the ETag updates only the sent field', async () => {
    const before = (await readWithEtag(`${person.collection}/${person.id}`)).res.json.data.attributes;
    await expectPatchWithEtag(person);
    const after = (await readWithEtag(`${person.collection}/${person.id}`)).res.json.data.attributes;
    assert.equal(after.position, 'Buyer');
    for (const field of ['first_name', 'last_name', 'email', 'phone']) assert.equal(after[field], before[field], `${field} is unchanged`);
  });

  it('a stale ETag is 412 and a missing If-Match is 428', async () => {
    await expectStaleEtagRefused(person);
    await expectMissingIfMatchRefused(person);
  });

  it('PUT is exposed: the current ETag applies it, none or * is 428, a stale one is 412', async () => {
    await expectPutWithEtag(person, { position: 'Manager' }, { comments: 'stale put must not land' });
  });

  it('active is read-only: sending it is 400', async () => {
    const error = expectErrorDocument(await api('POST', `contacts/${master}/contact`, {
      body: resource('contacts-contact', { first_name: 'x', last_name: 'y', active: false }),
    }), 400);
    assert.match(error.detail, /active/);
  });

  it('deletes the person and it answers 404 afterwards; the master stays', async () => {
    await expectDeleted(person);
    expectStatus(await api('GET', `contacts/${master}`), 200);
  });
});
